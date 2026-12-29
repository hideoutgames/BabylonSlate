import type { BridgeHostMessage, BridgeWorkerMessage, CommandMessage, ControlMessage } from "./channels";
import { dispatchCommandBatch } from "./command-batch";
import { controlTransferables } from "./control-transfers";
import { createFrameSignalPoster, type FrameSignal } from "./frame-signal";
import { isSharedSnapshot } from "./seq-lock";

/** The page's side of a game worker: editor Play and the player each drive their game through one. */
export interface GameWorkerHost {
  postControl: (message: ControlMessage) => void;
  /** Send one frame signal with its input (`frame`): the host's `HostFrameDriver` target. */
  postFrame: (signal: Readonly<FrameSignal>) => void;
  /** The worker answered frame `serial` (`frameDone`); its poses up to `frameId` may be shown. */
  onFrameDone: (handler: (serial: number, frameId: number) => void) => void;
  onCommand: (handler: (command: CommandMessage) => void) => void;
  onSnapshot: (handler: (buffer: Float32Array) => void) => void;
  /** A shared-memory snapshot was published outside a frame (paused, before held markers), up to frame `frameId`. */
  onSnapshotNotify?: (handler: (frameId: number) => void) => void;
  /**
   * The worker cannot run: it failed to load or evaluate, never started, or cannot read a message. Reported once, and to
   * a handler attached after it too. From `errorsFailUntil` on, an uncaught error is no failure: the worker reports it itself.
   */
  onFailure: (handler: (message: string) => void) => void;
  /** Whether the worker has failed, with or without a handler attached: a prewarmed host is then replaced. */
  failed: () => boolean;
  /** The game runs: from now on an uncaught error does not end it (`errorsFailUntil: "running"`). */
  gameRunning: () => void;
  terminate: () => void;
}

/** Why a worker cannot run, which each host words for its users. */
export type GameWorkerFailure =
  | { kind: "error"; event: ErrorEvent }
  | { kind: "messageerror" }
  | { kind: "timeout"; seconds: number };

export interface GameWorkerHostOptions {
  /** The worker, which each app makes itself: the bundler must see the `new Worker(new URL(…))` in the app's own source. */
  worker: Worker;
  describeFailure: (failure: GameWorkerFailure) => string;
  /** What becomes of the worker, for a report of a page that stops after it. */
  onTrail?: (detail: string) => void;
  /**
   * When the wait for the worker's start begins: as the host is made, or once its first failure handler is attached, so
   * that a worker prewarmed through a long download gets the whole time once the game adopts it.
   */
  startWait: "creation" | "firstFailureHandler";
  /**
   * How long an uncaught error is a failure: until the worker has started, which is before it handles its first message, or
   * until the host says that the game runs (`gameRunning`), so that an error while it loads is one too.
   */
  errorsFailUntil: "start" | "running";
  /** An error that fails the worker is this host's to report: it does not go on to the page's own error handlers. */
  claimsErrors?: boolean;
}

/** How long a worker may take to evaluate its module: the session boundary timeout, which a live worker answers well within. */
export const GAME_WORKER_START_TIMEOUT_MS = 10_000;

export function createGameWorkerHost({ worker, describeFailure, onTrail, startWait, errorsFailUntil, claimsErrors }: GameWorkerHostOptions): GameWorkerHost {
  const commandHandlers: Array<(command: CommandMessage) => void> = [];
  const snapshotHandlers: Array<(buffer: Float32Array) => void> = [];
  const snapshotNotifyHandlers: Array<(frameId: number) => void> = [];
  const frameDoneHandlers: Array<(serial: number, frameId: number) => void> = [];
  const failureHandlers: Array<(message: string) => void> = [];
  let installedGeneration = 0;
  let terminated = false;
  let started = false;
  let running = false;
  let failure: string | null = null;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const fail = (cause: GameWorkerFailure) => {
    // One cause per worker: an error before the start timeout already said why it never started.
    if (terminated || failure !== null) return;
    const message = describeFailure(cause);
    failure = message;
    onTrail?.(`failed: ${message}`);
    clearTimeout(startTimer);
    for (const handler of [...failureHandlers]) handler(message);
  };
  // A worker whose module never evaluates posts nothing and may raise no error.
  const armStartTimer = () => {
    if (started || terminated || failure !== null || startTimer !== undefined) return;
    startTimer = setTimeout(() => {
      if (!started) fail({ kind: "timeout", seconds: GAME_WORKER_START_TIMEOUT_MS / 1000 });
    }, GAME_WORKER_START_TIMEOUT_MS);
  };
  if (startWait === "creation") armStartTimer();

  // A module worker that fails to fetch, parse or evaluate reports it only here: its own handlers never installed.
  // A started worker reports its own uncaught errors as runtime diagnostics as well, and a running game goes on.
  worker.onerror = (event: ErrorEvent) => {
    const where = event.filename ? ` (${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0})` : "";
    onTrail?.(`error${started ? " after its start" : ""}: ${event.message || "no message"}${where}`);
    if (errorsFailUntil === "running" ? running : started) return;
    if (claimsErrors) event.preventDefault?.();
    fail({ kind: "error", event });
  };
  worker.onmessageerror = () => {
    onTrail?.("messageerror: a message could not be read");
    fail({ kind: "messageerror" });
  };

  // Never written: `postMessage` only reads its transfer list.
  const noTransfer: Transferable[] = [];
  const post = (message: BridgeHostMessage, transfer: Transferable[] = noTransfer) => {
    worker.postMessage(message, transfer);
  };
  const dispatchCommand = (command: CommandMessage) => {
    if (command.type === "snapshotLayout") {
      if (command.shared && !isSharedSnapshot(command.shared)) {
        post({ channel: "snapshotLayoutRefused", generation: command.generation });
        return;
      }
      installedGeneration = command.generation;
      post({ channel: "snapshotLayoutAck", generation: installedGeneration });
    }
    for (const handler of commandHandlers) handler(command);
  };
  const isTerminated = () => terminated;
  // Per-frame posts reuse their envelope and transfer list: a post clones and detaches before it returns.
  const recycleMessage: Extract<BridgeHostMessage, { channel: "recycleSnapshot" }> = { channel: "recycleSnapshot", payload: new ArrayBuffer(0) };
  const recycleTransfer: [ArrayBuffer] = [recycleMessage.payload];
  const recycle = (buffer: ArrayBuffer) => {
    recycleMessage.payload = recycleTransfer[0] = buffer;
    post(recycleMessage, recycleTransfer);
  };

  worker.onmessage = (event: MessageEvent<BridgeWorkerMessage>) => {
    if (terminated) return;
    const msg = event.data;
    if (msg.channel === "ready") {
      started = true;
      clearTimeout(startTimer);
      return;
    }
    if (msg.channel === "command") {
      dispatchCommand(msg.payload);
      return;
    }
    if (msg.channel === "commands") {
      dispatchCommandBatch(msg.payload, dispatchCommand, isTerminated);
      return;
    }
    if (msg.channel === "frameDone") {
      for (const handler of frameDoneHandlers) handler(msg.serial, msg.frameId);
      return;
    }
    if (msg.channel === "snapshotNotify") {
      if (msg.generation !== installedGeneration) return;
      for (const handler of snapshotNotifyHandlers) handler(msg.frameId);
      return;
    }
    if (msg.channel === "snapshot") {
      const ab = msg.payload;
      if (msg.generation !== installedGeneration) {
        recycle(ab);
        return;
      }
      const buffer = new Float32Array(ab);
      // Consumers (SnapshotSampler.push) copy synchronously, so the buffer goes straight back for the worker's next
      // frame. The worker caps unreturned snapshots, so a throwing consumer must still return it.
      try {
        for (const handler of snapshotHandlers) handler(buffer);
      } finally {
        recycle(ab);
      }
    }
  };

  return {
    postControl: (message) => post({ channel: "control", payload: message }, controlTransferables(message)),
    postFrame: createFrameSignalPoster(post),
    onFrameDone: (handler) => { frameDoneHandlers.push(handler); },
    onCommand: (handler) => { commandHandlers.push(handler); },
    onSnapshot: (handler) => { snapshotHandlers.push(handler); },
    onSnapshotNotify: (handler) => { snapshotNotifyHandlers.push(handler); },
    onFailure: (handler) => {
      failureHandlers.push(handler);
      if (failure !== null) handler(failure);
      else armStartTimer();
    },
    failed: () => failure !== null,
    gameRunning: () => { running = true; },
    terminate: () => {
      if (terminated) return;
      terminated = true;
      clearTimeout(startTimer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      for (const handlers of [commandHandlers, snapshotHandlers, snapshotNotifyHandlers, frameDoneHandlers, failureHandlers]) handlers.length = 0;
      worker.terminate();
    },
  };
}

/** How long a stopped worker may take to run End Play and finish its save writes. */
export const GAME_WORKER_STOP_TIMEOUT_MS = 3_000;

/**
 * How long a page waits for a game it stops in another page, as the editor does for a Preview Build: that page's clock
 * starts later, and the last save still comes through this one.
 */
export const GAME_PAGE_STOP_TIMEOUT_MS = GAME_WORKER_STOP_TIMEOUT_MS + 1_000;

/**
 * Ends a game its host stops: End Play and On Game End run in the worker's stop phase and may write saves, so the worker
 * goes on until it reports `runtimeStopped` (the host then calls `finish`) or its time is up. `release` runs then, before
 * the worker is terminated: it lets go of what the saves needed. `ended` settles once the game can write no more.
 */
export function endGameWorker(worker: Pick<GameWorkerHost, "postControl" | "terminate">, release: () => void): { finish: () => void; ended: Promise<void> } {
  let settle = () => {};
  const ended = new Promise<void>((resolve) => { settle = resolve; });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    try { release(); } finally {
      worker.terminate();
      settle();
    }
  };
  const timeout = setTimeout(finish, GAME_WORKER_STOP_TIMEOUT_MS);
  // A worker that can take no message can end nothing.
  try { worker.postControl({ type: "stop" }); } catch { finish(); }
  return { finish, ended };
}
