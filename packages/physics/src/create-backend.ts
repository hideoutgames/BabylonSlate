import type { PhysicsBackend } from "./backend";
import { DEFAULT_GRAVITY } from "@haptic/core";
import type { PhysicsBackendOptions, PhysicsWorldKind, Vec3 } from "./types";
import { SoftwarePhysicsBackend } from "./software-backend";

export type CreatePhysicsBackendOptions = PhysicsBackendOptions & {
  /** Force the deterministic software backend (no wasm). Used by unit tests. */
  preferSoftware?: boolean;
};

/** Tracks which heavy backends were dynamically imported (lazy-load tests). */
export const loadedBackendModules = {
  havok: false,
  rapier: false,
};

export function resetLoadedBackendModules(): void {
  loadedBackendModules.havok = false;
  loadedBackendModules.rapier = false;
}

/**
 * Lazy factory: only dynamic-imports the engine matching `options.kind`.
 * A 3D scene never downloads Rapier; a 2D scene never downloads Havok.
 * A failed engine load rejects: it never falls back to software, so it cannot change collision behavior.
 */
export async function createPhysicsBackend(
  options: CreatePhysicsBackendOptions,
): Promise<PhysicsBackend> {
  if (options.preferSoftware) {
    return new SoftwarePhysicsBackend(options.kind, options.gravity);
  }

  if (options.kind === "3d") {
    const { HavokPhysicsBackend } = await import("./havok-backend");
    const backend = await HavokPhysicsBackend.create(options);
    loadedBackendModules.havok = true;
    return backend;
  }

  const { Rapier2DPhysicsBackend } = await import("./rapier-backend");
  const backend = await Rapier2DPhysicsBackend.create(options);
  loadedBackendModules.rapier = true;
  return backend;
}

/**
 * Start loading the native engine a `kind` world runs on (Havok for 3D, Rapier
 * for 2D) without creating a world, so its download and compile overlap other
 * work; `createPhysicsBackend` for that kind then reuses the loaded engine.
 */
export async function preloadPhysicsEngine(
  kind: PhysicsWorldKind,
  options: Pick<PhysicsBackendOptions, "havokWasmUrl"> = {},
): Promise<void> {
  if (kind === "3d") {
    const { HavokPhysicsBackend } = await import("./havok-backend");
    await HavokPhysicsBackend.preload(options.havokWasmUrl);
    return;
  }
  const { Rapier2DPhysicsBackend } = await import("./rapier-backend");
  await Rapier2DPhysicsBackend.preload();
}

/**
 * Loads Rapier 2D once and returns a synchronous factory of independent native
 * 2D worlds, for callers that create worlds after loading (one per Scene Layer).
 * Never falls back to software.
 */
export async function loadRapier2DBackendFactory(): Promise<(gravity: Vec3) => PhysicsBackend> {
  const { Rapier2DPhysicsBackend } = await import("./rapier-backend");
  const factory = await Rapier2DPhysicsBackend.createFactory();
  loadedBackendModules.rapier = true;
  return factory;
}

export function createSoftwarePhysicsBackend(
  kind: PhysicsWorldKind,
  gravity = { x: DEFAULT_GRAVITY[0], y: DEFAULT_GRAVITY[1], z: DEFAULT_GRAVITY[2] },
): PhysicsBackend {
  return new SoftwarePhysicsBackend(kind, gravity);
}
