fn main() {
    let target = |name: &str| std::env::var(name).unwrap_or_default();
    let mut windows = tauri_build::WindowsAttributes::new();
    if target("CARGO_CFG_TARGET_OS") == "windows" && target("CARGO_CFG_TARGET_ENV") == "msvc" {
        // The file dialogs need version 6 of the Windows controls, which only a manifest turns
        // on. Tauri gives its manifest to the app but not to the `cargo test` program, which
        // then does not start. The linker gives this copy of it to both.
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let folder = std::env::var("CARGO_MANIFEST_DIR").expect("set by cargo");
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{folder}/windows-app-manifest.xml");
    }
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("could not prepare the Tauri build");
}
