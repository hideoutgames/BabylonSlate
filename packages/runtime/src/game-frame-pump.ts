/**
 * The frames of a page that shows a game, for Play in the editor and the player alike: one signal per presented frame of
 * the view, with the input captured since the last, to the game's worker or its runtime in the page, and what each answer
 * lets go of. Pausing, a Simulation, tracing and the error screens stay with the host.
 *
 * It runs every frame, so nothing here allocates per frame.
 */
import { HostFrameDriver, type FrameSignal, type GameFrameSource, type HostFrameTarget } from "@haptic/bridge";
import { encodeInputEvents, type RawInputEvent } from "@haptic/input";
import type { RuntimeDriver } from "./driver";
import type { GameSnapshots } from "./game-snapshots";

/** The most often an unanswered frame is logged: a worker stuck for seconds logs once, not every 250 ms. */
const FRAME_STALL_LOG_INTERVAL_MS = 10_000;

/** The view's side of the frames (`EngineHandle`). */
export interface FramePumpView {
  attachGameFrames(source: GameFrameSource | null): void;
  notifySharedSnapshot?(frameId: number): void;
  releaseSnapshotFrame(frameId: number): void;
}

/** The page's input capture (`InputCaptureHandle`). */
export interface FramePumpInput {
  pollGamepads(): void;
  setTick(tick: number): void;
  readonly ring: { drain(): RawInputEvent[] };
}

/** The game's worker (`GameWorkerHost`). */
export interface FramePumpWorker {
  postFrame(signal: Readonly<FrameSignal>): void;
  onSnapshotNotify?(handler: (frameId: number) => void): void;
  onFrameDone(handler: (serial: number, frameId: number) => void): void;
}

export interface GameFramePumpOptions {
  view: FramePumpView;
  worker(): FramePumpWorker | null;
  runtime(): Pick<RuntimeDriver, "pushInputBuffer" | "frame" | "reportError" | "copySnapshot" | "frameId"> | null;
  input(): FramePumpInput | null;
  snapshots: Pick<GameSnapshots<never>, "showFrame">;
  /** The game was stopped, or failed: nothing it still sends reaches the view. */
  stopped(): boolean;
  /** The input a frame carries, before it is encoded. */
  onInput?(events: readonly RawInputEvent[]): void;
  /** The game answered a frame, or ran it in the page: its commands and pose have arrived. */
  onAnswered?(frameId: number): void;
  /** Every unanswered frame. */
  onStall?(serial: number, waitedMs: number): void;
  /** The line for the log about an unanswered frame, at most one in ten seconds; `next` is how the host goes on. */
  logStall(message: string): void;
  /** What the log says went on without the answer: `Play`, or `it` for the game. */
  stallSubject: "Play" | "it";
  /** About once a second, with a frame. */
  onSecond(nowMs: number): void;
  /** Whether a frame that stops the game in the page still counts for `onSecond`. */
  samplesStoppingFrame: boolean;
}

export type GameFramePump = ReturnType<typeof createGameFramePump>;

export function createGameFramePump(options: GameFramePumpOptions) {
  const { view, snapshots, stopped } = options;
  let stallLoggedAt = Number.NEGATIVE_INFINITY;
  let secondStartedAt = 0;
  let suspended = false;
  const driver = new HostFrameDriver({
    takeInput: (serial) => {
      const input = options.input();
      if (!input) return null;
      input.pollGamepads();
      const drained = input.ring.drain();
      // Events captured from now on travel with the next frame: the input stamp is the frame serial.
      input.setTick(serial + 1);
      if (drained.length === 0) return null;
      options.onInput?.(drained);
      return encodeInputEvents(drained);
    },
    onStall: (serial, waitedMs) => {
      options.onStall?.(serial, waitedMs);
      const now = performance.now();
      if (now - stallLoggedAt < FRAME_STALL_LOG_INTERVAL_MS) return;
      stallLoggedAt = now;
      options.logStall(`The game did not answer frame ${serial} within ${Math.round(waitedMs)} ms; ${options.stallSubject} went on with the next frame.`);
    },
  });
  const countSecond = () => {
    const now = performance.now();
    if (now - secondStartedAt < 1000) return;
    options.onSecond(now);
    secondStartedAt = now;
  };
  const toWorker: HostFrameTarget = {
    synchronous: false,
    send: (signal) => {
      options.worker()?.postFrame(signal);
      countSecond();
    },
  };
  const inPage: HostFrameTarget = {
    synchronous: true,
    // The frame runs before the view samples: the frame shows the logic it just ran.
    send: (signal) => {
      const runtime = options.runtime();
      if (stopped() || !runtime) return;
      if (signal.input) runtime.pushInputBuffer(signal.input);
      // Like the worker, a throwing frame is reported and the next frame still runs. A frame can also stop the game,
      // which disposes the view.
      try { runtime.frame(signal.deltaSeconds, { frameTimeMs: signal.frameTimeMs }); }
      catch (error) { if (!stopped()) runtime.reportError(error); }
      if (stopped() || options.runtime() !== runtime) {
        if (options.samplesStoppingFrame) countSecond();
        return;
      }
      snapshots.showFrame(runtime);
      if (!stopped()) options.onAnswered?.(runtime.frameId);
      countSecond();
    },
  };
  return {
    /** The serial of the next frame, which input captured now travels with. */
    get nextSerial(): number { return driver.serial + 1; },
    get pace() { return driver.pace; },
    /** Hears the worker's answers. */
    listen(worker: FramePumpWorker): void {
      worker.onSnapshotNotify?.((frameId) => {
        if (stopped()) return;
        view.notifySharedSnapshot?.(frameId);
      });
      worker.onFrameDone((serial, frameId) => {
        if (stopped()) return;
        view.releaseSnapshotFrame(frameId);
        driver.frameDone(serial);
        // After the frame's commands and pose: a pause the tick raised has already been delivered.
        options.onAnswered?.(frameId);
      });
    },
    /** The view's game-frame cadence drives the game from here on, wherever it runs by now. */
    start(): void {
      secondStartedAt = performance.now();
      options.input()?.setTick(driver.serial + 1);
      driver.attach(options.worker() ? toWorker : inPage);
      view.attachGameFrames(driver);
    },
    stop(): void {
      view.attachGameFrames(null);
      driver.attach(null);
    },
    /** The next frame carries no elapsed time: the game's time stood still. */
    resetClock(): void { driver.resetClock(); },
    /** The page is in the background, where no frames run; the first one back carries no elapsed time. */
    setSuspended(next: boolean): void {
      driver.setSuspended(next);
      if (!next && suspended) secondStartedAt = performance.now();
      suspended = next;
    },
  };
}
