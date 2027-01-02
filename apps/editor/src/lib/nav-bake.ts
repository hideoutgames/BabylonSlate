import type {
  NavMeshActorSettings,
  NavMeshGenerateInput,
  NavMeshGenerateSettings,
  XyChain,
} from "@haptic/navigation";
import type { NavBakeCollectExtras } from "@haptic/render";

export type NavBakePhase =
  | "showing"
  | "collecting"
  | "generating"
  | "writing";

export type NavBakeGeometry = Pick<NavMeshGenerateInput, "positions" | "indices" | "blockers" | "costAreas">;

export type RunNavBakeOptions = {
  waitPaintedFrame: () => Promise<void>;
  /** Null while the Scene's Viewport is not loaded. */
  collect: () => NavBakeGeometry | null | Promise<NavBakeGeometry | null>;
  generate: (input: NavMeshGenerateInput) => Promise<Uint8Array>;
  write: (bytes: Uint8Array) => Promise<void>;
  settings: NavMeshGenerateSettings;
  onPhase: (phase: NavBakePhase) => void;
  signal?: AbortSignal;
};

function abortError(): Error {
  const error = new Error("Bake aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/** Settles with `work`, or rejects as soon as `signal` aborts. */
function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function geometryReady(geometry: NavBakeGeometry | null): geometry is NavBakeGeometry {
  return geometry !== null && geometry.positions.length >= 9 && geometry.indices.length >= 3;
}

/** First-frame collect can miss meshes while the Viewport engine catches up. */
const COLLECT_ATTEMPTS = 8;

/** The Scene's geometry, tried again on the next frames while there is none; null or empty after that. */
async function collectReady(collect: RunNavBakeOptions["collect"], wait: () => Promise<void>, signal?: AbortSignal): Promise<NavBakeGeometry | null> {
  let geometry = await collect();
  for (let attempt = 1; attempt < COLLECT_ATTEMPTS && !geometryReady(geometry); attempt += 1) {
    throwIfAborted(signal);
    await wait();
    geometry = await collect();
  }
  return geometry;
}

/** What Show Navmesh draws of a Dynamic NavMesh: generated like a bake and stored nowhere; null without any ground. */
export async function runNavPreview(options: Pick<RunNavBakeOptions, "collect" | "generate" | "settings" | "waitPaintedFrame"> & { signal: AbortSignal }): Promise<Uint8Array | null> {
  const geometry = await collectReady(options.collect, options.waitPaintedFrame, options.signal);
  throwIfAborted(options.signal);
  return geometryReady(geometry) ? untilAborted(options.generate({ ...geometry, settings: options.settings }), options.signal) : null;
}

export async function runNavBake(options: RunNavBakeOptions): Promise<Uint8Array> {
  options.onPhase("showing");
  await options.waitPaintedFrame();
  throwIfAborted(options.signal);
  options.onPhase("collecting");
  const geometry = await collectReady(options.collect, options.waitPaintedFrame, options.signal);
  if (!geometryReady(geometry)) {
    throw new Error(geometry
      ? "Navmesh bake needs scene geometry (MeshComponent actors)."
      : "The Scene's Viewport is not loaded. Show it, then bake again.");
  }
  throwIfAborted(options.signal);
  options.onPhase("generating");
  // Cancel must not wait for a worker that may never reply; the caller
  // terminates it once the bake settles.
  const bytes = await untilAborted(
    options.generate({
      positions: geometry.positions,
      indices: geometry.indices,
      blockers: geometry.blockers,
      costAreas: geometry.costAreas,
      settings: options.settings,
    }),
    options.signal,
  );
  throwIfAborted(options.signal);
  options.onPhase("writing");
  await options.write(bytes);
  return bytes;
}

/**
 * What a bake collects beside the Scene's actors: the Tilemap walls of a NavMesh on the 2D plane, loaded only for one,
 * the Bake Bounds when they are on, and every NavMesh Blocker for the preview of a Dynamic NavMesh.
 */
export async function navBakeExtras(
  settings: NavMeshActorSettings,
  tilemapChains: () => Promise<readonly XyChain[]>,
): Promise<NavBakeCollectExtras> {
  return {
    ...(settings.plane === "xy" ? { tilemapChains: await tilemapChains() } : {}),
    ...(settings.type === "dynamic" ? { everyBlocker: true } : {}),
    ...(settings.bakeBoundsEnabled ? { bakeBounds: { min: settings.bakeBoundsMin, max: settings.bakeBoundsMax } } : {}),
  };
}

export function waitPaintedFrame(): Promise<void> {
  return new Promise((resolve) => {
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb: FrameRequestCallback) => setTimeout(cb, 0) as unknown as number;
    raf(() => raf(() => resolve()));
  });
}
