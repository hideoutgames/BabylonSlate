import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

/** What a fence answers: "failed" is a wait the living context refused. */
type GpuFenceStatus = "pending" | "passed" | "lost" | "failed";

/**
 * A WebGL2 fence behind the commands submitted before it, asked without blocking. It belongs to the graphics context it
 * was made in: once that is lost the fence answers "lost" and neither asks for nor frees its handle, which a restored
 * context reports as an error, however long its holder kept it.
 */
interface GpuFence {
  /** Whether its context was lost since: every other object made in that context went with it. */
  readonly lost: boolean;
  poll(): GpuFenceStatus;
  dispose(): void;
}

type FenceEngine = AbstractEngine & { _gl?: WebGL2RenderingContext };

/** How many graphics contexts each Engine has lost. */
const losses = new WeakMap<AbstractEngine, { count: number }>();

function contextLosses(engine: AbstractEngine): { count: number } {
  let known = losses.get(engine);
  if (!known) {
    const counted = known = { count: 0 };
    losses.set(engine, counted);
    // Told before the context can be restored, and before any other observer: no fence of the lost one meets the restored one.
    engine.onContextLostObservable.add(() => { counted.count += 1; }, undefined, true);
  }
  return known;
}

/** Submits a fence and flushes, so it can signal before the browser's end-of-task flush; null where none can be made. */
export function submitGpuFence(engine: AbstractEngine): GpuFence | null {
  const gl = (engine as FenceEngine)._gl!;
  // A lost context may hand out fences too, which no later context knows.
  if (gl.isContextLost()) return null;
  const known = contextLosses(engine), made = known.count;
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return null;
  try { gl.flush(); } catch (error) { gl.deleteSync(sync); throw error; }
  const lost = () => known.count !== made || gl.isContextLost();
  return {
    get lost() { return lost(); },
    poll: () => {
      if (lost()) return "lost";
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.WAIT_FAILED) return "failed";
      return status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED ? "passed" : "pending";
    },
    dispose: () => { if (!lost()) gl.deleteSync(sync); },
  };
}

/** How often a read asks whether the GPU has reached it, in ms, unless told: a preview's settles before its next frame. */
const FENCE_POLL_MS = 2;

/** Whether the GPU passed `fence`, once it has, asking every `pollMs`; false once its context is lost. */
function fencePassed(fence: GpuFence, pollMs: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const status = fence.poll();
      if (status === "pending") setTimeout(check, pollMs);
      else if (status === "failed") reject(new Error("The GPU never reached a pixel read."));
      else resolve(status === "passed");
    };
    setTimeout(check, pollMs);
  });
}

/** Whether this Engine has fences and pixel buffers: WebGL2 alone does. */
export function hasGpuFences(engine: AbstractEngine): boolean {
  const { _gl: gl, webGLVersion } = engine as FenceEngine & { webGLVersion?: number };
  return (webGLVersion ?? 0) >= 2 && typeof gl?.fenceSync === "function";
}

/**
 * The RGBA pixels of the bound framebuffer, bottom row first, into `out`, which they fill, as bytes or floats, without
 * holding the main thread for them: WebGL2 copies into a pixel buffer behind a fence, which settles once the GPU has drawn the framebuffer, where
 * `readPixels` waits there and then for every queued draw and its programs' first use. The framebuffer may be drawn
 * again or disposed at once: the copy is of what it held. Null when the context was lost meanwhile: there are no pixels.
 */
export async function readPixelsBehindFence<T extends Uint8Array | Float32Array>(
  engine: AbstractEngine, width: number, height: number, out: T, pollMs = FENCE_POLL_MS,
): Promise<T | null> {
  const native = engine as FenceEngine & { _lazyClearArmed?: boolean; _flushLazyClear(): void };
  const gl = native._gl!;
  if (native._lazyClearArmed) native._flushLazyClear();
  const pack = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, out.byteLength, gl.STREAM_READ);
  gl.readPixels(0, 0, width, height, gl.RGBA, out instanceof Float32Array ? gl.FLOAT : gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const fence = submitGpuFence(engine);
  try {
    if (fence && !await fencePassed(fence, pollMs)) return null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return gl.isContextLost() ? null : out;
  } finally {
    fence?.dispose();
    if (!fence?.lost) gl.deleteBuffer(pack);
  }
}
