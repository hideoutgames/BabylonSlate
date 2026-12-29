import { afterEach, expect, it } from "vitest";
import { WebGLPipelineContext } from "@babylonjs/core/Engines/WebGL/webGLPipelineContext";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Engine } from "@babylonjs/core/Engines/engine";
import { keepUniformValues, setKeptUniformValues } from "./kept-uniform-values";

afterEach(() => setKeptUniformValues(true));

/** A program with the uniforms `world` and `planes`, and what it was sent. */
function program() {
  keepUniformValues();
  const sent: string[] = [];
  const context = new WebGLPipelineContext();
  const send = (kind: string) => (uniform: unknown, values: ArrayLike<number>) => { sent.push(`${kind} ${Array.from(values).join(",")}`); return !!uniform; };
  context.engine = { setMatrices: send("matrix"), setArray4: send("array"), setFloat4: (_uniform: unknown, ...values: number[]) => { sent.push(`vector ${values.join(",")}`); return true; } } as unknown as Engine;
  (context as unknown as { _uniforms: Record<string, unknown> })._uniforms = { world: {}, planes: {} };
  return { context, take: () => sent.splice(0).length };
}

it("sends a matrix again only when its values changed, in place, through another object or back", () => {
  const { context, take } = program();
  const matrix = Matrix.Translation(1, 2, 3);
  context.setMatrix("world", matrix);
  expect(take()).toBe(1);
  context.setMatrix("world", Matrix.Translation(1, 2, 3));
  matrix.copyFrom(Matrix.Translation(1, 2, 3));
  context.setMatrix("world", matrix);
  expect(take()).toBe(0);
  matrix.setTranslationFromFloats(1, 2, 4);
  context.setMatrix("world", matrix);
  context.setMatrix("world", Matrix.Translation(1, 2, 3));
  expect(take()).toBe(2);
});

it("sends a matrix whose uniform something else wrote since", () => {
  const { context, take } = program();
  context.setMatrix("world", Matrix.Identity());
  context.setMatrices("world", new Float32Array(16));
  take();
  context.setMatrix("world", Matrix.Identity());
  expect(take()).toBe(1);
});

it("sends a vector array again only when a value or its length changed, and after a write of another kind", () => {
  const { context, take } = program();
  const values = [1, 2, 3, 4];
  context.setArray4("planes", values);
  context.setArray4("planes", [...values]);
  expect(take()).toBe(1);
  values[2] = 9;
  context.setArray4("planes", values);
  context.setArray4("planes", [...values, 5, 6, 7, 8]);
  expect(take()).toBe(2);
  context.setFloat4("planes", 0, 0, 0, 0);
  context.setArray4("planes", values);
  expect(take()).toBe(2);
  context.setFloat4("planes", 1, 2, 9, 5);
  context.setArray4("planes", values);
  expect(take()).toBe(2);
});

it("sends everything while switched off, and compares with what was sent meanwhile once on again", () => {
  const { context, take } = program();
  context.setMatrix("world", Matrix.Identity());
  setKeptUniformValues(false);
  context.setMatrix("world", Matrix.Identity());
  context.setMatrix("world", Matrix.Translation(1, 0, 0));
  expect(take()).toBe(3);
  setKeptUniformValues(true);
  context.setMatrix("world", Matrix.Translation(1, 0, 0));
  expect(take()).toBe(0);
  context.setMatrix("world", Matrix.Identity());
  expect(take()).toBe(1);
});

it("keeps no values for a vector the program does not have, and sends one it has as before", () => {
  const { context, take } = program();
  const cache = (context as unknown as { _valueCache: Record<string, unknown> })._valueCache;
  for (const set of [() => context.setFloat2("gone", 1, 2), () => context.setFloat3("gone", 1, 2, 3), () => context.setFloat4("gone", 1, 2, 3, 4), () => context.setInt4("gone", 1, 2, 3, 4)]) set();
  expect(take()).toBe(0);
  expect(cache.gone).toBeUndefined();
  context.setFloat4("world", 1, 2, 3, 4);
  context.setFloat4("world", 1, 2, 3, 4);
  context.setFloat4("world", 1, 2, 3, 5);
  expect(take()).toBe(2);
  expect(cache.world).toEqual([1, 2, 3, 5]);
});
