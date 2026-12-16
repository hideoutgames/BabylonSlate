// Runs the desktop host from source as Haptic: `pnpm --filter desktop dev [-- --renderer <dir>] [-- <Electron args>]`.
//
// Builds the host, stages `dist/dev/app/` (host/, renderer/ from the built editor, package.json) and starts
// Electron on it. On macOS it runs a copy of Electron.app, `dist/dev/Haptic.app`, renamed in its Info.plist
// (a development bundle identifier, never the installed app's), with an icon converted from build/icon.png by
// `sips` and `iconutil` and an ad-hoc signature, so the menu bar, Dock and About show Haptic. Everything here is
// a build output under dist/. The run is named Haptic Development in its package.json, so its userData folder and
// keychain item are its own; the host still shows Haptic.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { devInfoPlistEdits, devPackageJson } from "../src/desktop-dev.ts";
import { assertRootBase, stageRenderer } from "./layout.mjs";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2).filter(arg => arg !== "--");
const rendererFlag = args.indexOf("--renderer");
const rendererSource = rendererFlag >= 0 ? resolve(args.splice(rendererFlag, 2)[1]) : join(desktop, "../editor/dist");
const devDir = join(desktop, "dist/dev");
const runDir = join(devDir, "app");
const icon = join(desktop, "build/icon.png");

try { await access(join(rendererSource, "index.html")); }
catch {
  throw new Error(`No built editor at ${rendererSource}. Build it first: VITE_BASE_PATH=/ pnpm --filter editor build`);
}
await import("./build-host.mjs");
await rm(runDir, { recursive: true, force: true });
await mkdir(runDir, { recursive: true });
await cp(join(desktop, "dist/host"), join(runDir, "host"), { recursive: true });
await stageRenderer(rendererSource, join(runDir, "renderer"), { requireManifest: false });
await assertRootBase(join(runDir, "renderer"));
await writeFile(join(runDir, "package.json"), JSON.stringify(devPackageJson(), null, 2));

/** `dist/dev/Haptic.app`, rebuilt when Electron or the icon changes. */
async function macBundle(electronBinary) {
  const source = resolve(electronBinary, "../../..");
  const bundle = join(devDir, "Haptic.app");
  const stamp = join(devDir, "Haptic.app.stamp");
  const key = createHash("sha256")
    .update(await readFile(join(source, "Contents/Info.plist")))
    .update(await readFile(icon))
    .update(await readFile(fileURLToPath(import.meta.url)))
    .digest("hex");
  if (await readFile(stamp, "utf8").catch(() => "") === key) return bundle;
  await rm(stamp, { force: true });
  await rm(bundle, { recursive: true, force: true });
  execFileSync("ditto", [source, bundle]);
  const plist = join(bundle, "Contents/Info.plist");
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));
  for (const [name, value] of devInfoPlistEdits(info)) execFileSync("plutil", ["-replace", name, "-string", value, plist]);
  // The bundle's icon (CFBundleIconFile electron.icns), from the existing artwork at every iconset size.
  const work = await mkdtemp(join(tmpdir(), "haptic-dev-icon-"));
  try {
    const iconset = join(work, "haptic.iconset");
    await mkdir(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      execFileSync("sips", ["-z", String(size), String(size), icon, "--out", join(iconset, `icon_${size}x${size}.png`)], { stdio: "ignore" });
      execFileSync("sips", ["-z", String(size * 2), String(size * 2), icon, "--out", join(iconset, `icon_${size}x${size}@2x.png`)], { stdio: "ignore" });
    }
    execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(bundle, "Contents/Resources/electron.icns")]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  // Editing Info.plist and the icon breaks Electron's signature; Apple Silicon runs only signed code.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "ignore" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle]);
  await writeFile(stamp, key);
  return bundle;
}

const electron = createRequire(import.meta.url)("electron");
const executable = process.platform === "darwin" ? join(await macBundle(electron), "Contents/MacOS/Electron") : electron;
const child = spawn(executable, [runDir, ...args], { stdio: "inherit" });
// Electron quits on these through its message loop, which a blocked main process (a keychain access prompt, a hung
// synchronous call) never reaches: after a grace period the run is killed, so Ctrl+C always ends `dev`.
const QUIT_GRACE_MS = 5000;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
    setTimeout(() => child.kill("SIGKILL"), QUIT_GRACE_MS).unref();
  });
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
console.log(`Haptic (pid ${child.pid}) from ${dirname(runDir)}`);
