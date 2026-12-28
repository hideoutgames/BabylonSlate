import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

/**
 * Keeps WebGL state changes that change nothing away from the context. Babylon forgets its caches at every render target
 * change (`wipeCaches`), so each pass sets the viewport, the clear values and the vertex buffers it already had, and
 * unbinds buffers it binds again before anything reads the binding. Each such call crosses into the browser, on WebKit
 * into its GPU process as well, for nothing.
 *
 * Two rules, both on the context itself, so every caller is covered and what is held here is what the context holds:
 * - A call that sets what the context already holds is dropped: the viewport, the clear values, the depth mask, the
 *   attributes of the default vertex array, and a small uniform buffer's whole contents.
 * - `bindBuffer` of an array, element array or uniform buffer waits for the first call that reads the binding (`flush*`),
 *   so a binding replaced before that is never made.
 *
 * What it holds starts unknown, and is unknown again after a lost context (`reset`) and after Babylon's own brute force
 * reset, `wipeCaches(true)`: an unknown value equals nothing, so the next call is made. Bindings that wait outlive that
 * reset: they are made first, and the default vertex array's own, which can only be made while it is bound, goes on
 * waiting for its return. Vertex arrays other than the default one are recorded once and never compared. It stands as
 * functions of the context's own, below any measurement or follower put before it later (`webgl-call-timer.ts`,
 * `repeated-frames.ts`): those see the calls Babylon makes, and `skipped` says how many of them stopped here.
 */

type Gl = WebGL2RenderingContext;
/** The binding holds something this filter does not know. */
const UNKNOWN = Symbol("unknown");
type Held = WebGLBuffer | null | typeof UNKNOWN;

const ARRAY_BUFFER = 0x8892, ELEMENT_ARRAY_BUFFER = 0x8893, UNIFORM_BUFFER = 0x8A11, TRANSFORM_FEEDBACK_BUFFER = 0x8C8E;
/** The largest uniform buffer whose contents are compared, in floats: a Material's record, the Scene's and the lights' blocks. */
const COMPARED_FLOATS = 1024;

/** One attribute of the default vertex array. `on`: 1 enabled, 0 disabled, -1 unknown; an unknown pointer has no buffer to equal. */
interface Attribute { on: number; buffer: Held; integer: boolean; size: number; type: number; normalized: boolean; stride: number; offset: number }

export const GL_FILTERED_CALLS = [
  "viewport", "clearColor", "clearDepth", "clearStencil", "depthMask", "bindBuffer", "bufferSubData",
  "enableVertexAttribArray", "disableVertexAttribArray", "vertexAttribPointer",
] as const;
export type GlFilteredCall = (typeof GL_FILTERED_CALLS)[number];

export interface GlStateFilter {
  /** Off (`gpudebug glstate off`), every call is made as it comes. */
  setEnabled(enabled: boolean): void;
  /** Calls this filter was given and did not make, since it was installed. */
  readonly skipped: Readonly<Record<GlFilteredCall, number>>;
}

const filters = new WeakMap<object, GlStateFilter>();

/** The filter on `engine`'s context, or null where it has none. */
export function glStateFilter(engine: AbstractEngine): GlStateFilter | null {
  const gl = (engine as unknown as { _gl?: object })._gl;
  return gl ? filters.get(gl) ?? null : null;
}

/** Installs the filter on `engine`'s WebGL2 context, once; nothing on an Engine without one. */
export function filterGlState(engine: AbstractEngine): GlStateFilter | null {
  const { _gl: gl, webGLVersion } = engine as unknown as { _gl?: Gl; webGLVersion?: number };
  if (!gl || (webGLVersion ?? 0) < 2 || typeof gl.bindVertexArray !== "function") return null;
  const existing = filters.get(gl);
  if (existing) return existing;
  const filter = installGlStateFilter(gl);
  filters.set(gl, filter);
  const wipe = engine.wipeCaches;
  engine.wipeCaches = function (this: AbstractEngine, bruteForce?: boolean) {
    if (bruteForce) filter.reset(true);
    wipe.call(this, bruteForce);
  };
  // Capturing, so ahead of Babylon's own listener on the same canvas, which rebuilds with the restored context.
  const canvas = engine.getRenderingCanvas();
  const forget = () => filter.reset(false);
  canvas?.addEventListener?.("webglcontextrestored", forget, true);
  engine.onDisposeObservable.addOnce(() => canvas?.removeEventListener?.("webglcontextrestored", forget, true));
  return filter;
}

/** The filter over `gl` alone (exported for tests, which give it a context that records its state). */
export function installGlStateFilter(gl: Gl): GlStateFilter & { reset(keepPending: boolean): void } {
  const native = {
    viewport: gl.viewport.bind(gl), clearColor: gl.clearColor.bind(gl), clearDepth: gl.clearDepth.bind(gl), clearStencil: gl.clearStencil.bind(gl),
    depthMask: gl.depthMask.bind(gl), bindBuffer: gl.bindBuffer.bind(gl),
    bindVertexArray: gl.bindVertexArray.bind(gl), deleteVertexArray: gl.deleteVertexArray.bind(gl), deleteBuffer: gl.deleteBuffer.bind(gl),
    enableVertexAttribArray: gl.enableVertexAttribArray.bind(gl), disableVertexAttribArray: gl.disableVertexAttribArray.bind(gl),
    vertexAttribPointer: gl.vertexAttribPointer.bind(gl), vertexAttribIPointer: gl.vertexAttribIPointer.bind(gl),
    bindBufferBase: gl.bindBufferBase.bind(gl), bindBufferRange: gl.bindBufferRange.bind(gl),
    drawElements: gl.drawElements.bind(gl), drawElementsInstanced: gl.drawElementsInstanced.bind(gl), drawRangeElements: gl.drawRangeElements.bind(gl),
  };
  type Data = (target: number, a: unknown, b: unknown, c?: number, d?: number) => void;
  const bufferData = gl.bufferData.bind(gl) as unknown as Data, bufferSubData = gl.bufferSubData.bind(gl) as unknown as Data;
  const skipped = Object.fromEntries(GL_FILTERED_CALLS.map((name) => [name, 0])) as Record<GlFilteredCall, number>;
  let enabled = true;

  let viewX = NaN, viewY = NaN, viewWidth = NaN, viewHeight = NaN;
  let red = NaN, green = NaN, blue = NaN, alpha = NaN, depth = NaN, stencil = NaN;
  let mask: boolean | null = null;
  // What the caller bound last, and what the context holds.
  let array: Held = UNKNOWN, arrayHeld: Held = UNKNOWN;
  let element: Held = UNKNOWN, elementHeld: Held = UNKNOWN;
  let uniform: Held = UNKNOWN, uniformHeld: Held = UNKNOWN;
  /** The bound vertex array; the element array binding is part of it, and the default one's (null) is kept while another is bound. */
  let vertexArray: WebGLVertexArrayObject | null | typeof UNKNOWN = UNKNOWN;
  let defaultElement: Held = UNKNOWN, defaultElementHeld: Held = UNKNOWN;
  const attributes: Attribute[] = [];
  let contents = new WeakMap<WebGLBuffer, Float32Array>();

  const attribute = (index: number): Attribute => attributes[index] ??= { on: -1, buffer: UNKNOWN, integer: false, size: 0, type: 0, normalized: false, stride: 0, offset: 0 };
  const flushArray = () => { if (array !== arrayHeld) native.bindBuffer(ARRAY_BUFFER, (arrayHeld = array) as WebGLBuffer | null); };
  const flushElement = () => { if (element !== elementHeld) native.bindBuffer(ELEMENT_ARRAY_BUFFER, (elementHeld = element) as WebGLBuffer | null); };
  const flushUniform = () => { if (uniform !== uniformHeld) native.bindBuffer(UNIFORM_BUFFER, (uniformHeld = uniform) as WebGLBuffer | null); };
  const flush = () => { flushArray(); flushElement(); flushUniform(); };
  const flushTarget = (target: number) => {
    if (target === ARRAY_BUFFER) flushArray();
    else if (target === ELEMENT_ARRAY_BUFFER) flushElement();
    else if (target === UNIFORM_BUFFER) flushUniform();
  };
  const boundTo = (target: number): Held => target === ARRAY_BUFFER ? array : target === ELEMENT_ARRAY_BUFFER ? element : target === UNIFORM_BUFFER ? uniform : UNKNOWN;
  /** The contents of what is bound to `target` are no longer the ones held. */
  const forgetContents = (target: number) => {
    const buffer = boundTo(target);
    if (buffer === UNKNOWN) contents = new WeakMap();
    else if (buffer) contents.delete(buffer);
  };
  /** A binding that waited is replaced (`replaced`), and the new one is what the context holds already (`held`). */
  const unmade = (replaced: boolean, held: boolean) => { if (replaced) skipped.bindBuffer++; if (held) skipped.bindBuffer++; };
  const enterVertexArray = (next: WebGLVertexArrayObject | null) => {
    if (vertexArray === null) { defaultElement = element; defaultElementHeld = elementHeld; }
    vertexArray = next;
    if (next === null) { element = defaultElement; elementHeld = defaultElementHeld; }
    else element = elementHeld = UNKNOWN;
  };

  const own: Partial<Record<keyof Gl, unknown>> = {
    viewport(x: number, y: number, width: number, height: number) {
      if (enabled && x === viewX && y === viewY && width === viewWidth && height === viewHeight) { skipped.viewport++; return; }
      native.viewport(viewX = x, viewY = y, viewWidth = width, viewHeight = height);
    },
    clearColor(r: number, g: number, b: number, a: number) {
      if (enabled && r === red && g === green && b === blue && a === alpha) { skipped.clearColor++; return; }
      native.clearColor(red = r, green = g, blue = b, alpha = a);
    },
    clearDepth(value: number) {
      if (enabled && value === depth) { skipped.clearDepth++; return; }
      native.clearDepth(depth = value);
    },
    clearStencil(value: number) {
      if (enabled && value === stencil) { skipped.clearStencil++; return; }
      native.clearStencil(stencil = value);
    },
    depthMask(on: boolean) {
      if (enabled && on === mask) { skipped.depthMask++; return; }
      native.depthMask(mask = on);
    },

    bindBuffer(target: number, buffer: WebGLBuffer | null) {
      if (!enabled) {
        if (target === TRANSFORM_FEEDBACK_BUFFER) flush();
        // Off, one binding can still wait: the default vertex array's, from before the switch. This one replaces it.
        else if (target === ELEMENT_ARRAY_BUFFER) element = elementHeld = buffer;
      }
      else if (target === ARRAY_BUFFER) { unmade(array !== arrayHeld, buffer === arrayHeld); array = buffer; return; }
      else if (target === ELEMENT_ARRAY_BUFFER) { unmade(element !== elementHeld, buffer === elementHeld); element = buffer; return; }
      else if (target === UNIFORM_BUFFER) { unmade(uniform !== uniformHeld, buffer === uniformHeld); uniform = buffer; return; }
      // A buffer bound for transform feedback may be bound nowhere else, so its other bindings must have been replaced by now.
      else if (target === TRANSFORM_FEEDBACK_BUFFER) flush();
      native.bindBuffer(target, buffer);
    },
    bindBufferBase(target: number, index: number, buffer: WebGLBuffer | null) {
      if (target === UNIFORM_BUFFER) { unmade(uniform !== uniformHeld, false); uniform = uniformHeld = buffer; }
      else { flush(); if (buffer) contents.delete(buffer); }
      native.bindBufferBase(target, index, buffer);
    },
    bindBufferRange(target: number, index: number, buffer: WebGLBuffer | null, offset: number, size: number) {
      if (target === UNIFORM_BUFFER) { unmade(uniform !== uniformHeld, false); uniform = uniformHeld = buffer; }
      else { flush(); if (buffer) contents.delete(buffer); }
      native.bindBufferRange(target, index, buffer, offset, size);
    },
    bufferData(target: number, a: unknown, b: unknown, c?: number, d?: number) {
      flushTarget(target);
      forgetContents(target);
      if (arguments.length <= 3) bufferData(target, a, b); else bufferData(target, a, b, c, d);
    },
    bufferSubData(target: number, offset: number, data: unknown, c?: number, d?: number) {
      if (enabled && target === UNIFORM_BUFFER && offset === 0 && arguments.length === 3 && data instanceof Float32Array && data.length <= COMPARED_FLOATS &&
        uniform !== UNKNOWN && uniform !== null) {
        const last = contents.get(uniform);
        if (last && last.length === data.length) {
          let index = 0;
          while (index < data.length && last[index] === data[index]) index++;
          if (index === data.length) { skipped.bufferSubData++; return; }
          last.set(data);
        } else contents.set(uniform, data.slice());
        flushUniform();
        bufferSubData(target, offset, data);
        return;
      }
      flushTarget(target);
      forgetContents(target);
      if (arguments.length <= 3) bufferSubData(target, offset, data); else bufferSubData(target, offset, data, c, d);
    },
    deleteBuffer(buffer: WebGLBuffer | null) {
      flush();
      native.deleteBuffer(buffer);
      if (!buffer) return;
      // Deleting detaches it from the context's bindings and from the bound vertex array.
      if (array === buffer) array = arrayHeld = null;
      if (element === buffer) element = elementHeld = null;
      if (uniform === buffer) uniform = uniformHeld = null;
      for (const held of attributes) if (held?.buffer === buffer) held.buffer = UNKNOWN;
    },

    bindVertexArray(next: WebGLVertexArrayObject | null) {
      // The default vertex array's own pending binding waits for its return.
      if (vertexArray !== null) flushElement();
      native.bindVertexArray(next);
      enterVertexArray(next);
    },
    deleteVertexArray(deleted: WebGLVertexArrayObject | null) {
      if (deleted && deleted === vertexArray) enterVertexArray(null);
      native.deleteVertexArray(deleted);
    },
    enableVertexAttribArray(index: number) {
      if (vertexArray === null) {
        const held = attribute(index);
        if (enabled && held.on === 1) { skipped.enableVertexAttribArray++; return; }
        held.on = 1;
      }
      native.enableVertexAttribArray(index);
    },
    disableVertexAttribArray(index: number) {
      if (vertexArray === null) {
        const held = attribute(index);
        if (enabled && held.on === 0) { skipped.disableVertexAttribArray++; return; }
        held.on = 0;
      }
      native.disableVertexAttribArray(index);
    },
    vertexAttribPointer(index: number, size: number, type: number, normalized: boolean, stride: number, offset: number) {
      if (vertexArray === null) {
        const held = attribute(index);
        if (enabled && held.buffer !== UNKNOWN && held.buffer === array && !held.integer && held.size === size && held.type === type &&
          held.normalized === normalized && held.stride === stride && held.offset === offset) { skipped.vertexAttribPointer++; return; }
        held.buffer = array; held.integer = false; held.size = size; held.type = type;
        held.normalized = normalized; held.stride = stride; held.offset = offset;
      }
      flushArray();
      native.vertexAttribPointer(index, size, type, normalized, stride, offset);
    },
    vertexAttribIPointer(index: number, size: number, type: number, stride: number, offset: number) {
      if (vertexArray === null) attribute(index).buffer = UNKNOWN;
      flushArray();
      native.vertexAttribIPointer(index, size, type, stride, offset);
    },
    drawElements(mode: number, count: number, type: number, offset: number) {
      flushElement();
      native.drawElements(mode, count, type, offset);
    },
    drawElementsInstanced(mode: number, count: number, type: number, offset: number, instances: number) {
      flushElement();
      native.drawElementsInstanced(mode, count, type, offset, instances);
    },
    drawRangeElements(mode: number, start: number, end: number, count: number, type: number, offset: number) {
      flushElement();
      native.drawRangeElements(mode, start, end, count, type, offset);
    },
  };
  // The rest of what reads a buffer binding, none of it in an ordinary frame's draws.
  for (const name of ["copyBufferSubData", "getBufferSubData", "getBufferParameter", "getParameter", "isBuffer",
    "beginTransformFeedback", "resumeTransformFeedback", "bindTransformFeedback"] as const) {
    if (typeof gl[name] !== "function") continue;
    const call = (gl[name] as (...args: unknown[]) => unknown).bind(gl);
    own[name] = (...args: unknown[]) => {
      flush();
      if (name === "copyBufferSubData") contents = new WeakMap();
      return call(...args);
    };
  }
  Object.assign(gl, own);

  return {
    skipped,
    setEnabled(next) {
      if (next === enabled) return;
      flush();
      enabled = next;
      // Off, bindings go past what is held here, so nothing of it stands.
      forgetHeld();
    },
    /** Everything is unknown from now on; `keepPending` first makes the bindings that still wait (a lost context has none). */
    reset(keepPending) {
      if (!keepPending) return forget();
      flush();
      forgetHeld();
    },
  };

  /**
   * Forgets what the context holds while its bindings stand. A vertex array other than the default one stays the bound
   * one, as nothing is held about it, and a binding of the default one that waits for its return goes on waiting: it can
   * only be made there.
   */
  function forgetHeld(): void {
    const bound = vertexArray;
    const waiting = defaultElement !== defaultElementHeld ? defaultElement : UNKNOWN;
    forget();
    if (bound === null || bound === UNKNOWN) return;
    vertexArray = bound;
    defaultElement = waiting;
  }

  function forget(): void {
    viewX = red = depth = stencil = NaN;
    mask = null;
    array = arrayHeld = element = elementHeld = uniform = uniformHeld = defaultElement = defaultElementHeld = UNKNOWN;
    vertexArray = UNKNOWN;
    attributes.length = 0;
    contents = new WeakMap();
  }
}
