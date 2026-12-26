import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { givePixelArtMipLevels, takesPixelArtMipLevels } from "./pixel-art-texture-levels";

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
 * Pixel Art (`setPixelArtTextures`, `setPixelArtTextureFilter`): for a view that draws its world as Pixel Art, every
 * tracked texture that samples nearest, by this switch or by its own Filter, takes its nearest mip level as well.
 * Texels stay hard, but a surface far away is drawn from a level whose texels are about a game pixel wide instead of
 * from the full image, one arbitrary texel a sample, which is the largest source of shimmer in a 3D picture. That
 * filter is the texture's own state, so anything else that draws it would see it: the picture's passes set it where
 * it is not set, and what must draw as without the mode puts the plain one back first (a Render Target Capture, a
 * Mirror, a Reflection Probe, another view of the Engine). A frame with none of those changes nothing; one with them
 * pays two parameters for each such texture, twice, and no upload. The picture's own shadow maps and water
 * reflections draw between its frames' passes and read the levels as it does. A texture loaded without mip
 * levels (a Texture Sample's Filter Nearest) is given them then and keeps them, a cut-out's so that its shapes keep
 * their share of the image (`pixel-art-texture-levels.ts`); a block-compressed texture takes the levels it was
 * imported with, and without any samples as before, as none can be generated for it. Sprites, tiles and 2D images are
 * not tracked and stay as they are.
 *
 * Giving a texture its levels reads its texels back, so it is rationed: `LEVEL_TEXELS_A_FRAME` texels of textures a
 * frame. A game that turns the mode on in the middle of Play takes its levels over the next frames instead of in one
 * long one; a texture still waiting samples as it did, without levels.
 */
/** The texels of textures given mip levels in one frame. A texture is never split: the first of a frame is always given. */
export const LEVEL_TEXELS_A_FRAME = 1 << 19;

/** What giving mip levels has cost an Engine, for measurements: textures, their texels, and the milliseconds of all and of the longest frame. */
export interface PixelArtTextureLevelStats {
  textures: number; texels: number; ms: number; longestFrameMs: number; waiting: number;
  /** How often the textures' filter was changed between the picture's and the plain one (`setPixelArtTextureFilter`). */
  filterSwitches: number;
}

interface EngineNearestTextures {
  enabled: boolean;
  /** The views that draw their world as Pixel Art (`setPixelArtTextures`). */
  readonly pixelArt: Set<object>;
  /** Whether the nearest-sampled textures with levels hold the picture's filter now (`setPixelArtTextureFilter`). */
  picture: boolean;
  /** Each tracked, loaded texture and the sampling mode it loaded with. */
  readonly textures: Map<Texture, number>;
  /** What to tell once a texture was given mip levels: its owner counts its bytes again. */
  readonly levelled: WeakMap<Texture, () => void>;
  readonly listeners: Set<() => void>;
  rebindQueued: boolean;
  /** Textures whose levels wait for a later frame's ration, and whether the Engine's frames are followed to give them. */
  readonly waiting: Set<Texture>;
  watching: boolean;
  /** The Engine frame the ration counts for, and what is left of it. */
  levelFrame: number;
  levelTexels: number;
  levelFrameMs: number;
  readonly stats: PixelArtTextureLevelStats;
}

const engines = new WeakMap<AbstractEngine, EngineNearestTextures>();

function stateFor(engine: AbstractEngine): EngineNearestTextures {
  let state = engines.get(engine);
  if (!state) {
    const created: EngineNearestTextures = {
      enabled: false, pixelArt: new Set(), picture: false, textures: new Map(), levelled: new WeakMap(), listeners: new Set(), rebindQueued: false,
      waiting: new Set(), watching: false, levelFrame: -1, levelTexels: 0, levelFrameMs: 0,
      stats: { textures: 0, texels: 0, ms: 0, longestFrameMs: 0, waiting: 0, filterSwitches: 0 },
    };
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
    if (!internal.useMipMaps && takesPixelArtMipLevels(engine, internal) && rationed(engine, texture, state)) {
      const start = performance.now();
      const given = givePixelArtMipLevels(engine, internal);
      const spent = performance.now() - start;
      state.levelFrameMs += spent;
      state.stats.ms += spent;
      state.stats.longestFrameMs = Math.max(state.stats.longestFrameMs, state.levelFrameMs);
      if (given) {
        state.stats.textures += 1;
        state.stats.texels += internal.width * internal.height;
        internal.generateMipMaps = true;
        state.levelled.get(texture)?.();
      }
    }
    if (state.picture && internal.useMipMaps) mode = Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST;
  }
  if (texture.samplingMode !== mode) texture.updateSamplingMode(mode);
}

/** Whether `texture` may be given its levels in this frame's ration; otherwise it waits for a later frame's. */
function rationed(engine: AbstractEngine, texture: Texture, state: EngineNearestTextures): boolean {
  if (state.levelFrame !== engine.frameId) newRation(engine, state);
  const given = state.levelTexels > 0;
  if (given) {
    const size = texture.getSize();
    state.levelTexels -= Math.max(1, size.width * size.height);
    state.waiting.delete(texture);
  } else {
    state.waiting.add(texture);
    watchFrames(engine, state);
  }
  state.stats.waiting = state.waiting.size;
  return given;
}

function newRation(engine: AbstractEngine, state: EngineNearestTextures): void {
  state.levelFrame = engine.frameId;
  state.levelTexels = LEVEL_TEXELS_A_FRAME;
  state.levelFrameMs = 0;
}

/**
 * From the first texture that has to wait, each frame of the Engine begins with a ration for those that wait. One
 * observer for the rest of the Engine's life: one added for each frame, while frames begin, would run within the frame
 * that asked for it and give every texture its levels in one.
 */
function watchFrames(engine: AbstractEngine, state: EngineNearestTextures): void {
  if (state.watching) return;
  state.watching = true;
  engine.onBeginFrameObservable.add(() => {
    if (!state.waiting.size) return;
    newRation(engine, state);
    const waiting = [...state.waiting];
    state.waiting.clear();
    for (const texture of waiting) {
      const own = state.textures.get(texture);
      if (own !== undefined) apply(engine, texture, own, state);
    }
    state.stats.waiting = state.waiting.size;
    rebind(engine);
  });
}

/** Rebinds every draw of every Scene on the Engine once. */
function rebind(engine: AbstractEngine): void {
  for (const scene of engine.scenes) {
    scene.resetCachedMaterial();
    for (const mesh of scene.meshes) {
      for (const subMesh of mesh.subMeshes ?? []) {
        for (const wrapper of subMesh._drawWrappers) if (wrapper) wrapper._forceRebindOnNextCall = true;
      }
    }
  }
}

/** Rebinds every draw of every Scene on the Engine once, at the next frame. */
function queueRebind(engine: AbstractEngine, state: EngineNearestTextures): void {
  if (state.rebindQueued) return;
  state.rebindQueued = true;
  engine.onBeginFrameObservable.addOnce(() => {
    state.rebindQueued = false;
    rebind(engine);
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
  // No view draws Pixel Art any more: every texture is plain again, and none holds the picture's filter.
  if (!state.pixelArt.size) state.picture = false;
  for (const [texture, own] of state.textures) apply(engine, texture, own, state);
  queueRebind(engine, state);
}

/**
 * Gives the nearest-sampled textures that have mip levels the picture's filter (their nearest level) or the plain one,
 * where they do not hold it already: the picture's own passes ask for the first as they begin, and what must draw as
 * without the mode for the second before it draws. Only the filter changes: no level is given here.
 */
export function setPixelArtTextureFilter(engine: AbstractEngine, picture: boolean): void {
  const state = engines.get(engine);
  if (!state || state.picture === picture) return;
  state.picture = picture;
  if (!state.pixelArt.size) return;
  const mode = picture ? Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST : Constants.TEXTURE_NEAREST_SAMPLINGMODE;
  let changed = false;
  for (const [texture, own] of state.textures) {
    if ((state.enabled ? Constants.TEXTURE_NEAREST_SAMPLINGMODE : own) !== Constants.TEXTURE_NEAREST_SAMPLINGMODE) continue;
    if (texture.samplingMode === mode || !texture.getInternalTexture()?.useMipMaps) continue;
    texture.updateSamplingMode(mode);
    changed = true;
  }
  if (changed) state.stats.filterSwitches += 1;
}

/** The Scenes a Material texture was acquired for: only those can show one (`sceneSamplesMaterialTextures`). */
const materialTextureScenes = new WeakSet<object>();

/** Notes that `scene` compiled a Material that samples a tracked texture. */
export function noteSceneMaterialTextures(scene: object): void {
  materialTextureScenes.add(scene);
}

/** Whether `scene` ever compiled a Material that samples a tracked texture: a Scene Layer of 2D content never did. */
export function sceneSamplesMaterialTextures(scene: object): boolean {
  return materialTextureScenes.has(scene);
}

/** What giving textures their mip levels has cost `engine` so far (measurements only). */
export function pixelArtTextureLevelStats(engine: AbstractEngine): PixelArtTextureLevelStats {
  return { ...stateFor(engine).stats };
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
 * sets the mode it was created with). Idempotent: the cache hands one texture to many leases. `levelled` is told once
 * the texture was given mip levels it loaded without (`setPixelArtTextures`), for its owner to count them.
 */
export function trackMaterialTexture(engine: AbstractEngine, texture: Texture, ready: Promise<void> | undefined, levelled?: () => void): void {
  const state = stateFor(engine);
  if (state.textures.has(texture)) return;
  const track = () => {
    if (state.textures.has(texture) || !texture.getInternalTexture()) return;
    state.textures.set(texture, texture.samplingMode);
    if (levelled) state.levelled.set(texture, levelled);
    texture.onDisposeObservable.addOnce(() => state.textures.delete(texture));
    if (!state.enabled && !state.pixelArt.size) return;
    apply(engine, texture, texture.samplingMode, state);
    queueRebind(engine, state);
  };
  if (ready) void ready.then(track, () => {});
  else track();
}
