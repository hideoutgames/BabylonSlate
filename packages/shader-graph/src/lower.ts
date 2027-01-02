import { APPEND_VECTOR_TYPE } from "./append-vector";
import { fnv1a, type QualityLevel } from "@haptic/core";
import {
  isNamedRerouteDeclarationType,
  isNamedRerouteUsageType,
  materialNodeDefinition,
  materialNodeSamplesTexture,
  materialNodeTakesCubeTexture,
  materialNodeTakesTextureAsset,
  namedRerouteDeclarationId,
  terminalNodeTypeFor,
  type MaterialDomain,
  type MaterialNodeDefinition,
  type MaterialPinDefinition,
} from "./catalog";
import type {
  MaterialDocument,
  MaterialEmitLight,
  MaterialFunctionDocument,
  MaterialGraphEdge,
  MaterialGraphNode,
} from "./document";
import { MATERIAL_GLOBAL_PARAMETER_NODE_TYPE } from "./global-parameter";
import { noiseCost } from "./noise-settings";
import { isMaterialTextureParameter, materialParameterName } from "./parameters";
import { createTypeResolver, type TypeResolver } from "./resolve";
import { isCompileTimeSwitch, QUALITY_SWITCH_TYPE, STATIC_SWITCH_PARAMETER_TYPE, STATIC_SWITCH_TYPE, staticSwitchValue } from "./static-switch";
import { attributeBlend, BLEND_ATTRIBUTES_TYPE, BREAK_ATTRIBUTES_TYPE, MAKE_ATTRIBUTES_TYPE, materialAttribute, OUTPUT_ATTRIBUTES_PIN, outputUsesAttributes, SET_ATTRIBUTES_TYPE } from "./material-attributes";
import { materialDefaultComponents, readMaterialPinDefault, readMaterialPinType, resolveMaterialPinDefault } from "./pin-defaults";
import { conversionFor, convertMaterialValue, isNumericType, type MaterialConversion, type MaterialValueType } from "./types";
import {
  checkMaterialDocument,
  type MaterialDiagnostic,
  type MaterialValidationContext,
} from "./validate";

/** Where a lowered operation came from, for diagnostics and graph focus. */
export interface MaterialOperationSource {
  /** Node id inside its own graph. */
  nodeId: string;
  /** Chain of `function.call` node ids that inlined it, outermost first. */
  callPath: string[];
  /** Function asset the node lives in, when it is not the material itself. */
  functionGuid?: string;
}

export type MaterialOperand =
  | {
      kind: "operation";
      operationId: string;
      pinId: string;
      conversions?: MaterialConversion[];
    }
  | {
      kind: "constant";
      type: MaterialValueType;
      value: number[];
      /**
       * The literal is hoisted (`hoistMaterialLiterals`): the program reads it from the Material's record, so it is a
       * bound value (`valueHash`), not code.
       */
      hoisted?: true;
      /** A number a switch passes on, as a wire would: an input that takes its own literal as a picked color takes this as it is. */
      wired?: true;
    };

export interface MaterialOperation {
  /** Namespaced id, unique across inlined function bodies. */
  id: string;
  nodeType: string;
  resolvedType: MaterialValueType;
  inputs: Record<string, MaterialOperand>;
  properties: Record<string, unknown>;
  source: MaterialOperationSource;
  /**
   * Set on a texture's source (a Texture Parameter, or a sample with a texture picked on it) that a sample reads as
   * Color: `only` where every reader does, `too` where others read its numbers as Data or in Custom GLSL. A `too` source
   * gives Color readers a texture of their own, at its Texture pin's id with `MATERIAL_COLOR_TEXTURE_PIN` after it.
   */
  colorTexture?: "only" | "too";
}

/** See `MaterialOperation.colorTexture`. */
export const MATERIAL_COLOR_TEXTURE_PIN = ":color";

/**
 * How a Material reads a texture: by the Filter of the Texture Sample it is picked on, smooth or each texel as a hard
 * square, and as the numbers it stores or as the colors they stand for, which the GPU then makes linear before it blends.
 * Or as the cube of a Cube Texture Sample or Cube Texture Parameter.
 */
export type MaterialTextureRead = "linear" | "nearest" | "linearColor" | "nearestColor" | "cube";

export interface MaterialTextureBinding {
  operationId: string;
  textureGuid: string;
  /** Set only when not `linear`. */
  read?: MaterialTextureRead;
}

/** The ways the readers of `operation`, a texture's source, take it. */
export function materialTextureReads({ nodeType, colorTexture, properties }: MaterialOperation): MaterialTextureRead[] {
  if (materialNodeTakesCubeTexture(nodeType)) return ["cube"];
  const filter = properties.filter === "nearest" ? "nearest" : "linear";
  return [...(colorTexture === "only" ? [] : [filter] as const), ...(colorTexture ? [`${filter}Color`] as const : [])];
}

/** The nodes that hand a texture on, and the pin they do it at. */
const TEXTURE_PINS: Readonly<Record<string, string>> = {
  "param.texture": "out", "texture.sample": "textureOut", "texture.sampleLod": "textureOut", "texture.sampleBias": "textureOut", "texture.sampleDerivatives": "textureOut",
};

/** Whether a node reads its texture as Color. Custom GLSL takes the numbers as they are stored. */
const readsColor = ({ nodeType, properties }: MaterialOperation) =>
  (materialNodeSamplesTexture(nodeType) || nodeType === "texture.triplanar") && properties.colorSpace !== "data";

/**
 * Finds how each texture's source is read (`colorTexture`), and wires every reader to the source itself, past the
 * samples that hand its texture on, at the texture it reads.
 */
function resolveTextureReads(operations: readonly MaterialOperation[]): void {
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  const readers = new Map<MaterialOperation, MaterialOperation[]>();
  const reads = (source: MaterialOperation, reader: MaterialOperation) => readers.set(source, [...readers.get(source) ?? [], reader]);
  /** The source of the texture `operand` carries, if it carries one. */
  const sourceOf = (operand: MaterialOperand | undefined): MaterialOperation | undefined => {
    const producer = operand?.kind === "operation" ? byId.get(operand.operationId) : undefined;
    if (!producer || operand?.kind !== "operation" || TEXTURE_PINS[producer.nodeType] !== operand.pinId) return undefined;
    return producer.inputs.texture ? sourceOf(producer.inputs.texture) : producer;
  };
  for (const operation of operations) {
    if (operation.nodeType !== "param.texture" && TEXTURE_PINS[operation.nodeType] && !operation.inputs.texture) reads(operation, operation);
    for (const [pinId, operand] of Object.entries(operation.inputs)) {
      const source = sourceOf(operand);
      if (!source) continue;
      operation.inputs[pinId] = { ...operand, operationId: source.id, pinId: TEXTURE_PINS[source.nodeType]! } as MaterialOperand;
      // Texture Size reads none of its texels, so it has no say in how they upload.
      if (operation.nodeType !== "texture.size") reads(source, operation);
    }
  }
  for (const [source, reading] of readers) {
    const colors = reading.filter(readsColor);
    if (colors.length) source.colorTexture = colors.length === reading.length ? "only" : "too";
    if (source.colorTexture !== "too") continue;
    const pin = TEXTURE_PINS[source.nodeType]!;
    for (const reader of colors) for (const [pinId, input] of Object.entries(reader.inputs)) {
      if (input.kind === "operation" && input.operationId === source.id && input.pinId === pin)
        reader.inputs[pinId] = { ...input, pinId: pin + MATERIAL_COLOR_TEXTURE_PIN };
    }
  }
}

/** The most textures a lit Material's graph can read and still take the light of Materials with Emit Light: WebGL2 promises sixteen, and the lighting takes seven with that light. One fewer under Contact Hardening, which reads the shadows once more. */
export const EMIT_LIGHT_MATERIAL_TEXTURES = 9;

/** The textures the water nodes read beyond the water's own displacement: each once, however many nodes share it. */
const WATER_NODE_TEXTURES: Readonly<Record<string, readonly string[]>> = {
  "input.waterWaves": ["host", "surface"],
  "input.waterFoam": ["field", "contact", "pattern"],
  "input.waterDepthFade": ["field", "contact", "scene"],
  "input.waterSceneColor": ["field", "contact", "scene", "pattern"],
  "input.waterReflection": ["field", "contact", "scene", "pattern", "environment", "planar"],
};

/**
 * How many textures the fragment program of `plan` can read beside the lighting's: each source once for each way it is
 * read, each scene buffer, what its nodes bring, and a decal's own scene depth. `material-texture-units.test.ts` holds it
 * to what every node's program declares.
 */
export function materialTextureUnits({ domain, operations, bufferRequirements: { sceneColor, sceneDepth, sceneNormal } }: Pick<MaterialBuildPlan, "domain" | "operations" | "bufferRequirements">): number {
  let units = Number(sceneColor) + Number(sceneDepth) + Number(sceneNormal) + Number(domain === "decal");
  const water = new Set<string>();
  for (const operation of operations) {
    for (const texture of WATER_NODE_TEXTURES[operation.nodeType] ?? []) water.add(texture);
    // The reflection, and the environment where it holds no sky.
    if (operation.nodeType === "input.mirrorReflection") units += 2;
    else if (operation.nodeType === "input.environmentSample") units++;
    else if (materialNodeTakesTextureAsset(operation.nodeType) && !operation.inputs.texture) units += materialTextureReads(operation).length;
  }
  return units + water.size;
}

export interface MaterialCostFeatures {
  operations: number;
  textureSamples: number;
  /** Sum of catalog cost weights. Relative ALU work, not milliseconds. */
  weight: number;
  usesSceneDepth: boolean;
  usesSceneNormal: boolean;
  customBlocks: number;
}

export interface MaterialBuildPlan {
  domain: MaterialDomain;
  shadingModel: MaterialDocument["shadingModel"];
  blendMode: MaterialDocument["blendMode"];
  twoSided: boolean;
  defaultNormals: MaterialDocument["defaultNormals"];
  alphaCutoff: number;
  boundsPadding?: number;
  /** Set only while Emit Light is on. */
  emitLight?: Omit<MaterialEmitLight, "enabled">;
  /** Topologically ordered: every operand refers to an earlier operation. */
  operations: MaterialOperation[];
  /** Terminal channel operands, keyed by output pin id. */
  outputs: Record<string, MaterialOperand | null>;
  textures: MaterialTextureBinding[];
  cost: MaterialCostFeatures;
  dependencies: { textures: string[] };
  /**
   * `const.*` operations whose value is hoisted into the Material's record (`hoistMaterialLiterals`), in plan order;
   * their constant operands that are hoisted carry `hoisted`.
   */
  hoistedConstants: string[];
  /**
   * The compile-time choices the compiler makes from Material Output literals (`materialOutputFlags`), part of
   * `programHash`: the literals themselves are hoisted, so Materials whose flags agree share a program.
   */
  outputFlags: MaterialOutputFlags;
  /** Scene buffers a post-process plan samples. Surface plans are all false. */
  bufferRequirements: MaterialBufferRequirements;
  /** The Material's own Static Switch Parameters that the plan passed through, with the choice each was lowered with. */
  staticSwitches: { name: string; value: boolean }[];
  /** A Quality Switch is in the way of what the Material shows: another level may lower to another plan. */
  followsQuality: boolean;
  /** Stable content hash. Node positions and names are deliberately excluded. */
  hash: string;
  /**
   * The graph's shape: what decides its GPU program. Operations by plan position (never node id), their wiring and
   * conversions, the non-hoisted literals the shader holds, `outputFlags`, the properties that change code, which
   * non-parameter samples have a texture bound, and the domain, shading, blend, two-sided, normals and alpha cutoff.
   * Two plans with one `programHash` and one `valueHash` compile byte-identical shader text whatever their Materials
   * and node ids (`shareCompiledProgram`).
   */
  programHash: string;
  /**
   * What a plan binds rather than compiles: its parameters' names and default values, its hoisted literals, its
   * texture guids and filters, its Global Parameter selections, its bounds padding and its light. Two plans that differ only here
   * share one program.
   */
  valueHash: string;
}

/**
 * Every choice the compiler makes from a literal's value on the Material Output. Each is true exactly where the code
 * it compiles leaves something out (or, for `environmentInfluenceZero`, compiles the environment out), so a flag flips
 * the program exactly when the compiled code differs; the literal behind a false flag is hoisted and bound.
 */
export interface MaterialOutputFlags {
  /** Emissive is a literal of zeros: no emission is added (Surface, Landscape, Decal). */
  emissiveZero: boolean;
  /** Environment Influence is the literal 1: the light block reads no influence. */
  environmentInfluenceOne: boolean;
  /** Environment Influence is 0, as a literal or a Float Constant node: the light block compiles no environment light. */
  environmentInfluenceZero: boolean;
  /** Ambient Occlusion is the literal 1: the light block occludes nothing. */
  ambientOcclusionOne: boolean;
  /** Specular is the literal 0.5, the light block's own default: it reads no specular. */
  specularDefault: boolean;
  /** World Position Offset is absent or a literal of zeros: the stock vertex stage, no offset added. */
  identityWorldPositionOffset: boolean;
}

/** `MaterialOutputFlags` of a plan's terminal operands. */
function materialOutputFlags(
  outputs: Record<string, MaterialOperand | null>, operations: readonly MaterialOperation[],
): MaterialOutputFlags {
  const literal = (pin: string, test: (value: readonly number[]) => boolean) => {
    const operand = outputs[pin];
    return operand?.kind === "constant" && test(operand.value);
  };
  const environment = outputs.environmentInfluence;
  const floatConstant = environment?.kind === "operation" && !environment.conversions?.length
    ? operations.find((operation) => operation.id === environment.operationId && operation.nodeType === "const.float")
    : undefined;
  const constantValue = floatConstant?.properties.value;
  const environmentScalar = environment?.kind === "constant"
    ? (environment.value.length === 1 ? environment.value[0] : undefined)
    : Array.isArray(constantValue) && constantValue.length === 1 ? constantValue[0] : undefined;
  const offset = outputs.worldPositionOffset ?? null;
  return {
    emissiveZero: literal("emissive", (value) => value.every((component) => component === 0)),
    environmentInfluenceOne: literal("environmentInfluence", (value) => value[0] === 1),
    environmentInfluenceZero: environmentScalar === 0,
    ambientOcclusionOne: literal("ambientOcclusion", (value) => value[0] === 1),
    specularDefault: literal("specular", (value) => value[0] === 0.5),
    identityWorldPositionOffset: !offset || (offset.kind === "constant" && offset.value.every((component) => component === 0)),
  };
}

/** The Material Output literals a true flag leaves out of the code: nothing reads them, so none is hoisted. */
function elidedByFlag(pin: string, flags: MaterialOutputFlags): boolean {
  return (pin === "emissive" && flags.emissiveZero) || (pin === "environmentInfluence" && flags.environmentInfluenceOne) ||
    (pin === "ambientOcclusion" && flags.ambientOcclusionOne) ||
    (pin === "specular" && flags.specularDefault) || (pin === "worldPositionOffset" && flags.identityWorldPositionOffset);
}

export interface MaterialBufferRequirements {
  sceneColor: boolean;
  sceneDepth: boolean;
  sceneNormal: boolean;
}

export type MaterialLowerResult =
  | { ok: true; plan: MaterialBuildPlan; diagnostics: MaterialDiagnostic[] }
  | { ok: false; diagnostics: MaterialDiagnostic[] };

interface Frame {
  graph: { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] };
  resolver: TypeResolver;
  prefix: string;
  callPath: string[];
  functionGuid?: string;
  functionInterface?: MaterialFunctionDocument;
  /**
   * The caller's operand for one declared input, resolved on first read so an
   * input the body never reads emits nothing (and requires no scene buffer).
   */
  bindInput?: (pinId: string) => MaterialOperand;
  /** The call this frame inlines and the frame it is made in, to find what a static choice is given. */
  caller?: { frame: Frame; node: MaterialGraphNode };
}

/** Node and input-wire lookups for one graph; the first of duplicates wins, as `find` did. */
interface GraphLookup {
  node(nodeId: string): MaterialGraphNode | undefined;
  incoming(nodeId: string, pinId: string): MaterialGraphEdge | undefined;
}

/** `frame`'s nodes, the first of each id, and the incoming-edge index its resolver already holds for the graph. */
function lookupGraph(frame: Frame): GraphLookup {
  const nodes = new Map<string, MaterialGraphNode>();
  for (const node of frame.graph.nodes) {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  }
  return { node: (nodeId) => nodes.get(nodeId), incoming: frame.resolver.incoming };
}

/** Widen a literal to the component count of `type`, splatting a scalar. */
function constantOperand(
  type: MaterialValueType,
  value: readonly number[] | undefined,
): MaterialOperand {
  return { kind: "constant", type, value: materialDefaultComponents(type, value) };
}

/**
 * An unwired input's literal at `type`. A generic input's default is read at its own type
 * (`pinType:<pinId>`, Float unless converted) and widened to its group's `type` as a wire would be.
 */
function pinDefault(
  node: MaterialGraphNode,
  pin: MaterialPinDefinition,
  type: MaterialValueType,
): MaterialOperand {
  if (pin.type.kind !== "generic" || !isNumericType(type)) return constantOperand(type, resolveMaterialPinDefault(node, pin));
  const own = readMaterialPinType(node.properties, pin.id);
  const value = materialDefaultComponents(own, resolveMaterialPinDefault(node, pin));
  return { kind: "constant", type, value: own === type ? value : convertMaterialValue(value, { from: own, to: type }) };
}

function propertyVector(
  node: MaterialGraphNode,
  type: MaterialValueType,
): number[] | undefined {
  const value = node.properties.value;
  if (Array.isArray(value)) {
    return value.map((component) =>
      typeof component === "number" && Number.isFinite(component) ? component : 0,
    );
  }
  if (typeof value === "number" && Number.isFinite(value)) return [value];
  void type;
  return undefined;
}

/** Stable, order-independent hash of the lowered plan. */
function hashPlan(
  operations: readonly MaterialOperation[],
  outputs: Record<string, MaterialOperand | null>,
  header: string,
): string {
  const parts: string[] = [header];
  for (const operation of operations) {
    const inputs = Object.keys(operation.inputs)
      .sort()
      .map((pinId) => `${pinId}=${describeOperand(operation.inputs[pinId]!)}`)
      .join(",");
    const properties = Object.keys(operation.properties)
      .sort()
      .filter((key) => key !== "__pins")
      .map((key) => `${key}:${JSON.stringify(operation.properties[key])}`)
      .join(",");
    parts.push(
      `${operation.id}|${operation.nodeType}|${operation.resolvedType}|${inputs}|${properties}`,
    );
  }
  for (const key of Object.keys(outputs).sort()) {
    parts.push(`out:${key}=${describeOperand(outputs[key])}`);
  }
  return fnv1a(parts.join("\n"));
}

/** What a literal gives: its numbers, and whether they are a wired number even where an input picks a color. */
function describeLiteral({ value, wired }: Extract<MaterialOperand, { kind: "constant" }>): string {
  return `${value.join("/")}${wired ? ":wired" : ""}`;
}

function describeOperand(operand: MaterialOperand | null | undefined): string {
  if (!operand) return "none";
  if (operand.kind === "constant") {
    return `c:${operand.type}:${describeLiteral(operand)}`;
  }
  return `o:${operand.operationId}:${operand.pinId}${
    operand.conversions?.map(({ from, to }) => `:${from}>${to}`).join("") ?? ""
  }`;
}

/** Properties a parameter or a texture binding reads at bind time: values, never code. */
const BOUND_PROPERTIES: ReadonlySet<string> = new Set(["textureGuid", "filter"]);
const PARAMETER_PROPERTIES: ReadonlySet<string> = new Set(["name", "value"]);
const GLOBAL_PARAMETER_PROPERTIES: ReadonlySet<string> = new Set(["collectionGuid", "parameterId"]);

/** Whether `key` of `operation` is a bound value (`valueHash`) rather than part of its code (`programHash`). */
function isBoundProperty(operation: MaterialOperation, key: string, hoisted: ReadonlySet<string>): boolean {
  if (BOUND_PROPERTIES.has(key)) return true;
  if (hoisted.has(operation.id)) return key === "value";
  if (operation.nodeType.startsWith("param.")) return PARAMETER_PROPERTIES.has(key);
  return operation.nodeType === MATERIAL_GLOBAL_PARAMETER_NODE_TYPE && GLOBAL_PARAMETER_PROPERTIES.has(key);
}

/**
 * The program and value hashes of a lowered plan (see `MaterialBuildPlan`): hoisted literals are bound values, pin
 * defaults are their operands, and texture parameters always compile with a texture sampler (binding a neutral
 * fallback when unset so bound and unbound instances share one program).
 */
function hashPlanParts(
  operations: readonly MaterialOperation[],
  outputs: Record<string, MaterialOperand | null>,
  textures: readonly MaterialTextureBinding[],
  hoistedConstants: readonly string[],
  programHeader: string,
  valueHeader: string,
): { programHash: string; valueHash: string } {
  const positions = new Map(operations.map((operation, index) => [operation.id, index]));
  const hoisted = new Set(hoistedConstants);
  const isHoisted = (value: MaterialOperand) => value.kind === "constant" && value.hoisted === true;
  const operand = (value: MaterialOperand | null | undefined): string => {
    if (!value) return "none";
    if (value.kind === "constant") return isHoisted(value) ? `h:${value.type}` : `c:${value.type}:${describeLiteral(value)}`;
    return `o:${positions.get(value.operationId) ?? "?"}:${value.pinId}${
      value.conversions?.map(({ from, to }) => `:${from}>${to}`).join("") ?? ""
    }`;
  };
  const property = (operation: MaterialOperation, key: string) => `${key}:${JSON.stringify(operation.properties[key])}`;
  const bound = new Map<string, MaterialTextureBinding[]>();
  for (const binding of textures) bound.set(binding.operationId, [...bound.get(binding.operationId) ?? [], binding]);
  const program: string[] = [programHeader];
  const values: string[] = [valueHeader];
  operations.forEach((operation, index) => {
    const inputs = Object.keys(operation.inputs).sort().map((pinId) => `${pinId}=${operand(operation.inputs[pinId])}`).join(",");
    // A pin default (`default:<pin>`) is the operand that carries it, described with the inputs, at the width its
    // own type (`pinType:<pin>`) gives.
    const keys = Object.keys(operation.properties).sort()
      .filter((key) => key !== "__pins" && !key.startsWith("default:") && !key.startsWith("pinType:"));
    const code = keys.filter((key) => !isBoundProperty(operation, key, hoisted)).map((key) => property(operation, key)).join(",");
    const hasTexture = bound.has(operation.id) || isMaterialTextureParameter(operation.nodeType);
    program.push(`${operation.nodeType}|${operation.resolvedType}|${inputs}|${code}|${hasTexture ? "texture" : ""}`);
    const value = keys.filter((key) => isBoundProperty(operation, key, hoisted)).map((key) => property(operation, key));
    for (const pinId of Object.keys(operation.inputs).sort()) {
      const input = operation.inputs[pinId]!;
      if (input.kind === "constant" && isHoisted(input)) value.push(`${pinId}=${describeLiteral(input)}`);
    }
    for (const binding of bound.get(operation.id) ?? []) value.push(`binding:${binding.textureGuid}:${binding.read ?? "linear"}`);
    if (value.length) values.push(`${index}|${value.join(",")}`);
  });
  for (const key of Object.keys(outputs).sort()) {
    program.push(`out:${key}=${operand(outputs[key])}`);
    const output = outputs[key];
    if (output?.kind === "constant" && isHoisted(output)) values.push(`out:${key}=${describeLiteral(output)}`);
  }
  return { programHash: fnv1a(program.join("\n")), valueHash: fnv1a(values.join("\n")) };
}

function compileFingerprint(document: MaterialDocument): string {
  return JSON.stringify({
    domain: document.domain,
    shadingModel: document.shadingModel,
    blendMode: document.blendMode,
    twoSided: document.twoSided,
    defaultNormals: document.defaultNormals,
    alphaCutoff: document.alphaCutoff,
    boundsPadding: document.boundsPadding ?? 0,
    ...(document.emitLight ? { emitLight: document.emitLight } : {}),
    nodes: document.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      properties: node.properties,
    })),
    edges: document.edges,
  });
}

/**
 * Preview/compile cache key, from a lowering the caller already holds for the
 * same document and context, so an edit lowers the graph once. Node positions
 * are excluded so layout drags do not rebuild GPU materials. Invalid graphs
 * still get a stable key.
 */
export function materialCompileKeyFromLowering(
  document: MaterialDocument,
  lowered: MaterialLowerResult,
): string {
  if (lowered.ok) return lowered.plan.hash;
  return `invalid:${fnv1a(compileFingerprint(document))}`;
}

export interface MaterialLowerContext extends MaterialValidationContext {
  functions?: Record<string, MaterialFunctionDocument>;
  /** The level a Quality Switch takes; without one it takes its Default. */
  quality?: QualityLevel | null;
}

/**
 * Lower a validated Material document into a deterministic build plan.
 *
 * Material Functions are inlined here: Babylon has no runtime function object,
 * so the callee's operations join the caller's plan under a namespaced id that
 * still maps back to the call node for diagnostics.
 */
export function lowerMaterialDocument(
  doc: MaterialDocument,
  context: MaterialLowerContext = {},
): MaterialLowerResult {
  try {
    return lowerWithinBudget(doc, context);
  } catch (error) {
    if (error instanceof StaticValueUnknown) return { ok: false, diagnostics: [error.diagnostic] };
    if (!(error instanceof PlanTooLarge)) throw error;
    return {
      ok: false,
      diagnostics: [{
        code: "material.tooLarge",
        message: `The Material expands to more than ${MATERIAL_MAX_OPERATIONS} operations once its Material Functions are inlined; nested functions that each call another several times multiply quickly. Call nested Material Functions fewer times, or split the work across Materials.`,
        severity: "error",
      }],
    };
  }
}

/**
 * The most operations a plan may hold. Every call of a Material Function is inlined, so functions nested N deep
 * that each call the next twice expand to 2^N copies: the bound stops that before it exhausts memory, far above
 * any Material a shader could run.
 */
export const MATERIAL_MAX_OPERATIONS = 4096;

class PlanTooLarge extends Error {}

/** A Static Switch whose Value only the running shader would know. */
class StaticValueUnknown extends Error {
  readonly diagnostic: MaterialDiagnostic;
  constructor(frame: Frame, node: MaterialGraphNode) {
    super("static value");
    this.diagnostic = {
      code: "material.staticSwitch.value",
      message: "Static Switch chooses while the Material compiles, so its Value must be a fixed number. Connect a Float or a Function Input that is given one, or use Select or If for a value that changes.",
      severity: "error",
      // Inside a Material Function it is the call in the Material itself that can be shown.
      nodeId: frame.callPath[0] ?? node.id,
      pinId: frame.callPath.length ? undefined : "value",
    };
  }
}

function lowerWithinBudget(
  doc: MaterialDocument,
  context: MaterialLowerContext,
): MaterialLowerResult {
  const { diagnostics, resolver, functionResolvers } = checkMaterialDocument(doc, context);
  if (diagnostics.some((row) => row.severity === "error")) {
    return { ok: false, diagnostics };
  }

  const functions = context.functions ?? {};
  const operations: MaterialOperation[] = [];
  const emitted = new Map<string, MaterialOperation>();
  const emitting = new Set<string>();
  /** Named Reroute usages being followed to their source, by frame prefix and node id. */
  const readingUsages = new Set<string>();
  const picked: { operation: MaterialOperation; textureGuid: string }[] = [];
  const staticSwitches = new Map<string, boolean>();
  let followsQuality = false;

  const rootFrame: Frame = {
    graph: doc,
    // Validation resolved this document's types against the same functions record; an error-free graph has no loop.
    resolver: resolver ?? createTypeResolver(doc, { functions }),
    prefix: "",
    callPath: [],
  };

  /** Frames for call nodes, memoized so one call inlines its body once. */
  const callFrames = new Map<string, Frame>();

  /** One lookup per graph document, shared by every frame that inlines it. */
  const lookups = new Map<Frame["graph"], GraphLookup>();
  function lookupOf(frame: Frame): GraphLookup {
    let lookup = lookups.get(frame.graph);
    if (!lookup) lookups.set(frame.graph, (lookup = lookupGraph(frame)));
    return lookup;
  }

  function frameForCall(frame: Frame, callNode: MaterialGraphNode): Frame | null {
    const key = `${frame.prefix}${callNode.id}`;
    const cached = callFrames.get(key);
    if (cached) return cached;
    const guid = callNode.properties.functionGuid;
    const fn = typeof guid === "string" ? functions[guid] : undefined;
    if (!fn) return null;
    const bound = new Map<string, MaterialOperand>();
    // A body's types follow its declared interface, not the call site, so every call of one function shares a resolver.
    let bodyResolver = functionResolvers.get(guid as string);
    if (!bodyResolver) functionResolvers.set(guid as string, (bodyResolver = createTypeResolver(fn, { functions, functionInterface: fn })));
    const child: Frame = {
      graph: fn,
      resolver: bodyResolver,
      prefix: `${key}/`,
      callPath: [...frame.callPath, callNode.id],
      functionGuid: guid as string,
      functionInterface: fn,
      caller: { frame, node: callNode },
      bindInput: (pinId) => {
        let operand = bound.get(pinId);
        if (!operand) {
          operand = operandForInput(frame, callNode, pinId);
          bound.set(pinId, operand);
        }
        return operand;
      },
    };
    callFrames.set(key, child);
    return child;
  }

  /** Resolve what feeds one input pin, following function boundaries. */
  function operandForInput(
    frame: Frame,
    node: MaterialGraphNode,
    pinId: string,
  ): MaterialOperand {
    const definition = frame.resolver.definitionOf(node.id);
    const pin = definition?.inputs.find((entry) => entry.id === pinId);
    const targetType = frame.resolver.inputType(node.id, pinId) ?? "float";
    const edge = lookupOf(frame).incoming(node.id, pinId);
    if (!edge) {
      return pin
        ? pinDefault(node, pin, targetType)
        : constantOperand(targetType, undefined);
    }
    const produced = operandForOutput(frame, edge.sourceNodeId, edge.sourcePinId);
    if (!produced) {
      return pin
        ? pinDefault(node, pin, targetType)
        : constantOperand(targetType, undefined);
    }
    return withConversion(frame, produced, edge, targetType);
  }

  function withConversion(
    frame: Frame,
    operand: MaterialOperand,
    edge: MaterialGraphEdge,
    targetType: MaterialValueType,
  ): MaterialOperand {
    const sourceType =
      frame.resolver.outputType(edge.sourceNodeId, edge.sourcePinId) ??
      (operand.kind === "constant" ? operand.type : targetType);
    const conversion = conversionFor(sourceType, targetType);
    if (!conversion) return operand;
    if (operand.kind === "constant") {
      return { ...operand, type: targetType, value: convertMaterialValue(operand.value, conversion) };
    }
    return { ...operand, conversions: [...(operand.conversions ?? []), conversion] };
  }

  /** What a channel of Material Attributes was followed to, by frame, output pin and channel; null where nothing sets it. */
  const followed = new Map<string, MaterialOperand | null>();

  /** What sets `channel` in the attributes that `pinId` of `node` takes, or null where nothing on the way does. */
  function attributeInput(frame: Frame, node: MaterialGraphNode, pinId: string, channel: MaterialPinDefinition): MaterialOperand | null {
    const edge = lookupOf(frame).incoming(node.id, pinId);
    if (!edge) return null;
    const key = `${frame.prefix}${edge.sourceNodeId}:${edge.sourcePinId}:${channel.id}`;
    let operand = followed.get(key);
    if (operand === undefined) {
      // Validation rejects a wire that leads back to itself; this keeps lowering finite should one ever get past it.
      followed.set(key, null);
      const source = lookupOf(frame).node(edge.sourceNodeId);
      operand = source ? attributeOutput(frame, source, edge.sourcePinId, channel) : null;
      followed.set(key, operand);
    }
    return operand;
  }

  /** The same for the attributes an output pin gives. */
  function attributeOutput(frame: Frame, node: MaterialGraphNode, pinId: string, channel: MaterialPinDefinition): MaterialOperand | null {
    if (node.type === "function.input") return frame.caller ? attributeInput(frame.caller.frame, frame.caller.node, pinId, channel) : null;
    if (node.type === "function.call") {
      const child = frameForCall(frame, node), output = child?.graph.nodes.find((entry) => entry.type === "function.output");
      return child && output ? attributeInput(child, output, pinId, channel) : null;
    }
    if (isNamedRerouteUsageType(node.type)) {
      const declaration = lookupOf(frame).node(namedRerouteDeclarationId(node));
      return declaration ? attributeInput(frame, declaration, "in", channel) : null;
    }
    if (isCompileTimeSwitch(node.type)) return attributeInput(frame, node, takenPin(frame, node), channel);
    if (node.type === BLEND_ATTRIBUTES_TYPE) return blendedAttribute(frame, node, channel);
    if (node.type !== MAKE_ATTRIBUTES_TYPE && node.type !== SET_ATTRIBUTES_TYPE) return null;
    // Typed in, or by wire. An input's own default sets nothing: it is the Material's.
    if (lookupOf(frame).incoming(node.id, channel.id) || readMaterialPinDefault(node.properties, channel.id) !== undefined) return operandForInput(frame, node, channel.id);
    return node.type === SET_ATTRIBUTES_TYPE ? attributeInput(frame, node, "in", channel) : null;
  }

  function blendedAttribute(frame: Frame, node: MaterialGraphNode, channel: MaterialPinDefinition): MaterialOperand | null {
    const blend = attributeBlend(node.properties, channel.id);
    const a = blend === "useB" ? null : attributeInput(frame, node, "a", channel), b = blend === "useA" ? null : attributeInput(frame, node, "b", channel);
    if (blend !== "blend" || (!a && !b)) return a ?? b;
    const mixed = emitFor(frame, node, channel.id, "math.mix", channel, { a: attributeValue(frame, node, "a", channel, a), b: attributeValue(frame, node, "b", channel, b), alpha: operandForInput(frame, node, "alpha") });
    return channel.id === "normal" ? emitFor(frame, node, "length", "vector.normalize", channel, { value: mixed }) : mixed;
  }

  /**
   * A channel of what `pinId` takes, `set` if anything does, as a value to compute with: a color that was picked is
   * linear, and one nobody set is what the Material would draw, as where the output node has nothing wired.
   */
  function attributeValue(frame: Frame, node: MaterialGraphNode, pinId: string, channel: MaterialPinDefinition, set: MaterialOperand | null): MaterialOperand {
    const type = channel.type.kind as MaterialValueType;
    if (!set && channel.id === "normal") {
      if (doc.domain === "ui") return { kind: "constant", type, value: [0, 0, 1], wired: true };
      return { ...emitFor(frame, node, "meshNormal", "input.worldNormal", channel, {}, doc.defaultNormals === "flat" ? { flat: true } : {}), pinId: "normal" };
    }
    if (!set && channel.id === "alphaClip") {
      // Masked cuts by Opacity where there is no Alpha Clip.
      const opacity = materialAttribute("opacity")!, cut = attributeInput(frame, node, pinId, opacity);
      return cut ? attributeValue(frame, node, pinId, opacity, cut) : { kind: "constant", type, value: [1], wired: true };
    }
    const operand = set ?? constantOperand(type, channel.defaultValue);
    if (operand.kind !== "constant") return operand;
    return channel.colorHint && !operand.wired ? emitFor(frame, node, `${channel.id}:${pinId}`, "const.color", channel, {}, { value: operand.value }) : { ...operand, wired: true };
  }

  /** An operation that no node stands for, made for a channel of `node`. */
  function emitFor(frame: Frame, node: MaterialGraphNode, name: string, nodeType: string, channel: MaterialPinDefinition, inputs: Record<string, MaterialOperand>, properties: Record<string, unknown> = {}) {
    const id = `${frame.prefix}${node.id}#${name}`;
    if (!emitted.has(id)) {
      if (operations.length >= MATERIAL_MAX_OPERATIONS) throw new PlanTooLarge();
      const operation: MaterialOperation = { id, nodeType, resolvedType: channel.type.kind as MaterialValueType, inputs, properties, source: sourceOf(frame, node) };
      emitted.set(id, operation);
      operations.push(operation);
    }
    return { kind: "operation" as const, operationId: id, pinId: "out" };
  }

  function sourceOf(frame: Frame, node: MaterialGraphNode): MaterialOperation["source"] {
    return { nodeId: node.id, callPath: frame.callPath, ...(frame.functionGuid ? { functionGuid: frame.functionGuid } : {}) };
  }

  /** Resolve a producing pin into an operand, inlining calls and plumbing. */
  function operandForOutput(
    frame: Frame,
    nodeId: string,
    pinId: string,
  ): MaterialOperand | null {
    const node = lookupOf(frame).node(nodeId);
    if (!node) return null;

    if (node.type === "function.input") {
      const declared = frame.functionInterface?.inputs.find(
        (entry) => entry.id === pinId,
      );
      if (declared && frame.bindInput) return frame.bindInput(pinId);
      return constantOperand(declared?.type ?? "float", declared?.defaultValue);
    }

    if (isNamedRerouteUsageType(node.type)) {
      // The reroute collapses: the usage is its declaration's source, unconverted, so the consumer's
      // wire converts from the real source type exactly as a direct wire would.
      const declaration = lookupOf(frame).node(namedRerouteDeclarationId(node));
      const edge = declaration && isNamedRerouteDeclarationType(declaration.type)
        ? lookupOf(frame).incoming(declaration.id, "in")
        : undefined;
      // Validation rejects a usage that reads itself, in the Material and in every called function;
      // this guard keeps lowering finite should one ever get past it.
      const key = `${frame.prefix}${node.id}`;
      if (!edge || readingUsages.has(key)) return constantOperand("float", undefined);
      readingUsages.add(key);
      try {
        return operandForOutput(frame, edge.sourceNodeId, edge.sourcePinId);
      } finally {
        readingUsages.delete(key);
      }
    }

    // A declaration has no output to read; nothing else reaches here for it.
    if (isNamedRerouteDeclarationType(node.type)) return null;

    if (node.type === "function.call") {
      const child = frameForCall(frame, node);
      if (!child) return null;
      const outputNode = child.graph.nodes.find(
        (entry) => entry.type === "function.output",
      );
      if (!outputNode) return null;
      return operandForInput(child, outputNode, pinId);
    }

    if (isCompileTimeSwitch(node.type)) {
      const chosen = takenPin(frame, node);
      // At the type every input shares, so the choice never changes what the wires behind it carry.
      const operand = operandForInput(frame, node, chosen);
      return operand.kind === "constant" ? { ...operand, wired: true } : operand;
    }

    if (node.type === BREAK_ATTRIBUTES_TYPE) {
      const channel = materialAttribute(pinId);
      return channel ? attributeValue(frame, node, "in", channel, attributeInput(frame, node, "in", channel)) : null;
    }

    const operation = emitOperation(frame, node);
    if (!operation) return null;
    return { kind: "operation", operationId: operation.id, pinId };
  }

  /** `chosenPin`, and the choice noted for an Instance to change. */
  function takenPin(frame: Frame, node: MaterialGraphNode): string {
    const chosen = chosenPin(frame, node);
    if (node.type === STATIC_SWITCH_PARAMETER_TYPE && !frame.callPath.length) {
      staticSwitches.set(materialParameterName(node), staticSwitchValue(node.properties));
    }
    return chosen;
  }

  /** A choice that cannot be made is an error in a branch nothing takes now, too: an Instance or another level may. */
  function checkStaticValues(frame: Frame, node: MaterialGraphNode, seen: Set<string>): void {
    const key = `${frame.prefix}${node.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > MATERIAL_MAX_OPERATIONS * 4) throw new PlanTooLarge();
    if (node.type === STATIC_SWITCH_TYPE && staticInput(frame, node, "value") === null) throw new StaticValueUnknown(frame, node);
    const check = (from: Frame, nodeId: string | undefined) => {
      const source = nodeId === undefined ? undefined : lookupOf(from).node(nodeId);
      if (source) checkStaticValues(from, source, seen);
    };
    if (isNamedRerouteUsageType(node.type)) check(frame, namedRerouteDeclarationId(node));
    if (node.type === "function.call") {
      const body = frameForCall(frame, node);
      if (body) check(body, body.graph.nodes.find((entry) => entry.type === "function.output")?.id);
    }
    for (const pin of frame.resolver.definitionOf(node.id)?.inputs ?? []) check(frame, lookupOf(frame).incoming(node.id, pin.id)?.sourceNodeId);
  }

  /** The input a compile-time switch takes. */
  function chosenPin(frame: Frame, node: MaterialGraphNode): string {
    if (node.type === QUALITY_SWITCH_TYPE) {
      followsQuality = true;
      const level = context.quality;
      const pin = level && frame.resolver.definitionOf(node.id)?.inputs.find((entry) => entry.id === level);
      // Attributes come by wire alone: a number may be left on the input from when the switch had numbers.
      const typed = pin && frame.resolver.genericOf(node.id) !== "attributes" && resolveMaterialPinDefault(node, pin) !== undefined;
      return pin && (typed || lookupOf(frame).incoming(node.id, pin.id)) ? pin.id : "default";
    }
    const value = node.type === STATIC_SWITCH_PARAMETER_TYPE ? staticSwitchValue(node.properties) : staticInput(frame, node, "value");
    if (value === null) throw new StaticValueUnknown(frame, node);
    return (typeof value === "number" ? value > 0.5 : value) ? "whenTrue" : "whenFalse";
  }

  /** The number an input is given before anything runs, or null where only the shader knows it. */
  function staticInput(frame: Frame, node: MaterialGraphNode, pinId: string): number | null {
    const edge = lookupOf(frame).incoming(node.id, pinId);
    if (edge) return staticOutput(frame, edge.sourceNodeId, edge.sourcePinId);
    const pin = frame.resolver.definitionOf(node.id)?.inputs.find((entry) => entry.id === pinId);
    return (pin && resolveMaterialPinDefault(node, pin)?.[0]) ?? 0;
  }

  function staticOutput(frame: Frame, nodeId: string, pinId: string): number | null {
    const node = lookupOf(frame).node(nodeId);
    if (!node) return null;
    if (node.type === "const.float") return propertyVector(node, "float")?.[0] ?? 0;
    if (node.type === "function.input") {
      if (frame.caller) return staticInput(frame.caller.frame, frame.caller.node, pinId);
      return frame.functionInterface?.inputs.find((entry) => entry.id === pinId)?.defaultValue?.[0] ?? 0;
    }
    if (node.type === "function.call") {
      const body = frameForCall(frame, node), output = body?.graph.nodes.find((entry) => entry.type === "function.output");
      return body && output ? staticInput(body, output, pinId) : null;
    }
    if (isNamedRerouteUsageType(node.type)) {
      // Validation rejects a declaration that reads itself.
      const declaration = lookupOf(frame).node(namedRerouteDeclarationId(node));
      return declaration ? staticInput(frame, declaration, "in") : null;
    }
    return isCompileTimeSwitch(node.type) ? staticInput(frame, node, chosenPin(frame, node)) : null;
  }

  function emitOperation(
    frame: Frame,
    node: MaterialGraphNode,
  ): MaterialOperation | null {
    const id = `${frame.prefix}${node.id}`;
    const existing = emitted.get(id);
    if (existing) return existing;
    if (emitting.has(id)) return null;
    const definition: MaterialNodeDefinition | undefined =
      frame.resolver.definitionOf(node.id) ?? materialNodeDefinition(node.type);
    if (!definition) return null;

    emitting.add(id);
    const inputs: Record<string, MaterialOperand> = {};
    const lookup = lookupOf(frame);
    for (const pin of definition.inputs) {
      const wired = lookup.incoming(node.id, pin.id) !== undefined;
      if (!wired && resolveMaterialPinDefault(node, pin) === undefined) {
        continue;
      }
      inputs[pin.id] = operandForInput(frame, node, pin.id);
    }
    emitting.delete(id);

    const generic = frame.resolver.genericOf(node.id);
    const resolvedType: MaterialValueType =
      generic && generic !== "conflict"
        ? generic
        : (definition.outputs[0]?.type.kind === "generic"
            ? "float"
            : ((definition.outputs[0]?.type.kind ??
                "float") as MaterialValueType));

    const properties = { ...node.properties };
    if (definition.outputs[0] && node.type.startsWith("const.")) {
      const constantType = definition.outputs[0].type.kind as MaterialValueType;
      properties.value = materialDefaultComponents(
        constantType,
        propertyVector(node, constantType),
      );
    }

    // Its operands' widths decide its code, and a wired one does not say its own.
    if (node.type === APPEND_VECTOR_TYPE) properties.widths = definition.inputs.map((pin) => pin.type.kind);

    const operation: MaterialOperation = {
      id,
      nodeType: node.type,
      resolvedType,
      inputs,
      properties,
      source: sourceOf(frame, node),
    };
    if (operations.length >= MATERIAL_MAX_OPERATIONS) throw new PlanTooLarge();
    emitted.set(id, operation);
    operations.push(operation);

    // A texture assigned on the node is what it samples only while nothing is wired into its Texture pin: a wire
    // wins, and a guid left on the node from before must not load a texture nothing draws.
    const textureGuid = node.properties.textureGuid;
    if (
      materialNodeTakesTextureAsset(node.type) && typeof textureGuid === "string" && textureGuid !== ""
      && lookup.incoming(node.id, "texture") === undefined
    ) {
      picked.push({ operation, textureGuid });
    }
    return operation;
  }

  const terminalType = terminalNodeTypeFor(doc.domain);
  const terminal = doc.nodes.find((node) => node.type === terminalType);
  const terminalDefinition = materialNodeDefinition(terminalType);
  const outputs: Record<string, MaterialOperand | null> = {};
  if (terminal && terminalDefinition) {
    const graphs = [doc, ...[...functionResolvers.keys()].map((guid) => functions[guid])];
    if (graphs.some((graph) => graph?.nodes.some((node) => node.type === STATIC_SWITCH_TYPE))) checkStaticValues(rootFrame, terminal, new Set());
    const lookup = lookupOf(rootFrame), attributes = outputUsesAttributes(terminal);
    for (const pin of terminalDefinition.inputs) {
      if (attributes) {
        outputs[pin.id] = attributeInput(rootFrame, terminal, OUTPUT_ATTRIBUTES_PIN, pin) ?? (pin.defaultValue ? constantOperand(pin.type.kind as MaterialValueType, pin.defaultValue) : null);
        continue;
      }
      const wired = lookup.incoming(terminal.id, pin.id) !== undefined;
      if (!wired && resolveMaterialPinDefault(terminal, pin) === undefined) {
        outputs[pin.id] = null;
        continue;
      }
      outputs[pin.id] = operandForInput(rootFrame, terminal, pin.id);
    }
  }

  resolveTextureReads(operations);
  const textures = picked.flatMap(({ operation, textureGuid }) => materialTextureReads(operation).map((read): MaterialTextureBinding =>
    ({ operationId: operation.id, textureGuid, ...(read === "linear" ? {} : { read }) })));

  const cost = costOf(operations);
  const outputFlags = materialOutputFlags(outputs, operations);
  const shapeHeader = [
    doc.domain, doc.shadingModel, doc.blendMode, doc.twoSided ? "two-sided" : "one-sided", doc.defaultNormals, String(doc.alphaCutoff),
    ...(RECORD_DOMAINS.has(doc.domain) ? [JSON.stringify(outputFlags)] : []),
  ].join("|");
  const hoistedConstants = hoistMaterialLiterals(doc.domain, operations, outputs, cost.customBlocks, outputFlags);
  const { enabled: emitsLight = false, ...light } = doc.domain === "surface" && doc.emitLight || {};
  const emitLight = emitsLight ? light as Omit<MaterialEmitLight, "enabled"> : undefined;
  /** What the plan holds beside its graph and none of its code reads. */
  const bound = `${doc.boundsPadding ?? 0}${emitLight ? `|light:${JSON.stringify([emitLight.source, emitLight.color, emitLight.intensity, emitLight.range])}` : ""}`;
  const header = [
    doc.domain,
    doc.shadingModel,
    doc.blendMode,
    doc.twoSided ? "two-sided" : "one-sided",
    doc.defaultNormals,
    String(doc.alphaCutoff),
    bound,
  ].join("|");

  return {
    ok: true,
    diagnostics,
    plan: {
      domain: doc.domain,
      shadingModel: doc.shadingModel,
      blendMode: doc.blendMode,
      twoSided: doc.twoSided,
      defaultNormals: doc.defaultNormals,
      alphaCutoff: doc.alphaCutoff,
      boundsPadding: doc.boundsPadding ?? 0,
      ...(emitLight ? { emitLight } : {}),
      operations,
      outputs,
      textures,
      cost,
      dependencies: {
        textures: [...new Set(textures.map((entry) => entry.textureGuid))].sort(),
      },
      bufferRequirements: bufferRequirementsOf(operations),
      staticSwitches: [...staticSwitches].map(([name, value]) => ({ name, value })),
      followsQuality,
      hash: hashPlan(operations, outputs, header),
      hoistedConstants,
      outputFlags,
      ...hashPlanParts(operations, outputs, textures, hoistedConstants, shapeHeader, bound),
    },
  };
}

/** Domains whose programs read a Material record (Material-mode programs): only they hoist literals. */
const RECORD_DOMAINS: ReadonlySet<MaterialDomain> = new Set(["surface", "landscape", "text", "decal", "ui"]);

/** Inputs whose constant value decides a program's structure (`material-block-registry.ts`), by node type. */
const STRUCTURAL_INPUTS: Readonly<Record<string, readonly string[]>> = { "logic.select": ["condition"] };

/**
 * Hoist the literals that meet a runtime value into the Material's record, so Materials that differ only in them share
 * one program; returns the hoisted `const.*` operations and marks hoisted constant operands. A literal is hoisted when
 * the operation it feeds also reads a value that is not a literal (an operation other than a `const.*` node), and every
 * literal on the Material Output is (the shading meets it with the lights, the fog and the mesh); the compile-time
 * choices the compiler made from those values are `MaterialOutputFlags`. It stays in the code when:
 * - every input of what it feeds is a literal (a constant-only subtree: the driver folds it, and folding need not agree
 *   with evaluating it at run time);
 * - it decides structure (`STRUCTURAL_INPUTS`: a Select's condition picks one conditional or one per component);
 * - a Material Output literal that a true `MaterialOutputFlags` flag leaves out of the code (an emissive of zeros, an
 *   Environment Influence of 1, the default Specular, a World Position Offset of zeros): nothing reads it;
 * - the plan is not a Material-mode program's (Particle, Post-Process) or holds Custom GLSL, which never shares.
 */
function hoistMaterialLiterals(
  domain: MaterialDomain,
  operations: readonly MaterialOperation[],
  outputs: Record<string, MaterialOperand | null>,
  customBlocks: number,
  flags: MaterialOutputFlags,
): string[] {
  if (!RECORD_DOMAINS.has(domain) || customBlocks > 0) return [];
  const constants = new Map(operations.filter((operation) => operation.nodeType.startsWith("const.")).map((operation) => [operation.id, operation]));
  const literal = (operand: MaterialOperand) => operand.kind === "constant" || constants.has(operand.operationId);
  const kept = new Set<string>();
  const hoisted = new Set<string>();
  for (const [pin, operand] of Object.entries(outputs)) {
    if (!operand || elidedByFlag(pin, flags)) continue;
    if (operand.kind === "constant") operand.hoisted = true;
    else if (constants.has(operand.operationId)) hoisted.add(operand.operationId);
  }
  for (const operation of operations) {
    const structural = STRUCTURAL_INPUTS[operation.nodeType] ?? [];
    const inputs = Object.entries(operation.inputs);
    if (!inputs.some(([, operand]) => !literal(operand))) continue;
    for (const [pinId, operand] of inputs) {
      if (structural.includes(pinId)) {
        if (operand.kind === "operation") kept.add(operand.operationId);
        continue;
      }
      if (operand.kind === "constant") operand.hoisted = true;
      else if (constants.has(operand.operationId)) hoisted.add(operand.operationId);
    }
  }
  return operations.filter((operation) => hoisted.has(operation.id) && !kept.has(operation.id)).map((operation) => operation.id);
}

function costOf(operations: readonly MaterialOperation[]): MaterialCostFeatures {
  let weight = 0;
  let textureSamples = 0;
  let usesSceneDepth = false;
  let usesSceneNormal = false;
  let customBlocks = 0;
  for (const operation of operations) {
    const definition = materialNodeDefinition(operation.nodeType);
    weight += noiseCost(operation) ?? definition?.cost ?? 1;
    textureSamples += definition?.samples ?? 0;
    if (definition?.requires?.includes("sceneDepth")) usesSceneDepth = true;
    if (definition?.requires?.includes("sceneNormal")) usesSceneNormal = true;
    if (operation.nodeType === "custom.glsl") customBlocks += 1;
  }
  return {
    operations: operations.length,
    textureSamples,
    weight,
    usesSceneDepth,
    usesSceneNormal,
    customBlocks,
  };
}

function bufferRequirementsOf(
  operations: readonly MaterialOperation[],
): MaterialBufferRequirements {
  let sceneColor = false;
  let sceneDepth = false;
  let sceneNormal = false;
  for (const operation of operations) {
    if (operation.nodeType === "input.sceneColor") sceneColor = true;
    // Scene Depth, and Depth Fade, which reads it.
    if (materialNodeDefinition(operation.nodeType)?.requires?.includes("sceneDepth")) sceneDepth = true;
    if (operation.nodeType === "input.sceneNormal") sceneNormal = true;
  }
  return { sceneColor, sceneDepth, sceneNormal };
}
