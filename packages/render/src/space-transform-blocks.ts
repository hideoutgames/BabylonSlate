import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { spaceTransform, VECTOR_TRANSFORM_TYPE, type MaterialSpace } from "@haptic/shader-graph";
import { FormulaBlock, type FormulaHelper } from "./formula-block";
import { WorldTangentBlock } from "./surface-tangent-block";

/**
 * The surface's tangent frame in the world, as Normal Map bends by it: X along growing U, Y toward the image's top, Z the
 * normal, each of length 1 and square to the others, so what goes into tangent space comes back as it was. From the
 * mesh's stored tangents, or per pixel from its positions and first UV where it has none. X and Y are (0, 0, 0) where
 * neither says them, and in the vertex stage of a mesh without tangents.
 */
export class TangentFrameBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Neutral);
    this.registerInput("worldNormal", Types.Vector3);
    this.registerInput("storedTangent", Types.Vector4);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("uv", Types.Vector2);
    for (const axis of ["X", "Y", "Z"]) this.registerOutput(`tangentSpace${axis}`, Types.Vector3);
  }
  get worldNormal() { return this._inputs[0]!; }
  /** `WorldTangentBlock`'s tangent and handedness. */
  get storedTangent() { return this._inputs[1]!; }
  get worldPosition() { return this._inputs[2]!; }
  get uv() { return this._inputs[3]!; }
  get axes() { return this._outputs; }
  override getClassName(): string { return "TangentFrameBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const [x, y, z] = this.axes.map((axis) => axis.associatedVariableName);
    const normal = this.worldNormal.associatedVariableName, stored = this.storedTangent.associatedVariableName;
    let code = `${state._declareOutput(this.axes[2]!)} = ${normal} / max(length(${normal}), 1e-9);\n`
      + `${state._declareOutput(this.axes[0]!)} = vec3(0.0);\n${state._declareOutput(this.axes[1]!)} = vec3(0.0);\n`;
    if (state.target === NodeMaterialBlockTargets.Fragment) {
      const p = `${this.worldPosition.associatedVariableName}.xyz`, uv = this.uv.associatedVariableName;
      const [du, dv, turn] = ["frameUvX", "frameUvY", "frameUvTurn"].map((name) => state._getFreeVariableName(name));
      code += `vec2 ${du} = dFdx(${uv}), ${dv} = dFdy(${uv});\nfloat ${turn} = sign(${du}.x * ${dv}.y - ${dv}.x * ${du}.y);\n`
        + `${x} = (dFdx(${p}) * ${dv}.y - dFdy(${p}) * ${du}.y) * ${turn};\n`
        + `${x} -= ${z} * dot(${z}, ${x});\n${x} /= max(length(${x}), 1e-12);\n`
        // V grows downward in the image.
        + `${y} = cross(${z}, ${x});\n${y} *= dot(${y}, (dFdy(${p}) * ${du}.x - dFdx(${p}) * ${dv}.x) * ${turn}) > 0.0 ? -1.0 : 1.0;\n`;
    }
    const along = state._getFreeVariableName("frameStored");
    code += `#ifdef TANGENT\nvec3 ${along} = ${stored}.xyz - ${z} * dot(${z}, ${stored}.xyz);\nif (length(${along}) > 1e-6) {\n`
      + `${x} = normalize(${along});\n${y} = cross(${z}, ${x}) * (${stored}.w < 0.0 ? -1.0 : 1.0);\n}\n#endif\n`;
    state.compilationString += code;
    return this;
  }
}

/** `v` told along the axes whose rows lead to the world: what those rows undo. (0, 0, 0) for axes that lie flat. */
const INTO_AXES: FormulaHelper = {
  name: "hapticIntoAxes",
  source: `vec3 hapticIntoAxes(mat3 rows, vec3 v) {
  vec3 x = cross(rows[1], rows[2]), y = cross(rows[2], rows[0]), z = cross(rows[0], rows[1]);
  float volume = dot(rows[0], x);
  bool flat_ = abs(volume) <= 1e-6 * length(rows[0]) * length(rows[1]) * length(rows[2]);
  return flat_ ? vec3(0.0) : (x * v.x + y * v.y + z * v.z) / volume;
}`,
};

/** What a transform reads of the surface, the mesh, the camera and the floating origin. */
export interface SpaceSources {
  worldNormal?: NodeMaterialConnectionPoint;
  worldPosition?: NodeMaterialConnectionPoint;
  uv?: NodeMaterialConnectionPoint;
  /** The stored tangent in the world, where the Material's plumbing has it, else the mesh's own and its matrix. */
  worldTangent4?: NodeMaterialConnectionPoint;
  localTangent?: NodeMaterialConnectionPoint;
  world?: NodeMaterialConnectionPoint;
  view?: NodeMaterialConnectionPoint;
  worldOrigin?: NodeMaterialConnectionPoint;
  /** A Decal's own frame: its tangent lies along the surface, and its axes say which way is up in its image. */
  decal?: { tangent: NodeMaterialConnectionPoint };
}

type Names = Readonly<Record<string, string>>;

/**
 * Vector Transform and Position Transform: one formula from the source to the destination through the world, a place
 * relative to the eye there as everything drawn is. Directions keep what a component's scale makes of their length.
 */
export function createSpaceTransform(
  name: string, node: { type: string; properties: Record<string, unknown> }, sources: SpaceSources,
  /** The rows from the component to the world, by whoever draws it (`MeshAxesBlock`, `DecalProjectionBlock`). */
  componentRows: () => { rows: readonly NodeMaterialConnectionPoint[]; blocks: NodeMaterialBlock[] },
): { block: FormulaBlock; blocks: NodeMaterialBlock[] } {
  const { source, destination } = spaceTransform(node), places = node.type !== VECTOR_TRANSFORM_TYPE;
  const blocks: NodeMaterialBlock[] = [], wired: Array<[pin: string, type: Types, point: NodeMaterialConnectionPoint]> = [];
  const used = source === destination ? new Set<MaterialSpace>() : new Set([source, destination]);
  if (used.has("tangent")) for (const [index, point] of tangentFrame(name, sources, componentRows, blocks).entries()) wired.push([`t${index}`, Types.Vector3, point]);
  if (used.has("local")) {
    const component = componentRows();
    blocks.push(...component.blocks);
    component.rows.forEach((row, index) => wired.push([`row${index}`, Types.Vector4, row]));
  }
  if (used.has("view")) wired.push(["view", Types.Matrix, need(sources.view, "camera")]);
  if (places && used.has("world") && sources.worldOrigin) wired.push(["origin", Types.Vector3, sources.worldOrigin]);

  const pins = ["value", ...wired.map(([pin]) => pin)];
  const block = new FormulaBlock(name, { value: Types.Vector3, ...Object.fromEntries(wired.map(([pin, type]) => [pin, type])) }, Types.Vector3,
    (...variables) => {
      const at: Names = Object.fromEntries(pins.map((pin, index) => [pin, variables[index]!]));
      return source === destination ? at.value! : (places ? placeTo : vectorTo)[destination]((places ? placeFrom : vectorFrom)[source](at.value!, at), at);
    }, used.has("local") && destination === "local" ? INTO_AXES : undefined);
  for (const [pin, , point] of wired) point.connectTo(block.getInputByName(pin)!);
  return { block, blocks: [...blocks, block] };
}

/**
 * Bump Offset: the UV moved by how far the view slants across the surface, times the height over the Reference Plane.
 * Not divided by how steeply the view falls, so the shift stays bounded at a grazing angle, as Unreal's does.
 */
export function createBumpOffset(
  name: string, sources: SpaceSources & { viewDirection?: NodeMaterialConnectionPoint }, componentRows: () => { rows: readonly NodeMaterialConnectionPoint[] },
): { block: FormulaBlock; blocks: NodeMaterialBlock[] } {
  const blocks: NodeMaterialBlock[] = [], [u, top] = tangentFrame(name, sources, componentRows, blocks);
  const block = new FormulaBlock(name, { uv: Types.Vector2, height: Types.Float, heightRatio: Types.Float, referencePlane: Types.Float, view: Types.Vector3, u: Types.Vector3, top: Types.Vector3 }, Types.Vector2,
    // V grows away from the image's top.
    (uv, height, ratio, plane, view, along, up) => `${uv} + vec2(dot(${view}, ${along}), -dot(${view}, ${up})) * (${ratio} * (${height} - ${plane}))`);
  need(sources.viewDirection, "camera").connectTo(block.getInputByName("view")!);
  u!.connectTo(block.getInputByName("u")!);
  top!.connectTo(block.getInputByName("top")!);
  return { block, blocks: [...blocks, block] };
}

const frame = (at: Names) => `mat3(${at.t0}, ${at.t1}, ${at.t2})`;
const rows = (at: Names) => `mat3(${at.row0}.xyz, ${at.row1}.xyz, ${at.row2}.xyz)`;
const origin = (at: Names, sign: string) => at.origin ? ` ${sign} ${at.origin}` : "";

const vectorFrom: Record<MaterialSpace, (v: string, at: Names) => string> = {
  tangent: (v, at) => `(${frame(at)} * ${v})`,
  local: (v, at) => `(${v} * ${rows(at)})`,
  world: (v) => v,
  // The camera's matrix only turns, so turned over it turns back.
  view: (v, at) => `(${v} * mat3(${at.view}))`,
};
const vectorTo: Record<MaterialSpace, (v: string, at: Names) => string> = {
  tangent: (v, at) => `${v} * ${frame(at)}`,
  local: (v, at) => `hapticIntoAxes(${rows(at)}, ${v})`,
  world: (v) => v,
  view: (v, at) => `mat3(${at.view}) * ${v}`,
};
const placeFrom: Record<MaterialSpace, (v: string, at: Names) => string> = {
  tangent: (v) => v,
  local: (v, at) => `(vec4(${v}, 1.0) * mat3x4(${at.row0}, ${at.row1}, ${at.row2}))`,
  world: (v, at) => `(${v}${origin(at, "-")})`,
  view: (v, at) => `((${v} - ${at.view}[3].xyz) * mat3(${at.view}))`,
};
const placeTo: Record<MaterialSpace, (v: string, at: Names) => string> = {
  tangent: (v) => v,
  local: (v, at) => `hapticIntoAxes(${rows(at)}, ${v} - vec3(${at.row0}.w, ${at.row1}.w, ${at.row2}.w))`,
  world: (v, at) => `${v}${origin(at, "+")}`,
  view: (v, at) => `(${at.view} * vec4(${v}, 1.0)).xyz`,
};

function need(point: NodeMaterialConnectionPoint | undefined, what: "surface" | "camera" = "surface"): NodeMaterialConnectionPoint {
  if (!point) throw new Error(`This Material has no ${what} to go by`);
  return point;
}

/** The axes of the surface's tangent space in the world: `TangentFrameBlock`'s, or a Decal's along its own X and Z. */
function tangentFrame(
  name: string, sources: SpaceSources, componentRows: () => { rows: readonly NodeMaterialConnectionPoint[] }, blocks: NodeMaterialBlock[],
): readonly NodeMaterialConnectionPoint[] {
  if (sources.decal) {
    // The image's top lies toward the decal's local Z.
    const across = new FormulaBlock(`${name}_bitangent`, { tangent: Types.Vector3, normal: Types.Vector3, row0: Types.Vector4, row1: Types.Vector4, row2: Types.Vector4 }, Types.Vector3,
      (tangent, normal, x, y, z) => `cross(${normal}, ${tangent}) * (dot(cross(${normal}, ${tangent}), vec3(${x}.z, ${y}.z, ${z}.z)) < 0.0 ? -1.0 : 1.0)`);
    sources.decal.tangent.connectTo(across.getInputByName("tangent")!);
    need(sources.worldNormal).connectTo(across.getInputByName("normal")!);
    componentRows().rows.forEach((row, index) => row.connectTo(across.getInputByName(`row${index}`)!));
    blocks.push(across);
    return [sources.decal.tangent, across.output, sources.worldNormal!];
  }
  const axes = new TangentFrameBlock(`${name}_frame`);
  let stored = sources.worldTangent4;
  if (!stored) {
    const tangent = new WorldTangentBlock(`${name}_tangent`);
    need(sources.localTangent).connectTo(tangent.tangent);
    need(sources.world).connectTo(tangent.world);
    blocks.push(tangent);
    stored = tangent.output;
  }
  need(sources.worldNormal).connectTo(axes.worldNormal);
  stored.connectTo(axes.storedTangent);
  need(sources.worldPosition).connectTo(axes.worldPosition);
  need(sources.uv).connectTo(axes.uv);
  blocks.push(axes);
  return axes.axes;
}

