import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The User Interface domain's shape and progress nodes, as GLSL functions (the compiler builds GLSL only). Pixels are
 * the drawn target's, positions have their origin at the element's top left, y down, as Element UV (V = 0 at the top).
 * Each shape's own conventions (a corner up, turning clockwise, Corner Radius from the top left) are what the eye sees.
 *
 * Shapes: `distance` is signed, in pixels, negative inside. Fill = saturate(0.5 − distance): one pixel of antialiasing
 * centred on the edge. Border = fill − saturate(0.5 − distance − width): the ring of Border Width just inside the
 * edge, antialiased on both sides, exactly 0 for a width of 0.
 */
export const USER_INTERFACE_SHAPE_GLSL = `
float hapticUiRoundedRectangleDistance(vec2 position, vec2 size, vec4 radius) {
  vec2 halfSize = 0.5 * abs(size);
  vec2 p = position - 0.5 * size;
  // Top left, top right, bottom right, bottom left (y down: the top half is p.y < 0); each at most half the shorter side.
  float r = p.x > 0.0 ? (p.y < 0.0 ? radius.y : radius.z) : (p.y < 0.0 ? radius.x : radius.w);
  r = clamp(r, 0.0, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - halfSize + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
float hapticUiEllipseDistance(vec2 position, vec2 size) {
  vec2 axes = max(0.5 * abs(size), vec2(1e-4));
  vec2 p = position - 0.5 * size;
  // The implicit ellipse over its gradient: exact for a circle and at the edge, approximate away from it.
  float k0 = length(p / axes);
  float k1 = length(p / (axes * axes));
  return k1 > 1e-6 ? k0 * (k0 - 1.0) / k1 : -min(axes.x, axes.y);
}
vec3 hapticUiShape(float distance, float border) {
  float fill = clamp(0.5 - distance, 0.0, 1.0);
  return vec3(fill, fill - clamp(0.5 - distance - max(border, 0.0), 0.0, 1.0), distance);
}
`;

/**
 * Polygon and Star. Each is measured in its unit frame: the centre of Size at the origin, y up (the element's y down
 * turned over, `hapticUiUnitFrame`), each axis divided by half of Size, so the outer corners lie on the unit circle (the ellipse that fits Size), the first one up, the shape turned
 * clockwise by Rotation degrees (as Radial Progress's Start Angle turns: atan(x, y) is the angle clockwise from up).
 *
 * `hapticUiSectorDistance` is the exact signed distance to a shape that is mirror-symmetric about the ray through each
 * of its n outer corners and the ray halfway between two: it folds the point into the half sector [0, π/n] clockwise
 * of the corner that is up and measures to that sector's one edge, from `a` (on the up ray) to `b` (on the half-sector
 * ray), negative on the centre's side. A point's nearest edge lies in its own half sector, as the mirror image of a
 * nearer point across either ray would be nearer still. A regular polygon's edge runs from its corner to its edge's
 * midpoint, a star's from its outer point to its inner corner. It returns (distance, gradient), the gradient (unit
 * length, pointing out) turned back to the unfolded frame.
 *
 * Pixels: a unit distance d with gradient g is d / |g / (Size / 2)|, the first-order step to the edge in pixels. On a
 * square Size that is d × Size / 2, the exact distance; on a stretched Size it is exact at the edge, so the one-pixel
 * antialiasing stays one pixel, and approximate away from it, as the Ellipse's is.
 */
export const USER_INTERFACE_POLYGON_GLSL = `
vec3 hapticUiSectorDistance(vec2 q, float n, float rotation, vec2 a, vec2 b) {
  float turn = radians(rotation);
  float c = cos(turn);
  float s = sin(turn);
  // The shape turns clockwise, so the point turns counter-clockwise into the shape's frame.
  vec2 p = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  float sector = 6.283185307179586 / n;
  float angle = atan(p.x, p.x == 0.0 && p.y == 0.0 ? 1.0 : p.y);
  // The nearest corner k, and the angle from it.
  float k = floor(angle / sector + 0.5);
  float local = angle - k * sector;
  float mirror = local < 0.0 ? -1.0 : 1.0;
  vec2 f = length(p) * vec2(abs(sin(local)), cos(local));
  vec2 e = b - a;
  vec2 v = f - a - e * clamp(dot(f - a, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
  // e × (f − a) is negative on the centre's side of the edge, a being up and b clockwise of it.
  float side = e.x * (f.y - a.y) - e.y * (f.x - a.x) < 0.0 ? -1.0 : 1.0;
  float d = length(v);
  // On the edge itself the gradient is the edge's outward normal (up when the edge shrank to the centre).
  vec2 g = d > 1e-6 ? side * v / d : normalize(vec2(-e.y, e.x) + vec2(0.0, 1e-6));
  g.x *= mirror;
  float back = k * sector;
  // Clockwise by the folded sector, then by Rotation.
  g = vec2(g.x * cos(back) + g.y * sin(back), g.y * cos(back) - g.x * sin(back));
  return vec3(side * d, c * g.x + s * g.y, c * g.y - s * g.x);
}
vec2 hapticUiUnitFrame(vec2 position, vec2 size, vec2 halfSize) {
  vec2 q = (position - 0.5 * size) / halfSize;
  return vec2(q.x, -q.y);
}
float hapticUiUnitToPixels(vec3 unit, vec2 halfSize) {
  return unit.x / max(length(unit.yz / halfSize), 1e-6);
}
float hapticUiPolygonDistance(vec2 position, vec2 size, float sides, float radius, float rotation) {
  vec2 halfSize = max(0.5 * abs(size), vec2(1e-4));
  float n = max(floor(sides + 0.5), 3.0);
  float halfAngle = 3.141592653589793 / n;
  float inradius = cos(halfAngle);
  // Corner Radius in the unit frame, at most the inradius. The polygon shrinks by it and grows back round, so its
  // rounded corners stay inside the sharp polygon.
  float r = clamp(radius / min(halfSize.x, halfSize.y), 0.0, inradius);
  float outer = 1.0 - r / inradius;
  vec3 unit = hapticUiSectorDistance(hapticUiUnitFrame(position, size, halfSize), n, rotation,
    vec2(0.0, outer), outer * inradius * vec2(sin(halfAngle), inradius));
  return hapticUiUnitToPixels(vec3(unit.x - r, unit.yz), halfSize);
}
float hapticUiStarDistance(vec2 position, vec2 size, float points, float innerRadius, float rotation) {
  vec2 halfSize = max(0.5 * abs(size), vec2(1e-4));
  float n = max(floor(points + 0.5), 3.0);
  float halfAngle = 3.141592653589793 / n;
  vec3 unit = hapticUiSectorDistance(hapticUiUnitFrame(position, size, halfSize), n, rotation,
    vec2(0.0, 1.0), clamp(innerRadius, 0.05, 1.0) * vec2(sin(halfAngle), cos(halfAngle)));
  return hapticUiUnitToPixels(unit, halfSize);
}
`;

/** Line: the exact signed distance to a segment from Start to End widened by half of Thickness, so its caps are round. */
export const USER_INTERFACE_LINE_GLSL = `
float hapticUiLineDistance(vec2 position, vec2 start, vec2 end, float thickness) {
  vec2 p = position - start;
  vec2 line = end - start;
  float t = clamp(dot(p, line) / max(dot(line, line), 1e-12), 0.0, 1.0);
  return length(p - line * t) - 0.5 * max(thickness, 0.0);
}
`;

/**
 * Progress masks over a UV, 1 over the filled part, antialiased over one pixel at each edge (the pixel's size in the
 * mask's own measure, from screen derivatives taken before any selection), exactly 0 at Progress ≤ 0 and exactly 1 at
 * Progress ≥ 1.
 *
 * Linear: t = dot(uv − 0.5, d) / (|d.x| + |d.y|) + 0.5 along Direction d in UV (a zero direction counts as (1, 0); V runs
 * down, so (0, 1) fills from the top), filled where t < Progress: saturate((Progress − t) / pixel + 0.5).
 *
 * Radial: the turn about the UV centre from Start Angle, clockwise from up as the eye sees it (UV turned to y up),
 * filled where it is below Progress. The
 * pixel's size in turns comes from d(atan(x, y)) = (y dx − x dy) / |p|², which has no seam; turns past the middle of
 * the gap count back from the start, so both edges antialias: saturate(min(t, Progress − t) / pixel + 0.5).
 */
export const USER_INTERFACE_PROGRESS_GLSL = `
float hapticUiProgressMask(float progress, float mask) {
  return progress <= 0.0 ? 0.0 : (progress >= 1.0 ? 1.0 : mask);
}
float hapticUiLinearProgress(vec2 uv, float progress, vec2 direction) {
  vec2 d = direction.x == 0.0 && direction.y == 0.0 ? vec2(1.0, 0.0) : direction;
  float t = dot(uv - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5;
  float pixel = max(length(vec2(dFdx(t), dFdy(t))), 1e-6);
  return hapticUiProgressMask(progress, clamp((progress - t) / pixel + 0.5, 0.0, 1.0));
}
float hapticUiRadialProgress(vec2 uv, float progress, float startAngle) {
  vec2 p = vec2(uv.x - 0.5, 0.5 - uv.y);
  vec2 px = dFdx(p);
  vec2 py = dFdy(p);
  float turnsPerRadian = 0.15915494309189535;
  float pixel = max(length(vec2(p.y * px.x - p.x * px.y, p.y * py.x - p.x * py.y)) * turnsPerRadian / max(dot(p, p), 1e-12), 1e-6);
  float turn = fract(atan(p.x, p.x == 0.0 && p.y == 0.0 ? 1.0 : p.y) * turnsPerRadian - startAngle / 360.0);
  float t = turn > 0.5 * (1.0 + progress) ? turn - 1.0 : turn;
  return hapticUiProgressMask(progress, clamp(min(t, progress - t) / pixel + 0.5, 0.0, 1.0));
}
`;

const DERIVATIVES_EXTENSION = "#extension GL_OES_standard_derivatives : enable";

function input(point: NodeMaterialConnectionPoint, fallback: string): string {
  return point.isConnected ? point.associatedVariableName : fallback;
}

export type UserInterfaceShape = "roundedRectangle" | "ellipse" | "polygon" | "star" | "line";

/** Each shape's inputs after Position and Size (Line has no Size), with the GLSL each reads while unwired. */
const SHAPE_INPUTS: Readonly<Record<UserInterfaceShape, readonly (readonly [id: string, type: Types, unwired: string])[]>> = {
  roundedRectangle: [["radius", Types.Vector4, "vec4(8.0)"], ["border", Types.Float, "0.0"]],
  ellipse: [["border", Types.Float, "0.0"]],
  polygon: [["sides", Types.Float, "6.0"], ["radius", Types.Float, "0.0"], ["rotation", Types.Float, "0.0"], ["border", Types.Float, "0.0"]],
  star: [["points", Types.Float, "5.0"], ["innerRadius", Types.Float, "0.5"], ["rotation", Types.Float, "0.0"], ["border", Types.Float, "0.0"]],
  line: [["start", Types.Vector2, "vec2(0.0)"], ["end", Types.Vector2, "vec2(100.0)"], ["thickness", Types.Float, "4.0"], ["border", Types.Float, "0.0"]],
};

/**
 * Rounded Rectangle, Ellipse, Polygon, Star and Line: Fill, Border and Distance (Pixels) of a shape of Size at
 * Position, both in pixels (a Line's Start and End are in Position's pixels). The compiler wires Element Position and
 * Element Size into an unwired Position or Size. Binds nothing.
 */
export class UserInterfaceShapeBlock extends NodeMaterialBlock {
  readonly shape: UserInterfaceShape;
  constructor(name: string, shape: UserInterfaceShape = "roundedRectangle") {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.shape = shape;
    this.registerInput("position", Types.Vector2);
    if (shape !== "line") this.registerInput("size", Types.Vector2);
    for (const [id, type] of SHAPE_INPUTS[shape]) this.registerInput(id, type, true);
    this.registerOutput("fill", Types.Float);
    this.registerOutput("borderMask", Types.Float);
    this.registerOutput("distance", Types.Float);
  }
  get position() { return this._inputs[0]!; }
  /** Absent on a Line. */
  get size() { return this.getInputByName("size"); }
  /** The shape's own inputs by pin id (`SHAPE_INPUTS`). */
  get shapeInputs(): Record<string, NodeMaterialConnectionPoint> {
    return Object.fromEntries(SHAPE_INPUTS[this.shape].map(([id]) => [id, this.getInputByName(id)!]));
  }
  get fill() { return this._outputs[0]!; }
  get borderMask() { return this._outputs[1]!; }
  get distance() { return this._outputs[2]!; }
  override getClassName(): string { return "UserInterfaceShapeBlock"; }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state._emitFunction("hapticUiShape", USER_INTERFACE_SHAPE_GLSL, "// User Interface shapes");
    if (this.shape === "polygon" || this.shape === "star") {
      state._emitFunction("hapticUiPolygon", USER_INTERFACE_POLYGON_GLSL, "// User Interface polygon and star");
    } else if (this.shape === "line") {
      state._emitFunction("hapticUiLine", USER_INTERFACE_LINE_GLSL, "// User Interface line");
    }
    const at = [this.position.associatedVariableName, ...(this.size ? [this.size.associatedVariableName] : [])];
    // Every shape's last input is Border Width, which `hapticUiShape` reads; the others go to its distance function.
    const own = SHAPE_INPUTS[this.shape].map(([id, , unwired]) => input(this.getInputByName(id)!, unwired));
    const border = own.pop()!;
    const name = { roundedRectangle: "RoundedRectangle", ellipse: "Ellipse", polygon: "Polygon", star: "Star", line: "Line" }[this.shape];
    const distance = `hapticUi${name}Distance(${[...at, ...own].join(", ")})`;
    const shape = state._getFreeVariableName("uiShape");
    state.compilationString += `${state._declareLocalVar(shape, Types.Vector3)} = hapticUiShape(${distance}, ${border});\n`;
    state.compilationString += `${state._declareOutput(this.fill)} = ${shape}.x;\n`;
    state.compilationString += `${state._declareOutput(this.borderMask)} = ${shape}.y;\n`;
    state.compilationString += `${state._declareOutput(this.distance)} = ${shape}.z;\n`;
    return this;
  }
}
RegisterClass("BABYLON.UserInterfaceShapeBlock", UserInterfaceShapeBlock);

/**
 * Linear Progress (`uv`, `progress`, `direction`) and Radial Progress (`uv`, `progress`, `startAngle` in degrees): the
 * Mask of the filled part. The compiler wires Element UV into an unwired UV. Binds nothing.
 */
export class UserInterfaceProgressBlock extends NodeMaterialBlock {
  readonly kind: "linear" | "radial";
  constructor(name: string, kind: "linear" | "radial" = "linear") {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.kind = kind;
    this.registerInput("uv", Types.Vector2);
    this.registerInput("progress", Types.Float, true);
    // Direction (Linear) or Start Angle (Radial).
    this.registerInput(kind === "radial" ? "startAngle" : "direction", kind === "radial" ? Types.Float : Types.Vector2, true);
    this.registerOutput("mask", Types.Float);
  }
  get uv() { return this._inputs[0]!; }
  get progress() { return this._inputs[1]!; }
  get shaping() { return this._inputs[2]!; }
  get mask() { return this._outputs[0]!; }
  override getClassName(): string { return "UserInterfaceProgressBlock"; }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state._emitExtension("derivatives", DERIVATIVES_EXTENSION);
    state._emitFunction("hapticUiProgress", USER_INTERFACE_PROGRESS_GLSL, "// User Interface progress");
    const progress = input(this.progress, "0.5");
    const call = this.kind === "radial"
      ? `hapticUiRadialProgress(${this.uv.associatedVariableName}, ${progress}, ${input(this.shaping, "0.0")})`
      : `hapticUiLinearProgress(${this.uv.associatedVariableName}, ${progress}, ${input(this.shaping, "vec2(1.0, 0.0)")})`;
    state.compilationString += `${state._declareOutput(this.mask)} = ${call};\n`;
    return this;
  }
}
RegisterClass("BABYLON.UserInterfaceProgressBlock", UserInterfaceProgressBlock);
