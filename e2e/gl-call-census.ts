import type { Page } from "@playwright/test";

/** One WebGL call name over the counted frames, per frame. `repeated` left the context's state exactly as it was. */
export interface GlCallRow { calls: number; repeated: number }
export interface GlCallCensus {
  frames: number;
  callsPerFrame: number;
  repeatedPerFrame: number;
  drawsPerFrame: number;
  /** The fewest and the most calls one frame made. */
  range: [number, number];
  byName: Record<string, GlCallRow>;
  /** With `stacks`: who made the calls of each sampled name, by the nearest named callers, most calls first. */
  callers?: Record<string, { stack: string; calls: number; repeated: number }[]>;
}

/**
 * Has every call that reaches a WebGL2 context pass one hook, which `glCallCensus` sets while it counts: below whatever
 * the engine puts on the context itself, so a call the engine keeps from WebGL is not counted. It slows every call, so
 * read times on a page without it. Call it before the page loads.
 */
export const hookGlCalls = (page: Page): Promise<unknown> => page.addInitScript(() => {
  const prototype = WebGL2RenderingContext.prototype as unknown as Record<string, unknown>;
  const host = globalThis as unknown as { __glCall?: (name: string, args: unknown[]) => void };
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const original = Object.getOwnPropertyDescriptor(prototype, name)!.value as unknown;
    if (name === "constructor" || typeof original !== "function") continue;
    prototype[name] = function (this: unknown, ...args: unknown[]) {
      host.__glCall?.(name, args);
      return (original as (...args: unknown[]) => unknown).apply(this, args);
    };
  }
});

/**
 * Counts every call Play's frames make on the WebGL context, by name, and how many of them repeat what the context
 * already holds (on a page that `hookGlCalls` prepared): a shadow copy of the state (bindings, capabilities, uniforms per location, buffer contents) is kept
 * beside the real one from the first counted call on, so a first setting is never taken for a repeat. A frame runs from
 * one Engine frame's end to the next, which keeps the calls made outside the Engine's frame. `stacks` names the calls
 * whose callers are wanted, which is slow: read counts from a run without it.
 */
export const glCallCensus = (page: Page, frames: number, stacks: string[] = []): Promise<GlCallCensus> => page.evaluate(async ({ frames, stacks }) => {
  type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
  type Host = { __hapticPlayTest: { measuredScene(): { getEngine(): unknown } | null } };
  const engine = (globalThis as unknown as Host).__hapticPlayTest.measuredScene()!.getEngine() as {
    onEndFrameObservable: Observable;
  };
  const same = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    const list = (value: unknown): value is ArrayLike<number> => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
    if (!list(a) || !list(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) if (!Object.is(a[index], b[index])) return false;
    return true;
  };
  const copy = (value: unknown): unknown => ArrayBuffer.isView(value) && !(value instanceof DataView) ? (value as Float32Array).slice() : Array.isArray(value) ? value.slice() : value;
  const ids = new WeakMap<object, number>();
  let nextId = 1;
  const id = (value: unknown): string => {
    if (value === null || typeof value !== "object") return String(value);
    let known = ids.get(value);
    if (!known) ids.set(value, known = nextId++);
    return `#${known}`;
  };
  const held = new Map<string, unknown[]>();
  const uniforms = new WeakMap<object, unknown[]>();
  const contents = new WeakMap<object, Map<string, Uint8Array>>();
  const bound = new Map<string, unknown>();
  let unit = -1, vertexArray: unknown = null;
  /** Whether setting `key` to `values` changes nothing. */
  const repeats = (key: string, values: unknown[]): boolean => {
    const last = held.get(key);
    if (last && last.length === values.length && last.every((value, index) => same(value, values[index]))) return true;
    held.set(key, values.map(copy));
    return false;
  };
  const bytes = (data: unknown, offset = 0, length = 0): Uint8Array | null => {
    if (ArrayBuffer.isView(data)) {
      const size = (data as Float32Array).BYTES_PER_ELEMENT ?? 1;
      const start = data.byteOffset + offset * size;
      return new Uint8Array(data.buffer, start, length ? length * size : data.byteOffset + data.byteLength - start);
    }
    return data instanceof ArrayBuffer ? new Uint8Array(data) : null;
  };
  const forget = (prefix: string) => { for (const key of held.keys()) if (key.startsWith(prefix)) held.delete(key); };
  const isRepeat = (name: string, args: unknown[]): boolean => {
    if (/^uniform\d|^uniformMatrix/.test(name)) {
      const location = args[0] as object | null;
      if (!location) return true;
      const last = uniforms.get(location), values = [name, ...args.slice(1)];
      if (last && last.length === values.length && last.every((value, index) => same(value, values[index]))) return true;
      uniforms.set(location, values.map(copy));
      return false;
    }
    switch (name) {
      case "useProgram": return repeats("program", args);
      case "activeTexture": unit = args[0] as number; return repeats("unit", args);
      case "bindTexture": return repeats(`texture ${unit} ${args[0] as number}`, [args[1]]);
      case "bindSampler": return repeats(`sampler ${args[0] as number}`, [args[1]]);
      case "bindVertexArray": vertexArray = args[0]; return repeats("vao", args);
      case "bindBuffer": {
        const target = args[0] as number;
        bound.set(String(target), args[1]);
        return repeats(target === 0x8893 ? `buffer ${target} ${id(vertexArray)}` : `buffer ${target}`, [args[1]]);
      }
      case "bindBufferBase": case "bindBufferRange":
        bound.set(String(args[0]), args[2]);
        held.set(`buffer ${args[0] as number}`, [args[2]]);
        return repeats(`base ${args[0] as number} ${args[1] as number}`, args.slice(2));
      case "bindFramebuffer": {
        if (args[0] === 0x8D40) {
          const read = repeats("framebuffer 36008", [args[1]]), draw = repeats("framebuffer 36009", [args[1]]);
          return read && draw;
        }
        return repeats(`framebuffer ${args[0] as number}`, [args[1]]);
      }
      case "enable": case "disable": return repeats(`capability ${args[0] as number}`, [name]);
      case "uniformBlockBinding": return repeats(`block ${id(args[0])} ${args[1] as number}`, [args[2]]);
      case "pixelStorei": return repeats(`pixel ${args[0] as number}`, [args[1]]);
      case "drawBuffers": return repeats(`drawBuffers ${id(held.get("framebuffer 36009")?.[0] ?? null)}`, args);
      case "vertexAttribPointer": case "vertexAttribIPointer":
        return repeats(`attribute ${id(vertexArray)} ${args[0] as number}`, [name, bound.get("34962"), ...args.slice(1)]);
      case "vertexAttribDivisor": return repeats(`divisor ${id(vertexArray)} ${args[0] as number}`, [args[1]]);
      case "enableVertexAttribArray": case "disableVertexAttribArray": return repeats(`attributeOn ${id(vertexArray)} ${args[0] as number}`, [name]);
      case "texParameteri": case "texParameterf": return repeats(`parameter ${id(held.get(`texture ${unit} ${args[0] as number}`)?.[0] ?? null)} ${args[1] as number}`, [args[2]]);
      case "deleteTexture": forget("texture "); return false;
      case "deleteFramebuffer": forget("framebuffer "); return false;
      case "bufferData": { const buffer = bound.get(String(args[0])); if (buffer) contents.delete(buffer); return false; }
      case "bufferSubData": {
        const buffer = bound.get(String(args[0])), data = bytes(args[2], args[3] as number | undefined, args[4] as number | undefined);
        if (!buffer || !data) return false;
        let ranges = contents.get(buffer);
        if (!ranges) contents.set(buffer, ranges = new Map());
        const key = `${args[1] as number} ${data.byteLength}`, last = ranges.get(key);
        const repeated = !!last && same(last, data);
        // Another range may overlap this one, so only the last writes of an identical set of ranges can be told apart.
        if (!repeated) { for (const other of [...ranges.keys()]) if (other !== key) ranges.delete(other); ranges.set(key, data.slice()); }
        return repeated;
      }
      case "viewport": case "scissor": case "colorMask": case "depthMask": case "depthFunc": case "cullFace": case "frontFace": case "blendColor":
      case "clearColor": case "clearDepth": case "clearStencil": case "polygonOffset": case "blendFunc": case "blendFuncSeparate": case "blendEquation": case "blendEquationSeparate":
      case "stencilFunc": case "stencilMask": case "stencilOp": case "stencilFuncSeparate": case "stencilMaskSeparate": case "stencilOpSeparate":
        return repeats(name, args);
      default: return false;
    }
  };
  const byName: Record<string, GlCallRow> = {}, wanted = new Set(stacks);
  const callers: Record<string, Record<string, GlCallRow>> = {};
  Error.stackTraceLimit = 14;
  let calls = 0, repeatedCalls = 0, draws = 0, inFrame = 0, counting = false, seen = 0;
  const range: [number, number] = [Infinity, 0];
  const host = globalThis as unknown as { __glCall?: (name: string, args: unknown[]) => void };
  host.__glCall = (name, args) => {
    const repeated = isRepeat(name, args);
    if (!counting) return;
    calls += 1; inFrame += 1;
    if (repeated) repeatedCalls += 1;
    if (/^draw(Arrays|Elements|Range)/.test(name)) draws += 1;
    const row = byName[name] ??= { calls: 0, repeated: 0 };
    row.calls += 1; if (repeated) row.repeated += 1;
    if (!wanted.has(name)) return;
    const stack = (new Error().stack ?? "").split("\n").slice(3).map((line) => line.trim().replace(/^at /, "").replace(/ ?\(?(?:https?|blob):.*$/, "").replace(/^(?:async |new )/, "") || "?").join(" < ");
    const entry = (callers[name] ??= {})[stack] ??= { calls: 0, repeated: 0 };
    entry.calls += 1; if (repeated) entry.repeated += 1;
  };
  await new Promise<void>((resolve) => {
    const end = engine.onEndFrameObservable.add(() => {
      if (counting) {
        // An Engine frame that drew nothing (another view's turn) belongs to the frame after it.
        if (inFrame < 50) return;
        seen += 1; range[0] = Math.min(range[0], inFrame); range[1] = Math.max(range[1], inFrame);
      } else { counting = true; return; }
      inFrame = 0;
      if (seen < frames) return;
      engine.onEndFrameObservable.remove(end);
      delete host.__glCall;
      resolve();
    });
  });
  const each = (value: number) => Math.round(value / seen * 100) / 100;
  return {
    frames: seen, callsPerFrame: each(calls), repeatedPerFrame: each(repeatedCalls), drawsPerFrame: each(draws), range,
    byName: Object.fromEntries(Object.entries(byName).sort((a, b) => b[1].calls - a[1].calls).map(([name, row]) => [name, { calls: each(row.calls), repeated: each(row.repeated) }])),
    ...(stacks.length ? { callers: Object.fromEntries(Object.entries(callers).map(([name, rows]) => [name, Object.entries(rows).map(([stack, row]) => ({ stack, calls: each(row.calls), repeated: each(row.repeated) })).sort((a, b) => b.calls - a.calls).slice(0, 60)])) } : {}),
  };
}, { frames, stacks });
