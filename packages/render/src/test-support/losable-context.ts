import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Observable } from "@babylonjs/core/Misc/observable";

/**
 * The parts of an Engine a fence needs, on a WebGL2 context that can be lost and restored. As in a browser, a fence or
 * buffer belongs to the context it was made in: using or freeing it in a restored one is an error (`foreign`), and
 * nothing in a lost one is.
 */
export function losableContext() {
  const state = { lost: false, passed: false, restores: 0 };
  const foreign: string[] = [];
  /** The fences and buffers not freed yet, with the restore they were made after. */
  const live = new Map<object, number>();
  const make = () => {
    if (state.lost) return null;
    const made = {};
    live.set(made, state.restores);
    return made;
  };
  const known = (call: string, object: object | null) => {
    if (state.lost || !object) return false;
    if (live.get(object) === state.restores) return true;
    foreign.push(call);
    return false;
  };
  const free = (call: string) => (object: object | null) => { if (known(call, object)) live.delete(object!); };
  const gl = {
    NO_ERROR: 0, CONTEXT_LOST_WEBGL: 37442, RGBA: 6408, UNSIGNED_BYTE: 5121, FLOAT: 5126, PIXEL_PACK_BUFFER: 35051, STREAM_READ: 35041,
    SYNC_GPU_COMMANDS_COMPLETE: 37143, ALREADY_SIGNALED: 37146, TIMEOUT_EXPIRED: 37147, CONDITION_SATISFIED: 37148, WAIT_FAILED: 37149,
    isContextLost: () => state.lost, getError: () => 0, flush: () => {}, bufferData: () => {}, readPixels: () => {},
    fenceSync: make, createBuffer: make,
    clientWaitSync: (fence: object) => !known("clientWaitSync", fence) ? gl.WAIT_FAILED : state.passed ? gl.CONDITION_SATISFIED : gl.TIMEOUT_EXPIRED,
    bindBuffer: (_target: number, buffer: object | null) => { known("bindBuffer", buffer); },
    getBufferSubData: (_target: number, _offset: number, out: Uint8Array | Float32Array) => { if (!state.lost) out.fill(1); },
    deleteSync: free("deleteSync"), deleteBuffer: free("deleteBuffer"),
  };
  const engine = {
    _gl: gl, webGLVersion: 2, frameId: 0,
    onContextLostObservable: new Observable<AbstractEngine>(), onEndFrameObservable: new Observable<AbstractEngine>(), onDisposeObservable: new Observable<AbstractEngine>(),
  } as unknown as AbstractEngine & { frameId: number };
  return {
    engine, foreign, live,
    /** Lets the GPU reach every fence, those made later too. */
    pass: () => { state.passed = true; },
    /** Loses the context; the page hears of it later, but before a restore, which makes a new one. */
    lose: () => { state.lost = true; },
    restore: () => {
      engine.onContextLostObservable.notifyObservers(engine);
      state.lost = false;
      state.restores += 1;
      live.clear();
    },
  };
}
