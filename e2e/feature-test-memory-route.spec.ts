import { writeFileSync } from "node:fs";
import type { CDPSession, Page } from "@playwright/test";
import { writeHeapSnapshot } from "./live-heap";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { graphicsAdapter } from "./play-performance-fixture";
import { setPreviewScene } from "./preview-parity";
import { glLiveObjects, installGlMemoryLedger, readGlMemoryLedger } from "./gl-memory-ledger";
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
 *      ends of a Play, `webkit-heap.ts`; `watch` only listens, as a look at what is alive collects first),
 *      HAPTIC_PERF_MEMORY_INVENTORY=1 (WebKit, with the above: who holds the memory its collector counts, before Play and
 *      in it, beside each WebGL context and what the page asked WebGL for),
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
/** When the `allocations` console command is turned on, into each Play; unset: never. */
const ALLOCATIONS_AFTER_MS = process.env.HAPTIC_PERF_ALLOCATIONS_AFTER_MS === undefined ? null : number("HAPTIC_PERF_ALLOCATIONS_AFTER_MS", 0);
const OUT = process.env.HAPTIC_PERF_OUT;
/** Chromium: what each Play allocated from its first reading to its last, collected or not, by function. */
const PROFILE = process.env.HAPTIC_PERF_MEMORY_PROFILE === "1";
/** WebKit: who holds the memory the collector counts, in the editor and in Play, with every WebGL context and its objects. */
const INVENTORY = process.env.HAPTIC_PERF_MEMORY_INVENTORY === "1";
/** WebKit: its collections and memory by kind over the Play, and what is alive by class at both ends. */
const WEBKIT_HEAP = process.env.HAPTIC_PERF_MEMORY_WEBKIT_HEAP === "1" || process.env.HAPTIC_PERF_MEMORY_WEBKIT_HEAP === "watch";
/** Only listen: a snapshot collects first, which changes how the Play goes on. */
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
};
type Reading = PageReading & { atMs: number; processes: ProcessMemory[]; heaps: Record<string, HeapUsage> };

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
    };
  });

/** Keeps a weak hold of every canvas context the page makes, to list the live ones. */
function installContextList(): void {
  const contexts: Array<{ kind: string; context: WeakRef<object>; madeBy: string }> = [];
  (globalThis as unknown as { __contexts: typeof contexts }).__contexts = contexts;
  const seen = new WeakSet<object>();
  for (const type of [HTMLCanvasElement, typeof OffscreenCanvas === "undefined" ? null : OffscreenCanvas]) {
    if (!type) continue;
    const prototype = type.prototype as unknown as { getContext(kind: string, ...rest: unknown[]): object | null };
    const original = prototype.getContext;
    prototype.getContext = function (kind, ...rest) {
      const context = original.call(this, kind, ...rest);
      if (context && !seen.has(context)) {
        seen.add(context);
        contexts.push({ kind, context: new WeakRef(context), madeBy: (new Error().stack ?? "").split("\n").slice(1, 5).map((line) => line.replace(/https?:\/\/[^/]*\/(?:assets\/)?/, "")).join(" < ") });
      }
      return context;
    };
  }
}

const listContexts = (page: Page) => page.evaluate(() =>
  (globalThis as unknown as { __contexts: Array<{ kind: string; context: WeakRef<object>; madeBy: string }> }).__contexts.flatMap(({ kind, context, madeBy }) => {
    const live = context.deref() as { canvas?: { width: number; height: number; id?: string; isConnected?: boolean }; getContextAttributes?(): object; isContextLost?(): boolean } | undefined;
    if (!live) return [];
    return [{ kind, width: live.canvas?.width ?? 0, height: live.canvas?.height ?? 0, connected: live.canvas?.isConnected ?? null, lost: live.isContextLost?.() ?? null, attributes: kind.startsWith("webgl") ? live.getContextAttributes?.() ?? null : null, madeBy }];
  }));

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
  if (INVENTORY) {
    await page.addInitScript(installContextList);
    await installGlMemoryLedger(page, 60_000);
  }
  await seedEngineSettings(page);
  const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
  const readHeaps = cdp ? await watchHeaps(page, cdp) : async () => ({});
  await createFeatureTestProject(page);
  await waitForTextureEncodes(page);
  await openFeatureTestScene(page, SCENE);
  const adapter = await graphicsAdapter(page);

  const inventories: Record<string, unknown> = {};
  const executable = playwright[browserName].executablePath();
  const plays: Array<{ zone: string; readings: Reading[]; collected: Record<string, number | null>; allocated: ReturnType<typeof topAllocators> | null; webkit: Record<string, unknown> | null; afterStop: Reading | null }> = [];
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
    inventories,
    pageErrors,
  });
  const save = () => { if (OUT) writeFileSync(OUT, JSON.stringify(report(), null, 2)); };
  const read = async (startedAt: number): Promise<Reading> => {
    // The processes first: a forced collection would hide what a page without one holds.
    const processes = webContentMemory(executable);
    return { atMs: Date.now() - startedAt, processes, ...(await readPage(page)), heaps: await readHeaps() };
  };

  let watched: WebKitHeap | null = null;
  /** The collector's figure once everything it does not need is gone, and what makes it up. */
  const inventory = async (heap: WebKitHeap) => {
    await heap.collect();
    await page.waitForTimeout(3_000);
    const figure = heap.memory.at(-1)?.mb ?? null, process = webContentMemory(executable)[0] ?? null;
    const gl = await glLiveObjects(page, 1);
    const requested: Record<string, { count: number; mb: number }> = {};
    for (const { kind, bytes } of gl?.live ?? []) {
      const entry = (requested[kind] ??= { count: 0, mb: 0 });
      entry.count += 1;
      entry.mb += bytes / 1048576;
    }
    return { figure, process, contexts: await listContexts(page), requested, ledger: (await readGlMemoryLedger(page, 0, 8 * 1024 ** 2)), ...(await heap.inventory()) };
  };

  /** One Play of the open scene, read every `everyMs` for `playMs`, and once more after Stop. */
  const measure = async (zone: string, playMs: number, everyMs: number, commands = COMMANDS) => {
    const play: (typeof plays)[number] = { zone, readings: [], collected: {}, allocated: null, webkit: null, afterStop: null };
    plays.push(play);
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page, 300_000);
    await expect.poll(async () => (await readPage(page)).ticks ?? -1, { timeout: 180_000 }).toBeGreaterThan(30);
    await command(page, `quality ${QUALITY}`);
    for (const line of commands) await command(page, line);
    await page.waitForTimeout(WARMUP_MS);
    if (SNAPSHOTS && cdp) await writeHeapSnapshot(cdp, `${OUT}.${zone}.first.heapsnapshot`);
    let heap: WebKitHeap | null = null;
    if (WEBKIT_HEAP && browserName === "webkit") {
      heap = watched ??= await watchWebKitHeap(page);
      if (INVENTORY) inventories.playStart = await inventory(heap);
      play.webkit = { ...(WATCH_ONLY ? {} : { first: (await heap.classes()).slice(0, 80) }), collections: heap.collections, memory: heap.memory };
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
      save();
      console.log(`[memory] ${zone} ${Math.round(reading.atMs / 1000)} s: ${reading.processes[0]?.footprintMb ?? "?"} MB, tick ${reading.ticks}, heaps ${JSON.stringify(reading.heaps)}`);
    }
    if (PROFILE && cdp) {
      const { profile } = await cdp.send("HeapProfiler.stopSampling");
      play.allocated = topAllocators(profile.head as ProfileNode, (Date.now() - startedAt) / 1000);
      save();
    }
    if (SNAPSHOTS && cdp) await writeHeapSnapshot(cdp, `${OUT}.${zone}.last.heapsnapshot`);
    if (accounting) await command(page, "allocations off");
    if (heap && play.webkit) {
      play.webkit.footprintBeforeCollection = webContentMemory(executable)[0]?.footprintMb ?? null;
      await heap.collect();
      await page.waitForTimeout(5_000);
      play.webkit.footprintAfterCollection = webContentMemory(executable)[0]?.footprintMb ?? null;
      if (!WATCH_ONLY) play.webkit.last = (await heap.classes()).slice(0, 80);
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
    console.log(`[memory] ${zone} collected ${JSON.stringify(play.collected)}`);
    save();
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 120_000 });
    await page.waitForTimeout(15_000);
    play.afterStop = await read(startedAt);
    save();
    return play;
  };

  if (INVENTORY && browserName === "webkit") {
    watched = await watchWebKitHeap(page);
    inventories.editor = await inventory(watched);
    save();
  }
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
