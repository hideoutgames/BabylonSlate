import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { PLAY_FRAME_PHASE, type FramePhase } from "@haptic/bridge";
import { runAtFrameTime } from "./frame-clock";

/**
 * When an Engine's frame runs within the browser's: in the animation frame (`animationFrame`), or in a task that the
 * animation frame posts, which runs once the browser's rendering update, its present of the last frame included, is over
 * (`afterUpdate`). There is one Engine frame per animation frame it asks for either way.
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
 *
 * A view may also say from when on its next animation frame is wanted (`PlayFramePhaseLease.pace`; any other view's
 * lease, `viewFramePacing`, does only that and never changes the phase). Under a frame cap that leaves refreshes out,
 * the requester then waits on a timer and asks for that one animation frame, not for the ones in between: after an
 * animation frame in which nothing is drawn, WebKit on an iPad delivers the next one late, so a loop that sat out every
 * other one missed its slots.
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

/** What an Engine asked for since the first view on it (`engineFrameRequests`): ever growing, read as differences. */
export interface FrameRequests {
  asked: number;
  timers: number;
  /** How late the timers came in all, and how many of them by more than `LATE_TIMER_MS`. */
  timerLateMs: number;
  lateTimers: number;
}
/** A timer this late misses its frame's refresh on a 60 Hz display, about (`REQUEST_MARGIN`). */
export const LATE_TIMER_MS = 8;

/** A playing view's hold on its Engine's phase. */
export interface PlayFramePhaseLease {
  /** Debug (`framephase`): puts the Engine in `phase` while this view plays; null: back to Play's own. */
  force(phase: FramePhase | null): void;
  /**
   * `wantedAt` gives the time (`performance.now()`'s) from which this view wants its next animation frame, asked as each
   * frame ends; 0 for at once. The Engine waits only while all its views agree, until the earliest.
   */
  pace(wantedAt: () => number): void;
  /** What `wantedAt` answers may have changed: a wait under way ends, and the animation frame is asked for now. */
  wake(): void;
  release(): void;
}

/** The say of a view that is not playing in when its Engine asks for animation frames. */
export interface ViewFramePacingLease {
  /**
   * What `wantedAt` answers may have moved: a wait under way that ends later than any view now wants ends at that time,
   * or now. One that still fits goes on, so an animation frame in which nothing is due is not asked for.
   */
  retime(): void;
  release(): void;
}
/** Times wanted this close, in milliseconds, are the same: a timer is not set again for less. */
const SAME_TIME_MS = 0.5;

type Lease = { forced: FramePhase | null; wantedAt: (() => number) | null };

class EngineFrames {
  private readonly engine: LoopEngine;
  /** Where animation frames come from when the Engine had a requester of its own. */
  private readonly source: FrameRequester | null;
  /** The playing views, which alone decide the phase, and the others. */
  private readonly plays = new Set<Lease>();
  private readonly views = new Set<Lease>();
  private channel: MessageChannel | null = null;
  private lastId = 0;
  /**
   * The frame the loop waits for, in fields: a frame allocates nothing. `queuedId` is 0 while none is queued, and
   * `inTask` says that its animation frame has come, at `time`, and its task is posted.
   */
  private queuedId = 0;
  private callback: FrameRequestCallback | null = null;
  private frame = 0;
  /** The timer the queued frame waits on before its animation frame is asked for; null once it is. */
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inTask = false;
  private time = 0;
  private disposed = false;
  /** Animation frames asked for, and how late the timers before them came, since the first view. */
  readonly requests: FrameRequests = { asked: 0, timers: 0, timerLateMs: 0, lateTimers: 0 };
  private timerDueAt = 0;
  /** The time the views wanted when the timer was set, which it may pass by under a millisecond. */
  private waitsFor = 0;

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
    for (const lease of this.plays) phase = lease.forced ?? PLAY_FRAME_PHASE;
    return phase;
  }

  get playing(): boolean {
    return this.plays.size > 0;
  }

  lease(): PlayFramePhaseLease {
    const lease: Lease = { forced: null, wantedAt: null };
    this.plays.add(lease);
    return {
      force: (phase) => { lease.forced = phase; },
      pace: (wantedAt) => { lease.wantedAt = wantedAt; },
      wake: () => this.wake(),
      release: () => {
        this.plays.delete(lease);
        this.wake();
        if (!this.plays.size && !this.inTask) this.closeChannel();
      },
    };
  }

  view(wantedAt: () => number): ViewFramePacingLease {
    const lease: Lease = { forced: null, wantedAt };
    this.views.add(lease);
    this.retime();
    return {
      retime: () => this.retime(),
      release: () => { if (this.views.delete(lease)) this.retime(); },
    };
  }

  private request(callback: FrameRequestCallback): number {
    if (this.disposed) return 0;
    this.queuedId = ++this.lastId;
    this.callback = callback;
    this.inTask = false;
    this.askAt(this.earliest());
    return this.queuedId;
  }

  /** Asks for the queued frame's animation frame at `at`: on a timer, or now when that is past. */
  private askAt(at: number): void {
    const now = performance.now();
    // Whole milliseconds: timers drop the fraction.
    const wait = at > 0 ? Math.max(0, Math.ceil(at - now)) : 0;
    if (wait === 0) {
      this.askNow();
      return;
    }
    this.waitsFor = at;
    this.timerDueAt = now + wait;
    this.timer = setTimeout(this.onTimer, wait);
  }

  /**
   * The earliest time a view wants an animation frame; 0 for at once. A view that wants none (infinity) is left out,
   * and with no other the Engine runs every one, for whatever else goes by its frames.
   */
  private earliest(): number {
    let at = Number.POSITIVE_INFINITY;
    for (const lease of this.plays) at = Math.min(at, lease.wantedAt?.() ?? 0);
    for (const lease of this.views) at = Math.min(at, lease.wantedAt?.() ?? 0);
    return Number.isFinite(at) ? at : 0;
  }

  private readonly onTimer = (): void => {
    const late = Math.max(0, performance.now() - this.timerDueAt);
    this.requests.timers += 1;
    this.requests.timerLateMs += late;
    if (late > LATE_TIMER_MS) this.requests.lateTimers += 1;
    this.askNow();
  };

  private askNow(): void {
    this.timer = null;
    this.frame = this.requestFrame(this.onAnimationFrame);
  }

  private wake(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.askNow();
  }

  private retime(): void {
    if (this.timer === null) return;
    const at = this.earliest();
    if (at > 0 && at >= this.waitsFor - SAME_TIME_MS) return;
    clearTimeout(this.timer);
    this.askAt(at);
  }

  private readonly onAnimationFrame = (time: number): void => {
    if (this.queuedId === 0 || this.inTask) return;
    if (this.phase === "animationFrame") {
      this.take()(time);
      return;
    }
    this.inTask = true;
    this.time = time;
    this.port().postMessage(0);
  };

  /** The queued frame's callback; none is queued afterwards. */
  private take(): FrameRequestCallback {
    const callback = this.callback!;
    this.queuedId = 0;
    this.callback = null;
    this.inTask = false;
    return callback;
  }

  private cancel(id: number): void {
    if (id === 0 || this.queuedId !== id) return;
    const posted = this.inTask;
    this.take();
    // Its animation frame is not asked for yet.
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
      return;
    }
    // Past its animation frame, its task finds nothing queued.
    if (posted) return;
    const host = this.source ?? this.page();
    if (typeof host?.cancelAnimationFrame === "function") host.cancelAnimationFrame(this.frame);
    else clearTimeout(this.frame);
  }

  private readonly onTask = (): void => {
    if (!this.inTask) return;
    const callback = this.take(), observer = taskObserver;
    observer?.begin();
    try {
      runAtFrameTime(this.time, callback);
    } finally {
      observer?.end();
      if (!this.plays.size) this.closeChannel();
    }
  };

  private port(): MessagePort {
    if (!this.channel) {
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = this.onTask;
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
    this.requests.asked += 1;
    const host = this.source ?? this.page();
    if (typeof host?.requestAnimationFrame === "function") return host.requestAnimationFrame(callback);
    // Without animation frames (Node), as Babylon does.
    return setTimeout(callback, 16) as unknown as number;
  }

  private dispose(): void {
    this.cancel(this.queuedId);
    this.disposed = true;
    this.plays.clear();
    this.views.clear();
    this.closeChannel();
  }
}

const engines = new WeakMap<AbstractEngine, EngineFrames>();

function framesOf(engine: AbstractEngine): EngineFrames {
  let frames = engines.get(engine);
  if (!frames) engines.set(engine, frames = new EngineFrames(engine as LoopEngine));
  return frames;
}

/** A game plays on `engine` from now until the lease is released: its frames run in Play's phase (`PLAY_FRAME_PHASE`). */
export function playFramePhase(engine: AbstractEngine): PlayFramePhaseLease {
  return framesOf(engine).lease();
}

/**
 * A view that is not playing draws on `engine` until the lease is released. `wantedAt` gives the time
 * (`performance.now()`'s) from which it wants its next animation frame, asked as each frame ends: 0 for at once,
 * infinity when it wants none.
 */
export function viewFramePacing(engine: AbstractEngine, wantedAt: () => number): ViewFramePacingLease {
  return framesOf(engine).view(wantedAt);
}

/** Whether a game plays on `engine`. */
export function enginePlays(engine: AbstractEngine): boolean {
  return engines.get(engine)?.playing ?? false;
}

/** What `engine` asked for since the first view on it; null before. */
export function engineFrameRequests(engine: AbstractEngine): Readonly<FrameRequests> | null {
  return engines.get(engine)?.requests ?? null;
}

/** The phase `engine`'s frames run in now. */
export function engineFramePhase(engine: AbstractEngine): FramePhase {
  return engines.get(engine)?.phase ?? "animationFrame";
}
