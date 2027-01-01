import { expect, it } from "vitest";
import { celFunctions } from "./cel-shader";
import { HAPTIC_LIGHTING_FUNCTIONS_GLSL } from "./haptic-lighting-shader";

/** The body of the function whose header starts with `header`, up to the closing brace of its own line. */
function body(source: string, header: string): string {
  const from = source.indexOf(header);
  expect(from, header).toBeGreaterThanOrEqual(0);
  const to = source.indexOf("\n}", from);
  return source.slice(from, to);
}

const calls = (text: string, name: string) => text.split(`${name}(`).length - 1;

// The source text is the contract here: Direct3D's shader compiler inlines every call, and each inlined copy of the
// shadow filter adds over a second to a lit program's link, so a lit surface's light function looks shadows up from
// one call site (its one loop over the sun's cascades and the cluster's point and spot lights).
it.each([
  ["GLSL PBR", HAPTIC_LIGHTING_FUNCTIONS_GLSL, "void hapticDirectLights("],
  ["GLSL CEL", HAPTIC_LIGHTING_FUNCTIONS_GLSL, "vec3 hapticCelLighting("],
])("a lit surface's light function looks shadows up from one call site: %s", (_name, source, header) => {
  const lights = body(source, header);
  expect(calls(lights, "hapticShadow")).toBe(1);
  // The helpers that each hold a lookup of their own are for other shaders (volumetric lighting).
  expect(calls(lights, "hapticSunShadowFactor") + calls(lights, "hapticPointShadow")).toBe(0);
  // Every light kind is still summed: the sun's lights, then the cluster's points and spots, then the rect lights.
  for (const part of ["hapticDirectional[", "hapticPoint[", "hapticSpot[", "hapticRect["]) expect(lights, part).toContain(part);
});

// GLSL ES 3.00 leaves derivatives undefined in non-uniform control flow, and the light loops branch per fragment
// (`break`, `continue`): only the light functions' first lines, before their loops, take the position's derivatives and
// (`hapticReadSurface`) the vertex normal's, and
// CEL's anti-aliased thresholds (its only other derivatives) run after its loops on the summed light.
it("takes derivatives only where control flow is uniform", () => {
  const derivatives = /\b(dFdx|dFdy|fwidth)\(/g;
  const prologue = "vec3 dPdx = dFdx(P);\n  vec3 dPdy = dFdy(P);";
  expect(HAPTIC_LIGHTING_FUNCTIONS_GLSL.split(prologue).length - 1).toBe(2);
  const surface = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "void hapticReadSurface(");
  expect(HAPTIC_LIGHTING_FUNCTIONS_GLSL.split(prologue).join("").replace(surface, "").match(derivatives)).toBeNull();
  for (const header of ["void hapticDirectLights(", "vec3 hapticCelLighting("]) {
    const lights = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, header);
    expect(lights.indexOf(prologue), header).toBeLessThan(lights.indexOf("for ("));
    expect(calls(lights, "hapticReadSurface"), header).toBe(1);
    expect(lights.indexOf("hapticReadSurface("), header).toBeLessThan(lights.indexOf("for ("));
  }
  const cel = celFunctions();
  const thresholds = ["float hapticCelStep(", "float hapticCelEdge("].map((header) => body(cel, header));
  expect(thresholds.reduce((rest, threshold) => rest.replace(threshold, ""), cel).match(derivatives)).toBeNull();
  const lights = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "vec3 hapticCelLighting(");
  const loops = lights.slice(lights.indexOf("for ("), lights.indexOf("// After the loop"));
  expect(loops.length).toBeGreaterThan(0);
  for (const threshold of ["hapticCelStep", "hapticCelEdge", "hapticCelBand"]) expect(calls(loops, threshold), threshold).toBe(0);
});

// A slanted edge that enters the widened filter's box between the taps read first would be missed, and its pixel drawn
// wholly lit or wholly shadowed.
it("reads a cascade's widened filter's taps like a chessboard first, then the others, each once", () => {
  const loop = /for \(int j = 0; j < 8; j\+\+\) \{[\s\S]*?int row = ([^;]+);[\s\S]*?bool odd = ([^;]+);\s*vec2 across = odd \? x\.yw : x\.xz;/.exec(body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "float hapticShadow(float index"));
  expect(loop).not.toBeNull();
  const row = new Function("j", `return ${loop![1]}`) as (j: number) => number, odd = new Function("j", `return ${loop![2]}`) as (j: number) => boolean;
  const cells = (from: number, to: number) => {
    const rows = Array.from({ length: 4 }, () => [".", ".", ".", "."]);
    for (let j = from; j < to; j++) for (const column of odd(j) ? [1, 3] : [0, 2]) rows[row(j)]![column] = "X";
    return rows.map((cell) => cell.join(""));
  };
  expect(cells(0, 4)).toEqual(["X.X.", ".X.X", "X.X.", ".X.X"]);
  expect(cells(4, 8)).toEqual([".X.X", "X.X.", ".X.X", "X.X."]);
});

// The same for a widened filter's nine taps: a thin shadow between the corners would be missed without the middle.
it("reads the corners and the middle of a widened filter's nine taps first, then the others, each once", () => {
  const shader = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "float hapticShadow(float index");
  const nine = shader.slice(shader.indexOf("if (nine) {"), shader.indexOf("} else {", shader.indexOf("if (nine) {")));
  const [first, rest] = nine.split("if (agreed > 0.0 && agreed < 5.0) {");
  const cells = (text: string) => {
    const rows = Array.from({ length: 3 }, () => [0, 0, 0]);
    for (const [, column, row] of text.matchAll(/hapticAtlasTap\(vec2\(x\.([xyz]), y\.([xyz])\)/g)) rows["xyz".indexOf(row!)]!["xyz".indexOf(column!)]! += 1;
    return rows;
  };
  expect(cells(first!)).toEqual([[1, 0, 1], [0, 1, 0], [1, 0, 1]]);
  expect(cells(rest!)).toEqual([[0, 1, 0], [1, 0, 1], [0, 1, 0]]);
});
