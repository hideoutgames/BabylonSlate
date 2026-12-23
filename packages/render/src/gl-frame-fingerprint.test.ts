import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { describe, expect, it } from "vitest";
import { recordFrame } from "./gl-frame-fingerprint";

/** A context as a browser gives one: methods and an accessor on the prototype that read the context's own slots. */
class FakeContext {
  readonly calls: string[] = [];
  #width = 640;
  readonly #blocks: unknown[] = [];
  readonly TEXTURE_2D = 0x0de1;
  get drawingBufferWidth() { return this.#width; }
  uniform4f(...values: unknown[]) { this.#note("uniform4f", values); }
  uniform1f(...values: unknown[]) { this.#note("uniform1f", values); }
  bufferSubData(...values: unknown[]) { this.#note("bufferSubData", values); }
  bindTexture(...values: unknown[]) { this.#note("bindTexture", values); }
  drawElements(...values: unknown[]) { this.#note("drawElements", values); }
  texSubImage2D(...values: unknown[]) { this.#note("texSubImage2D", values); }
  fenceSync(...values: unknown[]) { this.#note("fenceSync", values); return {}; }
  getError() { this.#note("getError", []); return 0; }
  bindBufferBase(...values: unknown[]) { this.#blocks[values[1] as number] = values[2]; this.#note("bindBufferBase", values); }
  bindBufferRange(...values: unknown[]) { this.#note("bindBufferRange", values); }
  getIndexedParameter(kind: number, index: number) { return kind === 0x8a28 ? this.#blocks[index] ?? null : 0; }
  createBuffer() { this.#note("createBuffer", []); return {}; }
  #note(name: string, values: unknown[]) { this.calls.push(`${name}:${values.length}`); }
}

type Gl = FakeContext;

function harness() {
  const context = new FakeContext();
  const engine = { _gl: context as Gl, webGLVersion: 2, wipeCaches: () => {} };
  const record = (draw: (gl: Gl) => void) => {
    const end = recordFrame(engine as unknown as AbstractEngine)!;
    draw(engine._gl);
    return end();
  };
  return { context, engine, record };
}

const texture = {}, other = {};
const frame = (gl: Gl) => {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform4f(null, 0.25, 1, -3, 0.1);
  gl.bufferSubData(34962, 0, new Float32Array([1, 2, 3]));
  gl.drawElements(4, 36, 5123, 0);
};

describe("GL frame fingerprint", () => {
  it("is the same for two frames that make the same calls, which all reach the context", () => {
    const { context, engine, record } = harness();
    const first = record(frame);
    expect(first).not.toBeNull();
    expect(record(frame)).toBe(first);
    expect(context.calls).toEqual(Array(2).fill(["bindTexture:2", "uniform4f:5", "bufferSubData:3", "drawElements:4"]).flat());
    expect(engine._gl).toBe(context);
  });

  it.each([
    ["a uniform's value", (gl: Gl) => { gl.uniform1f(null, 0.5); }, (gl: Gl) => { gl.uniform1f(null, 0.5000000001); }],
    ["the bytes of an upload", (gl: Gl) => { gl.bufferSubData(1, 0, new Float32Array([1, 2])); }, (gl: Gl) => { gl.bufferSubData(1, 0, new Float32Array([1, 2.0001])); }],
    ["the last byte of an unaligned upload", (gl: Gl) => { gl.bufferSubData(1, 0, new Uint8Array([1, 2, 3, 4, 5])); }, (gl: Gl) => { gl.bufferSubData(1, 0, new Uint8Array([1, 2, 3, 4, 6])); }],
    ["the texture a draw samples", (gl: Gl) => { gl.bindTexture(1, texture); gl.drawElements(4, 3, 1, 0); }, (gl: Gl) => { gl.bindTexture(1, other); gl.drawElements(4, 3, 1, 0); }],
    ["the uniform buffer a draw reads", (gl: Gl) => { gl.bindBufferBase(0x8a11, 1, texture); gl.drawElements(4, 3, 1, 0); }, (gl: Gl) => { gl.bindBufferBase(0x8a11, 1, other); gl.drawElements(4, 3, 1, 0); }],
    ["the range of it", (gl: Gl) => { gl.bindBufferRange(0x8a11, 1, texture, 0, 256); gl.drawElements(4, 3, 1, 0); }, (gl: Gl) => { gl.bindBufferRange(0x8a11, 1, texture, 256, 256); gl.drawElements(4, 3, 1, 0); }],
    ["the order of two calls", (gl: Gl) => { gl.uniform1f(null, 1); gl.uniform1f(null, 2); }, (gl: Gl) => { gl.uniform1f(null, 2); gl.uniform1f(null, 1); }],
    ["one more draw", (gl: Gl) => { gl.drawElements(4, 3, 1, 0); }, (gl: Gl) => { gl.drawElements(4, 3, 1, 0); gl.drawElements(4, 3, 1, 0); }],
    ["the sign of a zero", (gl: Gl) => { gl.uniform1f(null, 0); }, (gl: Gl) => { gl.uniform1f(null, -0); }],
  ])("differs by %s", (_what, a, b) => {
    const { record } = harness();
    expect(record(a)).not.toBe(record(b));
  });

  it("does not tell a bind already in place from one made again", () => {
    // The Engine leaves out a bind the unit or the binding point already has, by what drew before.
    const { record } = harness();
    const again = record((gl) => {
      gl.bindTexture(1, texture); gl.bindBufferBase(0x8a11, 0, other); gl.drawElements(4, 3, 1, 0);
      gl.bindTexture(1, texture); gl.bindBufferBase(0x8a11, 0, other); gl.drawElements(4, 3, 1, 0);
    });
    expect(record((gl) => {
      gl.bindTexture(1, texture); gl.bindBufferBase(0x8a11, 0, other); gl.drawElements(4, 3, 1, 0);
      gl.drawElements(4, 3, 1, 0);
    })).toBe(again);
  });

  it("reads what the frame before left bound at a uniform block", () => {
    const { context, record } = harness();
    const draw = (gl: Gl) => { gl.drawElements(4, 3, 1, 0); };
    const none = record(draw);
    context.bindBufferBase(0x8a11, 2, other);
    const left = record(draw);
    expect(left).not.toBe(none);
    expect(record((gl) => { gl.bindBufferBase(0x8a11, 2, other); draw(gl); })).toBe(left);
  });

  it("has none for a frame that steps GPU particles, which each frame moves on", () => {
    const { record } = harness();
    const TRANSFORM_FEEDBACK_BUFFER = 0x8c8e;
    expect(record((gl) => { gl.bindBufferBase(TRANSFORM_FEEDBACK_BUFFER, 0, other); gl.drawElements(4, 3, 1, 0); })).toBeNull();
  });

  it("leaves out fences and queries, which every frame makes anew", () => {
    const { record } = harness();
    const plain = record(frame);
    expect(record((gl) => { frame(gl); gl.fenceSync(1, 0); gl.getError(); })).toBe(plain);
  });

  it("has none for a frame that makes a GPU object or uploads an image", () => {
    const { record } = harness();
    expect(record((gl) => { frame(gl); gl.createBuffer(); })).toBeNull();
    class ImageBitmap {}
    expect(record((gl) => { gl.texSubImage2D(1, 0, 0, 0, 1, 1, new ImageBitmap()); })).toBeNull();
    expect(record(frame)).not.toBeNull();
  });

  it("reads the context's own slots through the stand-in", () => {
    const { record } = harness();
    let width = 0;
    record((gl) => { width = gl.drawingBufferWidth; });
    expect(width).toBe(640);
  });

  it("records nothing without a WebGL2 context, and keeps a context restored meanwhile", () => {
    expect(recordFrame({ webGLVersion: 0 } as unknown as AbstractEngine)).toBeNull();
    const { engine } = harness();
    const end = recordFrame(engine as unknown as AbstractEngine)!;
    const restored = new FakeContext();
    engine._gl = restored;
    end();
    expect(engine._gl).toBe(restored);
  });
});
