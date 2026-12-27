import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { GL_FILTERED_CALLS, installGlStateFilter } from "./gl-state-filter";

const ARRAY = 0x8892, ELEMENT = 0x8893, UNIFORM = 0x8A11, FEEDBACK = 0x8C8E;

/**
 * A context that keeps the state the filter touches as WebGL2 defines it, and writes down, at each call that reads any
 * of it, everything that call would read. Two contexts given the same calls have the same `seen` exactly when no reader
 * could tell them apart.
 */
class RecordingContext {
  readonly seen: string[] = [];
  readonly made: string[] = [];
  private readonly bindings: Record<number, object | null> = { [ARRAY]: null, [UNIFORM]: null, [FEEDBACK]: null };
  private readonly contents = new Map<object, string>();
  private readonly names = new Map<object, string>();
  private readonly state: Record<string, unknown> = {};
  private readonly defaults = { element: null as object | null, attributes: [] as Array<{ on: boolean; pointer: string; buffer: object | null }> };
  private readonly arrays = new Map<object, RecordingContext["defaults"]>();
  private bound: object | null = null;

  name(object: object | null): string {
    if (!object) return "none";
    if (!this.names.has(object)) this.names.set(object, `object ${this.names.size}`);
    return this.names.get(object)!;
  }
  private get array() { return this.bound ? this.arrays.get(this.bound)! : this.defaults; }
  private note(call: string, ...args: unknown[]): void { this.made.push(`${call} ${args.map(String).join(" ")}`); }
  private read(call: string, ...what: unknown[]): void { this.seen.push(`${call}: ${what.join(", ")}`); }
  private get(target: number): object | null { return target === ELEMENT ? this.array.element : this.bindings[target] ?? null; }
  private attribute(index: number) { return this.array.attributes[index] ??= { on: false, pointer: "unset", buffer: null }; }

  viewport(...args: number[]) { this.note("viewport", ...args); this.state.viewport = args; }
  clearColor(...args: number[]) { this.note("clearColor", ...args); this.state.clearColor = args; }
  clearDepth(value: number) { this.note("clearDepth", value); this.state.clearDepth = value; }
  clearStencil(value: number) { this.note("clearStencil", value); this.state.clearStencil = value; }
  depthMask(value: boolean) { this.note("depthMask", value); this.state.depthMask = value; }
  bindBuffer(target: number, buffer: object | null) {
    this.note("bindBuffer", target, this.name(buffer));
    if (target === ELEMENT) this.array.element = buffer; else this.bindings[target] = buffer;
  }
  bindBufferBase(target: number, index: number, buffer: object | null) {
    this.note("bindBufferBase", target, index, this.name(buffer));
    this.bindings[target] = buffer;
    this.state[`base ${target} ${index}`] = this.name(buffer);
    if (target === FEEDBACK && buffer) this.read("feedback", ...[ARRAY, ELEMENT, UNIFORM].map((other) => this.get(other) === buffer));
  }
  bindBufferRange(target: number, index: number, buffer: object | null) { this.bindBufferBase(target, index, buffer); }
  bufferData(target: number, data: unknown) { this.write("bufferData", target, data); }
  bufferSubData(target: number, offset: number, data: unknown) { this.write("bufferSubData", target, data, offset); }
  private write(call: string, target: number, data: unknown, offset = 0) {
    const buffer = this.get(target), value = `${offset}:${ArrayBuffer.isView(data) ? (data as Float32Array).join(" ") : String(data)}`;
    this.note(call, target, value);
    if (buffer) this.contents.set(buffer, offset === 0 ? value : `${this.contents.get(buffer)}+${value}`);
  }
  deleteBuffer(buffer: object | null) {
    this.note("deleteBuffer", this.name(buffer));
    if (!buffer) return;
    for (const target of [ARRAY, UNIFORM, FEEDBACK]) if (this.bindings[target] === buffer) this.bindings[target] = null;
    if (this.array.element === buffer) this.array.element = null;
    for (const attribute of this.array.attributes) if (attribute?.buffer === buffer) attribute.buffer = null;
  }
  bindVertexArray(next: object | null) {
    this.note("bindVertexArray", this.name(next));
    if (next && !this.arrays.has(next)) this.arrays.set(next, { element: null, attributes: [] });
    this.bound = next;
  }
  /** A deleted array holds nothing any more. WebGL refuses to bind it again; here the same object bound again is a new array. */
  deleteVertexArray(deleted: object | null) {
    if (!deleted) return;
    this.arrays.delete(deleted);
    if (deleted === this.bound) this.bound = null;
  }
  enableVertexAttribArray(index: number) { this.note("enableVertexAttribArray", index); this.attribute(index).on = true; }
  disableVertexAttribArray(index: number) { this.note("disableVertexAttribArray", index); this.attribute(index).on = false; }
  vertexAttribPointer(index: number, ...layout: unknown[]) {
    this.note("vertexAttribPointer", index, ...layout);
    Object.assign(this.attribute(index), { pointer: layout.join(" "), buffer: this.bindings[ARRAY] });
  }
  vertexAttribIPointer(index: number, ...layout: unknown[]) {
    this.note("vertexAttribIPointer", index, ...layout);
    Object.assign(this.attribute(index), { pointer: `integer ${layout.join(" ")}`, buffer: this.bindings[ARRAY] });
  }
  private draw(call: string, indexed: boolean) {
    this.read(call, JSON.stringify(this.state), indexed ? this.content(this.array.element) : "",
      ...this.array.attributes.map((attribute) => attribute && `${attribute.on} ${attribute.pointer} ${this.content(attribute.buffer)}`),
      ...Object.keys(this.state).filter((key) => key.startsWith(`base ${UNIFORM}`)).map((key) => this.content([...this.names].find(([, name]) => name === this.state[key])?.[0] ?? null)));
  }
  private content(buffer: object | null) { return buffer ? `${this.name(buffer)} = ${this.contents.get(buffer)}` : "none"; }
  drawArrays() { this.draw("drawArrays", false); }
  drawElements() { this.draw("drawElements", true); }
  drawElementsInstanced() { this.draw("drawElementsInstanced", true); }
  drawRangeElements() { this.draw("drawRangeElements", true); }
  copyBufferSubData(from: number, to: number) {
    const source = this.get(from), target = this.get(to);
    if (source && target) this.contents.set(target, `copy of ${this.contents.get(source)}`);
  }
  getParameter() { this.read("getParameter", ...[ARRAY, ELEMENT, UNIFORM].map((target) => this.name(this.get(target)))); }
  beginTransformFeedback() { this.read("beginTransformFeedback", ...[ARRAY, ELEMENT, UNIFORM].map((target) => this.name(this.get(target)))); }
}
type Calls = Record<string, (...args: unknown[]) => void>;

/** `context` behind the filter, both callable by name. */
function filtered() {
  const context = new RecordingContext();
  const filter = installGlStateFilter(context as unknown as WebGL2RenderingContext);
  return { context, filter, calls: context as unknown as Calls };
}

describe("the WebGL state filter", () => {
  it("reads the same at every draw, upload, copy and query as the calls made one by one, whatever their order", async () => {
    // The same objects for both contexts, so their names agree.
    const buffers = [null, {}, {}, {}], arrays = [null, {}, {}];
    const buffer = fc.constantFrom(...buffers), index = fc.integer({ min: 0, max: 2 }), few = fc.constantFrom(0, 1, 2);
    const target = fc.constantFrom(ARRAY, ELEMENT, UNIFORM);
    const call = fc.oneof(
      { weight: 6, arbitrary: fc.tuple(fc.constant("bindBuffer"), target, buffer) },
      { weight: 1, arbitrary: fc.tuple(fc.constant("bindBuffer"), fc.constant(FEEDBACK), buffer) },
      { weight: 3, arbitrary: fc.tuple(fc.constant("bindVertexArray"), fc.constantFrom(...arrays)) },
      { weight: 1, arbitrary: fc.tuple(fc.constant("deleteVertexArray"), fc.constantFrom(...arrays)) },
      { weight: 2, arbitrary: fc.tuple(fc.constantFrom("bindBufferBase", "bindBufferRange"), fc.constantFrom(UNIFORM, FEEDBACK), few, buffer) },
      { weight: 2, arbitrary: fc.tuple(fc.constant("bufferData"), target, few) },
      { weight: 4, arbitrary: fc.tuple(fc.constant("bufferSubData"), target, fc.constantFrom(0, 0, 0, 4), few.map((value) => new Float32Array([value, 7]))) },
      { weight: 1, arbitrary: fc.tuple(fc.constant("deleteBuffer"), buffer) },
      { weight: 3, arbitrary: fc.tuple(fc.constantFrom("enableVertexAttribArray", "disableVertexAttribArray"), index) },
      { weight: 4, arbitrary: fc.tuple(fc.constant("vertexAttribPointer"), index, few, few, fc.boolean(), few, few) },
      { weight: 1, arbitrary: fc.tuple(fc.constant("vertexAttribIPointer"), index, few, few, few, few) },
      { weight: 2, arbitrary: fc.tuple(fc.constant("viewport"), few, few, few, few) },
      { weight: 2, arbitrary: fc.tuple(fc.constant("clearColor"), few, few, few, few) },
      { weight: 2, arbitrary: fc.tuple(fc.constantFrom("clearDepth", "clearStencil"), few) },
      { weight: 2, arbitrary: fc.tuple(fc.constant("depthMask"), fc.boolean()) },
      { weight: 1, arbitrary: fc.tuple(fc.constant("copyBufferSubData"), target, target) },
      { weight: 5, arbitrary: fc.tuple(fc.constantFrom("drawArrays", "drawElements", "drawElementsInstanced", "drawRangeElements", "getParameter", "beginTransformFeedback")) },
      { weight: 1, arbitrary: fc.tuple(fc.constantFrom("reset", "off", "on")) },
    );
    // Awaited: a property that fails rejects, and a rejection nobody waits for is not this test's failure.
    await fc.assert(fc.property(fc.array(call, { minLength: 5, maxLength: 120 }), (sequence) => {
      const plain = new RecordingContext(), { context, filter, calls } = filtered();
      for (const both of [plain, context]) for (const object of [...buffers, ...arrays]) both.name(object);
      for (const [name, ...args] of sequence as Array<[string, ...unknown[]]>) {
        if (name === "reset") (filter as unknown as { reset(keep: boolean): void }).reset(true);
        else if (name === "off" || name === "on") filter.setEnabled(name === "on");
        else { (plain as unknown as Calls)[name]!(...args); calls[name]!(...args); }
      }
      (plain as unknown as Calls).drawElements!();
      calls.drawElements!();
      expect(context.seen).toEqual(plain.seen);
      expect(context.made.length).toBeLessThanOrEqual(plain.made.length);
    }), { numRuns: 1500 });
  });

  it("makes a full-screen pass's calls once and none of them for the same pass again", () => {
    const { context, filter, calls } = filtered();
    const quad = {}, indices = {};
    const pass = () => {
      calls.viewport!(0, 0, 64, 64);
      calls.clearColor!(0, 0, 0, 1);
      calls.bindBuffer!(ARRAY, null);
      calls.bindBuffer!(ELEMENT, null);
      calls.disableVertexAttribArray!(1);
      calls.enableVertexAttribArray!(0);
      calls.bindBuffer!(ARRAY, quad);
      calls.vertexAttribPointer!(0, 2, 5126, false, 0, 0);
      calls.bindBuffer!(ELEMENT, indices);
      calls.drawElements!(4, 6, 5123, 0);
    };
    calls.bindVertexArray!(null);
    context.made.length = 0;
    pass();
    expect(context.made).toEqual([
      "viewport 0 0 64 64", "clearColor 0 0 0 1", "disableVertexAttribArray 1", "enableVertexAttribArray 0", `bindBuffer ${ARRAY} object 0`,
      "vertexAttribPointer 0 2 5126 false 0 0", `bindBuffer ${ELEMENT} object 1`,
    ]);
    const before = context.made.length, skipped = () => GL_FILTERED_CALLS.reduce((sum, name) => sum + filter.skipped[name], 0);
    const first = skipped();
    pass();
    expect(context.made.length).toBe(before);
    expect([first, skipped() - first]).toEqual([2, 9]);
  });

  it("uploads a uniform buffer again only when its contents changed, however they were changed", () => {
    const { context, calls } = filtered();
    const block = {}, values = new Float32Array([1, 2]);
    const upload = () => {
      context.made.length = 0;
      calls.bindBuffer!(UNIFORM, block);
      calls.bufferSubData!(UNIFORM, 0, values);
      calls.bindBuffer!(UNIFORM, null);
      return context.made.filter((call) => call.startsWith("bufferSubData")).length;
    };
    expect([upload(), upload()]).toEqual([1, 0]);
    values[1] = 3;
    expect([upload(), upload()]).toEqual([1, 0]);
    calls.bindBuffer!(UNIFORM, block);
    calls.bufferSubData!(UNIFORM, 4, new Float32Array([9]));
    expect([upload(), upload()]).toEqual([1, 0]);
    calls.bindBuffer!(ARRAY, block);
    calls.bufferData!(ARRAY, 8);
    expect(upload()).toBe(1);
  });

  it("makes the default vertex array's waiting binding on its return, through a reset or a switch off while another is bound", () => {
    for (const forget of ["reset", "off"] as const) {
      const { context, filter, calls } = filtered();
      const indices = {};
      calls.bindVertexArray!(null);
      calls.bindBuffer!(ELEMENT, indices);
      calls.bindVertexArray!({});
      if (forget === "reset") (filter as unknown as { reset(keep: boolean): void }).reset(true);
      else filter.setEnabled(false);
      calls.bindVertexArray!(null);
      context.made.length = 0;
      calls.drawElements!(4, 6, 5123, 0);
      expect(context.made).toEqual([`bindBuffer ${ELEMENT} ${context.name(indices)}`]);
    }
  });

  it("drops the binding that waited for a deleted vertex array, after a reset too", () => {
    const { context, filter, calls } = filtered();
    const deleted = {};
    calls.bindVertexArray!(deleted);
    (filter as unknown as { reset(keep: boolean): void }).reset(true);
    calls.bindBuffer!(ELEMENT, {});
    calls.deleteVertexArray!(deleted);
    context.made.length = 0;
    // The default vertex array is bound again, and nothing was bound to it.
    calls.drawElements!(4, 6, 5123, 0);
    expect(context.made).toEqual([]);
  });

  it("takes nothing for granted in a restored context", () => {
    const { context, filter, calls } = filtered();
    calls.viewport!(0, 0, 8, 8);
    calls.depthMask!(true);
    calls.bindBuffer!(ARRAY, {});
    context.made.length = 0;
    (filter as unknown as { reset(keep: boolean): void }).reset(false);
    calls.getParameter!();
    calls.viewport!(0, 0, 8, 8);
    calls.depthMask!(true);
    // The binding that waited belonged to the lost context.
    expect(context.made).toEqual(["viewport 0 0 8 8", "depthMask true"]);
  });
});
