// Runs a Feature Test check on a connected iPad and brings its report back.
// Usage and the file contract with the app: .agents/reference/development.md, "Automated checks on a device".
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { connectIPad, DeviceError } from "./ios-device-control.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
export const DEV_BUNDLE_ID = "no.hideout.babylonslate.dev";
const AUTOMATION = "Library/Application Support/Haptic/Automation";
const REQUEST = `${AUTOMATION}/request.json`;
const POLL_MS = 5_000;
const PICKUP_MS = 60_000;
const HEARTBEAT_MS = 60_000;

export const EXIT = {
  success: 0,
  unexpected: 1,
  usage: 2,
  "no-device": 3,
  locked: 4,
  "not-installed": 5,
  "not-picked-up": 6,
  "heartbeat-lost": 7,
  timeout: 8,
  failed: 9,
  crashed: 10,
  "connection-lost": 11,
};

export class CheckError extends Error {
  constructor(reason, message) {
    super(message);
    this.exitCode = EXIT[reason];
  }
}

const CHECKS = ["quick", "full", "benchmark", "breakdown", "profile", "soak"];
const QUALITIES = ["low", "medium", "high", "ultra"];
/** Generous limits: a run that is merely slow must finish. A soak adds its own minutes. */
const DEFAULT_TIMEOUT_MINUTES = { quick: 15, full: 60, benchmark: 90, breakdown: 90, profile: 60, soak: 30 };
const DEFAULT_SOAK_MINUTES = 30;
const DEFAULT_MAX_WAIT_MINUTES = 20;
const TERMINAL = new Set(["finished", "failed", "crashed"]);

const usage = (message) => new CheckError("usage", message);

function positive(value, name) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number) || number <= 0) throw usage(`--${name} needs a number above 0.`);
  return number;
}

function oneOf(value, choices, name) {
  if (value !== undefined && !choices.includes(value)) throw usage(`--${name} must be one of: ${choices.join(", ")}.`);
  return value;
}

export function createRunId(check, now = new Date(), suffix = randomBytes(2).toString("hex")) {
  const [date, time] = now.toISOString().split("T");
  return `${check}-${date.replaceAll("-", "")}-${time.slice(0, 8).replaceAll(":", "")}-${suffix}`;
}

/** Validates the command line into the request the app reads (without its id) and this script's own settings. */
export function parseCheckArguments(argv, env = {}) {
  let values;
  try {
    const string = { type: "string" };
    ({ values } = parseArgs({
      args: argv[0] === "--" ? argv.slice(1) : argv,
      options: {
        check: string, minutes: string, scene: string, quality: string, "row-seconds": string, "breakdown-method": string,
        "all-scenes": { type: "boolean" }, "wait-for-thermal": string, "max-wait-minutes": string, "bundle-id": string,
        device: string, out: string, "timeout-minutes": string, baseline: string,
      },
    }));
  } catch (error) {
    throw usage(error.message);
  }
  const check = values.check;
  if (!check) throw usage(`--check is required: ${CHECKS.join(", ")}.`);
  oneOf(check, CHECKS, "check");
  for (const name of ["minutes", "scene", "quality", "row-seconds"]) {
    if (values[name] !== undefined && check !== "soak") throw usage(`--${name} applies only to --check soak.`);
  }
  for (const name of ["breakdown-method", "all-scenes"]) {
    if (values[name] !== undefined && check !== "breakdown") throw usage(`--${name} applies only to --check breakdown.`);
  }
  for (const name of ["scene", "breakdown-method", "bundle-id", "device", "out", "baseline"]) {
    if (values[name] !== undefined && !values[name].trim()) throw usage(`--${name} needs a value.`);
  }
  const soak = {
    ...(values.scene !== undefined && { scene: values.scene }),
    ...(values.minutes !== undefined && { minutes: positive(values.minutes, "minutes") }),
    ...(values["row-seconds"] !== undefined && { rowSeconds: positive(values["row-seconds"], "row-seconds") }),
    ...(values.quality !== undefined && { quality: oneOf(values.quality, QUALITIES, "quality") }),
  };
  const options = {
    ...(values["breakdown-method"] !== undefined && { breakdownMethod: values["breakdown-method"] }),
    ...(values["all-scenes"] && { allScenes: true }),
    ...(Object.keys(soak).length > 0 && { soak }),
  };
  const state = oneOf(values["wait-for-thermal"], ["nominal", "fair"], "wait-for-thermal");
  const maxWait = positive(values["max-wait-minutes"], "max-wait-minutes");
  if (maxWait !== undefined && !state) throw usage("--max-wait-minutes needs --wait-for-thermal.");
  const waitForThermal = state && { state, maxMinutes: maxWait ?? DEFAULT_MAX_WAIT_MINUTES };
  const timeoutMinutes = positive(values["timeout-minutes"], "timeout-minutes")
    ?? DEFAULT_TIMEOUT_MINUTES[check] + (check === "soak" ? soak.minutes ?? DEFAULT_SOAK_MINUTES : 0) + (waitForThermal?.maxMinutes ?? 0);
  return {
    request: { check, ...(Object.keys(options).length > 0 && { options }), ...(waitForThermal && { waitForThermal }) },
    bundleId: values["bundle-id"] ?? DEV_BUNDLE_ID,
    device: values.device ?? (env.HAPTIC_IOS_DEVICE || undefined),
    out: values.out,
    baseline: values.baseline,
    timeoutMinutes,
  };
}

function parseStatus(text) {
  try {
    const status = JSON.parse(text);
    return status && typeof status.state === "string" ? status : null;
  } catch {
    return null;
  }
}

/**
 * Sends the request, starts the app and follows its status to the end.
 * Resolves `{ outcome, status, thermal, error }`: `outcome` is a terminal state, `timeout`, `heartbeat-lost` or
 * `connection-lost`, and `thermal` the changes seen while the check ran, its first entry being the heat at the start.
 */
export async function followRun({ device, bundleId, request, timeoutMs, log, sleep = delay, now = Date.now }) {
  const run = `${AUTOMATION}/runs/${request.id}/status.json`;
  const invalid = `${AUTOMATION}/runs/invalid/status.json`;
  const earlierInvalid = await device.readText(bundleId, invalid);
  await device.writeText(bundleId, REQUEST, `${JSON.stringify(request, null, 2)}\n`);
  try {
    await device.launch(bundleId);
  } catch (error) {
    await withdrawRequest(device, bundleId, log);
    throw error;
  }

  const started = now();
  let status = null;
  let shown = "";
  // The Mac's clock times the heartbeat, by when `updatedAt` last changed: the iPad's clock may differ.
  let lastBeat = started;
  let lastContact = started;
  let relaunchedAt = null;
  let contactError = null;
  const thermal = [];
  const result = (outcome, error) => ({ outcome, status, thermal, error });

  for (;;) {
    await sleep(POLL_MS);
    let next = null;
    let reached = true;
    try {
      const text = await device.readText(bundleId, run);
      next = text === null ? null : parseStatus(text);
      if (!status && text === null) {
        const rejected = await device.readText(bundleId, invalid);
        if (rejected !== null && rejected !== earlierInvalid) {
          throw new CheckError("failed", `The app rejected the request: ${parseStatus(rejected)?.error ?? "no reason given"}`);
        }
      }
      lastContact = now();
    } catch (error) {
      if (!(error instanceof DeviceError)) throw error;
      // One failed read is often a dropped connection that comes back.
      reached = false;
      contactError = error;
    }
    if (next) {
      if (next.updatedAt !== status?.updatedAt) lastBeat = now();
      status = next;
      const line = `${status.state}${status.stage ? `: ${status.stage}` : ""} (thermal ${status.thermal ?? "unknown"}${status.lowPowerMode ? ", Low Power Mode" : ""})`;
      if (line !== shown) log(`[${Math.round((now() - started) / 1000)} s] ${line}`);
      shown = line;
      if (status.state === "running" && status.thermal !== thermal.at(-1)?.state) {
        thermal.push({ seconds: Math.round((now() - started) / 1000), state: status.thermal ?? null });
      }
      if (TERMINAL.has(status.state)) return result(relaunchedAt === null ? status.state : "heartbeat-lost", status.error);
    }
    const time = now();
    if (!reached) {
      if (time - lastContact >= HEARTBEAT_MS) return result("connection-lost", contactError.message);
      continue;
    }
    if (relaunchedAt !== null) {
      if (time - relaunchedAt >= HEARTBEAT_MS) return result("heartbeat-lost");
      continue;
    }
    if (!status) {
      if (time - started < PICKUP_MS) continue;
      await withdrawRequest(device, bundleId, log);
      throw new CheckError("not-picked-up",
        "The app started but did not pick the request up within 60 seconds. This build probably has no automation, or is a release build: only test-channel and development builds accept requests.");
    }
    if (time - started >= timeoutMs) return result("timeout");
    if (time - lastBeat >= HEARTBEAT_MS) {
      log("No sign of life for 60 seconds: starting the app once more, without a request, so it writes the report of the run that stopped.");
      try {
        await device.launch(bundleId);
      } catch (error) {
        if (!(error instanceof DeviceError)) throw error;
        return result("heartbeat-lost", error.message);
      }
      relaunchedAt = now();
    }
  }
}

/** devicectl cannot delete a file, so a request nobody took is replaced by one the app rejects: no check starts later. */
async function withdrawRequest(device, bundleId, log) {
  try {
    await device.writeText(bundleId, REQUEST, "{}\n");
  } catch {
    log("The request could not be withdrawn: the app may start this check the next time it opens.");
  }
}

const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Every measured row of a report: the editor's and Play's samples, then the check's own rows. */
export function reportRows(report) {
  const rows = [];
  for (const scene of report?.scenes ?? []) {
    const name = scene.pass ? `${scene.name} (pass ${scene.pass})` : scene.name;
    const seen = new Map();
    const add = (label, frames, gpuBusy) => {
      if (!frames && !gpuBusy) return;
      // A Breakdown and a Profile repeat labels (their baselines): the nth of one run is compared with the nth of the other.
      const count = (seen.get(label) ?? 0) + 1;
      seen.set(label, count);
      rows.push({
        scene: name, label: count > 1 ? `${label} #${count}` : label,
        fps: number(frames?.fps), p95: number(frames?.p95Ms), gpuBusy: number(gpuBusy?.medianMs),
      });
    };
    add("Editor", scene.editor?.frames);
    add("Play", scene.play?.frames);
    for (const sample of scene.play?.benchmark ?? []) {
      const label = sample.view && !sample.label.startsWith(sample.view) ? `${sample.view} ${sample.label}` : sample.label;
      add(label, sample.frames, sample.gpuBusy);
    }
  }
  return rows;
}

const shownValue = (value) => (value === null ? "n/a" : value.toFixed(1));

function change(before, after) {
  if (before === null || after === null) return `${shownValue(before)} to ${shownValue(after)}`;
  const delta = after - before;
  const percent = before === 0 ? "" : `, ${delta >= 0 ? "+" : ""}${((delta / before) * 100).toFixed(1)}%`;
  return `${shownValue(before)} to ${shownValue(after)} (${delta >= 0 ? "+" : ""}${delta.toFixed(1)}${percent})`;
}

/** `before` and `after`: `{ report, run }`, the run's `report.json` and this script's `run.json` (null when absent). */
export function compareRuns(before, after) {
  const lines = ["Compared with the baseline (before to after):"];
  const heat = [before, after].map(({ run }) => run?.thermal?.[0]?.state ?? null);
  if (heat[0] === null || heat[1] === null) {
    lines.push(`WARNING: the heat at the start is unknown for ${heat[0] === null ? "the baseline" : "this run"}, so the runs may not be comparable.`);
  } else if (heat[0] !== heat[1]) {
    lines.push(`WARNING: NOT COMPARABLE: the baseline started at thermal state ${heat[0]} and this run at ${heat[1]}. Repeat them at the same heat (--wait-for-thermal).`);
  } else lines.push(`Both runs started at thermal state ${heat[0]}.`);
  if (before.report?.mode !== after.report?.mode) {
    lines.push(`WARNING: the runs are different checks: ${before.report?.mode ?? "unknown"} and ${after.report?.mode ?? "unknown"}.`);
  }
  const key = (row) => JSON.stringify([row.scene, row.label]);
  const old = new Map(reportRows(before.report).map((row) => [key(row), row]));
  let scene = null;
  const heading = (row) => {
    if (row.scene !== scene) lines.push((scene = row.scene));
  };
  for (const row of reportRows(after.report)) {
    heading(row);
    const match = old.get(key(row));
    old.delete(key(row));
    lines.push(match
      ? `  ${row.label}: fps ${change(match.fps, row.fps)}; p95 ms ${change(match.p95, row.p95)}; GPU busy ms ${change(match.gpuBusy, row.gpuBusy)}`
      : `  ${row.label}: only in this run`);
  }
  for (const row of old.values()) {
    heading(row);
    lines.push(`  ${row.label}: only in the baseline`);
  }
  return lines;
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

async function readRun(directory) {
  return { report: await readJson(join(directory, "report.json")), run: await readJson(join(directory, "run.json")).catch(() => null) };
}

const OUTCOMES = {
  finished: ["success", "The check finished."],
  failed: ["failed", "The check failed"],
  crashed: ["crashed", "The app stopped during the check"],
  "heartbeat-lost": ["heartbeat-lost", "The app gave no sign of life for 60 seconds during the check (it crashed, froze, or the iPad was locked)"],
  timeout: ["timeout", "The check did not finish in time; it may still be running on the iPad"],
  "connection-lost": ["connection-lost", "The iPad could not be reached for 60 seconds; the check may still be running on it"],
};

/** Runs the whole command and returns its exit code. */
export async function runCheck(argv, { env = process.env, connect = connectIPad, log = console.log, sleep, now, id } = {}) {
  try {
    const options = parseCheckArguments(argv, env);
    const request = { id: id ?? createRunId(options.request.check), ...options.request };
    const out = options.out ? resolve(options.out) : join(repoRoot, ".cache/ipad", request.id);
    const existing = await readFile(join(out, "run.json")).catch(() => null);
    if (existing) throw usage(`${out} already holds a run; choose another --out.`);
    const baseline = options.baseline && await readRun(resolve(options.baseline)).catch(() => {
      throw usage(`--baseline needs the folder of an earlier run, with its report.json: ${options.baseline}`);
    });

    const device = await connect(options.device);
    if (!(await device.app(options.bundleId))) {
      throw new DeviceError("not-installed", `${options.bundleId} is not installed on the iPad.`);
    }
    if (await device.locked()) throw new DeviceError("locked", "The iPad is locked.");

    log(`Starting ${request.id} on the iPad (${device.model}).`);
    const { outcome, status, thermal, error } = await followRun({
      device, bundleId: options.bundleId, request, timeoutMs: options.timeoutMinutes * 60_000, log, sleep, now,
    });

    await mkdir(out, { recursive: true });
    const collected = [];
    const missing = [];
    for (const name of ["report.txt", "report.json", "status.json"]) {
      const copied = await device.copyFrom(options.bundleId, `${AUTOMATION}/runs/${request.id}/${name}`, join(out, name)).catch(() => false);
      (copied ? collected : missing).push(name);
    }
    await writeFile(join(out, "run.json"), `${JSON.stringify({ request, bundleId: options.bundleId, outcome, thermal }, null, 2)}\n`);

    const [code, message] = OUTCOMES[outcome];
    log(`${message}${error ? `: ${error}` : ""}`);
    log(`Files: ${out} (${[...collected, "run.json"].join(", ")})`);
    if (missing.length > 0) log(`Not on the iPad: ${missing.join(", ")}`);
    if (thermal.length > 0) log(`Thermal state: ${thermal.map(({ seconds, state }) => `${state ?? "unknown"} at ${seconds} s`).join(", ")}; at the end ${status?.thermal ?? "unknown"}`);
    const report = collected.includes("report.json") ? await readJson(join(out, "report.json")).catch(() => null) : null;
    if (report?.scenes) {
      const failing = report.scenes.filter((scene) => scene.passed === false);
      log(`Scenes: ${report.scenes.length - failing.length} of ${report.scenes.length} passed${failing.length > 0 ? `; failed: ${failing.map((scene) => scene.name).join(", ")}` : ""}`);
    }
    if (baseline) {
      if (report) for (const line of compareRuns(baseline, { report, run: { thermal } })) log(line);
      else log("No comparison: this run brought back no readable report.json.");
    }
    return EXIT[code];
  } catch (error) {
    if (error instanceof CheckError) {
      log(error.message);
      return error.exitCode;
    }
    if (error instanceof DeviceError) {
      const hint = {
        locked: " Unlock it and keep it unlocked, then run this again.",
        "not-installed": " Install the development build with pnpm --filter editor ios:device.",
      }[error.kind] ?? "";
      log(`${error.message}${hint}`);
      return EXIT[error.kind] ?? EXIT.unexpected;
    }
    log(`Unexpected failure: ${error.message}`);
    return EXIT.unexpected;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await runCheck(process.argv.slice(2));
