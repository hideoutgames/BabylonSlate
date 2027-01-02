import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { TextureSampler } from "@haptic/assets";
import { FrameSet } from "@haptic/core";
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
 * tracked texture that samples nearest, by this switch or by its own Filter, reads its mip levels as well. Texels stay
 * hard, but a surface far away is drawn from a level whose texels are about a game pixel wide instead of from the full
 * image, one arbitrary texel a sample, which is the largest source of shimmer in a 3D picture. A texture blends the two
 * levels nearest to that size, so tiled ground fades from one to the next without a seam. One whose
 * alpha is cut against a cutoff (`retainCutoutTexture`: a Masked Material samples it, or a Sprite or another 2D surface
 * draws the same image as a cut-out) takes the nearest level alone, for everything that samples it: a mix of two levels'
 * alpha held against the cutoff thins a cut-out's shapes, which each level by itself keeps. The filter is the texture's own state, so anything else that draws it would see it: the picture's passes set it where
 * it is not set, and what must draw as without the mode puts the plain one back first (a Render Target Capture, a
 * Mirror, a Reflection Probe, another view of the Engine). A frame with none of those changes nothing; one with them
 * pays two parameters for each such texture, twice, and no upload. The picture's own shadow maps and water
 * reflections draw between its frames' passes and read the levels as it does. A texture loaded without mip
 * levels (a Texture Sample's Filter Nearest) is given them then and keeps them, a cut-out's so that its shapes keep
 * their share of the image, and an image's that a Material reads as Color as means of its light
 * (`pixel-art-texture-levels.ts`); a block-compressed texture takes the levels it was
 * imported with, and without any samples as before, as none can be generated for it. Sprites, tiles and 2D images are
 * not tracked and stay as they are.
 *
 * A nearest-sampled texture whose asset turns Mipmaps on loaded with levels and blends them at a distance; for a picture
 * it reads them as any other does.
 *
 * Smooth Filtering (`setTextureSamplers`, a Texture asset's own setting) wins over all of this: a Material samples such a
 * Texture blended, with mip levels, whatever its Texture Sample's Filter or the switch says, so it takes no Pixel Art
 * filter and no levels either. A Masked Material holds its blended alpha against the cutoff, as it does any smooth Texture's.
 *
 * Giving a texture its levels reads its texels back, so it is rationed: `LEVEL_TEXELS_A_FRAME` texels of textures a
 * frame. A game that turns the mode on in the middle of Play takes its levels over the next frames instead of in one
 * long one; a texture still waiting samples as it did, without levels.
 */
/** The texels of textures given mip levels in one frame. A texture is never split: the first of a frame is always given. */
export const LEVEL_TEXELS_A_FRAME = 1 << 19;

/**
 * How a picture's passes read a nearest-sampled texture's mip levels: `snap` takes the texel of the nearest level,
 * `blend` the texels of the two nearest levels, mixed by how near each is. Texels are hard within a level either way.
 */
export type PixelArtLevelFilter = "snap" | "blend";
const LEVEL_FILTERS: Readonly<Record<PixelArtLevelFilter, number>> = {
  snap: Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST,
  blend: Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR,
};
let measuredFilter: PixelArtLevelFilter | null = null;

/** Measurements only (`pixel-art-shimmer-proof.ts`): one level filter for every texture from each picture's next passes, or null for each texture's own again. */
export function setPixelArtLevelFilter(filter: PixelArtLevelFilter | null): void {
  measuredFilter = filter;
}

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
  /**
   * What the nearest-sampled textures with levels hold now (`setPixelArtTextureFilter`): the plain filter, or the
   * picture's, which is each texture's own (`texture`) unless a measurement gives every texture one.
   */
  holds: "plain" | "texture" | PixelArtLevelFilter;
  /** The textures whose alpha is cut against a cutoff, tracked or not, and by how many users (`retainCutoutTexture`). */
  readonly cutouts: Map<BaseTexture, number>;
  /**
   * The GPU textures of `cutouts`, brought up to date where one is asked for after `cutoutsMoved` said it may differ: a
   * filter switch, two a frame beside a capture, builds nothing.
   */
  readonly cutoutInternals: FrameSet<InternalTexture>;
  cutoutsMoved: boolean;
  /** Whether the filter switch under way changed a texture (`switchTexture`). */
  switched: boolean;
  /** The sampler settings of the Texture assets that have any (`setTextureSamplers`); empty in most projects. */
  samplers: ReadonlyMap<string, TextureSampler>;
  /** The sizes the Texture assets have in a game (`setTextureSizes`); empty where the Engine loads them as a game does. */
  sizes: ReadonlyMap<string, TexturePixelSize>;
  /** The asset each tracked texture draws. */
  readonly assets: WeakMap<Texture, string>;
  /** Each tracked, loaded texture and the sampling mode it loaded with. */
  readonly textures: Map<Texture, number>;
  /** The mode each tracked GPU texture loaded with: another sampling of its image, tracked later, finds it changed. */
  readonly loadedWith: WeakMap<InternalTexture, number>;
  /** The GPU textures some Material reads as Color: levels given to one average its light. */
  readonly colors: WeakSet<InternalTexture>;
  /** The GPU textures given mip levels here, and whether those average light; null once a lost context took them. */
  readonly given: WeakMap<InternalTexture, boolean | null>;
  /** Textures to give their levels again that a restored context has not loaded yet: an image is decoded anew. */
  readonly rebuilding: Set<Texture>;
  /** What to tell once a texture was given mip levels: its owner counts its bytes again. */
  readonly levelled: WeakMap<Texture, () => void>;
  readonly listeners: Set<(assets: boolean) => void>;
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
      enabled: false, pixelArt: new Set(), holds: "plain", cutouts: new Map(), cutoutInternals: new FrameSet(), cutoutsMoved: false, switched: false, samplers: new Map(), sizes: new Map(), assets: new WeakMap(),
      textures: new Map(), loadedWith: new WeakMap(), colors: new WeakSet(), given: new WeakMap(), rebuilding: new Set(), levelled: new WeakMap(), listeners: new Set(), rebindQueued: false, waiting: new Set(), watching: false, levelFrame: -1, levelTexels: 0, levelFrameMs: 0,
      stats: { textures: 0, texels: 0, ms: 0, longestFrameMs: 0, waiting: 0, filterSwitches: 0 },
    };
    // A restored context recreates each texture with the mode it was created with, and with the Engine's levels in place
    // of those given here.
    engine.onContextRestoredObservable.add(() => {
      created.cutoutsMoved = true;
      for (const texture of created.textures.keys()) {
        const internal = texture.getInternalTexture();
        if (internal && created.given.has(internal)) created.given.set(internal, null);
      }
      if (!created.enabled && !created.pixelArt.size) return;
      applyAll(engine, created);
      queueRebind(engine, created);
    });
    engines.set(engine, created);
    state = created;
  }
  return state;
}

/**
 * Whether some sampling of `internal` is cut against a cutoff. The filter belongs to the GPU texture, which the cache's
 * samplings of one image can share, so one marked sampling decides for all of them.
 */
function isCutout(state: EngineNearestTextures, internal: InternalTexture): boolean {
  if (state.cutoutsMoved) {
    state.cutoutsMoved = false;
    state.cutoutInternals.clear();
    for (const texture of state.cutouts.keys()) {
      const marked = texture.getInternalTexture();
      if (marked) state.cutoutInternals.add(marked);
    }
  }
  return state.cutoutInternals.has(internal);
}

/** Whether `mode` keeps a texture's texels hard up close: a Texture Sample's Nearest, without mip levels or with them. */
const keepsTexels = (mode: number) => mode === Constants.TEXTURE_NEAREST_SAMPLINGMODE || mode === Constants.TEXTURE_NEAREST_LINEAR_MIPLINEAR;

/** The filter a nearest-sampled texture with levels takes for what `state` holds; `plain` is the one it has without a picture. */
function levelFilter(state: EngineNearestTextures, internal: InternalTexture, plain: number): number {
  if (state.holds === "plain") return plain;
  return LEVEL_FILTERS[state.holds !== "texture" ? state.holds : isCutout(state, internal) ? "snap" : "blend"];
}

function applyAll(engine: AbstractEngine, state: EngineNearestTextures): void {
  for (const [texture, own] of state.textures) apply(engine, texture, own, state);
}

/** Whether Nearest Texture Filtering has `texture` sample nearest: not one its asset keeps smooth. */
function switchedNearest(state: EngineNearestTextures, texture: Texture): boolean {
  return state.enabled && !(state.samplers.size > 0 && state.samplers.get(state.assets.get(texture) ?? "")?.smoothFiltering);
}

/** Gives `texture` the sampling the Engine's switches ask for; whether that changed its filter. */
function apply(engine: AbstractEngine, texture: Texture, own: number, state: EngineNearestTextures): boolean {
  const internal = texture.getInternalTexture();
  if (!internal) return false;
  let mode = switchedNearest(state, texture) ? Constants.TEXTURE_NEAREST_SAMPLINGMODE : own;
  if (state.pixelArt.size && keepsTexels(mode)) {
    // Loaded without mip levels: given here, before the filter that reads them is set. Babylon's own sampling update
    // generates them only for the modes that blend two levels, and a filter that asks for levels a texture lacks
    // samples black.
    // An image given levels as data is given them again once something reads it as Color, for both.
    const color = state.colors.has(internal);
    const held = state.given.get(internal);
    if ((!internal.useMipMaps || held === null || (color && held === false)) && takesPixelArtMipLevels(engine, internal)
      && (held !== null || rebuilt(engine, texture, internal, state)) && rationed(engine, texture, state)) {
      const start = performance.now();
      const given = givePixelArtMipLevels(engine, internal, color);
      const spent = performance.now() - start;
      state.levelFrameMs += spent;
      state.stats.ms += spent;
      state.stats.longestFrameMs = Math.max(state.stats.longestFrameMs, state.levelFrameMs);
      if (given) {
        state.stats.textures += 1;
        state.stats.texels += internal.width * internal.height;
        internal.generateMipMaps = true;
        state.given.set(internal, color);
        state.levelled.get(texture)?.();
      }
    }
    if (internal.useMipMaps) mode = levelFilter(state, internal, mode);
  }
  if (texture.samplingMode === mode) return false;
  texture.updateSamplingMode(mode);
  return true;
}

/** Whether a restored context has loaded `texture` again; otherwise the frames look for it, without holding a still view. */
function rebuilt(engine: AbstractEngine, texture: Texture, internal: InternalTexture, state: EngineNearestTextures): boolean {
  if (internal.isReady) return true;
  state.rebuilding.add(texture);
  watchFrames(engine, state);
  return false;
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

/** Whether textures wait for their mip levels, which come a ration at each of the Engine's frames. */
export function nearestTexturesWaiting(engine: AbstractEngine): boolean {
  return (engines.get(engine)?.waiting.size ?? 0) > 0;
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
    for (const texture of state.rebuilding) {
      const internal = texture.getInternalTexture();
      if (internal && !internal.isReady) continue;
      state.rebuilding.delete(texture);
      if (internal) state.waiting.add(texture);
    }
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
  applyAll(engine, state);
  queueRebind(engine, state);
  for (const listener of [...state.listeners]) listener(false);
}

/**
 * The sampler settings of the project's Texture assets, which every Material on the Engine samples them with: Wrap,
 * Mipmaps, Smooth Filtering and Flip Green Channel. Live: the settings are part of a Material's texture identity (`textureSamplerIdentity`),
 * so one that sampled such a Texture otherwise is built again as its view asks for its Materials
 * (`observeNearestTextures`).
 */
export function setTextureSamplers(engine: AbstractEngine, samplers: ReadonlyMap<string, TextureSampler>): void {
  const known = engines.get(engine)?.samplers;
  if (known ? known.size === samplers.size && [...samplers].every(([guid, sampler]) => samplerKey(known.get(guid)) === samplerKey(sampler)) : !samplers.size) return;
  const state = stateFor(engine);
  state.samplers = new Map(samplers);
  applyAll(engine, state);
  queueRebind(engine, state);
  for (const listener of [...state.listeners]) listener(true);
}

const samplerKey = (sampler: TextureSampler | undefined) => sampler ? [sampler.wrapU, sampler.wrapV, sampler.mipmaps, sampler.smoothFiltering, sampler.flipGreenChannel].join() : "";

/** The Texture `guid`'s sampler settings on `engine`, or undefined when it has none (`setTextureSamplers`). */
export function textureSamplerOf(engine: AbstractEngine, guid: string): TextureSampler | undefined {
  return engines.get(engine)?.samplers.get(guid);
}

export interface TexturePixelSize { readonly width: number; readonly height: number }

/**
 * The size each Texture asset has in a game, for an Engine that can load smaller ones (the editor's), or an empty map:
 * Texture Size then gives a Material the game's (`gameTextureSize`). Every draw binds again after a change.
 */
export function setTextureSizes(engine: AbstractEngine, sizes: ReadonlyMap<string, TexturePixelSize>): void {
  const known = engines.get(engine)?.sizes;
  if ((known?.size ?? 0) === sizes.size && [...sizes].every(([guid, { width, height }]) => known!.get(guid)?.width === width && known!.get(guid)?.height === height)) return;
  const state = stateFor(engine);
  state.sizes = new Map(sizes);
  queueRebind(engine, state);
}

/** The size `texture` has in a game: its asset's where the Engine was given that, else its own. */
export function gameTextureSize(engine: AbstractEngine, texture: BaseTexture): TexturePixelSize {
  const state = engines.get(engine);
  const asset = state?.sizes.size ? state.assets.get(texture as Texture) : undefined;
  return (asset === undefined ? undefined : state!.sizes.get(asset)) ?? texture.getSize();
}

/** Whether a Material turns the green of `texture` round as it reads it (`TextureSampler.flipGreenChannel`). */
export function flipsGreenChannel(engine: AbstractEngine, texture: BaseTexture): boolean {
  const state = engines.get(engine);
  return !!state?.samplers.size && state.samplers.get(state.assets.get(texture as Texture) ?? "")?.flipGreenChannel === true;
}

/** What tells a Material built with the Texture `guid`'s sampler settings from one built with others; empty without any. */
export function textureSamplerIdentity(engine: AbstractEngine, guid: string): string {
  return samplerKey(textureSamplerOf(engine, guid));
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
  if (!state.pixelArt.size) state.holds = "plain";
  applyAll(engine, state);
  queueRebind(engine, state);
}

/**
 * Gives the nearest-sampled textures that have mip levels the picture's filter or the plain one, where they do not
 * hold it already: the picture's own passes ask for the first as they begin, and what must draw as without the mode for
 * the second before it draws. The picture's is a blend of the two nearest levels, or the nearest level alone for a
 * texture whose alpha is cut. Only the filter changes: no level is given here.
 */
export function setPixelArtTextureFilter(engine: AbstractEngine, picture: boolean): void {
  const state = engines.get(engine);
  const holds = picture ? measuredFilter ?? "texture" : "plain";
  if (!state || state.holds === holds) return;
  state.holds = holds;
  if (!state.pixelArt.size) return;
  state.switched = false;
  state.textures.forEach(switchTexture, state);
  if (state.switched) state.stats.filterSwitches += 1;
}

/** One texture of a filter switch, for `Map.forEach` with the state as `this`: neither a closure nor an entry is made. */
function switchTexture(this: EngineNearestTextures, own: number, texture: Texture): void {
  const plain = switchedNearest(this, texture) ? Constants.TEXTURE_NEAREST_SAMPLINGMODE : own;
  if (!keepsTexels(plain)) return;
  const internal = texture.getInternalTexture();
  if (!internal?.useMipMaps) return;
  const mode = levelFilter(this, internal, plain);
  if (texture.samplingMode === mode) return;
  texture.updateSamplingMode(mode);
  this.switched = true;
}

/**
 * Notes that one more user cuts `texture`'s alpha against a cutoff, loaded or not: a Masked Material, or a Sprite or
 * another 2D surface that discards. Returns the call that takes the note back. While any does, the picture reads the
 * nearest level alone of the image's GPU texture (see above). A GPU texture that gains its first such user or loses its
 * last while the picture's filter is held changes at once, whichever sampling of the image is tracked.
 */
export function retainCutoutTexture(engine: AbstractEngine, texture: BaseTexture): () => void {
  const state = stateFor(engine);
  const count = (by: number) => {
    const before = state.cutouts.get(texture) ?? 0, after = before + by;
    if (after > 0) state.cutouts.set(texture, after); else state.cutouts.delete(texture);
    if ((before > 0) === (after > 0)) return;
    state.cutoutsMoved = true;
    const internal = texture.getInternalTexture();
    if (!internal || state.holds !== "texture") return;
    let changed = false;
    for (const [tracked, own] of state.textures)
      if (tracked.getInternalTexture() === internal && apply(engine, tracked, own, state)) changed = true;
    if (!changed) return;
    state.stats.filterSwitches += 1;
    queueRebind(engine, state);
  };
  count(1);
  let retained = true;
  return () => {
    if (!retained) return;
    retained = false;
    count(-1);
  };
}

/** `lease` of a texture whose alpha its holder cuts against a cutoff: noted until it is released (`retainCutoutTexture`). */
export function cutoutLease<T extends { readonly resource: BaseTexture; release(): void }>(engine: AbstractEngine, lease: T): T {
  const forget = retainCutoutTexture(engine, lease.resource);
  return { ...lease, release: () => { forget(); lease.release(); } };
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

/**
 * Calls `listener` whenever the Engine's Nearest Texture Filtering switches, and with `assets` when the Textures'
 * sampler settings changed (`setTextureSamplers`), after which a view asks for its Materials again; returns its removal.
 */
export function observeNearestTextures(engine: AbstractEngine, listener: (assets: boolean) => void): () => void {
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
  if (state) state.cutoutsMoved = true;
  const own = state?.textures.get(texture);
  if (state && own !== undefined) apply(engine, texture, own, state);
}

/**
 * Puts a texture a Material samples under the Engine's Nearest Texture Filtering, once it has loaded (the upload
 * sets the mode it was created with). Idempotent: the cache hands one texture to many leases. `levelled` is told once
 * the texture was given mip levels it loaded without (`setPixelArtTextures`), for its owner to count them. `asset`: the
 * Texture asset it draws, for Smooth Filtering and Texture Size. `color`: whether this Material reads it as Color.
 */
export function trackMaterialTexture(
  engine: AbstractEngine, texture: Texture, ready: Promise<void> | undefined, levelled?: () => void, asset?: string, color = false,
): void {
  const state = stateFor(engine);
  if (state.textures.has(texture) && !color) return;
  if (asset !== undefined) state.assets.set(texture, asset);
  const track = () => {
    const internal = texture.getInternalTexture();
    if (!internal) return;
    const known = state.textures.get(texture);
    if (known !== undefined && (!color || state.colors.has(internal))) return;
    if (color) state.colors.add(internal);
    if (known !== undefined) {
      if (state.pixelArt.size && apply(engine, texture, known, state)) queueRebind(engine, state);
      return;
    }
    const own = state.loadedWith.get(internal) ?? texture.samplingMode;
    state.loadedWith.set(internal, own);
    state.textures.set(texture, own);
    state.cutoutsMoved = true;
    if (levelled) state.levelled.set(texture, levelled);
    texture.onDisposeObservable.addOnce(() => { state.textures.delete(texture); state.rebuilding.delete(texture); });
    if (!state.enabled && !state.pixelArt.size) return;
    apply(engine, texture, own, state);
    queueRebind(engine, state);
  };
  if (ready && !state.textures.has(texture)) void ready.then(track, () => {});
  else track();
}
