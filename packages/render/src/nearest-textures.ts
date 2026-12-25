import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { givePixelArtMipLevels } from "./pixel-art-texture-levels";

/**
 * Nearest Texture Filtering (`nearestTextureFiltering` of the project's 2D settings): every texture a Material samples
 * draws nearest on every view of the Engine, so a pixel-art project's 3D surfaces keep their texels sharp. Sprites,
 * tiles and 2D images sample nearest already; render targets, environments, text atlases and engine data keep their
 * own filtering, as they never come through `trackMaterialTexture`.
 *
 * The switch is live and reversible: a loaded texture changes its sampler in place and returns to the mode it loaded
 * with. Every draw rebinds once after a change, as a frozen Material may skip binding a run of draws. A texture that
 * loads while the switch is on samples nearest from its first draw.
 *
 * Pixel Art (`setPixelArtTextures`): while a view of the Engine draws its world as Pixel Art, every tracked texture that
 * samples nearest, by this switch or by its own Filter, takes its nearest mip level as well. Texels stay hard, but a
 * surface far away is drawn from a level whose texels are about a game pixel wide instead of from the full image, one
 * arbitrary texel a sample, which is the largest source of shimmer in a 3D picture. A texture loaded without mip
 * levels (a Texture Sample's Filter Nearest) is given them then and keeps them, a cut-out's so that its shapes keep
 * their share of the image (`pixel-art-texture-levels.ts`); a block-compressed texture takes the levels it was
 * imported with, and without any samples as before, as none can be generated for it. Sprites, tiles and 2D images are
 * not tracked and stay as they are.
 */
interface EngineNearestTextures {
  enabled: boolean;
  /** The views that draw their world as Pixel Art (`setPixelArtTextures`). */
  readonly pixelArt: Set<object>;
  /** Each tracked, loaded texture and the sampling mode it loaded with. */
  readonly textures: Map<Texture, number>;
  readonly listeners: Set<() => void>;
  rebindQueued: boolean;
}

const engines = new WeakMap<AbstractEngine, EngineNearestTextures>();

function stateFor(engine: AbstractEngine): EngineNearestTextures {
  let state = engines.get(engine);
  if (!state) {
    const created: EngineNearestTextures = { enabled: false, pixelArt: new Set(), textures: new Map(), listeners: new Set(), rebindQueued: false };
    // A restored context recreates each texture with the mode it was created with.
    engine.onContextRestoredObservable.add(() => {
      if (!created.enabled && !created.pixelArt.size) return;
      for (const [texture, own] of created.textures) apply(engine, texture, own, created);
      queueRebind(engine, created);
    });
    engines.set(engine, created);
    state = created;
  }
  return state;
}

function apply(engine: AbstractEngine, texture: Texture, own: number, state: EngineNearestTextures): void {
  const internal = texture.getInternalTexture();
  if (!internal) return;
  let mode = state.enabled ? Constants.TEXTURE_NEAREST_SAMPLINGMODE : own;
  if (state.pixelArt.size && mode === Constants.TEXTURE_NEAREST_SAMPLINGMODE) {
    // Loaded without mip levels: given here, before the filter that reads them is set. Babylon's own sampling update
    // generates them only for the modes that blend two levels, and a filter that asks for levels a texture lacks
    // samples black.
    if (!internal.useMipMaps && givePixelArtMipLevels(engine, internal)) internal.generateMipMaps = true;
    if (internal.useMipMaps) mode = Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST;
  }
  if (texture.samplingMode !== mode) texture.updateSamplingMode(mode);
}

/** Rebinds every draw of every Scene on the Engine once, at the next frame. */
function queueRebind(engine: AbstractEngine, state: EngineNearestTextures): void {
  if (state.rebindQueued) return;
  state.rebindQueued = true;
  engine.onBeginFrameObservable.addOnce(() => {
    state.rebindQueued = false;
    for (const scene of engine.scenes) {
      scene.resetCachedMaterial();
      for (const mesh of scene.meshes) {
        for (const subMesh of mesh.subMeshes ?? []) {
          for (const wrapper of subMesh._drawWrappers) if (wrapper) wrapper._forceRebindOnNextCall = true;
        }
      }
    }
  });
}

/** Switches Nearest Texture Filtering for every view of the Engine; the Engine's views redraw. */
export function setNearestTextures(engine: AbstractEngine, enabled: boolean): void {
  const state = stateFor(engine);
  if (state.enabled === enabled) return;
  state.enabled = enabled;
  for (const [texture, own] of state.textures) apply(engine, texture, own, state);
  queueRebind(engine, state);
  for (const listener of [...state.listeners]) listener();
}

/**
 * Whether `view` draws its world as Pixel Art, which nearest-sampled Material textures on its Engine then take mip
 * levels for (see above). Live and reversible, like the switch; the Engine's views redraw at a change.
 */
export function setPixelArtTextures(engine: AbstractEngine, view: object, drawn: boolean): void {
  const state = drawn ? stateFor(engine) : engines.get(engine);
  if (!state || state.pixelArt.has(view) === drawn) return;
  const before = state.pixelArt.size > 0;
  if (drawn) state.pixelArt.add(view); else state.pixelArt.delete(view);
  if (before === state.pixelArt.size > 0) return;
  for (const [texture, own] of state.textures) apply(engine, texture, own, state);
  queueRebind(engine, state);
}

/** Whether the Engine's Materials sample nearest. */
export function nearestTexturesEnabled(engine: AbstractEngine): boolean {
  return engines.get(engine)?.enabled === true;
}

/** Calls `listener` whenever the Engine's Nearest Texture Filtering switches; returns its removal. */
export function observeNearestTextures(engine: AbstractEngine, listener: () => void): () => void {
  const state = stateFor(engine);
  state.listeners.add(listener);
  return () => { state.listeners.delete(listener); };
}

/**
 * A tracked texture whose GPU texture was recreated (a resized canvas comes back with the mode it was created with)
 * samples by the switch again.
 */
export function resampleMaterialTexture(engine: AbstractEngine, texture: Texture): void {
  const state = engines.get(engine);
  const own = state?.textures.get(texture);
  if (state && own !== undefined) apply(engine, texture, own, state);
}

/**
 * Puts a texture a Material samples under the Engine's Nearest Texture Filtering, once it has loaded (the upload
 * sets the mode it was created with). Idempotent: the cache hands one texture to many leases.
 */
export function trackMaterialTexture(engine: AbstractEngine, texture: Texture, ready: Promise<void> | undefined): void {
  const state = stateFor(engine);
  if (state.textures.has(texture)) return;
  const track = () => {
    if (state.textures.has(texture) || !texture.getInternalTexture()) return;
    state.textures.set(texture, texture.samplingMode);
    texture.onDisposeObservable.addOnce(() => state.textures.delete(texture));
    if (!state.enabled && !state.pixelArt.size) return;
    apply(engine, texture, texture.samplingMode, state);
    queueRebind(engine, state);
  };
  if (ready) void ready.then(track, () => {});
  else track();
}
