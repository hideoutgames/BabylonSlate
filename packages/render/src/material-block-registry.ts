import { VertexColorInputBlock } from "./vertex-color-input-block";
import { GameTimeInputBlock } from "./game-time-input-block";
import { NOISE_PINS, noiseHelpers, vectorNoiseHelpers } from "./noise-formulas";
import { FlatNormalBlock } from "./flat-normal-block";
import { SurfaceSceneColorBlock } from "./scene-color-block";
import { QualityImageSourceBlock, QualityTextureBlock, TEXTURE_MIP_PINS, type TextureMips } from "./texture-quality";
import { TextureSizeBlock } from "./texture-size-block";
import { CubeTextureSampleBlock, CubeTextureSourceBlock } from "./cube-texture-sample-block";
import { EnvironmentSampleBlock } from "./environment-sample-block";
import { LogicalSceneTextureBlock } from "./logical-scene-texture-block";
import { BLACK_BODY, CHANNEL_FORMULAS, DIVIDE_FORMULA, FormulaBlock, ifFormula, ROTATE_ABOUT_AXIS, UNIT_FORMULA, type Formula, type FormulaHelper } from "./formula-block";
import { MeshAxesBlock, TwoSidedSignBlock } from "./mesh-frame-blocks";
import { createBumpOffset, createSpaceTransform, type SpaceSources } from "./space-transform-blocks";
import { DYNAMIC_PARAMETER_PINS, DynamicParameterBlock, PARTICLE_VALUES, ParticleValueBlock, type ParticleValueNode } from "./particle-read-blocks";
import { DepthFadeBlock, PixelDepthBlock, SurfaceSceneDepthBlock } from "./scene-depth-blocks";
import { NormalMapStrengthBlock } from "./normal-map-strength-block";
import { SceneNormalBlock } from "./scene-normal-block";
import { SurfacePerturbNormalBlock } from "./surface-facing";
import { StoredTangentNormalBlock, SurfaceTangentBlock } from "./surface-tangent-block";
import { UnitDirectionBlock } from "./unit-direction-block";
import { HapticVoronoiNoiseBlock } from "./voronoi-noise-block";
import { WaterSurfaceBlock } from "./water-surface-block";
import { MirrorReflectionBlock } from "./mirror-reflection-block";
import type { WaterWavesBlock } from "./water-waves-block";
import { WaterColorsBlock, WaterDepthFadeBlock, WaterFoamBlock, WaterReflectionBlock, WaterSceneColorBlock } from "./water-node-blocks";
import { CurrentScreenBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/currentScreenBlock";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { DerivativeBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/derivativeBlock";
import { FragCoordBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragCoordBlock";
import { ScreenSizeBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/screenSizeBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { AddBlock } from "@babylonjs/core/Materials/Node/Blocks/addBlock";
import { ArcTan2Block } from "@babylonjs/core/Materials/Node/Blocks/arcTan2Block";
import { ClampBlock } from "@babylonjs/core/Materials/Node/Blocks/clampBlock";
import { ConditionalBlock, ConditionalBlockConditions } from "@babylonjs/core/Materials/Node/Blocks/conditionalBlock";
import { ColorConverterBlock } from "@babylonjs/core/Materials/Node/Blocks/colorConverterBlock";
import { CrossBlock } from "@babylonjs/core/Materials/Node/Blocks/crossBlock";
import { DistanceBlock } from "@babylonjs/core/Materials/Node/Blocks/distanceBlock";
import { DivideBlock } from "@babylonjs/core/Materials/Node/Blocks/divideBlock";
import { DotBlock } from "@babylonjs/core/Materials/Node/Blocks/dotBlock";
import { GradientBlock, GradientBlockColorStep } from "@babylonjs/core/Materials/Node/Blocks/gradientBlock";
import { LengthBlock } from "@babylonjs/core/Materials/Node/Blocks/lengthBlock";
import { LerpBlock } from "@babylonjs/core/Materials/Node/Blocks/lerpBlock";
import { MaxBlock } from "@babylonjs/core/Materials/Node/Blocks/maxBlock";
import { MinBlock } from "@babylonjs/core/Materials/Node/Blocks/minBlock";
import { ModBlock } from "@babylonjs/core/Materials/Node/Blocks/modBlock";
import { MultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/multiplyBlock";
import { NegateBlock } from "@babylonjs/core/Materials/Node/Blocks/negateBlock";
import { NormalBlendBlock } from "@babylonjs/core/Materials/Node/Blocks/normalBlendBlock";
import { NormalizeBlock } from "@babylonjs/core/Materials/Node/Blocks/normalizeBlock";
import { OneMinusBlock } from "@babylonjs/core/Materials/Node/Blocks/oneMinusBlock";
import { PannerBlock } from "@babylonjs/core/Materials/Node/Blocks/pannerBlock";
import { PosterizeBlock } from "@babylonjs/core/Materials/Node/Blocks/posterizeBlock";
import { PowBlock } from "@babylonjs/core/Materials/Node/Blocks/powBlock";
import { ReciprocalBlock } from "@babylonjs/core/Materials/Node/Blocks/reciprocalBlock";
import { RefractBlock } from "@babylonjs/core/Materials/Node/Blocks/refractBlock";
import { RemapBlock } from "@babylonjs/core/Materials/Node/Blocks/remapBlock";
import { Rotate2dBlock } from "@babylonjs/core/Materials/Node/Blocks/rotate2dBlock";
import { ScaleBlock } from "@babylonjs/core/Materials/Node/Blocks/scaleBlock";
import { SmoothStepBlock } from "@babylonjs/core/Materials/Node/Blocks/smoothStepBlock";
import { StepBlock } from "@babylonjs/core/Materials/Node/Blocks/stepBlock";
import { SubtractBlock } from "@babylonjs/core/Materials/Node/Blocks/subtractBlock";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import {
  TrigonometryBlock,
  TrigonometryBlockOperations,
} from "@babylonjs/core/Materials/Node/Blocks/trigonometryBlock";
import { VectorMergerBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorMergerBlock";
import { VectorSplitterBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorSplitterBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialSystemValues } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialSystemValues";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CustomBlock } from "@babylonjs/core/Materials/Node/Blocks/customBlock";
import { SceneDepthBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/sceneDepthBlock";
import { PrePassTextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/prePassTextureBlock";
import { SimplexPerlin3DBlock } from "@babylonjs/core/Materials/Node/Blocks/simplexPerlin3DBlock";
import { WorleyNoise3DBlock } from "@babylonjs/core/Materials/Node/Blocks/worleyNoise3DBlock";
import type {
  MaterialOperation,
  MaterialValueType,
} from "@haptic/shader-graph";
import { componentCount, customGlslInterface, MATERIAL_COLOR_TEXTURE_PIN, materialGradientStops, noiseSettings, POSITION_TRANSFORM_TYPE, swizzleComponents, VECTOR_TRANSFORM_TYPE, vectorMaskChannels, VECTOR_MASK_CHANNELS, vectorNoiseSettings, type CustomGlslPin } from "@haptic/shader-graph";
import { customGlslFunctionName } from "./material-glsl-diagnostics";
import { UserInterfaceProgressBlock, UserInterfaceShapeBlock, type UserInterfaceShape } from "./user-interface-blocks";
import { ColorEncodingBlock } from "./color-encoding-block";
import { UprightTriPlanarBlock } from "./upright-triplanar-block";

/**
 * One lowered operation realised as Babylon blocks.
 *
 * A single catalog node can need more than one Babylon block (fwidth is
 * derivatives plus absolute values plus an add), so an adapter reports every
 * block it created and the connection points its pins map onto.
 */
export interface BlockRealization {
  blocks: NodeMaterialBlock[];
  inputs: Record<string, NodeMaterialConnectionPoint>;
  /**
   * The further connection points of an input pin that feeds several blocks of a composite; the compiler wires the
   * pin's value to each. A pass-through block is no substitute: Babylon's Elbow builds in the vertex stage behind a
   * constant or a parameter, which costs a varying and hands the fragment stage an interpolated copy.
   */
  fanIn?: Record<string, NodeMaterialConnectionPoint[]>;
  outputs: Record<string, NodeMaterialConnectionPoint>;
  /** What a texture's source draws from: one for each way it is read (`materialTextureReads`), in that order. */
  textureSources?: (QualityImageSourceBlock | CubeTextureSourceBlock)[];
}

/** The blocks a texture's source draws from, and its texture outputs at `pin` (`MaterialOperation.colorTexture`). */
export function textureSourceBlocks(operation: MaterialOperation, name: string, pin: string): { sources: QualityImageSourceBlock[]; outputs: Record<string, NodeMaterialConnectionPoint> } {
  const source = new QualityImageSourceBlock(name);
  if (operation.colorTexture !== "too") return { sources: [source], outputs: { [pin]: source.source } };
  const color = new QualityImageSourceBlock(`${name}_color`);
  return { sources: [source, color], outputs: { [pin]: source.source, [pin + MATERIAL_COLOR_TEXTURE_PIN]: color.source } };
}

/**
 * Connection points the compiler owns rather than the graph: world-space
 * geometry for surface materials and the screen UV of the fullscreen pass for
 * post-process materials.
 */
export interface MaterialPlumbing {
  logicalSceneBuffers?: boolean;
  /** The scene's fog takes the finished surface toward the fog's color (`fogTarget`). */
  fogsTowardFog?: boolean;
  particlePreview?: boolean;
  localNormal?: NodeMaterialConnectionPoint;
  localTangent?: NodeMaterialConnectionPoint;
  position?: NodeMaterialConnectionPoint;
  /** Each vertex's own matrix to the world: the mesh's, moved by its bones. */
  world?: NodeMaterialConnectionPoint;
  /** The mesh's (or its instance's) world matrix alone, without its bones. */
  meshWorld?: NodeMaterialConnectionPoint;
  /** The Material's one reader of the mesh's component, once a node asked for it (`meshAxes`). */
  meshAxes?: MeshAxesBlock;
  worldPosition?: NodeMaterialConnectionPoint;
  /** The surface's world position before any displacement: the rest point a Water Waves node evaluates at. */
  restWorldPosition?: NodeMaterialConnectionPoint;
  /** The graph's one Water Waves block, when it holds a Water Waves node. */
  waterWaves?: WaterWavesBlock;
  /** Offset used only to restore authored world-space graph input semantics. */
  worldOrigin?: NodeMaterialConnectionPoint;
  view?: NodeMaterialConnectionPoint;
  /** The matrix of the camera a Post-Process pass works on, whose own draw has none (`VECTOR_TRANSFORM_TYPE`). */
  sceneView?: NodeMaterialConnectionPoint;
  /** The camera's projection matrix: whether it is orthographic, for the view vector (`view-vector-block.ts`). */
  projection?: NodeMaterialConnectionPoint;
  viewProjection?: NodeMaterialConnectionPoint;
  /** Vector3 for graph pins. */
  worldNormal?: NodeMaterialConnectionPoint;
  /** Vector4 for Babylon blocks that register a Vector4 normal. */
  worldNormal4?: NodeMaterialConnectionPoint;
  worldTangent?: NodeMaterialConnectionPoint;
  /** The mesh's stored tangent in the world with its handedness (`WorldTangentBlock`). */
  worldTangent4?: NodeMaterialConnectionPoint;
  cameraPosition?: NodeMaterialConnectionPoint;
  /** The unit view vector toward the viewer, per pixel where read in the fragment stage (`ViewVectorBlock`). */
  viewDirection?: NodeMaterialConnectionPoint;
  uv?: NodeMaterialConnectionPoint;
  uv2?: NodeMaterialConnectionPoint;
  screenUv?: NodeMaterialConnectionPoint;
  /** The point of a Portal's opening under the pixel (`createPortalOpening`). */
  portalPoint?: NodeMaterialConnectionPoint;
  /** The front of a Portal's opening in the world, where its Material has a Fresnel. */
  portalNormal?: NodeMaterialConnectionPoint;
  /** A User Interface Material's element values, made once by the first node that reads them (`userInterfaceElement`). */
  userInterfaceElement?: { uv: NodeMaterialConnectionPoint; size: NodeMaterialConnectionPoint; position: NodeMaterialConnectionPoint };
  /** Clip-space transform vector input; connected after World Position Offset. */
  clipPosition?: NodeMaterialConnectionPoint;
  /** The Decal domain's projection (`createDecalPlumbing`). */
  decal?: import("./decal-projection-block").DecalProjectionBlock;
  /** The drawn object's origin, eye-relative, where no world matrix gives it (a decal's). */
  objectPosition?: NodeMaterialConnectionPoint;
}

interface BlockAdapterContext {
  operation: MaterialOperation;
  /** Unique, stable block name prefix derived from the operation id. */
  name: string;
  /** Texture asset guid to a live Babylon texture, or null when unavailable. */
  resolveTexture?: (guid: string) => unknown | null;
  plumbing: MaterialPlumbing;
  /** The blocks run in the vertex stage: World Position Offset reads them. */
  vertex?: boolean;
}

type BlockAdapter = (context: BlockAdapterContext) => BlockRealization;

export function babylonTypeFor(
  type: MaterialValueType,
): NodeMaterialBlockConnectionPointTypes {
  switch (type) {
    case "vec2":
      return NodeMaterialBlockConnectionPointTypes.Vector2;
    case "vec3":
      return NodeMaterialBlockConnectionPointTypes.Vector3;
    case "vec4":
      return NodeMaterialBlockConnectionPointTypes.Vector4;
    case "texture":
      return NodeMaterialBlockConnectionPointTypes.Object;
    case "float":
    default:
      return NodeMaterialBlockConnectionPointTypes.Float;
  }
}

/** Build the Babylon value object a constant InputBlock expects. */
export function babylonValueFor(
  type: MaterialValueType,
  components: readonly number[],
  asColor: boolean,
): unknown {
  const [x = 0, y = 0, z = 0, w = 1] = components;
  switch (type) {
    case "vec2":
      return new Vector2(x, y);
    case "vec3":
      return asColor ? new Color3(x, y, z) : new Vector3(x, y, z);
    case "vec4":
      return asColor ? new Color4(x, y, z, w) : new Vector4(x, y, z, w);
    case "float":
    default:
      return x;
  }
}

/**
 * An input block holding `components`. By default it is a shader constant: the value is written into the shader,
 * so it costs nothing per bind and the driver can fold it. `uniform` keeps it a uniform for a value that changes
 * after the build (a parameter, a global parameter).
 */
export function createConstantBlock(
  name: string,
  type: MaterialValueType,
  components: readonly number[],
  asColor = false,
  uniform = false,
): InputBlock {
  // Colors go through Color3/Color4 so the merged Babylon type matches the
  // pins that PBR and fragment output expect.
  const babylonType = asColor
    ? type === "vec3"
      ? NodeMaterialBlockConnectionPointTypes.Color3
      : NodeMaterialBlockConnectionPointTypes.Color4
    : babylonTypeFor(type);
  // Babylon removes digits from uniform names. Collapse separators first so
  // IDs such as custom_glsl_123_a cannot become reserved double underscores.
  const uniformName = name.replace(/[^A-Za-z]+/g, "_").replace(/^_+|_+$/g, "") || "value";
  const block = new InputBlock(uniformName, undefined, babylonType);
  block.value = babylonValueFor(type, components, asColor);
  block.convertToLinearSpace = asColor;
  // A value that is not finite cannot be written as a shader literal.
  block.isConstant = !uniform && components.every((component) => Number.isFinite(component));
  return block;
}

function attributeVector(
  name: string,
  attribute: string,
  components: 2 | 3 | 4,
): InputBlock {
  const type =
    components === 2
      ? NodeMaterialBlockConnectionPointTypes.Vector2
      : components === 3
        ? NodeMaterialBlockConnectionPointTypes.Vector3
        : NodeMaterialBlockConnectionPointTypes.Vector4;
  const block = new InputBlock(name, undefined, type);
  block.setAsAttribute(attribute);
  return block;
}

/**
 * (u, 1 − v): from the engine's screen UV (V = 0 at the top, as every engine UV) to a render target's texture
 * coordinates (V = 0 at its first, bottom, row), or back.
 */
function turnedOverV(name: string): { blocks: NodeMaterialBlock[]; input: NodeMaterialConnectionPoint; output: NodeMaterialConnectionPoint } {
  const split = new VectorSplitterBlock(`${name}_screenRow`);
  const fromTop = new OneMinusBlock(`${name}_screenRowTurned`);
  const merge = new VectorMergerBlock(`${name}_screenUv`);
  split.x.connectTo(merge.x);
  split.y.connectTo(fromTop.input);
  fromTop.output.connectTo(merge.y);
  return { blocks: [split, fromTop, merge], input: split.xyIn, output: merge.xyOut };
}

/**
 * A Scene Color, Scene Depth or Scene Normal sample: its UV pin takes a screen UV (V = 0 at the top), which reads the
 * pixel at that place on screen, so the buffer is sampled at its V turned over and its image is never flipped.
 */
function sceneBufferSample(
  name: string,
  block: NodeMaterialBlock & { uv: NodeMaterialConnectionPoint },
  outputs: Record<string, NodeMaterialConnectionPoint>,
): BlockRealization {
  const screen = turnedOverV(`${name}_buffer`);
  screen.output.connectTo(block.uv);
  return { blocks: [...screen.blocks, block], inputs: { uv: screen.input }, outputs };
}

function single(
  block: NodeMaterialBlock,
  inputs: Record<string, NodeMaterialConnectionPoint>,
  outputs: Record<string, NodeMaterialConnectionPoint>,
): BlockRealization {
  return { blocks: [block], inputs, outputs };
}

/** `left`/`right`/`output` blocks cover most binary math. */
function binary(
  factory: new (name: string) => NodeMaterialBlock & {
    left: NodeMaterialConnectionPoint;
    right: NodeMaterialConnectionPoint;
    output: NodeMaterialConnectionPoint;
  },
  inputA = "a",
  inputB = "b",
): BlockAdapter {
  return ({ name }) => {
    const block = new factory(name);
    return single(
      block,
      { [inputA]: block.left, [inputB]: block.right },
      { out: block.output },
    );
  };
}

function trigonometry(operation: TrigonometryBlockOperations): BlockAdapter {
  return ({ name }) => {
    const block = new TrigonometryBlock(name);
    block.operation = operation;
    return single(block, { value: block.input }, { out: block.output });
  };
}

/** Trigonometry blocks in sequence: `value` feeds the first, `out` is the last (the Degrees variants). */
function trigonometryChain(...operations: TrigonometryBlockOperations[]): BlockAdapter {
  return ({ name }) => {
    const blocks = operations.map((operation, index) => {
      const block = new TrigonometryBlock(index === operations.length - 1 ? name : `${name}_${index}`);
      block.operation = operation;
      return block;
    });
    for (let index = 1; index < blocks.length; index += 1) blocks[index - 1]!.output.connectTo(blocks[index]!.input);
    return { blocks, inputs: { value: blocks[0]!.input }, outputs: { out: blocks.at(-1)!.output } };
  };
}

/** Lift Babylon's scalar-only operations to the graph's resolved numeric width. */
function componentwise(scalar: BlockAdapter): BlockAdapter {
  return (context) => {
    const { name, operation } = context;
    const width = componentCount(operation.resolvedType);
    if (width === 1) return scalar(context);
    const result = new VectorMergerBlock(`${name}_result`);
    const blocks: NodeMaterialBlock[] = [result];
    const inputs: BlockRealization["inputs"] = {};
    const splitters = new Map<string, VectorSplitterBlock>();
    const axes = ["x", "y", "z", "w"] as const;
    for (const axis of axes.slice(0, width)) {
      const part = scalar({ ...context, name: `${name}_${axis}`, operation: { ...operation, resolvedType: "float" } });
      blocks.push(...part.blocks);
      for (const [pin, input] of Object.entries(part.inputs)) {
        let split = splitters.get(pin);
        if (!split) {
          split = new VectorSplitterBlock(`${name}_${pin}`);
          splitters.set(pin, split);
          blocks.push(split);
          inputs[pin] = width === 2 ? split.xyIn : width === 3 ? split.xyzIn : split.xyzw;
        }
        split[axis].connectTo(input);
        for (const further of part.fanIn?.[pin] ?? []) split[axis].connectTo(further);
      }
      part.outputs.out!.connectTo(result[axis]);
    }
    return { blocks, inputs, outputs: { out: width === 2 ? result.xyOut : width === 3 ? result.xyzOut : result.xyzw } };
  };
}

function conditional(condition: ConditionalBlockConditions): BlockAdapter {
  return componentwise(({ name }) => {
    const block = new ConditionalBlock(name);
    block.condition = condition;
    const trueValue = createConstantBlock(`${name}_true`, "float", [1]);
    const falseValue = createConstantBlock(`${name}_false`, "float", [0]);
    trueValue.output.connectTo(block.true);
    falseValue.output.connectTo(block.false);
    return {
      blocks: [block, trueValue, falseValue],
      inputs: { a: block.a, b: block.b },
      outputs: { out: block.output },
    };
  });
}

/** Links two blocks of a composite whose types only resolve once the compiler wires the node's inputs. */
function link(from: NodeMaterialConnectionPoint, to: NodeMaterialConnectionPoint): void {
  from.connectTo(to, true);
}

function trigBlock(name: string, operation: TrigonometryBlockOperations): TrigonometryBlock {
  const block = new TrigonometryBlock(name);
  block.operation = operation;
  return block;
}

/** 1 where a Float reads as true (above 0.5, as Select reads its Condition) and 0 elsewhere; `invert` swaps the two. */
function maskTest(name: string, invert = false) {
  const block = new ConditionalBlock(name);
  block.condition = ConditionalBlockConditions.GreaterThan;
  const threshold = createConstantBlock(`${name}_threshold`, "float", [0.5]);
  const whenTrue = createConstantBlock(`${name}_true`, "float", [invert ? 0 : 1]);
  const whenFalse = createConstantBlock(`${name}_false`, "float", [invert ? 1 : 0]);
  threshold.output.connectTo(block.b);
  whenTrue.output.connectTo(block.true);
  whenFalse.output.connectTo(block.false);
  return { blocks: [block, threshold, whenTrue, whenFalse] as NodeMaterialBlock[], input: block.a, output: block.output };
}

/** And is the smaller of two masks read as true or false, Or the larger. */
function maskCombine(factory: typeof MinBlock | typeof MaxBlock): BlockAdapter {
  return componentwise(({ name }) => {
    const combined = new factory(`${name}_combined`);
    const test = maskTest(name);
    combined.output.connectTo(test.input, true);
    return { blocks: [combined, ...test.blocks], inputs: { a: combined.left, b: combined.right }, outputs: { out: test.output } };
  });
}

const selectBlock: BlockAdapter = ({ name }) => {
  const block = new ConditionalBlock(name);
  block.condition = ConditionalBlockConditions.GreaterThan;
  const threshold = createConstantBlock(`${name}_threshold`, "float", [0.5]);
  threshold.output.connectTo(block.b);
  return {
    blocks: [block, threshold],
    inputs: { condition: block.a, whenTrue: block.true, whenFalse: block.false },
    outputs: { out: block.output },
  };
};

/**
 * Select picks each component by its own Condition component. A Condition that is one Float for the whole value
 * (the common case) keeps one conditional; only a vector Condition pays for one per component.
 */
const selectAdapter: BlockAdapter = (context) => {
  const { name, operation } = context;
  const width = componentCount(operation.resolvedType);
  const condition = operation.inputs.condition;
  const uniform = !condition || (condition.kind === "constant"
    ? condition.value.every((component) => component === condition.value[0])
    : condition.conversions?.at(-1)?.from === "float");
  if (width === 1) return selectBlock(context);
  if (!uniform) return componentwise(selectBlock)(context);
  const select = selectBlock(context);
  const split = new VectorSplitterBlock(`${name}_condition`);
  split.x.connectTo(select.inputs.condition!);
  return {
    blocks: [...select.blocks, split],
    inputs: { ...select.inputs, condition: width === 2 ? split.xyIn : width === 3 ? split.xyzIn : split.xyzw },
    outputs: select.outputs,
  };
};

/** A Color4 source's RGBA with its RGB and A beside it, the three outputs every color source has. */
function colorOutputs(name: string, color: NodeMaterialConnectionPoint, blocks: NodeMaterialBlock[]): BlockRealization {
  const split = new VectorSplitterBlock(`${name}_channels`);
  color.connectTo(split.xyzw);
  return { blocks: [...blocks, split], inputs: {}, outputs: { color, rgb: split.xyzOut, a: split.w } };
}

/**
 * The cell of a sprite sheet as UVs. Frame 0 is the top left cell, frames run left to right and then down, and a
 * Frame past the last cell starts over. V = 0 is the image's top (Material textures load unflipped, engine surfaces put
 * V = 0 at their top), so row r spans V from r / rows to (r + 1) / rows.
 */
const flipbookAdapter: BlockAdapter = ({ name }) => {
  const total = new MultiplyBlock(`${name}_total`);
  const frame = trigBlock(`${name}_frame`, TrigonometryBlockOperations.Floor);
  // frame - total * floor(frame / total): the wrapped frame, never negative.
  const laps = new DivideBlock(`${name}_laps`);
  link(frame.output, laps.left);
  link(total.output, laps.right);
  const wholeLaps = trigBlock(`${name}_wholeLaps`, TrigonometryBlockOperations.Floor);
  link(laps.output, wholeLaps.input);
  const lapped = new MultiplyBlock(`${name}_lapped`);
  link(total.output, lapped.left);
  link(wholeLaps.output, lapped.right);
  const index = new SubtractBlock(`${name}_index`);
  link(frame.output, index.left);
  link(lapped.output, index.right);
  const rowRatio = new DivideBlock(`${name}_rowRatio`);
  link(index.output, rowRatio.left);
  const row = trigBlock(`${name}_row`, TrigonometryBlockOperations.Floor);
  link(rowRatio.output, row.input);
  const rowStart = new MultiplyBlock(`${name}_rowStart`);
  link(row.output, rowStart.right);
  const column = new SubtractBlock(`${name}_column`);
  link(index.output, column.left);
  link(rowStart.output, column.right);
  const uv = new VectorSplitterBlock(`${name}_uv`);
  const u = new AddBlock(`${name}_u`);
  uv.x.connectTo(u.left);
  link(column.output, u.right);
  const cellU = new DivideBlock(`${name}_cellU`);
  u.output.connectTo(cellU.left);
  const v = new AddBlock(`${name}_v`);
  uv.y.connectTo(v.left);
  link(row.output, v.right);
  const cellV = new DivideBlock(`${name}_cellV`);
  v.output.connectTo(cellV.left);
  const result = new VectorMergerBlock(name);
  link(cellU.output, result.x);
  link(cellV.output, result.y);
  return {
    blocks: [total, frame, laps, wholeLaps, lapped, index, rowRatio, row, rowStart, column, uv, u, cellU, v, cellV, result],
    inputs: { uv: uv.xyIn, columns: total.left, rows: total.right, frame: frame.input },
    fanIn: { columns: [rowRatio.right, rowStart.left, cellU.right], rows: [cellV.right] },
    outputs: { out: result.xyOut },
  };
};

/** Overlay per component: 2ab where the base is below 0.5, else 1 - 2(1 - a)(1 - b). */
const blendOverlayAdapter = componentwise(({ name }) => {
  const two = createConstantBlock(`${name}_two`, "float", [2]);
  const product = new MultiplyBlock(`${name}_product`);
  const dark = new MultiplyBlock(`${name}_dark`);
  link(product.output, dark.left);
  two.output.connectTo(dark.right);
  const inverseBase = new OneMinusBlock(`${name}_inverseBase`);
  const inverseBlend = new OneMinusBlock(`${name}_inverseBlend`);
  const inverseProduct = new MultiplyBlock(`${name}_inverseProduct`);
  link(inverseBase.output, inverseProduct.left);
  link(inverseBlend.output, inverseProduct.right);
  const doubled = new MultiplyBlock(`${name}_doubled`);
  link(inverseProduct.output, doubled.left);
  two.output.connectTo(doubled.right);
  const light = new OneMinusBlock(`${name}_light`);
  link(doubled.output, light.input);
  const pick = new ConditionalBlock(name);
  pick.condition = ConditionalBlockConditions.LessThan;
  const half = createConstantBlock(`${name}_half`, "float", [0.5]);
  half.output.connectTo(pick.b);
  link(dark.output, pick.true);
  link(light.output, pick.false);
  return {
    blocks: [two, product, dark, inverseBase, inverseBlend, inverseProduct, doubled, light, pick, half],
    inputs: { base: product.left, blend: product.right },
    fanIn: { base: [inverseBase.input, pick.a], blend: [inverseBlend.input] },
    outputs: { out: pick.output },
  };
});

/** A node that is one formula over `pins`, each of the type given for it. */
function formulaBlock(name: string, pins: Readonly<Record<string, MaterialValueType>>, output: MaterialValueType, formula: Formula, helpers?: FormulaHelper | readonly FormulaHelper[]): BlockRealization {
  const types = Object.fromEntries(Object.entries(pins).map(([pin, type]) => [pin, babylonTypeFor(type)]));
  const block = new FormulaBlock(name, types, babylonTypeFor(output), formula, helpers);
  return single(block, Object.fromEntries(Object.keys(pins).map((pin) => [pin, block.getInputByName(pin)!])), { out: block.output });
}

/** The nodes that are one formula per channel, each operand at the node's resolved width. */
const CHANNEL_FORMULA_ADAPTERS = Object.fromEntries(Object.entries(CHANNEL_FORMULAS).map(([type, { pins, formula }]): [string, BlockAdapter] => [
  type,
  ({ name, operation }) => formulaBlock(name, Object.fromEntries(pins.map((pin) => [pin, operation.resolvedType])), operation.resolvedType, formula),
]));

/**
 * Divides as `DIVIDE_FORMULA` does, whatever B is: a literal B is a value of the Material's record, so Materials that
 * differ in it share one program.
 */
const divideAdapter: BlockAdapter = ({ name, operation: { resolvedType } }) =>
  formulaBlock(name, { a: resolvedType, b: resolvedType }, resolvedType, DIVIDE_FORMULA);

/** The turn of a color about the grey line, which is a turn of its hue. */
const hueShiftAdapter: BlockAdapter = ({ name }) => formulaBlock(name, { color: "vec3", shift: "float" }, "vec3",
  (color, shift) => `${color} + hapticRotateAboutAxis(vec3(1.0), ${shift} * 360.0, vec3(0.0), ${color})`, ROTATE_ABOUT_AXIS);

/** If leaves its A = B pin out where nothing sets it: A counts as the greater then. */
const ifAdapter: BlockAdapter = ({ name, operation }) => {
  const type = operation.resolvedType, equal = operation.inputs.equal !== undefined;
  return formulaBlock(name, { a: "float", b: "float", greater: type, ...(equal ? { equal: type } : {}), less: type }, type, ifFormula(equal));
};

const dotAdapter: BlockAdapter = (context) =>
  binary(context.operation.resolvedType === "float" ? MultiplyBlock : DotBlock)(context);

/** reflect(I, N) = I - 2 * dot(N, I) * N, preserving every resolved channel. */
const reflectAdapter: BlockAdapter = (context) => {
  const { name } = context;
  const dot = dotAdapter({ ...context, name: `${name}_dot` });
  const twice = new ScaleBlock(`${name}_twice`);
  const two = createConstantBlock(`${name}_two`, "float", [2]);
  link(dot.outputs.out!, twice.input);
  two.output.connectTo(twice.factor);
  const projected = new ScaleBlock(`${name}_projected`);
  link(twice.output, projected.factor);
  const result = new SubtractBlock(name);
  link(projected.output, result.right);
  return {
    blocks: [...dot.blocks, twice, two, projected, result],
    inputs: { incident: dot.inputs.a!, normal: dot.inputs.b! },
    fanIn: { incident: [result.left], normal: [projected.input] },
    outputs: { out: result.output },
  };
};

/**
 * Modulo with the sign of A: `sign(a) * mod(|a|, |b|)`. Babylon's block alone is GLSL `mod`, which
 * takes the sign of B.
 */
const moduloAdapter: BlockAdapter = ({ name }) => {
  const absA = trigBlock(`${name}_absA`, TrigonometryBlockOperations.Abs);
  const absB = trigBlock(`${name}_absB`, TrigonometryBlockOperations.Abs);
  const sign = trigBlock(`${name}_sign`, TrigonometryBlockOperations.Sign);
  const mod = new ModBlock(`${name}_mod`);
  // 1 where B is not 0. A B of 0 divides by 1 instead and the result is taken times 0.
  const divides = trigBlock(`${name}_divides`, TrigonometryBlockOperations.Sign);
  const zero = new OneMinusBlock(`${name}_zero`);
  const divisor = new AddBlock(`${name}_divisor`);
  const signed = new MultiplyBlock(`${name}_signed`);
  const result = new MultiplyBlock(name);
  link(absB.output, divides.input);
  link(divides.output, zero.input);
  link(absB.output, divisor.left);
  link(zero.output, divisor.right);
  link(absA.output, mod.left);
  link(divisor.output, mod.right);
  link(sign.output, signed.left);
  link(mod.output, signed.right);
  link(signed.output, result.left);
  link(divides.output, result.right);
  return {
    blocks: [absA, absB, sign, divides, zero, divisor, mod, signed, result],
    inputs: { a: absA.input, b: absB.input },
    fanIn: { a: [sign.input] },
    outputs: { out: result.output },
  };
};

/** Truncate toward zero, `sign(x) * floor(|x|)`, per component like its blocks. */
const truncateAdapter: BlockAdapter = ({ name }) => {
  const abs = trigBlock(`${name}_abs`, TrigonometryBlockOperations.Abs);
  const floor = trigBlock(`${name}_floor`, TrigonometryBlockOperations.Floor);
  const sign = trigBlock(`${name}_sign`, TrigonometryBlockOperations.Sign);
  const result = new MultiplyBlock(name);
  link(abs.output, floor.input);
  link(sign.output, result.left);
  link(floor.output, result.right);
  return {
    blocks: [abs, floor, sign, result],
    inputs: { value: abs.input },
    fanIn: { value: [sign.input] },
    outputs: { out: result.output },
  };
};

/** Luminance: the colour's channels by their perceived weight. Desaturate goes toward this grey. */
const luminanceAdapter: BlockAdapter = ({ name }) => {
  const weights = createConstantBlock(`${name}_weights`, "vec3", [0.3, 0.59, 0.11]);
  const block = new DotBlock(name);
  weights.output.connectTo(block.right);
  return { blocks: [block, weights], inputs: { color: block.left }, outputs: { out: block.output } };
};

/** Round, halves up: `floor(x + 0.5)`. GLSL's `round` may send a half either way, and most devices send it to even. */
const roundAdapter: BlockAdapter = ({ name }) => {
  const half = createConstantBlock(`${name}_half`, "float", [0.5]);
  const raised = new AddBlock(`${name}_raised`);
  const floor = trigBlock(name, TrigonometryBlockOperations.Floor);
  link(half.output, raised.right);
  link(raised.output, floor.input);
  return { blocks: [half, raised, floor], inputs: { value: raised.left }, outputs: { out: floor.output } };
};

/**
 * Sphere Mask: `saturate((1 - length(A - B) / max(Radius, 1e-5)) / max(1 - Hardness, 1e-5))`, 1 at B and 0 from
 * Radius out. A Float A and B measure |A - B|, as Distance does.
 */
const sphereMaskAdapter: BlockAdapter = (context) => {
  const { name } = context;
  const distance = ADAPTERS["vector.distance"]!({ ...context, name: `${name}_distance` });
  const epsilon = createConstantBlock(`${name}_epsilon`, "float", [1e-5]);
  const radius = new MaxBlock(`${name}_radius`);
  epsilon.output.connectTo(radius.right);
  const ratio = new DivideBlock(`${name}_ratio`);
  link(distance.outputs.out!, ratio.left);
  link(radius.output, ratio.right);
  const inside = new OneMinusBlock(`${name}_inside`);
  link(ratio.output, inside.input);
  const softness = new OneMinusBlock(`${name}_softness`);
  const width = new MaxBlock(`${name}_width`);
  link(softness.output, width.left);
  epsilon.output.connectTo(width.right);
  const scaled = new DivideBlock(`${name}_scaled`);
  link(inside.output, scaled.left);
  link(width.output, scaled.right);
  const mask = new ClampBlock(name);
  mask.minimum = 0;
  mask.maximum = 1;
  link(scaled.output, mask.value);
  return {
    blocks: [...distance.blocks, epsilon, radius, ratio, inside, softness, width, scaled, mask],
    inputs: { a: distance.inputs.a!, b: distance.inputs.b!, radius: radius.left, hardness: softness.input },
    outputs: { out: mask.output },
  };
};

/**
 * A 3D noise block's realisation. With its place (`pin`) unwired it exposes a `uv` input instead, which
 * the compiler feeds the mesh or screen UV like any unwired UV: the noise then shows its pattern
 * at once, as Voronoi does, where a constant coordinate would give one flat value.
 */
function noiseCoordinates(
  name: string,
  block: NodeMaterialBlock,
  seed: NodeMaterialConnectionPoint,
  unwired: boolean,
  inputs: Record<string, NodeMaterialConnectionPoint>,
  outputs: Record<string, NodeMaterialConnectionPoint>,
  pin = "coordinates",
): BlockRealization {
  if (!unwired) return single(block, { [pin]: seed, ...inputs }, outputs);
  // (u, v, 0): what wiring the UV node into Coordinates gives, by the vector widening rule.
  const flat = new VectorMergerBlock(`${name}_uv`);
  const depth = createConstantBlock(`${name}_uvDepth`, "float", [0]);
  depth.output.connectTo(flat.z);
  flat.xyzOut.connectTo(seed);
  return { blocks: [flat, depth, block], inputs: { uv: flat.xyIn, ...inputs }, outputs };
}

/** Babylon has no fwidth block; compose it from the derivative pair. */
const fwidthAdapter: BlockAdapter = ({ name }) => {
  const derivative = new DerivativeBlock(name);
  const absX = new TrigonometryBlock(`${name}_absX`);
  absX.operation = TrigonometryBlockOperations.Abs;
  const absY = new TrigonometryBlock(`${name}_absY`);
  absY.operation = TrigonometryBlockOperations.Abs;
  const sum = new AddBlock(`${name}_sum`);
  derivative.dx.connectTo(absX.input);
  derivative.dy.connectTo(absY.input);
  absX.output.connectTo(sum.left);
  absY.output.connectTo(sum.right);
  return {
    blocks: [derivative, absX, absY, sum],
    inputs: { value: derivative.input },
    outputs: { out: sum.output },
  };
};

/** log2(x) is the natural log scaled by 1/ln(2). */
const log2Adapter: BlockAdapter = ({ name }) => {
  const log = new TrigonometryBlock(name);
  log.operation = TrigonometryBlockOperations.Log;
  const scale = new ScaleBlock(`${name}_scale`);
  const factor = createConstantBlock(`${name}_factor`, "float", [Math.LOG2E]);
  log.output.connectTo(scale.input);
  factor.output.connectTo(scale.factor);
  return {
    blocks: [log, scale, factor],
    inputs: { value: log.input },
    outputs: { out: scale.output },
  };
};

const inverseSqrtAdapter: BlockAdapter = ({ name }) => {
  const sqrt = new TrigonometryBlock(name);
  sqrt.operation = TrigonometryBlockOperations.Sqrt;
  const reciprocal = new ReciprocalBlock(`${name}_reciprocal`);
  sqrt.output.connectTo(reciprocal.input);
  return {
    blocks: [sqrt, reciprocal],
    inputs: { value: sqrt.input },
    outputs: { out: reciprocal.output },
  };
};

const saturateAdapter: BlockAdapter = ({ name }) => {
  const clamp = new ClampBlock(name);
  clamp.minimum = 0;
  clamp.maximum = 1;
  return single(clamp, { value: clamp.value }, { out: clamp.output });
};

/** Dynamic bounds need graph inputs; Babylon ClampBlock only has properties. */
const clampAdapter: BlockAdapter = ({ name }) => {
  const lower = new MaxBlock(`${name}_lower`);
  const upper = new MinBlock(`${name}_upper`);
  lower.output.connectTo(upper.left);
  return { blocks: [lower, upper], inputs: { value: lower.left, min: lower.right, max: upper.right }, outputs: { out: upper.output } };
};

const systemInput = (
  systemValue: NodeMaterialSystemValues,
  type: NodeMaterialBlockConnectionPointTypes,
  pinId: string,
): BlockAdapter => {
  return ({ name }) => {
    const block = new InputBlock(name, undefined, type);
    block.setAsSystemValue(systemValue);
    return single(block, {}, { [pinId]: block.output });
  };
};

const attributeInput = (
  attribute: string,
  type: NodeMaterialBlockConnectionPointTypes,
  pinId: string,
): BlockAdapter => {
  return ({ name }) => {
    const block = new InputBlock(name, undefined, type);
    block.setAsAttribute(attribute);
    return single(block, {}, { [pinId]: block.output });
  };
};

const ADAPTERS: Record<string, BlockAdapter> = {
  "noise.perlin": ({ name, operation }) => {
    const block = new SimplexPerlin3DBlock(name);
    return noiseCoordinates(name, block, block.seed, operation.inputs.coordinates === undefined, {}, { out: block.output });
  },
  "noise.levels": ({ name, operation }) => {
    const helpers = noiseHelpers(noiseSettings(operation)), { name: own } = helpers.at(-1)!;
    const { blocks, inputs, outputs } = formulaBlock(name, NOISE_PINS, "float", (...pins) => `${own}(${pins.join(", ")})`, helpers);
    const { position, ...rest } = inputs;
    return noiseCoordinates(name, blocks[0]!, position!, operation.inputs.position === undefined, rest, outputs, "position");
  },
  "noise.vector": ({ name, operation }) => {
    const helpers = vectorNoiseHelpers(vectorNoiseSettings(operation)), { name: own } = helpers.at(-1)!;
    const { blocks, inputs, outputs } = formulaBlock(name, { position: "vec3" }, "vec4", (position) => `${own}(${position})`, helpers);
    const split = new VectorSplitterBlock(`${name}_split`);
    outputs.out!.connectTo(split.xyzw);
    const made = noiseCoordinates(name, blocks[0]!, inputs.position!, operation.inputs.position === undefined, {}, { xyz: split.xyzOut, w: split.w }, "position");
    return { ...made, blocks: [...made.blocks, split] };
  },
  "noise.voronoi": ({ name }) => {
    const block = new HapticVoronoiNoiseBlock(name);
    return single(block, { uv: block.seed, offset: block.offset, density: block.density }, { out: block.output, cells: block.cells });
  },
  "noise.worley": ({ name, operation }) => {
    const block = new WorleyNoise3DBlock(name);
    return noiseCoordinates(name, block, block.seed, operation.inputs.coordinates === undefined,
      { jitter: block.jitter }, { out: block.output, f1: block.x, f2: block.y });
  },
  "math.oneMinus": ({ name }) => {
    const block = new OneMinusBlock(name);
    return single(block, { value: block.input }, { out: block.output });
  },
  "math.add": binary(AddBlock),
  "math.subtract": binary(SubtractBlock),
  "math.multiply": binary(MultiplyBlock),
  "math.divide": divideAdapter,
  "math.min": binary(MinBlock),
  "math.max": binary(MaxBlock),
  "math.mod": moduloAdapter,
  "math.negate": ({ name }) => {
    const block = new NegateBlock(name);
    return single(block, { value: block.value }, { out: block.output });
  },
  "math.reciprocal": ({ name }) => {
    const block = new ReciprocalBlock(name);
    return single(block, { value: block.input }, { out: block.output });
  },
  "math.radians": trigonometry(TrigonometryBlockOperations.Radians),
  "math.degrees": trigonometry(TrigonometryBlockOperations.Degrees),
  "math.sin": trigonometry(TrigonometryBlockOperations.Sin),
  "math.cos": trigonometry(TrigonometryBlockOperations.Cos),
  "math.tan": trigonometry(TrigonometryBlockOperations.Tan),
  "math.asin": trigonometry(TrigonometryBlockOperations.ArcSin),
  "math.acos": trigonometry(TrigonometryBlockOperations.ArcCos),
  "math.atan": trigonometry(TrigonometryBlockOperations.ArcTan),
  "math.atan2": componentwise(({ name }) => {
    const block = new ArcTan2Block(name);
    // Babylon names its first atan(y, x) argument `x`.
    return single(block, { y: block.x, x: block.y }, { out: block.output });
  }),
  "math.sinDegrees": trigonometryChain(TrigonometryBlockOperations.Radians, TrigonometryBlockOperations.Sin),
  "math.cosDegrees": trigonometryChain(TrigonometryBlockOperations.Radians, TrigonometryBlockOperations.Cos),
  "math.tanDegrees": trigonometryChain(TrigonometryBlockOperations.Radians, TrigonometryBlockOperations.Tan),
  "math.asinDegrees": trigonometryChain(TrigonometryBlockOperations.ArcSin, TrigonometryBlockOperations.Degrees),
  "math.acosDegrees": trigonometryChain(TrigonometryBlockOperations.ArcCos, TrigonometryBlockOperations.Degrees),
  "math.atanDegrees": trigonometryChain(TrigonometryBlockOperations.ArcTan, TrigonometryBlockOperations.Degrees),
  "math.atan2Degrees": componentwise(({ name }) => {
    const block = new ArcTan2Block(`${name}_radians`);
    const degrees = new TrigonometryBlock(name);
    degrees.operation = TrigonometryBlockOperations.Degrees;
    block.output.connectTo(degrees.input);
    return { blocks: [block, degrees], inputs: { y: block.x, x: block.y }, outputs: { out: degrees.output } };
  }),
  "math.pow": ({ name }) => {
    const block = new PowBlock(name);
    return single(
      block,
      { base: block.value, exponent: block.power },
      { out: block.output },
    );
  },
  "math.exp": trigonometry(TrigonometryBlockOperations.Exp),
  "math.exp2": trigonometry(TrigonometryBlockOperations.Exp2),
  "math.log": trigonometry(TrigonometryBlockOperations.Log),
  "math.log2": log2Adapter,
  ...CHANNEL_FORMULA_ADAPTERS,
  "math.sqrt": trigonometry(TrigonometryBlockOperations.Sqrt),
  "math.inverseSqrt": inverseSqrtAdapter,
  "math.abs": trigonometry(TrigonometryBlockOperations.Abs),
  "math.sign": trigonometry(TrigonometryBlockOperations.Sign),
  "math.floor": trigonometry(TrigonometryBlockOperations.Floor),
  "math.ceil": trigonometry(TrigonometryBlockOperations.Ceiling),
  "math.round": roundAdapter,
  "math.fract": trigonometry(TrigonometryBlockOperations.Fract),
  "math.truncate": truncateAdapter,
  "math.clamp": clampAdapter,
  "math.saturate": saturateAdapter,
  "math.mix": ({ name }) => {
    const block = new LerpBlock(name);
    return single(
      block,
      { a: block.left, b: block.right, alpha: block.gradient },
      { out: block.output },
    );
  },
  "math.step": componentwise(({ name }) => {
    const block = new StepBlock(name);
    return single(
      block,
      { edge: block.edge, value: block.value },
      { out: block.output },
    );
  }),
  "math.smoothstep": componentwise(({ name }) => {
    const block = new SmoothStepBlock(name);
    return single(
      block,
      { edgeA: block.edge0, edgeB: block.edge1, value: block.value },
      { out: block.output },
    );
  }),
  "math.remap": componentwise(({ name }) => {
    const block = new RemapBlock(name);
    return single(
      block,
      {
        value: block.input,
        fromMin: block.sourceMin,
        fromMax: block.sourceMax,
        toMin: block.targetMin,
        toMax: block.targetMax,
      },
      { out: block.output },
    );
  }),
  "math.sphereMask": sphereMaskAdapter,
  "vector.dot": dotAdapter,
  "vector.cross": binary(CrossBlock),
  "vector.distance": (context) => {
    if (context.operation.resolvedType !== "float") return binary(DistanceBlock)(context);
    const difference = binary(SubtractBlock)(context);
    const absolute = trigonometry(TrigonometryBlockOperations.Abs)({ ...context, name: `${context.name}_absolute` });
    difference.outputs.out!.connectTo(absolute.inputs.value!);
    return { blocks: [...difference.blocks, ...absolute.blocks], inputs: difference.inputs, outputs: absolute.outputs };
  },
  "vector.append": ({ name, operation }) => {
    const [a, b] = operation.properties.widths as [MaterialValueType, MaterialValueType];
    return formulaBlock(name, { a, b }, operation.resolvedType, (first, second) => `${operation.resolvedType}(${first}, ${second})`);
  },
  "vector.deriveNormalZ": ({ name }) => formulaBlock(name, { xy: "vec2" }, "vec3", (xy) => `vec3(${xy}, sqrt(max(1.0 - dot(${xy}, ${xy}), 0.0)))`),
  "vector.rotateAboutAxis": ({ name }) => formulaBlock(name, { axis: "vec3", angle: "float", pivot: "vec3", position: "vec3" }, "vec3",
    (axis, angle, pivot, position) => `hapticRotateAboutAxis(${axis}, ${angle}, ${pivot}, ${position})`, ROTATE_ABOUT_AXIS),
  "vector.length": (context) => {
    if (context.operation.resolvedType === "float") return trigonometry(TrigonometryBlockOperations.Abs)(context);
    const { name } = context;
    const block = new LengthBlock(name);
    return single(block, { value: block.value }, { out: block.output });
  },
  "vector.normalize": (context) => {
    if (context.operation.resolvedType === "float") return trigonometry(TrigonometryBlockOperations.Sign)(context);
    const { name, operation: { resolvedType } } = context;
    return formulaBlock(name, { value: resolvedType }, resolvedType, UNIT_FORMULA);
  },
  "vector.reflect": reflectAdapter,
  "vector.refract": ({ name }) => {
    const block = new RefractBlock(name);
    return single(
      block,
      { incident: block.incident, normal: block.normal, eta: block.ior },
      { out: block.output },
    );
  },
  "vector.combine": ({ name }) => {
    const block = new VectorMergerBlock(name);
    return {
      blocks: [block],
      inputs: { x: block.x, y: block.y, z: block.z, w: block.w },
      outputs: {
        xy: block.xyOut,
        xyz: block.xyzOut,
        xyzw: block.xyzw,
      },
    };
  },
  "vector.mask": ({ name, operation }): BlockRealization => {
    const split = new VectorSplitterBlock(`${name}_split`);
    const value = split.xyzw;
    const channels = vectorMaskChannels(operation.properties).map((channel) => [split.x, split.y, split.z, split.w][VECTOR_MASK_CHANNELS.indexOf(channel)]!);
    if (channels.length === 1) return { blocks: [split], inputs: { value }, outputs: { out: channels[0]! } };
    const merge = new VectorMergerBlock(`${name}_merge`);
    channels.forEach((channel, index) => channel.connectTo([merge.x, merge.y, merge.z, merge.w][index]!));
    return { blocks: [split, merge], inputs: { value }, outputs: { out: channels.length === 2 ? merge.xyOut : channels.length === 3 ? merge.xyzOut : merge.xyzw } };
  },
  "vector.swizzle": ({ name, operation }): BlockRealization => {
    const split = new VectorSplitterBlock(`${name}_split`);
    const axes = swizzleComponents(operation.properties).map((axis) => split[axis]);
    if (axes.length === 1) return { blocks: [split], inputs: { value: split.xyzw }, outputs: { out: axes[0]! } };
    const merge = new VectorMergerBlock(`${name}_merge`);
    axes.forEach((axis, index) => axis.connectTo([merge.x, merge.y, merge.z, merge.w][index]!));
    return { blocks: [split, merge], inputs: { value: split.xyzw }, outputs: { out: axes.length === 2 ? merge.xyOut : axes.length === 3 ? merge.xyzOut : merge.xyzw } };
  },
  "vector.split": ({ name }): BlockRealization => {
    const block = new VectorSplitterBlock(name);
    return {
      blocks: [block],
      inputs: { value: block.xyzw },
      outputs: { x: block.x, y: block.y, z: block.z, w: block.w },
    };
  },
  "logic.equal": conditional(ConditionalBlockConditions.Equal),
  "logic.notEqual": conditional(ConditionalBlockConditions.NotEqual),
  "logic.lessThan": conditional(ConditionalBlockConditions.LessThan),
  "logic.greaterThan": conditional(ConditionalBlockConditions.GreaterThan),
  "logic.lessOrEqual": conditional(ConditionalBlockConditions.LessOrEqual),
  "logic.greaterOrEqual": conditional(ConditionalBlockConditions.GreaterOrEqual),
  "logic.and": maskCombine(MinBlock),
  "logic.or": maskCombine(MaxBlock),
  "logic.not": componentwise(({ name }) => {
    const test = maskTest(name, true);
    return { blocks: test.blocks, inputs: { value: test.input }, outputs: { out: test.output } };
  }),
  "logic.select": selectAdapter,
  "logic.if": ifAdapter,
  "derivative.ddx": ({ name }) => {
    const block = new DerivativeBlock(name);
    return single(block, { value: block.input }, { out: block.dx });
  },
  "derivative.ddy": ({ name }) => {
    const block = new DerivativeBlock(name);
    return single(block, { value: block.input }, { out: block.dy });
  },
  "derivative.fwidth": fwidthAdapter,
  "input.uv": ({ name, plumbing, operation }) => {
    // Channel 1 is a mesh's second UV set (glTF TEXCOORD_1); particles and glyphs have one UV set.
    const second = operation.properties.channel === 1;
    const provided = second ? plumbing.uv2 ?? plumbing.uv : plumbing.uv;
    if (provided) {
      return { blocks: [], inputs: {}, outputs: { uv: provided } };
    }
    const block = new InputBlock(
      name,
      undefined,
      NodeMaterialBlockConnectionPointTypes.Vector2,
    );
    block.setAsAttribute(second ? "uv2" : "uv");
    return single(block, {}, { uv: block.output });
  },
  "input.vertexColor": (context) => {
    const color = new VertexColorInputBlock(context.name);
    return colorOutputs(context.name, color.output, [color]);
  },
  "input.particleColor": (context) => {
    // The emitter's colour is a display colour: decoded to linear where it enters the graph, as every graph colour
    // is linear; the Particle output encodes the result once. The preview's white is the same either way.
    const source = context.plumbing.particlePreview
      ? (() => { const block = new InputBlock(context.name); block.value = new Color4(1, 1, 1, 1); return single(block, {}, { color: block.output }); })()
      : attributeInput("particle_color", NodeMaterialBlockConnectionPointTypes.Color4, "color")(context);
    const linear = new ColorEncodingBlock(`${context.name}_linear`, "linear");
    source.outputs.color!.connectTo(linear.input);
    return colorOutputs(context.name, linear.output, [...source.blocks, linear]);
  },
  ...Object.fromEntries(Object.entries(PARTICLE_VALUES).map(([type, { pin }]): [string, BlockAdapter] => [type, ({ name, plumbing }) => {
    const block = new ParticleValueBlock(name, type as ParticleValueNode, plumbing.particlePreview);
    if (type !== "input.particlePosition" || plumbing.particlePreview) return single(block, {}, { [pin]: block.output });
    // The vertex program tells it from the eye's origin.
    const absolute = new AddBlock(`${name}_absolute`);
    block.output.connectTo(absolute.left);
    plumbing.worldOrigin!.connectTo(absolute.right);
    return { blocks: [block, absolute], inputs: {}, outputs: { [pin]: absolute.output } };
  }])),
  "input.dynamicParameter": ({ name }) => {
    const block = new DynamicParameterBlock(name);
    return single(block, { default: block.default }, Object.fromEntries(DYNAMIC_PARAMETER_PINS.map((pin, index) => [pin, block.outputs[index]!])));
  },
  "input.time": ({ name }) => {
    const block = new GameTimeInputBlock(name);
    return single(block, {}, { time: block.output });
  },
  "input.waterSurface": ({ name, plumbing }) => {
    const block = new WaterSurfaceBlock(name);
    // With a Water Waves node the water mesh uploads no displaced vertices: Wave Height and Simulation Time follow that node.
    plumbing.waterWaves?.height.connectTo(block.gpuWaveHeight);
    plumbing.waterWaves?.time.connectTo(block.gpuTime);
    return single(block, {}, Object.fromEntries(block.outputs.map((output) => [output.name, output])));
  },
  "input.waterWaves": ({ plumbing }) => {
    // The compiler creates the one block, at the rest world position, before any node is realized.
    const block = plumbing.waterWaves;
    if (!block) throw new Error("Water Waves is only available in a Surface material");
    return { blocks: [], inputs: {}, outputs: { offset: block.offset, height: block.height, normal: block.normal, crestFoam: block.crestFoam, subsurface: block.subsurface, time: block.time } };
  },
  // The water nodes read the graph's Water Waves block per pixel where there is one: Wave Height and Crest Foam, and its
  // Normal for an unconnected Normal pin.
  "input.waterColors": ({ name, plumbing }) => {
    const block = new WaterColorsBlock(name);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    return { blocks: [block], inputs: {}, outputs: { shallowColor: block.shallowColor, deepColor: block.deepColor, foamColor: block.foamColor, opacity: block.opacity, sceneLight: block.sceneLight } };
  },
  "input.waterFoam": ({ name, plumbing }) => {
    const block = new WaterFoamBlock(name);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    plumbing.waterWaves?.height.connectTo(block.waveHeight);
    plumbing.waterWaves?.crestFoam.connectTo(block.crestFoam);
    plumbing.waterWaves?.edgeTurbulence.connectTo(block.edgeTurbulence);
    return { blocks: [block], inputs: {}, outputs: { foam: block.foam, crestFoam: block.crest, shoreFoam: block.shore, contactFoam: block.contact } };
  },
  "input.waterDepthFade": ({ name, plumbing }) => {
    const block = new WaterDepthFadeBlock(name);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    plumbing.cameraPosition?.connectTo(block.cameraPosition);
    plumbing.view?.connectTo(block.view);
    plumbing.waterWaves?.height.connectTo(block.waveHeight);
    plumbing.waterWaves?.normal.connectTo(block.waveNormal);
    return { blocks: [block], inputs: { distance: block.distance }, outputs: { depth: block.depth, fade: block.fade, transmittance: block.transmittance, edgeFade: block.edgeFade, scatter: block.scatter } };
  },
  "input.waterSceneColor": ({ name, plumbing, operation }) => {
    const block = new WaterSceneColorBlock(name);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    plumbing.cameraPosition?.connectTo(block.cameraPosition);
    plumbing.view?.connectTo(block.view);
    if (!operation.inputs.normal) plumbing.waterWaves?.normal.connectTo(block.waveNormal);
    return { blocks: [block], inputs: { normal: block.normal, refraction: block.refraction }, outputs: { color: block.color, available: block.available } };
  },
  "input.waterReflection": ({ name, plumbing, operation }) => {
    const block = new WaterReflectionBlock(name);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    plumbing.cameraPosition?.connectTo(block.cameraPosition);
    plumbing.view?.connectTo(block.view);
    plumbing.viewProjection?.connectTo(block.viewProjection);
    if (!operation.inputs.normal) {
      plumbing.waterWaves?.normal.connectTo(block.waveNormal);
      plumbing.waterWaves?.mirrorNormal.connectTo(block.mirrorNormal);
    }
    plumbing.waterWaves?.slopeVariance.connectTo(block.slopeVariance);
    plumbing.waterWaves?.height.connectTo(block.waveHeight);
    return { blocks: [block], inputs: { normal: block.normal, roughness: block.roughness }, outputs: { color: block.color, fresnel: block.fresnel, shadingNormal: block.shadingNormal, shadingRoughness: block.shadingRoughness, sparkle: block.sparkle } };
  },
  "input.cameraPosition": ({ name, plumbing }) => {
    const relative: BlockRealization = plumbing.cameraPosition
      ? { blocks: [], inputs: {}, outputs: { position: plumbing.cameraPosition } }
      : systemInput(
      NodeMaterialSystemValues.CameraPosition,
      NodeMaterialBlockConnectionPointTypes.Vector3,
      "position",
    )({ name, plumbing, operation: undefined as never });
    if (!plumbing.worldOrigin) return relative;
    const absolute = new AddBlock(`${name}_absolute`);
    relative.outputs.position!.connectTo(absolute.left);
    plumbing.worldOrigin.connectTo(absolute.right);
    return { blocks: [...relative.blocks, absolute], inputs: {}, outputs: { position: absolute.output } };
  },
  "input.screenSize": ({ name }) => {
    const block = new ScreenSizeBlock(name);
    return single(block, {}, { size: block.xy });
  },
  "input.screenUv": ({ name, plumbing }) => {
    // A post-process reads the fullscreen pass position the compiler derives; any other material divides the
    // pixel's coordinate by the screen size. Both run 0 to 1 from the top left, as every engine UV does: the pixel's
    // coordinate counts from the bottom row, so its V is turned over.
    if (plumbing.screenUv) return { blocks: [], inputs: {}, outputs: { uv: plumbing.screenUv } };
    const pixel = new FragCoordBlock(`${name}_pixel`);
    const size = new ScreenSizeBlock(`${name}_size`);
    const uv = new DivideBlock(`${name}_fromBottom`);
    pixel.xy.connectTo(uv.left);
    size.xy.connectTo(uv.right);
    const top = turnedOverV(name);
    uv.output.connectTo(top.input);
    return { blocks: [pixel, size, uv, ...top.blocks], inputs: {}, outputs: { uv: top.output } };
  },
  "input.sceneColor": ({ name, operation, plumbing }) => {
    if (plumbing.worldPosition) {
      const block = new SurfaceSceneColorBlock(name, plumbing.fogsTowardFog === true);
      plumbing.worldPosition.connectTo(block.worldPosition);
      plumbing.view?.connectTo(block.view);
      // Unconnected, it reads behind this pixel, never at the mesh UV the compiler gives a blank UV input.
      return { blocks: [block], inputs: operation.inputs.uv ? { uv: block.uv } : {}, outputs: { color: block.rgba, rgb: block.rgb, a: block.a } };
    }
    const block = new CurrentScreenBlock(name);
    return sceneBufferSample(name, block, { color: block.rgba, rgb: block.rgb, a: block.a });
  },
  "input.mirrorReflection": ({ name, plumbing }) => {
    // A Mirror surface's reflection at its own screen position; black on any other mesh.
    if (!plumbing.worldPosition) throw new Error("Mirror Reflection is only available in a Surface material");
    const block = new MirrorReflectionBlock(name);
    plumbing.worldPosition.connectTo(block.worldPosition);
    return single(block, { offset: block.offset }, { color: block.color });
  },
  "input.environmentSample": ({ name }) => {
    const block = new EnvironmentSampleBlock(name);
    return single(block, { direction: block.direction, roughness: block.roughness }, { color: block.color });
  },
  "texture.transformUv": ({ name }) => {
    // Tiling, then Rotation (degrees, counter-clockwise) around the UV origin, then Offset.
    const scale = new MultiplyBlock(name);
    const radians = trigBlock(`${name}_radians`, TrigonometryBlockOperations.Radians);
    const rotate = new Rotate2dBlock(`${name}_rotation`);
    const offset = new AddBlock(`${name}_offset`);
    // Multiply's output takes its type from the UV it is given; Rotate 2D's input is Vector2.
    scale.output.connectTo(rotate.input, true);
    link(radians.output, rotate.angle);
    rotate.output.connectTo(offset.left);
    return {
      blocks: [scale, radians, rotate, offset],
      inputs: {
        uv: scale.left,
        tiling: scale.right,
        rotation: radians.input,
        offset: offset.right,
      },
      outputs: { out: offset.output },
    };
  },
  "texture.panner": ({ name, operation }) => {
    const block = new PannerBlock(name);
    const blocks: NodeMaterialBlock[] = [block];
    if (!operation.inputs.time) {
      // Unwired, Time is the game's own clock, as the Time node gives it.
      const time = new GameTimeInputBlock(`${name}_time`);
      time.output.connectTo(block.time);
      blocks.push(time);
    }
    return { blocks, inputs: { uv: block.uv, speed: block.speed, time: block.time }, outputs: { out: block.output } };
  },
  "texture.rotator": ({ name }) => {
    // Rotation around Center: move Center to the origin, rotate by Angle (degrees, counter-clockwise), move back.
    const offset = new SubtractBlock(`${name}_offset`);
    const radians = trigBlock(`${name}_radians`, TrigonometryBlockOperations.Radians);
    const rotate = new Rotate2dBlock(`${name}_rotation`);
    // Subtract's output takes its type from the UV it is given; Rotate 2D's input is Vector2.
    link(offset.output, rotate.input);
    link(radians.output, rotate.angle);
    const result = new AddBlock(name);
    rotate.output.connectTo(result.left);
    return {
      blocks: [offset, radians, rotate, result],
      inputs: { uv: offset.left, center: offset.right, angle: radians.input },
      fanIn: { center: [result.right] },
      outputs: { out: result.output },
    };
  },
  "texture.flipbook": flipbookAdapter,
  "texture.size": ({ name }) => {
    const block = new TextureSizeBlock(name);
    return { blocks: [block], inputs: { texture: block.source }, outputs: { size: block.size, texelSize: block.texelSize } };
  },
  "texture.triplanar": (context) => {
    const { name, operation, plumbing } = context;
    if (!plumbing.worldPosition || !plumbing.worldNormal) throw new Error("Triplanar is only available in a Surface material");
    const block = new UprightTriPlanarBlock(name);
    block.convertToLinearSpace = operation.properties.colorSpace !== "data";
    // The absolute world position, so the pattern stays put when the render origin moves.
    const position = ADAPTERS["input.worldPosition"]!({ ...context, name: `${name}_position` });
    const scaled = new ScaleBlock(`${name}_scaled`);
    position.outputs.position!.connectTo(scaled.input);
    scaled.output.connectTo(block.position);
    plumbing.worldNormal.connectTo(block.normal);
    return {
      blocks: [...position.blocks, scaled, block],
      inputs: { texture: block.source, scale: scaled.factor, sharpness: block.sharpness },
      outputs: { rgba: block.rgba, rgb: block.rgb, a: block.a },
    };
  },
  "shading.normalBlend": ({ name }) => {
    const block = new NormalBlendBlock(name);
    return single(block, { a: block.normalMap0, b: block.normalMap1 }, { out: block.output });
  },
  "color.luminance": luminanceAdapter,
  "color.contrast": ({ name }) => {
    // (Color - 0.5) * Contrast + 0.5: mid gray stays, everything else moves away from or toward it.
    const middle = createConstantBlock(`${name}_middle`, "vec3", [0.5, 0.5, 0.5]);
    const centered = new SubtractBlock(`${name}_centered`);
    middle.output.connectTo(centered.right);
    const scaled = new ScaleBlock(`${name}_scaled`);
    centered.output.connectTo(scaled.input);
    const result = new AddBlock(name);
    scaled.output.connectTo(result.left);
    middle.output.connectTo(result.right);
    return {
      blocks: [middle, centered, scaled, result],
      inputs: { color: centered.left, contrast: scaled.factor },
      outputs: { out: result.output },
    };
  },
  "color.posterize": ({ name }) => {
    const block = new PosterizeBlock(name);
    return single(block, { value: block.value, steps: block.steps }, { out: block.output });
  },
  "color.blendScreen": ({ name }) => {
    // 1 - (1 - Base)(1 - Blend).
    const inverseBase = new OneMinusBlock(`${name}_inverseBase`);
    const inverseBlend = new OneMinusBlock(`${name}_inverseBlend`);
    const product = new MultiplyBlock(`${name}_product`);
    inverseBase.output.connectTo(product.left);
    inverseBlend.output.connectTo(product.right);
    const result = new OneMinusBlock(name);
    product.output.connectTo(result.input);
    return {
      blocks: [inverseBase, inverseBlend, product, result],
      inputs: { base: inverseBase.input, blend: inverseBlend.input },
      outputs: { out: result.output },
    };
  },
  "color.blendOverlay": blendOverlayAdapter,
  "color.hueShift": hueShiftAdapter,
  "color.blackBody": ({ name }) => formulaBlock(name, { temperature: "float" }, "vec3", (kelvin) => `hapticBlackBody(${kelvin})`, BLACK_BODY),
  "color.rgbToHsl": ({ name }) => {
    const block = new ColorConverterBlock(name);
    return single(block, { color: block.rgbIn }, { out: block.hslOut });
  },
  "color.hslToRgb": ({ name }) => {
    const block = new ColorConverterBlock(name);
    return single(block, { hsl: block.hslIn }, { out: block.rgbOut });
  },
  "color.desaturate": (context) => {
    // Toward the grey Luminance gives the same colour, as Unreal's Desaturation.
    const { name } = context;
    const luminance = luminanceAdapter({ ...context, name: `${name}_luminance` });
    const grey = new VectorMergerBlock(`${name}_grey`);
    for (const channel of [grey.x, grey.y, grey.z]) luminance.outputs.out!.connectTo(channel);
    const block = new LerpBlock(name);
    grey.xyzOut.connectTo(block.right);
    return {
      blocks: [...luminance.blocks, grey, block],
      inputs: { color: block.left, level: block.gradient },
      fanIn: { color: [luminance.inputs.color!] },
      outputs: { out: block.output },
    };
  },
  "color.gradient": ({ name, operation }) => {
    const block = new GradientBlock(name);
    const stops = [...new Map(materialGradientStops(operation.properties.stops).map((stop) => [stop.position, stop])).values()];
    if (stops.length === 1) stops.push({ position: stops[0]!.position === 1 ? 0 : 1, color: stops[0]!.color });
    // A stop's colour is picked like a Color node's, so it goes to linear space as that one does (`createConstantBlock`),
    // by the exact sRGB curve the Engine is created with (`useExactSrgbConversions`).
    block.colorSteps = stops.sort((a, b) => a.position - b.position)
      .map((stop) => new GradientBlockColorStep(stop.position, Color3.FromArray(stop.color).toLinearSpace(true)));
    return single(block, { value: block.gradient }, { out: block.output });
  },
  /**
   * Unreal's Fresnel: `Base Reflect Fraction + (1 - Base Reflect Fraction) * pow(1 - NdotV, Exponent)` with
   * `NdotV = saturate(|N·V|)`, so 0.04 facing the camera and 1 at the silhouette by default. `abs` shades a two-sided
   * back face as its front, as Unreal does by flipping the normal there. The base is clamped to [1e-6, 1], Unreal's
   * PositiveClampedPow: pow never sees a negative base, nor 0 with an Exponent of 0 or less. A mix, not a clamp, applies
   * Base Reflect Fraction, so a value outside 0 to 1 extrapolates as Unreal's lerp does. N is normalised per pixel:
   * a wired Normal is taken as a world-space normal; unwired, it is the surface's geometric world normal. V is the
   * plumbing's per-pixel view direction.
   */
  "shading.fresnel": ({ name, plumbing, operation }) => {
    const normal = new NormalizeBlock(`${name}_normal`);
    if (!operation.inputs.normal) (plumbing.portalNormal ?? plumbing.worldNormal)?.connectTo(normal.input);
    const facing = new DotBlock(`${name}_facing`);
    normal.output.connectTo(facing.left);
    plumbing.viewDirection?.connectTo(facing.right);
    const twoSided = new TrigonometryBlock(`${name}_twoSided`);
    twoSided.operation = TrigonometryBlockOperations.Abs;
    facing.output.connectTo(twoSided.input);
    const edge = new OneMinusBlock(`${name}_edge`);
    twoSided.output.connectTo(edge.input);
    const base = new ClampBlock(`${name}_base`);
    base.minimum = 1e-6;
    base.maximum = 1;
    edge.output.connectTo(base.value);
    const shaped = new PowBlock(`${name}_exponent`);
    base.output.connectTo(shaped.value);
    const one = createConstantBlock(`${name}_one`, "float", [1]);
    const reflect = new LerpBlock(name);
    one.output.connectTo(reflect.right);
    shaped.output.connectTo(reflect.gradient);
    return {
      blocks: [normal, facing, twoSided, edge, base, shaped, one, reflect],
      inputs: { exponent: shaped.power, baseReflectFraction: reflect.left, normal: normal.input },
      outputs: { out: reflect.output },
    };
  },
  "shading.normalMap": ({ name, plumbing, operation }) => {
    const block = new SurfacePerturbNormalBlock(name);
    // Red bends toward +U and green toward the image's top, as glTF's maps do: Babylon's frame turns U around in a
    // left-handed scene, which its own glTF loader undoes the same way.
    block.invertX = true;
    const packed = new NormalMapStrengthBlock(`${name}_strength`);
    packed.output.connectTo(block.normalMapColor);
    plumbing.worldPosition?.connectTo(block.worldPosition);
    // Without tangents Babylon's block builds its frame around the normal as it is: of unit length, the map's
    // strength no longer follows the mesh's scale.
    const normal = new NormalizeBlock(`${name}_normal`);
    plumbing.worldNormal4?.connectTo(normal.input);
    normal.output.connectTo(block.worldNormal);
    if (plumbing.worldTangent4) {
      if (!operation.inputs.uv) plumbing.uv?.connectTo(block.uv);
      const stored = new StoredTangentNormalBlock(`${name}_stored`);
      stored.mapUv = block.uv;
      stored.meshUv = plumbing.uv ?? null;
      block.output.connectTo(stored.derived);
      packed.output.connectTo(stored.packed);
      normal.output.connectTo(stored.worldNormal);
      plumbing.worldTangent4.connectTo(stored.worldTangent);
      return {
        blocks: [packed, normal, block, stored],
        inputs: { packed: packed.packed, uv: block.uv, strength: packed.strength },
        outputs: { normal: stored.output },
      };
    }
    // Babylon emits a Vector4 normal; the graph pin is a Vector3.
    const split = new VectorSplitterBlock(`${name}_xyz`);
    block.output.connectTo(split.xyzw);
    if (plumbing.decal) {
      // A decal draws its box's back faces, where Babylon's frame negates the UV it differentiates (`gl_FrontFacing`
      // false): negating it first keeps the map's X and Y along the decal's.
      // The Vector2 constant on the left types the product, so it can feed the frame's UV before the right is wired.
      const flip = new MultiplyBlock(`${name}_backFaceUv`);
      const minusOne = createConstantBlock(`${name}_minusOne`, "vec2", [-1, -1]);
      minusOne.output.connectTo(flip.left);
      flip.output.connectTo(block.uv);
      if (!operation.inputs.uv) plumbing.uv?.connectTo(flip.right);
      return {
        blocks: [packed, normal, block, split, flip, minusOne],
        inputs: { packed: packed.packed, uv: flip.right, strength: packed.strength },
        outputs: { normal: split.xyzOut },
      };
    }
    if (!operation.inputs.uv) plumbing.uv?.connectTo(block.uv);
    return {
      blocks: [packed, normal, block, split],
      inputs: { packed: packed.packed, uv: block.uv, strength: packed.strength },
      outputs: { normal: split.xyzOut },
    };
  },
};

/**
 * Texture nodes need the resolved asset, so they are built outside the plain
 * adapter table.
 */
function textureSampleAdapter(mips: TextureMips): BlockAdapter {
  return ({ name, operation, vertex }) => {
    const block = new QualityTextureBlock(name, !vertex, mips);
    block.convertToLinearSpace = operation.properties.colorSpace !== "data";
    const inputs: Record<string, NodeMaterialConnectionPoint> = {
      uv: block.uv,
      texture: block.source,
    };
    for (const pin of TEXTURE_MIP_PINS[mips]) inputs[pin] = block.getInputByName(pin)!;
    const outputs: Record<string, NodeMaterialConnectionPoint> = {
      rgba: block.rgba,
      rgb: block.rgb,
      r: block.r,
      g: block.g,
      b: block.b,
      a: block.a,
    };
    const blocks: NodeMaterialBlock[] = [block];
    if (!operation.inputs.texture) {
      const { sources, outputs: textures } = textureSourceBlocks(operation, `${name}_texture`, "textureOut");
      Object.assign(outputs, textures);
      (block.convertToLinearSpace ? sources.at(-1)! : sources[0]!).source.connectTo(block.source);
      blocks.push(...sources);
      return { blocks, inputs, outputs, textureSources: sources };
    }
    return { blocks, inputs, outputs };
  };
}

/**
 * A User Interface element's UV (the mesh's, 0 to 1 across its quad from the top left, V down), its size in pixels,
 * 1 / sqrt(dFdx(uv)² + dFdy(uv)²) per component (exact for any affine quad, turned ones included, with no per-mesh
 * value, so a draw batch's members keep their own), and the position in pixels, UV × size. Made once per Material;
 * the blocks are returned only to the node that made them.
 */
function userInterfaceElement(name: string, plumbing: MaterialPlumbing): NonNullable<MaterialPlumbing["userInterfaceElement"]> & { blocks: NodeMaterialBlock[] } {
  if (plumbing.userInterfaceElement) return { ...plumbing.userInterfaceElement, blocks: [] };
  const blocks: NodeMaterialBlock[] = [];
  let uv = plumbing.uv;
  if (!uv) {
    const attribute = attributeVector(`${name}_elementUv`, "uv", 2);
    blocks.push(attribute);
    uv = attribute.output;
  }
  const derivative = new DerivativeBlock(`${name}_elementDerivative`);
  const dx = new MultiplyBlock(`${name}_elementDx`);
  const dy = new MultiplyBlock(`${name}_elementDy`);
  const sum = new AddBlock(`${name}_elementRate`);
  const length = new TrigonometryBlock(`${name}_elementLength`);
  length.operation = TrigonometryBlockOperations.Sqrt;
  const size = new ReciprocalBlock(`${name}_elementSize`);
  const position = new MultiplyBlock(`${name}_elementPosition`);
  uv.connectTo(derivative.input);
  derivative.dx.connectTo(dx.left);
  derivative.dx.connectTo(dx.right);
  derivative.dy.connectTo(dy.left);
  derivative.dy.connectTo(dy.right);
  dx.output.connectTo(sum.left);
  dy.output.connectTo(sum.right);
  sum.output.connectTo(length.input);
  length.output.connectTo(size.input);
  uv.connectTo(position.left);
  size.output.connectTo(position.right);
  blocks.push(derivative, dx, dy, sum, length, size, position);
  plumbing.userInterfaceElement = { uv, size: size.output, position: position.output };
  return { ...plumbing.userInterfaceElement, blocks };
}

ADAPTERS["input.ui"] = (context) => {
  const { name, plumbing } = context;
  const element = userInterfaceElement(name, plumbing);
  const screenUv = ADAPTERS["input.screenUv"]!({ ...context, name: `${name}_screenUv` });
  const screenSize = new ScreenSizeBlock(`${name}_screenSize`);
  // Screen Position counts from the top left, as Screen UV: (x, height − y) of the pixel's coordinate.
  const pixel = new FragCoordBlock(`${name}_screenPixel`);
  const fromTop = new SubtractBlock(`${name}_screenPixelRow`);
  screenSize.y.connectTo(fromTop.left);
  pixel.y.connectTo(fromTop.right);
  const screenPosition = new VectorMergerBlock(`${name}_screenPosition`);
  pixel.x.connectTo(screenPosition.x);
  fromTop.output.connectTo(screenPosition.y);
  return {
    blocks: [...element.blocks, ...screenUv.blocks, screenSize, pixel, fromTop, screenPosition],
    inputs: {},
    outputs: {
      elementUv: element.uv, elementSize: element.size, elementPosition: element.position,
      screenUv: screenUv.outputs.uv!, screenSize: screenSize.xy, screenPosition: screenPosition.xyOut,
    },
  };
};

/** The User Interface shapes (`user-interface-blocks.ts`); an unwired Position or Size reads the element's. */
const userInterfaceShapeAdapter = (shape: UserInterfaceShape): BlockAdapter => ({ name, plumbing, operation }) => {
  const block = new UserInterfaceShapeBlock(name, shape);
  const blocks: NodeMaterialBlock[] = [block];
  const size = block.size;
  if (!operation.inputs.position || (size && !operation.inputs.size)) {
    const element = userInterfaceElement(name, plumbing);
    blocks.push(...element.blocks);
    if (!operation.inputs.position) element.position.connectTo(block.position);
    if (size && !operation.inputs.size) element.size.connectTo(size);
  }
  return {
    blocks,
    inputs: { position: block.position, ...(size ? { size } : {}), ...block.shapeInputs },
    outputs: { fill: block.fill, borderMask: block.borderMask, distance: block.distance },
  };
};
ADAPTERS["ui.roundedRectangle"] = userInterfaceShapeAdapter("roundedRectangle");
ADAPTERS["ui.ellipse"] = userInterfaceShapeAdapter("ellipse");
ADAPTERS["ui.polygon"] = userInterfaceShapeAdapter("polygon");
ADAPTERS["ui.star"] = userInterfaceShapeAdapter("star");
ADAPTERS["ui.line"] = userInterfaceShapeAdapter("line");

/** Linear and Radial Progress (`user-interface-blocks.ts`); the compiler wires the element's UV into an unwired UV. */
ADAPTERS["ui.linearProgress"] = ({ name }) => {
  const block = new UserInterfaceProgressBlock(name, "linear");
  return single(block, { uv: block.uv, progress: block.progress, direction: block.shaping }, { mask: block.mask });
};
ADAPTERS["ui.radialProgress"] = ({ name }) => {
  const block = new UserInterfaceProgressBlock(name, "radial");
  return single(block, { uv: block.uv, progress: block.progress, startAngle: block.shaping }, { mask: block.mask });
};

ADAPTERS["texture.sample"] = textureSampleAdapter("automatic");
ADAPTERS["texture.sampleLod"] = textureSampleAdapter("level");
ADAPTERS["texture.sampleBias"] = textureSampleAdapter("bias");
ADAPTERS["texture.sampleDerivatives"] = textureSampleAdapter("derivatives");
ADAPTERS["texture.sampleCube"] = ({ name, operation, vertex }) => {
  const block = new CubeTextureSampleBlock(name, vertex === true);
  const outputs: Record<string, NodeMaterialConnectionPoint> = Object.fromEntries(block.outputs.map((output) => [output.name, output]));
  const blocks: NodeMaterialBlock[] = [block], textureSources: CubeTextureSourceBlock[] = [];
  if (!operation.inputs.texture) {
    const picked = new CubeTextureSourceBlock(`${name}_texture`);
    picked.source.connectTo(block.source);
    outputs.textureOut = picked.source;
    blocks.push(picked);
    textureSources.push(picked);
  }
  return { blocks, inputs: { texture: block.source, direction: block.direction, lod: block.lod }, outputs, textureSources };
};

/** World-space geometry comes from the compiler's transform chain. */
ADAPTERS["input.worldPosition"] = ({ name, plumbing }) => {
  if (!plumbing.worldPosition) {
    const block = attributeVector(name, "position", 3);
    return single(block, {}, { position: block.output });
  }
  // A Portal's is the place on the opening itself, whatever geometry stands in for it nearer the eye.
  if (plumbing.portalPoint) {
    const absolute = new AddBlock(`${name}_absolute`);
    plumbing.portalPoint.connectTo(absolute.left);
    plumbing.worldOrigin!.connectTo(absolute.right);
    return single(absolute, {}, { position: absolute.output });
  }
  // The plumbed world position is a Vector4; the graph pin is a Vector3.
  const split = new VectorSplitterBlock(`${name}_xyz`);
  plumbing.worldPosition.connectTo(split.xyzw);
  if (plumbing.worldOrigin) {
    const absolute = new AddBlock(`${name}_absolute`);
    split.xyzOut.connectTo(absolute.left);
    plumbing.worldOrigin.connectTo(absolute.right);
    return { blocks: [split, absolute], inputs: {}, outputs: { position: absolute.output } };
  }
  return { blocks: [split], inputs: {}, outputs: { position: split.xyzOut } };
};

/** The one block that reads the drawn mesh's component, made by the first node that asks. */
function meshAxes(plumbing: MaterialPlumbing): { axes: MeshAxesBlock; blocks: NodeMaterialBlock[] } {
  if (plumbing.meshAxes) return { axes: plumbing.meshAxes, blocks: [] };
  if (!plumbing.meshWorld || !plumbing.position || !plumbing.localNormal) throw new Error("A mesh's own space is only available in a Surface material");
  const axes = plumbing.meshAxes = new MeshAxesBlock("materialMeshAxes");
  plumbing.meshWorld.connectTo(axes.world);
  plumbing.position.connectTo(axes.position);
  plumbing.localNormal.connectTo(axes.normal);
  return { axes, blocks: [axes] };
}
/** What the surface, its component and the camera are to a node that goes between spaces. */
function spaceSources(plumbing: MaterialPlumbing): SpaceSources & Pick<MaterialPlumbing, "viewDirection"> {
  const { decal } = plumbing;
  return { ...plumbing, view: plumbing.view ?? plumbing.sceneView ?? decal?.viewMatrix, decal: decal && { tangent: decal.tangent } };
}
function componentRows(plumbing: MaterialPlumbing) {
  if (plumbing.decal) return { rows: plumbing.decal.rows, blocks: [] };
  const { axes, blocks } = meshAxes(plumbing);
  return { rows: axes.rows, blocks };
}
for (const type of [VECTOR_TRANSFORM_TYPE, POSITION_TRANSFORM_TYPE]) {
  ADAPTERS[type] = ({ name, operation, plumbing }) => {
    const { block, blocks } = createSpaceTransform(name, { type, properties: operation.properties }, spaceSources(plumbing), () => componentRows(plumbing));
    return { blocks, inputs: { value: block.getInputByName("value")! }, outputs: { out: block.output } };
  };
}
ADAPTERS["texture.bumpOffset"] = ({ name, plumbing }) => {
  const { block, blocks } = createBumpOffset(name, spaceSources(plumbing), () => componentRows(plumbing));
  return { blocks, inputs: Object.fromEntries(["uv", "height", "heightRatio", "referencePlane"].map((pin) => [pin, block.getInputByName(pin)!])), outputs: { out: block.output } };
};
for (const [type, pin, output] of [["input.vertexPosition", "position", "localPosition"], ["input.vertexNormal", "normal", "localNormal"],
  ["input.objectOrientation", "up", "up"], ["input.objectScale", "scale", "scale"], ["input.objectBounds", "extent", "extent"], ["input.objectRadius", "radius", "radius"]] as const) {
  ADAPTERS[type] = ({ plumbing }) => {
    const { axes, blocks } = meshAxes(plumbing);
    return { blocks, inputs: {}, outputs: { [pin]: axes[output] } };
  };
}

/** The surface's world normal at unit length, whatever the mesh's scale and wherever it is read. */
ADAPTERS["input.worldNormal"] = ({ name, operation, plumbing, vertex }) => {
  // Default Normals: Flat, where a blend of Material Attributes reads a surface that sets no Normal. A vertex has no face.
  if (operation.properties.flat && !vertex && plumbing.worldPosition && plumbing.worldNormal) {
    const flat = new FlatNormalBlock(name);
    plumbing.worldPosition.connectTo(flat.worldPosition);
    plumbing.worldNormal.connectTo(flat.modelNormal);
    return { blocks: [flat], inputs: {}, outputs: { normal: flat.output } };
  }
  const unit = new NormalizeBlock(name);
  if (plumbing.worldNormal) {
    plumbing.worldNormal.connectTo(unit.input);
    return single(unit, {}, { normal: unit.output });
  }
  const block = attributeVector(`${name}_attribute`, "normal", 3);
  block.output.connectTo(unit.input);
  return { blocks: [block, unit], inputs: {}, outputs: { normal: unit.output } };
};

/**
 * Object Position: the middle of what the component draws. Object Pivot: where the component itself stands. Both in the
 * scene, the same for every pixel; a Decal's are the middle of its box.
 */
for (const [type, place] of [["input.objectPosition", "center"], ["input.objectPivot", "origin"]] as const) {
  ADAPTERS[type] = ({ name, plumbing }) => {
    const { axes, blocks } = plumbing.objectPosition ? { axes: null, blocks: [] } : meshAxes(plumbing);
    const absolute = new AddBlock(`${name}_absolute`);
    (plumbing.objectPosition ?? axes![place]).connectTo(absolute.left);
    plumbing.worldOrigin!.connectTo(absolute.right);
    return { blocks: [...blocks, absolute], inputs: {}, outputs: { position: absolute.output } };
  };
}

// World X and −Z: seen from above with +Z (north) up, U grows right and V down, as the landscape's own UVs.
ADAPTERS["landscape.uv"] = (context) => {
  const position = ADAPTERS["input.worldPosition"]!(context);
  const split = new VectorSplitterBlock(`${context.name}_split`);
  position.outputs.position!.connectTo(split.xyzIn);
  const south = new NegateBlock(`${context.name}_south`);
  split.z.connectTo(south.value);
  const merge = new VectorMergerBlock(`${context.name}_xz`);
  split.x.connectTo(merge.x); south.output.connectTo(merge.y);
  const scale = new ScaleBlock(context.name);
  merge.xyOut.connectTo(scale.input);
  return { blocks: [...position.blocks, split, south, merge, scale], inputs: { scale: scale.factor }, outputs: { uv: scale.output } };
};
ADAPTERS["landscape.height"] = (context) => {
  const position = ADAPTERS["input.worldPosition"]!(context);
  const split = new VectorSplitterBlock(context.name);
  position.outputs.position!.connectTo(split.xyzIn);
  return { blocks: [...position.blocks, split], inputs: {}, outputs: { height: split.y } };
};
ADAPTERS["landscape.slope"] = (context) => {
  const normal = ADAPTERS["input.worldNormal"]!({ ...context, name: `${context.name}_unit` });
  const split = new VectorSplitterBlock(`${context.name}_split`);
  normal.outputs.normal!.connectTo(split.xyzIn);
  const abs = new TrigonometryBlock(`${context.name}_abs`);
  abs.operation = TrigonometryBlockOperations.Abs;
  split.y.connectTo(abs.input);
  const one = new InputBlock(`${context.name}_one`); one.value = 1;
  const slope = new SubtractBlock(context.name);
  one.output.connectTo(slope.left); abs.output.connectTo(slope.right);
  return { blocks: [...normal.blocks, split, abs, one, slope], inputs: {}, outputs: { slope: slope.output } };
};
ADAPTERS["landscape.layers"] = ({ name }) => {
  const color = new InputBlock(`${name}_weights`, undefined, NodeMaterialBlockConnectionPointTypes.Color4);
  color.setAsAttribute("color");
  const split = new VectorSplitterBlock(name); color.output.connectTo(split.xyzw);
  return { blocks: [color, split], inputs: {}, outputs: { layer1: split.x, layer2: split.y, layer3: split.z, layer4: split.w } };
};

ADAPTERS["input.worldTangent"] = ({ name, plumbing }) => {
  if (plumbing.decal && plumbing.worldTangent) {
    const unit = new UnitDirectionBlock(`${name}_unit`);
    plumbing.worldTangent.connectTo(unit.input);
    return single(unit, {}, { tangent: unit.output });
  }
  // A mesh's tangent has the length its scale gives it, and shortens between vertices.
  const unit = new SurfaceTangentBlock(`${name}_unit`);
  plumbing.worldPosition?.connectTo(unit.worldPosition);
  plumbing.worldNormal?.connectTo(unit.worldNormal);
  plumbing.uv?.connectTo(unit.uv);
  if (plumbing.worldTangent) {
    plumbing.worldTangent.connectTo(unit.tangent);
    return single(unit, {}, { tangent: unit.output });
  }
  const blocks: NodeMaterialBlock[] = [];
  let tangent = plumbing.localTangent;
  if (!tangent) {
    const attribute = attributeVector(name, "tangent", 4);
    blocks.push(attribute);
    tangent = attribute.output;
  }
  const split = new VectorSplitterBlock(`${name}_xyz`);
  const direction = new VectorMergerBlock(`${name}_direction`);
  const world = new TransformBlock(`${name}_world`);
  tangent.connectTo(split.xyzw);
  split.xyzOut.connectTo(direction.xyzIn);
  direction.xyzw.connectTo(world.vector);
  plumbing.world?.connectTo(world.transform);
  world.xyz.connectTo(unit.tangent);
  blocks.push(split, direction, world, unit);
  return { blocks, inputs: {}, outputs: { tangent: unit.output } };
};

/** The view direction turned round and mirrored by Normal, or by the surface's own normal where nothing sets it. */
ADAPTERS["input.reflectionVector"] = ({ name, plumbing, operation }) => {
  if (!plumbing.viewDirection || !plumbing.worldNormal) throw new Error("Reflection Vector requires surface plumbing");
  const mirrored = formulaBlock(name, { view: "vec3", normal: "vec3" }, "vec3",
    (view, normal) => `reflect(-${view}, ${normal} / max(length(${normal}), 1e-9))`);
  plumbing.viewDirection.connectTo(mirrored.inputs.view!);
  if (!operation.inputs.normal) plumbing.worldNormal.connectTo(mirrored.inputs.normal!);
  return { ...mirrored, inputs: { normal: mirrored.inputs.normal! }, outputs: { direction: mirrored.outputs.out! } };
};

ADAPTERS["input.twoSidedSign"] = ({ name }) => {
  const block = new TwoSidedSignBlock(name);
  return single(block, {}, { sign: block.sign });
};

ADAPTERS["input.viewDirection"] = ({ plumbing }) => {
  if (!plumbing.viewDirection) {
    throw new Error("View Direction requires surface plumbing");
  }
  return {
    blocks: [],
    inputs: {},
    outputs: { direction: plumbing.viewDirection },
  };
};

/** Babylon's camera parameters: y the near plane, z the far. */
function cameraPlanes(name: string): InputBlock {
  const camera = new InputBlock(`${name}_cameraPlanes`);
  camera.setAsSystemValue(NodeMaterialSystemValues.CameraParameters);
  return camera;
}

/** Wires what a Surface depth block measures the surface by. */
function surfaceDepth<Block extends DepthFadeBlock | PixelDepthBlock | SurfaceSceneDepthBlock>(block: Block, plumbing: MaterialPlumbing): NodeMaterialBlock[] {
  if (!plumbing.worldPosition || !plumbing.view) throw new Error("Scene depth needs a Surface material");
  const camera = cameraPlanes(block.name);
  plumbing.worldPosition.connectTo(block.worldPosition);
  plumbing.view.connectTo(block.view);
  camera.output.connectTo(block.camera);
  return [camera, block];
}

ADAPTERS["input.pixelDepth"] = ({ name, plumbing }) => {
  const block = new PixelDepthBlock(name);
  return { blocks: surfaceDepth(block, plumbing), inputs: {}, outputs: { depth: block.depth, distance: block.distance } };
};

ADAPTERS["input.depthFade"] = ({ name, plumbing }) => {
  const block = new DepthFadeBlock(name);
  return { blocks: surfaceDepth(block, plumbing), inputs: { distance: block.distance }, outputs: { fade: block.fade } };
};

ADAPTERS["input.sceneDepth"] = ({ name, operation, plumbing }) => {
  if (plumbing.worldPosition) {
    const block = new SurfaceSceneDepthBlock(name);
    // Unconnected, it reads behind this pixel, never at the mesh UV the compiler gives a blank UV input.
    return { blocks: surfaceDepth(block, plumbing), inputs: operation.inputs.uv ? { uv: block.uv } : {}, outputs: { depth: block.depth, distance: block.distance } };
  }
  let sample: NodeMaterialBlock & { uv: NodeMaterialConnectionPoint };
  let depth: NodeMaterialConnectionPoint;
  if (plumbing.logicalSceneBuffers) {
    const block = new LogicalSceneTextureBlock(name, "sceneDepth");
    sample = block;
    depth = block.r;
  } else {
    const block = new SceneDepthBlock(name);
    block.useNonLinearDepth = false;
    block.storeCameraSpaceZ = false;
    sample = block;
    depth = block.depth;
  }
  // The buffer holds the depth from the near plane (0) to the far (1); Distance is where between them it lies.
  const camera = cameraPlanes(name), planes = new VectorSplitterBlock(`${name}_planes`), distance = new LerpBlock(`${name}_distance`);
  camera.output.connectTo(planes.xyzw);
  planes.y.connectTo(distance.left);
  planes.z.connectTo(distance.right);
  depth.connectTo(distance.gradient);
  const sampled = sceneBufferSample(name, sample, { depth, distance: distance.output });
  return { ...sampled, blocks: [...sampled.blocks, camera, planes, distance] };
};

ADAPTERS["input.sceneNormal"] = ({ name, plumbing }) => {
  const unpack = new SceneNormalBlock(`${name}_normal`);
  if (plumbing.logicalSceneBuffers) {
    const block = new LogicalSceneTextureBlock(name, "sceneNormal");
    block.rgb.connectTo(unpack.packed);
    const sampled = sceneBufferSample(name, block, { normal: unpack.normal });
    return { ...sampled, blocks: [...sampled.blocks, unpack] };
  }
  const prepass = new PrePassTextureBlock(name);
  const sample = new TextureBlock(`${name}_sample`, true);
  prepass.worldNormal.connectTo(sample.source);
  sample.rgb.connectTo(unpack.packed);
  const sampled = sceneBufferSample(name, sample, { normal: unpack.normal });
  return { ...sampled, blocks: [prepass, ...sampled.blocks, unpack] };
};

ADAPTERS["custom.glsl"] = ({ name, operation }) => {
  const pins = customGlslInterface(operation.properties);
  const primary = pins.outputs[0]!;
  const additional = pins.outputs.slice(1);
  const functionName = customGlslFunctionName(operation.id);
  const helper = `${functionName}_body`;
  const block = new CustomBlock(name);
  const blockType = { float: "Float", vec2: "Vector2", vec3: "Vector3", vec4: "Vector4", texture: "sampler2D" };
  const glslType = (type: CustomGlslPin["type"]) => type === "texture" ? "sampler2D" : type;
  const parameters = [...pins.inputs.map((pin) => `${glslType(pin.type)} ${pin.name}`), ...additional.map((pin) => `out ${pin.type} ${pin.name}`)];
  const wrapperParameters = [...pins.inputs.map((pin, i) => `${glslType(pin.type)} input${i}`), ...pins.outputs.map((pin, i) => `out ${pin.type} output${i}`)];
  block.options = {
    name,
    target: "Neutral",
    functionName,
    inParameters: pins.inputs.map((pin, i) => ({ name: `input${i}`, type: blockType[pin.type] })),
    outParameters: pins.outputs.map((pin, i) => ({ name: `output${i}`, type: blockType[pin.type] })),
    code: [
      `${primary.type} ${helper}(${parameters.join(", ")}) {`,
      ...additional.map((pin) => `${pin.name} = ${pin.type}(0.0);`),
      `// CUSTOM_BODY_${functionName}`,
      String(operation.properties.body ?? ""),
      `}`,
      `void ${functionName}(${wrapperParameters.join(", ")}) {`,
      `output0 = ${helper}(${[...pins.inputs.map((_, i) => `input${i}`), ...additional.map((_, i) => `output${i + 1}`)].join(", ")});`,
      `}`,
    ],
  };
  return {
    blocks: [block],
    inputs: Object.fromEntries(pins.inputs.map((pin, i) => [pin.id, block.inputs[i]!])),
    outputs: Object.fromEntries(pins.outputs.map((pin, i) => [pin.id, block.outputs[i]!])),
  };
};

export function blockAdapterFor(nodeType: string): BlockAdapter | undefined {
  return ADAPTERS[nodeType];
}
