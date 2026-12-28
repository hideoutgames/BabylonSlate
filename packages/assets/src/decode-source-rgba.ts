import { decodeStraightAlphaPng, resizeRows, resizeStraightAlpha } from "./straight-alpha-png";
import { textureEncodeSize } from "./texture-compression";

export interface DecodedRgbaImage {
  rgba: Uint8Array;
  width: number;
  height: number;
  clamped: boolean;
}

interface DrawableImage {
  width: number;
  height: number;
  source: ImageBitmap;
  close?: () => void;
}

type HtmlImageCtor = new () => {
  width: number;
  height: number;
  src: string;
  decode: () => Promise<void>;
};

export interface DecodeSourceOptions {
  /** Encode path only: round each clamped edge up to this multiple. */
  blockAlign?: number;
  /**
   * For pixels that become a texture with transparency: a PNG keeps the colour its transparent texels are stored with
   * (`decodeStraightAlphaPng`), which a canvas turns black. Slower than the canvas, which other files still go through.
   */
  straightAlpha?: boolean;
  /** The image holds colors: resizing it averages their light, which a canvas does not. Slower than the canvas. */
  color?: boolean;
}

/**
 * Decode image bytes to RGBA8, clamping longest edge to maxDimension (then
 * block-aligning when requested; the whole image is resampled once).
 * Prefers createImageBitmap; falls back to Image.decode() (Safari / odd MIME).
 */
export async function decodeSourceToRgba(
  source: Uint8Array,
  maxDimension: number,
  mime?: string,
  options: DecodeSourceOptions = {},
): Promise<DecodedRgbaImage> {
  if (options.straightAlpha) {
    const pixels = decodeStraightAlpha(source, maxDimension, options);
    if (pixels) return pixels;
  }
  // The Blob copies the bytes it is made from.
  const blob = new Blob([source as Uint8Array<ArrayBuffer>], mime ? { type: mime } : undefined);
  const drawable = await decodeToDrawable(blob);
  try {
    return rasterizeDrawable(drawable, maxDimension, options);
  } finally {
    drawable.close?.();
  }
}

function decodeStraightAlpha(source: Uint8Array, maxDimension: number, { blockAlign, color }: DecodeSourceOptions): DecodedRgbaImage | null {
  let decoded: ReturnType<typeof decodeStraightAlphaPng>;
  // A damaged file is the platform's to draw or refuse.
  try { decoded = decodeStraightAlphaPng(source); } catch { return null; }
  if (!decoded) return null;
  const { clamped, ...size } = textureEncodeSize(decoded.width, decoded.height, { maxDimension, blockAlign });
  return { rgba: resizeStraightAlpha(decoded.rgba, decoded.width, decoded.height, size, color), ...size, clamped };
}

function htmlImageCtor(): HtmlImageCtor | undefined {
  const ctor = (globalThis as { Image?: HtmlImageCtor }).Image;
  return typeof ctor === "function" ? ctor : undefined;
}

async function decodeToDrawable(blob: Blob): Promise<DrawableImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        source: bitmap,
        close: () => bitmap.close(),
      };
    } catch (error) {
      if (!htmlImageCtor()) throw error;
      try {
        return await decodeWithHtmlImage(blob);
      } catch {
        throw error;
      }
    }
  }
  return decodeWithHtmlImage(blob);
}

async function decodeWithHtmlImage(blob: Blob): Promise<DrawableImage> {
  const ImageCtor = htmlImageCtor();
  if (!ImageCtor) {
    throw new Error("createImageBitmap is required for texture encode decode");
  }
  const url = URL.createObjectURL(blob);
  const image = new ImageCtor();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    width: image.width,
    height: image.height,
    source: image as unknown as ImageBitmap,
    close: () => URL.revokeObjectURL(url),
  };
}

/** Reads a picture's rows from the top down, a band at a time, so its full-size pixels are never held twice. */
function drawableRows({ source, width, height }: DrawableImage): (y: number) => Uint8ClampedArray {
  const BAND_ROWS = 64;
  const canvas = new OffscreenCanvas(width, Math.min(BAND_ROWS, height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D context unavailable for texture encode");
  let top = 0;
  let band: Uint8ClampedArray | null = null;
  return (y) => {
    if (!band || y < top || y >= top + canvas.height) {
      top = y;
      ctx.clearRect(0, 0, width, canvas.height);
      ctx.drawImage(source, 0, -top);
      band = ctx.getImageData(0, 0, width, canvas.height).data;
    }
    return band.subarray((y - top) * width * 4, (y - top + 1) * width * 4);
  };
}

function rasterizeDrawable(
  drawable: DrawableImage,
  maxDimension: number,
  { blockAlign, color }: DecodeSourceOptions,
): DecodedRgbaImage {
  const { width, height, clamped } = textureEncodeSize(
    drawable.width,
    drawable.height,
    { maxDimension, blockAlign },
  );
  if (typeof OffscreenCanvas === "undefined") {
    throw new Error("OffscreenCanvas is required for Worker encode path");
  }
  if (color && (width !== drawable.width || height !== drawable.height)) {
    return { rgba: resizeRows(drawableRows(drawable), drawable.width, drawable.height, { width, height }, true), width, height, clamped };
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable for texture encode");
  ctx.drawImage(drawable.source, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  return {
    rgba: new Uint8Array(imageData.data.buffer),
    width,
    height,
    clamped,
  };
}
