// Starts a packaged desktop game and judges what it does by itself (smoke-desktop-game.mjs).
//
// A game is `{ executable, args, folder, data, run, log }`: `folder` holds the unpacked package, `data` is the game's own
// data folder, `run` is the value its graph saves once the first Scene has loaded, and `log` is where Chromium writes the
// page's console.
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** What the player, the page or the game host writes when a game fails: `showPlayerFatalError`'s prefix, and uncaught errors. */
const FAILURE = /\[player\]|Uncaught|Unhandled|JavaScript error/;
/** What Babylon writes to the console of every game that starts drawing. Without it the log is not the game's console. */
const CONSOLE_MARK = "Babylon.js v";
/** How long the helper processes of a game that has ended may take to follow it. */
const HELPERS_END_MS = 10_000;

/** A file's text, or nothing while the game holds or replaces it. */
function readText(path) {
  try { return readFileSync(path, "utf8"); } catch { return ""; }
}

/**
 * Whether the game's data folder holds the save its graph writes for this run. Packaged games save to the origin private
 * file system, which Chromium keeps as plain files with names of its own under the data folder.
 */
export function savedRun({ data, run }) {
  let files;
  try { files = readdirSync(data, { recursive: true }); } catch { return false; }
  return files.some((name) => {
    const path = join(data, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 64 * 1024) return false;
    } catch { return false; }
    const text = readText(path);
    if (!text.startsWith("haptic-save ")) return false;
    try { return Object.values(JSON.parse(text.slice(text.indexOf("\n") + 1)).fields).includes(run); } catch { return false; }
  });
}

/** Processes whose program lies in the folder, as `{ pid, command }`. */
export function processesIn(folder) {
  const root = `${realpathSync.native(folder)}${sep}`;
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:HAPTIC_GAME_FOLDER, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }";
    return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, HAPTIC_GAME_FOLDER: root } })
      .split(/\r?\n/).filter(Boolean).map((line) => ({ pid: Number(line.split(" ", 1)[0]), command: line.slice(line.indexOf(" ") + 1) }));
  }
  if (process.platform === "linux") {
    // Chromium starts its helpers as `/proc/self/exe`, so the command line does not name the program; the link does.
    return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
      try { return readlinkSync(`/proc/${pid}/exe`).startsWith(root) ? [{ pid: Number(pid), command: readText(`/proc/${pid}/cmdline`).replaceAll("\0", " ").trim() }] : []; }
      catch { return []; }
    });
  }
  return execFileSync("/bin/ps", ["-axww", "-o", "pid=,comm="], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const [, pid, command] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    return command?.startsWith(root) ? [{ pid: Number(pid), command }] : [];
  });
}

/** The processes still in the folder once none is left or the time is up. */
async function processesLeft(folder, milliseconds) {
  const deadline = Date.now() + milliseconds;
  for (;;) {
    const left = processesIn(folder);
    if (left.length === 0 || Date.now() > deadline) return left;
    await delay(250);
  }
}

function start(game) {
  const child = spawn(game.executable, game.args, { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
  const ended = new Promise((resolve) => {
    child.once("error", (error) => resolve({ error: error.message }));
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return { child, ended, output: () => `${output}${readText(game.log)}` };
}

/** Ends whatever still runs, helpers included, so no check leaves a game behind. */
async function stop(game, { child, ended }, helpersEndMs) {
  child.kill();
  const end = await Promise.race([ended, delay(helpersEndMs, null, { ref: false })]);
  if (!end) child.kill("SIGKILL");
  for (const { pid } of await processesLeft(game.folder, helpersEndMs)) {
    try { process.kill(pid, "SIGKILL"); } catch { /* Ended meanwhile. */ }
  }
}

function failures(output) {
  const reported = output.split(/\r?\n/).filter((line) => FAILURE.test(line)).map((line) => `it reported an error: ${line.slice(0, 500)}`);
  return output.includes(CONSOLE_MARK) ? reported : [...reported, "its console did not reach the log, so an error in it would go unseen"];
}

function fail(problems, output) {
  throw new Error(`The packaged game failed:\n${problems.map((problem) => `- ${problem}`).join("\n")}\nIts last output:\n${output.split(/\r?\n/).slice(-40).join("\n")}`);
}

/** The game must save, then end by itself with exit code 0, report no error and leave no process behind. Returns the seconds it ran. */
export async function checkGameQuits(game, { timeoutMs, helpersEndMs = HELPERS_END_MS }) {
  const started = Date.now();
  const running = start(game);
  try {
    const end = await Promise.race([running.ended, delay(timeoutMs, null, { ref: false })]);
    const seconds = (Date.now() - started) / 1000;
    const problems = [];
    if (!end) problems.push(`it still ran after ${timeoutMs / 1000} s`);
    else if (end.code !== 0) problems.push(`it ended with ${JSON.stringify(end)} instead of exit code 0`);
    if (!savedRun(game)) problems.push("it left no save, so its first Scene did not load or Save Game did not finish");
    if (end) for (const { pid, command } of await processesLeft(game.folder, helpersEndMs)) problems.push(`it left process ${pid} behind: ${command}`);
    problems.push(...failures(running.output()));
    if (problems.length > 0) fail(problems, running.output());
    return seconds;
  } finally {
    await stop(game, running, helpersEndMs);
  }
}

/** The game must save and still run `aliveMs` later, reporting no error; it is stopped here. */
export async function checkGameKeepsRunning(game, { timeoutMs, aliveMs, helpersEndMs = HELPERS_END_MS }) {
  const running = start(game);
  try {
    const deadline = Date.now() + timeoutMs;
    let end = null;
    while (!end && !savedRun(game)) {
      if (Date.now() > deadline) fail([`it saved nothing in ${timeoutMs / 1000} s, so its first Scene did not load or Save Game did not finish`, ...failures(running.output())], running.output());
      end = await Promise.race([running.ended, delay(250, null)]);
    }
    end ??= await Promise.race([running.ended, delay(aliveMs, null)]);
    const problems = failures(running.output());
    if (end) problems.unshift(`it ended by itself (${JSON.stringify(end)}) without a Quit Game node`);
    if (problems.length > 0) fail(problems, running.output());
  } finally {
    await stop(game, running, helpersEndMs);
  }
}
