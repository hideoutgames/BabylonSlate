import { afterEach, describe, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  LEVEL_TEXELS_A_FRAME, nearestTexturesEnabled, observeNearestTextures, pixelArtTextureLevelStats, setNearestTextures, setPixelArtTextures,
  setPixelArtTextureFilter, trackMaterialTexture,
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
  const MIP_NEAREST = Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST;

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

  it("take their nearest mip level in the own passes of a view that draws Pixel Art, and return to their own sampling after the last one", () => {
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
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, MIP_NEAREST]);
    expect(counted).toEqual(["nearest"]);
    // It loaded without mip levels: they exist before the filter that reads them is set, or it would sample black.
    expect(generated).toEqual([{ texture: nearest.getInternalTexture(), filter: NEAREST }]);
    expect(nearest.getInternalTexture()!.useMipMaps).toBe(true);
    // With Nearest Texture Filtering every Material texture samples nearest, so each takes its mip levels.
    setNearestTextures(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([MIP_NEAREST, MIP_NEAREST]);
    expect(generated.map((entry) => entry.texture)).toEqual([nearest.getInternalTexture(), linear.getInternalTexture()]);
    // Two views draw it: the textures stay until the second stops too.
    setPixelArtTextures(value, other, true);
    setPixelArtTextures(value, view, false);
    expect(linear.samplingMode).toBe(MIP_NEAREST);
    setPixelArtTextures(value, other, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    setNearestTextures(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, NEAREST]);
    // The levels stay: a view that draws Pixel Art again generates none, and nothing is counted twice.
    setPixelArtTextures(value, view, true);
    expect(nearest.samplingMode).toBe(NEAREST);
    setPixelArtTextureFilter(value, true);
    expect(nearest.samplingMode).toBe(MIP_NEAREST);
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
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([MIP_NEAREST, MIP_NEAREST]);
    expect(pixelArtTextureLevelStats(value).filterSwitches).toBe(switches + 2);
    setPixelArtTextureFilter(value, false);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
    expect(generated).toHaveLength(2);
    // And once no view draws Pixel Art, asking for the picture's filter changes nothing.
    setPixelArtTextures(value, view, false);
    setPixelArtTextureFilter(value, true);
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([NEAREST, NEAREST]);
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
    expect([late.samplingMode, marked.samplingMode, ktx2.samplingMode, levelled.samplingMode]).toEqual([MIP_NEAREST, NEAREST, NEAREST, MIP_NEAREST]);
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
    const modes = () => textures.map((tracked) => tracked.samplingMode === MIP_NEAREST);
    setPixelArtTextureFilter(value, true);
    setPixelArtTextures(value, scene, true);
    expect(modes()).toEqual([true, true, false, false, false]);
    expect(float.samplingMode).toBe(NEAREST);
    expect(pixelArtTextureLevelStats(value)).toMatchObject({ textures: 2, texels: LEVEL_TEXELS_A_FRAME, waiting: 3 });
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
