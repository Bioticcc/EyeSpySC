//! EyeSpySC desktop shell. All counting happens in the bundled `eyespysc`
//! command-line tool, run once per job (a one-shot CLI sidecar). The CLI prints
//! one JSON object per line with `--json-progress`; these are forwarded to the
//! window unchanged.

use std::collections::VecDeque;
use std::env::consts::EXE_SUFFIX;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, RunEvent};

#[cfg(windows)]
mod windows_job;

/// A running CLI. Dropping the job on Windows stops every process of that run.
struct CliProcess {
    child: Child,
    #[cfg(windows)]
    _job: windows_job::Job,
}

impl CliProcess {
    fn start(mut command: Command) -> std::io::Result<Self> {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // The CLI is a console program: without this, each run opens a console window.
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let folder = unpack_folder();
            std::fs::create_dir_all(&folder)?;
            command.env("TMP", &folder).env("TEMP", &folder);
            let mut child = command.creation_flags(CREATE_NO_WINDOW).spawn()?;
            match windows_job::Job::holding(&child) {
                Ok(job) => Ok(Self { child, _job: job }),
                Err(error) => {
                    let _ = child.kill();
                    Err(error)
                }
            }
        }
        #[cfg(not(windows))]
        Ok(Self { child: command.spawn()? })
    }

    /// The packaged CLI runs as two processes, and `kill` ends only the first. On Windows
    /// the job ends both.
    fn stop(&mut self) {
        #[cfg(windows)]
        self._job.stop();
        let _ = self.child.kill();
    }
}

/// Where this app's CLI runs unpack themselves on Windows. A run that ends by itself cleans up,
/// but a stopped one leaves over 200 MB, and Windows does not empty its temporary folder.
#[cfg(windows)]
fn unpack_folder() -> PathBuf {
    std::env::temp_dir().join(format!("EyeSpySC-{}", std::process::id()))
}

/// The stopped CLI's files stay locked for a moment, so this may take a few tries.
#[cfg(windows)]
fn remove_unpack_folder() {
    let folder = unpack_folder();
    for _ in 0..30 {
        if !folder.exists() || std::fs::remove_dir_all(&folder).is_ok() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// The one CLI process that may run at a time (previews or a count).
#[derive(Default)]
struct RunState {
    child: Arc<Mutex<Option<CliProcess>>>,
}

/// The CLI in a folder of programs: `eyespysc`, or `eyespysc.exe` on Windows.
fn cli_in(directory: &Path, exe_suffix: &str) -> PathBuf {
    directory.join(format!("eyespysc{exe_suffix}"))
}

/// Where a Python virtualenv keeps its programs.
fn virtualenv_programs(windows: bool) -> &'static str {
    if windows {
        "Scripts"
    } else {
        "bin"
    }
}

/// Packaged builds install the CLI next to the app binary (`/usr/bin/eyespysc`).
/// Development builds use `EYESPYSC_CLI`, or else the backend virtualenv.
fn cli_path() -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        if let Some(path) = std::env::var_os("EYESPYSC_CLI") {
            return Ok(PathBuf::from(path));
        }
        let programs = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../backend/.venv")
            .join(virtualenv_programs(cfg!(windows)));
        return Ok(cli_in(&programs, EXE_SUFFIX));
    }
    let executable = std::env::current_exe()
        .map_err(|error| format!("Could not locate the EyeSpySC program: {error}"))?;
    let directory = executable
        .parent()
        .ok_or("Could not locate the EyeSpySC program folder.")?;
    Ok(cli_in(directory, EXE_SUFFIX))
}

/// The last lines the CLI wrote to stderr, for error messages.
fn stderr_summary(lines: &VecDeque<String>) -> String {
    let message = lines
        .iter()
        .rev()
        .find(|line| !line.trim().is_empty())
        .map(|line| line.trim().to_string())
        .unwrap_or_default();
    if message.is_empty() {
        "The counting program stopped unexpectedly.".to_string()
    } else {
        message
    }
}

fn run_cli(state: &RunState, args: Vec<String>, on_event: &Channel<Value>) -> Result<(), String> {
    let cli = cli_path()?;
    if !cli.is_file() {
        return Err(format!("The counting program is missing: {}", cli.display()));
    }
    let mut slot = state.child.lock().map_err(|_| "Run state is unavailable.")?;
    if slot.is_some() {
        return Err("EyeSpySC is already working on images. Wait for it to finish.".to_string());
    }
    let mut command = Command::new(&cli);
    command
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut process = CliProcess::start(command)
        .map_err(|error| format!("Could not start the counting program: {error}"))?;
    let stdout = process.child.stdout.take().ok_or("The counting program has no output.")?;
    let mut stderr =
        process.child.stderr.take().ok_or("The counting program has no error output.")?;
    *slot = Some(process);
    drop(slot);

    let stderr_reader = std::thread::spawn(move || {
        // Libraries can print other encodings, which must not hide the CLI's own message.
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        let mut tail = VecDeque::new();
        for line in String::from_utf8_lossy(&bytes).lines() {
            tail.push_back(line.to_string());
            if tail.len() > 20 {
                tail.pop_front();
            }
        }
        tail
    });

    let mut send_error = None;
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
        if let Err(error) = on_event.send(event) {
            send_error = Some(error.to_string());
            break;
        }
    }

    let status = {
        let mut slot = state.child.lock().map_err(|_| "Run state is unavailable.")?;
        let status = match slot.as_mut() {
            Some(process) => {
                if send_error.is_some() {
                    process.stop();
                }
                process.child.wait().map_err(|error| error.to_string())
            }
            None => Err("The run was stopped.".to_string()),
        };
        *slot = None;
        status
    };
    let tail = stderr_reader.join().unwrap_or_default();
    if let Some(error) = send_error {
        return Err(format!("The window stopped listening to the run: {error}"));
    }
    match status {
        Ok(status) if status.success() => Ok(()),
        Ok(_) => Err(stderr_summary(&tail)),
        Err(error) => Err(error),
    }
}

fn input_args(inputs: &[String]) -> Result<Vec<String>, String> {
    if inputs.is_empty() {
        return Err("Choose at least one image or folder.".to_string());
    }
    let mut args = Vec::new();
    for input in inputs {
        if !Path::new(input).is_absolute() {
            return Err(format!("Image paths must be absolute: {input}"));
        }
        args.push("--input".to_string());
        args.push(input.clone());
    }
    Ok(args)
}

/// `--stain` for the CLI. Only the pipelines it knows are passed through.
fn stain_args(stain: &str) -> Result<Vec<String>, String> {
    match stain {
        "grayscale" | "silver" | "livedead" => Ok(vec!["--stain".to_string(), stain.to_string()]),
        _ => Err(format!("Unknown stain: {stain}")),
    }
}

/// `--stain` and, for grayscale images, `--method` for the CLI.
fn count_args(stain: &str, method: &str) -> Result<Vec<String>, String> {
    let mut args = stain_args(stain)?;
    if stain == "grayscale" {
        if !["auto", "standard", "traced"].contains(&method) {
            return Err(format!("Unknown method: {method}"));
        }
        args.extend(["--method".to_string(), method.to_string()]);
    }
    Ok(args)
}

/// Let the window load images (previews, overlays) from this folder only.
fn allow_images_from(app: &AppHandle, folder: &Path) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_directory(folder, true)
        .map_err(|error| format!("Could not allow images from {}: {error}", folder.display()))
}

/// CLI options for one page's previews. Hand counting keeps the image's colors and
/// nearly all its pixels, because people zoom in on it.
fn preview_args(page: &str) -> Result<Vec<String>, String> {
    let hand_stain = match page {
        "hand" => Some("silver"),
        "hand-livedead" => Some("livedead"),
        _ => None,
    };
    if let Some(stain) = hand_stain {
        let mut args = stain_args(stain)?;
        args.extend(["--preview-long-side".to_string(), "3000".to_string()]);
        return Ok(args);
    }
    // Silver-stain and live/dead previews stay in color.
    stain_args(page)
}

/// Write an 8-bit preview and thumbnail of every image into the app cache,
/// replacing the same page's previous previews. Each selection gets a new
/// folder, so the window never shows a cached image from an earlier one.
#[tauri::command]
async fn preview_images(
    app: AppHandle,
    inputs: Vec<String>,
    page: String,
    on_event: Channel<Value>,
) -> Result<(), String> {
    let mut args = input_args(&inputs)?;
    args.extend(preview_args(&page)?);
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Could not find the cache folder: {error}"))?
        .join("previews")
        .join(&page);
    if cache.exists() {
        std::fs::remove_dir_all(&cache)
            .map_err(|error| format!("Could not clear old previews: {error}"))?;
    }
    std::fs::create_dir_all(&cache)
        .map_err(|error| format!("Could not create the cache folder: {error}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let previews = cache.join(stamp.to_string());
    allow_images_from(&app, &previews)?;
    args.extend([
        "--output-root".to_string(),
        previews.to_string_lossy().into_owned(),
        "--preview-only".to_string(),
        "--json-progress".to_string(),
    ]);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<RunState>();
        run_cli(&state, args, &on_event)
    })
    .await
    .map_err(|error| format!("The preview job could not finish: {error}"))?
}

/// Count sperm in every image, writing results to a new folder.
#[tauri::command]
async fn count_sperm(
    app: AppHandle,
    inputs: Vec<String>,
    output_root: String,
    stain: String,
    method: String,
    on_event: Channel<Value>,
) -> Result<(), String> {
    let mut args = input_args(&inputs)?;
    args.extend(count_args(&stain, &method)?);
    let output = PathBuf::from(&output_root);
    if !output.is_absolute() {
        return Err("The results folder must be an absolute path.".to_string());
    }
    if output.exists() {
        return Err(format!("The results folder already exists: {output_root}"));
    }
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    }
    allow_images_from(&app, &output)?;
    args.extend([
        "--output-root".to_string(),
        output_root,
        "--minimal".to_string(),
        "--json-progress".to_string(),
    ]);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<RunState>();
        run_cli(&state, args, &on_event)
    })
    .await
    .map_err(|error| format!("The count could not finish: {error}"))?
}

/// Hand counts may only be read from and written to CSV files.
fn csv_path(path: &str) -> Result<PathBuf, String> {
    let file = PathBuf::from(path);
    let is_csv = file
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("csv"));
    if !file.is_absolute() || !is_csv {
        return Err(format!("Not a CSV file: {path}"));
    }
    Ok(file)
}

/// The text of a CSV file, or nothing if it does not exist yet.
#[tauri::command]
fn read_csv_file(path: String) -> Result<Option<String>, String> {
    match std::fs::read(csv_path(&path)?) {
        Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| {
            format!("{path} is not UTF-8 text. In Excel, save it as \"CSV UTF-8\".")
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Could not read {path}: {error}")),
    }
}

/// Whether Windows refused because another program has the file open: access denied (5),
/// sharing violation (32) or lock violation (33). Other systems do not lock files this way.
fn is_locked(error: &std::io::Error, windows: bool) -> bool {
    windows && matches!(error.raw_os_error(), Some(5 | 32 | 33))
}

/// Rename a file, trying again for about a second while it is locked: virus scanners and
/// cloud folders open new files for a moment.
fn rename_when_free(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match std::fs::rename(from, to) {
            Err(error) if is_locked(&error, cfg!(windows)) && tries < 10 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            done => return done,
        }
    }
}

fn save_error(path: &str, error: &std::io::Error, windows: bool) -> String {
    if is_locked(error, windows) {
        return format!(
            "{path} is open in another program, such as Excel, or cannot be changed. \
             Close it there, then save again. Your marks are kept here until then."
        );
    }
    format!("Could not save {path}: {error}")
}

/// Replace a CSV file in one step, so a crash never leaves half a file. Runs off the main
/// thread, because it may wait for a locked file.
#[tauri::command(async)]
fn write_csv_file(path: String, contents: String) -> Result<(), String> {
    let file = csv_path(&path)?;
    let mut draft = file.clone().into_os_string();
    draft.push(".saving");
    let draft = PathBuf::from(draft);
    std::fs::write(&draft, contents)
        .and_then(|()| rename_when_free(&draft, &file))
        .map_err(|error| {
            let _ = std::fs::remove_file(&draft);
            save_error(&path, &error, cfg!(windows))
        })
}

// Copied from Missus Tom (desktop/src-tauri/src/lib.rs, v0.4.8): WSL-aware folder opener.
// The macOS and Windows openers are EyeSpySC's own.
#[cfg(not(windows))]
fn is_wsl_release(release: &str) -> bool {
    let release = release.to_ascii_lowercase();
    release.contains("microsoft") || release.contains("wsl")
}

#[cfg(not(windows))]
fn is_wsl() -> bool {
    if std::env::var_os("WSL_DISTRO_NAME").is_some() {
        return true;
    }
    ["/proc/sys/kernel/osrelease", "/proc/version"]
        .iter()
        .filter_map(|path| std::fs::read_to_string(path).ok())
        .any(|release| is_wsl_release(&release))
}

fn open_directory_blocking(path: &str) -> Result<(), String> {
    let requested = Path::new(path);
    if !requested.is_absolute() {
        return Err("The folder path must be absolute.".to_string());
    }
    #[cfg(windows)]
    return open_in_explorer(requested);
    #[cfg(not(windows))]
    open_with_system_opener(requested)
}

/// Not `canonicalize`: Explorer cannot open the `\\?\C:\...` paths it returns.
#[cfg(windows)]
fn open_in_explorer(requested: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    if !requested.is_dir() {
        return Err(format!("Could not find the folder: {}", requested.display()));
    }
    let folder = std::path::absolute(requested)
        .map_err(|error| format!("Could not find the folder: {error}"))?;
    // Explorer splits its arguments at commas unless they are quoted, and Rust quotes only
    // for spaces. It can also exit non-zero after opening the folder, so a successful start
    // is the success signal.
    Command::new("explorer.exe")
        .raw_arg(format!("\"{}\"", folder.display()))
        .spawn()
        .map_err(|error| format!("Could not start Explorer: {error}"))?;
    Ok(())
}

#[cfg(not(windows))]
fn open_with_system_opener(requested: &Path) -> Result<(), String> {
    let canonical = requested
        .canonicalize()
        .map_err(|error| format!("Could not find the folder: {error}"))?;
    if !canonical.is_dir() {
        return Err("The requested path is not a folder.".to_string());
    }
    if is_wsl() {
        let converted = Command::new("wslpath")
            .arg("-w")
            .arg(&canonical)
            .output()
            .map_err(|error| format!("Could not convert the folder for Windows Explorer: {error}"))?;
        if !converted.status.success() {
            return Err(format!(
                "Could not convert the folder for Windows Explorer: {}",
                String::from_utf8_lossy(&converted.stderr).trim()
            ));
        }
        let windows_path = String::from_utf8_lossy(&converted.stdout).trim_end().to_string();
        // Explorer often exits non-zero even after opening the folder, so a
        // successful spawn is the success signal.
        Command::new("explorer.exe")
            .arg(windows_path)
            .spawn()
            .map_err(|error| format!("Could not start explorer.exe: {error}"))?;
        return Ok(());
    }
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let status = Command::new(opener)
        .arg(&canonical)
        .status()
        .map_err(|error| format!("Could not start {opener}: {error}"))?;
    if !status.success() {
        return Err(format!("{opener} could not open the folder (exit status {status})."));
    }
    Ok(())
}

#[tauri::command]
async fn open_directory(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_directory_blocking(&path))
        .await
        .map_err(|error| format!("The folder opener could not finish: {error}"))?
}

fn stop_running_cli(state: &RunState) {
    if let Ok(mut slot) = state.child.lock() {
        if let Some(process) = slot.as_mut() {
            process.stop();
            let _ = process.child.wait();
        }
        *slot = None;
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(RunState::default())
        .invoke_handler(tauri::generate_handler![
            preview_images,
            count_sperm,
            read_csv_file,
            write_csv_file,
            open_directory
        ])
        .build(tauri::generate_context!())
        .expect("EyeSpySC could not start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_running_cli(&app.state::<RunState>());
                #[cfg(windows)]
                remove_unpack_folder();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stderr_summary_uses_last_non_empty_line() {
        let lines: VecDeque<String> = ["Traceback", "RuntimeError: Could not read image: a.tif", ""]
            .iter()
            .map(|line| line.to_string())
            .collect();
        assert_eq!(stderr_summary(&lines), "RuntimeError: Could not read image: a.tif");
        assert_eq!(
            stderr_summary(&VecDeque::new()),
            "The counting program stopped unexpectedly."
        );
    }

    #[test]
    fn input_args_require_absolute_paths() {
        assert!(input_args(&[]).is_err());
        assert!(input_args(&["relative.tif".to_string()]).is_err());
        let [image, folder] = if cfg!(windows) {
            [r"C:\data\a.tif", r"\\server\data\b"]
        } else {
            ["/data/a.tif", "/data/b"]
        };
        assert_eq!(
            input_args(&[image.to_string(), folder.to_string()]).unwrap(),
            vec!["--input", image, "--input", folder]
        );
    }

    #[test]
    fn stain_args_pass_only_known_stains() {
        assert_eq!(stain_args("grayscale").unwrap(), vec!["--stain", "grayscale"]);
        assert_eq!(stain_args("silver").unwrap(), vec!["--stain", "silver"]);
        assert_eq!(stain_args("livedead").unwrap(), vec!["--stain", "livedead"]);
        assert!(stain_args("--overwrite").is_err());
        assert!(stain_args("").is_err());
    }

    #[test]
    fn count_args_pass_the_method_for_grayscale_only() {
        assert_eq!(
            count_args("grayscale", "auto").unwrap(),
            vec!["--stain", "grayscale", "--method", "auto"]
        );
        assert_eq!(count_args("silver", "auto").unwrap(), vec!["--stain", "silver"]);
        assert_eq!(count_args("livedead", "auto").unwrap(), vec!["--stain", "livedead"]);
        assert!(count_args("grayscale", "--overwrite").is_err());
    }

    #[test]
    fn preview_args_per_page() {
        assert_eq!(preview_args("grayscale").unwrap(), vec!["--stain", "grayscale"]);
        assert_eq!(
            preview_args("hand").unwrap(),
            vec!["--stain", "silver", "--preview-long-side", "3000"]
        );
        assert_eq!(
            preview_args("hand-livedead").unwrap(),
            vec!["--stain", "livedead", "--preview-long-side", "3000"]
        );
        assert!(preview_args("../elsewhere").is_err());
    }

    #[test]
    fn csv_files_are_replaced_whole_and_nothing_else_is_touched() {
        let folder = std::env::temp_dir().join(format!("eyespysc-csv-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("counts.csv").to_string_lossy().into_owned();
        assert_eq!(read_csv_file(path.clone()).unwrap(), None);
        write_csv_file(path.clone(), "image,hand_count\n".to_string()).unwrap();
        write_csv_file(path.clone(), "image,hand_count\na.tif,3\n".to_string()).unwrap();
        assert_eq!(read_csv_file(path).unwrap().unwrap(), "image,hand_count\na.tif,3\n");
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(write_csv_file("/tmp/image.tif".to_string(), String::new()).is_err());
        assert!(write_csv_file("counts.csv".to_string(), String::new()).is_err());
    }

    #[test]
    fn cli_names_per_system() {
        assert_eq!(cli_in(Path::new("app"), ".exe"), Path::new("app").join("eyespysc.exe"));
        assert_eq!(cli_in(Path::new("app"), ""), Path::new("app").join("eyespysc"));
        assert_eq!(virtualenv_programs(true), "Scripts");
        assert_eq!(virtualenv_programs(false), "bin");
    }

    #[test]
    fn a_locked_file_gets_a_clear_message() {
        for code in [5, 32, 33] {
            let error = std::io::Error::from_raw_os_error(code);
            assert!(save_error("C:\\a.csv", &error, true).contains("open in another program"));
            assert!(save_error("/a.csv", &error, false).starts_with("Could not save /a.csv: "));
        }
        let missing = std::io::Error::from_raw_os_error(2);
        assert!(save_error("C:\\a.csv", &missing, true).starts_with("Could not save"));
    }

    /// Excel lets others read an open CSV file, but not replace it.
    #[cfg(windows)]
    #[test]
    fn a_csv_file_open_in_excel_is_left_as_it_was() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        let folder = std::env::temp_dir().join(format!("eyespysc-lock-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("é counts.csv").to_string_lossy().into_owned();
        write_csv_file(path.clone(), "image,hand_count\n".to_string()).unwrap();
        let excel = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(FILE_SHARE_READ)
            .open(&path)
            .unwrap();
        let error = write_csv_file(path.clone(), "changed\n".to_string()).unwrap_err();
        assert!(error.contains("open in another program"), "{error}");
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
        drop(excel);
        assert_eq!(read_csv_file(path.clone()).unwrap().unwrap(), "image,hand_count\n");
        write_csv_file(path.clone(), "changed\n".to_string()).unwrap();
        assert_eq!(read_csv_file(path).unwrap().unwrap(), "changed\n");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Like the packaged CLI: a program that waits for a second copy of itself.
    #[cfg(windows)]
    #[test]
    fn stopping_a_run_also_stops_its_second_process() {
        let mut command = Command::new("cmd.exe");
        command
            .args(["/d", "/c", "ping -n 60 127.0.0.1"])
            .stdout(Stdio::piped());
        let mut process = CliProcess::start(command).unwrap();
        // ping holds the pipe open until it ends, so reading to the end waits for it.
        let mut stdout = BufReader::new(process.child.stdout.take().unwrap());
        let mut line = String::new();
        while !line.contains("127.0.0.1") {
            line.clear();
            assert!(stdout.read_line(&mut line).unwrap() > 0, "ping did not start");
        }
        let started = std::time::Instant::now();
        process.stop();
        let _ = process.child.wait();
        let mut rest = String::new();
        stdout.read_to_string(&mut rest).unwrap();
        assert!(started.elapsed().as_secs() < 20, "the second process kept running");
        assert!(unpack_folder().exists());
        remove_unpack_folder();
        assert!(!unpack_folder().exists());
    }

    #[cfg(not(windows))]
    #[test]
    fn wsl_release_detection() {
        assert!(is_wsl_release("5.15.167.4-microsoft-standard-WSL2"));
        assert!(!is_wsl_release("6.1.0-25-amd64"));
    }
}
