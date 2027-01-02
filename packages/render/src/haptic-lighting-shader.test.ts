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

/** A GLSL expression of per-component arithmetic as JavaScript for component `i`: `names` are the vec4s, kept as arrays. */
function component(expression: string, i: number, names: string): string {
  const argumentsFrom = (text: string, open: number) => {
    const parts: string[] = [];
    let depth = 0, from = open + 1;
    for (let at = open; ; at++) {
      if (text[at] === "(") depth++;
      if (text[at] === ")" && --depth === 0) return { parts: [...parts, text.slice(from, at)], end: at + 1 };
      if (text[at] === "," && depth === 1) { parts.push(text.slice(from, at)); from = at + 1; }
    }
  };
  for (let call; (call = /\b(vec4|dot)\(/.exec(expression));) {
    const { parts, end } = argumentsFrom(expression, call.index + call[0].length - 1);
    const value = call[1] === "vec4" ? component(parts.length === 1 ? parts[0]! : parts[i]!, i, names)
      : [0, 1, 2, 3].map((k) => `(${component(parts[0]!, k, names)})*(${component(parts[1]!, k, names)})`).join("+");
    expression = `${expression.slice(0, call.index)}(${value})${expression.slice(end)}`;
  }
  return expression
    .replace(new RegExp(`(?<![.\\w])(${names})\\.([xyzw]{4})`, "g"), (_, name: string, swizzle: string) => `${name}[${"xyzw".indexOf(swizzle[i]!)}]`)
    .replace(new RegExp(`(?<![.\\w])(${names})\\.([xyzw])\\b`, "g"), (_, name: string, letter: string) => `${name}[${"xyzw".indexOf(letter)}]`)
    .replace(new RegExp(`(?<![.\\w])(${names})(?![\\w.[(])`, "g"), `$1[${i}]`)
    .replace(/hapticAtlasTap\(vec2\(([^()]*)\)/g, "tap($1");
}

/**
 * The light block's own text for a widened filter of nine taps, run on the CPU: `box` texels wide round `texels`, on a receiver
 * at `depth` that changes by `gradient` a texel, with what each tap reads from `tap(x, y, depth)`. Every statement of it works
 * on vec4s one component at a time, so it reads as JavaScript.
 */
function nineTaps(box: number, texels: { x: number; y: number }, depth: number, gradient: { x: number; y: number }, tap: (x: number, y: number, depth: number) => number): number {
  const shader = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "float hapticShadow(float index"), axis = body(HAPTIC_LIGHTING_FUNCTIONS_GLSL, "void hapticBoxAxis(");
  const from = shader.indexOf("bool nine ="), nine = shader.indexOf("if (nine) {"), names = "wx|wy|x|y|riseX|riseY|at|corners|near|one|other|weight|place";
  const code: string[] = [];
  const statements = (text: string) => {
    for (const raw of text.replaceAll(/\/\/.*$/gm, "").split(";")) {
      const line = raw.replaceAll(/\s+/g, " ").trim();
      if (!line || line === "}") continue;
      const axisCall = /^hapticBoxAxis\((.*), (w[xy]), ([xy])\)$/.exec(line), guard = /^(if \(.*?\)) \{ (.*)$/.exec(line);
      if (guard) { code.push(`${guard[1]} {`); statements(guard[2]!); continue; }
      if (axisCall) { code.push(`boxAxis(${axisCall[1]}, ${axisCall[2]}, ${axisCall[3]})`); continue; }
      const assignment = /^(vec4 |vec2 |float |bool )?(\w+) = (.*)$/.exec(line);
      if (!assignment) { if (/^vec4 [\w, ]+$/.test(line)) continue; throw new Error(`The widened filter has a statement this test cannot run: ${line}`); }
      const [, type, name, value] = assignment;
      if (type === "vec2 ") code.push(`var ${name} = { x: ${value!.replaceAll("texels", "texels.x")}, y: ${value!.replaceAll("texels", "texels.y")} }`);
      else if (new RegExp(`^(${names})$`).test(name!)) code.push(`${name} = [${[0, 1, 2, 3].map((i) => component(value!, i, names)).join(", ")}]`);
      else code.push(`${type ? "var " : ""}${name} = ${component(value!, 0, names)}`);
    }
  };
  statements(axis.slice(axis.indexOf("{") + 1));
  const axisCode = code.splice(0).join(";\n");
  statements(shader.slice(from, nine));
  const inner = shader.slice(nine + "if (nine) {".length, shader.indexOf("} else {", nine));
  const split = inner.indexOf("if (agreed > 0.0");
  statements(inner.slice(0, split));
  statements(inner.slice(split));
  const source = `var wx, wy, x, y, riseX, riseY, at, corners, lit, near, one, other, weight, place;
const { min, max, floor } = Math, fract = (v) => v - floor(v), clamp = (v, a, b) => min(max(v, a), b);
function boxAxis(first, middle, halfBox, weightOut, placeOut) { var near, one, other, weight, place;
${axisCode}
  for (let i = 0; i < 4; i++) { weightOut[i] = weight[i]; placeOut[i] = place[i]; } }
wx = []; wy = []; x = []; y = [];
${code.join(";\n").replaceAll("{;", "{")}
}
return lit;`;
  const tile = { x: 0, y: 0, z: 1000, w: 1 };
  return new Function("box", "texels", "depth", "gradient", "tap", "tile", "low", "high", "layer", "maximum", source)(
    box, texels, depth, gradient, (x: number, y: number, _layer: number, at: number) => tap(x, y, at), tile, { x: 1, y: 1 }, { x: 999, y: 999 }, 0, 1) as number;
}

// A wrong weight or place draws an edge that dips or stands in the wrong place, a wrong compare depth shadows of a slanted
// floor on itself. What is right is worked out here texel by texel, without the taps.
it("weighs a widened filter's nine taps by what the box covers of each texel, and compares each at the receiver's depth there", () => {
  // A fixed sequence of numbers from 0 to 1.
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const gradient = { x: 0.0021, y: -0.0034 }, rise = Math.abs(gradient.x) + Math.abs(gradient.y);
  let whole = 0;
  for (let round = 0; round < 200; round++) {
    const box = 3 + 2 * random(), texels = { x: 500 + random(), y: 500 + random() };
    const floor = (x: number, y: number) => 0.5 + gradient.x * (x + 0.5 - texels.x) + gradient.y * (y + 0.5 - texels.y);
    // A texel of the map holds the floor itself, which must not shadow it, or something a little more than a tap's own rise before it.
    const blocked = new Map<string, boolean>();
    const lit = (x: number, y: number) => {
      const key = `${x},${y}`;
      if (!blocked.has(key)) blocked.set(key, random() < 0.5);
      return !blocked.get(key)!;
    };
    const stored = (x: number, y: number) => lit(x, y) ? floor(x, y) + 1e-9 : floor(x, y) - rise * 1.001;
    let taps = 0;
    const tap = (x: number, y: number, depth: number) => {
      taps += 1;
      const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5), fx = x - 0.5 - x0, fy = y - 0.5 - y0;
      const compare = (column: number, row: number) => Number(depth <= stored(column, row));
      return (compare(x0, y0) * (1 - fx) + compare(x0 + 1, y0) * fx) * (1 - fy) + (compare(x0, y0 + 1) * (1 - fx) + compare(x0 + 1, y0 + 1) * fx) * fy;
    };
    const covers = (texel: number, middle: number) => Math.max(0, Math.min(texel + 1, middle + box / 2) - Math.max(texel, middle - box / 2));
    let expected = 0;
    for (let y = 490; y < 510; y++) for (let x = 490; x < 510; x++) expected += covers(x, texels.x) * covers(y, texels.y) * Number(lit(x, y)) / box ** 2;
    const drawn = nineTaps(box, texels, 0.5, gradient, tap);
    // Five taps that happen to agree decide for the rest.
    if (taps === 5) { expect(drawn).toBe(Math.round(drawn)); continue; }
    expect(taps).toBe(9);
    whole += 1;
    expect(drawn, `box ${box}, at ${texels.x}, ${texels.y}`).toBeCloseTo(expected, 6);
  }
  expect(whole).toBeGreaterThan(150);
});

// Between 5 and 7 texels the taps stand apart. Over every place within a texel an edge is then about as wide as the box on average.
it("stretches a widened filter's nine taps over a box of up to 7 texels", () => {
  for (const edge of [-2.5, -1, 0, 1, 2.5]) {
    let sum = 0;
    for (let step = 0; step < 100; step++) {
      const texels = { x: 500 + step / 100, y: 500.3 };
      // Lit left of the edge, which a bilinear tap sees half a texel to each side.
      sum += nineTaps(7, texels, 0.5, { x: 0, y: 0 }, (x) => Math.min(1, Math.max(0, texels.x + edge - x + 0.5))) / 100;
    }
    expect(Math.abs(sum - (edge / 7 + 0.5)), `edge at ${edge}`).toBeLessThan(0.08);
  }
});
