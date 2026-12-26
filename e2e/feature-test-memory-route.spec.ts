import { writeFileSync } from "node:fs";
import type { CDPSession, Page } from "@playwright/test";
import { writeHeapSnapshot } from "./live-heap";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { graphicsAdapter } from "./play-performance-fixture";
import { setPreviewScene } from "./preview-parity";
import { webContentMemory, type ProcessMemory } from "./process-memory";
import { expect, test } from "./profile-context";
import type { SerializedScene } from "../packages/core/src/index.ts";
import { keepPageUnisolated } from "./snapshot-transport";
import { watchWebKitHeap, type WebKitHeap } from "./webkit-heap";
import {
  createFeatureTestProject,
  FEATURE_TEST_SCENES,
  openFeatureTestScene,
  seedEngineSettings,
  waitForTextureEncodes,
  type FeatureTestSceneName,
} from "./feature-test-project";

/**
 * Local FeatureTest route for a long Play's memory outside the page's JavaScript heap. Opt-in: HAPTIC_PERF_MEMORY_PLAY=1,
 * through playwright.perf.config.ts only: `perf-gpu` (Chromium) or `perf-webkit`, the engine the iOS app runs in.
 *
 * Plays one Feature Test scene for HAPTIC_PERF_MEMORY_MS and reads, every HAPTIC_PERF_MEMORY_EVERY_MS, the web content
 * process's physical footprint and its kinds of memory (macOS), the messages the page got from the game worker by kind
 * with their transferred bytes, and in Chromium the heaps and ArrayBuffer bytes of the page and of the worker. It reads
 * once more after Stop. It asserts that the route ran cleanly, and growth only when HAPTIC_PERF_MEMORY_BUDGET is set.
 *
 * Env: HAPTIC_PERF_SCENES (one of the Feature Test scenes, default main), HAPTIC_PERF_MEMORY_TRANSPORT (`transfer`, the
 *      default: no cross-origin isolation, as in the iOS app; or `shared`), HAPTIC_PERF_MEMORY_MS (default 600000),
 *      HAPTIC_PERF_MEMORY_EVERY_MS (default 30000), HAPTIC_PERF_WARMUP_MS (Play before the first reading, default 15000),
 *      HAPTIC_PERF_QUALITY (default medium), HAPTIC_PERF_COMMANDS (console commands before the warm-up, `;` between),
 *      HAPTIC_PERF_MEMORY_BUDGET (footprint megabytes per minute over the second half, unset: no limit),
 *      HAPTIC_PERF_ALLOCATIONS_AFTER_MS (turn the `allocations` console command on this far into each Play, unset: never),
 *      HAPTIC_PERF_MEMORY_PROFILE=1 (Chromium: the page's allocations by function, plain objects and collected ones
 *      included, which no browser tells a page; names need a build that is not minified),
 *      HAPTIC_PERF_MEMORY_WEBKIT_HEAP=1 (WebKit: its collections, its memory by kind and what is alive by class at both
 *      ends of a Play, `webkit-heap.ts`),
 *      HAPTIC_PERF_MEMORY_SNAPSHOTS=1 with HAPTIC_PERF_OUT (Chromium: the page's heap snapshot at both ends),
 *      HAPTIC_PERF_MEMORY_ZONES (with the main scene: comma list of zones, `none` or their actor id prefix such as `phys`
 *      or `fx+audio`; each is then played for HAPTIC_PERF_MEMORY_ZONE_MS, default 180000, in a main scene that holds no
 *      other zone's actors, to find what grows; `=<console command>` plays the whole scene with that command instead,
 *      such as `=holdframes off`), HAPTIC_PERF_LABEL, HAPTIC_PERF_OUT (extra report path, rewritten at every reading).
 */
const ENABLED = process.env.HAPTIC_PERF_MEMORY_PLAY === "1";
const number = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
};
const SCENE = (process.env.HAPTIC_PERF_SCENES ?? "main") as FeatureTestSceneName;
const TRANSPORT = process.env.HAPTIC_PERF_MEMORY_TRANSPORT ?? "transfer";
const PLAY_MS = number("HAPTIC_PERF_MEMORY_MS", 600_000);
const EVERY_MS = number("HAPTIC_PERF_MEMORY_EVERY_MS", 30_000);
const WARMUP_MS = number("HAPTIC_PERF_WARMUP_MS", 15_000);
const QUALITY = process.env.HAPTIC_PERF_QUALITY ?? "medium";
const COMMANDS = (process.env.HAPTIC_PERF_COMMANDS ?? "").split(";").map((command) => command.trim()).filter(Boolean);
const BUDGET = process.env.HAPTIC_PERF_MEMORY_BUDGET === undefined ? null : number("HAPTIC_PERF_MEMORY_BUDGET", Infinity);
const ZONES = (process.env.HAPTIC_PERF_MEMORY_ZONES ?? "").split(",").map((zone) => zone.trim()).filter(Boolean);
const ZONE_MS = number("HAPTIC_PERF_MEMORY_ZONE_MS", 180_000);
/** WebKit: how far apart a Play's full collections are asked for, to read what each stretch left; unset: none before its end. */
const COLLECT_EVERY_MS = process.env.HAPTIC_PERF_MEMORY_COLLECT_EVERY_MS ? Number(process.env.HAPTIC_PERF_MEMORY_COLLECT_EVERY_MS) : null;
/** When the `allocations` console command is turned on, into each Play; unset: never. */
const ALLOCATIONS_AFTER_MS = process.env.HAPTIC_PERF_ALLOCATIONS_AFTER_MS === undefined ? null : number("HAPTIC_PERF_ALLOCATIONS_AFTER_MS", 0);
const OUT = process.env.HAPTIC_PERF_OUT;
/** Chromium: what each Play allocated from its first reading to its last, collected or not, by function. */
const PROFILE = process.env.HAPTIC_PERF_MEMORY_PROFILE === "1";
/** WebKit: its collections and memory by kind over the Play, and what is alive by class at both ends. */
const WEBKIT_HEAP = ["1", "watch"].includes(process.env.HAPTIC_PERF_MEMORY_WEBKIT_HEAP ?? "");
/** Listens without snapshots, which leave a heap whose full collections take many times as long. */
const WATCH_ONLY = process.env.HAPTIC_PERF_MEMORY_WEBKIT_HEAP === "watch";
const SNAPSHOTS = process.env.HAPTIC_PERF_MEMORY_SNAPSHOTS === "1" && Boolean(OUT);

type MessageCount = { count: number; bytes: number };
type HeapUsage = { usedMb: number; embedderMb: number | null; buffersMb: number | null };
type PageReading = {
  ticks: number | null;
  drawn: number | null;
  objects: Record<string, number> | null;
  received: Record<string, MessageCount>;
  repeatedFrames: unknown;
  /** Where the view's camera is, which the main scene moves along its tour. */
  camera: number[] | null;
  /** Each thread's newest table of the `allocations` console command. */
  allocations: Record<string, string>;
  /** Each thread's garbage collections since `collections on` (`HAPTIC_PERF_COMMANDS`), without an inspector. */
  collections: Record<"page" | "worker", { all: number; full: number; fullAtMs: number[] } | null> | null;
};
type Reading = PageReading & { atMs: number; processes: ProcessMemory[]; heaps: Record<string, HeapUsage> };

/** A page frame this long after the one before is kept (`installFrameLog`). */
const LONG_FRAME_MS = 20;

/** Keeps when each long page frame ended and how long it was, in a typed array, so the log itself leaves no garbage. */
function installFrameLog(longMs: number): void {
  const log = { frames: 0, count: 0, long: new Float64Array(60_000) };
  (globalThis as unknown as { __frameLog: typeof log }).__frameLog = log;
  let last = 0;
  const tick = (now: number) => {
    if (last > 0) {
      log.frames += 1;
      if (now - last > longMs && log.count + 2 <= log.long.length) {
        log.long[log.count++] = performance.timeOrigin + now;
        log.long[log.count++] = now - last;
      }
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Keeps how long the game worker takes for each message it gets, a frame's ticks included, and when it ended. A worker's
 * handler runs between a capturing listener and one added after it.
 */
function installTickLog(): void {
  const scope = globalThis as unknown as { __tickLog?: { count: number; log: Float64Array } };
  if (scope.__tickLog) return;
  const kept = (scope.__tickLog = { count: 0, log: new Float64Array(400_000) });
  let from = 0;
  addEventListener("message", () => { from = performance.now(); }, { capture: true });
  addEventListener("message", () => {
    const now = performance.now();
    // Short messages are no frame.
    if (now - from < 0.5 || kept.count + 2 > kept.log.length) return;
    kept.log[kept.count++] = performance.timeOrigin + now;
    kept.log[kept.count++] = now - from;
  });
}

/** Counts every message a worker sends the page, by kind, with the bytes of the buffers it carries. */
function installMessageLedger(): void {
  const received: Record<string, { count: number; bytes: number }> = {};
  (globalThis as unknown as { __memoryMessages: typeof received }).__memoryMessages = received;
  const note = (kind: string, payload: unknown) => {
    const entry = (received[kind] ??= { count: 0, bytes: 0 });
    entry.count += 1;
    if (payload instanceof ArrayBuffer) entry.bytes += payload.byteLength;
    else if (payload && typeof payload === "object")
      for (const key in payload) {
        const value = (payload as Record<string, unknown>)[key];
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) entry.bytes += value.byteLength;
      }
  };
  const Native = globalThis.Worker;
  globalThis.Worker = class extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener("message", (event: MessageEvent) => {
        const message = event.data as { channel?: string; payload?: unknown } | null;
        if (typeof message?.channel !== "string") return;
        if (message.channel === "commands") for (const command of message.payload as Array<{ type: string }>) note(`batched ${command.type}`, command);
        const type = message.channel === "command" ? ` ${(message.payload as { type: string }).type}` : "";
        note(message.channel + type, message.payload);
      });
    }
  };
}

const readPage = (page: Page): Promise<PageReading> =>
  page.evaluate(() => {
    const host = globalThis as unknown as {
      __hapticPlayTest?: {
        tickIndex(): number | null;
        measuredScene(): { activeCamera?: { globalPosition: { x: number; y: number; z: number } } | null } | null;
        allocationReports(): Record<string, string>;
        collections(): PageReading["collections"];
        liveObjectCounts(): Record<string, number>;
        rendering(): { presentation?: { drawn: number }; repeatedFrames?: unknown } | null;
      };
      __memoryMessages: Record<string, { count: number; bytes: number }>;
    };
    const position = host.__hapticPlayTest?.measuredScene()?.activeCamera?.globalPosition;
    return {
      ticks: host.__hapticPlayTest?.tickIndex() ?? null,
      drawn: host.__hapticPlayTest?.rendering()?.presentation?.drawn ?? null,
      objects: host.__hapticPlayTest?.liveObjectCounts() ?? null,
      received: structuredClone(host.__memoryMessages),
      repeatedFrames: host.__hapticPlayTest?.rendering()?.repeatedFrames ?? null,
      camera: position ? [position.x, position.y, position.z].map((value) => Math.round(value * 10) / 10) : null,
      allocations: { ...host.__hapticPlayTest?.allocationReports() },
      collections: host.__hapticPlayTest?.collections() ?? null,
    };
  });

/** Runs a console command in the game, not through the console panel, whose layout differs by device. */
async function command(page: Page, line: string): Promise<void> {
  const result = await page.evaluate((text) => (globalThis as unknown as {
    __hapticPlayTest: { executeConsoleCommand(line: string): Promise<{ success: boolean; output: string }> };
  }).__hapticPlayTest.executeConsoleCommand(text), line);
  expect(result, line).toMatchObject({ success: true });
}

/**
 * Has a thread collect its garbage where no page can ask for it: it allocates and drops untouched buffers, which the
 * collector counts and the process's footprint does not, until the collector runs. What goes was garbage.
 */
const collectByAllocating = async (): Promise<void> => {
  for (let index = 0; index < 96; index += 1) {
    void new ArrayBuffer(64 * 1024 * 1024).byteLength;
    if (index % 8 === 7) await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

type ProfileNode = { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children?: ProfileNode[] };

/** The functions that allocated most, in kilobytes per second, each with the callers that asked for most of it. */
function topAllocators(head: ProfileNode, seconds: number) {
  const sites = new Map<string, { bytes: number; callers: Map<string, number> }>();
  let total = 0;
  const name = ({ callFrame }: ProfileNode) => `${callFrame.functionName || "(anonymous)"} ${callFrame.url.replace(/^.*\//, "")}:${callFrame.lineNumber + 1}`;
  const walk = (node: ProfileNode, stack: string[]) => {
    const own = name(node);
    if (node.selfSize > 0) {
      total += node.selfSize;
      const site = sites.get(own) ?? { bytes: 0, callers: new Map<string, number>() };
      site.bytes += node.selfSize;
      const from = stack.slice(0, 5).join(" < ");
      site.callers.set(from, (site.callers.get(from) ?? 0) + node.selfSize);
      sites.set(own, site);
    }
    for (const child of node.children ?? []) walk(child, [own, ...stack]);
  };
  walk(head, []);
  const rate = (bytes: number) => Math.round(bytes / 1024 / seconds * 10) / 10;
  return {
    totalKbPerSecond: rate(total),
    functions: [...sites].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 60).map(([site, { bytes, callers }]) => ({
      site, kbPerSecond: rate(bytes),
      callers: [...callers].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([from, part]) => ({ from, kbPerSecond: rate(part) })),
    })),
  };
}

/** One DevTools session per thread: the page's and, attached as each starts, its workers'. */
async function watchHeaps(page: Page, cdp: CDPSession) {
  const workers = new Map<string, { sessionId: string; url: string }>();
  const waiting = new Map<number, (result: Record<string, number>) => void>();
  let lastId = 0;
  cdp.on("Target.attachedToTarget", ({ sessionId, targetInfo }) => {
    if (targetInfo.type === "worker") workers.set(sessionId, { sessionId, url: targetInfo.url });
  });
  cdp.on("Target.detachedFromTarget", ({ sessionId }) => workers.delete(sessionId));
  cdp.on("Target.receivedMessageFromTarget", ({ message }) => {
    const { id, result } = JSON.parse(message) as { id?: number; result?: Record<string, number> };
    if (id !== undefined) waiting.get(id)?.(result ?? {});
  });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  const askWorker = async (sessionId: string, method: string): Promise<Record<string, number> | null> => {
    const id = ++lastId;
    const answer = new Promise<Record<string, number> | null>((resolve) => {
      waiting.set(id, resolve);
      setTimeout(() => resolve(null), 10_000);
    });
    await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method }) });
    return answer;
  };
  const usage = (value: Record<string, number>): HeapUsage => {
    const mb = (bytes: number | undefined) => (bytes === undefined ? null : Math.round((bytes / 1048576) * 10) / 10);
    return { usedMb: mb(value.usedSize) ?? 0, embedderMb: mb(value.embedderHeapUsedSize), buffersMb: mb(value.backingStorageSize) };
  };
  /** Live memory by thread, each after a forced collection, so what is read is held. */
  return async (): Promise<Record<string, HeapUsage>> => {
    await cdp.send("HeapProfiler.collectGarbage");
    const heaps: Record<string, HeapUsage> = { page: usage((await cdp.send("Runtime.getHeapUsage")) as unknown as Record<string, number>) };
    for (const { sessionId, url } of workers.values()) {
      await askWorker(sessionId, "HeapProfiler.collectGarbage");
      const value = await askWorker(sessionId, "Runtime.getHeapUsage");
      if (value) heaps[url.replace(/^.*\//, "")] = usage(value);
    }
    return heaps;
  };
}

/** Megabytes per minute of the least-squares line through the largest process's footprint readings. */
function footprintGrowth(readings: Reading[]): number | null {
  const points = readings.flatMap((reading) => (reading.processes[0] ? [[reading.atMs / 60_000, reading.processes[0].footprintMb] as const] : []));
  if (points.length < 2) return null;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  const variance = points.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0);
  return Math.round((points.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) / variance) * 10) / 10;
}

/** The main scene with only `zone`'s actors beside those no zone owns; the tour's camera and path always stay. */
function onlyZone(source: SerializedScene, zone: string): SerializedScene {
  const kept = new Set(zone.split("+"));
  const actors = source.actors.filter((actor) => {
    const owner = /^ft-([a-z0-9]+)-/.exec(actor.id)?.[1];
    return !owner || kept.has(owner) || /camera/i.test(actor.id);
  });
  const ids = new Set(actors.map((actor) => actor.id));
  return { ...source, actors: actors.map((actor) => (actor.parentId && !ids.has(actor.parentId) ? { ...actor, parentId: null } : actor)) };
}

test.skip(!ENABLED, "FeatureTest memory route; set HAPTIC_PERF_MEMORY_PLAY=1 to run it.");

test("FeatureTest long Play memory route", async ({ page, browserName, playwright }, testInfo) => {
  test.setTimeout(PLAY_MS * 1.5 + 30 * 60_000 + ZONES.length * (ZONE_MS + 6 * 60_000));
  expect(Object.keys(FEATURE_TEST_SCENES)).toContain(SCENE);
  expect(["shared", "transfer"]).toContain(TRANSPORT);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  if (TRANSPORT === "transfer") await keepPageUnisolated(page);
  await page.addInitScript(installMessageLedger);
  await page.addInitScript(installFrameLog, LONG_FRAME_MS);
  await seedEngineSettings(page);
  const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  const readHeaps = cdp ? await watchHeaps(page, cdp) : async () => ({});
  // From the start of the editor: which full collection came last before Play decides whether WebKit starts more in it.
  const marks: Record<string, number> = {};
  let heap: WebKitHeap | null = null, heapStartedAt = 0;
  const mark = (name: string) => { if (heap) marks[name] = Date.now() - heapStartedAt; };
  if (WEBKIT_HEAP && browserName === "webkit")
    page.on("domcontentloaded", () => {
      // A new page of the editor is another process: listen to the last one.
      heapStartedAt = Date.now();
      void watchWebKitHeap(page).then((watched) => { heap = watched; }, (error: Error) => { pageErrors.push(`WebKit heap: ${error.message}`); });
    });
  await createFeatureTestProject(page);
  mark("projectCreated");
  await waitForTextureEncodes(page);
  await openFeatureTestScene(page, SCENE);
  mark("sceneOpened");
  const adapter = await graphicsAdapter(page);

  const executable = playwright[browserName].executablePath();
  const plays: Array<{ zone: string; readings: Reading[]; collected: Record<string, number | null>; collections: Record<string, PageReading["collections"]>; stretches: Array<Record<"before" | "after", { countedMb: number | null; footprintMb: number | null }> & { atMs: number }>; frames: { sincePageLoad: number; long: Array<[atMs: number, ms: number]> } | null; ticks: Array<[atMs: number, ms: number]> | null; allocated: ReturnType<typeof topAllocators> | null; webkit: Record<string, unknown> | null; afterStop: Reading | null }> = [];
  const report = () => ({
    qualification: "Local observation of long Plays on this machine; compare runs of the same browser and build only. Heaps are read after a forced collection.",
    label: process.env.HAPTIC_PERF_LABEL ?? null,
    browser: browserName,
    adapter,
    env: { SCENE, TRANSPORT, PLAY_MS, EVERY_MS, WARMUP_MS, QUALITY, COMMANDS, ZONES, ZONE_MS, BUDGET, ALLOCATIONS_AFTER_MS },
    plays: plays.map((play) => ({
      ...play,
      footprintGrowthMbPerMinute: { whole: footprintGrowth(play.readings), secondHalf: footprintGrowth(play.readings.slice(play.readings.length >> 1)) },
    })),
    pageErrors,
  });
  const save = () => { if (OUT) writeFileSync(OUT, JSON.stringify(report(), null, 2)); };
  const read = async (startedAt: number): Promise<Reading> => {
    // The processes first: a forced collection would hide what a page without one holds.
    const processes = webContentMemory(executable);
    return { atMs: Date.now() - startedAt, processes, ...(await readPage(page)), heaps: await readHeaps() };
  };

  /** One Play of the open scene, read every `everyMs` for `playMs`, and once more after Stop. */
  const measure = async (zone: string, playMs: number, everyMs: number, commands = COMMANDS) => {
    const play: (typeof plays)[number] = { zone, readings: [], collected: {}, allocated: null, webkit: null, collections: {}, stretches: [], frames: null, ticks: null, afterStop: null };
    plays.push(play);
    mark("playClicked");
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page, 300_000);
    mark("playLoaded");
    await expect.poll(async () => (await readPage(page)).ticks ?? -1, { timeout: 180_000 }).toBeGreaterThan(30);
    await command(page, `quality ${QUALITY}`);
    for (const line of commands) await command(page, line);
    await page.waitForTimeout(WARMUP_MS);
    if (SNAPSHOTS && cdp) await writeHeapSnapshot(cdp, `${OUT}.${zone}.first.heapsnapshot`);
    const listened = heap as WebKitHeap | null;
    if (listened) for (const worker of page.workers()) await worker.evaluate(installTickLog);
    if (listened) {
      await listened.watchWorkers();
      mark("measured");
      play.webkit = { marks, ...(WATCH_ONLY ? {} : { first: (await listened.classes()).slice(0, 80) }), collections: listened.collections, workers: listened.workers, memory: listened.memory };
    }
    const startedAt = Date.now();
    let accounting = false;
    if (PROFILE && cdp)
      await cdp.send("HeapProfiler.startSampling", { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    for (let next = 0; next <= playMs; next += everyMs) {
      await page.waitForTimeout(Math.max(0, startedAt + next - Date.now()));
      if (ALLOCATIONS_AFTER_MS !== null && !accounting && next >= ALLOCATIONS_AFTER_MS) {
        accounting = true;
        await command(page, "allocations on");
      }
      const reading = await read(startedAt);
      play.readings.push(reading);
      if (listened && COLLECT_EVERY_MS !== null && next > 0 && next % COLLECT_EVERY_MS === 0) {
        const counted = () => listened.memory.at(-1)?.mb.javascript ?? null, footprint = () => webContentMemory(executable)[0]?.footprintMb ?? null;
        const before = { countedMb: counted(), footprintMb: footprint() };
        await listened.collect();
        await page.waitForTimeout(2_000);
        play.stretches.push({ atMs: next, before, after: { countedMb: counted(), footprintMb: footprint() } });
      }
      save();
      console.log(`[memory] ${zone} ${Math.round(reading.atMs / 1000)} s: ${reading.processes[0]?.footprintMb ?? "?"} MB, tick ${reading.ticks}, heaps ${JSON.stringify(reading.heaps)}`);
    }
    if (PROFILE && cdp) {
      const { profile } = await cdp.send("HeapProfiler.stopSampling");
      play.allocated = topAllocators(profile.head as ProfileNode, (Date.now() - startedAt) / 1000);
      save();
    }
    if (SNAPSHOTS && cdp) await writeHeapSnapshot(cdp, `${OUT}.${zone}.last.heapsnapshot`);
    // On the clock of `webkit.collections`, to tell what a collection costs the frames around it.
    play.frames = await page.evaluate((from) => {
      const { frames, count, long } = (globalThis as unknown as { __frameLog: { frames: number; count: number; long: Float64Array } }).__frameLog;
      const list: Array<[atMs: number, ms: number]> = [];
      for (let at = 0; at < count; at += 2) list.push([Math.round(long[at]! - from), Math.round(long[at + 1]! * 10) / 10]);
      return { sincePageLoad: frames, long: list };
    }, heapStartedAt);
    if (heapStartedAt)
      for (const worker of page.workers()) {
        const ticks = await worker.evaluate((from) => {
          const kept = (globalThis as unknown as { __tickLog?: { count: number; log: Float64Array } }).__tickLog;
          const list: Array<[atMs: number, ms: number]> = [];
          for (let at = 0; kept && at < kept.count; at += 2) list.push([Math.round(kept.log[at]! - from), Math.round(kept.log[at + 1]! * 100) / 100]);
          return list;
        }, heapStartedAt);
        // The game's is the one that ran frames.
        if (ticks.length > (play.ticks?.length ?? 0)) play.ticks = ticks;
      }
    if (accounting) await command(page, "allocations off");
    if (listened && play.webkit) {
      play.webkit.footprintBeforeCollection = webContentMemory(executable)[0]?.footprintMb ?? null;
      await listened.collect();
      await page.waitForTimeout(5_000);
      play.collections = { afterForced: (await readPage(page)).collections };
      // The threads' own counts (`collections on`) against full collections asked for one by one.
      if (play.collections.afterForced)
        for (let asked = 1; asked <= 4; asked += 1) {
          await listened.collect();
          await listened.collectWorkers();
          await page.waitForTimeout(2_000);
          play.collections[`asked ${asked}`] = (await readPage(page)).collections;
        }
      play.webkit.footprintAfterCollection = webContentMemory(executable)[0]?.footprintMb ?? null;
      if (!WATCH_ONLY) play.webkit.last = (await listened.classes()).slice(0, 80);
      save();
    }
    // What each thread gives back tells garbage from memory held, and whose it is.
    const footprint = () => webContentMemory(executable)[0]?.footprintMb ?? null;
    play.collected.before = footprint();
    for (const worker of page.workers()) {
      await worker.evaluate(collectByAllocating);
      await page.waitForTimeout(4_000);
      play.collected[`after worker ${worker.url().replace(/^.*\//, "")}`] = footprint();
    }
    await page.evaluate(collectByAllocating);
    await page.waitForTimeout(4_000);
    play.collected["after page"] = footprint();
    // Each full collection asked for above, against what the page and the worker counted themselves.
    play.collections = { ...play.collections, last: (await readPage(page)).collections };
    console.log(`[memory] ${zone} collected ${JSON.stringify(play.collected)}`);
    save();
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 120_000 });
    await page.waitForTimeout(15_000);
    play.afterStop = await read(startedAt);
    save();
    return play;
  };

  const first = await measure("all", PLAY_MS, EVERY_MS);
  // The path under test ran: transferred poses arrive as messages, shared ones never do.
  expect((first.readings.at(-1)!.received.snapshot?.count ?? 0) > 0).toBe(TRANSPORT === "transfer");

  const source = ZONES.length
    ? await page.evaluate(() => (globalThis as unknown as { __hapticTest: { activeSceneContent(): SerializedScene | null } }).__hapticTest.activeSceneContent())
    : null;
  for (const zone of ZONES) {
    await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 180_000 });
    const line = zone.startsWith("=") ? zone.slice(1) : null;
    await setPreviewScene(page, line ? source! : onlyZone(source!, zone), 180_000);
    await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 180_000 });
    await measure(zone, ZONE_MS, Math.min(EVERY_MS, ZONE_MS / 6), line ? [...COMMANDS, line] : COMMANDS);
  }
  const body = JSON.stringify(report(), null, 2);
  await testInfo.attach("feature-test-memory", { body, contentType: "application/json" });
  expect(pageErrors).toEqual([]);
  if (BUDGET !== null) expect(footprintGrowth(first.readings.slice(first.readings.length >> 1))!).toBeLessThanOrEqual(BUDGET);
});
