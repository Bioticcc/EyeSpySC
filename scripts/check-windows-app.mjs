// Use the installed Windows app the way a person does, on synthetic images. Run by the
// `windows` job of release.yml:
//   node scripts/check-windows-app.mjs <eyespysc-desktop.exe> <backend python.exe> <new work folder>
// WebView2 is Chromium, so the page is driven through its debugging port. The buttons are the
// real ones. Only the answers of the Windows file dialogs are filled in, because nobody is
// there to use them. Screenshots go to <work folder>/screens.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [appPath, python, work] = process.argv.slice(2).map((argument) => path.resolve(argument));
const PORT = 9333;
const images = path.join(work, "Bilder für Müller, 精子 1");
const many = path.join(work, "many images");
const results = path.join(work, "résultats, 1");
const screens = path.join(work, "screens");
for (const folder of [images, many, results, screens]) mkdirSync(folder, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ok = (text) => console.log(`ok: ${text}`);
function check(condition, text) {
  if (!condition) throw new Error(`Failed: ${text}`);
  ok(text);
}
async function until(what, probe, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Gave up after ${seconds} s waiting for: ${what}`);
    await sleep(200);
  }
}
const powershell = (command, env = {}) =>
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  }).trim();
const running = (program) =>
  execFileSync("tasklist.exe", ["/FI", `IMAGENAME eq ${program}`, "/FO", "CSV", "/NH"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(program)).length;
/** Folders in the temporary folder where the app's counting program unpacks itself. */
const unpacked = () => readdirSync(tmpdir()).filter((name) => /^(_MEI|EyeSpySC-)/.test(name)).length;

// One sperm per image, made by the test suite's own generators.
execFileSync(
  python,
  [
    "-c",
    `
import sys
from pathlib import Path
from PIL import Image
from tests.test_sperm_count import blank, draw_sperm, finish

img, rng = blank(13)
draw_sperm(img, (150, 200), 20)
image = Image.fromarray(finish(img, rng))
images, many = map(Path, sys.argv[1:])
for name in ("day 1/é 1.png", "day 1/b.tif", "day 2/b.tif"):
    (images / name).parent.mkdir(exist_ok=True)
    image.save(images / name)
for number in range(80):
    image.save(many / f"{number:02}.png")
`,
    images,
    many,
  ],
  { cwd: fileURLToPath(new URL("../backend", import.meta.url)), stdio: "inherit", env: { ...process.env, PYTHONUTF8: "1" } },
);

/** Start the app and connect to its page. */
async function start() {
  const app = spawn(appPath, [], {
    stdio: "ignore",
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  });
  app.on("exit", () => (app.ended = true));
  const page = await until("the app's page", async () => {
    if (app.ended) throw new Error("The desktop app closed by itself after starting.");
    const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);
    return pages.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl);
  });
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const waiting = new Map();
  let last = 0;
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      last += 1;
      waiting.set(last, (reply) => (reply.error ? reject(new Error(reply.error.message)) : resolve(reply.result)));
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await until("the page's content", () => run(`Boolean(document.querySelector(".sidebar"))`));
  // Answer the file dialogs. Every other message passes through unchanged. Tauri sends a
  // message by fetch or, where the page's security policy blocks that, through JSON text.
  await run(`(() => {
    window.dialogAnswer = null;
    const { callbacks } = window.__TAURI_INTERNALS__;
    const realFetch = window.fetch.bind(window);
    window.fetch = (url, ...rest) => decodeURIComponent(String(url)).includes("plugin:dialog|")
      ? Promise.resolve(new Response(JSON.stringify(window.dialogAnswer), { headers: { "Tauri-Response": "ok", "content-type": "application/json" } }))
      : realFetch(url, ...rest);
    const realStringify = JSON.stringify;
    JSON.stringify = (value, ...rest) => {
      if (typeof value?.cmd === "string" && value.cmd.startsWith("plugin:dialog|")) {
        const answer = window.dialogAnswer;
        const reply = callbacks.get(value.callback);
        callbacks.set(value.callback, () => reply(answer));
        value = { ...value, cmd: "plugin:app|version", payload: {} };
      }
      return realStringify(value, ...rest);
    };
  })()`);
  const visible = `(element) => element.offsetParent !== null && !element.disabled`;
  const click = async (label) => {
    await until(`the button "${label}"`, () =>
      run(`(() => {
        const button = [...document.querySelectorAll("button")].filter(${visible})
          .find((entry) => (entry.getAttribute("aria-label") ?? entry.textContent.trim()) === ${JSON.stringify(label)});
        button?.click();
        return Boolean(button);
      })()`),
    );
  };
  const text = () => run(`document.querySelector(".main-content").innerText`);
  const shows = (words, seconds) => until(`the page to show "${words}"`, async () => (await text()).includes(words), seconds);
  return {
    app,
    run,
    send,
    click,
    text,
    shows,
    answer: (file) => run(`void (window.dialogAnswer = ${JSON.stringify(file)})`),
    /** The big image is on screen and really loaded. */
    imageLoaded: (selector, part) =>
      until(`the image ${part}`, () =>
        run(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((image) =>
          image.offsetParent !== null && image.naturalWidth > 100 && decodeURIComponent(image.src).includes(${JSON.stringify(part)}))`),
      ),
    screenshot: async (name) => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(path.join(screens, `${name}.png`), Buffer.from(data, "base64"));
    },
    mouse: async (x, y, button, modifiers) => {
      for (const type of ["mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", { type, x, y, button, modifiers, clickCount: 1 });
    },
    ended: async () => {
      await until("the app to close", () => app.ended, 20);
      // Its browser processes end a moment later. The next start needs their port.
      await until("WebView2 to close", () => fetch(`http://127.0.0.1:${PORT}/json`).then(() => false, () => true), 20);
    },
    close: () => socket.close(),
  };
}

let window = await start();
await sleep(15_000);
check(!window.app.ended, "the app stays open for 15 seconds");
await window.screenshot("1 start");

// Grayscale: choose a folder, look at the images, count, look at the overlays.
await window.answer(images);
await window.click("Choose folder…");
await window.shows("3 images to count");
await window.imageLoaded(".viewer-frame img", "preview.png");
ok("previews load from a folder with accents, spaces and a comma");
await window.shows("\\EyeSpySC results\\Bilder für Müller, 精子 1 (date and time)");
ok("the results path uses backslashes");
await window.answer(results);
await window.click("Change…");
await window.shows(`${results}\\Bilder`);
await window.click("Count sperm");
await window.shows("3 sperm in 3 images", 120);
await window.imageLoaded(".viewer-frame img", "overlay.png");
await window.screenshot("2 counted");
const [run] = readdirSync(results);
const summary = readFileSync(path.join(results, run, "summary.csv"), "utf8");
check(summary.includes("Müller, 精子 1\\day 1\\é 1.png"), "summary.csv is UTF-8 and has every letter of the path");
check(existsSync(path.join(results, run, "day 2", "b", "overlay.png")), "results mirror the image folders");

await window.click("Open results folder");
await until("an Explorer window with the results folder", () =>
  powershell(
    `(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.Document.Folder.Self.Path -eq $env:WANTED } | ForEach-Object { $_.Quit(); 'found' }`,
    { WANTED: path.join(results, run) },
  ).includes("found"),
);
ok("Open results folder opens it in Explorer");

// Hand count: every kind of mark, then a save while another program holds the file.
const csv = path.join(work, "hånd counts.csv");
await window.click("Hand count");
await window.answer(images);
await window.click("Choose folder…");
await window.shows("Where should the counts go?");
await window.answer(csv);
await window.click("Make a new CSV…");
await window.imageLoaded(".hand-canvas img", "preview.png");
const box = await window.run(`(() => { const { x, y, width, height } = document.querySelector(".hand-canvas").getBoundingClientRect(); return { x, y, width, height }; })()`);
const mark = (across, down, button = "left", modifiers = 0) =>
  window.mouse(box.x + box.width * across, box.y + box.height * down, button, modifiers);
const [CTRL, SHIFT] = [2, 8];
await mark(0.2, 0.2);
await mark(0.4, 0.2, "left", SHIFT);
await mark(0.6, 0.2, "left", CTRL);
await mark(0.2, 0.4, "right");
await window.shows("Saved at");
const row = () => readFileSync(csv, "utf8").split("\n")[1];
// The order of images is not the same on every system, so the first can be either file.
await until("all four marks in the CSV", () => /^day 1\/(b\.tif|é 1\.png),2,1,1,1,1$/.test(row()), 20);
ok("left, Shift, Ctrl and right clicks are saved, with a name that works on every system");
await window.screenshot("3 hand count");

const excel = spawn(
  "powershell.exe",
  ["-NoProfile", "-Command", "$f = [IO.File]::Open($env:CSV, 'Open', 'ReadWrite', 'Read'); 'locked'; [Console]::In.ReadLine() | Out-Null; $f.Close()"],
  { env: { ...process.env, CSV: csv }, stdio: ["pipe", "pipe", "inherit"] },
);
await new Promise((resolve) => excel.stdout.once("data", resolve));
const before = readFileSync(csv, "utf8");
await mark(0.4, 0.4);
await window.shows("is open in another program, such as Excel");
await window.shows("Not saved. Press Save to try again");
check(readFileSync(csv, "utf8") === before, "a locked CSV is left as it was, and the user is told");
await window.screenshot("4 csv open in Excel");
excel.stdin.end("\n");
await new Promise((resolve) => excel.once("exit", resolve));
await window.click("Save");
await until("the kept mark in the CSV", () => /,3,2,1,1,1$/.test(row()), 20);
check(readFileSync(csv.replace(".csv", "_points.csv"), "utf8").trim().split("\n").length === 6, "Save writes the mark made meanwhile");
check(!existsSync(`${csv}.saving`), "no draft is left behind");

// Closing the app during a count must stop the counting program, however the app ends.
const startLongCount = async () => {
  await window.answer(many);
  await window.click("Choose folder…");
  await window.shows("80 images to count", 120);
  await window.click("Count sperm");
  await until("the count to get going", async () => /Counted [1-9]\d* of 80/.test(await window.text()));
  check(running("eyespysc.exe") > 0, `counting is under way in ${running("eyespysc.exe")} processes`);
};
const stopped = () => until("the counting program to stop", () => running("eyespysc.exe") === 0, 10);
await window.click("Silver stain");
await window.click("Grayscale");
await startLongCount();
const windows = powershell("(Get-Process eyespysc | Where-Object { $_.MainWindowHandle -ne 0 } | Measure-Object).Count");
check(windows === "0", "counting opens no console window");
check(unpacked() === 1, "the counting program is unpacked in one folder");
await window.click("Close window");
await window.ended();
await stopped();
ok("closing the window during a count stops the counting program");
check(unpacked() === 0, "and leaves nothing in the temporary folder");
window.close();

window = await start();
await startLongCount();
execFileSync("taskkill.exe", ["/F", "/PID", String(window.app.pid)]);
await window.ended();
await stopped();
ok("the counting program also stops if the app is killed");
window.close();
console.log("windows app check: ok");
process.exit(0);
