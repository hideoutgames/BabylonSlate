import { DEFAULT_GRAVITY, globalParameterSelection, UNITS_PER_METRE } from "@haptic/core";
import { PARTICLE_REROUTE_NODE_TYPE } from "./reroute";
import type { ParticleGraphNode } from "./document";
import { PARTICLE_GLOBAL_PARAMETER_NODE_TYPE, particleGlobalParameterValueType } from "./global-parameter";
import {
  resizeParticleValue,
  type ParticleNumericType,
  type ParticleValueType,
} from "./types";

/**
 * Header role of a node. The editor maps it onto the shared particle stage
 * tokens (`PARTICLE_STAGE_ROLE` in `@haptic/ui`), so the graph spine and
 * the Basic module stack use one colour sequence.
 */
export type ParticleNodeRole =
  | "output"
  | "create"
  | "shape"
  | "update"
  | "input"
  | "value";

/** Roles that sit on the Particle spine (Create → Shape → Update → Emitter Output). */
export function isParticleSpineRole(role: ParticleNodeRole): boolean {
  return role === "output" || role === "create" || role === "shape" || role === "update";
}

export type ParticlePinType =
  | { kind: ParticleValueType }
  /** A Reroute's pin: the canvas types it from its wires; collapsed away before validation and lowering. */
  | { kind: "wildcard" }
  | {
      kind: "generic";
      /** Non-Float types the group accepts (Float always splats in). Default: every numeric type. */
      accepts?: readonly ParticleNumericType[];
      /** Type of the group when no non-Float input is wired. Default Float. */
      fallback?: ParticleNumericType;
    };

export interface ParticlePinDefinition {
  /** camelCase, unique across the inputs and outputs of one node. */
  id: string;
  /** Title Case display name. */
  name: string;
  type: ParticlePinType;
  /** Literal used while unwired. Omitted: the pin stays unconnected in Babylon. */
  defaultValue?: number[];
  /** Unwired with no authored default raises `particle.missingInput`. */
  required?: boolean;
  /** Per-component clamp applied by Details and by lowering. */
  min?: number;
  max?: number;
  /**
   * The range also bounds a wired value, and one that is not a number becomes `min`: lowering adds the bound. For
   * the Float inputs whose other values break a particle (Babylon divides by Lifetime; an invalid Radius loses it).
   */
  clampWired?: true;
  /** Pin typed by the node's `valueType` property (Random, Gradient). */
  followsValueType?: true;
  /** Unit shown verbatim after the Details label, such as `s` or `m/s`. */
  unit?: string;
}

export interface ParticleNodeDefinition {
  type: string;
  /** Title Case. */
  title: string;
  /** Title Case palette group. */
  category: string;
  /** Additional names accepted by Add Node search; never persisted. */
  searchAliases?: readonly string[];
  role: ParticleNodeRole;
  /** The protected Emitter Output. Exactly one per graph. */
  terminal?: true;
  /** Reads a per-particle attribute (stale outside a particle evaluation). */
  perParticleSource?: true;
  /** A vector system source, null until the system is simulating. */
  systemVectorSource?: true;
  inputs: readonly ParticlePinDefinition[];
  outputs: readonly ParticlePinDefinition[];
}

export const PARTICLE_OUTPUT_NODE_TYPE = "particle.output";

export type ParticleConditionTest =
  | "equal"
  | "notEqual"
  | "lessThan"
  | "greaterThan"
  | "lessOrEqual"
  | "greaterOrEqual"
  | "and"
  | "or"
  | "xor";

export const PARTICLE_CONDITION_TESTS: readonly {
  id: ParticleConditionTest;
  label: string;
}[] = [
  { id: "equal", label: "Equal" },
  { id: "notEqual", label: "Not Equal" },
  { id: "lessThan", label: "Less Than" },
  { id: "greaterThan", label: "Greater Than" },
  { id: "lessOrEqual", label: "Less or Equal" },
  { id: "greaterOrEqual", label: "Greater or Equal" },
  { id: "and", label: "And" },
  { id: "or", label: "Or" },
  { id: "xor", label: "Xor" },
];

export type ParticleRandomLock = "perParticle" | "everyRead";

export type ParticleMeshShapeSource = "ownerMesh" | "model";

/** Mesh Shape: the owning actor's first mesh with geometry, or a Model asset. */
export const PARTICLE_MESH_SHAPE_SOURCES: readonly {
  id: ParticleMeshShapeSource;
  label: string;
}[] = [
  { id: "ownerMesh", label: "Owner Mesh" },
  { id: "model", label: "Model" },
];

export type ParticleLocalVariableScope = "particle" | "loop";

/** Local Variable: one value per particle (its first read in each life), or one per frame for every particle. */
export const PARTICLE_LOCAL_VARIABLE_SCOPES: readonly {
  id: ParticleLocalVariableScope;
  label: string;
}[] = [
  { id: "particle", label: "Particle" },
  { id: "loop", label: "Loop" },
];

export const PARTICLE_RANDOM_LOCKS: readonly {
  id: ParticleRandomLock;
  label: string;
}[] = [
  { id: "perParticle", label: "Per Particle" },
  { id: "everyRead", label: "Every Read" },
];

export const PARTICLE_VALUE_TYPE_OPTIONS: readonly {
  id: ParticleNumericType;
  label: string;
}[] = [
  { id: "float", label: "Float" },
  { id: "vec2", label: "Vector2" },
  { id: "vec3", label: "Vector3" },
  { id: "color", label: "Color" },
];

/**
 * Babylon features deliberately left out of v1: type id → Title Case feature.
 * A document that holds one reports `particle.unsupportedNode` by name, and a
 * later version can enable it without renaming.
 */
export const PARTICLE_UNSUPPORTED_V1_TYPES: Readonly<Record<string, string>> = {
  "shape.custom": "Custom Shape",
  "update.flowMap": "Flow Map",
  "update.age": "Update Age",
  "math.floatToInt": "Float to Int",
};

const FLOAT: ParticlePinType = { kind: "float" };
const VEC2: ParticlePinType = { kind: "vec2" };
const VEC3: ParticlePinType = { kind: "vec3" };
const COLOR: ParticlePinType = { kind: "color" };
const PARTICLE: ParticlePinType = { kind: "particle" };
const GENERIC: ParticlePinType = { kind: "generic" };
/** Babylon's Color4 Max, Clamp, Step, Smooth Step and Divide are broken or throw. */
const GENERIC_NO_COLOR: ParticlePinType = {
  kind: "generic",
  accepts: ["float", "vec2", "vec3"],
};

/** Normalized Lerp blends directions: Vector2 or Vector3, Vector3 until wired. */
const NLERP_VECTOR: ParticlePinType = { kind: "generic", accepts: ["vec2", "vec3"], fallback: "vec3" };

/** Particle pins come first so the spine sits in the first pin row. */
const PARTICLE_IN: ParticlePinDefinition = {
  id: "particle",
  name: "Particle",
  type: PARTICLE,
  required: true,
};
const PARTICLE_OUT: ParticlePinDefinition = {
  id: "out",
  name: "Particle",
  type: PARTICLE,
};

const PARTICLE_SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "particle.create": ["spawn", "emit", "initialize"],
  "shape.sphere": ["hemisphere", "hemispheric"],
  "update.direction": ["velocity"],
  "update.angle": ["rotation", "update angle", "radians"],
  "update.angleDegrees": ["rotation", "update angle", "degrees"],
  "update.basicPosition": ["basic position update", "move", "velocity"],
  "update.basicColor": ["basic color update", "fade", "dead color"],
  "force.gravity": ["acceleration", "fall"],
  "force.attractor": ["attract", "magnet", "pull"],
  "sprite.setup": ["flipbook", "animation sheet", "texture sheet", "atlas"],
  "trigger.spawn": ["sub emitter", "sub-emitter", "trigger", "particle trigger", "on death", "on spawn"],
  "update.basicSprite": ["basic sprite update", "flipbook", "animate sprite"],
  "update.spriteCell": ["cell index", "sprite frame"],
  "update.dynamicParameters": ["dynamic material parameters", "dynamic parameter", "material parameter"],
  "input.contextual.direction": ["velocity"],
  "input.contextual.normalizedAge": ["age gradient", "life ratio"],
  "input.contextual.angle": ["rotation", "angle", "radians"],
  "input.contextual.angleDegrees": ["rotation", "angle", "degrees"],
  "input.system.deltaTime": ["delta", "dt"],
  "random.range": ["rand", "noise value"],
  "gradient.sample": ["ramp", "color over life", "curve"],
  "math.add": ["+", "a + b", "plus", "sum"],
  "math.subtract": ["-", "a - b", "minus"],
  "math.multiply": ["*", "×", "a * b", "product", "scale"],
  "math.divide": ["/", "÷", "a / b", "quotient"],
  "math.max": ["max", "max(a,b)"],
  "math.min": ["min", "min(a,b)"],
  "math.mod": ["%", "mod", "a % b", "remainder"],
  "math.pow": ["^", "**", "pow", "a^b"],
  "math.lerp": ["mix", "lerp(a,b,t)"],
  "math.smoothstep": ["smoothstep"],
  "math.clamp": ["clamp(x,min,max)", "saturate"],
  "math.cos": ["cos", "cosine"],
  "math.sin": ["sin", "sine"],
  "math.tan": ["tan", "tangent"],
  "math.cosDegrees": ["cos", "cosd", "cosine degrees"],
  "math.sinDegrees": ["sin", "sind", "sine degrees"],
  "math.tanDegrees": ["tan", "tand", "tangent degrees"],
  "math.abs": ["abs", "|x|"],
  "math.sqrt": ["sqrt", "√"],
  "math.exp": ["exp", "e^x"],
  "math.exp2": ["exp2", "2^x"],
  "math.log": ["log", "ln"],
  "math.acos": ["acos", "arccosine"],
  "math.asin": ["asin", "arcsine"],
  "math.atan": ["atan", "arctangent"],
  "math.acosDegrees": ["acos", "acosd", "arccosine degrees"],
  "math.asinDegrees": ["asin", "asind", "arcsine degrees"],
  "math.atanDegrees": ["atan", "atand", "arctangent degrees"],
  "math.degrees": ["degrees", "rad2deg", "x * 180 / pi"],
  "math.radians": ["radians", "deg2rad", "x * pi / 180"],
  "math.ceil": ["ceil"],
  "math.fract": ["fract", "frac"],
  "math.negate": ["-x", "negative"],
  "math.oneMinus": ["1 - x", "invert"],
  "math.reciprocal": ["1/x", "inverse"],
  "logic.condition": ["if", "select", "compare", "<", ">", "=="],
  "vector.dot": ["dot"],
};

function withAliases(definition: ParticleNodeDefinition): ParticleNodeDefinition {
  const aliases = PARTICLE_SEARCH_ALIASES[definition.type];
  return aliases ? { ...definition, searchAliases: aliases } : definition;
}

function shapeNode(
  type: string,
  title: string,
  inputs: readonly ParticlePinDefinition[],
): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "Shape",
    role: "shape",
    inputs: [PARTICLE_IN, ...inputs],
    outputs: [PARTICLE_OUT],
  };
}

function updateNode(
  type: string,
  title: string,
  category: "Update" | "Forces",
  inputs: readonly ParticlePinDefinition[],
): ParticleNodeDefinition {
  return {
    type,
    title,
    category,
    role: "update",
    inputs: [PARTICLE_IN, ...inputs],
    outputs: [PARTICLE_OUT],
  };
}

function attributeNode(
  type: string,
  title: string,
  outType: ParticlePinType,
): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "Particle Attributes",
    role: "input",
    perParticleSource: true,
    inputs: [],
    outputs: [{ id: "out", name: title, type: outType }],
  };
}

function systemValueNode(
  type: string,
  title: string,
  outType: ParticlePinType,
): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "System Values",
    role: "input",
    ...(outType.kind === "vec3" ? { systemVectorSource: true as const } : {}),
    inputs: [],
    outputs: [{ id: "out", name: title, type: outType }],
  };
}

function constantNode(
  type: string,
  title: string,
  outType: ParticlePinType,
): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "Constants",
    role: "input",
    inputs: [],
    outputs: [{ id: "out", name: "Value", type: outType }],
  };
}

function binaryMath(
  type: string,
  title: string,
  pinType: ParticlePinType,
  bDefault: number,
): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "Math",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: pinType, defaultValue: [0] },
      { id: "b", name: "B", type: pinType, defaultValue: [bDefault] },
    ],
    outputs: [{ id: "out", name: "Out", type: pinType }],
  };
}

/** `defaultValue` keeps an unwired node defined (Reciprocal and Logarithm of 0 are infinite). */
function unaryMath(type: string, title: string, defaultValue = 0): ParticleNodeDefinition {
  return {
    type,
    title,
    category: "Math",
    role: "value",
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [defaultValue] }],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  };
}

const EMITTER_NODES: ParticleNodeDefinition[] = [
  {
    type: PARTICLE_OUTPUT_NODE_TYPE,
    title: "Emitter Output",
    category: "Emitter",
    role: "output",
    terminal: true,
    inputs: [
      PARTICLE_IN,
      {
        id: "emitRate",
        name: "Emit Rate",
        type: FLOAT,
        defaultValue: [30],
        min: 0,
        unit: "/s",
      },
    ],
    outputs: [],
  },
  {
    type: "particle.create",
    title: "Create Particle",
    category: "Emitter",
    role: "create",
    inputs: [
      { id: "emitPower", name: "Emit Power", type: FLOAT, defaultValue: [UNITS_PER_METRE] },
      { id: "lifetime", name: "Lifetime", type: FLOAT, defaultValue: [1], min: 0.01, clampWired: true, unit: "s" },
      {
        id: "color",
        name: "Color",
        type: COLOR,
        defaultValue: [1, 1, 1, 1],
      },
      { id: "deadColor", name: "Dead Color", type: COLOR, defaultValue: [0, 0, 0, 0] },
      { id: "size", name: "Size", type: FLOAT, defaultValue: [UNITS_PER_METRE], min: 0, clampWired: true },
      { id: "scale", name: "Scale", type: VEC2, defaultValue: [1, 1] },
      { id: "angle", name: "Angle (Radians)", type: FLOAT, defaultValue: [0], unit: "rad" },
    ],
    outputs: [PARTICLE_OUT],
  },
];

const DIRECTION_PAIR: readonly ParticlePinDefinition[] = [
  { id: "direction1", name: "Direction 1", type: VEC3 },
  { id: "direction2", name: "Direction 2", type: VEC3 },
];
const RADIUS: ParticlePinDefinition = { id: "radius", name: "Radius", type: FLOAT, defaultValue: [UNITS_PER_METRE], min: 0, clampWired: true };
const RADIUS_RANGE: ParticlePinDefinition = {
  id: "radiusRange",
  name: "Radius Range",
  type: FLOAT,
  defaultValue: [1],
  min: 0,
  max: 1,
  clampWired: true,
};
const DIRECTION_RANDOMIZER: ParticlePinDefinition = {
  id: "directionRandomizer",
  name: "Direction Randomizer",
  type: FLOAT,
  defaultValue: [0],
  min: 0,
  max: 1,
  clampWired: true,
};

const SHAPE_NODES: ParticleNodeDefinition[] = [
  shapeNode(
    "shape.point",
    "Point Shape",
    [
      { id: "direction1", name: "Direction 1", type: VEC3, defaultValue: [0, 1, 0] },
      { id: "direction2", name: "Direction 2", type: VEC3, defaultValue: [0, 1, 0] },
    ],
  ),
  shapeNode(
    "shape.mesh",
    "Mesh Shape",
    [
      { id: "direction1", name: "Direction 1", type: VEC3, defaultValue: [0, 1, 0] },
      { id: "direction2", name: "Direction 2", type: VEC3, defaultValue: [0, 1, 0] },
    ],
  ),
  shapeNode(
    "shape.box",
    "Box Shape",
    [
      { id: "direction1", name: "Direction 1", type: VEC3, defaultValue: [0, 1, 0] },
      { id: "direction2", name: "Direction 2", type: VEC3, defaultValue: [0, 1, 0] },
      { id: "boxMin", name: "Box Min", type: VEC3, defaultValue: [-0.5 * UNITS_PER_METRE, -0.5 * UNITS_PER_METRE, -0.5 * UNITS_PER_METRE] },
      { id: "boxMax", name: "Box Max", type: VEC3, defaultValue: [0.5 * UNITS_PER_METRE, 0.5 * UNITS_PER_METRE, 0.5 * UNITS_PER_METRE] },
    ],
  ),
  shapeNode(
    "shape.sphere",
    "Sphere Shape",
    [RADIUS, RADIUS_RANGE, DIRECTION_RANDOMIZER, ...DIRECTION_PAIR],
  ),
  shapeNode(
    "shape.cone",
    "Cone Shape",
    [
      RADIUS,
      {
        id: "angle",
        name: "Angle (Radians)",
        type: FLOAT,
        defaultValue: [Math.PI / 6],
        min: 0.01,
        max: Math.PI,
        clampWired: true,
        unit: "rad",
      },
      RADIUS_RANGE,
      { id: "heightRange", name: "Height Range", type: FLOAT, defaultValue: [1], min: 0, max: 1, clampWired: true },
      DIRECTION_RANDOMIZER,
      ...DIRECTION_PAIR,
    ],
  ),
  shapeNode(
    "shape.cylinder",
    "Cylinder Shape",
    [
      RADIUS,
      { id: "height", name: "Height", type: FLOAT, defaultValue: [UNITS_PER_METRE], min: 0, clampWired: true },
      RADIUS_RANGE,
      DIRECTION_RANDOMIZER,
      ...DIRECTION_PAIR,
    ],
  ),
];

const UPDATE_NODES: ParticleNodeDefinition[] = [
  updateNode("update.position", "Update Position", "Update", [{ id: "position", name: "Position", type: VEC3, required: true }]),
  updateNode("update.direction", "Update Direction", "Update", [{ id: "direction", name: "Direction", type: VEC3, required: true }]),
  updateNode("update.color", "Update Color", "Update", [{ id: "color", name: "Color", type: COLOR, required: true }]),
  updateNode("update.size", "Update Size", "Update", [{ id: "size", name: "Size", type: FLOAT, required: true }]),
  updateNode("update.scale", "Update Scale", "Update", [{ id: "scale", name: "Scale", type: VEC2, required: true }]),
  updateNode("update.angle", "Update Angle (Radians)", "Update", [{ id: "angle", name: "Angle", type: FLOAT, required: true, unit: "rad" }]),
  updateNode("update.angleDegrees", "Update Angle (Degrees)", "Update", [{ id: "angle", name: "Angle", type: FLOAT, required: true, unit: "°" }]),
  updateNode("update.basicPosition", "Apply Velocity", "Update", []),
  updateNode("update.basicColor", "Fade to Dead Color", "Update", []),
  updateNode("update.alignAngle", "Align Angle", "Update", []),
  updateNode(
    "force.gravity",
    "Gravity",
    "Forces",
    [{ id: "acceleration", name: "Acceleration", type: VEC3, defaultValue: [...DEFAULT_GRAVITY] }],
  ),
  updateNode(
    "update.noise",
    "Noise",
    "Forces",
    [{ id: "strength", name: "Strength", type: VEC3, defaultValue: [2 * UNITS_PER_METRE, 2 * UNITS_PER_METRE, 2 * UNITS_PER_METRE] }],
  ),
  {
    type: "sprite.setup",
    title: "Sprite Sheet",
    category: "Update",
    role: "update",
    inputs: [PARTICLE_IN],
    outputs: [PARTICLE_OUT],
  },
  updateNode(
    "update.basicSprite",
    "Animate Sprite Sheet",
    "Update",
    [],
  ),
  updateNode(
    "update.spriteCell",
    "Update Sprite Cell",
    "Update",
    [{ id: "cell", name: "Cell", type: FLOAT, defaultValue: [0] }],
  ),
  // What the Material's Dynamic Parameter node reads; 1 is what it reads where nothing sets it.
  updateNode(
    "update.dynamicParameters",
    "Update Dynamic Parameters",
    "Update",
    [1, 2, 3, 4].map((number) => ({ id: `param${number}`, name: `Param ${number}`, type: FLOAT, defaultValue: [1] })),
  ),
  {
    type: "trigger.spawn",
    title: "Spawn Emitter",
    category: "Update",
    role: "update",
    inputs: [PARTICLE_IN, { id: "condition", name: "Condition", type: FLOAT, defaultValue: [0] }],
    outputs: [PARTICLE_OUT],
  },
  updateNode(
    "force.attractor",
    "Attractor",
    "Forces",
    [
      { id: "position", name: "Position", type: VEC3, defaultValue: [0, 0, 0] },
      { id: "strength", name: "Strength", type: FLOAT, defaultValue: [1] },
    ],
  ),
];

const INPUT_NODES: ParticleNodeDefinition[] = [
  attributeNode("input.contextual.position", "Position", VEC3),
  attributeNode("input.contextual.direction", "Direction", VEC3),
  attributeNode("input.contextual.scaledDirection", "Scaled Direction", VEC3),
  attributeNode("input.contextual.age", "Age", FLOAT),
  attributeNode("input.contextual.lifetime", "Lifetime", FLOAT),
  attributeNode("input.contextual.normalizedAge", "Normalized Age", FLOAT),
  attributeNode("input.contextual.color", "Particle Color", COLOR),
  attributeNode("input.contextual.initialColor", "Initial Color", COLOR),
  attributeNode("input.contextual.deadColor", "Dead Color", COLOR),
  attributeNode("input.contextual.size", "Size", FLOAT),
  attributeNode("input.contextual.scale", "Scale", VEC2),
  attributeNode("input.contextual.angle", "Angle (Radians)", FLOAT),
  attributeNode("input.contextual.angleDegrees", "Angle (Degrees)", FLOAT),
  systemValueNode("input.system.time", "Time", FLOAT),
  systemValueNode("input.system.deltaTime", "Delta Time", FLOAT),
  systemValueNode("input.system.emitterPosition", "Emitter Position", VEC3),
  systemValueNode("input.system.cameraPosition", "Camera Position", VEC3),
  constantNode("const.float", "Float", FLOAT),
  constantNode("const.vec2", "Vector2", VEC2),
  constantNode("const.vec3", "Vector3", VEC3),
  constantNode("const.color", "Color", COLOR),
  {
    type: "input.parameter",
    title: "Parameter",
    category: "Parameter",
    role: "input",
    inputs: [],
    outputs: [{ id: "out", name: "Value", type: FLOAT, followsValueType: true }],
  },
  {
    type: "global.parameter",
    title: "Global Parameter",
    category: "Parameter",
    role: "input",
    inputs: [],
    outputs: [{ id: "out", name: "Value", type: FLOAT, followsValueType: true }],
  },
];

const UTILITY_NODES: ParticleNodeDefinition[] = [
  {
    type: PARTICLE_REROUTE_NODE_TYPE,
    title: "Reroute",
    category: "Utility",
    role: "value",
    searchAliases: ["knot", "redirect", "wire"],
    inputs: [{ id: "in", name: "In", type: { kind: "wildcard" } }],
    outputs: [{ id: "out", name: "Out", type: { kind: "wildcard" } }],
  },
  {
    type: "random.range",
    title: "Random",
    category: "Utility",
    role: "value",
    inputs: [
      { id: "min", name: "Min", type: FLOAT, defaultValue: [0], followsValueType: true },
      { id: "max", name: "Max", type: FLOAT, defaultValue: [1], followsValueType: true },
    ],
    outputs: [{ id: "out", name: "Value", type: FLOAT, followsValueType: true }],
  },
  {
    type: "gradient.sample",
    title: "Gradient",
    category: "Utility",
    role: "value",
    inputs: [{ id: "ratio", name: "Ratio", type: FLOAT, defaultValue: [0], min: 0, max: 1 }],
    outputs: [{ id: "out", name: "Value", type: COLOR, followsValueType: true }],
  },
  {
    type: "utility.localVariable",
    title: "Local Variable",
    category: "Utility",
    role: "value",
    searchAliases: ["cache", "store", "remember", "variable"],
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [0], required: true }],
    outputs: [{ id: "out", name: "Value", type: GENERIC }],
  },
];

const MATH_NODES: ParticleNodeDefinition[] = [
  binaryMath("math.add", "Add", GENERIC, 0),
  binaryMath("math.subtract", "Subtract", GENERIC, 0),
  binaryMath("math.multiply", "Multiply", GENERIC, 1),
  binaryMath("math.divide", "Divide", GENERIC_NO_COLOR, 1),
  binaryMath("math.min", "Minimum", GENERIC, 0),
  binaryMath("math.max", "Maximum", GENERIC_NO_COLOR, 0),
  {
    type: "math.mod",
    title: "Modulo",
    category: "Math",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: FLOAT, defaultValue: [0] },
      { id: "b", name: "B", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "math.pow",
    title: "Power",
    category: "Math",
    role: "value",
    inputs: [
      { id: "base", name: "Base", type: FLOAT, defaultValue: [0] },
      { id: "exponent", name: "Exponent", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "math.lerp",
    title: "Lerp",
    category: "Math",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: GENERIC, defaultValue: [0] },
      { id: "b", name: "B", type: GENERIC, defaultValue: [1] },
      { id: "alpha", name: "Alpha", type: FLOAT, defaultValue: [0], min: 0, max: 1 },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "math.nlerp",
    title: "Normalized Lerp",
    category: "Math",
    role: "value",
    searchAliases: ["nlerp", "slerp", "direction lerp"],
    inputs: [
      { id: "a", name: "A", type: NLERP_VECTOR, defaultValue: [0] },
      { id: "b", name: "B", type: NLERP_VECTOR, defaultValue: [1] },
      { id: "alpha", name: "Alpha", type: FLOAT, defaultValue: [0.5], min: 0, max: 1 },
    ],
    outputs: [{ id: "out", name: "Out", type: NLERP_VECTOR }],
  },
  {
    type: "math.smoothstep",
    title: "Smooth Step",
    category: "Math",
    role: "value",
    inputs: [
      { id: "value", name: "Value", type: GENERIC_NO_COLOR, defaultValue: [0] },
      { id: "edgeA", name: "Edge A", type: FLOAT, defaultValue: [0] },
      { id: "edgeB", name: "Edge B", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC_NO_COLOR }],
  },
  {
    type: "math.step",
    title: "Step",
    category: "Math",
    role: "value",
    inputs: [
      { id: "value", name: "Value", type: GENERIC_NO_COLOR, defaultValue: [0] },
      { id: "edge", name: "Edge", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC_NO_COLOR }],
  },
  {
    type: "math.clamp",
    title: "Clamp",
    category: "Math",
    role: "value",
    inputs: [
      { id: "value", name: "Value", type: GENERIC_NO_COLOR, defaultValue: [0] },
      { id: "min", name: "Min", type: FLOAT, defaultValue: [0] },
      { id: "max", name: "Max", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC_NO_COLOR }],
  },
  unaryMath("math.cos", "Cosine (Radians)"),
  unaryMath("math.cosDegrees", "Cosine (Degrees)"),
  unaryMath("math.sin", "Sine (Radians)"),
  unaryMath("math.sinDegrees", "Sine (Degrees)"),
  unaryMath("math.abs", "Absolute"),
  unaryMath("math.exp", "Exponential"),
  unaryMath("math.exp2", "Exponential 2"),
  unaryMath("math.round", "Round"),
  unaryMath("math.floor", "Floor"),
  unaryMath("math.ceil", "Ceiling"),
  unaryMath("math.sqrt", "Square Root"),
  unaryMath("math.log", "Logarithm", 1),
  unaryMath("math.tan", "Tangent (Radians)"),
  unaryMath("math.tanDegrees", "Tangent (Degrees)"),
  unaryMath("math.atan", "Arctangent (Radians)"),
  unaryMath("math.atanDegrees", "Arctangent (Degrees)"),
  unaryMath("math.acos", "Arccosine (Radians)"),
  unaryMath("math.acosDegrees", "Arccosine (Degrees)"),
  unaryMath("math.asin", "Arcsine (Radians)"),
  unaryMath("math.asinDegrees", "Arcsine (Degrees)"),
  unaryMath("math.sign", "Sign"),
  unaryMath("math.negate", "Negate"),
  unaryMath("math.oneMinus", "One Minus"),
  unaryMath("math.reciprocal", "Reciprocal", 1),
  unaryMath("math.degrees", "Radians to Degrees"),
  unaryMath("math.radians", "Degrees to Radians"),
  unaryMath("math.fract", "Fraction"),
];

const VECTOR_NODES: ParticleNodeDefinition[] = [
  {
    type: "vector.length",
    title: "Length",
    category: "Vector",
    role: "value",
    inputs: [{ id: "value", name: "Value", type: VEC3, defaultValue: [0, 0, 0] }],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "vector.dot",
    title: "Dot Product",
    category: "Vector",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: VEC3, defaultValue: [0, 0, 0] },
      { id: "b", name: "B", type: VEC3, defaultValue: [0, 0, 0] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "vector.distance",
    title: "Distance",
    category: "Vector",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: VEC3, defaultValue: [0, 0, 0] },
      { id: "b", name: "B", type: VEC3, defaultValue: [0, 0, 0] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "vector.split",
    title: "Split",
    category: "Vector",
    role: "value",
    inputs: [
      {
        id: "value",
        name: "Value",
        type: { kind: "generic", accepts: ["vec2", "vec3", "color"], fallback: "color" },
        required: true,
      },
    ],
    outputs: [
      { id: "x", name: "X", type: FLOAT },
      { id: "y", name: "Y", type: FLOAT },
      { id: "z", name: "Z", type: FLOAT },
      { id: "w", name: "W", type: FLOAT },
    ],
  },
  {
    type: "vector.combine",
    title: "Combine",
    category: "Vector",
    role: "value",
    inputs: [
      { id: "x", name: "X", type: FLOAT, defaultValue: [0] },
      { id: "y", name: "Y", type: FLOAT, defaultValue: [0] },
      { id: "z", name: "Z", type: FLOAT, defaultValue: [0] },
      { id: "w", name: "W", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [
      { id: "xy", name: "XY", type: VEC2 },
      { id: "xyz", name: "XYZ", type: VEC3 },
      { id: "color", name: "Color", type: COLOR },
    ],
  },
];

const LOGIC_NODES: ParticleNodeDefinition[] = [
  {
    type: "logic.condition",
    title: "Condition",
    category: "Logic",
    role: "value",
    inputs: [
      { id: "a", name: "A", type: FLOAT, defaultValue: [0] },
      { id: "b", name: "B", type: FLOAT, defaultValue: [0] },
      { id: "whenTrue", name: "When True", type: GENERIC, defaultValue: [1] },
      { id: "whenFalse", name: "When False", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
];

export const PARTICLE_CATALOG: readonly ParticleNodeDefinition[] = [
  ...EMITTER_NODES,
  ...SHAPE_NODES,
  ...UPDATE_NODES,
  ...INPUT_NODES,
  ...UTILITY_NODES,
  ...MATH_NODES,
  ...VECTOR_NODES,
  ...LOGIC_NODES,
].map(withAliases);

const BY_TYPE = new Map(PARTICLE_CATALOG.map((definition) => [definition.type, definition]));

/** Node types whose pins follow `properties.valueType`, with their default type. */
const VALUE_TYPE_DEFAULTS: Readonly<Record<string, ParticleNumericType>> = {
  "random.range": "float",
  "gradient.sample": "color",
  "input.parameter": "float",
  "global.parameter": "float",
};

/** `properties.valueType` of a Random or Gradient node, with the node's default. */
export function particleNodeValueType(
  type: string,
  properties: Record<string, unknown>,
): ParticleNumericType | undefined {
  const fallback = VALUE_TYPE_DEFAULTS[type];
  if (!fallback) return undefined;
  const value = properties.valueType;
  // A Global Parameter keeps its parameter's own type; a Vector4 is read on the graph's Color type.
  if (value === "vec4" && type === PARTICLE_GLOBAL_PARAMETER_NODE_TYPE) return particleGlobalParameterValueType(value);
  return value === "float" || value === "vec2" || value === "vec3" || value === "color"
    ? value
    : fallback;
}

function typedPin(pin: ParticlePinDefinition, valueType: ParticleNumericType): ParticlePinDefinition {
  if (!pin.followsValueType) return pin;
  return {
    ...pin,
    type: { kind: valueType },
    ...(pin.defaultValue ? { defaultValue: resizeParticleValue(pin.defaultValue, valueType) } : {}),
  };
}

export type ParticleAngleUnit = "radians" | "degrees";

export const PARTICLE_ANGLE_UNIT_OPTIONS: readonly {
  id: ParticleAngleUnit;
  label: string;
}[] = [
  { id: "radians", label: "Radians" },
  { id: "degrees", label: "Degrees" },
];

/**
 * Node types whose angle pin follows `properties.angleUnit`, and that pin's id (catalog pins are radians).
 */
const ANGLE_UNIT_PINS: Readonly<Record<string, string>> = {
  "particle.create": "angle",
  "shape.cone": "angle",
};

/** The pin id an `angleUnit` property switches, if the node type has one. */
export function particleAngleUnitPin(type: string): string | undefined {
  return Object.hasOwn(ANGLE_UNIT_PINS, type) ? ANGLE_UNIT_PINS[type]! : undefined;
}

/** `properties.angleUnit` of a node with an angle pin, defaulting to radians; undefined for other nodes. */
export function particleNodeAngleUnit(
  type: string,
  properties: Record<string, unknown>,
): ParticleAngleUnit | undefined {
  if (!particleAngleUnitPin(type)) return undefined;
  return properties.angleUnit === "degrees" ? "degrees" : "radians";
}

/** Radians → degrees, rounded to micro-degrees so converted bounds read cleanly (π/6 is 30, not 30.000000000000004). */
export function particleRadiansToDegrees(radians: number): number {
  return Math.round((radians * 180) / Math.PI * 1e6) / 1e6;
}

export function particleDegreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function degreesPin(pin: ParticlePinDefinition): ParticlePinDefinition {
  const convert = (value: number | undefined) => (value === undefined ? undefined : particleRadiansToDegrees(value));
  const min = convert(pin.min);
  const max = convert(pin.max);
  return {
    ...pin,
    name: pin.name.replace("(Radians)", "(Degrees)"),
    unit: "°",
    ...(pin.defaultValue ? { defaultValue: pin.defaultValue.map((value) => particleRadiansToDegrees(value)) } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
}

/**
 * Definition for one node, with Random and Gradient pins typed by `valueType` and an
 * `angleUnit` of degrees showing the angle pin, its default and its bounds in degrees.
 */
export function particleNodeDefinitionFor(
  node: Pick<ParticleGraphNode, "type" | "properties">,
): ParticleNodeDefinition | undefined {
  const definition = BY_TYPE.get(node.type);
  if (!definition) return undefined;
  // A Global Parameter node has an output only once it reads a parameter.
  if (node.type === PARTICLE_GLOBAL_PARAMETER_NODE_TYPE && !globalParameterSelection(node.properties)) {
    return { ...definition, outputs: [] };
  }
  if (particleNodeAngleUnit(node.type, node.properties) === "degrees") {
    const pinId = ANGLE_UNIT_PINS[node.type]!;
    return {
      ...definition,
      inputs: definition.inputs.map((pin) => (pin.id === pinId ? degreesPin(pin) : pin)),
    };
  }
  const valueType = particleNodeValueType(node.type, node.properties);
  if (!valueType) return definition;
  return {
    ...definition,
    inputs: definition.inputs.map((pin) => typedPin(pin, valueType)),
    outputs: definition.outputs.map((pin) => typedPin(pin, valueType)),
  };
}

export const PARTICLE_PARAMETER_NODE_TYPE = "input.parameter";

/**
 * Add Node entries: every catalog node except the protected Emitter Output and the bare
 * Parameter node, which Add Node offers once per declared parameter instead.
 */
export function particlePaletteEntries(): ParticleNodeDefinition[] {
  return PARTICLE_CATALOG.filter((definition) => !definition.terminal && definition.type !== PARTICLE_PARAMETER_NODE_TYPE);
}
