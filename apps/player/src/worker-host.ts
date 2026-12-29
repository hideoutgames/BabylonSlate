import { createGameWorkerHost, type GameWorkerFailure, type GameWorkerHost } from "@haptic/bridge";
import { pageFileUrl } from "./build-id";

export type PlayerWorkerHost = Omit<GameWorkerHost, "onFailure"> & {
  /** The worker cannot run (`GameWorkerHost.onFailure`). */
  onError: (handler: (error: Error) => void) => void;
};

function describeFailure(failure: GameWorkerFailure): string {
  if (failure.kind === "messageerror") return "The game worker sent an unreadable message.";
  if (failure.kind === "timeout") return `The game worker did not start within ${failure.seconds} seconds: its module never finished loading.`;
  // WebKit reports a worker that failed to load or crashed without a message; keep where it was.
  const { message, filename, lineno, colno } = failure.event;
  const at = filename ? ` (${filename}:${lineno}:${colno})` : "";
  return message ? `${message}${at}` : `The game worker failed to start or stopped unexpectedly${at}.`;
}

/** The physics engine wasm the worker loads for 3D games. */
export function playerHavokWasmUrl(): string {
  return pageFileUrl("./havok/HavokPhysics.wasm");
}

/**
 * Start the game worker when a launch begins, before its download, so the worker module loads and
 * evaluates meanwhile. The boot adopts it (`PlayerBootOptions.worker`) unless it failed; the
 * launch terminates it when it stops or fails before then. Undefined when this host cannot start a
 * module worker: the boot then falls back as before.
 */
export function prewarmPlayerWorker(): PlayerWorkerHost | undefined {
  try { return createPlayerWorkerHost(); } catch { return undefined; }
}

/** Have a prewarmed worker compile the physics engine the game's `physicsWorld` runs on while the download continues. */
export function preloadPlayerWorkerPhysics(worker: PlayerWorkerHost | undefined, physicsWorld: "3d" | "2d"): void {
  if (!worker || worker.failed()) return;
  worker.postControl({ type: "preloadPhysics", physicsWorld, havokWasmUrl: playerHavokWasmUrl() });
}

export function createPlayerWorkerHost(): PlayerWorkerHost {
  const worker = new Worker(
    new URL("@haptic/runtime/worker-entry", import.meta.url),
    { type: "module" },
  );
  // The start wait belongs to the boot that adopts the worker, not to the download it was prewarmed through.
  const { onFailure, ...host } = createGameWorkerHost({ worker, describeFailure, startWait: "firstFailureHandler", errorAfterStart: "fail" });
  return { ...host, onError: (handler) => onFailure((message) => handler(new Error(message))) };
}
