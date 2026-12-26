import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineFramePhase, observeFrameTasks, playFramePhase } from "./engine-frame-phase";
import { frameClockMs } from "./frame-clock";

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
