import { expect, test } from "@playwright/test";
import type { MaterialValueCase, runMaterialValuesProof } from "../apps/editor/src/testing/material-values-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** What a node gives for the literals on its pins. */
type Row = [label: string, graph: MaterialValueCase, expected: number[]];
const one = (type: string, pins: Record<string, number[]>, range: [number, number], pin = "out", mesh?: MaterialValueCase["mesh"]): MaterialValueCase =>
  ({ nodes: [["node", type, pins]], read: ["node", pin], range, mesh });
/** The same with a pin wired to a constant of its own width, so the node works on a vector. */
const wide = (type: string, pin: string, value: number[], pins: Record<string, number[]>, range: [number, number]): MaterialValueCase =>
  ({ nodes: [["value", `const.vec${value.length}`, { value }], ["node", type, pins]], wires: [["value", "out", "node", pin]], read: ["node", "out"], range });

const base = [0.2, 0.5, 0.8];
const blend = (mode: string, value: number, expected: (a: number, b: number) => number): Row => {
  const values = base.map((a) => expected(a, value));
  return [`${mode} of ${value}`, wide(`color.${mode}`, "base", base, { blend: [value] }, [Math.min(0, ...values), Math.max(1, ...values)]), values];
};

const ROWS: Row[] = [
  ["Logarithm (Base 10)", wide("math.log10", "value", [0.01, 1, 1000], {}, [-4, 4]), [-2, 0, 3]],
  ["Constant Bias Scale, as it starts", wide("math.biasScale", "value", [-1, 0, 1], {}, [0, 1]), [0, 0.5, 1]],
  ["Constant Bias Scale", wide("math.biasScale", "value", [1, 2, 3], { bias: [-1], scale: [0.25] }, [0, 1]), [0, 0.25, 0.5]],
  ...([[2, 1, 0.2], [1, 1, 0.5], [1.000005, 1, 0.5], [0, 1, 0.8]] as const).map(([a, b, expected]): Row =>
    [`If ${a} against ${b}`, one("logic.if", { a: [a], b: [b], greater: [0.2], equal: [0.5], less: [0.8] }, [0, 1]), [expected, expected, expected]]),
  ["If without A = B", one("logic.if", { a: [1], b: [1], greater: [0.2], less: [0.8] }, [0, 1]), [0.2, 0.2, 0.2]],
  ["If of colors", { nodes: [["yes", "const.vec3", { value: [0.1, 0.4, 0.9] }], ["node", "logic.if", { a: [1] }]], wires: [["yes", "out", "node", "greater"]], read: ["node", "out"], range: [0, 1] }, [0.1, 0.4, 0.9]],
  ["Append Vector, a Vector2 and a Float", { nodes: [["xy", "const.vec2", { value: [0.2, 0.4] }], ["node", "vector.append", { b: [0.9] }]], wires: [["xy", "out", "node", "a"]], read: ["node", "out"], range: [0, 1] }, [0.2, 0.4, 0.9]],
  ["Append Vector, a Float and a Vector2", { nodes: [["yz", "const.vec2", { value: [0.2, 0.4] }], ["node", "vector.append", { a: [0.9] }]], wires: [["yz", "out", "node", "b"]], read: ["node", "out"], range: [0, 1] }, [0.9, 0.2, 0.4]],
  ["Derive Normal Z", one("vector.deriveNormalZ", { xy: [0.6, -0.48] }, [-1, 1]), [0.6, -0.48, Math.sqrt(1 - 0.36 - 0.2304)]],
  ["Derive Normal Z past the edge", one("vector.deriveNormalZ", { xy: [1, 1] }, [-1, 1]), [1, 1, 0]],
  // A quarter turn about up takes +Z to +X, as cross(up, z) points, so the offset from (0, 0, 1) is (1, 0, -1).
  ["Rotate About Axis", one("vector.rotateAboutAxis", { axis: [0, 1, 0], angle: [90], position: [0, 5, 1] }, [-2, 2]), [1, 0, -1]],
  ["Rotate About Axis round a pivot", one("vector.rotateAboutAxis", { axis: [0, 0, 1], angle: [180], pivot: [1, 0, 0], position: [2, 0, 7] }, [-4, 4]), [-2, 0, 0]],
  ["Rotate About Axis, a whole turn", one("vector.rotateAboutAxis", { angle: [360], position: [3, 2, 1] }, [-1, 1]), [0, 0, 0]],
  ...[0.25, 0.75].flatMap((value): Row[] => [
    blend("blendColorBurn", value, (a, b) => 1 - (1 - a) / b),
    blend("blendColorDodge", value, (a, b) => a / (1 - b)),
    blend("blendDifference", value, (a, b) => Math.abs(a - b)),
    blend("blendExclusion", value, (a, b) => a + b - 2 * a * b),
    blend("blendHardLight", value, (a, b) => b > 0.5 ? 1 - (1 - a) * (1 - 2 * (b - 0.5)) : a * 2 * b),
    blend("blendSoftLight", value, (a, b) => b > 0.5 ? 1 - (1 - a) * (1 - (b - 0.5)) : a * (b + 0.5)),
    blend("blendLinearBurn", value, (a, b) => a + b - 1),
    blend("blendLinearLight", value, (a, b) => b > 0.5 ? a + 2 * (b - 0.5) : a + 2 * b - 1),
    blend("blendPinLight", value, (a, b) => b > 0.5 ? Math.max(a, 2 * (b - 0.5)) : Math.min(a, 2 * b)),
  ]),
];

test("the maths, blend, color and object nodes give the values their pages say", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?test=1&materialValuesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __materialValuesProof?: unknown }).__materialValuesProof === "function");
  const read = await page.evaluate((cases) => (window as unknown as { __materialValuesProof: typeof runMaterialValuesProof }).__materialValuesProof(cases), ROWS.map(([, graph]) => graph));
  ROWS.forEach(([label, { range: [low, high] }, expected], index) => {
    // Eight bits a channel over the range, coarser toward its top, where the display's curve is steepest.
    const step = (high - low) * 0.012;
    expected.forEach((value, channel) => expect.soft(Math.abs(read[index]![channel]! - value), `${label}, channel ${channel}: ${read[index]} for ${expected}`).toBeLessThan(step));
  });
});
