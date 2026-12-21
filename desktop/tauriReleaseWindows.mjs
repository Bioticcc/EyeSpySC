// `npm run tauri:release:windows`. The Linux and Mac scripts set VITE_BUILD_REVISION with shell
// syntax that npm's default Windows shell does not understand.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const revision =
  process.env.VITE_BUILD_REVISION || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const tauri = fileURLToPath(new URL("node_modules/@tauri-apps/cli/tauri.js", import.meta.url));
const config = "src-tauri/tauri.release.windows.conf.json";
execFileSync(process.execPath, [tauri, "build", "--config", config, "--target", "x86_64-pc-windows-msvc"], {
  cwd: fileURLToPath(new URL(".", import.meta.url)),
  env: { ...process.env, VITE_BUILD_REVISION: revision },
  stdio: "inherit",
});
