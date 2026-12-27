// Runs a Feature Test check on a connected iPad and brings its report back.
// Usage and the file contract with the app: .agents/reference/development.md, "Automated checks on a device".
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { connectIPad, DeviceError } from "./ios-device-control.mjs";
import { growthPerMinute } from "./ios-memory.mjs";
import { DEV_BUNDLE_ID, INSTALLED_PATH, readInstalled } from "./ios-installed.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const AUTOMATION = "Library/Application Support/Haptic/Automation";
const REQUEST = `${AUTOMATION}/request.json`;
const POLL_MS = 5_000;
const PICKUP_MS = 60_000;
const HEARTBEAT_MS = 60_000;
const PROCESSES_MS = 30_000;
const MEMORY_MS = 30_000;
/** A crash log can take a while to be written. */
const CRASH_LOG_WAIT_MS = 30_000;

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
  interrupted: 12,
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
/** The app's own default and range (`feature-test-soak.ts`). */
const DEFAULT_SOAK_MINUTES = 15;
const SOAK_MAX_MINUTES = 60;
const SOAK_MIN_ROW_SECONDS = 10;
const DEFAULT_MAX_WAIT_MINUTES = 20;
const MAX_REPEATS = 30;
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
        device: string, out: string, "timeout-minutes": string, baseline: string, "allow-interrupted": { type: "boolean" },
        memory: { type: "boolean" }, "no-memory": { type: "boolean" }, "no-probes": { type: "boolean" }, "restart-play-at": string, repeat: string, scenes: string, tiers: string, "drop-editor-world-during-play": { type: "boolean" }, commands: { type: "string", multiple: true },
      },
    }));
  } catch (error) {
    throw usage(error.message);
  }
  const check = values.check;
  if (!check) throw usage(`--check is required: ${CHECKS.join(", ")}.`);
  oneOf(check, CHECKS, "check");
  for (const name of ["minutes", "scene", "quality", "row-seconds", "no-probes", "restart-play-at"]) {
    if (values[name] !== undefined && check !== "soak") throw usage(`--${name} applies only to --check soak.`);
  }
  for (const name of ["breakdown-method", "all-scenes"]) {
    if (values[name] !== undefined && check !== "breakdown") throw usage(`--${name} applies only to --check breakdown.`);
  }
  const list = (name) => values[name]?.split(",").map((entry) => entry.trim());
  const scenes = list("scenes");
  const tiers = list("tiers");
  if (scenes && check !== "benchmark" && check !== "full") throw usage("--scenes applies only to --check benchmark or full.");
  if (tiers && check !== "benchmark") throw usage("--tiers applies only to --check benchmark.");
  if (scenes?.includes("")) throw usage("--scenes needs scene names separated by commas.");
  for (const tier of tiers ?? []) oneOf(tier, QUALITIES, "tiers");
  if (values.commands?.some((line) => !line.trim())) throw usage("--commands needs a console line.");
  for (const name of ["scene", "breakdown-method", "bundle-id", "device", "out", "baseline"]) {
    if (values[name] !== undefined && !values[name].trim()) throw usage(`--${name} needs a value.`);
  }
  const soak = {
    ...(values.scene !== undefined && { scene: values.scene }),
    ...(values.minutes !== undefined && { minutes: positive(values.minutes, "minutes") }),
    ...(values["row-seconds"] !== undefined && { rowSeconds: positive(values["row-seconds"], "row-seconds") }),
    ...(values["no-probes"] && { probes: false }),
    ...(values["restart-play-at"] !== undefined && { restartPlayAtMinutes: positive(values["restart-play-at"], "restart-play-at") }),
    ...(values.quality !== undefined && { quality: oneOf(values.quality, QUALITIES, "quality") }),
  };
  if (soak.minutes < 1 || soak.minutes > SOAK_MAX_MINUTES) throw usage(`--minutes must be 1 to ${SOAK_MAX_MINUTES}.`);
  if (soak.restartPlayAtMinutes >= (soak.minutes ?? DEFAULT_SOAK_MINUTES) || soak.restartPlayAtMinutes < 1) throw usage("--restart-play-at must be 1 minute or more, and before the soak ends.");
  if (soak.rowSeconds < SOAK_MIN_ROW_SECONDS) throw usage(`--row-seconds must be ${SOAK_MIN_ROW_SECONDS} or more.`);
  const options = {
    ...(values["breakdown-method"] !== undefined && { breakdownMethod: values["breakdown-method"] }),
    ...(values["all-scenes"] && { allScenes: true }),
    ...(scenes && { scenes }),
    ...(tiers && { tiers }),
    ...(values.commands && { commands: values.commands }),
    ...(values["drop-editor-world-during-play"] && { dropEditorWorldDuringPlay: true }),
    ...(Object.keys(soak).length > 0 && { soak }),
  };
  const state = oneOf(values["wait-for-thermal"], ["nominal", "fair"], "wait-for-thermal");
  const maxWait = positive(values["max-wait-minutes"], "max-wait-minutes");
  if (maxWait !== undefined && !state && values.repeat === undefined) throw usage("--max-wait-minutes needs --wait-for-thermal.");
  const repeat = positive(values.repeat, "repeat") ?? 1;
  if (!Number.isInteger(repeat) || repeat > MAX_REPEATS) throw usage(`--repeat needs a whole number from 1 to ${MAX_REPEATS}.`);
  if (repeat > 1 && check !== "benchmark") throw usage("--repeat applies only to --check benchmark.");
  const waitForThermal = (state || repeat > 1) && { state: state || "nominal", maxMinutes: maxWait ?? DEFAULT_MAX_WAIT_MINUTES };
  if (values["allow-interrupted"] && !values.baseline) throw usage("--allow-interrupted needs --baseline.");
  const timeoutMinutes = positive(values["timeout-minutes"], "timeout-minutes")
    ?? DEFAULT_TIMEOUT_MINUTES[check] + (check === "soak" ? soak.minutes ?? DEFAULT_SOAK_MINUTES : 0) + (waitForThermal?.maxMinutes ?? 0);
  return {
    request: { check, ...(Object.keys(options).length > 0 && { options }), ...(waitForThermal && { waitForThermal }) },
    bundleId: values["bundle-id"] ?? DEV_BUNDLE_ID,
    device: values.device ?? (env.HAPTIC_IOS_DEVICE || undefined),
    out: values.out,
    memory: !values["no-memory"] && (values.memory === true || check === "soak"),
    repeat,
    baseline: values.baseline,
    allowInterrupted: values["allow-interrupted"] === true,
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
 * Resolves `{ outcome, status, thermal, error, longestGapSeconds, otherApps }`: `outcome` is a terminal state, `timeout`, `heartbeat-lost` or
 * `connection-lost`, and `thermal` the changes seen while the check ran, its first entry being the heat at the start.
 */
export async function followRun({ device, app, bundleId, request, timeoutMs, memory = false, log, sleep = delay, now = Date.now }) {
  const run = `${AUTOMATION}/runs/${request.id}/status.json`;
  const invalid = `${AUTOMATION}/runs/invalid/status.json`;
  const apps = await watchApps(device, decodeURI(app.url ?? "").replace(/\/?$/, "/"), log);
  const footprints = memory ? await watchMemory(device, log) : null;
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
  let looked = started;
  let contactError = null;
  const thermal = [];
  let longestGap = 0;
  const result = (outcome, error) => ({ otherApps: apps.started, memory: footprints, outcome, status, thermal, error, longestGapSeconds: Math.round(longestGap / 1000) });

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
    if (reached && now() - looked >= PROCESSES_MS) {
      looked = now();
      await apps.look(Math.round((looked - started) / 1000));
    }
    if (next) {
      if (next.updatedAt !== status?.updatedAt) lastBeat = now();
      // Between two statuses the iPad wrote, by its own clock. Polling every 5 s can miss one, so up to 15 s is ordinary.
      if (status) longestGap = Math.max(longestGap, Date.parse(next.updatedAt) - Date.parse(status.updatedAt) || 0);
      status = next;
      const line = `${status.state}${status.stage ? `: ${status.stage}` : ""} (thermal ${status.thermal ?? "unknown"}${status.lowPowerMode ? ", Low Power Mode" : ""})`;
      if (line !== shown) log(`[${Math.round((now() - started) / 1000)} s] ${line}`);
      shown = line;
      if (status.state === "running" && status.thermal !== thermal.at(-1)?.state) {
        thermal.push({ seconds: Math.round((now() - started) / 1000), state: status.thermal ?? null });
      }
      if (!TERMINAL.has(status.state)) footprints?.look(now() - started, status.stage);
      if (TERMINAL.has(status.state)) await apps.look(Math.round((now() - started) / 1000));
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

/**
 * Notes the other apps that start while a check runs, by name: one that comes to the front spoils it. devicectl tells no
 * start times, so an app counts from the first list that shows a process of it the list before the run did not.
 */
async function watchApps(device, own, log) {
  const read = () => device.appProcesses().catch((error) => {
    if (error instanceof DeviceError) return null;
    throw error;
  });
  const before = await read();
  const known = new Set(before?.map(({ pid }) => pid));
  const started = [];
  return {
    /** Null when the iPad's processes could not be read before the run. */
    started: before && started,
    look: async (seconds) => {
      if (!before) return;
      for (const { name, path, pid } of await read() ?? []) {
        if (known.has(pid) || path.startsWith(own)) continue;
        known.add(pid);
        started.push({ name, seenAtSeconds: seconds });
        log(`[${seconds} s] Another app started on the iPad: ${name}`);
      }
    },
  };
}

/**
 * Samples the footprint of our web view's processes while a check runs, at each Soak row and at least every 30 s, one
 * sample at a time: a reading takes some 14 s. Processes that ran before the launch are another app's.
 */
async function watchMemory(device, log) {
  const others = new Set(await device.webProcessIds());
  const samples = [];
  let pending = null;
  let lastAt = -MEMORY_MS;
  let lastRow = null;
  let failure = null;
  return {
    samples,
    look: (ms, stage) => {
      const row = Number(/\brow (\d+) of/.exec(stage ?? "")?.[1]) || null;
      if (failure || pending || (row === lastRow && ms - lastAt < MEMORY_MS)) return;
      lastAt = ms;
      lastRow = row;
      const seconds = Math.round(ms / 1000);
      pending = device.webFootprints().then((footprints) => {
        for (const kind of ["web", "gpu"]) {
          // WebKit keeps a second, nearly empty web content process ready: the page's is the larger.
          const [own] = footprints.filter((entry) => entry.kind === kind && !others.has(entry.pid)).sort((a, b) => b.bytes - a.bytes);
          if (own) samples.push({ seconds, ...(row && { row }), kind, pid: own.pid, bytes: own.bytes });
        }
      }, (error) => {
        failure = error.message;
        log(`The web view's memory could not be read, so this run has none: ${failure}`);
      }).finally(() => { pending = null; });
    },
    done: async () => { await pending; },
  };
}

const MIB = 1048576;

/** The two processes' first and last footprint and how fast they grew; empty without samples. */
export function memoryLines(samples) {
  return [["web", "Web content process"], ["gpu", "GPU process"]].flatMap(([kind, name]) => {
    const own = (samples ?? []).filter((sample) => sample.kind === kind);
    if (own.length === 0) return [];
    const rate = growthPerMinute(own);
    const mib = (sample) => `${(sample.bytes / MIB).toFixed(0)} MiB at ${clock(sample.seconds * 1000)}`;
    return [`${name}: ${mib(own[0])} to ${mib(own.at(-1))}; ${rate === null ? "too few samples for a rate" : `${rate >= 0 ? "+" : ""}${rate.toFixed(1)} MiB a minute`}${new Set(own.map(({ pid }) => pid)).size > 1 ? "; the process was replaced during the run" : ""}`];
  });
}

/** devicectl cannot delete a file, so a request nobody took is replaced by `{}`, which the app deletes: no check starts later. */
async function withdrawRequest(device, bundleId, log) {
  try {
    await device.writeText(bundleId, REQUEST, "{}\n");
  } catch {
    log("The request could not be withdrawn: the app may start this check the next time it opens.");
  }
}

/** When the app was off the screen during a run (`{ atMs, ms }`, `ms` null while it lasted); null when it does not say. */
const hiddenTimes = (document) => document?.report?.automation?.hidden ?? null;
const hiddenText = (hidden) => hidden.map(({ atMs, ms }) => `from ${clock(atMs)} ${ms === null ? "to the end" : `for ${Math.round(ms / 1000)} s`}`).join(", ");

const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * Every measured row of a run's `report.json` (`{ request, build, thermalAtStart, report }`): the editor's and Play's
 * samples, then the check's own rows. A Soak's rows are in `soakRuns`.
 */
export function reportRows(document) {
  const rows = [];
  for (const scene of document?.report?.scenes ?? []) {
    const name = scene.pass ? `${scene.name} (pass ${scene.pass})` : scene.name;
    const seen = new Map();
    const add = (label, frames, gpuBusy, device) => {
      if (!frames && !gpuBusy) return;
      // A Breakdown and a Profile repeat labels (their baselines): the nth of one run is compared with the nth of the other.
      const count = (seen.get(label) ?? 0) + 1;
      seen.set(label, count);
      rows.push({
        scene: name, label: count > 1 ? `${label} #${count}` : label,
        fps: number(frames?.fps), p95: number(frames?.p95Ms), gpuBusy: number(gpuBusy?.medianMs), thermal: device?.thermal ?? null,
      });
    };
    add("Editor", scene.editor?.frames);
    add("Play", scene.play?.frames);
    for (const sample of scene.play?.benchmark ?? []) {
      const label = sample.view && !sample.label.startsWith(sample.view) ? `${sample.view} ${sample.label}` : sample.label;
      add(label, sample.frames, sample.gpuBusy, sample.device);
    }
  }
  return rows;
}

/** `30 fps, from Automatic`: Play's frame cap in a scene's own sample; null when the report does not say. */
function frameCapText(scene) {
  const cap = scene.play?.frameCap;
  return cap ? `${cap.fps > 0 ? `${cap.fps} fps` : "the display's refresh rate"}${cap.automatic ? ", from Automatic" : ""}` : null;
}

/** Scenes by the frame cap Play ran under: `30 fps, from Automatic (main, FT_World)`. */
function frameCaps(document) {
  const scenes = new Map();
  for (const scene of document?.report?.scenes ?? []) {
    const text = frameCapText(scene);
    if (text) scenes.set(text, [...new Set([...(scenes.get(text) ?? []), scene.name])]);
  }
  return [...scenes].map(([text, names]) => `${text} (${names.join(", ")})`).join("; ");
}

/** The caps a check's own rows run under in place of Play's (`BENCHMARK_FRAME_CAP`, `BREAKDOWN_FRAME_CAP` in the app). */
const SWEEP_CAPS = { benchmark: 240, breakdown: 60 };

export function frameCapLines(document) {
  const caps = frameCaps(document);
  if (!caps) return [];
  const mode = document.report.mode;
  return [`Play's frame cap: ${caps}${SWEEP_CAPS[mode] ? `; the ${mode}'s own rows ran at a cap of ${SWEEP_CAPS[mode]} fps` : ""}`];
}

/** A lower rate under a lower cap is no slower device: a warning where the two runs' Play did not run under one cap. */
function frameCapWarnings(before, after) {
  // A Benchmark compares only its own rows, whose cap is always the same.
  if (before?.report?.mode === "benchmark" && after?.report?.mode === "benchmark") return [];
  const old = new Map((before?.report?.scenes ?? []).map((scene) => [scene.name, scene]));
  const seen = new Set();
  return (after?.report?.scenes ?? []).flatMap((scene) => {
    const match = old.get(scene.name);
    if (!match || seen.has(scene.name)) return [];
    seen.add(scene.name);
    const [was, is] = [frameCapText(match), frameCapText(scene)];
    if (was === is || (match.play?.frameCap && scene.play?.frameCap && match.play.frameCap.fps === scene.play.frameCap.fps)) return [];
    return [`WARNING: the runs are not alike: Play's frame cap in ${scene.name} was ${was ?? "not recorded"} in the baseline and ${is ?? "not recorded"} in this run.`];
  });
}

const shownValue = (value) => (value === null ? "n/a" : value.toFixed(1));

function change(before, after) {
  if (before === null || after === null) return `${shownValue(before)} to ${shownValue(after)}`;
  const delta = after - before;
  const percent = before === 0 ? "" : `, ${delta >= 0 ? "+" : ""}${((delta / before) * 100).toFixed(1)}%`;
  return `${shownValue(before)} to ${shownValue(after)} (${delta >= 0 ? "+" : ""}${delta.toFixed(1)}${percent})`;
}

const clock = (ms) => ms < 0 ? `-${clock(-ms)}` : `${Math.floor(Math.round(ms / 1000) / 60)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;

/** Fewest samples a side for a difference to count. */
const MIN_SAMPLES = 3;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const range = (values) => Math.max(...values) - Math.min(...values);

/**
 * `values` as one group, or as two where they fall apart: the widest gap between neighbours is at least 15% of the
 * larger one and wider than either group's own range. A device that changes its speed between runs reads like this, and the
 * mean or median of both groups is a speed it never ran at. Slowest first.
 */
export function speedGroups(values) {
  const sorted = [...values].sort((a, b) => a - b);
  let at = 0;
  for (let index = 1; index < sorted.length; index++) if (sorted[index] - sorted[index - 1] > (at ? sorted[at] - sorted[at - 1] : 0)) at = index;
  if (!at) return [sorted];
  const [slow, fast] = [sorted.slice(0, at), sorted.slice(at)];
  const gap = fast[0] - slow.at(-1);
  return gap >= 0.15 * fast[0] && gap > Math.max(range(slow), range(fast)) ? [slow, fast] : [sorted];
}

/** Each scene's and profile's samples over the reports of a repeated Benchmark, in the order they ran. */
export function benchmarkCells(documents) {
  const cells = new Map();
  for (const document of documents) {
    for (const scene of document?.report?.scenes ?? []) {
      for (const sample of scene.play?.benchmark ?? []) {
        const fps = number(sample.frames?.fps);
        if (fps === null) continue;
        const key = `${scene.name} ${sample.label}`;
        const cell = cells.get(key) ?? { scene: scene.name, label: sample.label, fps: [], endFps: [], p95: [], cpuLoad: [], gpuLoad: [] };
        cell.fps.push(fps);
        cell.endFps.push(number(sample.runtimeFps));
        cell.p95.push(number(sample.frames.p95Ms));
        cell.cpuLoad.push(number(sample.cpuSynthetic?.minMs));
        cell.gpuLoad.push(number(sample.gpuSynthetic?.ms));
        cells.set(key, cell);
      }
    }
  }
  return cells;
}

const spreadText = (values) => (values.length === 1 ? `${values[0].toFixed(1)} (one sample)`
  : `${median(values).toFixed(1)} (${Math.min(...values).toFixed(1)} to ${Math.max(...values).toFixed(1)}, ${values.length} samples)`);

/** `45.0 (43.3 to 46.5, 7 samples)`, or both groups of a cell that has two speeds. */
function cellText(values) {
  const groups = speedGroups(values);
  return groups.length === 1 ? spreadText(values) : `TWO SPEEDS: ${groups.map((group) => `${spreadText(group)}`).join(" and ")}`;
}

/**
 * Every run's rate over the last second of its window, beside the averages: a device that slows down inside the window
 * averages a rate it never held, and how long it ran fast there, not the build, can then make the difference.
 */
const endText = (values) => values.map(shownValue).join(", ");

/** The repeated Benchmark's cells: median and range of fps, and every sample. */
export function benchmarkLines(documents) {
  const lines = [];
  let scene = null;
  for (const cell of benchmarkCells(documents).values()) {
    if (cell.scene !== scene) lines.push((scene = cell.scene));
    lines.push(`  ${cell.label}: fps ${cellText(cell.fps)}; p95 ms ${spreadText(cell.p95.filter((value) => value !== null))}`, `    each run, fps: ${cell.fps.map((value) => value.toFixed(1)).join(", ")}`);
    if (cell.endFps.some((value) => value !== null)) lines.push(`    each run, fps at the window's end: ${endText(cell.endFps)}`);
    for (const [name, values] of [["CPU", cell.cpuLoad], ["GPU", cell.gpuLoad]]) {
      if (values.some((value) => value !== null)) lines.push(`    each run, ${name} load ms: ${values.map(shownValue).join(", ")}`);
    }
  }
  return lines;
}

/** Medians compared per scene and profile. A difference counts only past both sides' own ranges, with enough samples. */
export function compareBenchmarks(before, after) {
  const old = benchmarkCells(before);
  const lines = [];
  let scene = null;
  for (const [key, cell] of benchmarkCells(after)) {
    if (cell.scene !== scene) lines.push((scene = cell.scene));
    const match = old.get(key);
    if (!match) { lines.push(`  ${cell.label}: only in this run`); continue; }
    old.delete(key);
    const groups = [speedGroups(match.fps), speedGroups(cell.fps)];
    const twoSpeeds = groups.some((entry) => entry.length > 1);
    // Like with like: the faster group of each side, which one group alone is taken to be.
    const [was, is] = groups.map((entry) => entry.at(-1));
    const delta = median(is) - median(was);
    const percent = `${delta >= 0 ? "+" : ""}${((delta / median(was)) * 100).toFixed(1)}%`;
    const verdict = Math.min(was.length, is.length) < MIN_SAMPLES ? `too few samples to compare (${MIN_SAMPLES} a side at least)`
      : Math.abs(delta) <= Math.max(range(was), range(is)) ? `no change shown (${percent}, within the runs' own ranges)`
        : `${delta > 0 ? "FASTER" : "SLOWER"} ${percent}`;
    lines.push(`  ${cell.label}: fps ${cellText(match.fps)} to ${cellText(cell.fps)}: ${twoSpeeds ? "of the faster groups, " : ""}${verdict}`);
    if ([...match.endFps, ...cell.endFps].some((value) => value !== null)) lines.push(`    each run, fps at the window's end: ${endText(match.endFps)} to ${endText(cell.endFps)}`);
  }
  for (const cell of old.values()) lines.push(`  ${cell.scene} ${cell.label}: only in the baseline`);
  return lines;
}

const SOAK_MEASURES = [
  ["fps", (row) => number(row.frames?.fps)],
  ["p95 ms", (row) => number(row.frames?.p95Ms)],
  ["CPU ms", (row) => number(row.cpuMs)],
  ["GPU busy ms", (row) => number(row.gpuBusyMs)],
  ["CPU load ms", (row) => number(row.cpuSyntheticMs)],
  ["GPU load ms", (row) => number(row.gpuSyntheticMs)],
  ["share at 4+ intervals %", (row) => { const share = number(row.frames?.vsync?.[3]); return share === null ? null : share * 100; }],
  ["journal peak lag", (row) => number(row.changeJournal?.peakLag)],
  ["game ticks/s", (row) => number(row.game?.ticksPerSecond)],
  ["script ms", (row) => number(row.game?.scriptMs?.median)],
  ["physics ms", (row) => number(row.game?.physicsMs?.median)],
  ["game answer ms", (row) => number(row.game?.answerMs?.median)],
  ["actors", (row) => number(row.game?.live?.actors)],
  ["bodies", (row) => number(row.game?.live?.bodies)],
  ["moved bodies", (row) => number(row.game?.live?.movedBodies)],
  ["latent waits", (row) => number(row.game?.live?.latentFrames)],
  ["device free MB", (row) => { const bytes = number(row.deviceAvailableBytes); return bytes === null ? null : bytes / 1048576; }],
];
const heatOf = (row) => row.device?.thermal ?? "unknown";
const batteryOf = (row) => (number(row.device?.batteryLevel) === null ? "unknown" : `${Math.round(row.device.batteryLevel * 100)}%${row.device.charging ? " charging" : ""}`);

/** Each scene's Soak: its rows, and the changes of thermal state timed from the start of the soak. */
export function soakRuns(document) {
  return (document?.report?.scenes ?? []).filter((scene) => scene.play?.soak).map((scene) => {
    const { rows = [], startMs = 0, ended = null, load = null } = scene.play.soak;
    const changes = (document.report.deviceStates?.changes ?? [])
      .filter((entry) => entry.atMs >= startMs && entry.from?.thermal !== entry.to?.thermal)
      .map((entry) => ({ atMs: entry.atMs - startMs, from: entry.from?.thermal ?? "unknown", to: entry.to?.thermal ?? "unknown" }));
    return { scene: scene.name, rows, changes, ended, load };
  });
}

const changesText = (changes) => changes.map((entry) => `${clock(entry.atMs)} ${entry.from} to ${entry.to}`).join("; ") || "none";

/** The first rows against the last, three a side or half of a short soak: what the heat cost within the run. */
function soakTrend(rows) {
  const count = Math.min(3, Math.floor(rows.length / 2));
  if (count === 0) return "First rows to last rows: too few rows";
  const mean = (part, read) => {
    const values = part.map(read).filter((value) => value !== null);
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  return `First ${count} rows to last ${count}: ${SOAK_MEASURES.map(([label, read]) => `${label} ${change(mean(rows.slice(0, count), read), mean(rows.slice(-count), read))}`).join("; ")}`;
}

/** How long a reading of the web process takes (`watchMemory`): its footprint is of some moment in that time. */
const MEMORY_READING_MS = 14_000;

/**
 * When each thread's full collections ran, from the start of the soak, and the web process's footprint in the last
 * reading that ended before and the first that began after: what the collection gave back, and what grew meanwhile. The page's
 * are counted from before its scene opened, at negative times.
 */
function fullCollectionLines(rows, samples) {
  const last = rows.findLast((row) => row.collections)?.collections;
  if (!last) return [];
  const readings = (samples ?? []).filter((sample) => sample.kind === "web" && sample.row)
    .map((sample) => ({ atMs: sample.row === 1 ? 0 : rows[sample.row - 2]?.atMs, bytes: sample.bytes })).filter(({ atMs }) => atMs !== undefined);
  const mib = (reading) => (reading ? `${(reading.bytes / MIB).toFixed(0)}` : "?");
  return [["page", last.page], ["game", last.worker]].map(([name, counts]) => {
    if (!counts) return `  Full garbage collections, ${name}: not counted`;
    const each = counts.fullAtMs.map((atMs) => `${clock(atMs)} (${mib(readings.findLast((reading) => reading.atMs + MEMORY_READING_MS <= atMs))} to ${mib(readings.find((reading) => reading.atMs >= atMs))} MiB)`);
    return `  Full garbage collections, ${name}: ${counts.full} of ${counts.all}${each.length > 0 ? `, at ${each.join(", ")}` : ""}`;
  });
}

export function soakLines(document, samples) {
  return soakRuns(document).flatMap(({ scene, rows, changes, ended, load }) => [
    `Soak of ${scene} (the CPU and GPU loads are fixed work: more ms means a slower device)${ended ? `, ENDED EARLY: ${ended}` : ""}`,
    ...rows.map((row) => `  ${clock(row.atMs)}: ${SOAK_MEASURES.map(([label, read]) => `${label} ${shownValue(read(row))}`).join(", ")}, thermal ${heatOf(row)}, battery ${batteryOf(row)}`),
    `  ${soakTrend(rows)}`,
    `  Thermal state changes: ${changesText(changes)}`,
    ...(load ? [`  Scene opened at ${clock(load.openedMs)}, Play started at ${clock(load.playStartedMs)}, loaded at ${clock(load.playLoadedMs)}`] : []),
    ...fullCollectionLines(rows, samples),
  ]);
}

/** What a soak left out or did besides playing: two unlike ones are never compared as equals. */
const soakKind = (document) => JSON.stringify(document?.request?.options?.soak ? { probes: document.request.options.soak.probes, restart: document.request.options.soak.restartPlayAtMinutes } : {});

function compareSoaks(before, after) {
  const old = new Map(soakRuns(before).map((soak) => [soak.scene, soak]));
  return soakRuns(after).flatMap((soak) => {
    const match = old.get(soak.scene);
    if (!match) return [`Soak of ${soak.scene}: only in this run`];
    const lines = [`Soak of ${soak.scene}`];
    for (let index = 0; index < Math.max(match.rows.length, soak.rows.length); index++) {
      const [was, is] = [match.rows[index], soak.rows[index]];
      lines.push(was && is
        ? `  ${clock(was.atMs)} and ${clock(is.atMs)}: ${SOAK_MEASURES.map(([label, read]) => `${label} ${change(read(was), read(is))}`).join("; ")}; thermal ${heatOf(was)} to ${heatOf(is)}; battery ${batteryOf(was)} to ${batteryOf(is)}`
        : `  ${clock((was ?? is).atMs)}: only in ${was ? "the baseline" : "this run"}`);
    }
    for (const [name, run] of [["Baseline", match], ["This run", soak]]) {
      lines.push(`  ${name}: ${soakTrend(run.rows)}`, `  ${name}: thermal state changes: ${changesText(run.changes)}${run.ended ? `; ENDED EARLY: ${run.ended}` : ""}`);
    }
    return lines;
  });
}

/** The heat a run started at: the app's own reading, else the first this script saw while the check ran. */
const startHeat = ({ document, run }) => document?.thermalAtStart ?? run?.thermal?.[0]?.state ?? null;

/** `before` and `after`: `{ document, run }`, the run's `report.json` and this script's `run.json` (null when absent). */
export function compareRuns(before, after) {
  const lines = ["Compared with the baseline (before to after):"];
  const heat = [startHeat(before), startHeat(after)];
  if (heat[0] === null || heat[1] === null) {
    lines.push(`WARNING: the heat at the start is unknown for ${heat[0] === null ? "the baseline" : "this run"}, so the runs may not be comparable.`);
  } else if (heat[0] !== heat[1]) {
    lines.push(`WARNING: NOT COMPARABLE: the baseline started at thermal state ${heat[0]} and this run at ${heat[1]}. Repeat them at the same heat (--wait-for-thermal).`);
  } else lines.push(`Both runs started at thermal state ${heat[0]}.`);
  const modes = [before, after].map(({ document }) => document?.report?.mode ?? "unknown");
  for (const [name, { document }] of [["the baseline", before], ["this run", after]]) {
    const hidden = hiddenTimes(document);
    if (hidden === null) lines.push(`WARNING: ${name} does not say whether the app stayed on screen.`);
    else if (hidden.length > 0) lines.push(`WARNING: NOT A MEASUREMENT: during ${name} the app was off the screen ${hiddenText(hidden)}.`);
  }
  const narrowing = [before, after].map(({ document }) => document?.report?.narrowing ?? null);
  if (JSON.stringify(narrowing[0]) !== JSON.stringify(narrowing[1])) {
    lines.push(`WARNING: the runs are not alike: the baseline ran ${narrowing[0] ? JSON.stringify(narrowing[0]) : "plain"} and this run ${narrowing[1] ? JSON.stringify(narrowing[1]) : "plain"}.`);
  }
  const dropped = [before, after].map(({ document }) => document?.report?.automation?.dropEditorWorldDuringPlay === true);
  if (dropped[0] !== dropped[1]) lines.push(`WARNING: the runs are not alike: only ${dropped[0] ? "the baseline" : "this run"} dropped the editor's world during Play.`);
  if (soakKind(before.document) !== soakKind(after.document)) lines.push(`WARNING: the soaks are not alike: ${soakKind(before.document)} and ${soakKind(after.document)}.`);
  lines.push(...frameCapWarnings(before.document, after.document));
  for (const [name, { run }] of [["Baseline", before], ["This run", after]]) lines.push(...memoryLines(run?.memory).map((line) => `${name}: ${line}`));
  if (modes[0] !== modes[1]) lines.push(`WARNING: the runs are different checks: ${modes[0]} and ${modes[1]}.`);
  // One 5 s sample says little on a device with two speeds: a Benchmark's rows are only ever compared as repeats.
  if (modes[0] === "benchmark" && modes[1] === "benchmark") return [...lines, ...compareBenchmarks([before.document], [after.document])];
  const key = (row) => JSON.stringify([row.scene, row.label]);
  const old = new Map(reportRows(before.document).map((row) => [key(row), row]));
  let scene = null;
  const heading = (row) => {
    if (row.scene !== scene) lines.push((scene = row.scene));
  };
  for (const row of reportRows(after.document)) {
    heading(row);
    const match = old.get(key(row));
    old.delete(key(row));
    const hotter = match && match.thermal !== row.thermal ? `; DIFFERENT HEAT: thermal ${match.thermal ?? "unknown"} to ${row.thermal ?? "unknown"}` : "";
    lines.push(match
      ? `  ${row.label}: fps ${change(match.fps, row.fps)}; p95 ms ${change(match.p95, row.p95)}; GPU busy ms ${change(match.gpuBusy, row.gpuBusy)}${hotter}`
      : `  ${row.label}: only in this run`);
  }
  for (const row of old.values()) {
    heading(row);
    lines.push(`  ${row.label}: only in the baseline`);
  }
  return [...lines, ...compareSoaks(before.document, after.document)];
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

async function readRun(directory) {
  return { document: await readJson(join(directory, "report.json")), run: await readJson(join(directory, "run.json")).catch(() => null) };
}

const OUTCOMES = {
  finished: ["success", "The check finished."],
  failed: ["failed", "The check failed"],
  crashed: ["crashed", "The app stopped during the check"],
  "heartbeat-lost": ["heartbeat-lost", "The app gave no sign of life for 60 seconds during the check (it crashed, froze, or the iPad was locked)"],
  timeout: ["timeout", "The check did not finish in time; it may still be running on the iPad"],
  "connection-lost": ["connection-lost", "The iPad could not be reached for 60 seconds; the check may still be running on it"],
};

/** The runs in `directory`: a repeated Benchmark's numbered folders, or the one run it holds. An interrupted one is left out. */
async function readRuns(directory) {
  const numbered = (await readdir(directory)).filter((name) => /^\d+$/.test(name)).sort((a, b) => a - b);
  if (numbered.length === 0) return [await readRun(directory)];
  const runs = await Promise.all(numbered.map((name) => readRun(join(directory, name)).catch(() => null)));
  return runs.filter((entry) => entry?.document?.report && !hiddenTimes(entry.document)?.length);
}

/** Runs the whole command, `--repeat` times over where asked, and returns its exit code. */
export async function runCheck(argv, options = {}) {
  const { env = process.env, log = console.log, id } = options;
  let parsed;
  try {
    parsed = parseCheckArguments(argv, env);
  } catch (error) {
    if (!(error instanceof CheckError)) throw error;
    log(error.message);
    return error.exitCode;
  }
  const { repeat, baseline } = parsed;
  if (repeat === 1 && !(baseline && await isRepeated(resolve(baseline)))) return runOnce(argv, options);
  // Each run is a whole one, without --repeat, --baseline or --out, which this one answers for.
  const args = withoutOptions(argv[0] === "--" ? argv.slice(1) : argv, ["repeat", "baseline", "out", "allow-interrupted", "wait-for-thermal"]);
  const name = id ?? createRunId(parsed.request.check);
  const out = parsed.out ? resolve(parsed.out) : join(repoRoot, ".cache/ipad", name);
  let earlier;
  try {
    if ((await readdir(out).catch(() => [])).length > 0) throw usage(`${out} already holds files; choose another --out.`);
    earlier = baseline && await readRuns(resolve(baseline)).catch(() => {
      throw usage(`--baseline needs the folder of an earlier run or repeat: ${baseline}`);
    });
  } catch (error) {
    if (!(error instanceof CheckError)) throw error;
    log(error.message);
    return error.exitCode;
  }
  let worst = EXIT.success;
  for (let index = 1; index <= repeat; index++) {
    log(`Run ${index} of ${repeat}`);
    const code = await runOnce([...args, "--wait-for-thermal", parsed.request.waitForThermal?.state ?? "nominal", "--out", join(out, String(index))], { ...options, id: `${name}-${index}` });
    if (code === EXIT.success) continue;
    worst = code;
    if (code === EXIT.interrupted) log("This run is left out of the figures.");
    else { log(`Stopped after run ${index}.`); break; }
  }
  const runs = await readRuns(out).catch(() => []);
  const documents = runs.map(({ document }) => document);
  if (documents.length === 0) return worst;
  log(`${documents.length} of ${repeat} runs, in ${out}:`);
  for (const line of benchmarkLines(documents)) log(line);
  if (earlier) {
    log(`Compared with the baseline's ${earlier.length} run${earlier.length === 1 ? "" : "s"} (baseline to this):`);
    const kinds = [earlier[0]?.document, documents[0]].map((document) => JSON.stringify(document?.report?.narrowing?.commands ?? null));
    if (kinds[0] !== kinds[1]) log(`WARNING: the runs are not alike: commands ${kinds[0]} and ${kinds[1]}.`);
    for (const line of compareBenchmarks(earlier.map(({ document }) => document), documents)) log(line);
  }
  return worst;
}

const isRepeated = async (directory) => (await readdir(directory).catch(() => [])).some((name) => /^\d+$/.test(name));

/** `argv` without the named options and their values. */
function withoutOptions(argv, names) {
  const kept = [];
  for (let index = 0; index < argv.length; index++) {
    const name = names.find((entry) => argv[index] === `--${entry}` || argv[index].startsWith(`--${entry}=`));
    if (name === undefined) kept.push(argv[index]);
    else if (argv[index] === `--${name}` && name !== "allow-interrupted") index++;
  }
  return kept;
}

/** One run, and its comparison with one baseline run; returns the exit code. */
async function runOnce(argv, { env = process.env, connect = connectIPad, log = console.log, sleep, now, id, installedPath = INSTALLED_PATH } = {}) {
  try {
    const options = parseCheckArguments(argv, env);
    const request = { id: id ?? createRunId(options.request.check), ...options.request };
    const out = options.out ? resolve(options.out) : join(repoRoot, ".cache/ipad", request.id);
    const existing = await readFile(join(out, "run.json")).catch(() => null);
    if (existing) throw usage(`${out} already holds a run; choose another --out.`);
    const baseline = options.baseline && await readRun(resolve(options.baseline)).catch(() => {
      throw usage(`--baseline needs the folder of an earlier run, with its report.json: ${options.baseline}`);
    });
    if (baseline && hiddenTimes(baseline.document)?.length > 0 && !options.allowInterrupted) {
      throw usage(`The baseline was interrupted (the app was off the screen ${hiddenText(hiddenTimes(baseline.document))}), so it is no measurement. Choose another, or pass --allow-interrupted.`);
    }

    const device = await connect(options.device);
    const app = await device.app(options.bundleId);
    if (!app) {
      throw new DeviceError("not-installed", `${options.bundleId} is not installed on the iPad.`);
    }
    if (await device.locked()) throw new DeviceError("locked", "The iPad is locked.");

    const installed = options.bundleId === DEV_BUNDLE_ID ? await readInstalled(app, installedPath) : null;
    log(`Starting ${request.id} on the iPad (${device.model}).`);
    if (installed) log(`Installed build: ${installed.commit}${installed.dirty ? " with uncommitted changes" : ""}, ${installed.installedAt}`);
    else log("The commit of the installed build is unknown: it was not installed from this checkout.");
    const { outcome, status, thermal, error, longestGapSeconds, otherApps, memory } = await followRun({
      device, app, memory: options.memory, bundleId: options.bundleId, request, timeoutMs: options.timeoutMinutes * 60_000, log, sleep, now,
    });

    await mkdir(out, { recursive: true });
    const collected = [];
    const missing = [];
    for (const name of ["report.txt", "report.json", "status.json"]) {
      const copied = await device.copyFrom(options.bundleId, `${AUTOMATION}/runs/${request.id}/${name}`, join(out, name)).catch(() => false);
      (copied ? collected : missing).push(name);
    }
    const document = collected.includes("report.json") ? await readJson(join(out, "report.json")).catch(() => null) : null;
    const pictures = [];
    for (const { picture } of (document?.report?.scenes ?? []).flatMap((scene) => scene.play?.benchmark ?? [])) {
      // Written by the app; it may name nothing but a file of the pictures folder.
      if (!/^pictures\/[A-Za-z0-9_-]+\.jpg$/.test(picture ?? "")) continue;
      await mkdir(join(out, "pictures"), { recursive: true });
      if (await device.copyFrom(options.bundleId, `${AUTOMATION}/runs/${request.id}/${picture}`, join(out, picture)).catch(() => false)) pictures.push(picture);
    }
    const hidden = hiddenTimes(document);
    const interrupted = hidden && hidden.length > 0;
    await memory?.done();
    const samples = memory?.samples;
    const growth = samples && Object.fromEntries(["web", "gpu"].map((kind) => [kind, growthPerMinute(samples.filter((sample) => sample.kind === kind))]));
    let crashLogs;
    const stopped = outcome === "crashed" || outcome === "heartbeat-lost";
    // A Soak that ran to its end too: iOS writes a resource report (`cpu_resource`) about a process it limited.
    if (stopped || request.check === "soak") {
      // By the iPad's clock, as its log times are.
      const since = Date.parse(status?.startedAt) || 0;
      const copy = () => device.copyCrashLogs(options.bundleId, since, out).catch(() => null);
      crashLogs = await copy();
      if (stopped && !crashLogs?.length) {
        await (sleep ?? delay)(CRASH_LOG_WAIT_MS);
        crashLogs = await copy();
      }
    }
    await writeFile(join(out, "run.json"), `${JSON.stringify({ request, bundleId: options.bundleId, installed, outcome, interrupted, hidden, longestGapSeconds, otherApps, ...(samples && { memory: samples, memoryGrowthMiBPerMinute: growth }), ...(crashLogs !== undefined && { crashLogs }), thermal }, null, 2)}\n`);

    const [code, message] = OUTCOMES[outcome];
    log(`${message}${error ? `: ${error}` : ""}`);
    log(`Files: ${out} (${[...collected, "run.json"].join(", ")})`);
    if (pictures.length > 0) log(`Pictures: ${pictures.length} in ${join(out, "pictures")}`);
    if (missing.length > 0) log(`Not on the iPad: ${missing.join(", ")}`);
    if (thermal.length > 0) log(`Thermal state: ${thermal.map(({ seconds, state }) => `${state ?? "unknown"} at ${seconds} s`).join(", ")}; at the end ${status?.thermal ?? "unknown"}`);
    if (otherApps?.length > 0) log(`Other apps started during the run: ${otherApps.map(({ name, seenAtSeconds }) => `${name} (seen at ${seenAtSeconds} s)`).join(", ")}`);
    if (crashLogs !== undefined) {
      log(crashLogs === null ? "The iPad's crash logs could not be read."
        : crashLogs.length > 0 ? `Crash logs: ${crashLogs.join(", ")}` : "The iPad has no crash or memory log of our app or WebKit since the run started.");
    }
    for (const line of memoryLines(samples)) log(line);
    if (interrupted) log(`INTERRUPTED: the app was off the screen ${hiddenText(hidden)} (m:ss into the run), so this run is no measurement.`);
    else if (hidden === null) log(`The report does not say whether the app stayed on screen; the longest gap between two statuses was ${longestGapSeconds} s.`);
    if (document?.report?.scenes) {
      const { scenes } = document.report;
      const failing = scenes.filter((scene) => scene.passed === false);
      log(`Scenes: ${scenes.length - failing.length} of ${scenes.length} passed${failing.length > 0 ? `; failed: ${failing.map((scene) => scene.name).join(", ")}` : ""}`);
      for (const line of [...frameCapLines(document), ...soakLines(document, samples)]) log(line);
    }
    if (baseline) {
      if (interrupted && !options.allowInterrupted) log("No comparison: this run was interrupted. --allow-interrupted compares it anyway.");
      else if (document?.report) for (const line of compareRuns(baseline, { document, run: { thermal, memory: samples } })) log(line);
      else log("No comparison: this run brought back no readable report.");
    }
    return interrupted && outcome === "finished" ? EXIT.interrupted : EXIT[code];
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
