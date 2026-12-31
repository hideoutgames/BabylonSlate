import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";

/**
 * Mip levels for a nearest-sampled Material texture that loaded without any, which Pixel Art draws its far surfaces
 * from (`setPixelArtTextures`).
 *
 * The Engine's own levels are plain means, which is right for an opaque image. A cut-out is not one: where its holes
 * and its shapes are finer than a level's texels, the mean of their alpha falls under a Material's cutoff and the whole
 * shape is clipped, so foliage, fences and grates vanish with distance; and the mean of a shape's color with the color
 * stored under its holes darkens what is left. `pixelArtMipLevels` builds such a texture's levels itself: color is the
 * mean of the texels that are there, weighted by their alpha, and each level's alpha is set so that as much of it
 * passes a cutoff of one half as of the image itself.
 *
 * Colors average as light. The Engine does that for an sRGB upload; an image a Material reads as Color without one
 * (nearest texels without levels share the plain upload with Sprites, `colorUpload`) has its levels built here too,
 * opaque or not, since the Engine's would be means of the stored numbers and darker than the image.
 */

/** The light each stored number of an sRGB color stands for, 0 to 1. */
const LIGHT = Float32Array.from({ length: 256 }, (_, stored) => stored <= 10 ? stored / 255 / 12.92 : ((stored / 255 + 0.055) / 1.055) ** 2.4);
/** The stored number of a light, by steps fine enough to be at most one off. */
const STORED_STEPS = 4095;
const STORED = Uint8Array.from({ length: STORED_STEPS + 1 }, (_, step) => {
  const light = step / STORED_STEPS;
  return Math.round(255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055));
});

/** Alpha a texel counts as there from: a Material's default cutoff. */
const CUTOFF = 128;
/** A texture this large is left to the Engine: its texels are read back and walked once, on the frame that asks. */
const MAX_TEXELS = 4096 * 4096;

/**
 * The mip levels of an RGBA8 image, from its second level down to one texel, or null for one without transparent texels
 * (the Engine's levels are right for it) unless `opaque` asks for those too. `light` averages its colors as light, not
 * as the numbers it stores. Rows are in the image's own order; a level is half the one before, rounded down, as the GPU
 * sizes them.
 */
export function pixelArtMipLevels(
  base: Uint8Array, width: number, height: number, { light = false, opaque = false }: { light?: boolean; opaque?: boolean } = {},
): Uint8Array[] | null {
  const texels = width * height;
  let there = 0, transparent = false, partial = 0;
  for (let at = 3; at < texels * 4; at += 4) {
    const alpha = base[at]!;
    if (alpha < 255) transparent = true;
    if (alpha >= CUTOFF) there++;
    if (alpha > 8 && alpha < 247) partial++;
  }
  if (!transparent && !opaque) return null;
  // A cut-out's alpha is there or not; one that holds every value between is drawn blended, and keeps its means.
  const cutout = transparent && partial <= texels * 0.1;
  const value = (stored: number) => light ? LIGHT[stored]! : stored;
  const store = (mean: number) => light ? STORED[Math.round(mean * STORED_STEPS)]! : Math.round(mean);
  const coverage = there / texels;
  const levels: Uint8Array[] = [];
  let source = base, sourceWidth = width, sourceHeight = height;
  while (sourceWidth > 1 || sourceHeight > 1) {
    const levelWidth = Math.max(1, sourceWidth >> 1), levelHeight = Math.max(1, sourceHeight >> 1);
    const level = new Uint8Array(levelWidth * levelHeight * 4);
    for (let y = 0; y < levelHeight; y++) for (let x = 0; x < levelWidth; x++) {
      let red = 0, green = 0, blue = 0, alpha = 0, plainRed = 0, plainGreen = 0, plainBlue = 0;
      for (let corner = 0; corner < 4; corner++) {
        const sourceX = Math.min(sourceWidth - 1, x * 2 + (corner & 1)), sourceY = Math.min(sourceHeight - 1, y * 2 + (corner >> 1));
        const from = (sourceY * sourceWidth + sourceX) * 4, weight = source[from + 3]!;
        const fromRed = value(source[from]!), fromGreen = value(source[from + 1]!), fromBlue = value(source[from + 2]!);
        red += fromRed * weight; green += fromGreen * weight; blue += fromBlue * weight;
        plainRed += fromRed; plainGreen += fromGreen; plainBlue += fromBlue;
        alpha += weight;
      }
      const to = (y * levelWidth + x) * 4;
      // Nothing there: the plain mean, which no one sees.
      level[to] = store(alpha ? red / alpha : plainRed / 4);
      level[to + 1] = store(alpha ? green / alpha : plainGreen / 4);
      level[to + 2] = store(alpha ? blue / alpha : plainBlue / 4);
      level[to + 3] = Math.round(alpha / 4);
    }
    // The next level is the mean of this one as it is, not as its alpha is set for the cutoff.
    levels.push(cutout ? coverageKept(level, levelWidth, coverage) : level);
    source = level; sourceWidth = levelWidth; sourceHeight = levelHeight;
  }
  return levels;
}

/** A 4 x 4 ordered pattern, 0 to 15: among texels alike in alpha, the order in which they are there. */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * `level` with as many texels there as `coverage` of it, and no more than its values allow: the ones with the most
 * alpha, and among texels alike in alpha the ones the ordered pattern takes first, so a level too coarse to tell a
 * shape from a hole shows the image's share of it as a steady pattern, not all of it or none. A texel there has at
 * least the cutoff's alpha, every other less; a texel that holds nothing is never there.
 */
function coverageKept(level: Uint8Array, width: number, coverage: number): Uint8Array {
  const texels = level.length / 4;
  const wanted = Math.ceil(coverage * texels - 1e-6);
  const rank = (index: number) => level[index * 4 + 3]! * 16 + ORDER[(Math.floor(index / width) & 3) * 4 + (index % width & 3)]!;
  const counts = new Uint32Array(256 * 16);
  for (let index = 0; index < texels; index++) counts[rank(index)]!++;
  // The lowest rank that is there: from the highest down, until enough are.
  let from = counts.length - 1, reached = 0;
  for (; from > 16; from--) {
    reached += counts[from]!;
    if (reached >= wanted) break;
  }
  const kept = level.slice();
  for (let index = 0; index < texels; index++) {
    const at = index * 4 + 3;
    kept[at] = wanted > 0 && rank(index) >= from ? Math.max(CUTOFF, kept[at]!) : Math.min(CUTOFF - 1, kept[at]!);
  }
  return kept;
}

type GlEngine = AbstractEngine & {
  _gl?: WebGL2RenderingContext;
  _currentFramebuffer?: WebGLFramebuffer | null;
  _unpackFlipY?(value: boolean): void;
};

/**
 * Whether a texture holds block-compressed texels, which no mip level can be generated from: Babylon marks its own (and
 * the format it uploaded, the only textures it gives immutable storage), and one uploaded from a KTX2 holds its GL
 * format (a 16-bit enum) in place of one of Babylon's. Every other texture's levels are plain `texImage2D` uploads,
 * which the upload below may replace.
 */
function blockCompressed(internal: InternalTexture): boolean {
  return !!internal._compression || !!internal._uploadedCompressedFormat || (internal.format >= 0x8000 && internal.format <= 0xffff);
}

/** The texels of an 8-bit 2D texture's first level as RGBA, in its own row order, or null where they cannot be read. */
function readTexels(engine: GlEngine, internal: InternalTexture): Uint8Array | null {
  const gl = engine._gl, native = internal._hardwareTexture?.underlyingResource as WebGLTexture | null | undefined;
  if (!gl || !native || typeof gl.readPixels !== "function") return null;
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) return null;
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, native, 0);
    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    const texels = new Uint8Array(internal.width * internal.height * 4);
    gl.readPixels(0, 0, internal.width, internal.height, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    return texels;
  } finally {
    // As the Engine left it: it binds both targets as one.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, engine._currentFramebuffer ?? null);
    gl.deleteFramebuffer(framebuffer);
  }
}

/**
 * Whether `givePixelArtMipLevels` can give `internal` levels. Nothing draws without a context (a headless Engine), so
 * nothing samples the levels either; none can be generated from block-compressed texels; and bytes only: levels of a
 * float texture cannot be generated on every device, and one that fails leaves the texture without a level its filter
 * reads, which samples black.
 */
export function takesPixelArtMipLevels(engine: AbstractEngine, internal: InternalTexture): boolean {
  return !!(engine as GlEngine)._gl && !blockCompressed(internal) && internal.type === Constants.TEXTURETYPE_UNSIGNED_BYTE;
}

/**
 * Gives a loaded texture the mip levels it lacks: a cut-out's own, and those of an image read as `color` that is stored
 * as plain numbers (see above), the Engine's for any other. False for a texture no level can be given
 * (`takesPixelArtMipLevels`), which then samples as before.
 */
export function givePixelArtMipLevels(engine: AbstractEngine, internal: InternalTexture, color = false): boolean {
  const native = engine as GlEngine, gl = native._gl;
  if (!gl || !takesPixelArtMipLevels(engine, internal)) return false;
  const srgb = internal._useSRGBBuffer;
  const flat = internal.type === Constants.TEXTURETYPE_UNSIGNED_BYTE && !internal.isCube &&
    !internal.is3D && !internal.is2DArray && internal.width * internal.height <= MAX_TEXELS;
  // Read back as stored, an sRGB format's too.
  const base = flat ? readTexels(native, internal) : null;
  const levels = base ? pixelArtMipLevels(base, internal.width, internal.height, { light: color || srgb, opaque: color && !srgb }) : null;
  if (!base || !levels) {
    engine.generateMipmaps(internal);
    return true;
  }
  engine._bindTextureDirectly(gl.TEXTURE_2D, internal, true);
  // The texels as read: rows in the texture's own order.
  native._unpackFlipY?.(false);
  // The first level again, so every level is one format whatever the image was uploaded as.
  const format = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, format, internal.width, internal.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, base);
  let width = internal.width, height = internal.height;
  for (let index = 0; index < levels.length; index++) {
    width = Math.max(1, width >> 1); height = Math.max(1, height >> 1);
    gl.texImage2D(gl.TEXTURE_2D, index + 1, format, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, levels[index]!);
  }
  engine._bindTextureDirectly(gl.TEXTURE_2D, null);
  return true;
}
