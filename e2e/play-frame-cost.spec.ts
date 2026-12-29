import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type CDPSession, type Page } from "@playwright/test";
import { canvasShot } from "./canvas-pixels";
import { createFeatureTestProject, openFeatureTestScene, reopenFeatureTestProject, seedEngineSettings, waitForTextureEncodes, type FeatureTestSceneName } from "./feature-test-project";
import { glCallCensus, hookGlCalls } from "./gl-call-census";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { test } from "./profile-context";

/**
 * What one frame of Play costs the page and the game worker, whatever it draws: its WebGL calls by name and how many of
 * them repeat what the context already holds, the main thread's and the worker's time by function, and the bytes each
 * allocates. Opt-in: HAPTIC_FRAME_COST_OUT (absolute path of the folder it writes). Counts are the result; times are for
 * a reader, and share the machine with everything else on it.
 *   HAPTIC_FRAME_COST_OUT=<folder> HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e e2e/play-frame-cost.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu
 * Phases, each playing every run afresh: `time` (a page as it is), `toggle` (the Engine's frame timed in windows with the
 * WebGL savings on and off in turn, so a machine that slows down slows both), `calls` (after a reload, on a page whose WebGL
 * calls all pass a counter, all savings on and then each off, on and off) and `pixels` (the paused game's canvas with the engine's WebGL savings on, off and on again,
 * `gpudebug glstate|uniformvalues|vertexarrays`: the three images must be the same bytes).
 * It writes `summary.json`, and per run a `.cpuprofile` (Chrome's Performance panel opens it) and a sampled allocation
 * profile (`.heapprofile`, collected objects included) of each thread.
 * Env: HAPTIC_FRAME_COST_PHASES (default time,toggle,pixels,calls), HAPTIC_FRAME_COST_ROUNDS (default 8: a toggle's windows of each kind), HAPTIC_FRAME_COST_RUNS (JSON list of `{ label, scene, commands }`), HAPTIC_FRAME_COST_FRAMES (default 120: a
 *      census's), HAPTIC_FRAME_COST_SECONDS (default 8: a profile's), HAPTIC_FRAME_COST_STACKS (comma list of call names
 *      to list the callers of), HAPTIC_FRAME_COST_WARMUP (default 8 seconds before the first reading).
 */
interface Run { label: string; scene: FeatureTestSceneName; commands: string[] }
const OUT = process.env.HAPTIC_FRAME_COST_OUT;
const RUNS = JSON.parse(process.env.HAPTIC_FRAME_COST_RUNS ?? JSON.stringify([
  { label: "world-low", scene: "world", commands: ["quality low"] },
  { label: "world-medium", scene: "world", commands: ["quality medium"] },
  { label: "main-medium", scene: "main", commands: ["quality medium"] },
])) as Run[];
const FRAMES = Number(process.env.HAPTIC_FRAME_COST_FRAMES ?? 120);
const SECONDS = Number(process.env.HAPTIC_FRAME_COST_SECONDS ?? 8);
const WARMUP = Number(process.env.HAPTIC_FRAME_COST_WARMUP ?? 8);
const PHASES = (process.env.HAPTIC_FRAME_COST_PHASES ?? "time,toggle,pixels,calls").split(",");
const ROUNDS = Number(process.env.HAPTIC_FRAME_COST_ROUNDS ?? 8);
/** Equal redraws in a row after which a paused picture is still. */
const STILL_REDRAWS = 8;
/** The parts to switch: none on a revision that has none (HAPTIC_FRAME_COST_SAVINGS empty). */
const SAVINGS = (process.env.HAPTIC_FRAME_COST_SAVINGS ?? "glstate,uniformvalues,vertexarrays").split(",").filter(Boolean);
const STACKS = (process.env.HAPTIC_FRAME_COST_STACKS ?? "").split(",").filter(Boolean);

type Host = { __hapticPlayTest: {
  tickIndex(): number; executeConsoleCommand(line: string): Promise<{ success: boolean; output?: string }>;
  requestPausedRedraw(): boolean | null;
  measuredScene(): { getEngine(): unknown } | null;
  rendering(): { presentation?: { drawn: number }; cpuMs: number; drawCalls: number } | null;
} };
type Send = (method: string, params?: object) => Promise<Record<string, unknown>>;

const progress = (page: Page) => page.evaluate(() => {
  const host = (globalThis as unknown as Host).__hapticPlayTest, read = host.rendering();
  return { frames: read?.presentation?.drawn ?? 0, ticks: host.tickIndex(), cpuMs: read?.cpuMs ?? null, now: performance.now() };
});

async function command(page: Page, line: string): Promise<void> {
  const result = await page.evaluate((text) => (globalThis as unknown as Host).__hapticPlayTest.executeConsoleCommand(text), line);
  expect(result, line).toMatchObject({ success: true });
}

/** Mean milliseconds from the Engine's frame begin to its end over `frames` frames. */
const engineFrameMs = (page: Page, frames: number) => page.evaluate((frames) => new Promise<number>((resolve) => {
  type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
  const engine = (globalThis as unknown as Host).__hapticPlayTest.measuredScene()!.getEngine() as { onBeginFrameObservable: Observable; onEndFrameObservable: Observable };
  let started = 0, total = 0, seen = 0;
  const begin = engine.onBeginFrameObservable.add(() => { started = performance.now(); });
  const end = engine.onEndFrameObservable.add(() => {
    if (!started) return;
    total += performance.now() - started;
    if (++seen < frames) return;
    engine.onBeginFrameObservable.remove(begin);
    engine.onEndFrameObservable.remove(end);
    resolve(total / seen);
  });
}), frames);

/** The game worker's own protocol session, over the page's. */
async function workerSession(cdp: CDPSession): Promise<Send> {
  const attached = new Promise<string>((resolve) => cdp.on("Target.attachedToTarget", ({ sessionId, targetInfo }) => {
    if (targetInfo.type === "worker" && targetInfo.url.includes("worker-entry")) resolve(sessionId);
  }));
  const waiting = new Map<number, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>();
  let nextId = 1;
  cdp.on("Target.receivedMessageFromTarget", ({ message }) => {
    const reply = JSON.parse(message) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
    const wait = reply.id === undefined ? undefined : waiting.get(reply.id);
    if (!wait) return;
    waiting.delete(reply.id!);
    if (reply.error) wait.reject(new Error(reply.error.message)); else wait.resolve(reply.result ?? {});
  });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  const sessionId = await attached;
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
  });
}

type ProfileNode = { id: number; callFrame: { functionName: string }; children?: number[] };
type CpuProfile = { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] };
type HeapNode = { callFrame: { functionName: string }; selfSize: number; children?: HeapNode[] };

/** Milliseconds a CPU profile spent running anything, garbage collection apart. */
function busy(profile: CpuProfile): { busyMs: number; collectionMs: number } {
  const names = new Map(profile.nodes.map((node) => [node.id, node.callFrame.functionName]));
  let busyMs = 0, collectionMs = 0;
  profile.samples.forEach((id, index) => {
    const ms = (profile.timeDeltas[index] ?? 0) / 1000, name = names.get(id);
    if (name === "(garbage collector)") collectionMs += ms;
    else if (name !== "(idle)" && name !== "(root)") busyMs += ms;
  });
  return { busyMs, collectionMs };
}
const allocated = (node: HeapNode): number => node.selfSize + (node.children ?? []).reduce((sum, child) => sum + allocated(child), 0);

test.use({
  screenshot: "only-on-failure", actionTimeout: 60_000,
  viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2,
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
});

test.describe("What a frame of Play costs its threads", () => {
  test.skip(!OUT, "Set HAPTIC_FRAME_COST_OUT to the absolute path of the folder to write.");
  test("counts calls, time and allocation per frame", async ({ page }) => {
    test.setTimeout(3_600_000);
    mkdirSync(OUT!, { recursive: true });
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
    const summary: Record<string, Record<string, unknown>> = {};
    const note = (text: string) => console.log(`[frame cost] ${text}`);
    const save = (name: string, value: unknown) => writeFileSync(join(OUT!, name), JSON.stringify(value));
    const record = (label: string, result: object) => {
      Object.assign(summary[label] ??= {}, result);
      writeFileSync(join(OUT!, "summary.json"), JSON.stringify(summary, null, 1));
      const { calls, ...rest } = summary[label] as { calls?: { callsPerFrame: number; repeatedPerFrame: number; drawsPerFrame: number } };
      note(`${label}: ${JSON.stringify(rest)} ${calls ? `${calls.callsPerFrame} calls (${calls.repeatedPerFrame} repeated) for ${calls.drawsPerFrame} draws` : ""}`);
    };
    let open: FeatureTestSceneName | null = null;
    /** Plays every run and hands each, settled at its settings, to `read`. */
    const play = async (read: (run: Run) => Promise<void>) => {
      for (const run of RUNS) {
        if (open !== run.scene) await openFeatureTestScene(page, run.scene);
        open = run.scene;
        note(`playing ${run.label}`);
        await clickPlayAndWaitForOverlay(page);
        await waitForPlayLoaded(page, 300_000);
        // Play Frame Cap's Automatic is 30 on the tablet this page stands for: the readings are of the display's rate.
        await command(page, "framecap 0");
        for (const line of run.commands) await command(page, line);
        await page.waitForTimeout(WARMUP * 1000);
        await read(run);
        await page.getByTestId("play-overlay-close").click();
        await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
      }
    };
    await seedEngineSettings(page);
    await createFeatureTestProject(page);
    await waitForTextureEncodes(page);

    if (PHASES.includes("time")) await play(async ({ label }) => {
      const cdp = await page.context().newCDPSession(page);
      const threads: Record<string, Send> = {
        page: (method, params) => cdp.send(method as "Runtime.enable", params as never) as Promise<Record<string, unknown>>,
        worker: await workerSession(cdp),
      };
      const both = async (method: string, params?: object) => Object.fromEntries(await Promise.all(Object.entries(threads).map(async ([name, send]) => [name, await send(method, params)] as const)));
      await both("Profiler.enable");
      await both("Profiler.setSamplingInterval", { interval: 200 });
      let from = await progress(page);
      await both("Profiler.start");
      await page.waitForTimeout(SECONDS * 1000);
      const cpu = await both("Profiler.stop");
      let to = await progress(page);
      const frames = to.frames - from.frames, ticks = to.ticks - from.ticks;
      const time = Object.fromEntries(Object.entries(cpu).map(([name, { profile }]) => {
        save(`${label}.${name}.cpuprofile`, profile);
        const { busyMs, collectionMs } = busy(profile as CpuProfile), per = name === "page" ? frames : ticks;
        return [name, { busyMs: busyMs / per, collectionMs: collectionMs / per }];
      }));
      const pace = { fps: frames / (to.now - from.now) * 1000, frames, ticks, cpuMs: to.cpuMs };

      from = await progress(page);
      await both("HeapProfiler.startSampling", { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      await page.waitForTimeout(SECONDS * 1000);
      const heap = await both("HeapProfiler.stopSampling");
      to = await progress(page);
      const bytes = Object.fromEntries(Object.entries(heap).map(([name, { profile }]) => {
        save(`${label}.${name}.heapprofile`, profile);
        return [name, allocated((profile as { head: HeapNode }).head) / (name === "page" ? to.frames - from.frames : to.ticks - from.ticks)];
      }));
      await cdp.detach();
      record(label, { pace, time, bytes });
    });

    if (PHASES.includes("toggle")) await play(async ({ label }) => {
      const windows: { on: number[]; off: number[] } = { on: [], off: [] };
      for (let round = 0; round < ROUNDS * 2; round += 1) {
        const on = round % 2 === 0;
        for (const part of SAVINGS) await command(page, `gpudebug ${part} ${on ? "on" : "off"}`);
        await page.waitForTimeout(500);
        windows[on ? "on" : "off"].push(await engineFrameMs(page, 240));
      }
      for (const part of SAVINGS) await command(page, `gpudebug ${part} on`);
      const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;
      record(label, { toggle: { ...windows, medianOn: median(windows.on), medianOff: median(windows.off) } });
    });

    if (PHASES.includes("pixels")) await play(async ({ label }) => {
      await command(page, "pause");
      await page.waitForTimeout(2_000);
      const image = async () => {
        await page.evaluate(() => (globalThis as unknown as Host).__hapticPlayTest.requestPausedRedraw());
        await page.waitForTimeout(500);
        return canvasShot(page.getByTestId("play-canvas"));
      };
      // What the game left unfinished when it paused (a water contact field works through its changes within a budget per
      // frame, a few redraws apart) comes in over the next redraws: the picture is compared once it stays the same.
      let on = await image(), redraws = 1;
      for (let same = 0; same < STILL_REDRAWS && redraws < 60; redraws += 1) {
        const next = await image();
        same = next.equals(on) ? same + 1 : 0;
        on = next;
      }
      for (const part of SAVINGS) await command(page, `gpudebug ${part} off`);
      const off = await image();
      for (const part of SAVINGS) await command(page, `gpudebug ${part} on`);
      const again = await image();
      for (const [name, picture] of Object.entries({ on, off, again })) writeFileSync(join(OUT!, `${label}.${name}.png`), picture);
      const pixels = { bytes: on.length, redraws, onEqualsOff: on.equals(off), onEqualsOnAgain: on.equals(again) };
      record(label, { pixels });
      expect(pixels, label).toMatchObject({ onEqualsOff: true, onEqualsOnAgain: true });
    });

    if (PHASES.includes("calls")) {
      await hookGlCalls(page);
      await reopenFeatureTestProject(page);
      open = null;
      await play(async ({ label }) => {
        const calls = await glCallCensus(page, FRAMES);
        // Each saving off, on and off again in the same Play, so a scene that changes shows between the two offs.
        const savings: Record<string, number[]> = {};
        for (const part of SAVINGS) {
          const readings = savings[part] = [] as number[];
          for (const state of ["off", "on", "off"]) {
            await command(page, `gpudebug ${part} ${state}`);
            await page.waitForTimeout(500);
            readings.push((await glCallCensus(page, FRAMES)).callsPerFrame);
          }
          await command(page, `gpudebug ${part} on`);
        }
        if (STACKS.length) save(`${label}.callers.json`, await glCallCensus(page, FRAMES, STACKS));
        record(label, { calls, savings });
      });
    }
  });
});
