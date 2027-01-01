import { expect, test, type Page } from "@playwright/test";
import type { MaterialValueCase, runMaterialValuesProof } from "../apps/editor/src/testing/material-values-proof";
import { cellNoise, noise, simplexCurl, simplexGradient, simplexNoise, voronoiNoise } from "./noise-reference";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** What a node gives for the literals on its pins. */
type Row = [label: string, graph: MaterialValueCase, expected: number[]];
const one = (type: string, pins: Record<string, number[] | string>, range: [number, number], pin = "out", mesh?: MaterialValueCase["mesh"]): MaterialValueCase =>
  ({ nodes: [["node", type, pins]], read: ["node", pin], range, mesh });
/** The same with a pin wired to a constant of its own width, so the node works on a vector. */
const wide = (type: string, pin: string, value: number[], pins: Record<string, number[]>, range: [number, number]): MaterialValueCase =>
  ({ nodes: [["value", `const.vec${value.length}`, { value }], ["node", type, pins]], wires: [["value", "out", "node", pin]], read: ["node", "out"], range });

const base = [0.2, 0.5, 0.8];
const blend = (mode: string, value: number, expected: (a: number, b: number) => number): Row => {
  const values = base.map((a) => expected(a, value));
  return [`${mode} of ${value}`, wide(`color.${mode}`, "base", base, { blend: [value] }, [Math.min(0, ...values), Math.max(1, ...values)]), values];
};
/** The linear sRGB of a published point of the Planckian locus (CIE 1931 x, y), as bright as a black body is at `kelvin`. */
const glowing = (kelvin: number, x: number, y: number) => [[3.2404542, -1.5371385, -0.4985314], [-0.969266, 1.8760108, 0.041556], [0.0556434, -0.2040259, 1.0572252]]
  .map(([r, g, b]) => (r! * x / y + g! + b! * (1 - x - y) / y) * (0.0004 * kelvin) ** 4);
const turned = Math.PI / 6, across = Math.cos(turned), down = Math.sin(turned);
type Options = Omit<MaterialValueCase, "nodes" | "read" | "range">;
const transform = (kind: "Vector" | "Position", source: string, destination: string, value: number[], range: [number, number], options: Options = {}): MaterialValueCase =>
  ({ ...one(`space.transform${kind}`, { source, destination, value }, range), ...options });
/** How a vector in tangent space differs in the world from what Normal Map makes of it as a color: (0, 0, 0). */
const againstNormalMap = (options: Options): MaterialValueCase => {
  const bent = [0.48, -0.36, 0.8];
  return { nodes: [["map", "shading.normalMap", { packed: bent.map((value) => value / 2 + 0.5) }], ["own", "space.transformVector", { value: bent }], ["node", "math.subtract", {}]],
    wires: [["map", "normal", "node", "a"], ["own", "out", "node", "b"]], read: ["node", "out"], range: [-1, 1], ...options };
};
/** Out of a space and back into it: the vector as it was. */
const thereAndBack = (kind: "Vector" | "Position", space: string, options: Options): MaterialValueCase => ({
  nodes: [["into", `space.transform${kind}`, { source: "world", destination: space, value: [0.3, -0.5, 0.8] }], ["node", `space.transform${kind}`, { source: space, destination: "world" }]],
  wires: [["into", "out", "node", "value"]], read: ["node", "out"], range: [-1, 1], ...options,
});
/** A component turned a quarter about Z, scaled 2 by 3, whose own (2, -2, 0) stands at (10, 9, 0). */
const stands = { rotation: [0, 0, Math.PI / 2] as [number, number, number], scale: [2, 3, 1] as [number, number, number], position: [4, 5, 0] as [number, number, number] };
const TRANSFORMS: Row[] = [
  // Babylon's plane faces -Z with V growing upward, so the top of its image, where tangent Y points, lies below.
  ["Tangent X to World", transform("Vector", "tangent", "world", [1, 0, 0], [-1, 1], { mesh: { rotation: [0, 0, turned] } }), [across, down, 0]],
  ["Tangent Y to World", transform("Vector", "tangent", "world", [0, 1, 0], [-1, 1]), [0, -1, 0]],
  ["Tangent Z to World", transform("Vector", "tangent", "world", [0, 0, 1], [-1, 1], { mesh: { rotation: [turned, 0, 0] } }), [0, down, -across]],
  ["Tangent to World as Normal Map", againstNormalMap({ mesh: { rotation: [0.3, 0.4, 0.5] } }), [0, 0, 0]],
  ["Tangent to World as Normal Map, by stored tangents", againstNormalMap({ tangents: true, mesh: { rotation: [0.3, 0.4, 0.5] } }), [0, 0, 0]],
  ["Tangent to World as Normal Map, mirrored", againstNormalMap({ mesh: { scale: [-1, 1, 1], rotation: [0, 0, 0.5] } }), [0, 0, 0]],
  ["Tangent to World as Normal Map, mirrored, by stored tangents", againstNormalMap({ tangents: true, mesh: { scale: [-1, 1, 1], rotation: [0, 0, 0.5] } }), [0, 0, 0]],
  ["Tangent to World as Normal Map, from behind", againstNormalMap({ mesh: { rotation: [0, Math.PI, 0.5] } }), [0, 0, 0]],
  ["Tangent to World as Normal Map, from behind, by stored tangents", againstNormalMap({ tangents: true, mesh: { rotation: [0, Math.PI, 0.5] } }), [0, 0, 0]],
  ["Into tangent space and back", thereAndBack("Vector", "tangent", { mesh: { rotation: [0.3, 0.4, 0.5], scale: [3, 1, 2] } }), [0.3, -0.5, 0.8]],
  ["Into local space and back", thereAndBack("Vector", "local", { mesh: { rotation: [0.3, 0.4, 0.5], scale: [3, 1, 2] } }), [0.3, -0.5, 0.8]],
  ["A place into local space and back", thereAndBack("Position", "local", { mesh: { rotation: [0.3, 0.4, 0.5], scale: [3, 1, 2], position: [7, -2, 5] } }), [0.3, -0.5, 0.8]],
  ["A place into view space and back", thereAndBack("Position", "view", { roll: turned }), [0.3, -0.5, 0.8]],
  ["Local to World keeps the scale", transform("Vector", "local", "world", [1, 0, 0], [-2, 2], { mesh: { rotation: [0, 0, turned], scale: [2, 1, 1] } }), [2 * across, 2 * down, 0]],
  ["World to Local undoes the scale", transform("Vector", "world", "local", [1, 0, 0], [-2, 2], { mesh: { scale: [2, 1, 1] } }), [0.5, 0, 0]],
  ["Local to World of a Model", transform("Vector", "local", "world", [1, 0, 0], [-2, 2], { mesh: { rotation: [0, 0, turned], scale: [2, 1, 1] }, model: true }), [2 * across, 2 * down, 0]],
  ["World to Local of a flat component", transform("Vector", "world", "local", [1, 1, 1], [-1, 1], { mesh: { rotation: [0, 0, 0.4], scale: [1, 1, 0] }, model: true }), [0, 0, 0]],
  ["World to View", transform("Vector", "world", "view", [1, 0, 0], [-1, 1], { roll: turned }), [across, -down, 0]],
  ["View to World", transform("Vector", "view", "world", [1, 0, 0], [-1, 1], { roll: turned }), [across, down, 0]],
  ["A vector from World to World", transform("Vector", "world", "world", [0.2, 0.4, 0.6], [0, 1]), [0.2, 0.4, 0.6]],
  ["A vector that moves the surface too", transform("Vector", "local", "world", [1, 0, 0], [-2, 2], { offset: true, mesh: { rotation: [0, 0, turned] } }), [across, down, 0]],
  ["A tangent vector that moves the surface too", transform("Vector", "tangent", "world", [1, 0, 0], [-2, 2], { offset: true, tangents: true, mesh: { rotation: [0, 0, turned] } }), [across, down, 0]],
  // By two steps in one: tangent X is the component's X at length 1, which is half of its X here.
  ["Tangent to Local", transform("Vector", "tangent", "local", [1, 0, 0], [-1, 1], { mesh: stands }), [0.5, 0, 0]],
  ["Local to Tangent", transform("Vector", "local", "tangent", [1, 0, 0], [-4, 4], { mesh: stands }), [2, 0, 0]],
  ["Tangent to View", transform("Vector", "tangent", "view", [1, 0, 0], [-1, 1], { roll: turned }), [across, -down, 0]],
  ["Local to View", transform("Vector", "local", "view", [0, 1, 0], [-4, 4], { mesh: { scale: [1, 2, 1] }, roll: turned }), [2 * down, 2 * across, 0]],
  ["World place to Local", transform("Position", "world", "local", [10, 9, 0], [-4, 4], { mesh: stands }), [2, -2, 0]],
  ["World place to Local of a Model", transform("Position", "world", "local", [10, 9, 0], [-4, 4], { mesh: stands, model: true }), [2, -2, 0]],
  ["World place to Local of an instance", transform("Position", "world", "local", [10, 9, 0], [-4, 4], { mesh: stands, instance: true }), [2, -2, 0]],
  ["Local place to World", transform("Position", "local", "world", [2, -2, 0], [0, 12], { mesh: stands }), [10, 9, 0]],
  ["Local place to World of an instance", transform("Position", "local", "world", [2, -2, 0], [0, 12], { mesh: stands, instance: true }), [10, 9, 0]],
  // The camera stands 300 before the origin.
  ["World place to View", transform("Position", "world", "view", [10, 9, -295], [0, 12]), [10, 9, 5]],
  ["View place to Local", transform("Position", "view", "local", [10, 9, 300], [-4, 4], { mesh: stands }), [2, -2, 0]],
  ["Tangent Y to World on a Decal", transform("Vector", "tangent", "world", [0, 1, 0], [-1, 1], { decal: true }), [0, 1, 0]],
  ["Tangent Z to World on a Decal", transform("Vector", "tangent", "world", [0, 0, 1], [-1, 1], { decal: true }), [0, 0, -1]],
  ["Local to World on a Decal, without its size", transform("Vector", "local", "world", [0, 1, 0], [-1, 1], { decal: true }), [0, 0, -1]],
  ["World to View on a Decal", transform("Vector", "world", "view", [1, 0, 0], [-1, 1], { decal: true, roll: turned }), [across, -down, 0]],
  ["World place to Local on a Decal", transform("Position", "world", "local", [10, 9, 0], [-8, 8], { decal: true, mesh: { position: [4, 5, 0] } }), [6, 0, 4]],
];
/**
 * What the vertex stage makes of a transform: World Position Offset moves the plane by it, and the vertices that then
 * stand in the middle of the picture tell by how much, in their component's space. The pixel read lies 10/32 right of
 * the world's origin and as far above it.
 */
const PIXEL = 10 / 32;
const moved = (node: [type: string, pins: Record<string, number[] | string>], options: Options): MaterialValueCase =>
  ({ nodes: [["by", ...node], ["node", "input.vertexPosition"]], read: ["node", "position"], range: [-4, 4], moves: ["by", "out"], ...options });
const vertexTransform = (kind: string, source: string, destination: string, value: number[], options: Options) => moved([`space.transform${kind}`, { source, destination, value }], options);
/** Turned a quarter about Z and scaled 2 by 3: its X leads up by 2 and its Y left by 3, so world (x, y) is its (y / 2, -x / 3). */
const upright = { rotation: [0, 0, Math.PI / 2] as [number, number, number], scale: [2, 3, 1] as [number, number, number] };
const MOVES: Row[] = [
  ["Nothing moves it", vertexTransform("Vector", "world", "world", [0, 0, 0], { mesh: upright }), [PIXEL / 2, -PIXEL / 3, 0]],
  // Its X is (0, 2, 0) in the world.
  ["Local to World", vertexTransform("Vector", "local", "world", [1, 0, 0], { mesh: upright }), [(PIXEL - 2) / 2, -PIXEL / 3, 0]],
  ["Local to World of a Model", vertexTransform("Vector", "local", "world", [1, 0, 0], { mesh: upright, model: true }), [(PIXEL - 2) / 2, -PIXEL / 3, 0]],
  // World (0, 4, 0) is its (2, 0, 0), which moves the plane by 2 to the right.
  ["World to Local", vertexTransform("Vector", "world", "local", [0, 4, 0], { mesh: upright }), [PIXEL / 2, -(PIXEL - 2) / 3, 0]],
  ["World place to Local", vertexTransform("Position", "world", "local", [0, 4, 0], { mesh: upright }), [PIXEL / 2, -(PIXEL - 2) / 3, 0]],
  ["View to World", vertexTransform("Vector", "view", "world", [1, 0, 0], { mesh: upright, roll: Math.PI / 2 }), [(PIXEL - 1) / 2, PIXEL / 3, 0]],
  // U runs along its X, at length 1 whatever its scale.
  ["Tangent to World by stored tangents", vertexTransform("Vector", "tangent", "world", [1, 0, 0], { mesh: upright, tangents: true }), [(PIXEL - 1) / 2, -PIXEL / 3, 0]],
];
/** Bump Offset at UV (0.2, 0.3) over the plane turned away from the camera, whose UV the view then slants across. */
const bumped = (pins: Record<string, number[]>, options: Options): MaterialValueCase => ({ ...one("texture.bumpOffset", { uv: [0.2, 0.3], ...pins }, [0, 1]), ...options });
const high = { height: [1], heightRatio: [0.5] }, half = Math.sin(turned) * 0.25;
const BUMPS: Row[] = [
  // From the front nothing moves. Turned by 30 degrees, half the sine of it crosses the surface for each unit of height over the Reference Plane.
  ["Bump Offset seen from the front", bumped(high, {}), [0.2, 0.3]],
  ["Bump Offset along U", bumped(high, { mesh: { rotation: [0, turned, 0] } }), [0.2 + half, 0.3]],
  ["Bump Offset along V, which grows upward on this plane", bumped(high, { mesh: { rotation: [turned, 0, 0] } }), [0.2, 0.3 - half]],
  ["Bump Offset by stored tangents", bumped(high, { tangents: true, mesh: { rotation: [turned, 0, 0] } }), [0.2, 0.3 - half]],
  ["Bump Offset on a mirrored mesh", bumped(high, { mesh: { rotation: [0, turned, 0], scale: [-1, 1, 1] } }), [0.2 - half, 0.3]],
  ["Bump Offset on a stretched instance", bumped(high, { instance: true, mesh: { rotation: [0, turned, 0], scale: [3, 1, 2] } }), [0.2 + half, 0.3]],
  ["Bump Offset under the Reference Plane", bumped({ height: [0], heightRatio: [0.5] }, { mesh: { rotation: [0, turned, 0] } }), [0.2 - half, 0.3]],
  ["Bump Offset with its Reference Plane at the top", bumped({ ...high, referencePlane: [1] }, { mesh: { rotation: [0, turned, 0] } }), [0.2, 0.3]],
  ["Bump Offset as it starts", bumped({}, { mesh: { rotation: [0, turned, 0] } }), [0.2, 0.3]],
  ["Bump Offset on a Decal over a slope", bumped(high, { decal: true, slope: turned }), [0.2 + half, 0.3]],
];
/** The plane is 90 by 90, here about (2, -2, 0) of its own unless a case says otherwise. */
const object = (type: string, pin: string, range: [number, number], options: Options = {}): MaterialValueCase => ({ ...one(`input.object${type}`, {}, range, pin), middle: [2, -2, 0], ...options });
const diagonal = 45 * Math.SQRT2;
const OBJECTS: Row[] = [
  ["Object Position, the middle of what is drawn", object("Position", "position", [0, 12], { mesh: stands }), [10, 9, 0]],
  ["Object Position of an instance", object("Position", "position", [0, 12], { mesh: stands, instance: true }), [10, 9, 0]],
  // The file turns a quarter and scales: its (0.04, -0.08, 0) is the component's (2, 2, 0).
  ["Object Position of a Model", object("Position", "position", [-12, 12], { mesh: stands, model: true, middle: [0.04, -0.08, 0] }), [-2, 9, 0]],
  ["Object Position that moves the surface too", object("Position", "position", [0, 12], { mesh: stands, offset: true }), [10, 9, 0]],
  // (2, -2, 0) further in its own space, as a cable that swung after it was first drawn.
  ["Object Position of a mesh that changed since it first drew", object("Position", "position", [0, 12], { mesh: { ...stands, position: [2, 3, 0] }, swung: [2, -2, 0], middle: [0, 0, 0] }), [8, 7, 0]],
  ["Object Position of a Decal", object("Position", "position", [0, 12], { decal: true, mesh: { position: [4, 5, 0] } }), [4, 5, 0]],
  ["Object Pivot", object("Pivot", "position", [0, 12], { mesh: stands }), [4, 5, 0]],
  ["Object Pivot of an instance", object("Pivot", "position", [0, 12], { mesh: stands, instance: true }), [4, 5, 0]],
  ["Object Pivot of a Model", object("Pivot", "position", [0, 12], { mesh: stands, model: true }), [4, 5, 0]],
  ["Object Pivot of a Decal", object("Pivot", "position", [0, 12], { decal: true, mesh: { position: [4, 5, 0] } }), [4, 5, 0]],
  ["Object Bounds", object("Bounds", "extent", [0, 200], { mesh: stands }), [135, 90, 0]],
  ["Object Bounds of an instance", object("Bounds", "extent", [0, 200], { mesh: stands, instance: true }), [135, 90, 0]],
  ["Object Bounds of a Model", object("Bounds", "extent", [0, 8000], { mesh: stands, model: true }), [6750, 2250, 0]],
  ["Object Bounds of a mirrored mesh, turned by 30 degrees", object("Bounds", "extent", [0, 200], { mesh: { scale: [-2, 2, 2], rotation: [0, 0, turned] } }), [90 * (across + down), 90 * (across + down), 0]],
  // Leaning back by 30 degrees, it reaches into the third axis.
  ["Object Bounds of a mesh that leans", object("Bounds", "extent", [0, 200], { mesh: { scale: [2, 2, 2], rotation: [turned, 0, 0] } }), [90, 90 * across, 90 * down]],
  ["Object Radius", object("Radius", "radius", [0, 200], { mesh: { scale: [2, 2, 2], rotation: [0, 0, turned] } }), [2 * diagonal, 2 * diagonal, 2 * diagonal]],
  // Three times the plane's own would be 191: no sphere is larger than its box's.
  ["Object Radius of a stretched mesh", object("Radius", "radius", [0, 200], { mesh: stands }), [1, 1, 1].map(() => Math.hypot(135, 90))],
  ["Object Radius of a Model that moves the surface too", object("Radius", "radius", [0, 8000], { mesh: { scale: [2, 2, 2] }, model: true, offset: true }), [1, 1, 1].map(() => 2 * Math.hypot(1125, 2250))],
];
/** A kilometre out, where the eye is the origin of what is drawn. */
const FAR: [number, number, number] = [100_000, 0, 100_000];
/** A place less where everything stands. */
const fromFar = (type: string, options: Options): MaterialValueCase => ({ nodes: [["place", type], ["far", "const.vec3", { value: FAR }], ["node", "math.subtract", {}]],
  wires: [["place", "position", "node", "a"], ["far", "out", "node", "b"]], read: ["node", "out"], range: [0, 12], mesh: stands, middle: [2, -2, 0], ...options });
const FAR_TRANSFORMS: Row[] = [
  ["Object Position", fromFar("input.objectPosition", {}), [10, 9, 0]],
  ["Object Position of an instance", fromFar("input.objectPosition", { instance: true }), [10, 9, 0]],
  ["Object Pivot", fromFar("input.objectPivot", {}), [4, 5, 0]],
  ["Object Bounds", object("Bounds", "extent", [0, 200], { mesh: stands }), [135, 90, 0]],
  ["World place to Local", transform("Position", "world", "local", [FAR[0] + 10, 9, FAR[2]], [-4, 4], { mesh: stands }), [2, -2, 0]],
  ["World place to Local of a Model", transform("Position", "world", "local", [FAR[0] + 10, 9, FAR[2]], [-4, 4], { mesh: stands, model: true }), [2, -2, 0]],
  ["World place to View", transform("Position", "world", "view", [FAR[0] + 10, 9, FAR[2] - 295], [0, 12]), [10, 9, 5]],
  ["View place to Local", transform("Position", "view", "local", [10, 9, 300], [-4, 4], { mesh: stands }), [2, -2, 0]],
  ["Local place to World, told from there", { nodes: [["place", "space.transformPosition", { value: [2, -2, 0] }], ["far", "const.vec3", { value: FAR }], ["node", "math.subtract", {}]],
    wires: [["place", "out", "node", "a"], ["far", "out", "node", "b"]], read: ["node", "out"], range: [0, 12], mesh: stands }, [10, 9, 0]],
  ["World place to Local on a Decal", transform("Position", "world", "local", [FAR[0] + 10, 9, FAR[2]], [-8, 8], { decal: true, mesh: { position: [4, 5, 0] } }), [6, 0, 4]],
  ["World to Local of a vector", transform("Vector", "world", "local", [0, 3, 0], [-2, 2], { mesh: stands }), [1.5, 0, 0]],
];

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
  // Shown as a color, it is encoded for the display by a power, which a number below 0 has none of.
  ["A color below 0", wide("math.multiply", "a", [-1, 0.5, 0.25], { b: [1] }, [0, 1]), [0, 0.5, 0.25]],
  ["Divide by 0", wide("math.divide", "a", [0, 0.00001, 0.00002], { b: [0] }, [0, 3]), [0, 1, 2]],
  ["Normalize a vector of no length", wide("vector.normalize", "value", [0, 0, 0], {}, [-1, 1]), [0, 0, 0]],
  ["Normalize", wide("vector.normalize", "value", [0, 3, -4], {}, [-1, 1]), [0, 0.6, -0.8]],
  ["Derive Normal Z", one("vector.deriveNormalZ", { xy: [0.6, -0.48] }, [-1, 1]), [0.6, -0.48, Math.sqrt(1 - 0.36 - 0.2304)]],
  ["Derive Normal Z past the edge", one("vector.deriveNormalZ", { xy: [1, 1] }, [-1, 1]), [1, 1, 0]],
  // A quarter turn about up takes +Z to +X, as cross(up, z) points, so the offset from (0, 0, 1) is (1, 0, -1).
  ["Rotate About Axis", one("vector.rotateAboutAxis", { axis: [0, 1, 0], angle: [90], position: [0, 5, 1] }, [-2, 2]), [1, 0, -1]],
  ["Rotate About Axis round a pivot", one("vector.rotateAboutAxis", { axis: [0, 0, 1], angle: [180], pivot: [1, 0, 0], position: [2, 0, 7] }, [-4, 4]), [-2, 0, 0]],
  ["Rotate About Axis, a whole turn", one("vector.rotateAboutAxis", { angle: [360], position: [3, 2, 1] }, [-1, 1]), [0, 0, 0]],
  ["Hue Shift by a third", wide("color.hueShift", "color", [1, 0, 0], { shift: [1 / 3] }, [0, 1]), [0, 1, 0]],
  ["Hue Shift by a half", wide("color.hueShift", "color", [1, 0, 0], { shift: [0.5] }, [-1, 1]), [-1 / 3, 2 / 3, 2 / 3]],
  ["Hue Shift by a whole", wide("color.hueShift", "color", [0.7, 0.2, 0.4], { shift: [1] }, [0, 1]), [0.7, 0.2, 0.4]],
  ["Black Body at 6,500 K", one("color.blackBody", { temperature: [6500] }, [0, 60]), glowing(6500, 0.3135, 0.3237)],
  ["Black Body at 2,000 K", one("color.blackBody", { temperature: [2000] }, [0, 1.2]), glowing(2000, 0.5267, 0.4133)],
  ["Black Body at 0 K", one("color.blackBody", { temperature: [0] }, [0, 1]), [0, 0, 0]],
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
  ["Two Sided Sign outside", one("input.twoSidedSign", {}, [-1, 1], "sign"), [1, 1, 1]],
  ["Two Sided Sign inside", one("input.twoSidedSign", {}, [-1, 1], "sign", { rotation: [0, Math.PI, 0] }), [-1, -1, -1]],
  ["Two Sided Sign outside, mirrored", one("input.twoSidedSign", {}, [-1, 1], "sign", { scale: [-1, 1, 1] }), [1, 1, 1]],
  ["Object Orientation", one("input.objectOrientation", {}, [-1, 1], "up", { rotation: [turned, 0, 0], scale: [1, 3, 1], position: [0, 4, 0] }), [0, Math.cos(turned), Math.sin(turned)]],
  ["Object Scale", one("input.objectScale", {}, [0, 4], "scale", { rotation: [turned, 0.4, 0], scale: [1, 3, 2] }), [1, 3, 2]],
  ["Object Orientation of a Model", { ...one("input.objectOrientation", {}, [-1, 1], "up", { rotation: [turned, 0, 0], scale: [1, 3, 1] }), model: true }, [0, Math.cos(turned), Math.sin(turned)]],
  ["Object Scale of a Model", { ...one("input.objectScale", {}, [0, 4], "scale", { rotation: [turned, 0.4, 0], scale: [1, 3, 2] }), model: true }, [1, 3, 2]],
  // The pixel read lies at the world's origin, from where the component stands 20 to the left and 30 below.
  ["Vertex Position (Local)", one("input.vertexPosition", {}, [-30, 30], "position", { scale: [1, 3, 2], position: [-20, -30, 0] }), [20, 10, 0]],
  ["Vertex Position (Local) of a Model", { ...one("input.vertexPosition", {}, [-30, 30], "position", { scale: [1, 3, 2], position: [-20, -30, 0] }), model: true }, [20, 10, 0]],
  // (0, 0, -1) turned by 45 degrees about X is (0, 1, -1); under a stretch of 3 upward a normal's height falls to a third: (0, 1, -3).
  ["Vertex Normal (Local) of a Model", { ...one("input.vertexNormal", {}, [-1, 1], "normal", { rotation: [turned, 0, 0] }), model: "tilted" }, [0, 1 / Math.sqrt(10), -3 / Math.sqrt(10)]],
  // The camera looks along +Z at a plane that faces it: the view comes straight back.
  ["Reflection Vector", one("input.reflectionVector", {}, [-1, 1], "direction"), [0, 0, -1]],
  ["Reflection Vector off a tilted plane", one("input.reflectionVector", {}, [-1, 1], "direction", { rotation: [turned, 0, 0] }), [0, Math.sin(2 * turned), -Math.cos(2 * turned)]],
  ["Reflection Vector off a Normal of its own", one("input.reflectionVector", { normal: [0, 2, -2] }, [-1, 1], "direction"), [0, 1, 0]],
];

/** One input of a switch that chooses while the Material compiles: the others would show. */
const chosen = (type: string, inputs: Record<string, number[]>, quality?: MaterialValueCase["quality"], choice: Record<string, number[] | string | boolean> = {}): MaterialValueCase => ({
  nodes: [...Object.entries(inputs).map(([pin, value]) => [pin, "const.vec3", { value }] as const), ["node", type, choice]],
  wires: Object.keys(inputs).map((pin) => [pin, "out", "node", pin] as const), read: ["node", "out"], range: [0, 1], quality,
});
const [first, second, third] = [[0.2, 0.4, 0.6], [0.9, 0.1, 0.5], [0.3, 0.8, 0.7]];
const SWITCHES: Row[] = [
  ["Static Switch on", chosen("logic.staticSwitch", { whenTrue: first, whenFalse: second }, undefined, { value: [1] }), first],
  ["Static Switch off", chosen("logic.staticSwitch", { whenTrue: first, whenFalse: second }, undefined, { value: [0] }), second],
  ["Static Switch off, by a number of one channel", chosen("logic.staticSwitch", { whenTrue: first }, undefined, { value: [0], whenFalse: [0.25] }), [0.25, 0.25, 0.25]],
  ["Static Switch Parameter on", chosen("param.staticSwitch", { whenTrue: first, whenFalse: second }, undefined, { name: "Wet", value: true }), first],
  ["Static Switch Parameter off", chosen("param.staticSwitch", { whenTrue: first, whenFalse: second }, undefined, { name: "Wet", value: false }), second],
  ["Quality Switch at Low", chosen("logic.qualitySwitch", { default: first, low: second, high: third }, "low"), second],
  ["Quality Switch at Medium, which has no input", chosen("logic.qualitySwitch", { default: first, low: second, high: third }, "medium"), first],
  ["Quality Switch at High", chosen("logic.qualitySwitch", { default: first, low: second, high: third }, "high"), third],
];

/** Texture Size of a texture 40 by 10, as a color. */
const sized = (pin: string, range: [number, number], options: Options = {}): MaterialValueCase => ({
  nodes: [["map", "param.texture", { name: "Map", textureGuid: "wide" }], ["size", "texture.size"], ["node", "vector.append", { b: [0] }]],
  wires: [["map", "out", "size", "texture"], ["size", pin, "node", "a"]], read: ["node", "out"], range, textures: { wide: [40, 10] }, ...options,
});
const SIZES: Row[] = [
  ["Size", sized("size", [0, 50]), [40, 10, 0]],
  ["Texel Size", sized("texelSize", [0, 0.2]), [1 / 40, 1 / 10, 0]],
  ["Size on an instance", sized("size", [0, 50], { instance: true }), [40, 10, 0]],
  ["Size on a Model", sized("size", [0, 50], { model: true }), [40, 10, 0]],
  ["Size on a Decal", sized("size", [0, 50], { decal: true }), [40, 10, 0]],
  ["Size in a Post-Process Material", sized("size", [0, 50], { pass: true }), [40, 10, 0]],
  ["Size where World Position Offset reads it too", sized("size", [0, 50], { offset: true }), [40, 10, 0]],
  // The plane is 90 wide: what shows in the middle came from there.
  ["A surface moved by its texture's size", { ...sized("size", [-50, 50], { moves: ["node", "out"] }), nodes: [...sized("size", [0, 1]).nodes, ["place", "input.vertexPosition"]], read: ["place", "position"] }, [-40, -10, 0]],
  ["Size of a parameter with no texture", { ...sized("size", [0, 2]), nodes: [["map", "param.texture", { name: "Map" }], ...sized("size", [0, 1]).nodes.slice(1)] }, [1, 1, 0]],
  ["Size of the texture a Texture Sample hands on", { ...sized("size", [0, 50]), nodes: [["map", "texture.sample", { textureGuid: "wide" }], ...sized("size", [0, 1]).nodes.slice(1)],
    wires: [["map", "textureOut", "size", "texture"], ["size", "size", "node", "a"]] }, [40, 10, 0]],
  // From the middle of the first texel of 4 by 2, one Texel Size on is the middle of the next along both.
  ["The texel next to one", {
    nodes: [["map", "param.texture", { name: "Map", textureGuid: "small" }], ["size", "texture.size"], ["first", "const.vec2", { value: [0.125, 0.25] }], ["next", "math.add"], ["node", "texture.sample", { colorSpace: "data" }]],
    wires: [["map", "out", "size", "texture"], ["first", "out", "next", "a"], ["size", "texelSize", "next", "b"], ["map", "out", "node", "texture"], ["next", "out", "node", "uv"]],
    read: ["node", "rgb"], range: [0, 1], textures: { small: [4, 2] },
  }, [1 / 3, 1, 0]],
];

/** The mip level, in the red, that `type` samples a texture of 8 by 8 texels at, which moves by 4 of them from pixel to pixel. */
const level = (type: string, pins: Record<string, readonly number[]>, options: Options = {}): MaterialValueCase => ({
  // A pixel is 0.625 to a side.
  nodes: [["world", "input.worldPosition"], ["place", "vector.split"], ["across", "vector.combine"], ["uv", "math.multiply", { b: [0.8] }], ["node", type, { textureGuid: "levels", colorSpace: "data", ...pins } as never]],
  wires: [["world", "position", "place", "value"], ["place", "x", "across", "x"], ["place", "y", "across", "y"], ["across", "xy", "uv", "a"], ["uv", "out", "node", "uv"]],
  read: ["node", "rgb"], range: [0, 1], textures: { levels: "levels" }, ...options,
});
const at = (mip: number) => [mip / 4, 0, 0];
const steps = (texels: number) => ({ ddx: [texels / 8, 0], ddy: [0, texels / 8] });
const LEVELS: Row[] = [
  ["Texture Sample", level("texture.sample", {}), at(2)],
  ["Mip Bias 0", level("texture.sampleBias", {}), at(2)], ["Mip Bias 1", level("texture.sampleBias", { bias: [1] }), at(3)],
  ["Mip Bias -1", level("texture.sampleBias", { bias: [-1] }), at(1)], ["Mip Bias -0.5", level("texture.sampleBias", { bias: [-0.5] }), at(1.5)],
  ["Mip Bias -9", level("texture.sampleBias", { bias: [-9] }), at(0)], ["Mip Bias 9", level("texture.sampleBias", { bias: [9] }), at(3)],
  ["Steps of 1 texel", level("texture.sampleDerivatives", steps(1)), at(0)], ["Steps of 2 texels", level("texture.sampleDerivatives", steps(2)), at(1)],
  ["Steps of 8 texels", level("texture.sampleDerivatives", steps(8)), at(3)], ["No steps", level("texture.sampleDerivatives", steps(0)), at(0)],
  // The UV's own, which is what a Texture Sample has.
  ["Steps of the UV", { ...level("texture.sampleDerivatives", {}), nodes: [["ddx", "derivative.ddx"], ["ddy", "derivative.ddy"], ...level("texture.sampleDerivatives", {}).nodes],
    wires: [...level("", {}).wires!, ["uv", "out", "ddx", "value"], ["uv", "out", "ddy", "value"], ["ddx", "out", "node", "ddx"], ["ddy", "out", "node", "ddy"]] }, at(2)],
  ...([["an instance", { instance: true }], ["a Model", { model: true }], ["a Decal", { decal: true }]] as const).flatMap(([kind, options]): Row[] => [
    [`Mip Bias 1 on ${kind}`, level("texture.sampleBias", { bias: [1] }, options), at(3)], [`Steps of 2 texels on ${kind}`, level("texture.sampleDerivatives", steps(2), options), at(1)],
  ]),
  // A pass knows no world: 16 times the screen, which is 32 pixels wide, moves by 4 texels too.
  ["Mip Bias 1 in a Post-Process Material", { nodes: [["screen", "input.screenUv"], ["uv", "math.multiply", { b: [16] }], ["node", "texture.sampleBias", { textureGuid: "levels", colorSpace: "data", bias: [1] } as never]],
    wires: [["screen", "uv", "uv", "a"], ["uv", "out", "node", "uv"]], read: ["node", "rgb"], range: [0, 1], textures: { levels: "levels" }, pass: true }, at(3)],
  ["Steps of 2 texels in a Post-Process Material", { nodes: [["node", "texture.sampleDerivatives", { textureGuid: "levels", colorSpace: "data", uv: [0.5, 0.5], ...steps(2) } as never]], read: ["node", "rgb"], range: [0, 1], textures: { levels: "levels" }, pass: true }, at(1)],
  // The pixel read lies half a pixel, 0.3125, right of and above the middle.
  ["A surface moved by the level its steps give", { nodes: [["node", "texture.sampleDerivatives", { textureGuid: "levels", colorSpace: "data", uv: [0.5, 0.5], ...steps(4) } as never], ["place", "input.vertexPosition"]],
    read: ["place", "position"], range: [-1, 1], textures: { levels: "levels" }, moves: ["node", "rgb"] }, [0.3125 - 0.5, 0.3125, 0]],
];

/** Cube Texture Sample of `PROOF_CUBE` along `direction`. */
const cubed = (direction: [number, number, number], pins: Record<string, readonly number[]> = {}, options: Options = {}): MaterialValueCase =>
  ({ nodes: [["node", "texture.sampleCube", { textureGuid: "cube", direction, ...pins }]], read: ["node", "rgb"], range: [0, 8], ...options });
const along = (face: number, level = 0) => [face, level, 0.25];
/** The same with the cube wired from a Cube Texture Parameter whose default is `textureGuid`. */
const parameter = (textureGuid: string | null, direction: number[]): MaterialValueCase => ({
  nodes: [["sky", "param.textureCube", { name: "Sky", textureGuid: textureGuid ?? "" }], ["node", "texture.sampleCube", { direction }]], wires: [["sky", "out", "node", "texture"]], read: ["node", "rgb"], range: [0, 8],
});
const CUBES: Row[] = [
  ["+X", cubed([3, 0.5, -0.5]), along(1)], ["-X", cubed([-3, 0.5, -0.5]), along(2)], ["+Y", cubed([0.5, 3, -0.5]), along(3)],
  ["-Y", cubed([0.5, -3, -0.5]), along(4)], ["+Z", cubed([0.5, -0.5, 3]), along(5)], ["-Z", cubed([0.5, -0.5, -3]), along(6)],
  ["No direction", cubed([0, 0, 0]), along(5)],
  ["LOD 2", cubed([0, 1, 0], { lod: [2] }), along(3, 2)], ["LOD 0.5", cubed([0, 1, 0], { lod: [0.5] }), along(3, 0.5)],
  // A pixel is 0.625 to a side, which 0.8 makes half a unit of the face's two: two of its eight texels, so the GPU takes
  // level 1. Along one side alone it would filter by anisotropy and stay sharp.
  ["A direction two texels further in each pixel", {
    nodes: [["world", "input.worldPosition"], ["turn", "math.multiply", { b: [0.8] }], ["ahead", "const.vec3", { value: [0, 0, 1] }], ["toward", "math.add"], ["node", "texture.sampleCube", { textureGuid: "cube" }]],
    wires: [["world", "position", "turn", "a"], ["turn", "out", "toward", "a"], ["ahead", "out", "toward", "b"], ["toward", "out", "node", "direction"]], read: ["node", "rgb"], range: [0, 16],
  }, along(5, 1)],
  ["Alpha", { ...cubed([0, 1, 0]), nodes: [...cubed([0, 1, 0]).nodes, ["white", "const.vec3", { value: [1, 1, 1] }], ["alpha", "math.multiply"]], wires: [["white", "out", "alpha", "a"], ["node", "a", "alpha", "b"]], read: ["alpha", "out"], range: [0, 1] }, [0.5, 0.5, 0.5]],
  ["From a Cube Texture Parameter", parameter("cube", [0, 1, 0]), along(3)],
  ["From a Cube Texture Parameter without a cube", parameter(null, [0, 1, 0]), [1, 1, 1]],
  ["From a Cube Texture Parameter World Position Offset reads too", { ...parameter("cube", [0, -3, 0]), offset: true }, along(4)],
  ["From another sample's Texture output, at a level of its own", { nodes: [["first", "texture.sampleCube", { textureGuid: "cube", direction: [1, 0, 0] }], ["node", "texture.sampleCube", { direction: [0, 0, 1], lod: [1] }]],
    wires: [["first", "textureOut", "node", "texture"]], read: ["node", "rgb"], range: [0, 8] }, along(5, 1)],
  ["On an instance", cubed([0, 1, 0], {}, { instance: true }), along(3)],
  ["On a Model", cubed([0, 1, 0], {}, { model: true }), along(3)],
  ["On a Decal", cubed([0, 1, 0], {}, { decal: true }), along(3)],
  ["In a Post-Process Material", cubed([0, 1, 0], {}, { pass: true }), along(3)],
  ["Where World Position Offset reads it too", cubed([0, 1, 0], {}, { offset: true }), along(3)],
  // The pixel read lies half a pixel, 0.3125, right of and above the middle.
  ["A surface moved by a cube's color", { ...cubed([0, 1, 0], { lod: [1] }, { moves: ["node", "rgb"] }), nodes: [...cubed([0, 1, 0], { lod: [1] }).nodes, ["place", "input.vertexPosition"]], read: ["place", "position"], range: [-3, 5] }, [-2.6875, -0.6875, 0]],
];

/** `tile`: after how many cells the pattern must repeat, for a Repeat Size of `repeatSize`, or of the same. */
type NoiseOptions = NonNullable<Parameters<typeof noise>[2]> & { repeatSize?: number };
/** Where no two channels of any function come out alike. */
const spot: [number, number, number] = [3.1875, -1.3125, 2.4375];
/** A Noise node at `spot`, with what the node then has on its pins and in its settings. */
const noisy = (kind: Parameters<typeof noise>[0], { levels, turbulence, tile, repeatSize = tile, ...pins }: NoiseOptions = {}, range: [number, number] = [-1, 1]): Row => {
  const value = noise(kind, spot, { levels, turbulence, tile, ...pins });
  return [`Noise, ${kind} ${JSON.stringify({ levels, turbulence, tile, repeatSize, ...pins })}`, { nodes: [["node", "noise.levels", {
    position: spot, ...Object.fromEntries(Object.entries(pins).map(([pin, number]) => [pin, [number]])), function: kind, ...(levels ? { levels } : {}), ...(turbulence === undefined ? {} : { turbulence }), ...(tile ? { tiling: true, repeatSize } : {}),
  } as never]], read: ["node", "out"], range }, [value, value, value]];
};
const vectorNoise = (kind: string, pin: string, range: [number, number], expected: number[], tile = 0): Row =>
  [`Vector Noise, ${kind} ${pin}${tile && ` tiling at ${tile}`}`, { nodes: [["node", "noise.vector", { position: spot, function: kind, ...(tile ? { tiling: true, tileSize: tile } : {}) } as never]], read: ["node", pin], range }, expected];
/** The same number for every channel. */
const gray = (value: number) => [value, value, value];
/** `amount` of a noise's place on a slanted plane, so that all three axes run over it: about five cells to a side. */
const SLANTED: Options = { mesh: { rotation: [0.7, 0.5, 0.3] }, every: true };
const PLACE: MaterialValueCase["nodes"] = [["world", "input.worldPosition"], ["at", "math.multiply", { b: [0.25] }]];
const PLACED: NonNullable<MaterialValueCase["wires"]> = [["world", "position", "at", "a"]];
/** A noise at each place of the plane, less the same noise `apart` from it: 0 everywhere where that is a tile. */
const repeated = (type: string, pin: string, settings: Record<string, string | boolean>, apart: [number, number, number], sizes: Record<string, number>): MaterialValueCase => ({
  nodes: [...PLACE, ["next", "math.add"], ["far", "const.vec3", { value: apart }], ["one", type, { ...settings, ...sizes } as never], ["other", type, { ...settings, ...sizes } as never], ["node", "math.subtract"]],
  wires: [...PLACED, ["at", "out", "next", "a"], ["far", "out", "next", "b"], ["at", "out", "one", "position"], ["next", "out", "other", "position"], ["one", pin, "node", "a"], ["other", pin, "node", "b"]],
  read: ["node", "out"], range: [-1, 1], ...SLANTED,
});
const nowhere = [0, 0, 0, 0, 0, 0];
const NOISES: Row[] = [
  ...(["simplex", "gradient", "value", "voronoi"] as const).flatMap((kind) => [noisy(kind, { levels: 1, turbulence: false }), noisy(kind, { levels: 1 }, [-1, 2]), noisy(kind, { turbulence: false }, [-3, 3]), noisy(kind, {}, [-1, 4])]),
  noisy("gradient", { levels: 3, turbulence: false, scale: 1.7, levelScale: 3, outputMin: 2, outputMax: -4 }, [-6, 4]),
  noisy("value", { levels: 4, turbulence: false, filterWidth: 0.3 }, [-2, 2]),
  noisy("value", { levels: 10, turbulence: false }, [-3, 3]),
  ...(["gradient", "value", "voronoi"] as const).map((kind) => noisy(kind, { levels: 2, turbulence: false, tile: 2 }, [-3, 3])),
  // Simplex repeats at a multiple of three: that of the first level, and every finer one within it.
  noisy("simplex", { levels: 2, turbulence: false, tile: 3, repeatSize: 2 }, [-3, 3]),
  noisy("simplex", { levels: 3, turbulence: false, tile: 9, repeatSize: 8 }, [-3, 3]),
  noisy("simplex", { tile: 513, repeatSize: 512 }, [-1, 4]),
  // One Level stays between Output Min and Max, also where Gradient's corners all rise and where the nearest point is farther than a cell.
  ["Gradient at its lowest", { nodes: [["node", "noise.levels", { position: [109.359375, 31.484375, 2.484375], function: "gradient", levels: 1, turbulence: false } as never]], read: ["node", "out"], range: [-1.1, -0.9] }, gray(-0.9766)],
  ["Voronoi far from every point", { nodes: [["node", "noise.levels", { position: [-12.59375, 16.953125, -1.75], function: "voronoi", levels: 1, turbulence: false } as never]], read: ["node", "out"], range: [0.5, 1.5] }, gray(1)],
  // In numbers, which hold the shader and the reference both.
  ...([["simplex", 0.6536], ["gradient", -0.0198], ["value", 0.2039], ["voronoi", 0.1851]] as const).map(([kind, value]): Row =>
    [`Noise, ${kind}, in numbers`, { nodes: [["node", "noise.levels", { position: spot, function: kind, levels: 1, turbulence: false } as never]], read: ["node", "out"], range: [-1, 1] }, gray(value)]),
  vectorNoise("cell", "xyz", [0, 1], [0.9133, 0.287, 0.5707]),
  vectorNoise("perlin", "xyz", [-1, 1], [0.6536, -0.3894, 0.1828]),
  vectorNoise("curl", "xyz", [-3, 3], [0.2091, 1.3764, 1.6005]),
  vectorNoise("voronoi", "xyz", [-3, 3], [2.6875, -1.6129, 2.3331]),
  vectorNoise("cell", "xyz", [0, 1], cellNoise(spot)),
  vectorNoise("cell", "w", [0, 2], gray(1)),
  vectorNoise("perlin", "xyz", [-1, 1], simplexNoise(spot)),
  vectorNoise("gradient", "xyz", [-4, 4], simplexGradient(spot)),
  vectorNoise("gradient", "w", [-1, 1], gray(simplexNoise(spot)[0])),
  vectorNoise("curl", "xyz", [-10, 10], simplexCurl(spot)),
  vectorNoise("voronoi", "xyz", [-5, 5], voronoiNoise(spot).point),
  vectorNoise("voronoi", "w", [0, 1], gray(voronoiNoise(spot).distance)),
  vectorNoise("cell", "xyz", [0, 1], cellNoise(spot, 2), 2),
  vectorNoise("perlin", "xyz", [-1, 1], simplexNoise(spot, 3), 3),
  ["Noise a kilometre out", { nodes: [["node", "noise.levels", { position: [100_000.25, 3.5, -99_999.25], function: "gradient", levels: 1, turbulence: false } as never]], read: ["node", "out"], range: [-1, 1] }, gray(noise("gradient", [100_000.25, 3.5, -99_999.25], { levels: 1, turbulence: false }))],
  ["A surface moved by Vector Noise", { nodes: [["cells", "noise.vector", { position: spot }], ["by", "math.multiply", { b: [10] }], ["node", "input.vertexPosition"]], wires: [["cells", "xyz", "by", "a"]], read: ["node", "position"], range: [-11, 11], moves: ["by", "out"] },
    cellNoise(spot).map((value, axis) => (axis < 2 ? PIXEL - value * 10 : 0))],
  // One number, such as Time, is the same along all three axes, which is the line where a lattice's corners are hard to tell apart.
  ["Noise by one number", { nodes: [["one", "const.float", { value: [0.8] }], ["node", "noise.levels", { levels: 1, turbulence: false } as never]], wires: [["one", "out", "node", "position"]], read: ["node", "out"], range: [-1, 1] }, gray(noise("simplex", [0.8, 0.8, 0.8], { levels: 1, turbulence: false }))],
  ["Vector Noise by one number", { nodes: [["one", "const.float", { value: [0.1] }], ["node", "noise.vector", { function: "perlin" } as never]], wires: [["one", "out", "node", "position"]], read: ["node", "xyz"], range: [-2, 2] }, simplexNoise([0.1, 0.1, 0.1])],
  // Not a multiple of three, which a lattice of tetrahedra needs: the nearest one.
  vectorNoise("perlin", "xyz", [-1, 1], simplexNoise(spot, 6), 5),
  // A tile further on along each axis, over a whole plane, the pattern is the same one.
  ...(["simplex", "gradient", "value", "voronoi"] as const).map((kind): Row => [`Noise, ${kind}, a tile further on`, repeated("noise.levels", "out", { function: kind, tiling: true, turbulence: false }, [3, -6, 9], { levels: 3, repeatSize: 3 }), nowhere]),
  // As the node starts once Tiling is on: Simplex, six Levels, Turbulence, 512.
  ["Noise as it starts, a tile further on", repeated("noise.levels", "out", { tiling: true }, [513, -513, 1026], {}), nowhere],
  ...[[8, 9], [7, 6], [1024, 1023]].map(([size, tile]): Row => [`Noise, simplex at ${size}, a tile further on`, repeated("noise.levels", "out", { function: "simplex", tiling: true, turbulence: false }, [tile!, -tile!, 2 * tile!], { levels: 3, repeatSize: size! }), nowhere]),
  // Tiles that a division through a rounded reciprocal gets wrong (`noise-formulas.test.ts`).
  ...(["gradient", "value", "voronoi"] as const).flatMap((kind) => [7, 13].map((tile): Row => [`Noise, ${kind} at ${tile}, a tile further on`, repeated("noise.levels", "out", { function: kind, tiling: true, turbulence: false }, [tile, -tile, 14 * tile], { levels: 2, repeatSize: tile }), nowhere])),
  ...["cell", "perlin", "gradient", "curl"].map((kind): Row => [`Vector Noise, ${kind}, a tile further on`, repeated("noise.vector", "xyz", { function: kind, tiling: true }, [6, 3, -3], { tileSize: 3 }), nowhere]),
];

/** Two surfaces of Make Material Attributes, blended and taken apart. */
const blended = (a: Record<string, number[]>, b: Record<string, number[]>, alpha: number, pin: string, range: [number, number] = [0, 1], blend: Record<string, string> = {}): MaterialValueCase => ({
  nodes: [["one", "attributes.make", a], ["other", "attributes.make", b], ["mixed", "attributes.blend", { alpha: [alpha], ...blend }], ["node", "attributes.break"]],
  wires: [["one", "out", "mixed", "a"], ["other", "out", "mixed", "b"], ["mixed", "out", "node", "in"]], read: ["node", pin], range,
});
/** What a picked color on a Make is less the Color constant of the same pick. */
const pickedAgain = (make: Record<string, number[]>, value: number[]): MaterialValueCase => ({
  nodes: [["make", "attributes.make", make], ["parts", "attributes.break"], ["color", "const.color", { value }], ["node", "math.subtract"]],
  wires: [["make", "out", "parts", "in"], ["parts", "baseColor", "node", "a"], ["color", "out", "node", "b"]], read: ["node", "out"], range: [-1, 1],
});
const ATTRIBUTES: Row[] = [
  ["Roughness of two surfaces at a quarter", blended({ roughness: [0.2] }, { roughness: [0.8] }, 0.25, "roughness"), [0.35, 0.35, 0.35]],
  ["Roughness where one sets none", blended({ roughness: [0.1] }, { metallic: [1] }, 0.5, "roughness"), [0.3, 0.3, 0.3]],
  ["Use B", blended({ roughness: [0.2] }, { roughness: [0.8] }, 0.25, "roughness", [0, 1], { pixelBlend: "useB" }), [0.8, 0.8, 0.8]],
  ["A picked color", pickedAgain({ baseColor: [0.5, 0.25, 0.9] }, [0.5, 0.25, 0.9]), [0, 0, 0]],
  ["The color of who sets none", pickedAgain({}, [0.8, 0.8, 0.8]), [0, 0, 0]],
  // Half of +X and of the plane's own -Z, at length 1 again.
  ["A normal and the mesh's own", blended({ normal: [1, 0, 0] }, {}, 0.5, "normal", [-1, 1]), [Math.SQRT1_2, 0, -Math.SQRT1_2]],
  ["A value set, on a surface that has others", { nodes: [["one", "attributes.make", { roughness: [0.2], emissive: [0.1, 0.6, 0.3] }], ["set", "attributes.set", { roughness: [0.9] }], ["node", "attributes.break"]],
    wires: [["one", "out", "set", "in"], ["set", "out", "node", "in"]], read: ["node", "roughness"], range: [0, 1] }, [0.9, 0.9, 0.9]],
  // The whole Material by one wire: its color, and the offset that moves the surface.
  ...[...MOVES, ...CUBES.slice(0, 2), ...TRANSFORMS.filter(([label]) => label.includes("Decal")), ...TRANSFORMS.filter(([label]) => label.includes("moves the surface"))].map(([label, graph, expected]): Row => [`${label}, by Material Attributes`, { ...graph, attributes: true }, expected]),
  // A quarter of the way to an offset of 4 along X: the pixel read shows what stands 1 to its left.
  ["A surface moved by a blend", { nodes: [["still", "attributes.make"], ["moved", "attributes.make", { worldPositionOffset: [4, 0, 0] }], ["mixed", "attributes.blend", { alpha: [0.25] }], ["parts", "attributes.break"], ["node", "input.vertexPosition"]],
    wires: [["still", "out", "mixed", "a"], ["moved", "out", "mixed", "b"], ["mixed", "out", "parts", "in"]], read: ["node", "position"], range: [-2, 2], moves: ["parts", "worldPositionOffset"], attributes: true }, [PIXEL - 1, PIXEL, 0]],
];

/** Draws each row's value and holds it to what is expected. */
async function check(page: Page, rows: readonly Row[], at?: [number, number, number]): Promise<void> {
  test.setTimeout(180_000);
  await page.goto("/?test=1&materialValuesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __materialValuesProof?: unknown }).__materialValuesProof === "function");
  const read = await page.evaluate(({ cases, at }) => (window as unknown as { __materialValuesProof: typeof runMaterialValuesProof }).__materialValuesProof(cases, at), { cases: rows.map(([, graph]) => graph), at });
  rows.forEach(([label, { range: [low, high] }, expected], index) => {
    // Eight bits a channel over the range, coarser toward its top, where the display's curve is steepest.
    const step = (high - low) * 0.012;
    expected.forEach((value, channel) => expect.soft(Math.abs(read[index]![channel]! - value), `${label}, channel ${channel}: ${read[index]} for ${expected}`).toBeLessThan(step));
  });
}

test("the maths, blend, color and object nodes give the values their pages say", ({ page }) => check(page, ROWS));
test("Vector Transform and Position Transform lead from space to space on every kind of mesh and on Decals", ({ page }) => check(page, TRANSFORMS));
test("a transform moves the surface by World Position Offset as far as it says", ({ page }) => check(page, MOVES));
test("Bump Offset moves the UV by the height and the slant of the view", ({ page }) => check(page, BUMPS));
test("Object Position, Pivot, Bounds and Radius tell of the whole component, on every kind of mesh and on Decals", ({ page }) => check(page, OBJECTS));
test("Texture Size gives the size of the texture wired into it in every kind of Material, and the way to the next texel", ({ page }) => check(page, SIZES));
test("Texture Sample Bias and Texture Sample Derivatives sample the mip level they say, in every kind of Material", ({ page }) => check(page, LEVELS));
test("Cube Texture Sample gives the face a direction points at and the mip level it asks for, in every kind of Material", ({ page }) => check(page, CUBES));
test("Material Attributes carry, set, blend and take apart a surface, and hold World Position Offset to the vertices", ({ page }) => check(page, ATTRIBUTES));
test("Noise and Vector Noise give the values their pages say, and tile without a seam", ({ page }) => check(page, NOISES));
test("a Static Switch and a Quality Switch draw the one input they take", ({ page }) => check(page, SWITCHES));
test("the transforms and the object nodes do so a kilometre out with Large World Rendering", ({ page }) => check(page, FAR_TRANSFORMS, FAR));
