import { afterEach, describe, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { nearestTexturesEnabled, observeNearestTextures, setNearestTextures, setPixelArtTextures, trackMaterialTexture } from "./nearest-textures";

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

  it("take their nearest mip level while a view draws Pixel Art, and return to their own sampling after the last one", () => {
    const value = engine();
    const generated = mipLevels(value);
    const scene = new Scene(value);
    const linear = texture(scene), nearest = texture(scene, NEAREST);
    trackMaterialTexture(value, linear, undefined);
    trackMaterialTexture(value, nearest, undefined);
    const view = {}, other = {};
    setPixelArtTextures(value, view, true);
    // A filtered texture is steady as it is; a nearest one is what shimmers without mip levels.
    expect([linear.samplingMode, nearest.samplingMode]).toEqual([TRILINEAR, MIP_NEAREST]);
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
    // The levels stay: a view that draws Pixel Art again generates none.
    setPixelArtTextures(value, view, true);
    expect(nearest.samplingMode).toBe(MIP_NEAREST);
    expect(generated).toHaveLength(2);
  });

  it("reach a texture that loads while a view draws Pixel Art, and generate no mip levels for a block-compressed one", () => {
    const value = engine();
    const generated = mipLevels(value);
    const scene = new Scene(value);
    setPixelArtTextures(value, scene, true);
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

  it("leave a headless Engine's textures as they are: nothing draws them", () => {
    const value = engine();
    const scene = new Scene(value);
    const nearest = texture(scene, NEAREST);
    trackMaterialTexture(value, nearest, undefined);
    expect(() => setPixelArtTextures(value, scene, true)).not.toThrow();
    expect(nearest.samplingMode).toBe(NEAREST);
  });
});
