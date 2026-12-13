import type { ResourceLease } from "./resource-cache";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { UNITS_PER_METRE } from "@haptic/core";
import type { Scene } from "@babylonjs/core/scene";
import type {
  MaterialDocument,
  MaterialFunctionDocument,
  MaterialTextureFilter,
} from "@haptic/shader-graph";
import {
  createMaterialPreviewScene,
  type MaterialPreviewScene,
} from "./material-preview";
import { MaterialLibrary } from "./material-library";
import { acquireParticleMaterial } from "./particle-material";
import type { ParticleMaterialOwner } from "./particle-service";
import { installPreviewEnvironment } from "./preview-environment";

/** Longest simulated step per preview render, so a resumed tab does not jump ahead. */
export const PARTICLE_PREVIEW_MAX_STEP_MS = 100;

/**
 * Disposable particle Preview Scene on the app-lifetime Engine.
 *
 * Reuses the Material preview host (RTT + 2D blit, never a second Engine).
 * The preview primitive is hidden so only billboard quads are visible.
 */
export function createParticlePreviewScene(
  engine: AbstractEngine,
  options?: { skybox?: boolean; now?: () => number },
): MaterialPreviewScene {
  const host = createMaterialPreviewScene(engine);
  host.mesh.isVisible = false;
  host.mesh.isPickable = false;
  // Effects rise and spread from the emitter, unlike a material swatch: frame
  // above the origin and allow pulling back far enough for large effects.
  host.camera.setTarget(new Vector3(0, UNITS_PER_METRE, 0));
  host.camera.radius = 7 * UNITS_PER_METRE;
  host.camera.upperRadiusLimit = 40 * UNITS_PER_METRE;
  if (options?.skybox) {
    installPreviewEnvironment(host.scene);
  }
  installPreviewWallClock(host.scene, options?.now ?? (() => performance.now()));
  return host;
}

/**
 * Preview Scenes render from their presenter, outside the shared Engine's frame
 * loop, so `engine.getDeltaTime()` is stale and Babylon clamps it to
 * `Scene.MinDeltaTime`: particles would simulate about a millisecond per render.
 * Particle systems and the emission driver read `getAnimationRatio()`, so the
 * preview times each render by the wall clock since the previous one instead.
 */
function installPreviewWallClock(scene: Scene, now: () => number): void {
  let last: number | null = null;
  let ratio = 1;
  scene.onBeforeAnimationsObservable.add(() => {
    const at = now();
    const elapsed = last === null ? 1000 / 60 : Math.min(PARTICLE_PREVIEW_MAX_STEP_MS, Math.max(0, at - last));
    last = at;
    ratio = (elapsed * 60) / 1000;
  });
  scene.getAnimationRatio = () => ratio;
}

/** Compile particle-domain NodeMaterials for Preview `createEffectForParticles`. */
export function createParticleMaterialResolver(options: {
  scene: Scene;
  documents: ReadonlyMap<string, MaterialDocument>;
  functions?: ReadonlyMap<string, MaterialFunctionDocument>;
  resolveTexture?: (guid: string) => Texture | null;
  acquireTexture?: (guid: string, scene: Scene, filter?: MaterialTextureFilter) => ResourceLease<Texture> | null;
}): {
  acquire: (guid: string, owner: ParticleMaterialOwner) => ResourceLease<NodeMaterial> | null;
  dispose: () => void;
} {
  const library = new MaterialLibrary({
    resolveTexture: options.resolveTexture,
    acquireTexture: options.acquireTexture,
    functions: () =>
      Object.fromEntries(options.functions ?? new Map()),
  });
  return {
    acquire: (guid, owner) => {
      if (owner.scene !== options.scene) throw new Error("Particle preview material requested from another scene.");
      const document = options.documents.get(guid);
      if (!document) return null;
      return acquireParticleMaterial(library, guid, document, owner);
    },
    dispose: () => library.dispose(),
  };
}
