import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceError } from "./ios-device-control.mjs";
import { recordInstalled } from "./ios-installed.mjs";
import { benchmarkLines, compareBenchmarks, compareRuns, createRunId, frameCapLines, parseCheckArguments, reportRows, runCheck, soakLines, speedGroups } from "./ipad-check.mjs";

const ROOT = "Library/Application Support/Haptic/Automation";
const DEV = "no.hideout.babylonslate.dev";

/** An iPad whose app follows `script`: called with the seconds since the last launch, it returns the status or null. */
function fakeIPad({ script = () => null, files = {}, installed = true, locked = false, relaunch, unreachableFrom = Infinity, apps = () => [], crashLogs = () => [], footprints = () => [] } = {}) {
  let time = 1_000_000;
  let launchedAt = null;
  const state = { files: new Map(Object.entries(files)), launches: [], writes: [], requests: [] };
  const request = () => JSON.parse(state.requests[0]);
  const advance = () => {
    if (launchedAt === null) return;
    const seconds = (time - launchedAt) / 1000;
    const status = (state.launches.length > 1 && relaunch ? relaunch : script)(seconds, state);
    if (status) state.files.set(`${ROOT}/runs/${request().id}/status.json`, JSON.stringify({ id: request().id, updatedAt: String(time), ...status }));
  };
  const reach = () => {
    if (launchedAt !== null && time - launchedAt >= unreachableFrom * 1000) throw new DeviceError("device", "The connection was lost.");
  };
  const device = {
    model: "iPad",
    app: async (bundleId) => (installed ? { bundleIdentifier: bundleId, url: "file:///install-1/" } : null),
    locked: async () => locked,
    launch: async (bundleId) => {
      reach();
      state.launches.push(bundleId);
      launchedAt = time;
    },
    appProcesses: async () => [
      { name: "App", path: "file:///install-1/App", pid: 1 + state.launches.length }, { name: "Notes", path: "file:///notes/Notes", pid: 100 },
      ...apps(launchedAt === null ? -1 : (time - launchedAt) / 1000),
    ],
    webProcessIds: async () => [900],
    webFootprints: async () => footprints((time - launchedAt) / 1000),
    copyCrashLogs: async (...args) => crashLogs((time - launchedAt) / 1000, ...args),
    readText: async (bundleId, path) => {
      reach();
      advance();
      return state.files.get(path) ?? null;
    },
    writeText: async (bundleId, path, text) => {
      reach();
      state.writes.push([bundleId, path, text]);
      if (path === `${ROOT}/request.json`) state.requests.push(text);
      state.files.set(path, text);
    },
    copyFrom: async (bundleId, path, destination) => {
      reach();
      if (!state.files.has(path)) return false;
      await writeFile(destination, state.files.get(path));
      return true;
    },
  };
  return { state, connect: async () => device, now: () => time, sleep: async (ms) => { time += ms; } };
}

async function check(t, ipad, args = ["--check", "quick"], extra = {}) {
  const out = await mkdtemp(join(tmpdir(), "ipad-check-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const lines = [];
  const code = await runCheck([...args, "--out", out], { env: {}, id: "run-1", installedPath: join(out, "no-record.json"), log: (line) => lines.push(line), ...ipad, ...extra });
  return { code, out, lines, text: lines.join("\n") };
}

const running = (stage, thermal = "nominal") => ({ state: "running", stage, thermal });

test("a finished run sends the request, starts the app once and brings the files back", async (t) => {
  const ipad = fakeIPad({
    script: (seconds) => (seconds < 10 ? running("main") : seconds < 20 ? running("main", "fair") : { state: "finished", stage: "done", thermal: "fair" }),
    files: {
      [`${ROOT}/runs/run-1/report.txt`]: "report",
      [`${ROOT}/runs/run-1/report.json`]: JSON.stringify({ report: { mode: "quick", scenes: [{ name: "main", passed: true }, { name: "FT_2D", passed: false }] } }),
    },
  });
  const { code, out, lines, text } = await check(t, ipad);
  assert.equal(code, 0);
  assert.deepEqual(ipad.state.launches, [DEV]);
  assert.deepEqual(ipad.state.writes.map(([bundleId, path]) => [bundleId, path]), [[DEV, `${ROOT}/request.json`]]);
  assert.deepEqual(JSON.parse(ipad.state.requests[0]), { id: "run-1", check: "quick" });
  assert.equal(await readFile(join(out, "report.txt"), "utf8"), "report");
  assert.equal(JSON.parse(await readFile(join(out, "status.json"), "utf8")).state, "finished");
  assert.deepEqual(JSON.parse(await readFile(join(out, "run.json"), "utf8")).thermal, [{ seconds: 5, state: "nominal" }, { seconds: 10, state: "fair" }]);
  // One line per change of state, stage or heat, not per poll.
  assert.deepEqual(lines.filter((line) => line.startsWith("[")), [
    "[5 s] running: main (thermal nominal)", "[10 s] running: main (thermal fair)", "[20 s] finished: done (thermal fair)",
  ]);
  assert.match(text, /1 of 2 passed; failed: FT_2D/);
});

test("nothing is written or started when there is no iPad, it is locked, or the app is missing", async (t) => {
  const none = await check(t, { connect: async () => { throw new DeviceError("no-device", "No paired iPad is connected."); } });
  assert.deepEqual([none.code, none.text], [3, "No paired iPad is connected."]);
  for (const [options, code, message] of [
    [{ locked: true }, 4, /locked. Unlock it/],
    [{ installed: false }, 5, /not installed.*ios:device/],
  ]) {
    const ipad = fakeIPad(options);
    const result = await check(t, ipad);
    assert.equal(result.code, code);
    assert.match(result.text, message);
    assert.deepEqual([ipad.state.writes, ipad.state.launches], [[], []]);
  }
});

test("a request nobody takes in 60 seconds is withdrawn, so no check starts later", async (t) => {
  const ipad = fakeIPad();
  const { code, text } = await check(t, ipad);
  assert.equal(code, 6);
  assert.match(text, /no automation, or is a release build/);
  assert.equal(ipad.state.files.get(`${ROOT}/request.json`), "{}\n");
  assert.equal(ipad.state.launches.length, 1);
});

test("a launch that fails withdraws the request and keeps its own reason", async (t) => {
  const ipad = fakeIPad();
  const device = await ipad.connect();
  device.launch = async () => { throw new DeviceError("locked", "The iPad is locked."); };
  assert.equal((await check(t, ipad)).code, 4);
  assert.equal(ipad.state.files.get(`${ROOT}/request.json`), "{}\n");
});

test("a rejected request fails with the app's reason, and an older rejection is ignored", async (t) => {
  const invalid = `${ROOT}/runs/invalid/status.json`;
  const files = { [invalid]: JSON.stringify({ state: "failed", error: "old", updatedAt: "1" }) };
  const rejecting = fakeIPad({
    files,
    script: (seconds, state) => { if (seconds >= 10) state.files.set(invalid, JSON.stringify({ state: "failed", error: "unknown check", updatedAt: "2" })); },
  });
  const rejected = await check(t, rejecting);
  assert.equal(rejected.code, 9);
  assert.match(rejected.text, /rejected the request: unknown check/);
  assert.equal((await check(t, fakeIPad({ files }))).code, 6);
});

test("a heartbeat that stops for 60 seconds starts the app once more without a request and collects the partial report", async (t) => {
  const stopped = { updatedAt: "same", ...running("FT_World") };
  const ipad = fakeIPad({
    script: () => stopped,
    relaunch: (seconds, state) => {
      if (seconds < 10) return null;
      state.files.set(`${ROOT}/runs/run-1/report.txt`, "partial");
      return { state: "crashed", stage: "FT_World", thermal: "serious" };
    },
  });
  const { code, out } = await check(t, ipad);
  assert.equal(code, 7);
  assert.equal(ipad.state.launches.length, 2);
  assert.equal(ipad.state.requests.length, 1);
  assert.equal(await readFile(join(out, "report.txt"), "utf8"), "partial");

  const silent = fakeIPad({ script: () => stopped, relaunch: () => null });
  assert.equal((await check(t, silent)).code, 7);
  assert.equal(silent.state.launches.length, 2);
});

test("failed, crashed and timed out runs, and a lost connection, have their own exit codes", async (t) => {
  for (const [options, args, code, message] of [
    [{ script: () => ({ state: "failed", error: "scene missing" }) }, [], 9, /The check failed: scene missing/],
    [{ script: () => ({ state: "crashed" }) }, [], 10, /stopped during the check/],
    [{ script: () => running("main") }, ["--timeout-minutes", "3"], 8, /did not finish in time/],
    [{ script: () => running("main"), unreachableFrom: 30 }, [], 11, /could not be reached for 60 seconds.*connection was lost/],
  ]) {
    const ipad = fakeIPad(options);
    const result = await check(t, ipad, ["--check", "quick", ...args]);
    assert.equal(result.code, code);
    assert.match(result.text, message);
    assert.equal(ipad.state.launches.length, 1);
  }
});

test("a connection that drops for less than a minute does not end the run", async (t) => {
  const ipad = fakeIPad({ script: (seconds) => (seconds < 80 ? running("main") : { state: "finished" }) });
  const device = await ipad.connect();
  const read = device.readText;
  const start = ipad.now();
  device.readText = async (...args) => {
    const seconds = (ipad.now() - start) / 1000;
    if (seconds >= 20 && seconds < 70) throw new DeviceError("device", "dropped");
    return read(...args);
  };
  assert.equal((await check(t, ipad)).code, 0);
});

test("options become the request of the file contract", () => {
  assert.deepEqual(
    parseCheckArguments(["--", "--check", "soak", "--minutes", "12", "--scene", "FT_World", "--quality", "high", "--row-seconds", "30", "--wait-for-thermal", "nominal"]).request,
    {
      check: "soak",
      options: { soak: { scene: "FT_World", minutes: 12, rowSeconds: 30, quality: "high" } },
      waitForThermal: { state: "nominal", maxMinutes: 20 },
    },
  );
  assert.deepEqual(parseCheckArguments(["--check", "soak", "--no-probes", "--restart-play-at", "11", "--commands", "framesinflight off"]).request, {
    check: "soak", options: { commands: ["framesinflight off"], soak: { probes: false, restartPlayAtMinutes: 11 } },
  });
  assert.deepEqual(parseCheckArguments(["--check", "breakdown", "--breakdown-method", "water", "--all-scenes"]).request, {
    check: "breakdown", options: { breakdownMethod: "water", allScenes: true },
  });
  assert.deepEqual(parseCheckArguments(["--check", "benchmark", "--scenes", "FT_World, main", "--tiers", "low,medium", "--commands", "discardsamples off", "--commands", "gpuprobe on"]).request, {
    check: "benchmark", options: { scenes: ["FT_World", "main"], tiers: ["low", "medium"], commands: ["discardsamples off", "gpuprobe on"] },
  });
  assert.deepEqual(parseCheckArguments(["--check", "soak", "--minutes", "12", "--drop-editor-world-during-play"]).request, {
    check: "soak", options: { dropEditorWorldDuringPlay: true, soak: { minutes: 12 } },
  });
  const plain = parseCheckArguments(["--check", "full"], { HAPTIC_IOS_DEVICE: "Bench" });
  assert.deepEqual([plain.request, plain.bundleId, plain.device], [{ check: "full" }, DEV, "Bench"]);
  assert.equal(parseCheckArguments(["--check", "full", "--device", "Other"], { HAPTIC_IOS_DEVICE: "Bench" }).device, "Other");
});

test("the time limit leaves room for the soak and the wait to cool down", () => {
  const limit = (...args) => parseCheckArguments(["--check", ...args]).timeoutMinutes;
  assert.ok(limit("soak", "--minutes", "60") > 60);
  assert.equal(limit("quick", "--wait-for-thermal", "fair", "--max-wait-minutes", "45") - limit("quick"), 45);
  assert.equal(limit("quick", "--timeout-minutes", "2"), 2);
});

test("wrong arguments are refused before the iPad is touched", async () => {
  for (const args of [
    [], ["--check", "nap"], ["--check", "quick", "--minutes", "5"], ["--check", "quick", "--all-scenes"],
    ["--check", "soak", "--minutes", "0"], ["--check", "soak", "--minutes", "ten"], ["--check", "soak", "--minutes", "61"], ["--check", "soak", "--row-seconds", "5"], ["--check", "soak", "--restart-play-at", "15"], ["--check", "quick", "--no-probes"],
    ["--check", "soak", "--quality", "best"],
    ["--check", "quick", "--wait-for-thermal", "serious"], ["--check", "quick", "--max-wait-minutes", "5"],
    ["--check", "quick", "--scenes", "main"], ["--check", "full", "--tiers", "low"], ["--check", "benchmark", "--tiers", "best"], ["--check", "benchmark", "--scenes", "main,"],
    ["--check", "quick", "--repeat", "3"], ["--check", "benchmark", "--repeat", "1.5"], ["--check", "quick", "--unknown"], ["--check", "quick", "--baseline", "/nonexistent"],
  ]) {
    const code = await runCheck(args, { env: {}, log: () => {}, connect: () => assert.fail("connected") });
    assert.equal(code, 2, args.join(" "));
  }
});

test("a run never overwrites an earlier run's folder", async (t) => {
  const ipad = fakeIPad({ script: () => ({ state: "finished" }) });
  const { out } = await check(t, ipad);
  assert.equal(await runCheck(["--check", "quick", "--out", out], { env: {}, log: () => {}, connect: () => assert.fail("connected") }), 2);
});

test("run ids fit the contract and differ within one second", () => {
  const now = new Date("2026-12-25T09:08:07.000Z");
  assert.equal(createRunId("breakdown", now, "ab12"), "breakdown-20261225-090807-ab12");
  assert.match(createRunId("breakdown", now), /^[a-z0-9-]{1,40}$/);
  assert.ok(new Set(Array.from({ length: 20 }, () => createRunId("quick", now))).size > 1);
});

const frames = (fps, p95Ms) => ({ fps, p95Ms });
const report = (rows, { mode = "benchmark", thermalAtStart = "nominal", hidden = [], dropEditorWorldDuringPlay } = {}) => ({
  thermalAtStart, report: { mode, automation: { hidden, dropEditorWorldDuringPlay }, scenes: [{ name: "main", play: { frames: frames(60, 17), benchmark: rows } }] },
});
const hot = { thermal: "serious" };
const cool = { thermal: "nominal" };

test("the comparison pairs rows by scene and label and shows both values with the change", () => {
  const before = { document: report([
    { label: "high", frames: frames(40, 30), gpuBusy: { medianMs: 20 }, device: cool },
    { label: "baseline", frames: frames(50, 20) }, { label: "baseline", frames: frames(48, 21) },
    { label: "ultra", frames: frames(20, 60) },
  ], { mode: "breakdown" }), run: null };
  const after = { document: report([
    { label: "high", frames: frames(50, 24), gpuBusy: { medianMs: 15 }, device: hot },
    { label: "baseline", frames: frames(50, 20) }, { label: "baseline", frames: frames(60, 21) },
    { label: "low", frames: frames(60, 17) },
  ], { mode: "breakdown" }), run: null };
  assert.deepEqual(compareRuns(before, after), [
    "Compared with the baseline (before to after):",
    "Both runs started at thermal state nominal.",
    "main",
    "  Play: fps 60.0 to 60.0 (+0.0, +0.0%); p95 ms 17.0 to 17.0 (+0.0, +0.0%); GPU busy ms n/a to n/a",
    "  high: fps 40.0 to 50.0 (+10.0, +25.0%); p95 ms 30.0 to 24.0 (-6.0, -20.0%); GPU busy ms 20.0 to 15.0 (-5.0, -25.0%); DIFFERENT HEAT: thermal nominal to serious",
    "  baseline: fps 50.0 to 50.0 (+0.0, +0.0%); p95 ms 20.0 to 20.0 (+0.0, +0.0%); GPU busy ms n/a to n/a",
    "  baseline #2: fps 48.0 to 60.0 (+12.0, +25.0%); p95 ms 21.0 to 21.0 (+0.0, +0.0%); GPU busy ms n/a to n/a",
    "  low: only in this run",
    "  ultra: only in the baseline",
  ]);
});

/** A Benchmark's report: FT_World with these fps by tier. */
const benchmark = (tiers, extra = {}) => ({
  thermalAtStart: "nominal", report: { mode: "benchmark", automation: { hidden: [] }, ...extra, scenes: [{
    name: "FT_World", play: { benchmark: Object.entries(tiers).map(([label, fps]) => ({ label, frames: frames(fps, 1500 / fps), cpuSynthetic: { minMs: 14 }, gpuSynthetic: { ms: 40 } })) },
  }] },
});

test("samples at two speeds are told apart, and a plain spread or trend is not", () => {
  // An A16 iPad's own runs of one build.
  assert.deepEqual(speedGroups([15.2, 41.2, 39.3, 39.6, 40.7, 14.9, 38.3]), [[14.9, 15.2], [38.3, 39.3, 39.6, 40.7, 41.2]]);
  assert.deepEqual(speedGroups([34.5, 43.3, 46.5, 41.4, 46.3, 44.2, 44.9]), [[34.5], [41.4, 43.3, 44.2, 44.9, 46.3, 46.5]]);
  for (const values of [[45], [44, 45, 46], [30, 36, 42, 48], [59, 60, 60, 59.4]]) assert.equal(speedGroups(values).length, 1, values.join(" "));
});

test("a difference counts only past both sides' own ranges, between like speeds and with three samples a side", () => {
  const compare = (before, after) => compareBenchmarks(before.map((fps) => benchmark({ low: fps })), after.map((fps) => benchmark({ low: fps })))[1];
  assert.match(compare([44, 45, 46], [45, 46, 47]), /fps 45\.0 \(44\.0 to 46\.0, 3 samples\) to 46\.0 .*: no change shown \(\+2\.2%, within the runs' own ranges\)/);
  assert.match(compare([21, 22, 22], [37, 38, 38]), /: FASTER \+72\.7%$/);
  assert.match(compare([37, 38, 38], [21, 22, 22]), /: SLOWER -42\.1%$/);
  assert.match(compare([45], [34]), /too few samples/);
  // One side was slow in every other run: no regression.
  assert.match(compare([44, 45, 46], [34, 45, 34, 46, 44]), /TWO SPEEDS: 34\.0 .* and 45\.0 .*: of the faster groups, no change shown \(\+0\.0%/);
});

test("each run's rate at its window's end stands beside the averages, which a drop inside the window raises", () => {
  // Two sets that end equally slow; the second's windows opened sooner before the drop.
  const run = (fps, end) => {
    const document = benchmark({ medium: fps });
    document.report.scenes[0].play.benchmark[0].runtimeFps = end;
    return document;
  };
  const before = [run(22, 17), run(23, 18), run(22, 17)];
  const after = [run(31, 18), run(30, 17), run(31, null)];
  assert.ok(benchmarkLines(after).includes("    each run, fps at the window's end: 18.0, 17.0, n/a"));
  assert.ok(compareBenchmarks(before, after).includes("    each run, fps at the window's end: 17.0, 18.0, 17.0 to 18.0, 17.0, n/a"));
  // A report without the rate gets no line.
  assert.ok(!benchmarkLines([benchmark({ medium: 22 })]).some((line) => line.includes("window's end")));
});

test("--repeat runs the whole Benchmark again and again, each from nominal heat, and compares medians", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "ipad-repeat-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  const repeat = async (folder, speeds, args = []) => {
    const lines = [];
    const requests = [];
    let run = 0;
    const code = await runCheck(["--check", "benchmark", "--repeat", String(speeds.length), "--tiers", "low", "--out", join(out, folder), ...args], {
      env: {}, id: "rep", installedPath: join(out, "none.json"), log: (line) => lines.push(line),
      sleep: async (ms) => { await ipad.sleep(ms); }, now: () => ipad.now(),
      connect: async () => {
        run += 1;
        const extra = speeds[run - 1] === null ? { automation: { hidden: [{ atMs: 1, ms: 2 }] } } : {};
        ipad = fakeIPad({ script: () => ({ state: "finished" }), files: {
          [`${ROOT}/runs/rep-${run}/report.json`]: JSON.stringify(benchmark({ low: speeds[run - 1] ?? 5 }, extra)),
        } });
        const device = await ipad.connect();
        return { ...device, launch: async (...launch) => { requests.push(JSON.parse(ipad.state.requests[0])); return device.launch(...launch); } };
      },
    });
    return { code, text: lines.join("\n"), requests };
  };
  let ipad = fakeIPad();
  const first = await repeat("before", [44, 45, 46]);
  assert.equal(first.code, 0);
  assert.deepEqual(first.requests.map(({ id }) => id), ["rep-1", "rep-2", "rep-3"]);
  assert.ok(first.requests.every(({ waitForThermal, options }) => waitForThermal.state === "nominal" && options.tiers[0] === "low"));
  assert.match(first.text, /low: fps 45\.0 \(44\.0 to 46\.0, 3 samples\)/);
  assert.match(first.text, /each run, fps: 44\.0, 45\.0, 46\.0/);
  assert.match(first.text, /each run, GPU load ms: 40\.0, 40\.0, 40\.0/);
  // An interrupted run keeps its code and stays out of the figures.
  const second = await repeat("after", [60, null, 61, 62], ["--baseline", join(out, "before")]);
  assert.equal(second.code, 12);
  assert.match(second.text, /3 of 4 runs/);
  assert.match(second.text, /low: fps 45\.0 .* to 61\.0 .*: FASTER \+35\.6%/);
});

test("runs that started at different or unknown heat, or are different checks, are called out", () => {
  const at = (thermalAtStart, mode, seen) => ({ document: report([], { mode, thermalAtStart }), run: seen ? { thermal: [{ state: seen }] } : null });
  assert.match(compareRuns(at("nominal"), at("serious"))[1], /NOT COMPARABLE.*nominal.*serious/);
  assert.match(compareRuns(at(null), at("fair"))[1], /unknown for the baseline/);
  // The app's own reading wins over the first one this script saw, which can be later and hotter.
  assert.match(compareRuns(at("nominal", "quick", "fair"), at("nominal"))[1], /Both runs started at thermal state nominal/);
  assert.match(compareRuns(at(null, "quick", "fair"), at("fair"))[1], /Both runs started at thermal state fair/);
  assert.match(compareRuns(at("fair", "quick"), at("fair", "full"))[2], /different checks: quick and full/);
});

const soakRow = (minute, fps, load, thermal, batteryLevel = 0.8) => ({
  atMs: minute * 60_000, frames: { ...frames(fps, 20), vsync: [0.5, 0.25, 0, 0.25] }, cpuMs: 8, gpuBusyMs: 12, cpuSyntheticMs: load, gpuSyntheticMs: load / 2, changeJournal: { entries: 5, maxLag: 3, peakLag: 900 }, deviceAvailableBytes: 2000 * 1048576,
  game: { ticksPerSecond: 50, scriptMs: { median: 3, p95: 4 }, physicsMs: { median: 2, p95: 3 }, answerMs: { median: 9, p95: 20 }, live: { actors: 300, bodies: 50, movedBodies: 6, latentFrames: 9 } },
  device: { thermal, lowPowerMode: false, batteryLevel, charging: true },
});
const soak = (rows, changes = []) => ({
  thermalAtStart: "nominal",
  report: { mode: "soak", automation: { hidden: [] }, deviceStates: { changes }, scenes: [{ name: "main", play: { benchmark: [], soak: { startMs: 30_000, ended: null, rows } } }] },
});
const heatChange = (atMs, from, to) => ({ atMs, from: { thermal: from }, to: { thermal: to } });

test("a soak shows each row, its first three rows against its last three, and when the heat changed", () => {
  const rows = [soakRow(1, 60, 10, "nominal"), soakRow(2, 60, 10, "nominal"), soakRow(3, 60, 10, "fair"), soakRow(4, 45, 12, "fair"),
    soakRow(5, 30, 15, "serious"), soakRow(6, 30, 15, "serious"), soakRow(7, 30, 15, "serious", 0.75)];
  // The first change came while the scene loaded, before the soak; the last changed only Low Power Mode.
  const lines = soakLines(soak(rows, [heatChange(10_000, "fair", "nominal"), heatChange(180_000, "nominal", "fair"), heatChange(300_000, "fair", "serious"), heatChange(310_000, "serious", "serious")]));
  assert.equal(lines.length, 1 + 7 + 2);
  assert.equal(lines[7], "  7:00: fps 30.0, p95 ms 20.0, CPU ms 8.0, GPU busy ms 12.0, CPU load ms 15.0, GPU load ms 7.5, share at 4+ intervals % 25.0, journal peak lag 900.0, game ticks/s 50.0, script ms 3.0, physics ms 2.0, game answer ms 9.0, actors 300.0, bodies 50.0, moved bodies 6.0, latent waits 9.0, device free MB 2000.0, thermal serious, battery 75% charging");
  assert.match(lines[8], /First 3 rows to last 3: fps 60\.0 to 30\.0 \(-30\.0, -50\.0%\).*CPU load ms 10\.0 to 15\.0 \(\+5\.0, \+50\.0%\)/);
  assert.equal(lines[9], "  Thermal state changes: 2:30 nominal to fair; 4:30 fair to serious");
});

test("a soak tells when each thread's full collections ran and the web process's footprint around each", () => {
  const counted = (row, page, worker) => ({ ...row, collections: { page, worker } });
  const rows = [soakRow(1, 60, 10, "nominal"), soakRow(2, 60, 10, "nominal"),
    counted(soakRow(3, 60, 10, "nominal"), { all: 40, full: 3, fullAtMs: [-42_000, 75_000, 130_000] }, { all: 9, full: 0, fullAtMs: [] })];
  // Row 1 is read as the soak starts, rows 2 and 3 as the row before each ends; a reading takes some 14 s.
  const web = (row, mib) => ({ kind: "web", row, pid: 1, seconds: 40 + row * 60, bytes: mib * 1048576 });
  const lines = soakLines(soak(rows), [{ ...web(1, 7), kind: "gpu" }, web(1, 900), web(2, 1500), web(3, 1200)]);
  assert.deepEqual(lines.slice(-2), [
    // At 1:15 the reading of row 2, begun at 1:00, had just ended; none began after 2:10.
    "  Full garbage collections, page: 3 of 40, at -0:42 (? to 900 MiB), 1:15 (1500 to 1200 MiB), 2:10 (1500 to ? MiB)",
    "  Full garbage collections, game: 0 of 9",
  ]);
  assert.equal(soakLines(soak([counted(rows[0], { all: 1, full: 0, fullAtMs: [] }, null)])).at(-1), "  Full garbage collections, game: not counted");
  assert.doesNotMatch(soakLines(soak([rows[0]])).join("\n"), /garbage/);
});

test("two soaks are compared row by row, with each run's own trend", () => {
  const before = { document: soak([soakRow(1, 60, 10, "nominal"), soakRow(2, 30, 15, "serious"), soakRow(3, 30, 15, "serious")]), run: null };
  const after = { document: soak([soakRow(1, 60, 10, "nominal"), soakRow(2, 45, 12, "fair")], [heatChange(90_000, "nominal", "fair")]), run: null };
  const text = compareRuns(before, after).join("\n");
  assert.match(text, /2:00 and 2:00: fps 30\.0 to 45\.0 \(\+15\.0, \+50\.0%\).*thermal serious to fair/);
  assert.match(text, /3:00: only in the baseline/);
  assert.match(text, /Baseline: First 1 rows to last 1: fps 60\.0 to 30\.0/);
  assert.match(text, /This run: thermal state changes: 1:00 nominal to fair/);
});

test("a report's pictures come back, only from the run's own folder, and unlike runs are told apart", async (t) => {
  const rows = [{ label: "low", picture: "pictures/main-low.jpg" }, { label: "high", picture: "../../request.json" }];
  const document = report(rows);
  document.report.narrowing = { commands: ["discardsamples off"] };
  const ipad = fakeIPad({ script: () => ({ state: "finished" }), files: {
    [`${ROOT}/runs/run-1/report.json`]: JSON.stringify(document), [`${ROOT}/runs/run-1/pictures/main-low.jpg`]: "jpeg",
  } });
  const { out, text } = await check(t, ipad);
  assert.equal(await readFile(join(out, "pictures/main-low.jpg"), "utf8"), "jpeg");
  assert.match(text, /Pictures: 1 in/);
  assert.match(compareRuns({ document: report([]) }, { document }).join("\n"), /not alike: the baseline ran plain and this run \{"commands":\["discardsamples off"\]\}/);
});

test("a run says which frame cap Play ran under, and two runs under different caps are told apart", () => {
  const under = (frameCap, mode = "soak") => ({ document: { report: { mode, scenes: [{ name: "main", play: { benchmark: [], frameCap } }, { name: "FT_World", play: { benchmark: [], frameCap } }] } } });
  const [automatic, chosen, display] = [{ fps: 30, automatic: true }, { fps: 30, automatic: false }, { fps: 0, automatic: false }];
  assert.deepEqual(frameCapLines(under(automatic).document), ["Play's frame cap: 30 fps, from Automatic (main, FT_World)"]);
  assert.deepEqual(frameCapLines(under(display, "benchmark").document), ["Play's frame cap: the display's refresh rate (main, FT_World); the benchmark's own rows ran at a cap of 240 fps"]);
  assert.deepEqual(frameCapLines(under(undefined).document), []);
  const compared = (before, after) => compareRuns(before, after).filter((line) => line.includes("frame cap"));
  assert.deepEqual(compared(under(display), under(automatic))[0], "WARNING: the runs are not alike: Play's frame cap in main was the display's refresh rate in the baseline and 30 fps, from Automatic in this run.");
  assert.equal(compared(under(undefined), under(automatic)).length, 2);
  // One rate, whoever chose it; and a Benchmark's rows run at its own cap.
  assert.deepEqual(compared(under(chosen), under(automatic)), []);
  assert.deepEqual(compared(under(display, "benchmark"), under(automatic, "benchmark")), []);
});

test("two runs of which one dropped the editor's world during Play are told apart", () => {
  const ran = (drop) => ({ document: report([], { dropEditorWorldDuringPlay: drop }) });
  assert.match(compareRuns(ran(false), ran(true)).join("\n"), /WARNING: the runs are not alike: only this run dropped the editor's world during Play\./);
  assert.match(compareRuns(ran(true), ran(false)).join("\n"), /only the baseline dropped/);
  assert.doesNotMatch(compareRuns(ran(true), ran(true)).join("\n"), /editor's world/);
});

test("a run during which the app left the screen is interrupted, and is compared only on request", async (t) => {
  const interrupted = JSON.stringify(report([], { hidden: [{ atMs: 65_000, ms: 12_000 }, { atMs: 90_000, ms: null }] }));
  const run = (text, args = []) => check(t, fakeIPad({ script: () => ({ state: "finished" }), files: { [`${ROOT}/runs/run-1/report.json`]: text } }), ["--check", "quick", ...args]);
  const clean = await run(JSON.stringify(report([])));
  assert.equal(clean.code, 0);
  assert.equal(JSON.parse(await readFile(join(clean.out, "run.json"), "utf8")).interrupted, false);

  const broken = await run(interrupted, ["--baseline", clean.out]);
  assert.equal(broken.code, 12);
  assert.match(broken.text, /INTERRUPTED: the app was off the screen from 1:05 for 12 s, from 1:30 to the end/);
  assert.match(broken.text, /No comparison: this run was interrupted/);
  const kept = JSON.parse(await readFile(join(broken.out, "run.json"), "utf8"));
  assert.deepEqual([kept.interrupted, kept.hidden.length], [true, 2]);

  assert.equal(await runCheck(["--check", "quick", "--baseline", broken.out], { env: {}, log: () => {}, connect: () => assert.fail("connected") }), 2);
  const allowed = await run(JSON.stringify(report([])), ["--baseline", broken.out, "--allow-interrupted"]);
  assert.equal(allowed.code, 0);
  assert.match(allowed.text, /NOT A MEASUREMENT: during the baseline/);
});

test("other apps that start during the run are kept by name; ours and those already running are not", async (t) => {
  const mail = { name: "Mail", path: "file:///mail/Mail", pid: 200 };
  const ipad = fakeIPad({ script: (seconds) => (seconds < 95 ? running("main") : { state: "finished" }), apps: (seconds) => (seconds >= 50 ? [mail] : []) });
  const { out, text } = await check(t, ipad);
  assert.deepEqual(JSON.parse(await readFile(join(out, "run.json"), "utf8")).otherApps, [{ name: "Mail", seenAtSeconds: 60 }]);
  assert.match(text, /Other apps started during the run: Mail \(seen at 60 s\)/);
});

test("a crashed run brings the crash logs since its start, looking again for one written late", async (t) => {
  const startedAt = "2026-12-25T10:00:00.000Z";
  const asked = [];
  const crashLogs = (seconds, bundleId, since) => {
    asked.push([bundleId, since]);
    return seconds >= 30 ? ["JetsamEvent-2026-12-25-110500.ips"] : [];
  };
  const { code, out, text } = await check(t, fakeIPad({ script: () => ({ state: "crashed", startedAt }), crashLogs }));
  assert.equal(code, 10);
  assert.deepEqual(asked, [[DEV, Date.parse(startedAt)], [DEV, Date.parse(startedAt)]]);
  assert.match(text, /Crash logs: JetsamEvent-2026-12-25-110500\.ips/);
  assert.deepEqual(JSON.parse(await readFile(join(out, "run.json"), "utf8")).crashLogs, ["JetsamEvent-2026-12-25-110500.ips"]);
  // A Soak is looked over even when it finished, once: iOS reports a process it limited.
  const limited = await check(t, fakeIPad({ script: () => ({ state: "finished", startedAt }), crashLogs: () => ["com.apple.WebKit.GPU.cpu_resource-2026-12-25-110500.ips"] }), ["--check", "soak"]);
  assert.equal(limited.code, 0);
  assert.match(limited.text, /Crash logs: com\.apple\.WebKit\.GPU\.cpu_resource/);
  const finished = fakeIPad({ script: () => ({ state: "finished" }), crashLogs: () => assert.fail("looked for crash logs") });
  assert.equal((await check(t, finished)).code, 0);
});

test("a Soak samples its own web view's memory at each row, gives the growth, and leaves other apps' processes out", async (t) => {
  const MIB = 1048576;
  const stage = (seconds) => `main: soaking, row ${Math.floor(seconds / 30) + 1} of 10`;
  const options = {
    script: (seconds) => (seconds < 300 ? running(stage(seconds)) : { state: "finished" }),
    footprints: (seconds) => [{ kind: "web", pid: 10, bytes: (1000 + seconds * 1.5) * MIB }, { kind: "gpu", pid: 11, bytes: 100 * MIB }, { kind: "web", pid: 900, bytes: 9000 * MIB }, { kind: "web", pid: 12, bytes: 22 * MIB }],
  };
  const { out, text } = await check(t, fakeIPad(options), ["--check", "soak"]);
  const run = JSON.parse(await readFile(join(out, "run.json"), "utf8"));
  assert.deepEqual([...new Set(run.memory.map(({ pid }) => pid))], [10, 11]);
  assert.deepEqual(run.memory.filter(({ kind }) => kind === "web").map(({ row }) => row), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(Math.abs(run.memoryGrowthMiBPerMinute.web - 90) < 0.01);
  assert.match(text, /Web content process: 1008 MiB at 0:05 to 14\d\d MiB at 4:30; \+90\.0 MiB a minute/);
  assert.match(text, /GPU process: .*\+0\.0 MiB a minute/);
  // Off, and on elsewhere, only where asked.
  const refuse = () => assert.fail("sampled");
  assert.equal((await check(t, fakeIPad({ ...options, footprints: refuse }), ["--check", "soak", "--no-memory"])).code, 0);
  assert.equal((await check(t, fakeIPad({ script: () => ({ state: "finished" }), footprints: refuse }))).code, 0);
  // A Mac that may not trace says so once, and the run goes on.
  const failing = await check(t, fakeIPad({ ...options, footprints: () => { throw new Error("not authorized"); } }), ["--check", "soak"]);
  assert.equal(failing.code, 0);
  assert.equal(failing.lines.filter((line) => /memory could not be read.*not authorized/.test(line)).length, 1);
});

test("a run's longest silence is kept, by the iPad's clock", async (t) => {
  const times = [0, 5, 10, 40, 45];
  const ipad = fakeIPad({ script: (seconds) => {
    const beat = Math.min(Math.floor(seconds / 5) - 1, times.length - 1);
    if (beat < 0) return null;
    return { ...(beat === times.length - 1 ? { state: "finished" } : running("main")), updatedAt: new Date(times[beat] * 1000).toISOString() };
  } });
  const { code, out, text } = await check(t, ipad);
  assert.equal(code, 0);
  assert.equal(JSON.parse(await readFile(join(out, "run.json"), "utf8")).longestGapSeconds, 30);
  // No report came back, so nothing says whether the app stayed on screen.
  assert.match(text, /does not say whether the app stayed on screen; the longest gap between two statuses was 30 s/);
});

test("a run keeps the commit of the installed build, unless the app was installed by something else", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ipad-installed-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const installedPath = join(directory, "installed.json");
  const kept = async () => {
    const { out } = await check(t, fakeIPad({ script: () => ({ state: "finished" }) }), undefined, { installedPath });
    return JSON.parse(await readFile(join(out, "run.json"), "utf8")).installed;
  };
  const source = { commit: "abc123", dirty: true };
  await recordInstalled({ url: "file:///install-1/" }, source, { path: installedPath, now: new Date("2026-12-25T10:00:00.000Z") });
  assert.deepEqual(await kept(), { ...source, installedAt: "2026-12-25T10:00:00.000Z" });
  await recordInstalled({ url: "file:///install-0/" }, source, { path: installedPath });
  assert.equal(await kept(), null);
});

test("the passes of a Breakdown's A/B and the views of a Profile stay separate rows", () => {
  const sample = { label: "shadows off", frames: frames(60, 17) };
  const rows = reportRows({ report: { scenes: [
    { name: "FT_World", pass: 1, play: { benchmark: [sample] } },
    { name: "FT_World", pass: 2, play: { benchmark: [{ ...sample, view: "Rooms" }, { ...sample, view: "Rooms", label: "Rooms shadows off" }] } },
  ] } });
  assert.deepEqual(rows.map(({ scene, label }) => `${scene}: ${label}`), [
    "FT_World (pass 1): shadows off", "FT_World (pass 2): Rooms shadows off", "FT_World (pass 2): Rooms shadows off #2",
  ]);
});
