// On the host's own desktop platform (macOS arm64, Windows x64 or Linux x64): exports a small game from the editor
// build's player with the editor's own export, packages it exactly as the editor and the desktop app do, checks the
// package with the platform's own tools, and starts it. When its first Scene has loaded, the game's Game Instance saves
// the game, waits a second and runs Quit Game, so the app must end by itself with exit code 0 and leave the save behind.
// The same game without the Quit Game node must keep running until this script stops it.
//
// node apps/desktop/scripts/smoke-desktop-game.mjs <editor dist folder> [--package-only <folder>]
// --package-only leaves both unpacked games in the folder and starts neither.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { checkGameKeepsRunning, checkGameQuits } from "./packaged-game-run.mjs";
import { SOLID_PNG_COLOR, solidPng } from "./solid-png.mjs";

const target = { "darwin-arm64": "macos-arm64", "win32-x64": "windows-x64", "linux-x64": "linux-x64" }[`${process.platform}-${process.arch}`];
if (!target) throw new Error(`No desktop game is packaged for ${process.platform} ${process.arch}.`);
const platform = target.split("-")[0];
const [distArgument, ...options] = process.argv.slice(2);
if (!distArgument || (options.length > 0 && (options.length !== 2 || options[0] !== "--package-only"))) {
  throw new Error("Usage: smoke-desktop-game.mjs <editor dist folder> [--package-only <folder>]");
}
const dist = resolve(distArgument);
const packageOnly = options[1] ? resolve(options[1]) : null;
const desktop = fileURLToPath(new URL("..", import.meta.url));
const editor = resolve(desktop, "../editor");
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "haptic-game-smoke-")));
/** Removes a folder of this run; a file that Windows still holds must not decide the result. */
const remove = (folder) => {
  try { rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (error) { console.warn(`Not removed: ${error.message}`); }
};
process.once("exit", () => remove(work));
const startedAt = Date.now();
const log = (message) => console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1)} s] ${message}`);
const read = (command, args, settings) => execFileSync(command, args, { encoding: "utf8", ...settings }).trim();

/** The editor's export and packaging code, and the desktop app's, bundled for Node. */
async function engine() {
  const outfile = join(work, "engine.mjs");
  await build({
    absWorkingDir: editor,
    stdin: {
      contents: `
        export { collectAndExportGame } from "./src/services/export-game";
        export { loadPlayerDistFiles } from "./src/services/load-player-files";
        export { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
        export { APP_ICON_SIZES, encodeIcns } from "@haptic/exporter/app-icon";
        export { packageDesktopGameInBackground } from "@haptic/exporter/desktop-package-client";
        export { readBundledShell } from "../desktop/src/game-runtime";
        export { packageMacGame } from "../desktop/src/mac-game-package";
      `,
      resolveDir: editor,
      loader: "ts",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
    // Bundled CommonJS packages still ask for Node's own modules with require.
    banner: { js: 'import { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);' },
  });
  return import(pathToFileURL(outfile).href);
}
const {
  APP_ICON_SIZES, collectAndExportGame, createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, encodeIcns, loadPlayerDistFiles,
  normalizeRenderSettings, packageDesktopGameInBackground, packageMacGame, readBundledShell,
} = await engine();

/**
 * This platform's runtime and the game host, from the editor build when it bundles them. A Windows or Linux desktop build
 * does not: its app packages games for its own OS from the Electron it runs on. Their bundle is then made here, from the
 * runtime that build downloaded and checked.
 */
async function bundledShell() {
  const manifest = join(dist, "game-shells/manifest.json");
  if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).shells.some((shell) => shell.target === target && shell.source === "bundled")) {
    return readBundledShell(dist, target);
  }
  const root = join(work, "shell");
  execFileSync(process.execPath, [join(desktop, "scripts/build-game-shells.mjs"), "--out", join(root, "game-shells"), "--bundle", target], { stdio: "inherit" });
  return readBundledShell(root, target);
}

/** On first Scene loaded: Set Save Field, Save Game, Delay and, in the game that quits, Quit Game. */
function gameInstanceGraph(run, quits) {
  const nodes = [
    ["loaded", "flow.event.firstSceneLoaded"],
    ["mark", "saveGame.setField", { fieldId: "run-id", fieldName: "Run", typeId: "string", "default:value": run }],
    ["save", "saveGame.saveGame"],
    ["wait", "timers.delay", { "default:duration": 1 }],
    ...(quits ? [["quit", "system.quitGame"]] : []),
  ].map(([id, type, data], index) => ({ id, type, position: { x: index * 300, y: 0 }, data: data ?? {} }));
  return {
    nodes,
    edges: nodes.slice(1).map(({ id }, index) => ({
      id: `to-${id}`, source: nodes[index].id, sourceHandle: nodes[index].id === "save" ? "completed" : "execOut", target: id, targetHandle: "execIn",
    })),
  };
}

const VERSION = "1.2.3";
const appIcon = new Map(APP_ICON_SIZES.map((size) => [size, solidPng(size)]));
const playerFiles = await loadPlayerDistFiles("https://player.invalid/", async (url) => {
  const file = join(dist, "player", decodeURIComponent(new URL(url).pathname));
  return existsSync(file) ? new Response(readFileSync(file)) : new Response(null, { status: 404 });
});
assert.ok(playerFiles.has("player.js"), `${dist} holds no built player`);

async function exportSmokeGame({ name, run, quits }) {
  const scene = createDefaultScene("2d");
  const graph = gameInstanceGraph(run, quits);
  const progress = { id: "progress", schemaVersion: 1, fields: [{ id: "run-id", name: "Run", type: "string", defaultValue: "" }] };
  const documents = new Map([["main", scene], ["smoke-game", graph], ["progress", progress]]);
  const asset = (guid, type, path, parentClass = null) => ({ guid, type, name: path.split(".")[0], path: `assets/${path}.hasset`, parentClass, dependencies: [], rootId: "project" });
  const result = await collectAndExportGame({
    platform,
    projectId: run,
    project: { name, version: VERSION, buildNumber: 3 },
    startupSceneGuid: "main",
    gameInstanceClass: "SmokeGame",
    saveGameSettings: { definitionGuid: "progress", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false },
    assets: [asset("main", "Scene", "Main.scene"), asset("smoke-game", "Class", "SmokeGame.class", "GameInstance"), asset("progress", "SaveGame", "Progress.savegame")],
    plugins: [],
    projectPluginOverrides: {},
    parentOf: (id) => (id === "SmokeGame" ? "GameInstance" : null),
    sceneByGuid: (guid) => (guid === "main" ? scene : null),
    graphByGuid: (guid) => (guid === "smoke-game" ? graph : null),
    payloadByGuid: (guid) => documents.get(guid) ?? null,
    bytesByGuid: (guid) => (documents.has(guid) ? new TextEncoder().encode(JSON.stringify(documents.get(guid))) : null),
    renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
    playFrameCap: 60,
    physicsWorld: "2d",
    playerFiles,
    appIcon,
  });
  if (!result.ok) throw new Error(result.error);
  assert.deepEqual(result.value.warnings, []);
  return result.value.files;
}

const shell = await bundledShell();
log(`Bundled the engine and read the ${target} runtime.`);

/** Packages the game as the editor's Packaging dialog does and unpacks it as a player would; returns the app and its files' root. */
async function packageSmokeGame({ name, appId, run, quits }, folder) {
  const files = await exportSmokeGame({ name, run, quits });
  const archive = `${name.replaceAll(" ", "_")}-${{ macos: "macOS", windows: "Windows", linux: "Linux" }[platform]}.zip`;
  const packaged = platform === "macos"
    ? await packageMacGame({
      request: { game: [...files], name, appId, version: VERSION, buildNumber: 3, gameId: run, icon: encodeIcns(appIcon), identity: null, notaryProfile: "" },
      ...shell,
    })
    : await packageDesktopGameInBackground({
      kind: platform === "windows" ? "windows-zip" : "linux-zip",
      input: { target, ...shell, game: files, name, displayName: name, version: VERSION, gameId: run, appId, icon: appIcon },
    });
  assert.equal(packaged.fileName, archive);
  if (platform === "macos") assert.equal(packaged.notarized, false);
  const zip = join(work, archive);
  writeFileSync(zip, packaged.bytes);
  mkdirSync(folder, { recursive: true });
  const app = join(folder, platform === "macos" ? `${name}.app` : name);
  if (existsSync(app)) throw new Error(`${app} is already there.`);
  if (platform === "macos") execFileSync("/usr/bin/ditto", ["-x", "-k", zip, folder]);
  // Windows' own tar reads ZIP files; Git Bash's does not.
  else if (platform === "windows") execFileSync(join(process.env.SystemRoot, "System32/tar.exe"), ["-xf", zip, "-C", folder]);
  else execFileSync("unzip", ["-q", zip, "-d", folder]);
  rmSync(zip);
  const resources = join(app, platform === "macos" ? "Contents/Resources" : "resources");
  const executable = join(app, { macos: "Contents/MacOS/Electron", windows: `${name}.exe`, linux: name.toLowerCase().replaceAll(" ", "-") }[platform]);
  for (const file of ["app/main.cjs", "app/package.json", "game/index.html", "game/player.js"]) assert.ok(statSync(join(resources, file)).size > 0, file);
  // Quit Game closes the window only in a game exported for a desktop platform.
  assert.equal(JSON.parse(readFileSync(join(resources, "game/game.json"), "utf8")).platform, platform);
  if (platform === "macos") checkMacApp(app, { name, appId });
  else if (platform === "windows") checkWindowsExecutable(executable, name);
  log(`Packaged and checked ${archive} (${(packaged.bytes.length / 1e6).toFixed(0)} MB).`);
  return { app, executable };
}

function checkMacApp(app, { name, appId }) {
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  const plist = join(app, "Contents/Info.plist");
  for (const [key, expected] of [["CFBundleIdentifier", appId], ["CFBundleName", name], ["CFBundleShortVersionString", VERSION], ["CFBundleVersion", "3"]]) {
    assert.equal(read("/usr/bin/plutil", ["-extract", key, "raw", plist]), expected, key);
  }
}

/** What Windows itself reads from the executable's resources: its version details, and its icon's middle pixel. */
function checkWindowsExecutable(executable, name) {
  const script = [
    "Add-Type -AssemblyName System.Drawing",
    "$info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:HAPTIC_SMOKE_EXE)",
    "$pixel = [System.Drawing.Icon]::ExtractAssociatedIcon($env:HAPTIC_SMOKE_EXE).ToBitmap().GetPixel(16, 16)",
    "ConvertTo-Json @{ productName = $info.ProductName; description = $info.FileDescription; productVersion = $info.ProductVersion; fileVersion = \"$($info.FileMajorPart).$($info.FileMinorPart).$($info.FileBuildPart).$($info.FilePrivatePart)\"; fileName = $info.OriginalFilename; company = \"$($info.CompanyName)\"; copyright = \"$($info.LegalCopyright)\"; icon = @($pixel.R, $pixel.G, $pixel.B) }",
  ].join("; ");
  const details = JSON.parse(read("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, HAPTIC_SMOKE_EXE: executable } }));
  assert.deepEqual(details, {
    productName: name, description: name, productVersion: VERSION, fileVersion: "1.2.3.0", fileName: `${name}.exe`, company: "", copyright: "", icon: SOLID_PNG_COLOR,
  });
}

/** The folder the operating system gives apps for their data, where the game host keeps `Haptic Games/<game id>`. */
const appData = { macos: join(homedir(), "Library/Application Support"), windows: process.env.APPDATA, linux: process.env.XDG_CONFIG_HOME || join(homedir(), ".config") }[platform];
// Each run has game ids of its own, so an earlier run's save cannot pass for this one's.
const id = `smoke-${randomBytes(6).toString("hex")}`;
const games = [
  { name: "Quits Itself", appId: "com.example.quitsitself", run: `${id}-quits`, quits: true },
  { name: "Keeps Running", appId: "com.example.keepsrunning", run: `${id}-runs`, quits: false },
];
/**
 * Hosted runners have no GPU, so WebGL may draw in software. On Linux it does so from the start, as in the browser specs
 * (`e2e/software-gl.ts`): otherwise Chromium's first GPU process fails there and is replaced while the game starts, which
 * can cost the loading game its graphics context. Unpacked Linux games have no SUID sandbox helper, and a check must raise
 * no keychain prompt.
 */
const SWITCHES = ["--enable-unsafe-swiftshader", ...({ linux: ["--use-angle=swiftshader", "--no-sandbox"], macos: ["--use-mock-keychain"] }[platform] ?? [])];
const START_MS = 120_000;
/** Well past the second after which the other game quits. */
const ALIVE_MS = 8_000;

for (const game of games) {
  const { app, executable } = await packageSmokeGame(game, packageOnly ?? join(work, "games"));
  const data = join(appData, "Haptic Games", game.run);
  if (packageOnly) {
    log(`Not started: ${executable} ${SWITCHES.join(" ")}\n  Its data folder: ${data}`);
    continue;
  }
  const chromiumLog = join(work, `${game.run}.log`);
  const run = { executable, args: [...SWITCHES, "--enable-logging=file", `--log-file=${chromiumLog}`], folder: app, data, run: game.run, log: chromiumLog };
  try {
    if (game.quits) {
      const seconds = await checkGameQuits(run, { timeoutMs: START_MS });
      log(`Quit Game ended the app after ${seconds.toFixed(1)} s: exit code 0, saved first, nothing left running.`);
    } else {
      await checkGameKeepsRunning(run, { timeoutMs: START_MS, aliveMs: ALIVE_MS });
      log(`Without Quit Game the app still ran ${ALIVE_MS / 1000} s after its save.`);
    }
  } finally {
    remove(data);
  }
}
log(packageOnly ? "Packaged and checked both games; started neither." : `${target} game smoke passed.`);
