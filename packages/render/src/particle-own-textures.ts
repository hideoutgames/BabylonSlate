import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";

/**
 * Textures only a particle system reads: the 1x1 one that satisfies Babylon's own readiness
 * (`createParticleReadinessTexture`), which no shader samples, and a GPU system's random and gradient tables, which its
 * own programs read. No Material refers to one, so one joining or leaving its Scene's textures changes nothing a mesh
 * draws with. The Scene renderer leaves them out of what stales its cached readiness.
 */
const own = new WeakSet<BaseTexture>();
const live = new WeakMap<Scene, number>();
const followed = new WeakSet<Scene>();
/** Above zero while a particle system makes its textures: Babylon announces one from inside its constructor. */
let creating = 0;

/** Runs `create`: every texture that joins `scene` meanwhile is a particle system's own until it is disposed. */
export function creatingParticleTextures<T>(scene: Scene, create: () => T): T {
  if (!followed.has(scene)) {
    followed.add(scene);
    // First among the observers, so each of the others can already tell such a texture.
    scene.onNewTextureAddedObservable.add((texture) => { if (creating > 0) follow(scene, texture); }, -1, true);
  }
  creating += 1;
  try {
    return create();
  } finally {
    creating -= 1;
  }
}

function follow(scene: Scene, texture: BaseTexture): void {
  own.add(texture);
  live.set(scene, (live.get(scene) ?? 0) + 1);
  texture.onDisposeObservable.addOnce(() => {
    const count = (live.get(scene) ?? 0) - 1;
    if (count > 0) live.set(scene, count);
    else live.delete(scene);
  });
}

export function isParticleOwnTexture(texture: BaseTexture): boolean {
  return own.has(texture);
}

/** How many of `scene`'s textures are particle systems' own. */
export function particleOwnTextureCount(scene: Scene): number {
  return live.get(scene) ?? 0;
}
