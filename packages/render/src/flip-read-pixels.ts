import type { Engine } from "@babylonjs/core/Engines/engine";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";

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

/** How often a fenced read asks whether the GPU has reached it, in ms: a preview's read settles before its next frame. */
const FENCE_POLL_MS = 2;

/** Settles once the GPU has passed `sync`, or its context is lost. */
function fencePassed(gl: WebGL2RenderingContext, sync: WebGLSync): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) setTimeout(check, FENCE_POLL_MS);
      else if (status === gl.WAIT_FAILED && !gl.isContextLost()) reject(new Error("The GPU never reached a pixel read."));
      else resolve();
    };
    setTimeout(check, FENCE_POLL_MS);
  });
}

/**
 * The RGBA8 pixels of a `target` just drawn, bottom row first, without holding the main thread for them: WebGL2 copies
 * into a pixel buffer behind a fence, which settles once the GPU has drawn the target, where `readPixels` waits there and
 * then for every queued draw and its programs' first use. Other engines read synchronously. The target may be drawn
 * again or disposed at once: the copy is of what it held. `out` (at least the frame's bytes) receives the pixels, which
 * are the start of it; without one they are a new array. Null when the context was lost meanwhile: there are no pixels.
 */
export function readDrawnTarget(target: RenderTargetTexture, out?: Uint8Array): Promise<ArrayBuffer | ArrayBufferView | null> {
  const engine = target.getScene()?.getEngine() as (Engine & { _lazyClearArmed?: boolean }) | undefined;
  const gl = engine?._gl as WebGL2RenderingContext | undefined;
  const wrapper = target.renderTarget;
  if (!engine || !gl || !wrapper || engine.webGLVersion < 2 || typeof gl.fenceSync !== "function")
    return Promise.resolve(target.readPixels(0, 0, out ?? null));
  const { width, height } = target.getSize();
  const byteLength = width * height * 4;
  const pixels = out ? out.subarray(0, byteLength) : new Uint8Array(byteLength);
  const pack = gl.createBuffer();
  engine.bindFramebuffer(wrapper);
  try {
    if (engine._lazyClearArmed) engine._flushLazyClear();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  } finally {
    engine.unBindFramebuffer(wrapper, true);
  }
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const reached = sync ? fencePassed(gl, sync) : Promise.resolve();
  return reached.then(() => {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return gl.isContextLost() ? null : pixels;
  }).finally(() => {
    gl.deleteSync(sync);
    gl.deleteBuffer(pack);
  });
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
