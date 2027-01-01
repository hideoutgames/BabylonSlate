import { afterEach, describe, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  LEVEL_TEXELS_A_FRAME, nearestTexturesEnabled, nearestTexturesWaiting, observeNearestTextures, pixelArtTextureLevelStats, resampleMaterialTexture,
  retainCutoutTexture, setNearestTextures, setPixelArtLevelFilter, setPixelArtTextures, setPixelArtTextureFilter, setTextureSamplers, trackMaterialTexture,
  flipsGreenChannel,
} from "./nearest-textures";

const NEAREST = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
const TRILINEAR = Constants.TEXTURE_TRILINEAR_SAMPLINGMODE;
const handles: Array<{ dispose: () => void }> = [];
afterEach(() => { while (handles.length) handles.pop()!.dispose(); });

function engine(): NullEngine {
  const value = new NullEngine();
  handles.push(value);
  return value;
}

function texture(target: Scene, mode = TRILINEAR): Texture {
  return RawTexture.CreateRGBATexture(new Uint8Array(16), 2, 2, target, false, false, mode);
}

describe("Nearest Texture Filtering", () => {
  it("samples tracked textures nearest while on and returns each to the mode it loaded with", () => {
    const value = engine();
    const scene = new Scene(value);
    const linear = texture(scene), nearest = texture(scene, NEAREST);
    trackMaterialTexture(value, linear, undefined);
    trackMaterialTexture(value, nearest, undefined);
    // A cached texture comes with every lease of it: tracking again changes nothing.
    trackMaterialTexture(value, linear, undefined);
    expect(nearestTexturesEnabled(value)).toBe(false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    setNearestTextures(value, true);
    expect(nearestTexturesEnabled(value)).toBe(true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    setNearestTextures(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
  });

  it("samples a texture that loads while on nearest, leaves untracked textures alone and forgets disposed ones", async () => {
    const value = engine();
    const scene = new Scene(value);
    setNearestTextures(value, true);
    const untracked = texture(scene);
    const loading = texture(scene);
    let loaded!: () => void;
    trackMaterialTexture(value, loading, new Promise<void>((resolve) => { loaded = resolve; }));
    loaded();
    await Promise.resolve();
    expect([loading.samplingMode, untracked.samplingMode]).toEqual([NEAREST, TRILINEAR]);
    loading.dispose();
    expect(() => setNearestTextures(value, false)).not.toThrow();
  });

  it("keeps each Engine's switch apart and tells its listeners when it changes", () => {
    const first = engine(), second = engine();
    const heard: string[] = [];
    const stop = observeNearestTextures(first, () => heard.push("first"));
    observeNearestTextures(second, () => heard.push("second"));
    setNearestTextures(first, true);
    setNearestTextures(first, true);
    expect(nearestTexturesEnabled(second)).toBe(false);
    stop();
    setNearestTextures(first, false);
    expect(heard).toEqual(["first"]);
  });

  it("leaves the Textures with Smooth Filtering on at their own sampling, and follows the setting as it changes", () => {
    const value = engine();
    const scene = new Scene(value);
    const bark = texture(scene), leaves = texture(scene);
    trackMaterialTexture(value, bark, undefined, undefined, "bark");
    trackMaterialTexture(value, leaves, undefined, undefined, "leaves");
    const heard: boolean[] = [];
    observeNearestTextures(value, (assets) => heard.push(assets));
    setTextureSamplers(value, new Map([["bark", { smoothFiltering: true }]]));
    setNearestTextures(value, true);
    expect([bark.samplingMode, leaves.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    setTextureSamplers(value, new Map([["leaves", { smoothFiltering: true }]]));
    expect([bark.samplingMode, leaves.samplingMode]).toEqual([NEAREST, TRILINEAR]);
    // The same Textures again change nothing.
    setTextureSamplers(value, new Map([["leaves", { smoothFiltering: true }]]));
    expect(heard).toEqual([true, false, true]);
    // Any of their settings is a change.
    setTextureSamplers(value, new Map([["leaves", { smoothFiltering: true, wrapU: "clamp" }]]));
    setTextureSamplers(value, new Map());
    setTextureSamplers(value, new Map([["leaves", { flipGreenChannel: true }]]));
    expect(heard).toEqual([true, false, true, true, true, true]);
    expect([flipsGreenChannel(value, leaves), flipsGreenChannel(value, bark)]).toEqual([true, false]);
  });

  it("gives a Nearest texture that loaded with mip levels the picture's filter, and its own one back", () => {
    const value = engine();
    const bark = texture(new Scene(value));
    const internal = bark.getInternalTexture()!;
    internal.useMipMaps = internal.generateMipMaps = true;
    bark.updateSamplingMode(Constants.TEXTURE_NEAREST_LINEAR_MIPLINEAR);
    trackMaterialTexture(value, bark, undefined, undefined, "bark");
    const view = {};
    setPixelArtTextures(value, view, true);
    expect(bark.samplingMode).toBe(Constants.TEXTURE_NEAREST_LINEAR_MIPLINEAR);
    setPixelArtTextureFilter(value, true);
    expect(bark.samplingMode).toBe(Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR);
    setPixelArtTextureFilter(value, false);
    expect(bark.samplingMode).toBe(Constants.TEXTURE_NEAREST_LINEAR_MIPLINEAR);
  });

  it("rebinds every draw of the Engine's Scenes once at the next frame", () => {
    const value = engine();
    const scene = new Scene(value);
    const mesh = MeshBuilder.CreatePlane("plane", {}, scene);
    const wrapper = mesh.subMeshes[0]!._getDrawWrapper(undefined, true)!;
    wrapper._forceRebindOnNextCall = false;
    setNearestTextures(value, true);
    expect(wrapper._forceRebindOnNextCall).toBe(false);
    value.onBeginFrameObservable.notifyObservers(value);
    expect(wrapper._forceRebindOnNextCall).toBe(true);
  });
});

describe("Pixel Art's nearest-sampled textures", () => {
  /** What the picture reads: a mix of the two nearest levels, or for a cut-out's texture the nearest alone. */
  const BLEND = Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR, SNAP = Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST;

  /**
   * The test Engine has no context to generate mip levels in: it is given one that reads no texels back, so every
   * texture takes the Engine's own levels. Returns what was asked for, and the filter each texture had then.
   */
  function mipLevels(value: NullEngine) {
    const generated: Array<{ texture: unknown; filter: number }> = [];
    (value as unknown as { _gl: object })._gl = {};
    vi.spyOn(value, "generateMipmaps").mockImplementation((internal) => { generated.push({ texture: internal, filter: internal.samplingMode }); });
    return generated;
  }

  it("read their mip levels in the own passes of a view that draws Pixel Art, and return to their own sampling after the last one", () => {
    const value = engine();
    const generated = mipLevels(value);
    const scene = new Scene(value);
    const linear = texture(scene), nearest = texture(scene, NEAREST);
    // Each texture's owner counts the levels it was given: once, when they are.
    const counted: string[] = [];
    trackMaterialTexture(value, linear, undefined, () => counted.push("linear"));
    trackMaterialTexture(value, nearest, undefined, () => counted.push("nearest"));
    const view = {}, other = {};
    setPixelArtTextures(value, view, true);
    // The view draws nothing yet: the nearest texture has its levels, and samples as it did.
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    setPixelArtTextureFilter(value, true);
    // A filtered texture is steady as it is; a nearest one is what shimmers without mip levels.
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, BLEND]);
    expect(counted).toEqual(["nearest"]);
    // It loaded without mip levels: they exist before the filter that reads them is set, or it would sample black.
    expect(generated).toEqual([{ texture: nearest.getInternalTexture(), filter: NEAREST }]);
    expect(nearest.getInternalTexture()!.useMipMaps).toBe(true);
    // With Nearest Texture Filtering every Material texture samples nearest, so each takes its mip levels.
    setNearestTextures(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([BLEND, BLEND]);
    expect(generated.map((entry) => entry.texture)).toEqual([nearest.getInternalTexture(), linear.getInternalTexture()]);
    // Two views draw it: the textures stay until the second stops too.
    setPixelArtTextures(value, other, true);
    setPixelArtTextures(value, view, false);
    expect(linear.samplingMode).toBe(BLEND);
    setPixelArtTextures(value, other, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    setNearestTextures(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    // The levels stay: a view that draws Pixel Art again generates none, and nothing is counted twice.
    setPixelArtTextures(value, view, true);
    expect(nearest.samplingMode).toBe(NEAREST);
    setPixelArtTextureFilter(value, true);
    expect(nearest.samplingMode).toBe(BLEND);
    expect(generated).toHaveLength(2);
    expect(counted).toEqual(["nearest", "linear"]);
    // What must draw as without the mode (a capture, a Mirror, another view of the Engine) puts the plain filter back
    // first; only the filter goes back and forth, and nothing is generated again.
    const switches = pixelArtTextureLevelStats(value).filterSwitches;
    setPixelArtTextureFilter(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    // Asked again for the filter the textures hold, nothing is touched: a frame with no such view changes no filter.
    setPixelArtTextureFilter(value, false);
    expect(pixelArtTextureLevelStats(value).filterSwitches).toBe(switches + 1);
    setNearestTextures(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    setPixelArtTextureFilter(value, true);
    setPixelArtTextureFilter(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([BLEND, BLEND]);
    expect(pixelArtTextureLevelStats(value).filterSwitches).toBe(switches + 2);
    setPixelArtTextureFilter(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    expect(generated).toHaveLength(2);
    // And once no view draws Pixel Art, asking for the picture's filter changes nothing.
    setPixelArtTextures(value, view, false);
    setPixelArtTextureFilter(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
  });

  /** Nearest textures with levels, tracked on an Engine whose picture's passes draw. */
  function pictured(count: number) {
    const value = engine();
    const scene = new Scene(value);
    const textures = Array.from({ length: count }, () => {
      const made = texture(scene, NEAREST);
      made.getInternalTexture()!.generateMipMaps = true;
      trackMaterialTexture(value, made, undefined);
      return made;
    });
    setPixelArtTextures(value, scene, true);
    setPixelArtTextureFilter(value, true);
    return { value, scene, textures, modes: () => textures.map((made) => made.samplingMode), switches: () => pixelArtTextureLevelStats(value).filterSwitches };
  }

  it("take their nearest level alone while something cuts their alpha, and only in the picture's passes", () => {
    const { value, textures: [, cutout], modes, switches } = pictured(2);
    expect([modes(), switches()]).toEqual([[BLEND, BLEND], 1]);
    // Marked while it holds the picture's filter: that texture alone changes, once, and its draws bind again.
    const wrapper = MeshBuilder.CreatePlane("plane", {}, value.scenes[0]!).subMeshes[0]!._getDrawWrapper(undefined, true)!;
    value.onBeginFrameObservable.notifyObservers(value);
    wrapper._forceRebindOnNextCall = false;
    const first = retainCutoutTexture(value, cutout!);
    expect([modes(), switches()]).toEqual([[BLEND, SNAP], 2]);
    value.onBeginFrameObservable.notifyObservers(value);
    expect(wrapper._forceRebindOnNextCall).toBe(true);
    // A second user changes nothing, and the texture keeps its level until both are gone.
    const second = retainCutoutTexture(value, cutout!);
    first();
    first();
    expect([modes(), switches()]).toEqual([[BLEND, SNAP], 2]);
    setPixelArtTextureFilter(value, false);
    expect(modes()).toEqual([NEAREST, NEAREST]);
    setPixelArtTextureFilter(value, true);
    expect([modes(), switches()]).toEqual([[BLEND, SNAP], 4]);
    second();
    expect([modes(), switches()]).toEqual([[BLEND, BLEND], 5]);
    // Outside the picture's passes a mark changes no filter: the next ones find it.
    setPixelArtTextureFilter(value, false);
    retainCutoutTexture(value, cutout!);
    expect([modes(), switches()]).toEqual([[NEAREST, NEAREST], 6]);
    setPixelArtTextureFilter(value, true);
    expect(modes()).toEqual([BLEND, SNAP]);
  });

  it("follow a cut-out noted before its texture has loaded, or through another sampling of its image", async () => {
    const { value, scene, textures: [shared], modes } = pictured(1);
    const loading = texture(scene, NEAREST);
    loading.getInternalTexture()!.generateMipMaps = true;
    let loaded!: () => void;
    trackMaterialTexture(value, loading, new Promise<void>((resolve) => { loaded = resolve; }));
    retainCutoutTexture(value, loading);
    loaded();
    await Promise.resolve();
    expect(loading.samplingMode).toBe(SNAP);
    // Two samplings of one image share its GPU texture, which holds one filter.
    const other = texture(scene, NEAREST);
    other._texture = shared!.getInternalTexture();
    trackMaterialTexture(value, other, undefined);
    const release = retainCutoutTexture(value, other);
    expect(modes()).toEqual([SNAP]);
    setPixelArtTextureFilter(value, false);
    setPixelArtTextureFilter(value, true);
    expect(modes()).toEqual([SNAP]);
    release();
    expect(modes()).toEqual([BLEND]);
    // The later sampling returns the texture to the mode it loaded with, not to the one it found.
    setPixelArtTextures(value, scene, false);
    expect(modes()).toEqual([NEAREST]);
  });

  it("change at once when an untracked sampling of their image, as a Sprite's, is cut or no longer is", () => {
    const { value, scene, modes, textures: [ground], switches } = pictured(2);
    const sprite = texture(scene, NEAREST);
    sprite._texture = ground!.getInternalTexture();
    // The picture's filter is held, and a still view never switches it again.
    const release = retainCutoutTexture(value, sprite);
    expect([modes(), switches()]).toEqual([[SNAP, BLEND], 2]);
    release();
    expect([modes(), switches()]).toEqual([[BLEND, BLEND], 3]);
  });

  it("are not looked up as cut-outs again by a filter switch, which a capture costs twice a frame", () => {
    const { value, scene, textures: [ground, other], modes } = pictured(2);
    const sprite = texture(scene, NEAREST);
    sprite._texture = ground!.getInternalTexture();
    retainCutoutTexture(value, sprite);
    // Nothing but bringing the list of cut GPU textures up to date asks an untracked sampling for its own.
    const asked = vi.spyOn(sprite, "getInternalTexture");
    for (let frame = 0; frame < 3; frame++) {
      setPixelArtTextureFilter(value, false);
      setPixelArtTextureFilter(value, true);
    }
    expect(modes()).toEqual([SNAP, BLEND]);
    expect(asked).not.toHaveBeenCalled();
    retainCutoutTexture(value, other!);
    expect(modes()).toEqual([SNAP, SNAP]);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("come back with the picture's filter after a lost context and a recreated GPU texture", () => {
    const { value, scene, textures: [ground, cutout], modes } = pictured(2);
    retainCutoutTexture(value, cutout!);
    for (const made of [ground!, cutout!]) made.getInternalTexture()!.samplingMode = NEAREST;
    value.onContextRestoredObservable.notifyObservers(value);
    expect(modes()).toEqual([BLEND, SNAP]);
    for (const made of [ground!, cutout!]) {
      made._texture = texture(scene, NEAREST).getInternalTexture();
      made.getInternalTexture()!.generateMipMaps = true;
      resampleMaterialTexture(value, made);
    }
    expect(modes()).toEqual([BLEND, SNAP]);
  });

  it("all take the one level filter a measurement asks for from the picture's next passes, and their own again after it", () => {
    const { value, textures: [, cutout], modes, switches } = pictured(2);
    retainCutoutTexture(value, cutout!);
    const before = switches();
    try {
      setPixelArtLevelFilter("blend");
      setPixelArtTextureFilter(value, true);
      setPixelArtTextureFilter(value, true);
      expect([modes(), switches()]).toEqual([[BLEND, BLEND], before + 1]);
      setPixelArtLevelFilter("snap");
      setPixelArtTextureFilter(value, true);
      expect(modes()).toEqual([SNAP, SNAP]);
    } finally {
      setPixelArtLevelFilter(null);
    }
    setPixelArtTextureFilter(value, true);
    expect(modes()).toEqual([BLEND, SNAP]);
  });

  it("reach a texture that loads while a view draws Pixel Art, and generate no mip levels for a block-compressed one", () => {
    const value = engine();
    const generated = mipLevels(value);
    const scene = new Scene(value);
    setPixelArtTextures(value, scene, true);
    setPixelArtTextureFilter(value, true);
    const late = texture(scene, NEAREST), marked = texture(scene, NEAREST), ktx2 = texture(scene, NEAREST), levelled = texture(scene, NEAREST);
    marked.getInternalTexture()!._compression = "astc";
    // A KTX2's block format is its GL format, with no other mark; this one came without mip levels, the next with them.
    ktx2.getInternalTexture()!.format = Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4;
    levelled.getInternalTexture()!.format = Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4;
    levelled.getInternalTexture()!.generateMipMaps = true;
    for (const tracked of [late, marked, ktx2, levelled]) trackMaterialTexture(value, tracked, undefined);
    // No levels can be generated for compressed texels, and a filter that asks for levels a texture lacks samples black.
    expect([late.samplingMode, marked.samplingMode, ktx2.samplingMode, levelled.samplingMode]).toEqual([BLEND, NEAREST, NEAREST, BLEND]);
    expect(generated.map((entry) => entry.texture)).toEqual([late.getInternalTexture()]);
  });

  it("take their levels a ration of texels a frame, so a game that turns the mode on in Play has no long frame, and sample as before meanwhile", () => {
    const value = engine();
    const generated = mipLevels(value);
    const scene = new Scene(value);
    // Five textures of half a frame's ration each, and a float one that no level is generated for.
    const side = Math.sqrt(LEVEL_TEXELS_A_FRAME / 2);
    const large = () => RawTexture.CreateRGBATexture(new Uint8Array(side * side * 4), side, side, scene, false, false, NEAREST);
    const textures = [large(), large(), large(), large(), large()];
    const float = texture(scene, NEAREST);
    float.getInternalTexture()!.type = Constants.TEXTURETYPE_FLOAT;
    const counted: number[] = [];
    textures.forEach((tracked, index) => trackMaterialTexture(value, tracked, undefined, () => counted.push(index)));
    trackMaterialTexture(value, float, undefined);
    const modes = () => textures.map((tracked) => tracked.samplingMode === BLEND);
    setPixelArtTextureFilter(value, true);
    setPixelArtTextures(value, scene, true);
    expect(modes()).toEqual([true, true, false, false, false]);
    expect(float.samplingMode).toBe(NEAREST);
    expect(pixelArtTextureLevelStats(value)).toMatchObject({ textures: 2, texels: LEVEL_TEXELS_A_FRAME, waiting: 3 });
    // Their view asks for every one of the Engine's frames until they have them.
    expect(nearestTexturesWaiting(value)).toBe(true);
    // Each frame gives two more their levels, and every draw binds again.
    const wrapper = MeshBuilder.CreatePlane("plane", {}, scene).subMeshes[0]!._getDrawWrapper(undefined, true)!;
    value.beginFrame();
    expect(modes()).toEqual([true, true, true, true, false]);
    wrapper._forceRebindOnNextCall = false;
    value.endFrame();
    value.beginFrame();
    expect(modes()).toEqual([true, true, true, true, true]);
    expect(wrapper._forceRebindOnNextCall).toBe(true);
    expect(generated).toHaveLength(5);
    expect(counted).toEqual([0, 1, 2, 3, 4]);
    expect(pixelArtTextureLevelStats(value)).toMatchObject({ textures: 5, waiting: 0 });
    expect(nearestTexturesWaiting(value)).toBe(false);
    value.endFrame();
    value.beginFrame();
    value.endFrame();
    // A texture that goes while it waits is forgotten.
    const late = [large(), large(), large()];
    setPixelArtTextures(value, scene, false);
    for (const tracked of late) trackMaterialTexture(value, tracked, undefined);
    setPixelArtTextures(value, scene, true);
    expect(pixelArtTextureLevelStats(value).waiting).toBe(1);
    late[2]!.dispose();
    value.beginFrame();
    expect(generated).toHaveLength(7);
    expect(pixelArtTextureLevelStats(value).waiting).toBe(0);
    value.endFrame();
  });

  it("leave a headless Engine's textures as they are: nothing draws them", () => {
    const value = engine();
    const scene = new Scene(value);
    const nearest = texture(scene, NEAREST);
    trackMaterialTexture(value, nearest, undefined);
    expect(() => setPixelArtTextures(value, scene, true)).not.toThrow();
    expect(nearest.samplingMode).toBe(NEAREST);
  });
});
