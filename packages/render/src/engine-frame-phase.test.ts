import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineFramePhase, engineFrameRequests, observeFrameTasks, playFramePhase, viewFramePacing } from "./engine-frame-phase";
import { frameClockMs } from "./frame-clock";
import { RenderScheduler } from "./render-scheduler";

/** A browser's animation frames and message tasks, run by hand: `frame(time)` runs one rendering update's callbacks. */
let animationFrames: Map<number, FrameRequestCallback>;
let tasks: Array<() => void>;
let openPorts: number;
let nextFrame = 0;
const frame = (time: number) => {
  const due = [...animationFrames.values()];
  animationFrames.clear();
  for (const callback of due) callback(time);
};
const runTasks = () => { for (const task of tasks.splice(0)) task(); };

class FakeChannel {
  port1: { onmessage: (() => void) | null; close: () => void };
  port2: { postMessage: () => void };
  constructor() {
    openPorts += 1;
    let open = true;
    const port1 = this.port1 = { onmessage: null as (() => void) | null, close: () => { if (open) openPorts -= 1; open = false; } };
    this.port2 = { postMessage: () => { tasks.push(() => { if (open) port1.onmessage?.(); }); } };
  }
}

let engine: NullEngine;
/** Engine frames run, by the time their animation frame was stamped with (`_renderLoop`'s own argument). */
let ran: number[];
const loop = () => {};

beforeEach(() => {
  animationFrames = new Map();
  tasks = [];
  openPorts = 0;
  ran = [];
  vi.stubGlobal("MessageChannel", FakeChannel);
  engine = new NullEngine();
  (engine as unknown as { customAnimationFrameRequester: unknown }).customAnimationFrameRequester = {
    requestAnimationFrame: (callback: FrameRequestCallback) => { animationFrames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: (id: number) => { animationFrames.delete(id); },
  };
  const internals = engine as unknown as { _processFrame(time: number): void };
  const process = internals._processFrame.bind(engine);
  internals._processFrame = (time) => { ran.push(time); process(time); };
});
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("engine frame phase", () => {
  it("runs a playing Engine's frame in a task after the animation frame, once per animation frame, with its time", () => {
    const lease = playFramePhase(engine);
    engine.runRenderLoop(loop);
    expect(engineFramePhase(engine)).toBe("afterUpdate");
    for (const time of [1000, 1016.7, 1033.3]) {
      frame(time);
      expect(ran).not.toContain(time);
      // Another rendering update before the task runs asks nothing more of the Engine.
      frame(time + 1);
      runTasks();
      expect(ran.at(-1)).toBe(time);
      expect(animationFrames.size).toBe(1);
    }
    expect(ran).toEqual([1000, 1016.7, 1033.3]);
    lease.release();
  });

  it("gives the task its animation frame's clock", () => {
    vi.spyOn(performance, "now").mockReturnValue(1006);
    const clock: number[] = [];
    engine.onBeginFrameObservable.add(() => { clock.push(frameClockMs()); });
    playFramePhase(engine);
    engine.runRenderLoop(loop);
    frame(1000);
    runTasks();
    expect(clock).toEqual([1000]);
  });

  it("puts an Engine back in the animation frame when its last playing view is gone, and closes its port", () => {
    engine.runRenderLoop(loop);
    const first = playFramePhase(engine), second = playFramePhase(engine);
    frame(1000);
    runTasks();
    first.release();
    expect(engineFramePhase(engine)).toBe("afterUpdate");
    // Released between the animation frame and its task: that frame still runs, and is the last to.
    frame(1016);
    second.release();
    expect(engineFramePhase(engine)).toBe("animationFrame");
    expect(openPorts).toBe(1);
    runTasks();
    expect(openPorts).toBe(0);
    frame(1033);
    expect(ran).toEqual([1000, 1016, 1033]);
    expect(tasks).toEqual([]);
  });

  it("takes over a frame that was queued before the view played, without losing or doubling it", () => {
    engine.runRenderLoop(loop);
    expect(animationFrames.size).toBe(1);
    playFramePhase(engine);
    expect(animationFrames.size).toBe(1);
    frame(1000);
    expect(ran).toEqual([]);
    runTasks();
    expect(ran).toEqual([1000]);
  });

  it("runs no frame after a cancel, before its animation frame or its task, and the next one once", () => {
    playFramePhase(engine);
    engine.runRenderLoop(loop);
    engine.stopRenderLoop(loop);
    expect(animationFrames.size).toBe(0);

    engine.runRenderLoop(loop);
    frame(1000);
    engine.stopRenderLoop(loop);
    engine.runRenderLoop(loop);
    // The cancelled frame's task finds a frame that still waits for its animation frame.
    runTasks();
    expect(ran).toEqual([]);
    frame(1016);
    runTasks();
    expect(ran).toEqual([1016]);
  });

  it("follows a forced phase from the next animation frame on, until it returns to Play's", () => {
    const lease = playFramePhase(engine);
    engine.runRenderLoop(loop);
    lease.force("animationFrame");
    frame(1000);
    expect(ran).toEqual([1000]);
    lease.force("afterUpdate");
    frame(1016);
    lease.force("animationFrame");
    runTasks();
    expect(ran).toEqual([1000, 1016]);
    lease.force(null);
    expect(engineFramePhase(engine)).toBe("afterUpdate");
    lease.force("animationFrame");
    lease.release();
    playFramePhase(engine);
    expect(engineFramePhase(engine)).toBe("afterUpdate");
  });

  it("runs nothing after the Engine is disposed, with a frame or its task pending", () => {
    playFramePhase(engine);
    engine.runRenderLoop(loop);
    frame(1000);
    engine.dispose();
    runTasks();
    expect(ran).toEqual([]);
    expect(openPorts).toBe(0);
    expect(animationFrames.size).toBe(0);
  });

  it("goes on after a lost graphics context, drawing nothing until it is back", () => {
    playFramePhase(engine);
    let drawn = 0;
    engine.runRenderLoop(() => { drawn += 1; });
    const context = engine as unknown as { _contextWasLost: boolean };
    context._contextWasLost = true;
    frame(1000);
    runTasks();
    expect(drawn).toBe(0);
    context._contextWasLost = false;
    frame(1016);
    runTasks();
    expect(drawn).toBe(1);
  });

  it("tells its observer of each frame's task, until it stops", () => {
    playFramePhase(engine);
    const seen: string[] = [];
    engine.onBeginFrameObservable.add(() => { seen.push("frame"); });
    const stop = observeFrameTasks({ begin: () => seen.push("begin"), end: () => seen.push("end") });
    engine.runRenderLoop(loop);
    frame(1000);
    runTasks();
    expect(seen).toEqual(["begin", "frame", "end"]);
    stop();
    frame(1016);
    runTasks();
    expect(seen).toEqual(["begin", "frame", "end", "frame"]);
  });

  it("leaves an Engine nothing plays on in the animation frame", () => {
    expect(engineFramePhase(engine as AbstractEngine)).toBe("animationFrame");
  });
});

/**
 * A playing Engine whose one view ticks and draws at `cap` on a display of a changeable rate, on a clock run by hand:
 * `run(refreshes)` goes through that many of the display's updates, each with its animation frames and their tasks.
 */
describe("engine frame pacing under a frame cap", () => {
  let scheduler: RenderScheduler;
  let lease: ReturnType<typeof playFramePhase>;
  /** Milliseconds between the display's updates. */
  let refresh: number;
  let vsync: number;
  /** The updates the game ticked in and the view drew in, by number, and the animation frames asked for in all. */
  let ticked: number[], drawn: number[], asked: number;
  let update: number;
  const HZ = (hz: number) => 1000 / hz;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    ticked = [];
    drawn = [];
    asked = update = 0;
    vsync = performance.now();
    refresh = HZ(60);
    const source = (engine as unknown as { customAnimationFrameRequester: { requestAnimationFrame(callback: FrameRequestCallback): number } }).customAnimationFrameRequester;
    const request = source.requestAnimationFrame;
    source.requestAnimationFrame = (callback) => { asked += 1; return request(callback); };
    scheduler = new RenderScheduler();
    scheduler.setAlwaysRender(true);
    lease = playFramePhase(engine);
    lease.pace(() => scheduler.nextAnimationFrameAt(true));
    engine.onBeginFrameObservable.add(() => {
      const now = frameClockMs();
      scheduler.noteDisplayFrame(now);
      if (!scheduler.shouldRunGameFrame(now)) return;
      scheduler.noteGameFrame(now);
      ticked.push(update);
    });
    engine.runRenderLoop(() => {
      const now = frameClockMs();
      if (!scheduler.shouldRender(now)) return;
      scheduler.noteRendered(now);
      drawn.push(update);
    });
  });
  afterEach(() => { vi.useRealTimers(); });

  /** One update of the display, `late` ms after its time, stamped `stamp` ms after it; the page's timers run up to it. */
  const step = (late = 0, stamp = 0) => {
    vsync += refresh;
    update += 1;
    vi.advanceTimersByTime(Math.max(0, vsync + late - performance.now()));
    frame(vsync + stamp);
    runTasks();
  };
  const run = (refreshes: number) => { for (let index = 0; index < refreshes; index++) step(); };
  const gaps = (updates: number[], from = 0) => updates.filter((at) => at > from).map((at, index, all) => at - (all[index - 1] ?? at)).slice(1);
  /** What the Engine waits on: a timer, or an animation frame asked for. Never both, never two. */
  const pending = () => ({ timers: vi.getTimerCount(), requests: animationFrames.size });

  it.each([
    { cap: 30, hz: 60, every: 2 },
    { cap: 30, hz: 120, every: 4 },
    { cap: 60, hz: 120, every: 2 },
    // More refreshes apart than the interval is measured from.
    { cap: 10, hz: 60, every: 6 },
  ])("runs a cap of $cap on a $hz Hz display every $every refreshes and asks for no animation frame in between", ({ cap, hz, every }) => {
    refresh = HZ(hz);
    scheduler.setFrameCap(cap);
    run(60);
    const before = asked;
    run(every * 100);
    expect(new Set(gaps(ticked, 60))).toEqual(new Set([every]));
    expect(ticked.filter((at) => at > 60)).toEqual(drawn.filter((at) => at > 60));
    expect(asked - before).toBe(100);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(hz), 9);
    expect(scheduler.activeFramePacing()).toBe("timer");
  });

  it.each([0, 60, 240])("asks for every animation frame with a cap of %d on a 60 Hz display", (cap) => {
    scheduler.setFrameCap(cap);
    run(60);
    const before = asked;
    run(100);
    expect(asked - before).toBe(100);
    expect(vi.getTimerCount()).toBe(0);
    expect(new Set(gaps(ticked, 60))).toEqual(new Set([1]));
    expect(scheduler.activeFramePacing()).toBe("everyFrame");
  });

  it("keeps the cadence through a late timer and a late animation frame, running each frame once", () => {
    scheduler.setFrameCap(30);
    run(60);
    // Timers that come up to 7 ms late still ask before the slot's refresh.
    const native = globalThis.setTimeout;
    let index = 0;
    vi.stubGlobal("setTimeout", (callback: () => void, ms: number) => native(callback, ms + (index++ * 3) % 8));
    run(40);
    expect(new Set(gaps(ticked, 60))).toEqual(new Set([2]));
    // One that misses it costs that frame a refresh, and the next comes two after it.
    vi.stubGlobal("setTimeout", (callback: () => void, ms: number) => { vi.stubGlobal("setTimeout", native); return native(callback, ms + 14); });
    run(20);
    const late = gaps(ticked, 100);
    expect(late.filter((gap) => gap !== 2)).toEqual([3]);
    // Animation frames whose callbacks run late in their refresh keep their own time.
    const from = update;
    for (let at = 0; at < 40; at++) step((at * 5) % 13);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([2]));
    expect(new Set(ticked).size).toBe(ticked.length);
    expect(drawn).toEqual(ticked);
  });

  it("keeps every second refresh when animation frames are stamped with when they run, up to half a refresh late", () => {
    scheduler.setFrameCap(30);
    run(60);
    const from = update, before = asked;
    // As WebKit on a Mac stamps them: about half on the refresh, the others up to 9 ms after it.
    const lates = [0, 0, 7, 0, 9, 3, 0, 0, 8, 1, 9, 0, 5];
    for (let at = 0; at < 600; at++) step(lates[(at * 5) % 13], lates[(at * 5) % 13]);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([2]));
    expect(drawn.filter((at) => at > from)).toEqual(ticked.filter((at) => at > from));
    expect(asked - before).toBeLessThanOrEqual(380);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(60), 9);
    expect(scheduler.activeFramePacing()).toBe("timer");
  });

  it("asks at once while a due draw waits, and goes back to every animation frame when told to", () => {
    scheduler.setFrameCap(30);
    run(60);
    expect(pending()).toEqual({ timers: 1, requests: 0 });
    scheduler.setFramePacing("everyFrame");
    lease.wake();
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    let before = asked;
    run(20);
    expect(asked - before).toBe(20);
    expect(new Set(gaps(ticked, 60))).toEqual(new Set([2]));
    scheduler.setFramePacing(null);
    run(2);
    before = asked;
    run(20);
    expect(asked - before).toBe(10);
    // The GPU held a due draw back: its slot is in the past until it is drawn.
    vi.spyOn(scheduler, "shouldRender").mockReturnValue(false);
    run(4);
    before = asked;
    run(20);
    expect(asked - before).toBe(20);
  });

  it("brings draws that fell between the game's frames back onto them, unless the GPU keeps holding them back", () => {
    scheduler.setFrameCap(30);
    run(60);
    expect(drawn).toEqual(ticked);
    const admit = scheduler.shouldRender.bind(scheduler);
    let held = (): boolean => false;
    vi.spyOn(scheduler, "shouldRender").mockImplementation((now) => !held() && admit(now));
    // Held for one refresh, the draw comes between two game frames.
    const from = update, tick = ticked.at(-1)!;
    held = () => update <= tick + 2;
    run(40);
    expect(gaps(drawn, tick - 1).filter((gap) => gap !== 2)).toEqual([3, 3]);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([2]));
    expect(drawn.filter((at) => at > from + 10)).toEqual(ticked.filter((at) => at > from + 10));
    const before = asked;
    run(20);
    expect(asked - before).toBe(10);
    // A GPU that takes three refreshes a frame still draws every third.
    held = () => update - drawn.at(-1)! < 3;
    const slow = update + 6;
    run(60);
    expect(new Set(gaps(drawn, slow))).toEqual(new Set([3]));
  });

  it("measures the display again when it becomes faster, and paces on the new rate", () => {
    scheduler.setFrameCap(30);
    run(60);
    for (const { hz, every } of [{ hz: 144, every: 5 }, { hz: 90, every: 3 }, { hz: 50, every: 2 }]) {
      refresh = HZ(hz);
      run(300);
      const from = update;
      const before = asked;
      run(every * 20);
      expect(scheduler.displayRefreshIntervalMs, `${hz} Hz`).toBeCloseTo(HZ(hz), 6);
      expect(new Set(gaps(ticked, from)), `${hz} Hz`).toEqual(new Set([every]));
      expect(asked - before, `${hz} Hz`).toBe(20);
    }
  });

  it("keeps the pace when a new rate shares it, and measures that rate once the cap tells them apart", () => {
    refresh = HZ(120);
    scheduler.setFrameCap(30);
    run(60);
    // Every third refresh at 90 Hz is as long as every fourth at 120.
    refresh = HZ(90);
    const from = update;
    run(60);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([3]));
    scheduler.setFrameCap(60);
    lease.wake();
    run(120);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(90), 9);
    expect(new Set(gaps(ticked, from + 150))).toEqual(new Set([2]));
  });

  /** Animation frames delivered as an iPad's WebKit does: only every one, three, one, three refreshes. */
  const deliver = (pattern: number[], frames: number) => {
    for (let index = 0; index < frames; index++) {
      const skipped = pattern[index % pattern.length]! - 1;
      for (let at = 0; at < skipped; at++) { vsync += refresh; update += 1; vi.advanceTimersByTime(refresh); }
      step();
    }
  };

  it("never asks for every animation frame again once measured, whatever gaps come", () => {
    scheduler.setFrameCap(30);
    run(60);
    for (const pattern of [[1, 3], [3, 1, 1], [3], [4, 1], [2, 3]]) {
      deliver(pattern, 200);
      expect(scheduler.displayRefreshIntervalMs, String(pattern)).toBeCloseTo(HZ(60), 9);
      expect(scheduler.activeFramePacing(), String(pattern)).toBe("timer");
    }
    // Stalls between refreshes, long and short, one or many in a row.
    for (const stall of [400, 95, 61, 3000]) for (let at = 0; at < 20; at++) {
      vsync += stall;
      vi.advanceTimersByTime(stall);
      step();
      if (at % 3 === 0) run(4);
    }
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(60), 9);
    expect(scheduler.refreshReplacements).toBe(0);
    run(10);
    const from = update;
    run(40);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([2]));
  });

  it("measures a display that gives its first animation frames one and three refreshes apart", () => {
    scheduler.setFrameCap(30);
    deliver([1, 3], 12);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(60), 9);
    expect(scheduler.activeFramePacing()).toBe("timer");
    run(4);
    const from = update;
    run(40);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([2]));
  });

  it("counts the animation frames it asks for and how late its timers come", () => {
    scheduler.setFrameCap(30);
    run(60);
    const before = { ...engineFrameRequests(engine)! };
    const native = globalThis.setTimeout;
    let index = 0;
    vi.stubGlobal("setTimeout", (callback: () => void, ms: number) => native(callback, ms + (index++ % 4 === 0 ? 10 : 2)));
    run(80);
    const after = engineFrameRequests(engine)!;
    const timers = after.timers - before.timers;
    expect(after.asked - before.asked).toBe(timers);
    expect((after.lateTimers - before.lateTimers) / timers).toBeCloseTo(0.25, 1);
    expect((after.timerLateMs - before.timerLateMs) / timers).toBeCloseTo(4, 0);
  });

  it("leaves one thing to wait for through a change of cap, a pause and a hidden page, and nothing once stopped", () => {
    scheduler.setFrameCap(30);
    run(60);
    expect(pending()).toEqual({ timers: 1, requests: 0 });
    scheduler.setFrameCap(15);
    lease.wake();
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    run(1);
    let from = update;
    run(40);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([4]));

    // Paused, the game's own frames go on at the cap; the view draws nothing.
    scheduler.setPaused(true);
    from = update;
    let before = asked;
    run(40);
    expect(asked - before).toBe(10);
    expect(drawn.filter((at) => at > from)).toEqual([]);
    scheduler.setPaused(false);
    run(4);

    // Hidden: the one animation frame is asked for, and comes when the page is shown.
    scheduler.setDocumentVisible(false);
    lease.wake();
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    vsync += 60_000;
    vi.advanceTimersByTime(60_000);
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    scheduler.setDocumentVisible(true);
    lease.wake();
    from = update;
    before = asked;
    run(41);
    expect(new Set(gaps(ticked, from))).toEqual(new Set([4]));
    // The first came of the request that waited while hidden.
    expect(asked - before).toBe(10);
    expect(scheduler.displayRefreshIntervalMs).toBeCloseTo(HZ(60), 9);

    expect(pending().timers).toBe(1);
    engine.stopRenderLoop();
    expect(pending()).toEqual({ timers: 0, requests: 0 });
  });

  it("asks at once when the view that waited is gone, and leaves nothing behind a disposed Engine", () => {
    scheduler.setFrameCap(30);
    run(60);
    const other = playFramePhase(engine);
    // A second playing view that says nothing wants every animation frame.
    run(2);
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    other.release();
    run(2);
    expect(pending()).toEqual({ timers: 1, requests: 0 });
    lease.release();
    expect(pending()).toEqual({ timers: 0, requests: 1 });
    lease = playFramePhase(engine);
    lease.pace(() => scheduler.nextAnimationFrameAt(true));
    run(4);
    expect(pending().timers).toBe(1);
    engine.dispose();
    // Babylon's own clean-up of its observers takes a timer of 0 ms; none of the Engine's is left to ask for a frame.
    vi.advanceTimersByTime(1);
    expect(pending()).toEqual({ timers: 0, requests: 0 });
  });
});

/** Views that do not play, on a clock run by hand: `at` milliseconds after the test began. */
describe("engine frame pacing of views that do not play", () => {
  let start: number;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.advanceTimersByTime(1000);
    start = performance.now();
  });
  afterEach(() => { vi.useRealTimers(); });
  const pending = () => ({ timers: vi.getTimerCount(), requests: animationFrames.size });
  const WAITS = { timers: 1, requests: 0 }, ASKED = { timers: 0, requests: 1 };
  /** Runs the queued frame, so the Engine asks its views again. */
  const next = () => { frame(performance.now()); runTasks(); };

  it("leave the phase and its port to the playing views", () => {
    const view = viewFramePacing(engine, () => 0);
    engine.runRenderLoop(loop);
    expect(engineFramePhase(engine)).toBe("animationFrame");
    frame(1000);
    expect(ran).toEqual([1000]);
    const play = playFramePhase(engine);
    expect(engineFramePhase(engine)).toBe("afterUpdate");
    frame(1016);
    expect(ran).toEqual([1000]);
    runTasks();
    expect(openPorts).toBe(1);
    play.release();
    expect(engineFramePhase(engine)).toBe("animationFrame");
    expect(openPorts).toBe(0);
    frame(1033);
    expect(ran).toEqual([1000, 1016, 1033]);
    view.release();
  });

  it.each([
    { name: "the earliest of two", times: [40, 25], waits: 25 },
    { name: "the one that wants any", times: [Infinity, 30], waits: 30 },
    { name: "none while one wants the next", times: [0, 30], waits: 0 },
    { name: "none when none wants any", times: [Infinity, Infinity], waits: 0 },
  ])("wait for $name", ({ times, waits }) => {
    for (const time of times) viewFramePacing(engine, () => time > 0 && Number.isFinite(time) ? start + time : time);
    engine.runRenderLoop(loop);
    if (waits === 0) { expect(pending()).toEqual(ASKED); return; }
    expect(pending()).toEqual(WAITS);
    vi.advanceTimersByTime(waits - 1);
    expect(pending()).toEqual(WAITS);
    vi.advanceTimersByTime(1);
    expect(pending()).toEqual(ASKED);
  });

  it("keep a wait that still fits, and end one early only for a time that is earlier", () => {
    let wanted = start + 40;
    const view = viewFramePacing(engine, () => wanted);
    engine.runRenderLoop(loop);
    for (const later of [start + 40, start + 39.7, start + 90, start + 40]) {
      wanted = later;
      view.retime();
      expect(pending()).toEqual(WAITS);
    }
    vi.advanceTimersByTime(39);
    expect(pending()).toEqual(WAITS);
    vi.advanceTimersByTime(1);
    expect(pending()).toEqual(ASKED);
    // Asked for already: nothing to change.
    view.retime();
    expect(pending()).toEqual(ASKED);

    wanted = start + 80;
    next();
    expect(pending()).toEqual(WAITS);
    wanted = start + 60;
    view.retime();
    expect(pending()).toEqual(WAITS);
    vi.advanceTimersByTime(20);
    expect(pending()).toEqual(ASKED);

    for (const now of [0, start + 1, Infinity]) {
      wanted = performance.now() + 50;
      next();
      expect(pending()).toEqual(WAITS);
      wanted = now;
      view.retime();
      expect(pending()).toEqual(ASKED);
    }
  });

  it("change nothing of a game's wait while they want no frames, and bring it forward when they do", () => {
    const play = playFramePhase(engine);
    play.pace(() => start + 30);
    let wanted = Infinity;
    const view = viewFramePacing(engine, () => wanted);
    engine.runRenderLoop(loop);
    expect(pending()).toEqual(WAITS);
    view.retime();
    viewFramePacing(engine, () => Infinity).release();
    expect(pending()).toEqual(WAITS);
    vi.advanceTimersByTime(29);
    expect(pending()).toEqual(WAITS);
    wanted = 0;
    view.retime();
    expect(pending()).toEqual(ASKED);
  });

  it("are asked no more once released, and end the wait only they wanted", () => {
    const asked = vi.fn(() => start + 40);
    const first = viewFramePacing(engine, asked), second = viewFramePacing(engine, () => start + 60);
    engine.runRenderLoop(loop);
    first.release();
    expect(pending()).toEqual(WAITS);
    asked.mockClear();
    // Made again, as React's development mode does, and released twice.
    const again = viewFramePacing(engine, () => start + 60);
    again.release();
    again.release();
    first.release();
    second.release();
    expect(asked).not.toHaveBeenCalled();
    expect(pending()).toEqual(ASKED);
    next();
    expect(pending()).toEqual(ASKED);
    viewFramePacing(engine, () => performance.now() + 40);
    next();
    expect(pending()).toEqual(WAITS);
    engine.stopRenderLoop();
    expect(pending()).toEqual({ timers: 0, requests: 0 });
  });
});

/** Editor viewports on one Engine: each its own scheduler, always rendering, on a display run by hand. */
describe("engine frame pacing of editor viewports", () => {
  let asked: number, update: number, vsync: number, refresh: number;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.advanceTimersByTime(1000);
    asked = update = 0;
    vsync = performance.now();
    const source = (engine as unknown as { customAnimationFrameRequester: { requestAnimationFrame(callback: FrameRequestCallback): number } }).customAnimationFrameRequester;
    const request = source.requestAnimationFrame;
    source.requestAnimationFrame = (callback) => { asked += 1; return request(callback); };
  });
  afterEach(() => { vi.useRealTimers(); });
  const step = () => {
    vsync += refresh;
    update += 1;
    vi.advanceTimersByTime(Math.max(0, vsync - performance.now()));
    frame(vsync);
    runTasks();
  };
  const run = (refreshes: number) => { for (let index = 0; index < refreshes; index++) step(); };
  /** A viewport; `drawn` are the display updates it drew in. */
  const viewport = (cap: number, idleHalfRate = false) => {
    const scheduler = new RenderScheduler(), drawn: number[] = [];
    scheduler.setAlwaysRender(true);
    scheduler.setFrameCap(cap);
    scheduler.setIdleHalfRate(idleHalfRate);
    const lease = viewFramePacing(engine, () => scheduler.nextAnimationFrameAt(false));
    scheduler.onPacingChanged = lease.retime;
    engine.onBeginFrameObservable.add(() => scheduler.noteViewFrame(frameClockMs()));
    engine.runRenderLoop(() => {
      const now = frameClockMs();
      if (!scheduler.shouldRender(now)) return;
      scheduler.noteRendered(now);
      drawn.push(update);
    });
    return { scheduler, drawn, lease };
  };
  const gaps = (drawn: number[], from: number) => new Set(drawn.filter((at) => at > from).map((at, index, all) => at - (all[index - 1] ?? at)).slice(1));

  it.each([
    { cap: 30, hz: 60, half: false, every: 2 },
    { cap: 60, hz: 120, half: false, every: 2 },
    // Not two and three in turn: 48 fps.
    { cap: 60, hz: 144, half: false, every: 3 },
    { cap: 60, hz: 60, half: true, every: 2 },
    { cap: 60, hz: 120, half: true, every: 4 },
    { cap: 30, hz: 60, half: true, every: 4 },
    { cap: 60, hz: 144, half: true, every: 6 },
  ])("draws a cap of $cap on $hz Hz (idle at half rate: $half) every $every refreshes, asking for those frames alone", ({ cap, hz, half, every }) => {
    refresh = 1000 / hz;
    const { scheduler, drawn } = viewport(cap, half);
    run(hz * 3);
    const from = update, before = asked;
    run(every * 50);
    expect(gaps(drawn, from)).toEqual(new Set([every]));
    expect(drawn.filter((at) => at > from)).toHaveLength(50);
    expect(asked - before).toBe(50);
    expect(scheduler.activeFramePacing()).toBe("timer");
  });

  it("draws every animation frame at a cap the display does not exceed, before it is measured and after", () => {
    refresh = 1000 / 60;
    for (const cap of [60, 240]) {
      const { drawn, lease } = viewport(cap);
      const from = update;
      run(100);
      expect(drawn.filter((at) => at > from + 1)).toHaveLength(99);
      lease.release();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("answers activity over an idle viewport at the next refresh, and asks for no frame early while it is active", () => {
    refresh = 1000 / 60;
    const idle = viewport(60, true);
    run(181);
    if (idle.drawn.at(-1) !== update) run(1);
    const from = update;
    expect(idle.drawn.at(-1)).toBe(from);
    idle.scheduler.noteActivity();
    run(3);
    expect(idle.drawn.filter((at) => at > from)).toEqual([from + 1, from + 2, from + 3]);

    // A drag at a cap of 30: signals between frames move nothing.
    idle.scheduler.setFrameCap(30);
    run(4);
    const drag = update, before = asked;
    for (let at = 0; at < 100; at++) {
      idle.scheduler.noteActivity();
      idle.scheduler.invalidate("camera");
      run(1);
    }
    expect(gaps(idle.drawn, drag)).toEqual(new Set([2]));
    expect(asked - before).toBe(50);
  });

  it("keeps each viewport's cadence while two with different caps share the Engine", () => {
    refresh = 1000 / 60;
    const slow = viewport(15), fast = viewport(30);
    run(60);
    const from = update, before = asked;
    run(120);
    expect(gaps(slow.drawn, from)).toEqual(new Set([4]));
    expect(gaps(fast.drawn, from)).toEqual(new Set([2]));
    // At most one frame for each viewport's slot.
    expect(asked - before).toBeLessThanOrEqual(90);
    // Closed: the other waits for its own frames alone.
    fast.lease.release();
    fast.scheduler.setAlwaysRender(false);
    run(8);
    const alone = asked;
    run(40);
    expect(asked - alone).toBe(10);
  });

  it("measures the display itself when it is first shown, not the pace of the viewport it was hidden beside", () => {
    refresh = 1000 / 60;
    viewport(30);
    const hidden = viewport(60);
    hidden.scheduler.setVisible(false);
    run(200);
    expect(hidden.scheduler.displayRefreshIntervalMs).toBe(0);
    hidden.scheduler.setVisible(true);
    run(20);
    expect(hidden.scheduler.displayRefreshIntervalMs).toBeCloseTo(1000 / 60, 9);
    const from = update;
    run(40);
    expect(gaps(hidden.drawn, from)).toEqual(new Set([1]));
  });
});
