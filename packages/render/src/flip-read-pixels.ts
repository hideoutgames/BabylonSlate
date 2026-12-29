import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { hasGpuFences, readPixelsBehindFence } from "./gpu-fence";

/**
 * Copy Babylon RGBA render targets to Canvas2D / PNG. A render target's rows are read bottom-up.
 * An `out` array of exactly `width * height * 4` bytes is filled and returned instead of a new one.
 */
export function flipReadPixelsRgba(
  buffer: ArrayBuffer | ArrayBufferView,
  width: number,
  height: number,
  out?: Uint8ClampedArray,
): Uint8ClampedArray {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : buffer instanceof Uint8Array
        ? buffer
        : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const byteLength = width * height * 4;
  const target = out?.length === byteLength ? out : null;
  if (bytes.byteLength < byteLength || width <= 0 || height <= 0) {
    return target ? target.fill(0) : new Uint8ClampedArray(Math.max(0, byteLength));
  }
  const row = width * 4;
  const flipped = target ?? new Uint8ClampedArray(byteLength);
  for (let y = 0; y < height; y++) {
    const src = y * row;
    flipped.set(bytes.subarray(src, src + row), (height - 1 - y) * row);
  }
  return flipped;
}

/**
 * The image file's pixels of a frame drawn over a transparent clear. Blending left its colour already multiplied by its
 * alpha, and an image file holds plain colour: written as read, a glass would be multiplied twice and show too dark. Light
 * that covers nothing (an additive glow, a highlight on glass) raises the alpha to its brightest channel, or no plain
 * colour could show it.
 */
export function transparentImageRgba(buffer: ArrayBuffer | ArrayBufferView, width: number, height: number): Uint8Array {
  const image = flipReadPixelsRgba(buffer, width, height);
  for (let at = 0; at < image.length; at += 4) {
    if (image[at + 3] === 255) continue;
    const alpha = Math.max(image[at]!, image[at + 1]!, image[at + 2]!, image[at + 3]!);
    if (alpha === 0) continue;
    for (let channel = at; channel < at + 3; channel++) image[channel] = image[channel]! * 255 / alpha;
    image[at + 3] = alpha;
  }
  return new Uint8Array(image.buffer);
}

/**
 * What a Multiply Material drew over a white that holds no alpha, as an image: its colour, clear where it left the white
 * as it was. Multiply keeps the alpha beneath it, so the colour alone says where it drew.
 */
export function multipliedImageRgba(buffer: ArrayBuffer | ArrayBufferView, width: number, height: number): Uint8Array {
  const image = flipReadPixelsRgba(buffer, width, height);
  for (let at = 0; at < image.length; at += 4) {
    image[at + 3] = image[at + 3] === 0 && image[at] === 255 && image[at + 1] === 255 && image[at + 2] === 255 ? 0 : 255;
  }
  return new Uint8Array(image.buffer);
}

/**
 * The RGBA8 pixels of a `target` just drawn, bottom row first, read behind a fence (`readPixelsBehindFence`); other
 * Engines than WebGL2 read synchronously. The target may be drawn again or disposed at once. `out` (at least the frame's
 * bytes) receives the pixels, which are the start of it; without one they are a new array. Null when the context was lost
 * meanwhile: there are no pixels.
 */
export function readDrawnTarget(target: RenderTargetTexture, out?: Uint8Array): Promise<ArrayBuffer | ArrayBufferView | null> {
  const engine = target.getScene()?.getEngine();
  const wrapper = target.renderTarget;
  if (!engine || !wrapper || !hasGpuFences(engine)) return Promise.resolve(target.readPixels(0, 0, out ?? null));
  const { width, height } = target.getSize();
  const byteLength = width * height * 4;
  engine.bindFramebuffer(wrapper);
  try {
    return readPixelsBehindFence(engine, width, height, out ? out.subarray(0, byteLength) : new Uint8Array(byteLength));
  } finally {
    engine.unBindFramebuffer(wrapper, true);
  }
}

/**
 * Reused readback and ImageData storage for presenting one RGBA8 render
 * target on a 2D canvas every frame, read behind a fence (`readDrawnTarget`).
 * Both are reallocated only when the target size changes; draw each readback
 * before starting the next one.
 */
export function createRttCanvasBlitter() {
  let readback: Uint8Array | null = null;
  let readbackWidth = 0;
  let readbackHeight = 0;
  let image: ImageData | null = null;
  return {
    /**
     * Read the target into the reused buffer. Use the resolved view, not the
     * buffer, which is longer than the frame.
     */
    read(texture: RenderTargetTexture): Promise<ArrayBuffer | ArrayBufferView | null> {
      const { width, height } = texture.getSize();
      if (!readback || readbackWidth !== width || readbackHeight !== height) {
        // The buffer has room for rows padded to 256 bytes; the frame's
        // `width * height * 4` bytes are read into its start.
        readback = new Uint8Array(Math.ceil((width * 4) / 256) * 256 * height);
        readbackWidth = width;
        readbackHeight = height;
      }
      return readDrawnTarget(texture, readback);
    },
    /** Flip a readback into the reused ImageData and draw it at the canvas origin. */
    put(
      ctx: CanvasRenderingContext2D,
      pixels: ArrayBuffer | ArrayBufferView,
      width: number,
      height: number,
    ): void {
      if (image?.width !== width || image.height !== height) {
        image = new ImageData(new Uint8ClampedArray(width * height * 4), width, height);
      }
      flipReadPixelsRgba(pixels, width, height, image.data);
      ctx.putImageData(image, 0, 0);
    },
  };
}
