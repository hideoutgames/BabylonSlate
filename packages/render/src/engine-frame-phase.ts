import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { PLAY_FRAME_PHASE, type FramePhase } from "@haptic/bridge";
import { runAtFrameTime } from "./frame-clock";

/**
 * When an Engine's frame runs within the browser's: in the animation frame (`animationFrame`), or in a task that the
 * animation frame posts, which runs once the browser's rendering update, its present of the last frame included, is over
 * (`afterUpdate`). There is one Engine frame per animation frame either way.
 *
 * Every Engine a game plays on runs `afterUpdate` (`playFramePhase`). Its GPU work is then queued behind the frame being
 * presented instead of a display interval later, so the GPU goes from one frame to the next without a gap: an iPad's GPU
 * steps its clock down while frames leave it idle part of the time, and stays fast when they do not. (That a frame
 * issued in the animation frame leaves it idle is the reading that fits what was measured: WebKit seems to start no
 * rendering update before the GPU finished the last frame.) What is drawn is presented by the next rendering update: one
 * display interval later than in the animation frame while frames keep the display's rate.
 *
 * The seam is Babylon's `customAnimationFrameRequester`, which its render loop asks for each frame and `_cancelFrame`
 * cancels through. One requester serves both phases and stays for the Engine's life, so a frame queued before a change
 * of phase is cancelled where it was queued. It takes animation frames from the requester it found, else the page.
 */
type FrameRequester = {
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame?(id: number): void;
  requestID?: number;
};
type LoopEngine = AbstractEngine & {
  customAnimationFrameRequester: FrameRequester | null;
  _frameHandler: number;
  _cancelFrame(): void;
  _queueNewFrameForRenderLoop(): void;
};

/** Told as a frame's task begins and ends (`observeFrameTasks`). */
export interface FrameTaskObserver {
  begin(): void;
  end(): void;
}
let taskObserver: FrameTaskObserver | null = null;

/** Tells `observer` of every Engine frame that runs in a task, until the result is called; the last one set is told. */
export function observeFrameTasks(observer: FrameTaskObserver): () => void {
  taskObserver = observer;
  return () => { if (taskObserver === observer) taskObserver = null; };
}

/** A playing view's hold on its Engine's phase. */
export interface PlayFramePhaseLease {
  /** Debug (`framephase`): puts the Engine in `phase` while this view plays; null: back to Play's own. */
  force(phase: FramePhase | null): void;
  release(): void;
}

class EngineFrames {
  private readonly engine: LoopEngine;
  /** Where animation frames come from when the Engine had a requester of its own. */
  private readonly source: FrameRequester | null;
  private readonly leases = new Set<{ forced: FramePhase | null }>();
  private channel: MessageChannel | null = null;
  private lastId = 0;
  /** The frame the loop waits for: its animation frame, then (`time` set) its task. Null: none is queued. */
  private queued: { id: number; callback: FrameRequestCallback; frame: number; time: number | null } | null = null;
  private disposed = false;

  constructor(engine: LoopEngine) {
    this.engine = engine;
    this.source = engine.customAnimationFrameRequester;
    // A frame already queued was asked of another requester, which alone can cancel it: it is asked for again here.
    const waiting = engine._frameHandler !== 0;
    if (waiting) engine._cancelFrame();
    engine.customAnimationFrameRequester = {
      requestAnimationFrame: (callback) => this.request(callback),
      cancelAnimationFrame: (id) => this.cancel(id),
    };
    if (waiting) engine._queueNewFrameForRenderLoop();
    engine.onDisposeObservable.addOnce(() => this.dispose());
  }

  get phase(): FramePhase {
    let phase: FramePhase = "animationFrame";
    for (const lease of this.leases) phase = lease.forced ?? PLAY_FRAME_PHASE;
    return phase;
  }

  lease(): PlayFramePhaseLease {
    const lease: { forced: FramePhase | null } = { forced: null };
    this.leases.add(lease);
    return {
      force: (phase) => { lease.forced = phase; },
      release: () => {
        this.leases.delete(lease);
        if (!this.leases.size && this.queued?.time == null) this.closeChannel();
      },
    };
  }

  private request(callback: FrameRequestCallback): number {
    if (this.disposed) return 0;
    const id = ++this.lastId;
    const queued = this.queued = { id, callback, frame: 0, time: null as number | null };
    queued.frame = this.requestFrame((time) => {
      if (this.queued !== queued) return;
      if (this.phase === "animationFrame") {
        this.queued = null;
        callback(time);
        return;
      }
      queued.time = time;
      this.port().postMessage(0);
    });
    return id;
  }

  private cancel(id: number): void {
    const queued = this.queued;
    if (!queued || queued.id !== id) return;
    this.queued = null;
    // Past its animation frame, its task finds nothing queued.
    if (queued.time !== null) return;
    const host = this.source ?? this.page();
    if (typeof host?.cancelAnimationFrame === "function") host.cancelAnimationFrame(queued.frame);
    else clearTimeout(queued.frame);
  }

  private runTask(): void {
    const queued = this.queued;
    if (!queued || queued.time === null) return;
    this.queued = null;
    const { callback, time } = queued;
    const observer = taskObserver;
    observer?.begin();
    try {
      runAtFrameTime(time, () => callback(time));
    } finally {
      observer?.end();
      if (!this.leases.size) this.closeChannel();
    }
  }

  private port(): MessagePort {
    if (!this.channel) {
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = () => this.runTask();
    }
    return this.channel.port2;
  }

  private closeChannel(): void {
    if (!this.channel) return;
    this.channel.port1.onmessage = null;
    this.channel.port1.close();
    this.channel = null;
  }

  private page(): FrameRequester | null {
    return (this.engine.getHostWindow() ?? globalThis) as unknown as FrameRequester | null;
  }

  private requestFrame(callback: FrameRequestCallback): number {
    const host = this.source ?? this.page();
    if (typeof host?.requestAnimationFrame === "function") return host.requestAnimationFrame(callback);
    // Without animation frames (Node), as Babylon does.
    return setTimeout(callback, 16) as unknown as number;
  }

  private dispose(): void {
    if (this.queued) this.cancel(this.queued.id);
    this.disposed = true;
    this.leases.clear();
    this.closeChannel();
  }
}

const engines = new WeakMap<AbstractEngine, EngineFrames>();

/** A game plays on `engine` from now until the lease is released: its frames run in Play's phase (`PLAY_FRAME_PHASE`). */
export function playFramePhase(engine: AbstractEngine): PlayFramePhaseLease {
  let frames = engines.get(engine);
  if (!frames) engines.set(engine, frames = new EngineFrames(engine as LoopEngine));
  return frames.lease();
}

/** The phase `engine`'s frames run in now. */
export function engineFramePhase(engine: AbstractEngine): FramePhase {
  return engines.get(engine)?.phase ?? "animationFrame";
}
