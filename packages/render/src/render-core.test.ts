import { describe, expect, it, vi } from "vitest";
import { ResourceCache } from "./resource-cache";
import { accountedEntry, setTestTextureBudget } from "./test-support/resource-cache-budget";
import { pacedFrameIntervalMs, RenderScheduler } from "./render-scheduler";
import { SnapshotSampler, writeSampledAudioPoses } from "./snapshot-sync";
import {
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_FLAG_VISIBLE,
  SeqLockSnapshotPair,
  markSnapshotDirtyRow,
  snapshotFloatCount,
  writeActorSlot,
  writeSnapshotDirtyMeta,
  writeSnapshotHeader,
} from "@haptic/bridge";

describe("resource cache", () => {
  it("reuses stable blob URLs per asset guid", () => {
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3]);
    const aLease = cache.acquireBlobUrl("guid-1", bytes);
    const a = aLease.resource;
    const bLease = cache.acquireBlobUrl("guid-1", bytes);
    const b = bLease.resource;
    expect(a).toBe(b);
    cache.account("guid-1", Math.ceil(64 * 64 * 4 * (4 / 3)));
    aLease.release();
    bLease.release();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
    cache.dispose();
  });

  it("replaces the blob URL when texture bytes change", () => {
    const cache = new ResourceCache();
    const aLease = cache.acquireBlobUrl("guid-1", new Uint8Array([1, 2, 3]));
    const a = aLease.resource;
    const bLease = cache.acquireBlobUrl("guid-1", new Uint8Array([9, 9, 9]));
    const b = bLease.resource;
    expect(a).not.toBe(b);
    cache.dispose();
  });

  it("logs an eviction in printable characters", () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const cache = new ResourceCache();
    cache.acquireBlobUrl("guid-1", new Uint8Array([1, 2, 3])).release();
    cache.flushUnreferenced();
    cache.dispose();
    const lines = log.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("evict"));
    log.mockRestore();
    expect(lines).toEqual([expect.stringMatching(/^\[resource-cache\] evict guid-1 [\x20-\x7e]+ \(\w+\)$/)]);
  });

  it("evicts unreferenced entries over the ceiling", () => {
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 100);
    const a = accountedEntry(cache, "a", 80);
    accountedEntry(cache, "b", 80);
    a.release();
    cache.evictToCeiling();
    // Only the released entry can go.
    expect(cache.resourceStats()).toMatchObject({ generations: 1, leases: 1 });
    expect(cache.accountedBytes()).toBe(80);
    cache.dispose();
  });

  it("trims unreferenced LRU toward 80% of the live ceiling", () => {
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 100);
    const a = accountedEntry(cache, "a", 50);
    const b = accountedEntry(cache, "b", 50);
    accountedEntry(cache, "c", 50);
    a.release();
    b.release();
    cache.evictToCeiling();
    expect(cache.accountedBytes()).toBeLessThanOrEqual(80);
    // Only the released entries can go; the held one stays.
    expect(cache.resourceStats()).toMatchObject({ generations: 1, leases: 1 });
    cache.dispose();
  });

  it("evicts released accounting entries while preserving their live siblings", () => {
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 100);
    const gone = accountedEntry(cache, "gone", 80);
    accountedEntry(cache, "kept", 80);
    gone.release();
    cache.evictToCeiling();
    expect(cache.resourceStats()).toMatchObject({ generations: 1, leases: 1 });
    expect(cache.accountedBytes()).toBe(80);
    cache.dispose();
  });
});

describe("render scheduler", () => {
  it("presents one paused step while retaining document and viewport visibility gates", () => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    scheduler.setPaused(true);
    scheduler.invalidate("snapshot");
    expect(scheduler.shouldRender(0)).toBe(false);
    scheduler.requestPausedFrame();
    scheduler.setDocumentVisible(false);
    expect(scheduler.shouldRender(0)).toBe(false);
    scheduler.setDocumentVisible(true);
    scheduler.setObstructed(true);
    expect(scheduler.shouldRender(0)).toBe(false);
    scheduler.setObstructed(false);
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(100)).toBe(false);
    scheduler.requestPausedFrame();
    expect(scheduler.shouldRender(100)).toBe(true);
  });
  it("keeps a sustained cap with fractional, jittered browser callbacks", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    scheduler.setFrameCap(30);
    for (let frame = 0; frame < 600; frame += 1) {
      const now = frame * (1000 / 60) + (frame % 3) * 0.2;
      if (scheduler.shouldRender(now)) scheduler.noteRendered(now);
    }
    expect(scheduler.stats().renderedFrames).toBeGreaterThanOrEqual(299);
    expect(scheduler.stats().renderedFrames).toBeLessThanOrEqual(301);
  });

  it("rebases pacing after cap changes and suspension without catch-up bursts", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    scheduler.setFrameCap(15);
    scheduler.noteRendered(0);
    scheduler.setFrameCap(60);
    expect(scheduler.shouldRender(17)).toBe(true);
    scheduler.noteRendered(17);
    scheduler.setFrameCap(30);
    scheduler.setPaused(true);
    expect(scheduler.shouldRender(10_000)).toBe(false);
    scheduler.setPaused(false);
    expect(scheduler.shouldRender(10_000)).toBe(true);
    scheduler.noteRendered(10_000);
    expect(scheduler.shouldRender(10_001)).toBe(false);
    expect(scheduler.shouldRender(10_017)).toBe(false);
    expect(scheduler.shouldRender(10_034)).toBe(true);
  });

  it("normalizes rendered FPS by elapsed time and reports zero when no frames render", () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const scheduler = new RenderScheduler();
      for (let frame = 0; frame < 30; frame += 1) {
        now = frame * 30;
        scheduler.noteRendered(now);
      }
      now = 1500;
      expect(scheduler.stats().renderedFps).toBe(20);
      now = 2500;
      expect(scheduler.stats().renderedFps).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("holds a ready owner's next frame under a load for as long as its last frame took", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    scheduler.setFrameCap(60);
    scheduler.acquireObstruction();
    // A 300 ms frame: the load gets the thread until 600 ms, though the cadence allows 317 ms.
    scheduler.noteRendered(0, 300);
    expect([scheduler.shouldRenderReadyOwners(317), scheduler.shouldRenderReadyOwners(599), scheduler.shouldRenderReadyOwners(600)])
      .toEqual([false, false, true]);
    // Without a load the same frame keeps its cadence.
    expect(scheduler.shouldRender(317, true)).toBe(true);
    // A frame that fits its cadence is not held back.
    scheduler.noteRendered(1000, 1005);
    expect(scheduler.shouldRenderReadyOwners(1017)).toBe(true);
  });

  it("leaves the main thread free after frames that held it in a row, for as long up to a second", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    // Software GL: each frame's own work ends 150 ms in, then the browser holds the thread for the GPU about 3 s. One
    // such gap may be a long task after the frame; from the second in a row the next frame waits.
    scheduler.noteRendered(0, 150);
    expect(scheduler.shouldRender(3300)).toBe(true);
    scheduler.noteRendered(3300, 3450);
    expect([scheduler.shouldRender(6600), scheduler.shouldRender(7599), scheduler.shouldRender(7600)]).toEqual([false, false, true]);
    // A frame whose next callback comes at the display's pace is not held back, and ends the run.
    scheduler.noteRendered(7600, 7610);
    expect(scheduler.shouldRender(7617)).toBe(true);
    scheduler.noteRendered(7617, 7627);
    expect(scheduler.shouldRender(9000)).toBe(true);
    // Time spent paused after a frame is not read as the frame holding the thread.
    scheduler.noteRendered(9000, 9010);
    scheduler.setPaused(true);
    scheduler.setPaused(false);
    expect(scheduler.shouldRender(60_000)).toBe(true);
  });

  it("reads how long the thread was held from the moment of the check, not from a frame's own older time", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    // Play's frames run in a task after their animation frame, and the browser waits for the GPU in between: each
    // frame's own time comes 7 ms after the last one's work, the task that draws it 3 s later.
    scheduler.noteRendered(0, 10, 5);
    expect(scheduler.shouldRender(17, false, 3017)).toBe(true);
    scheduler.noteRendered(17, 3027, 3017);
    expect([scheduler.shouldRender(3034, false, 6034), scheduler.shouldRender(7040, false, 7040)]).toEqual([false, true]);
    // A ready owner under a load leaves the thread free for as long as its work took, not for the wait before it.
    scheduler.noteRendered(7040, 7560, 7540);
    expect([scheduler.shouldRenderReadyOwners(7570, 7570), scheduler.shouldRenderReadyOwners(7581, 7581)]).toEqual([false, true]);
  });

  it("does not catch up when a cap change lands on a fractional deadline", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    scheduler.setFrameCap(30);
    scheduler.noteRendered(58 * (1000 / 60));
    scheduler.setFrameCap(60);
    expect(scheduler.shouldRender(1000)).toBe(true);
    scheduler.noteRendered(1000);
    expect(scheduler.shouldRender(1001)).toBe(false);
    expect(scheduler.shouldRender(1017)).toBe(true);
  });

  it("skips renders when clean and renders when dirty", () => {
    const scheduler = new RenderScheduler();
    expect(scheduler.shouldRender()).toBe(false);
    expect(scheduler.stats().renderedFrames).toBe(0);
    scheduler.invalidate("snapshot");
    expect(scheduler.shouldRender()).toBe(true);
    scheduler.noteRendered();
    expect(scheduler.shouldRender()).toBe(false);
  });

  it("refcount continuous leases", () => {
    const scheduler = new RenderScheduler();
    const release = scheduler.acquireContinuous("camera");
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(17)).toBe(true);
    release();
    expect(scheduler.shouldRender(34)).toBe(false);
  });

  it("always-render toggle forces frames", () => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    expect(scheduler.shouldRender(0)).toBe(true);
  });

  it("skips frames inside the frame-cap window", () => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    scheduler.setFrameCap(60);
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(8)).toBe(false);
    expect(scheduler.shouldRender(17)).toBe(true);
  });

  it("honors a 30 fps frame cap interval", () => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    scheduler.setFrameCap(30);
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(20)).toBe(false);
    expect(scheduler.shouldRender(34)).toBe(true);
  });

  it.each([
    ["the canvas is not visible", (scheduler: RenderScheduler, on: boolean) => scheduler.setVisible(!on)],
    ["obstructed by a modal", (scheduler: RenderScheduler, on: boolean) => scheduler.setObstructed(on)],
    ["the canvas is resizing", (scheduler: RenderScheduler, on: boolean) => scheduler.setResizing(on)],
  ] as const)("does not render while %s", (_gate, gate) => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    gate(scheduler, true);
    expect(scheduler.shouldRender(0)).toBe(false);
    gate(scheduler, false);
    expect(scheduler.shouldRender(0)).toBe(true);
  });

  it("does not cap frames until setFrameCap is called", () => {
    const scheduler = new RenderScheduler();
    scheduler.acquireContinuous("play");
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(1)).toBe(true);
  });

  it("caps continuous-render leases", () => {
    const scheduler = new RenderScheduler();
    scheduler.setFrameCap(60);
    scheduler.acquireContinuous("camera");
    expect(scheduler.shouldRender(0)).toBe(true);
    scheduler.noteRendered(0);
    expect(scheduler.shouldRender(1)).toBe(false);
    expect(scheduler.shouldRender(17)).toBe(true);
  });
});

describe("render scheduler: Play frame cap paced on the display", () => {
  it.each([
    // Cap 60: the largest rate at or below it that divides the refresh rate.
    { cap: 60, hz: 60, fps: 60 },
    { cap: 60, hz: 59.94, fps: 59.94 },
    { cap: 60, hz: 90, fps: 45 },
    { cap: 60, hz: 120, fps: 60 },
    { cap: 60, hz: 144, fps: 48 },
    { cap: 30, hz: 144, fps: 28.8 },
    { cap: 72, hz: 144, fps: 72 },
    // A cap above the display runs every refresh.
    { cap: 240, hz: 144, fps: 144 },
  ])("paces a cap of $cap at $fps fps on a $hz Hz display", ({ cap, hz, fps }) => {
    expect(1000 / pacedFrameIntervalMs(cap, 1000 / hz)).toBeCloseTo(fps, 9);
  });

  it("paces at the cap itself before the display is measured, and not at all without a cap", () => {
    expect(pacedFrameIntervalMs(60, 0)).toBeCloseTo(1000 / 60, 12);
    expect(pacedFrameIntervalMs(Number.POSITIVE_INFINITY, 1000 / 144)).toBe(0);
    expect(pacedFrameIntervalMs(0, 1000 / 144)).toBe(0);
  });

  /**
   * A Play view's game frames over `seconds` of a `hz` display whose callbacks come `jitter(index)` ms off the
   * vsync, each timestamp floored to whole milliseconds when `quantize` (WebKit's timers outside cross-origin
   * isolation); returns how many vsyncs apart the game frames were, after the first half second.
   */
  function gameFrameGaps(cap: number, hz: number, options: { seconds?: number; notesDisplay?: boolean; quantize?: boolean } = {}) {
    const { seconds = 2, notesDisplay = true, quantize = false } = options;
    const scheduler = new RenderScheduler();
    scheduler.setFrameCap(cap);
    const vsyncs: number[] = [];
    for (let index = 0; index < seconds * hz; index++) {
      const exact = (index * 1000) / hz + ((index * 7) % 5) * 0.08;
      const now = quantize ? Math.floor(exact) : exact;
      if (notesDisplay) scheduler.noteDisplayFrame(now);
      if (!scheduler.shouldRunGameFrame(now)) continue;
      scheduler.noteGameFrame(now);
      vsyncs.push(index);
    }
    const settled = vsyncs.filter((index) => index >= hz / 2);
    return settled.slice(1).map((index, at) => index - settled[at]!);
  }

  it.each([
    { cap: 60, hz: 144, gap: 3 },
    { cap: 60, hz: 120, gap: 2 },
    { cap: 60, hz: 90, gap: 2 },
    { cap: 60, hz: 60, gap: 1 },
    { cap: 30, hz: 60, gap: 2 },
  ])("runs a cap of $cap on a $hz Hz display every $gap vsyncs, evenly", ({ cap, hz, gap }) => {
    const gaps = gameFrameGaps(cap, hz);
    expect(gaps.length).toBeGreaterThan(10);
    expect(new Set(gaps)).toEqual(new Set([gap]));
    // Through 1 ms timer steps too.
    expect(new Set(gameFrameGaps(cap, hz, { quantize: true }))).toEqual(new Set([gap]));
  });

  it("runs a game frame on every vsync with no cap, the Display Refresh Rate default", () => {
    for (const hz of [60, 120, 144]) expect(new Set(gameFrameGaps(0, hz))).toEqual(new Set([1]));
  });

  it("runs and draws every animation frame with a cap at or above the display rate, as with no cap", () => {
    for (const cap of [0, 60, 1000]) {
      const scheduler = new RenderScheduler();
      scheduler.setFrameCap(cap);
      scheduler.setAlwaysRender(true);
      const vsync = 1000 / 60;
      let now = 0;
      for (let index = 0; index < 30; index++, now += vsync) {
        scheduler.noteDisplayFrame(now);
        scheduler.noteGameFrame(now);
        scheduler.noteRendered(now);
      }
      // A long frame, then a callback 5 ms after it: the display allows a frame, so the cap does too.
      now += 2 * vsync;
      scheduler.noteDisplayFrame(now);
      scheduler.noteGameFrame(now);
      scheduler.noteRendered(now);
      now += 5;
      scheduler.noteDisplayFrame(now);
      expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(vsync, 9);
      expect(scheduler.shouldRunGameFrame(now), `cap ${cap}`).toBe(true);
      expect(scheduler.shouldRender(now), `cap ${cap}`).toBe(true);
    }
  });

  it("leaves a view that notes no display frames on the cap's own interval", () => {
    // 60 on 144 Hz without a measurement alternates two and three vsyncs.
    expect(new Set(gameFrameGaps(60, 144, { notesDisplay: false }))).toEqual(new Set([2, 3]));
  });

  it.each([
    { cap: 0, hz: 60, interval: 1000 / 60 },
    { cap: 0, hz: 90, interval: 1000 / 90 },
    { cap: 0, hz: 120, interval: 1000 / 120 },
    { cap: 0, hz: 144, interval: 1000 / 144 },
    // A cap paces on whole refreshes: 60 on 144 Hz runs every third (48 Hz), on 90 Hz every second (45 Hz).
    { cap: 60, hz: 144, interval: 3000 / 144 },
    { cap: 60, hz: 90, interval: 2000 / 90 },
    { cap: 240, hz: 144, interval: 1000 / 144 },
  ])("reports the game-frame interval a cap of $cap runs at on a $hz Hz display", ({ cap, hz, interval }) => {
    const scheduler = new RenderScheduler();
    scheduler.setFrameCap(cap);
    for (let index = 0; index < 30; index++) scheduler.noteDisplayFrame((index * 1000) / hz);
    expect(scheduler.gameFrameIntervalMs()).toBeCloseTo(interval, 9);
  });

  it("reports the cap's own interval before the display is measured, and nothing without a cap", () => {
    const scheduler = new RenderScheduler();
    expect(scheduler.gameFrameIntervalMs()).toBe(0);
    scheduler.setFrameCap(30);
    expect(scheduler.gameFrameIntervalMs()).toBeCloseTo(1000 / 30, 12);
  });

  it("measures the display again after the page was hidden", () => {
    const scheduler = new RenderScheduler();
    for (let index = 0; index < 30; index++) scheduler.noteDisplayFrame((index * 1000) / 144);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(1000 / 144, 9);
    scheduler.setDocumentVisible(false);
    scheduler.setDocumentVisible(true);
    // The hidden gap is not a refresh interval: the next frame starts a new measurement on the same estimate.
    scheduler.noteDisplayFrame(60_000);
    scheduler.noteDisplayFrame(60_000 + 1000 / 144);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(1000 / 144, 9);
  });
});

describe("render scheduler: Half Rate When Idle", () => {
  const VSYNC = 1000 / 60;
  /** An editor viewport: always renders, paced by its Viewport Frame Cap. */
  const editorView = (cap: number, idleHalfRate: boolean) => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    scheduler.setFrameCap(cap);
    scheduler.setIdleHalfRate(idleHalfRate);
    return scheduler;
  };
  /** 60 Hz display callbacks in [from, to); returns when each drawn frame began. */
  const drive = (scheduler: RenderScheduler, from: number, to: number, duringFrame?: () => void) => {
    const drawn: number[] = [];
    for (let vsync = Math.ceil(from / VSYNC - 1e-9); vsync * VSYNC < to; vsync += 1) {
      const now = vsync * VSYNC;
      if (!scheduler.shouldRender(now)) continue;
      duringFrame?.();
      scheduler.noteRendered(now);
      drawn.push(now);
    }
    return drawn;
  };

  it("draws at the full cap for a second without activity, then at half the cap", () => {
    const scheduler = editorView(60, true);
    expect(drive(scheduler, 0, 1000)).toHaveLength(60);
    expect(scheduler.gateState(990).halfRate).toBe(false);
    expect(drive(scheduler, 1000, 2000).length).toBeLessThanOrEqual(31);
    expect(drive(scheduler, 2000, 3000)).toHaveLength(30);
    expect(scheduler.gateState(3000)).toMatchObject({ idleHalfRate: true, halfRate: true, frameCap: 60 });
  });

  it("keeps half the cap with jittered callbacks, frames that begin after their check, and a faster display", () => {
    const scheduler = editorView(60, true);
    let drawn = 0;
    // 60 Hz callbacks up to 1.5 ms late; each frame begins 2 ms after its admission check.
    for (let vsync = 0; vsync < 300; vsync += 1) {
      const now = vsync * VSYNC + [0, 1.5, 0.4][vsync % 3]!;
      if (!scheduler.shouldRender(now)) continue;
      scheduler.noteRendered(now + 2);
      if (now >= 1990) drawn += 1;
    }
    expect(drawn).toBe(90);
    // A 120 Hz display under a 60 FPS cap.
    const fast = editorView(60, true);
    let fastDrawn = 0;
    for (let tick = 0; tick < 600; tick += 1) {
      const now = tick * (1000 / 120);
      if (!fast.shouldRender(now)) continue;
      fast.noteRendered(now);
      if (now >= 1995) fastDrawn += 1;
    }
    expect(fastDrawn).toBe(90);
  });

  it("never halves with the setting off", () => {
    const scheduler = editorView(60, false);
    expect(drive(scheduler, 0, 3000)).toHaveLength(180);
    expect(scheduler.gateState(3000).halfRate).toBe(false);
  });

  it("never halves while a render lease is held, as Play and the fly-through hold one", () => {
    const scheduler = editorView(60, true);
    const release = scheduler.acquireContinuous("play");
    expect(drive(scheduler, 0, 3000)).toHaveLength(180);
    expect(scheduler.gateState(3000).halfRate).toBe(false);
    // Released: a full second at the cap before halving again.
    release();
    expect(drive(scheduler, 3000, 3990)).toHaveLength(60);
    expect(drive(scheduler, 5000, 6000)).toHaveLength(30);
  });

  it("halves from a changed Viewport Frame Cap", () => {
    const scheduler = editorView(60, true);
    drive(scheduler, 0, 2000);
    scheduler.setFrameCap(30);
    drive(scheduler, 2000, 3000);
    expect(drive(scheduler, 3000, 4000)).toHaveLength(15);
    expect(scheduler.gateState(4000)).toMatchObject({ halfRate: true, frameCap: 30 });
  });

  it("does not count work raised by its own frames as activity", () => {
    // Editor cables invalidate from inside the frame that steps them.
    const scheduler = editorView(60, true);
    const invalidate = () => scheduler.invalidate("asset");
    drive(scheduler, 0, 2000, invalidate);
    expect(drive(scheduler, 2000, 3000, invalidate)).toHaveLength(30);
  });

  it.each([
    ["an invalidation (camera, gizmo, selection, edit)", (scheduler: RenderScheduler) => scheduler.invalidate("camera")],
    ["input or other view activity", (scheduler: RenderScheduler) => scheduler.noteActivity()],
    ["a render lease", (scheduler: RenderScheduler) => { scheduler.acquireContinuous("viewport-joystick")(); }],
    ["a requested frame", (scheduler: RenderScheduler) => scheduler.requestPausedFrame()],
    ["a resize", (scheduler: RenderScheduler) => { scheduler.setResizing(true); scheduler.setResizing(false); }],
    ["the view being shown again", (scheduler: RenderScheduler) => { scheduler.setVisible(false); scheduler.setVisible(true); }],
  ] as const)("returns to the full cap at once on %s", (_signal, signal) => {
    const scheduler = editorView(60, true);
    const last = drive(scheduler, 0, 3000).at(-1)!;
    expect(scheduler.shouldRender(last + VSYNC)).toBe(false);
    signal(scheduler);
    // The responding frame takes the next full-rate slot, not the next half-rate one.
    expect(scheduler.shouldRender(last + VSYNC)).toBe(true);
    expect(scheduler.gateState(last + VSYNC).halfRate).toBe(false);
    scheduler.noteRendered(last + VSYNC);
    expect(drive(scheduler, last + 2 * VSYNC, last + 2 * VSYNC + 890)).toHaveLength(54);
  });
});

describe("render scheduler: the animation frame a view without a game wants next", () => {
  const VIEW = { cap: 60, hz: 60, half: true };
  /** An editor viewport idle since 0 on a measured display, just after a drawn frame; its next refresh is `at`. */
  const measured = ({ cap, hz, half }: typeof VIEW, refreshes = 3 * hz) => {
    const scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    scheduler.setFrameCap(cap);
    scheduler.setIdleHalfRate(half);
    let index = 0;
    const draw = () => {
      const now = (index++ * 1000) / hz;
      scheduler.noteViewFrame(now);
      if (!scheduler.shouldRender(now)) return false;
      scheduler.noteRendered(now);
      return true;
    };
    let drew = false;
    while (index < refreshes || !drew) drew = draw();
    return { scheduler, at: (index * 1000) / hz };
  };

  it.each([
    { cap: 30, hz: 60, half: false, refreshes: 2 },
    { cap: 60, hz: 144, half: false, refreshes: 3 },
    { cap: 60, hz: 60, half: true, refreshes: 2 },
    { cap: 60, hz: 120, half: true, refreshes: 4 },
  ])("is the first one it draws in: cap $cap on $hz Hz, half rate $half", ({ refreshes, ...view }) => {
    const refresh = 1000 / view.hz;
    const { scheduler, at } = measured(view);
    const last = at - refresh, wanted = scheduler.nextAnimationFrameAt(false);
    // Half a refresh before the slot.
    expect(wanted).toBeCloseTo(last + (refreshes - 0.5) * refresh, 6);
    for (let index = 1; index <= refreshes; index++) {
      const now = last + index * refresh;
      scheduler.noteViewFrame(now);
      expect(scheduler.shouldRender(now), `refresh ${index}`).toBe(now >= wanted);
    }
  });

  it("is the full-rate slot until the view will have idled for a second by it, then the one after", () => {
    const { scheduler, at } = measured({ cap: 30, hz: 60, half: true });
    const refresh = 1000 / 60, last = at - refresh;
    expect(scheduler.nextAnimationFrameAt(false)).toBeCloseTo(last + 3.5 * refresh, 6);
    scheduler.noteActivity();
    expect(scheduler.nextAnimationFrameAt(false)).toBeCloseTo(last + 1.5 * refresh, 6);
  });

  it.each([
    ["paused", (scheduler: RenderScheduler) => scheduler.setPaused(true)],
    ["not shown", (scheduler: RenderScheduler) => scheduler.setVisible(false)],
    ["under a dialog", (scheduler: RenderScheduler) => scheduler.setObstructed(true)],
    ["held by an obstruction lease", (scheduler: RenderScheduler) => { scheduler.acquireObstruction(); }],
    ["resizing", (scheduler: RenderScheduler) => scheduler.setResizing(true)],
    ["without anything to draw", (scheduler: RenderScheduler) => scheduler.setAlwaysRender(false)],
  ] as const)("is none while %s, measured or not", (_state, hold) => {
    for (const scheduler of [measured(VIEW).scheduler, new RenderScheduler()]) {
      scheduler.setAlwaysRender(true);
      expect(scheduler.nextAnimationFrameAt(false)).toBeLessThan(Infinity);
      hold(scheduler);
      expect(scheduler.nextAnimationFrameAt(false)).toBe(Infinity);
      // The page hidden, its one animation frame is asked for now and comes when it is shown.
      scheduler.setDocumentVisible(false);
      expect(scheduler.nextAnimationFrameAt(false)).toBe(0);
    }
  });

  it("is a paused view's requested frame at once", () => {
    const { scheduler } = measured(VIEW);
    scheduler.setPaused(true);
    scheduler.requestPausedFrame();
    expect(scheduler.nextAnimationFrameAt(false)).toBeLessThanOrEqual(0);
  });

  it.each([
    ["an invalidation", (scheduler: RenderScheduler) => scheduler.invalidate("camera")],
    ["activity", (scheduler: RenderScheduler) => scheduler.noteActivity()],
    ["a render lease", (scheduler: RenderScheduler) => { scheduler.acquireContinuous("viewport-joystick"); }],
    ["a requested frame", (scheduler: RenderScheduler) => scheduler.requestPausedFrame()],
    ["Half Rate When Idle turned off", (scheduler: RenderScheduler) => scheduler.setIdleHalfRate(false)],
    ["a raised cap", (scheduler: RenderScheduler) => scheduler.setFrameCap(120)],
    ["a forced pacing", (scheduler: RenderScheduler) => scheduler.setFramePacing("everyFrame")],
  ] as const)("comes nearer on %s over an idle view, which is told once", (name, signal) => {
    const { scheduler } = measured(name === "a raised cap" ? { cap: 30, hz: 60, half: false } : VIEW);
    const before = scheduler.nextAnimationFrameAt(false);
    let told = 0, wanted = before;
    scheduler.onPacingChanged = () => { told += 1; wanted = scheduler.nextAnimationFrameAt(false); };
    signal(scheduler);
    expect(wanted).toBeLessThan(before);
    signal(scheduler);
    expect(told).toBe(1);
  });

  it.each([
    ["Pause", (scheduler: RenderScheduler, on: boolean) => scheduler.setPaused(on)],
    ["the view", (scheduler: RenderScheduler, on: boolean) => scheduler.setVisible(!on)],
    ["the page", (scheduler: RenderScheduler, on: boolean) => scheduler.setDocumentVisible(!on)],
    ["a dialog", (scheduler: RenderScheduler, on: boolean) => scheduler.setObstructed(on)],
    ["a resize", (scheduler: RenderScheduler, on: boolean) => scheduler.setResizing(on)],
    ["Always Render", (scheduler: RenderScheduler, on: boolean) => scheduler.setAlwaysRender(!on)],
  ] as const)("is told of as %s holds it and lets it go", (_gate, gate) => {
    const { scheduler } = measured({ cap: 30, hz: 60, half: false });
    const told = vi.fn();
    scheduler.onPacingChanged = told;
    gate(scheduler, true);
    gate(scheduler, true);
    expect(told).toHaveBeenCalledTimes(1);
    gate(scheduler, false);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("is told of an obstruction lease and its release, and of the first lease or edit of a view that draws on demand", () => {
    const { scheduler } = measured({ cap: 30, hz: 60, half: false });
    const told = vi.fn();
    scheduler.onPacingChanged = told;
    const release = scheduler.acquireObstruction();
    expect(told).toHaveBeenCalledTimes(1);
    release();
    release();
    expect(told).toHaveBeenCalledTimes(2);
    scheduler.setAlwaysRender(false);
    told.mockClear();
    const drop = scheduler.acquireContinuous("camera");
    expect(told).toHaveBeenCalledTimes(1);
    drop();
    expect(told).toHaveBeenCalledTimes(2);
    scheduler.invalidate("asset");
    scheduler.invalidate("asset");
    expect(told).toHaveBeenCalledTimes(3);
  });

  it("does not move with a drag's signals over an active view, which is told nothing", () => {
    const { scheduler, at } = measured({ cap: 30, hz: 60, half: true });
    scheduler.noteActivity();
    const told = vi.fn();
    scheduler.onPacingChanged = told;
    const drag = () => { scheduler.noteActivity(); scheduler.invalidate("camera"); scheduler.invalidate("gizmo"); };
    for (let index = 0; index < 60; index++) {
      const now = at + (index * 1000) / 60;
      scheduler.noteViewFrame(now);
      drag();
      if (scheduler.shouldRender(now)) scheduler.noteRendered(now);
      drag();
    }
    expect(told).not.toHaveBeenCalled();
  });
});

describe("snapshot sampler", () => {
  it("replaces capacity state and ignores stale layout generations", () => {
    const sampler = new SnapshotSampler(1);
    const stale = new Float32Array(snapshotFloatCount(1));
    writeSnapshotHeader(stale, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
      layoutGeneration: 0,
    });
    expect(sampler.installLayout(4, 1)).toBe(true);
    sampler.push(stale);
    expect(sampler.sample()).toBeNull();
    const current = new Float32Array(snapshotFloatCount(4));
    writeSnapshotHeader(current, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
      layoutGeneration: 1,
    });
    sampler.push(current);
    expect(sampler.sample()?.frameId).toBe(2);
  });

  it("ignores unpublished zeroed snapshot buffers", () => {
    const sampler = new SnapshotSampler(4);
    sampler.push(new Float32Array(snapshotFloatCount(4)));
    expect(sampler.sample()).toBeNull();
  });

  it("samples a published snapshot with no actors", () => {
    const buf = new Float32Array(snapshotFloatCount(4));
    writeSnapshotHeader(buf, {
      frameId: 2,
      tickIndex: 2,
      actorCount: 0,
      scriptMs: 0,
      physicsMs: 0,
    });
    const sampler = new SnapshotSampler(4);
    sampler.push(buf);
    const out = sampler.sample();
    expect(out).not.toBeNull();
    expect(out!.actorCount).toBe(0);
    expect(out!.frameId).toBe(2);
  });

  it("clear drops published snapshots so sample returns null", () => {
    const buf = new Float32Array(snapshotFloatCount(1));
    writeSnapshotHeader(buf, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId: 0,
      position: { x: 1, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    const sampler = new SnapshotSampler(1);
    sampler.push(buf);
    expect(sampler.sample()?.actorCount).toBe(1);
    sampler.clear();
    expect(sampler.sample()).toBeNull();
  });

  it("copies into an owned buffer instead of slicing each push", () => {
    const slice = vi.spyOn(Float32Array.prototype, "slice");
    const buf = new Float32Array(snapshotFloatCount(2));
    writeSnapshotHeader(buf, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      scriptMs: 0,
      physicsMs: 0,
    });
    writeActorSlot(buf, 0, {
      slotId: 0,
      position: { x: 1, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: 1,
    });
    const sampler = new SnapshotSampler(2);
    try {
      for (let i = 0; i < 16; i++) sampler.push(buf);
      expect(slice).not.toHaveBeenCalled();
    } finally {
      slice.mockRestore();
    }
    buf[snapshotFloatCount(0) + 1] = 99;
    const sampled = sampler.sample();
    expect(sampled?.actors[0]?.position.x).toBe(1);
  });

  it("decodes a buffered snapshot once however often it is sampled, and again after a push or clear", () => {
    const frame = (frameId: number, x: number) => {
      const buf = new Float32Array(snapshotFloatCount(2));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 1, scriptMs: 0, physicsMs: 0 });
      writeActorSlot(buf, 0, {
        slotId: 4, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 }, flags: 1,
      });
      return buf;
    };
    const sampler = new SnapshotSampler(2);
    sampler.push(frame(1, 10));
    const sampled = sampler.sample()!;
    // Rows are decoded in place, so a re-decode shows up as a write to the row.
    let decodes = 0;
    let x = sampled.actors[0]!.position.x;
    Object.defineProperty(sampled.actors[0]!.position, "x", { get: () => x, set: (value: number) => { decodes++; x = value; } });
    const revision = sampler.revision;

    expect(sampler.sample()).toBe(sampled);
    expect(sampler.sample()).toBe(sampled);
    expect(decodes).toBe(0);
    expect(sampler.revision).toBe(revision);

    sampler.push(frame(2, 25));
    expect(sampler.revision).not.toBe(revision);
    expect(sampler.sample()?.frameId).toBe(2);
    expect(decodes).toBe(1);
    expect(sampled.actors[0]!.position.x).toBe(25);

    sampler.clear();
    expect(sampler.sample()).toBeNull();
    sampler.push(frame(3, 7));
    expect(sampler.sample()?.actors[0]?.position.x).toBe(7);
  });

  it("samples a smaller snapshot without reading an earlier larger frame's rows", () => {
    const sampler = new SnapshotSampler(32);
    const push = (frameId: number, rows: Array<[slotId: number, x: number]>) => {
      const buf = new Float32Array(snapshotFloatCount(32));
      rows.forEach(([slotId, x], index) => writeActorSlot(buf, index, {
        slotId,
        position: { x, y: 1, z: 2 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 2, z: 3 },
        flags: 1,
      }));
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: rows.length, scriptMs: 0, physicsMs: 0 });
      sampler.push(buf);
    };
    push(1, [[0, 0], [1, 10], [2, 20], [3, 30]]);
    // Lands in the buffer that held frame 1; its rows past the second remain.
    push(2, [[5, 16], [4, 6]]);

    const out = sampler.sample()!;
    expect(out.frameId).toBe(2);
    expect(out.actorCount).toBe(2);
    expect(out.actors.slice(0, 2).map(({ slotId, position, scale }) => ({ slotId, x: position.x, y: position.y, scale })))
      .toEqual([
        { slotId: 5, x: 16, y: 1, scale: { x: 1, y: 2, z: 3 } },
        { slotId: 4, x: 6, y: 1, scale: { x: 1, y: 2, z: 3 } },
      ]);
  });

  it("polls attached shared buffers and decodes only dirty rows on steady-state frames", () => {
    const capacity = 32;
    const pair = SeqLockSnapshotPair.create(capacity);
    const shared = pair.sharedBuffers()!;
    const sampler = new SnapshotSampler(capacity);
    const copy = { ...shared, control: new ArrayBuffer(shared.control.byteLength) as unknown as SharedArrayBuffer };
    expect(sampler.installLayout(capacity, 0, copy)).toBe(false);
    expect(sampler.isShared).toBe(false);
    expect(sampler.installLayout(capacity, 0, shared)).toBe(true);
    expect(sampler.isShared).toBe(true);

    const publishFull = (frameId: number) => {
      const buf = pair.beginWrite();
      for (let i = 0; i < 16; i++) {
        writeActorSlot(buf, i, {
          slotId: i,
          position: { x: i * 10, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: SNAPSHOT_FLAG_VISIBLE,
        });
      }
      writeSnapshotHeader(buf, { frameId, tickIndex: frameId, actorCount: 16, scriptMs: 0, physicsMs: 0 });
      writeSnapshotDirtyMeta(pair.writerDirtyView()!, frameId, SNAPSHOT_DIRTY_FLAG_TRACKED | SNAPSHOT_DIRTY_FLAG_FULL, 16, false);
      pair.publish();
    };
    publishFull(1);
    publishFull(2);
    expect(sampler.hasNewShared()).toBe(true);
    expect(sampler.pollShared()).toBe(true);
    expect(sampler.hasNewShared()).toBe(false);
    const first = sampler.sample()!;
    expect(first.full).toBe(true);
    expect(first.actorCount).toBe(16);

    // Watch writes to an untouched row to prove incremental sample does not re-decode it.
    let untouchedWrites = 0;
    let untouchedX = first.actors[5]!.position.x;
    Object.defineProperty(first.actors[5]!.position, "x", {
      get: () => untouchedX,
      set: (value: number) => { untouchedWrites++; untouchedX = value; },
    });

    const buf3 = pair.beginWrite();
    const dirtyView3 = pair.writerDirtyView()!;
    writeSnapshotDirtyMeta(dirtyView3, 3, SNAPSHOT_DIRTY_FLAG_TRACKED, 16, true);
    writeActorSlot(buf3, 2, {
      slotId: 2,
      position: { x: 999, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
      flags: SNAPSHOT_FLAG_VISIBLE,
    });
    markSnapshotDirtyRow(dirtyView3, 2);
    writeSnapshotHeader(buf3, { frameId: 3, tickIndex: 3, actorCount: 16, scriptMs: 0, physicsMs: 0 });
    pair.publish();

    expect(sampler.pollShared()).toBe(true);
    const second = sampler.sample()!;
    expect(second.full).toBe(false);
    expect(second.dirtyCount).toBe(1);
    expect(second.dirtyRows?.[0]).toBe(2);
    expect(second.actors[2]?.position.x).toBe(999);
    expect(untouchedWrites).toBe(0);
  });
});

describe("writeSampledAudioPoses", () => {
  it("reuses scratch pose objects across samples", () => {
    const sampled = {
      actorCount: 1,
      actors: [
        {
          slotId: 3,
          position: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      ],
    };
    const out: Parameters<typeof writeSampledAudioPoses>[1] = [];
    const slots = new Set([3]);
    writeSampledAudioPoses(sampled, out, slots);
    const first = out[0];
    expect(first).toMatchObject({
      slotId: 3,
      position: { x: 1, y: 2, z: 3, qx: 0, qy: 0, qz: 0, qw: 1 },
    });
    sampled.actors[0]!.position.x = 8;
    writeSampledAudioPoses(sampled, out, slots);
    expect(out[0]).toBe(first);
    expect(out[0]?.position.x).toBe(8);
  });

  describe("for the emitter slots only", () => {
    // Slot ids are not row indices: row i holds slot SLOTS[i].
    const SLOTS = [5, 7, 9, 11];
    const snapshot = (slotIds: number[]) => ({
      actorCount: slotIds.length,
      actors: slotIds.map((slotId) => ({
        slotId,
        position: { x: slotId * 10, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      })),
    });
    const written = (out: Parameters<typeof writeSampledAudioPoses>[1]) =>
      out.map((row) => [row.slotId, row.position.x]).sort((a, b) => a[0]! - b[0]!);

    it("poses just the requested actors and drops a slot that left the snapshot", () => {
      const out: Parameters<typeof writeSampledAudioPoses>[1] = [];
      const rows = new Map<number, number>();
      expect(writeSampledAudioPoses(snapshot(SLOTS), out, new Set([7, 11]), rows)).toBe(2);
      expect(written(out)).toEqual([[7, 70], [11, 110]]);

      // Slot 7 despawns: slot 11 moves up a row, the memo must not return a neighbour.
      expect(writeSampledAudioPoses(snapshot([5, 9, 11]), out, new Set([7, 11]), rows)).toBe(1);
      expect(written(out)).toEqual([[11, 110]]);

      // It spawns again later in the list and is found by the rescan.
      expect(writeSampledAudioPoses(snapshot([5, 9, 11, 7]), out, new Set([7, 11]), rows)).toBe(2);
      expect(written(out)).toEqual([[7, 70], [11, 110]]);
      expect(writeSampledAudioPoses(snapshot(SLOTS), out, new Set(), rows)).toBe(0);
      expect(out).toEqual([]);
    });

    it("does not read unrelated actors while the snapshot rows hold still", () => {
      let reads = 0;
      const actors = Array.from({ length: 200 }, (_, slotId) => ({
        get slotId() { reads++; return slotId; },
        position: { x: slotId * 10, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      }));
      const sampled = { actorCount: actors.length, actors };
      const out: Parameters<typeof writeSampledAudioPoses>[1] = [];
      const rows = new Map<number, number>();
      const slots = new Set([150, 3]);
      writeSampledAudioPoses(sampled, out, slots, rows);
      expect(reads).toBeGreaterThanOrEqual(actors.length);

      reads = 0;
      for (const actor of actors) actor.position.x += 1;
      expect(writeSampledAudioPoses(sampled, out, slots, rows)).toBe(2);
      expect(reads).toBeLessThanOrEqual(2 * slots.size);
      expect(written(out)).toEqual([[3, 31], [150, 1501]]);
    });
  });
});
