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
 * stored under its holes darkens what is left. `cutoutMipLevels` builds such a texture's levels itself: color is the
 * mean of the texels that are there, weighted by their alpha, and each level's alpha is scaled so that as much of it
 * passes a cutoff of one half as of the image itself.
 */

/** Alpha a texel counts as there from: a Material's default cutoff. */
const CUTOFF = 128;
/** A texture this large is left to the Engine: its texels are read back and walked once, on the frame that asks. */
const MAX_TEXELS = 4096 * 4096;

/**
 * The mip levels of an RGBA8 image with transparent texels, from its second level down to one texel, or null for an
 * image with none (the Engine's levels are right for it). Rows are in the image's own order; a level is half the one
 * before, rounded down, as the GPU sizes them.
 */
export function cutoutMipLevels(base: Uint8Array, width: number, height: number): Uint8Array[] | null {
  const texels = width * height;
  let there = 0, transparent = false, partial = 0;
  for (let at = 3; at < texels * 4; at += 4) {
    const alpha = base[at]!;
    if (alpha < 255) transparent = true;
    if (alpha >= CUTOFF) there++;
    if (alpha > 8 && alpha < 247) partial++;
  }
  if (!transparent) return null;
  // A cut-out's alpha is there or not; one that holds every value between is drawn blended, and keeps its means.
  const cutout = partial <= texels * 0.1;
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
        red += source[from]! * weight; green += source[from + 1]! * weight; blue += source[from + 2]! * weight;
        plainRed += source[from]!; plainGreen += source[from + 1]!; plainBlue += source[from + 2]!;
        alpha += weight;
      }
      const to = (y * levelWidth + x) * 4;
      // Nothing there: the plain mean, which no one sees.
      level[to] = Math.round(alpha ? red / alpha : plainRed / 4);
      level[to + 1] = Math.round(alpha ? green / alpha : plainGreen / 4);
      level[to + 2] = Math.round(alpha ? blue / alpha : plainBlue / 4);
      level[to + 3] = Math.round(alpha / 4);
    }
    // The next level is the mean of this one as it is, not as its alpha is scaled for the cutoff.
    levels.push(cutout ? coverageKept(level, coverage) : level);
    source = level; sourceWidth = levelWidth; sourceHeight = levelHeight;
  }
  return levels;
}

/** `level` with its alpha scaled so that at least `coverage` of its texels are there, and as few more as its values allow. */
function coverageKept(level: Uint8Array, coverage: number): Uint8Array {
  const texels = level.length / 4;
  const counts = new Uint32Array(256);
  for (let at = 3; at < level.length; at += 4) counts[level[at]!]!++;
  // The highest alpha from which enough texels are there.
  let from = 255, reached = 0;
  for (; from > 1; from--) {
    reached += counts[from]!;
    if (reached >= coverage * texels) break;
  }
  if (!coverage || from === CUTOFF) return level;
  const scale = (CUTOFF - 0.5) / (from - 0.5);
  const scaled = level.slice();
  for (let at = 3; at < scaled.length; at += 4) scaled[at] = Math.min(255, Math.round(scaled[at]! * scale));
  return scaled;
}

type GlEngine = AbstractEngine & {
  _gl?: WebGL2RenderingContext;
  _currentFramebuffer?: WebGLFramebuffer | null;
  _unpackFlipY?(value: boolean): void;
};

/**
 * Whether a texture holds block-compressed texels, which no mip level can be generated from: Babylon marks its own, and
 * one uploaded from a KTX2 holds its GL format (a 16-bit enum) in place of one of Babylon's.
 */
function blockCompressed(internal: InternalTexture): boolean {
  return !!internal._compression || (internal.format >= 0x8000 && internal.format <= 0xffff);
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
 * Gives a loaded texture the mip levels it lacks: a cut-out's own (see above), the Engine's for any other. False for a
 * texture no level can be generated for (block-compressed texels), which then samples as before.
 */
export function givePixelArtMipLevels(engine: AbstractEngine, internal: InternalTexture): boolean {
  const native = engine as GlEngine, gl = native._gl;
  // Nothing draws without a context (a headless Engine), so nothing samples the levels either.
  if (!gl || blockCompressed(internal)) return false;
  const plain = internal.type === Constants.TEXTURETYPE_UNSIGNED_BYTE && !internal._useSRGBBuffer && !internal.isCube &&
    !internal.is3D && !internal.is2DArray && internal.width * internal.height <= MAX_TEXELS;
  const base = plain ? readTexels(native, internal) : null;
  const levels = base ? cutoutMipLevels(base, internal.width, internal.height) : null;
  if (!base || !levels) {
    engine.generateMipmaps(internal);
    return true;
  }
  engine._bindTextureDirectly(gl.TEXTURE_2D, internal, true);
  // The texels as read: rows in the texture's own order.
  native._unpackFlipY?.(false);
  // The first level again, so every level is one format whatever the image was uploaded as.
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, internal.width, internal.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, base);
  let width = internal.width, height = internal.height;
  for (let index = 0; index < levels.length; index++) {
    width = Math.max(1, width >> 1); height = Math.max(1, height >> 1);
    gl.texImage2D(gl.TEXTURE_2D, index + 1, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, levels[index]!);
  }
  engine._bindTextureDirectly(gl.TEXTURE_2D, null);
  return true;
}
