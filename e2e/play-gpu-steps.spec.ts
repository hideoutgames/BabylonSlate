import { writeFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings, waitForTextureEncodes, type FeatureTestSceneName } from "./feature-test-project";
import { replayFrames } from "./gl-frame-replay";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { test } from "./profile-context";

/**
 * Whether anything the engine gives the GPU changes some seconds into Play. Opt-in: HAPTIC_GPU_STEPS_OUT (absolute path
 * of the JSON it writes). Each run of HAPTIC_GPU_STEPS_RUNS plays the scene afresh as an iPad would (its touch points,
 * view size and pixel ratio), runs its commands, and then every two seconds reads the frame rate, draws, passes, pixels
 * covered, programs, textures and shadow maps, beside the page's own animation frames, the phase the Engine's frames ran
 * in, and the frames its queue limit skipped. At `READ_AT` it also replays the frames drawn then (`gl-frame-replay.ts`:
 * their GPU time, whatever the pacing) and keeps their WebGL calls, which it compares call by call with the first ones, and then
 * watches how soon the view, whose thread the replay held, draws again.
 * Every run ends with the GPU time per target and a serial probe. Nothing asserts a time: the numbers are for a reader.
 *   HAPTIC_GPU_STEPS_OUT=<file> HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e e2e/play-gpu-steps.spec.ts \
 *     --config playwright.perf.config.ts --project perf-gpu   (or perf-webkit: Safari's engine)
 * A replay holds the page's thread about half a second a round, which the frame scheduler takes for frames that hold it
 * (`HELD_THREAD_MS`): it sits out as long, so `resumed` can show a wait of that length in either frame phase, by how many
 * rounds there were.
 * Env: HAPTIC_GPU_STEPS_SCENE (default world), HAPTIC_GPU_STEPS_SECONDS (default 40), HAPTIC_GPU_STEPS_ROUNDS (default 5: a replay's),
 *      HAPTIC_GPU_STEPS_RUNS (JSON list of `{ label, commands, at? }`; `at` maps a second of Play to a further command).
 */
interface Run { label: string; commands: string[]; at?: Record<string, string> }
const OUT = process.env.HAPTIC_GPU_STEPS_OUT;
const SCENE = (process.env.HAPTIC_GPU_STEPS_SCENE ?? "world") as FeatureTestSceneName;
const SECONDS = Number(process.env.HAPTIC_GPU_STEPS_SECONDS ?? 40);
const RUNS = JSON.parse(process.env.HAPTIC_GPU_STEPS_RUNS ?? JSON.stringify([
  { label: "medium", commands: ["quality medium"] },
  { label: "low", commands: ["quality low"] },
  { label: "medium at scale 0.6", commands: ["quality medium", "quality resolution scale 0.6"] },
  { label: "medium with low water", commands: ["quality medium", "quality water low"] },
  { label: "medium, rested at 20 s", commands: ["quality medium"], at: { 20: "renderreset idle" } },
  { label: "medium in the animation frame", commands: ["quality medium", "framephase animationframe"] },
  { label: "ultra", commands: ["quality ultra"] },
  { label: "ultra in the animation frame", commands: ["quality ultra", "framephase animationframe"] },
])) as Run[];
const ROUNDS = Number(process.env.HAPTIC_GPU_STEPS_ROUNDS ?? 5);
const ROW_SECONDS = 2;
const READ_AT = [4, 12, 24, SECONDS];

type Rendering = {
  presentation?: { drawn: number }; gpuMs: number | null; cpuMs: number; drawCalls: number; width: number; height: number; scalingLevel: number;
  programs?: { programs: number }; textureMemory?: { bytes: number; textures: number }; drawPasses?: Record<string, number>; settings?: Record<string, string>;
  shadowAtlas?: { edge: number }; qualityLimits: string[]; engineLoop?: { framePhase: string; frameId: number };
  frameBackpressure?: { skipped: number; inFlightCounts?: number[] } | null; frameAdmission?: { heldThreadMs: number };
  gpuProbe?: { signature: { modal: string; distinct: number; passes: number; draws: number; texelsCleared: number; texelsCovered: number; structures: { hash: string; frames: number; passes: string[] }[] } | null; shadows: unknown; raf: { perSecond: number } | null; serial: { id: number } | null } | null;
};
type Host = { __hapticPlayTest: {
  tickIndex(): number; executeConsoleCommand(line: string): Promise<{ success: boolean; output?: string }>; rendering(): Rendering | null;
  measuredScene(): { getEngine(): { _gl: WebGL2RenderingContext } } | null;
} };

async function command(page: Page, line: string): Promise<void> {
  const result = await page.evaluate((text) => (globalThis as unknown as Host).__hapticPlayTest.executeConsoleCommand(text), line);
  expect(result, line).toMatchObject({ success: true });
}
const rendering = (page: Page) => page.evaluate(() => {
  const read = (globalThis as unknown as Host).__hapticPlayTest.rendering();
  return read && { ...read, now: performance.now() };
}) as Promise<(Rendering & { now: number }) | null>;

/**
 * The WebGL calls of four drawn frames, counted by what they are: objects by an id kept for the page's life, numbers as
 * they are, and uploaded or uniform data by its size alone, which animation changes every frame.
 */
const frameCalls = (page: Page) => page.evaluate(async () => {
  type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
  const engine = (globalThis as unknown as Host).__hapticPlayTest.measuredScene()!.getEngine() as unknown as {
    _gl: Record<string, unknown>; onBeginFrameObservable: Observable; onEndFrameObservable: Observable;
  };
  const host = globalThis as unknown as { __callIds?: WeakMap<object, string>; __callIdCount?: number };
  const ids = host.__callIds ??= new WeakMap<object, string>();
  const canonical = (value: unknown): string => {
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `bytes ${value.byteLength}`;
    if (Array.isArray(value)) return `[${value.map(canonical).join(" ")}]`;
    if (typeof value !== "object" || value === null) return String(value);
    let id = ids.get(value);
    if (!id) ids.set(value, id = `${value.constructor.name} ${host.__callIdCount = (host.__callIdCount ?? 0) + 1}`);
    return id;
  };
  const gl = engine._gl, counts: Record<string, number> = {};
  const names = Object.getOwnPropertyNames(WebGL2RenderingContext.prototype).filter((name) =>
    name !== "constructor" && typeof Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, name)!.value === "function" && !/^(get|is|check|fence|clientWait|wait|deleteSync|flush)/.test(name));
  let program = "none", target = "canvas", frames = 0, calls = 0;
  await new Promise<void>((resolve) => {
    let undo: Array<() => void> = [];
    const begin = engine.onBeginFrameObservable.add(() => {
      calls = 0;
      undo = names.map((name) => {
        const own = Object.getOwnPropertyDescriptor(gl, name), original = gl[name] as (...args: unknown[]) => unknown;
        gl[name] = (...args: unknown[]) => {
          calls += 1;
          let key = `${name}(${(/^uniform/.test(name) ? args.slice(0, 1) : args).map(canonical).join(", ")})`;
          if (name === "useProgram") program = canonical(args[0]);
          if (name === "bindFramebuffer") target = canonical(args[1]);
          if (/^draw/.test(name)) key += ` by ${program} into ${target}`;
          counts[key] = (counts[key] ?? 0) + 1;
          return original.apply(gl, args);
        };
        return () => { if (own) Object.defineProperty(gl, name, own); else delete gl[name]; };
      });
    });
    const end = engine.onEndFrameObservable.add(() => {
      for (const restore of undo.splice(0)) restore();
      if (calls > 50) frames += 1;
      if (frames < 4) return;
      engine.onBeginFrameObservable.remove(begin);
      engine.onEndFrameObservable.remove(end);
      resolve();
    });
  });
  return counts;
});

/**
 * For two seconds from now: ms until the view's first frame, the longest it went without one, and the longest its
 * scheduler held it back for the frames that held the thread.
 */
const resumption = (page: Page) => page.evaluate(() => new Promise<{ firstMs: number; longestMs: number; heldThreadMs: number }>((resolve) => {
  const read = () => (globalThis as unknown as Host).__hapticPlayTest.rendering()!;
  const started = performance.now();
  let drawn = read().presentation?.drawn ?? 0, last = started, first = Number.NaN, longest = 0, held = 0;
  const step = () => {
    const now = performance.now(), reading = read(), count = reading.presentation?.drawn ?? 0;
    held = Math.max(held, reading.frameAdmission?.heldThreadMs ?? 0);
    if (count !== drawn) {
      if (Number.isNaN(first)) first = now - started;
      longest = Math.max(longest, now - last);
      drawn = count;
      last = now;
    }
    if (now - started < 2000) requestAnimationFrame(step);
    else resolve({ firstMs: Number.isNaN(first) ? now - started : first, longestMs: Math.max(longest, now - last), heldThreadMs: held });
  };
  requestAnimationFrame(step);
}));

/** What `later` calls more or less often than `first`; what is in both as often is left out. */
function difference(first: Record<string, number>, later: Record<string, number>): Record<string, [number, number]> {
  return Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(later)])]
    .filter((key) => first[key] !== later[key]).sort().map((key) => [key, [first[key] ?? 0, later[key] ?? 0]]));
}

/**
 * One serial probe, and every draw made from its request to its result: the synthetic load draws into 256 x 256, so
 * `strayDraws` counts what drew between its first run and its last that was not the load's.
 */
async function serialProbe(page: Page) {
  const before = (await rendering(page))?.gpuProbe?.serial?.id ?? 0;
  await page.evaluate(() => {
    const gl = (globalThis as unknown as Host).__hapticPlayTest.measuredScene()!.getEngine()._gl as unknown as Record<string, unknown>;
    const log: { at: number; program: unknown }[] = [], undo: Array<() => void> = [];
    let program: unknown = null;
    const wrap = (name: string, seen: (args: unknown[]) => void) => {
      const own = Object.getOwnPropertyDescriptor(gl, name), original = gl[name] as (...args: unknown[]) => unknown;
      gl[name] = (...args: unknown[]) => { seen(args); return original.apply(gl, args); };
      undo.push(() => { if (own) Object.defineProperty(gl, name, own); else delete gl[name]; });
    };
    wrap("useProgram", (args) => { program = args[0]; });
    for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) wrap(name, () => { log.push({ at: performance.now(), program }); });
    (globalThis as unknown as { __probeLog: unknown }).__probeLog = { log, undo };
  });
  await command(page, "gpuprobe serial");
  await expect.poll(async () => (await rendering(page))?.gpuProbe?.serial?.id ?? 0, { timeout: 60_000, intervals: [5] }).toBeGreaterThan(before);
  const strays = await page.evaluate(() => {
    const host = globalThis as unknown as { __probeLog: { log: { at: number; program: WebGLProgram | null }[]; undo: Array<() => void> } };
    const gl = (globalThis as unknown as Host).__hapticPlayTest.measuredScene()!.getEngine()._gl;
    const { log, undo } = host.__probeLog;
    for (const restore of undo) restore();
    const isLoad = (program: WebGLProgram | null) => !!program && (gl.getAttachedShaders(program) ?? []).some((shader) => gl.getShaderSource(shader)?.includes("loadParams"));
    const loads = log.flatMap((draw, index) => isLoad(draw.program) ? [index] : []);
    return { loadDraws: loads.length, strayDraws: loads.length ? loads[loads.length - 1]! - loads[0]! + 1 - loads.length : null, loadStarts: loads.map((index) => log[index]!.at - log[loads[0]!]!.at) };
  });
  return { ...(await rendering(page))!.gpuProbe!.serial, ...strays };
}

test.use({
  screenshot: "only-on-failure", actionTimeout: 60_000,
  viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2,
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
});

test.describe("GPU work over the first seconds of Play", () => {
  test.skip(!OUT, "Set HAPTIC_GPU_STEPS_OUT to the absolute path of the report to write.");
  test("records what each frame gives the GPU", async ({ page }) => {
    test.setTimeout(3_600_000);
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
    const report: Record<string, unknown> = {};
    const save = () => writeFileSync(OUT!, JSON.stringify(report, null, 1));
    const note = (text: string) => console.log(`[gpu steps] ${text}`);
    await seedEngineSettings(page);
    await createFeatureTestProject(page);
    note("project created");
    await waitForTextureEncodes(page);
    await openFeatureTestScene(page, SCENE);
    for (const run of RUNS) {
      note(`playing ${run.label}`);
      await clickPlayAndWaitForOverlay(page);
      await waitForPlayLoaded(page, 300_000);
      const started = Date.now(), at = () => (Date.now() - started) / 1000;
      await command(page, "holdframes off");
      for (const line of run.commands) await command(page, line);
      const rows: unknown[] = [], reads: unknown[] = [], further = { ...run.at };
      let first: Record<string, number> | null = null;
      report[run.label] = { rows, reads };
      const readsLeft = [...READ_AT];
      for (let row = 1; row * ROW_SECONDS <= SECONDS; row += 1) {
        for (const [second, line] of Object.entries(further)) {
          if (at() < Number(second)) continue;
          delete further[second];
          await command(page, line);
        }
        await command(page, "gpuprobe on");
        const from = (await rendering(page))!;
        await page.waitForTimeout(Math.max(500, row * ROW_SECONDS * 1000 - (Date.now() - started)));
        const now = (await rendering(page))!, signature = now.gpuProbe?.signature;
        rows.push({
          at: at(), fps: ((now.presentation?.drawn ?? 0) - (from.presentation?.drawn ?? 0)) / (now.now - from.now) * 1000, cpuMs: now.cpuMs, gpuMs: now.gpuMs,
          phase: now.engineLoop?.framePhase, animationFps: now.gpuProbe?.raf?.perSecond, engineFps: ((now.engineLoop?.frameId ?? 0) - (from.engineLoop?.frameId ?? 0)) / (now.now - from.now) * 1000,
          skipped: (now.frameBackpressure?.skipped ?? 0) - (from.frameBackpressure?.skipped ?? 0),
          queued: now.frameBackpressure?.inFlightCounts?.map((count, depth) => count - (from.frameBackpressure?.inFlightCounts?.[depth] ?? 0)),
          passes: signature?.passes, draws: signature?.draws, texelsCleared: signature?.texelsCleared, texelsCovered: signature?.texelsCovered,
          structures: signature?.structures.map((entry) => `${entry.hash} x${entry.frames}`).sort(), shadows: now.gpuProbe?.shadows,
          programs: now.programs?.programs, textures: now.textureMemory, atlasEdge: now.shadowAtlas?.edge, size: `${now.width}x${now.height}@${now.scalingLevel.toFixed(2)}`,
        });
        await command(page, "gpuprobe off");
        if (readsLeft.length && at() >= readsLeft[0]! - 0.5) {
          readsLeft.shift();
          const calls = await frameCalls(page), when = at();
          const { frameMs, fastestMs, slowestMs, issueMs, linearity, draws, failing } = await replayFrames(page, { rounds: ROUNDS, targets: false });
          const resumed = await resumption(page);
          reads.push({ at: when, replay: { frameMs, fastestMs, slowestMs, issueMs, linearity, draws, failing }, resumed, callsNow: Object.values(calls).reduce((sum, count) => sum + count, 0), changed: first ? difference(first, calls) : null });
          first ??= calls;
        }
        save();
      }
      const end = (await rendering(page))!;
      const targets = (await replayFrames(page, { rounds: 5, targets: true })).targets.filter((target) => target.drawsMs > 0.02);
      const serial = [await serialProbe(page), await serialProbe(page)];
      Object.assign(report[run.label] as object, { settings: end.settings, limits: end.qualityLimits, targets, serial });
      save();
      // With `gpuload` the frames before the probe draw the same program, so they cannot be told from its own runs.
      if (!run.commands.some((line) => line.startsWith("gpuload")))
        expect(serial.every((probe) => probe.strayDraws === 0), "the synthetic load ran with no other draw between its runs").toBe(true);
      await page.getByTestId("play-overlay-close").click();
      await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
    }
  });
});
