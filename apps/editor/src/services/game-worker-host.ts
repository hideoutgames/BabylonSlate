import { createGameWorkerHost as createSharedGameWorkerHost, type GameWorkerFailure, type GameWorkerHost as SharedGameWorkerHost } from "@haptic/bridge";
import { recordSessionTrailEvent, SessionTrailEventKind } from "@haptic/core";

/** What a session drives its game through; whether a kept worker failed is this module's to ask. */
export type GameWorkerHost = Omit<SharedGameWorkerHost, "failed">;

/** A worker error event as the host Worker reports it: where the module failed to load or evaluate. */
function describeWorkerError(event: ErrorEvent): string {
  const where = event.filename ? ` (${event.filename}${event.lineno ? `:${event.lineno}${event.colno ? `:${event.colno}` : ""}` : ""})` : "";
  return `The Play worker failed to start: ${event.message || "its module could not be loaded"}${where}`;
}

function describeFailure(failure: GameWorkerFailure): string {
  if (failure.kind === "error") return describeWorkerError(failure.event);
  if (failure.kind === "messageerror") return "The Play worker could not read a message from the game runtime.";
  return `The Play worker did not start within ${failure.seconds} seconds: its module never finished loading.`;
}

/** The next session's worker, kept ready while the editor is idle (`prewarmGameWorker`). */
let prewarmed: { host: SharedGameWorkerHost; physics: Set<string> } | null = null;

/**
 * Keep one game worker ready for the next session, so Play's start never waits for the worker module to load and
 * evaluate, nor (after {@link preloadPrewarmedGameWorkerPhysics}) for its physics engine to compile. The editor calls
 * it on idle time after a project opens and after each session ends, and at Play in case none is ready. The next
 * {@link createGameWorkerHost} takes it; {@link disposePrewarmedGameWorker} ends it when the project closes. A worker
 * that failed to start is replaced.
 */
export function prewarmGameWorker(): void {
  if (prewarmed && !prewarmed.host.failed()) return;
  disposePrewarmedGameWorker();
  let host: SharedGameWorkerHost;
  // A host without module workers falls back in-process when the session starts.
  try { host = spawnGameWorkerHost(); } catch { return; }
  prewarmed = { host, physics: new Set<string>() };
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
  if (!entry || entry.host.failed() || entry.physics.has(physicsWorld)) return;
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
  if (entry && !entry.host.failed()) return entry.host;
  entry?.host.terminate();
  return spawnGameWorkerHost();
}

/** Spawn the game worker via Vite-resolved module URL. */
function spawnGameWorkerHost(): SharedGameWorkerHost {
  const worker = new Worker(
    new URL(
      "@haptic/runtime/worker-entry",
      import.meta.url,
    ),
    { type: "module" },
  );
  const host = createSharedGameWorkerHost({
    worker,
    describeFailure,
    onTrail: (detail) => recordSessionTrailEvent(SessionTrailEventKind.worker, detail),
    startWait: "creation",
    claimsErrors: true,
    // The worker reports its own uncaught errors as runtime diagnostics, and Play goes on.
    errorAfterStart: "continue",
  });
  liveWorkers.add(worker);
  return {
    ...host,
    terminate: () => {
      liveWorkers.delete(worker);
      host.terminate();
    },
  };
}

/** The game workers spawned and not terminated: a Feature Test Check wraps their message handlers (`frame-attribution.ts`). */
const liveWorkers = new Set<Worker>();

export function liveGameWorkers(): Iterable<Worker> {
  return liveWorkers;
}
