import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import "@babylonjs/core/Engines/Extensions/engine.rawTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { sharedTextureView } from "./resource-cache";
import type { Scene } from "@babylonjs/core/scene";

/**
 * Textures an Engine keeps for every Scene on it, for as long as it lives: one copy instead of one per Scene (the
 * environment BRDF table, glyph pages, GPU particle random data, water's pattern and wave transform tables, one-texel placeholders). A Play session that created
 * one first leaves it to the Engine, so Play's leak report does not count them (`engineSharedInternalTextures`).
 */
const sources = new WeakMap<AbstractEngine, Set<() => Iterable<SharedTexture | null | undefined>>>();

type SharedTexture = Pick<BaseTexture, "getInternalTexture">;

/** Name the textures `list` returns as the Engine's own. */
export function registerEngineSharedTextures(engine: AbstractEngine, list: () => Iterable<SharedTexture | null | undefined>): void {
  let set = sources.get(engine);
  if (!set) sources.set(engine, set = new Set());
  set.add(list);
}

/** The native textures the Engine keeps for all its Scenes. */
export function engineSharedInternalTextures(engine: AbstractEngine): Set<InternalTexture> {
  const held = new Set<InternalTexture>();
  for (const list of sources.get(engine) ?? []) {
    for (const texture of list()) {
      const internal = texture?.getInternalTexture();
      if (internal) held.add(internal);
    }
  }
  return held;
}

/** One texel of `rgba` per Engine, sampling mode and shape, kept for the Engine's life (`sharedTextureView` hands it out). */
const solids = new WeakMap<AbstractEngine, Map<string, BaseTexture>>();

export function engineSolidTexture(
  engine: AbstractEngine,
  rgba: readonly [number, number, number, number],
  samplingMode: number,
  create: (engine: AbstractEngine) => BaseTexture,
  shape: "picture" | "cube" = "picture",
): BaseTexture {
  let byKey = solids.get(engine);
  if (!byKey) {
    const created = byKey = new Map();
    solids.set(engine, created);
    registerEngineSharedTextures(engine, () => created.values());
    engine.onDisposeObservable.addOnce(() => {
      for (const texture of created.values()) texture.dispose();
      created.clear();
    });
  }
  const key = `${rgba.join(",")}|${samplingMode}|${shape}`;
  let texture = byKey.get(key);
  if (!texture) {
    texture = create(engine);
    byKey.set(key, texture);
  }
  return texture;
}

/**
 * A view of the Engine's one opaque white texel (nearest sampling), for a fallback a block or Material binds when it
 * has nothing to sample: disposing the view gives back its reference, never the texel.
 */
export function whiteTexelView(owner: Scene, name: string): BaseTexture {
  const white = engineSolidTexture(owner.getEngine(), [255, 255, 255, 255], Texture.NEAREST_SAMPLINGMODE, (engine) =>
    RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, engine, false, false, Texture.NEAREST_SAMPLINGMODE));
  return sharedTextureView(white, owner, name);
}

/** The Engine's one white cube, for a Material that samples a cube and has none. It is never disposed while the Engine lives. */
export function whiteCube(engine: AbstractEngine): BaseTexture {
  return engineSolidTexture(engine, [255, 255, 255, 255], Texture.NEAREST_SAMPLINGMODE, () => {
    const cube = new BaseTexture(engine), side = new Uint8Array([255, 255, 255, 255]);
    cube.name = "haptic:whiteCube";
    cube._texture = engine.createRawCubeTexture([side, side, side, side, side, side], 1, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE, false, false, Texture.NEAREST_SAMPLINGMODE, null);
    return cube;
  }, "cube");
}
