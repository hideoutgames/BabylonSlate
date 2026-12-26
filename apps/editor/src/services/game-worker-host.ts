import {
  controlTransferables,
  createFrameSignalPoster,
  dispatchCommandBatch,
  isSharedSnapshot,
  type BridgeHostMessage,
  type BridgeWorkerMessage,
  type CommandMessage,
  type ControlMessage,
  type FrameSignal,
} from "@haptic/bridge";
import { recordSessionTrailEvent, SessionTrailEventKind } from "@haptic/core";

export interface GameWorkerHost {
  postControl: (message: ControlMessage) => void;
  /** Send one frame signal with its input (`frame`): the session's `HostFrameDriver` target. */
  postFrame: (signal: Readonly<FrameSignal>) => void;
  /** The worker answered frame `serial` (`frameDone`); its poses up to `frameId` may be shown. */
  onFrameDone: (handler: (serial: number, frameId: number) => void) => void;
  onCommand: (handler: (command: CommandMessage) => void) => void;
  onSnapshot: (handler: (buffer: Float32Array) => void) => void;
  /** A shared-memory snapshot was published outside a frame (paused, before held markers), up to frame `frameId`. */
  onSnapshotNotify?: (handler: (frameId: number) => void) => void;
  /** The worker cannot run: it failed to load or evaluate, never started, or cannot read a message. Reported once. */
  onFailure: (handler: (message: string) => void) => void;
  terminate: () => void;
}

/** How long a worker may take to evaluate its module: the session boundary timeout, which a live worker answers well within. */
export const GAME_WORKER_START_TIMEOUT_MS = 10_000;

/** A worker error event as the host Worker reports it: where the module failed to load or evaluate. */
function describeWorkerError(event: ErrorEvent): string {
  const where = event.filename ? ` (${event.filename}${event.lineno ? `:${event.lineno}${event.colno ? `:${event.colno}` : ""}` : ""})` : "";
  return `The Play worker failed to start: ${event.message || "its module could not be loaded"}${where}`;
}

/** The next session's worker, kept ready while the editor is idle (`prewarmGameWorker`). */
let prewarmed: { host: GameWorkerHost; failed: boolean; physics: Set<string> } | null = null;

/**
 * Keep one game worker ready for the next session, so Play's start never waits for the worker module to load and
 * evaluate, nor (after {@link preloadPrewarmedGameWorkerPhysics}) for its physics engine to compile. The editor calls
 * it on idle time after a project opens and after each session ends, and at Play in case none is ready. The next
 * {@link createGameWorkerHost} takes it; {@link disposePrewarmedGameWorker} ends it when the project closes. A worker
 * that failed to start is replaced.
 */
export function prewarmGameWorker(): void {
  if (prewarmed && !prewarmed.failed) return;
  disposePrewarmedGameWorker();
  let host: GameWorkerHost;
  // A host without module workers falls back in-process when the session starts.
  try { host = spawnGameWorkerHost(); } catch { return; }
  const entry = { host, failed: false, physics: new Set<string>() };
  host.onFailure(() => { entry.failed = true; });
  prewarmed = entry;
}

/** Terminate the worker kept for the next session, if any: the project closed, or a development update changed code. */
export function disposePrewarmedGameWorker(): void {
  const entry = prewarmed;
  prewarmed = null;
  entry?.host.terminate();
}

// A development update can change the worker's modules: the next session starts a worker with the new code.
if (import.meta.hot) {
  import.meta.hot.on("vite:beforeUpdate", disposePrewarmedGameWorker);
  import.meta.hot.dispose(disposePrewarmedGameWorker);
}

/** Have the prewarmed worker, if any, load the physics engine a `physicsWorld` Scene runs on. */
export function preloadPrewarmedGameWorkerPhysics(physicsWorld: "3d" | "2d", havokWasmUrl: string): void {
  const entry = prewarmed;
  if (!entry || entry.failed || entry.physics.has(physicsWorld)) return;
  entry.physics.add(physicsWorld);
  entry.host.postControl({ type: "preloadPhysics", physicsWorld, havokWasmUrl });
}

/**
 * The session's game worker: the prewarmed one when it is still healthy,
 * otherwise a new one. Falls back by throwing so the caller can use
 * createInProcessRuntime.
 */
export function createGameWorkerHost(): GameWorkerHost {
  const entry = prewarmed;
  prewarmed = null;
  if (entry && !entry.failed) return entry.host;
  entry?.host.terminate();
  return spawnGameWorkerHost();
}

/** Spawn the game worker via Vite-resolved module URL. */
function spawnGameWorkerHost(): GameWorkerHost {
  const worker = new Worker(
    new URL(
      "@haptic/runtime/worker-entry",
      import.meta.url,
    ),
    { type: "module" },
  );
  liveWorkers.add(worker);

  const commandHandlers: Array<(command: CommandMessage) => void> = [];
  const snapshotHandlers: Array<(buffer: Float32Array) => void> = [];
  const snapshotNotifyHandlers: Array<(frameId: number) => void> = [];
  const frameDoneHandlers: Array<(serial: number, frameId: number) => void> = [];
  const failureHandlers: Array<(message: string) => void> = [];
  let installedGeneration = 0;
  let terminated = false;
  let started = false;
  let failure: string | null = null;
  const fail = (message: string) => {
    if (terminated || failure !== null) return;
    failure = message;
    recordSessionTrailEvent(SessionTrailEventKind.worker, `failed: ${message}`);
    clearTimeout(startTimer);
    for (const handler of failureHandlers) handler(message);
  };
  // A module worker that fails to fetch, parse or evaluate reports it only here: its own handlers never installed.
  // Once started, the worker reports its own uncaught errors as runtime diagnostics, and Play goes on.
  worker.onerror = (event: ErrorEvent) => {
    // Recorded either way: an error that reaches here after the start is one the worker's own handlers missed.
    const where = event.filename ? ` (${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0})` : "";
    recordSessionTrailEvent(SessionTrailEventKind.worker, `error${started ? " after its start" : ""}: ${event.message || "no message"}${where}`);
    if (started) return;
    event.preventDefault?.();
    fail(describeWorkerError(event));
  };
  worker.onmessageerror = () => {
    recordSessionTrailEvent(SessionTrailEventKind.worker, "messageerror: a message could not be read");
    fail("The Play worker could not read a message from the game runtime.");
  };
  const startTimer = setTimeout(() => {
    if (!started) fail(`The Play worker did not start within ${GAME_WORKER_START_TIMEOUT_MS / 1000} seconds: its module never finished loading.`);
  }, GAME_WORKER_START_TIMEOUT_MS);

  const post = (message: BridgeHostMessage, transfer?: Transferable[]) => {
    worker.postMessage(message, transfer ?? []);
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

  const stopped = () => terminated;
  // Per-frame posts reuse their envelope and transfer list: a post clones and detaches before it returns.
  const recycleMessage: Extract<BridgeHostMessage, { channel: "recycleSnapshot" }> = { channel: "recycleSnapshot", payload: new ArrayBuffer(0) };
  const recycleTransfer: [ArrayBuffer] = [recycleMessage.payload];
  const recycle = (buffer: ArrayBuffer) => {
    recycleMessage.payload = recycleTransfer[0] = buffer;
    post(recycleMessage, recycleTransfer);
  };
  const postFrame = createFrameSignalPoster(post);

  worker.onmessage = (event: MessageEvent<BridgeWorkerMessage>) => {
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
      dispatchCommandBatch(msg.payload, dispatchCommand, stopped);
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
      // Consumers (SnapshotSampler.push) copy synchronously, so the
      // buffer is safe to hand straight back for the worker's next frame —
      // avoids a fresh ArrayBuffer allocation every tick. The worker caps
      // unreturned snapshots, so a throwing consumer must still return it.
      try {
        for (const handler of snapshotHandlers) handler(buffer);
      } finally {
        recycle(ab);
      }
    }
  };

  return {
    postControl: (message) => post({ channel: "control", payload: message }, controlTransferables(message)),
    postFrame,
    onFrameDone: (handler) => {
      frameDoneHandlers.push(handler);
    },
    onCommand: (handler) => {
      commandHandlers.push(handler);
    },
    onSnapshot: (handler) => {
      snapshotHandlers.push(handler);
    },
    onSnapshotNotify: (handler) => {
      snapshotNotifyHandlers.push(handler);
    },
    onFailure: (handler) => {
      failureHandlers.push(handler);
      if (failure !== null) handler(failure);
    },
    terminate: () => {
      terminated = true;
      clearTimeout(startTimer);
      liveWorkers.delete(worker);
      worker.terminate();
    },
  };
}

/** The game workers spawned and not terminated: a Feature Test Check wraps their message handlers (`frame-attribution.ts`). */
const liveWorkers = new Set<Worker>();

export function liveGameWorkers(): Iterable<Worker> {
  return liveWorkers;
}
