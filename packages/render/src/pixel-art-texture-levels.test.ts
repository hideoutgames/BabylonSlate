import { afterEach, describe, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { pixelArtMipLevels, givePixelArtMipLevels } from "./pixel-art-texture-levels";

/** An RGBA8 image from one texel per call, rows from the first. */
function image(width: number, height: number, texel: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set(texel(x, y), (y * width + x) * 4);
  return out;
}

/** The share of a level's texels a Material's default cutoff keeps. */
const kept = (level: Uint8Array) => level.filter((_value, index) => index % 4 === 3).reduce((sum, alpha) => sum + (alpha >= 128 ? 1 : 0), 0) / (level.length / 4);

describe("a cut-out texture's mip levels", () => {
  it("leaves an opaque image to the Engine", () => {
    expect(pixelArtMipLevels(image(8, 8, (x) => [x * 30, 0, 0, 255]), 8, 8)).toBeNull();
  });

  it("keeps the shapes of a cut-out finer than its levels, which a mean of their alpha clips whole", () => {
    // Shapes that cover 6 of every 16 texels: the mean alpha of each 4 x 4 block is 96 of 255, under the cutoff.
    const dots = image(16, 16, (x, y) => (x % 4 < 2 && y % 4 < 3 ? [40, 160, 60, 255] : [0, 0, 0, 0]));
    expect(kept(dots)).toBeCloseTo(0.375, 5);
    const levels = pixelArtMipLevels(dots, 16, 16)!;
    expect(levels.map((level) => level.length / 4)).toEqual([64, 16, 4, 1]);
    // Every level keeps the image's share, to the texel: none is clipped away, and none fills in. The first holds
    // texels that are whole shape, then half shape; from the second on every texel is the blocks' mean, and the ordered
    // pattern says which are there.
    expect(levels.map(kept)).toEqual([0.375, 0.375, 0.5, 1]);
    // What is not there keeps its own alpha, under the cutoff.
    expect(levels[1]![3]).toBe(96);
    // A dot's color, not darkened by what lies under the holes beside it.
    for (const level of levels) for (let at = 0; at < level.length; at += 4) {
      if (level[at + 3]! < 128) continue;
      expect([level[at], level[at + 1], level[at + 2]]).toEqual([40, 160, 60]);
    }
  });

  it("shows no more of a level than of the image, down to its last texel, and never a texel that holds nothing", () => {
    // One texel in sixteen is there.
    const sparse = image(8, 8, (x, y) => (x % 4 === 0 && y % 4 === 0 ? [200, 200, 200, 255] : [0, 0, 0, 0]));
    const levels = pixelArtMipLevels(sparse, 8, 8)!;
    // One of sixteen, one of four, then the one texel left.
    expect(levels.map(kept)).toEqual([0.0625, 0.25, 1]);
    const empty = image(4, 4, () => [0, 0, 0, 0]);
    for (const level of pixelArtMipLevels(empty, 4, 4)!) expect(kept(level)).toBe(0);
  });

  it("keeps the plain means of an image drawn blended, weighting its color by what is there", () => {
    // A smooth fade: every alpha between, so it is no cut-out.
    const fade = image(4, 4, (x, y) => [x < 2 && x + y > 0 ? 200 : 0, 0, 0, (y * 4 + x) * 17]);
    const [half] = pixelArtMipLevels(fade, 4, 4)!;
    // The first block's alpha is the mean of 0, 17, 68 and 85.
    expect(half![3]).toBe(Math.round((0 + 17 + 68 + 85) / 4));
    // Its color is the red of the three texels that are there at all, not a quarter of the black under the fourth.
    expect(half![0]).toBe(200);
  });

  it("averages the colors of an image read as Color as light: a black and white checker is the gray of half its light", () => {
    const checker = (alpha: (x: number) => number) => image(4, 4, (x, y) => { const level = (x + y) % 2 ? 255 : 0; return [level, level, level, alpha(x)]; });
    // Opaque: the Engine's levels would be the means of its numbers, 128.
    const levels = pixelArtMipLevels(checker(() => 255), 4, 4, { light: true, opaque: true })!;
    expect(levels.map((level) => [...level.subarray(0, 4)])).toEqual([[188, 188, 188, 255], [188, 188, 188, 255]]);
    // A cut-out: the same colors, where it is there; as data, the means of the numbers.
    const cutout = checker((x) => (x < 2 ? 255 : 0));
    expect(pixelArtMipLevels(cutout, 4, 4, { light: true })![0]![0]).toBe(188);
    expect(pixelArtMipLevels(cutout, 4, 4)![0]![0]).toBe(128);
    // One color stays itself, whatever the number.
    for (const level of [0, 1, 5, 11, 60, 128, 254, 255])
      expect(pixelArtMipLevels(image(2, 2, () => [level, level, level, 255]), 2, 2, { light: true, opaque: true })![0]![0]).toBe(level);
  });

  it("halves an image's odd sides as the GPU does, down to one texel", () => {
    const levels = pixelArtMipLevels(image(6, 3, (x) => [0, 0, 0, x < 3 ? 0 : 255]), 6, 3)!;
    expect(levels.map((level) => level.length / 4)).toEqual([3, 1]);
  });
});

describe("giving a texture its mip levels", () => {
  const engines: NullEngine[] = [];
  afterEach(() => { while (engines.length) engines.pop()!.dispose(); });

  /** An Engine whose context reads `texels` back from any texture and records every level uploaded. */
  function engineReading(texels: Uint8Array | null) {
    const engine = new NullEngine();
    engines.push(engine);
    const uploads: Array<{ level: number; width: number; height: number; format: number }> = [];
    const gl = {
      READ_FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, TEXTURE_2D: 3, FRAMEBUFFER_COMPLETE: 4, RGBA: 5, RGBA8: 6, UNSIGNED_BYTE: 7, SRGB8_ALPHA8: 8,
      createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(), pixelStorei: vi.fn(),
      checkFramebufferStatus: () => (texels ? 4 : 0),
      readPixels: (_x: number, _y: number, _width: number, _height: number, _format: number, _type: number, out: Uint8Array) => { out.set(texels!); },
      texImage2D: (_target: number, level: number, format: number, width: number, height: number) => { uploads.push({ level, width, height, format }); },
    };
    (engine as unknown as { _gl: object })._gl = gl;
    const generated = vi.spyOn(engine, "generateMipmaps").mockImplementation(() => {});
    const scene = new Scene(engine);
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(4 * 4 * 4), 4, 4, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
    const internal = texture.getInternalTexture()!;
    // The test Engine keeps no native texture; the context here asks for none.
    internal._hardwareTexture = { underlyingResource: {} } as never;
    return { engine, internal, uploads, generated, gl };
  }

  it("uploads a cut-out's own levels, every level one format, and leaves the framebuffer as the Engine had it", () => {
    const cutout = image(4, 4, (x, y) => ((x + y) % 2 ? [0, 0, 0, 0] : [10, 20, 30, 255]));
    const { engine, internal, uploads, generated, gl } = engineReading(cutout);
    expect(givePixelArtMipLevels(engine, internal)).toBe(true);
    expect(uploads).toEqual([
      { level: 0, width: 4, height: 4, format: 6 }, { level: 1, width: 2, height: 2, format: 6 }, { level: 2, width: 1, height: 1, format: 6 },
    ]);
    expect(generated).not.toHaveBeenCalled();
    expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(1, null);
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
  });

  it("leaves an opaque image, and one it cannot read back, to the Engine's own levels", () => {
    const opaque = engineReading(image(4, 4, () => [9, 9, 9, 255]));
    expect(givePixelArtMipLevels(opaque.engine, opaque.internal)).toBe(true);
    expect(opaque.generated).toHaveBeenCalledTimes(1);
    expect(opaque.uploads).toEqual([]);
    const unreadable = engineReading(null);
    expect(givePixelArtMipLevels(unreadable.engine, unreadable.internal)).toBe(true);
    expect(unreadable.generated).toHaveBeenCalledTimes(1);
  });

  it("builds the levels of an opaque image read as Color, and keeps a cut-out's sRGB format", () => {
    const color = engineReading(image(4, 4, () => [9, 9, 9, 255]));
    expect(givePixelArtMipLevels(color.engine, color.internal, true)).toBe(true);
    expect(color.uploads.map(({ format }) => format)).toEqual([6, 6, 6]);
    expect(color.generated).not.toHaveBeenCalled();
    const cutout = engineReading(image(4, 4, (x, y) => ((x + y) % 2 ? [0, 0, 0, 0] : [10, 20, 30, 255])));
    cutout.internal._useSRGBBuffer = true;
    expect(givePixelArtMipLevels(cutout.engine, cutout.internal)).toBe(true);
    expect(cutout.uploads.map(({ format }) => format)).toEqual([8, 8, 8]);
    // The Engine averages an opaque sRGB image as light itself.
    const srgb = engineReading(image(4, 4, () => [9, 9, 9, 255]));
    srgb.internal._useSRGBBuffer = true;
    expect(givePixelArtMipLevels(srgb.engine, srgb.internal, true)).toBe(true);
    expect([srgb.uploads.length, srgb.generated.mock.calls.length]).toEqual([0, 1]);
  });

  it("gives none to block-compressed texels", () => {
    const { engine, internal, generated } = engineReading(null);
    internal.format = Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4;
    expect(givePixelArtMipLevels(engine, internal)).toBe(false);
    internal.format = Constants.TEXTUREFORMAT_RGBA;
    internal._compression = "astc";
    expect(givePixelArtMipLevels(engine, internal)).toBe(false);
    expect(generated).not.toHaveBeenCalled();
  });
});
