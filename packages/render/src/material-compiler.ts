import { trackMirroredWinding } from "./mirrored-winding";
import { CoverageClipBlock, registerAlphaToCoverage } from "./alpha-to-coverage";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ClampBlock } from "@babylonjs/core/Materials/Node/Blocks/clampBlock";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import { ImageProcessingBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/imageProcessingBlock";
import { ScreenSizeBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/screenSizeBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { ParticleBlendMultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/Particle/particleBlendMultiplyBlock";
import { BonesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/bonesBlock";
import { MorphTargetsBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/morphTargetsBlock";
import { VertexOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/vertexOutputBlock";
import { AddBlock } from "@babylonjs/core/Materials/Node/Blocks/addBlock";
import { ColorSplitterBlock } from "@babylonjs/core/Materials/Node/Blocks/colorSplitterBlock";
import { MultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/multiplyBlock";
import { OneMinusBlock } from "@babylonjs/core/Materials/Node/Blocks/oneMinusBlock";
import { RemapBlock } from "@babylonjs/core/Materials/Node/Blocks/remapBlock";
import { VectorMergerBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorMergerBlock";
import { VectorSplitterBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorSplitterBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { NodeMaterial, type NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ColorEncodingBlock, encodableColor, encodeOutputFromZero } from "./color-encoding-block";
import { checkedShader } from "./checked-shader";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { ImageSourceBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/imageSourceBlock";
import type {
  MaterialBuildPlan,
  MaterialDiagnostic,
  MaterialOperand,
  MaterialOperation,
  MaterialTextureRead,
  MaterialValueType,
} from "@haptic/shader-graph";
import { fnv1a, globalParameterSelection, humanizePropertyLabel } from "@haptic/core";
import { MATERIAL_GLOBAL_PARAMETER_NODE_TYPE, PER_INSTANCE_RANDOM_TYPE, POSITION_TRANSFORM_TYPE, VECTOR_TRANSFORM_TYPE, componentCount, isMaterialTextureParameter, isPerInstanceParameter, materialNodeDefinition, materialNodeHandsTextureOn, materialNodeTakesCubeTexture, materialTextureUnits } from "@haptic/shader-graph";
import { globalParameterDefaults, type GlobalParameterValueSource } from "./global-parameter-values";
import { createGlobalParameterBlock } from "./material-global-parameter";
import { attachInstanceParameters, createInstanceParameterBlock, indexLetters, INSTANCE_RANDOM, instanceParameterAttribute, type InstanceParameter } from "./instance-parameters";
import { materialDoesNotCompile } from "./material-failures";
import { materialGlslDiagnostics } from "./material-glsl-diagnostics";
import { QualityTextureBlock } from "./texture-quality";
import {
  blockAdapterFor,
  babylonTypeFor,
  babylonValueFor,
  createConstantBlock,
  type BlockRealization,
  type MaterialPlumbing,
  textureSourceBlocks,
} from "./material-block-registry";
import {
  isDisposedGpuTexture,
  isDisposedNodeMaterial,
  isEngineOwnedGpuTexture,
} from "./gpu-resource-live";
import { OwnedPostProcess } from "./owned-post-process";
import { PostProcessRetirement } from "./post-process-retirement";
import { createMaterialParameterBindings, graphParameterStore } from "./material-parameters";
import { MaterialGraphCopy } from "./material-graph-copy";
import { syncSceneLighting } from "./scene-lighting";
import { retainEnvironmentSample } from "./environment-lighting";
import { whiteCube } from "./engine-shared-textures";
import { CubeTextureSampleBlock, CubeTextureSourceBlock } from "./cube-texture-sample-block";
import { EnvironmentSampleBlock } from "./environment-sample-block";
import { FlatNormalBlock } from "./flat-normal-block";
import { createPortalOpening, PortalViewBlock } from "./portal-view-block";
import { GeometrySurfaceOutputBlock, connectGeometrySurfaceOutput } from "./geometry-surface-output-block";
import { MeshAxesBlock } from "./mesh-frame-blocks";
import { noteEmissiveLightMaterial, refreshEmissiveLight } from "./emissive-light";
import { followReflectiveParameters, noteReflectiveMaterial, planCouldReflect, refreshReflection } from "./reflective-materials";
import { HapticLightingBlock, followLightingDefines } from "./haptic-lighting-block";
import {
  hasInPlaceShadowCutout, hasStaticShadowCutout, registerCacheableShadowMaterial, registerInPlaceShadowCutout, registerStaticShadowCutout,
} from "./shadow-material-policy";
import { prepareNodeMaterialParticleBindings } from "./node-material-particles";
import { provideParticleValues } from "./particle-material-values";
import { particleReads } from "./particle-read-blocks";
import type { MaterialParameterValue } from "@haptic/bridge";
import { SharedOutlineIdentityBlock, SharedOutlineOutputBlock } from "./shared-outline-output-block";
import { TextMaterialBlock } from "./text-material-block";
import { createSurfacePlumbing } from "./surface-material-plumbing";
import { createGeometryCaptureOutput } from "./geometry-capture-output";
import { AuthoredShadowFragmentOutput, createAuthoredShadowVertexOutput } from "./authored-shadow-output";
import { AuthoredShadowDepthWrapper } from "./authored-shadow-depth-wrapper";
import { applyLatticeDeformerPlumbing, LatticeDeformerBlock } from "./lattice-deformer-block";
import { WaterCoverageBlock, WaterCutBlock, WaterNodeBlock } from "./water-node-blocks";
import { WaterSurfaceBlock } from "./water-surface-block";
import { WaterWavesBlock } from "./water-waves-block";
import { markCageShadowWrapper, registerLatticeShadowAdapter } from "./lattice-deformer-binding";
import { DrawBatchClipBlock, markBoundedMaterial, markDrawBatchMaterial, markMixesBatchTextures } from "./draw-batch-world-block";
import { OverlayStyleBlock } from "./overlay-style-block";
import { SceneFogBlock, fogTarget } from "./scene-fog-block";
import { createDecalPlumbing } from "./decal-projection-block";
import {
  MATERIAL_RECORD_BLOCK, MaterialRecord, MaterialRecordReadBlock, materialRecordHoldsParameters, planMaterialRecord, setCopyRecord, type MaterialRecordValue,
} from "./material-record";
import { LayerMultiplyBlock, MultiplyBlendFactorBlock, MultiplyFactorOutputBlock } from "./multiply-blend-block";
import { emitSceneColorLimit, SceneFragmentOutputBlock } from "./scene-color-limit";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { followLayerMultiplyAlphaMode } from "./layer-composite";
import { createHeldThreadBound, SCENE_SHADER_WARM_TIMEOUT_MS, type HeldThreadBound } from "./stall-deadline";
import { drawnMaterialVariants } from "./drawn-variants";
import { DriverCompileWatch, renewOnCompileProgress } from "./driver-compile";
import { noteAdoptedProgram, noteMaterialBuild, noteSameShaderRebuild } from "./material-program-census";
import { isLayerDepthVisual } from "./layer-depth-visuals";
import { markSceneColorMaterial } from "./material-scene-color";
import { markSceneDepthMaterial } from "./material-scene-depth";

/** Custom GLSL's hidden probe effect, from when the effect exists to its compile. */
const CUSTOM_GLSL_COMPILE_TIMEOUT_MS = 15_000;
/** The wait for blocking textures, which defer the probe effect. */
const CUSTOM_GLSL_TEXTURE_TIMEOUT_MS = 120_000;

export type AuthoredSurfaceVariant = "outlineMask" | "captureDepth" | "captureNormal" | "shadowDepth" | "objectId";

/** Names the program in a variant's link diagnostic, which the Material editor shows beside the base program's. */
const SURFACE_VARIANT_LABELS: Record<AuthoredSurfaceVariant, string> = {
  outlineMask: "Outline mask",
  captureDepth: "Depth capture",
  captureNormal: "Normal capture",
  shadowDepth: "Shadow depth",
  objectId: "Selection pick",
};

interface CompileMaterialOptions {
  /** SceneLayer surfaces bind independent tint/opacity and retain smooth transparency. */
  overlay?: boolean;
  /** Internal coverage variant; retains authored deformation and alpha discard. */
  surfaceVariant?: AuthoredSurfaceVariant;
  /**
   * Internal water variant (`acquireWaterVariant`): a Surface Material as a water mesh draws it, with built-in water's
   * cut (removal volumes, land above the water, a blending neighbour's water) and, when translucent, its coverage raise.
   * The base Material compiles none of them.
   */
  water?: boolean;
  /** Internal FrameGraph variant; shared resources are bound by its render pass. */
  logicalSceneBuffers?: boolean;
  /** Editor-only single-quad preview; live particle systems retain Particle mode. */
  particlePreview?: boolean;
  scene: Scene;
  name: string;
  /** Texture asset guid to a live Babylon texture (through `ResourceCache`). */
  resolveTexture?: (guid: string, read?: MaterialTextureRead) => Texture | null;
  /** Packed KTX2 / raster decode failure after the first `build()`. */
  onTextureError?: (diagnostic: MaterialDiagnostic) => void;
  /**
   * The Engine could not link one of the program's Effects after `ready` accepted the build, so the material
   * cannot draw (a readiness probe never passes). Called once with the compiler's errors; the owner retires the
   * generation so its meshes fall back. Without it the diagnostics go to `onTextureError`.
   */
  onLinkError?: (diagnostics: readonly MaterialDiagnostic[]) => void;
  /** What Global Parameter nodes read: a Play session's values, else the editor's defaults. */
  globalParameters?: GlobalParameterValueSource;
}

export interface CompiledMaterial {
  ok: true;
  material: NodeMaterial;
  /** Assembly succeeded. Await ready before publishing the material. */
  ready: Promise<readonly MaterialDiagnostic[]>;
  readonly buildState: "pending" | "ready" | "failed";
  setParameter: (name: string, parameter: MaterialParameterValue) => boolean;
  getParameter: (name: string) => MaterialParameterValue | null;
  resetParameter: (name: string) => boolean;
  /** Idempotent: disposes the material and every block it created. */
  dispose: () => void;
  /**
   * Confirmed native release of the material's owned compile-time passes.
   * Disposes the material if needed, then resolves once the underlying
   * NodeMaterial is actually released; rejects if release never confirmed.
   */
  whenReleased: () => Promise<void>;
}

interface FailedMaterial {
  ok: false;
  diagnostics: MaterialDiagnostic[];
}

type CompileMaterialResult = CompiledMaterial | FailedMaterial;

const materialBuilds = new WeakMap<NodeMaterial, Promise<readonly MaterialDiagnostic[]>>();
export interface AuthoredMaterialVariant {
  compiled: CompiledMaterial;
  /** Release after the caller's pass DrawWrappers have released their Effects. */
  release: () => Promise<void>;
}
export type AuthoredOutlineVariant = AuthoredMaterialVariant;
/** A Material's variants: its auxiliary passes' and its water variant (`acquireWaterVariant`). */
type AuthoredVariantKind = AuthoredSurfaceVariant | "water";
const authoredVariantFactories = new WeakMap<Material, (kind: AuthoredSurfaceVariant) => AuthoredMaterialVariant | undefined>();
/** Each water variant's base Material (`acquireWaterVariant`). */
/** Materials whose owner retires them when their program cannot link (`CompileMaterialOptions.onLinkError`). */
const linkFailureOwners = new WeakMap<Material, (errors: string) => void>();
/**
 * Waits for `compile`, a warm-up of `material`. A Material asset that does not compile ends it instead of failing the
 * load: its owner hears of it, as it does from the Engine, and draws the checkerboard. Anything else rejects: a stall, a
 * missing Texture, or a program no library owns (built-in water, an engine Material).
 */
export async function compileUnlessBroken(material: Material, compile: Promise<void>): Promise<void> {
  try {
    await compile;
  } catch (error) {
    const retire = linkFailureOwners.get(material);
    if (!retire) throw error;
    // A failed build reaches the owner through `ready`.
    if (materialDoesNotCompile(await materialBuilds.get(material as NodeMaterial) ?? [])) return;
    // Babylon rejects a failed program with the shader log itself, a string.
    if (typeof error !== "string") throw error;
    retire(error);
    await Promise.resolve();
  }
}

const waterVariantBases = new WeakMap<Material, Material>();
const waterVariantFactories = new WeakMap<Material, () => AuthoredMaterialVariant>();
const authoredShadowFactories = new WeakMap<Material, { ensure(): void; acquire(): void; release(): void }>();
/** Only compiler-owned material generations have reproducible authored coverage. */
export function acquireAuthoredOutlineVariant(source: Material): AuthoredOutlineVariant | undefined {
  return acquireAuthoredMaterialVariant(source, "outlineMask");
}
export function acquireAuthoredMaterialVariant(source: Material, kind: AuthoredSurfaceVariant): AuthoredMaterialVariant | undefined {
  return authoredVariantFactories.get(source)?.(kind);
}
/**
 * The Material a water mesh draws for the Surface Material `source`: the same graph with built-in water's cut and, when
 * translucent, its coverage raise (`CompileMaterialOptions.water`), which the base Material compiles without. Shared and
 * reference-counted per base generation; parameter edits reach it through the base. Its own outline and capture variants
 * keep the cut. Undefined for Materials the compiler did not build or that are not Surface Materials.
 */
export function acquireWaterVariant(source: Material): AuthoredMaterialVariant | undefined {
  return waterVariantFactories.get(source)?.();
}
/** The base Material of a water variant (`acquireWaterVariant`), or `material` itself for any other Material. */
export function waterVariantBase(material: Material): Material;
export function waterVariantBase(material: Material | null): Material | null;
export function waterVariantBase(material: Material | null): Material | null {
  return material ? waterVariantBases.get(material) ?? material : null;
}
/** Enable final-position shadows when a mesh acquires a runtime deformer. */
export function ensureAuthoredShadowDepthWrapper(source: Material): boolean {
  const install = authoredShadowFactories.get(source);
  if (!install) return false;
  install.ensure();
  return true;
}
/** A Material's registered variants (`registerAuthoredVariants`): its shadow wrapper's release, and unregistration. */
interface AuthoredVariantRegistration {
  /** Settles once every shadow wrapper this registration installed has released its variant. */
  shadowReleased: () => Promise<void>;
  /** Forgets the variants and releases the shadow wrapper. Idempotent. */
  unregister: () => void;
}

/**
 * Registers the auxiliary-pass variants of a Material (outline, capture, shadow depth), for the passes that ask for them
 * (`acquireAuthoredMaterialVariant`), and the authored shadow-depth wrapper over its shadow-depth variant: installed
 * permanently by `ensureAuthoredShadowDepthWrapper`, or while a lattice cage needs it. The compiler registers its own
 * Surface Materials; the unlit Material (`unlit-material.ts`) registers its instances.
 */
export function registerAuthoredVariants(
  material: Material,
  acquire: (kind: AuthoredSurfaceVariant) => AuthoredMaterialVariant | undefined,
): AuthoredVariantRegistration {
  let shadow: { wrapper: AuthoredShadowDepthWrapper; variant: AuthoredMaterialVariant } | undefined;
  let shadowReleased: Promise<void> | undefined;
  let permanentShadow = false, shadowCages = 0;
  const releaseShadow = () => {
    if (!shadow) return;
    const retained = shadow;
    shadow = undefined;
    if (material.shadowDepthWrapper === retained.wrapper) material.shadowDepthWrapper = null;
    retained.wrapper.dispose();
    const retirement = retained.wrapper.whenReleased().then(() => retained.variant.release());
    shadowReleased = Promise.all([shadowReleased, retirement]).then(() => {});
    void shadowReleased.catch((error: unknown) => console.warn(`[render] Authored shadow material release failed: ${String(error)}`));
  };
  const installShadow = () => {
    if (shadow || material.shadowDepthWrapper) return;
    const variant = acquire("shadowDepth");
    if (!variant) return;
    const wrapper = new AuthoredShadowDepthWrapper(variant.compiled.material);
    // Until a deformation needs it permanently, only cages use it: a mesh without one draws its own geometry.
    markCageShadowWrapper(wrapper, () => !permanentShadow);
    shadow = { wrapper, variant };
    material.shadowDepthWrapper = wrapper;
  };
  authoredVariantFactories.set(material, acquire);
  authoredShadowFactories.set(material, {
    ensure: () => { installShadow(); permanentShadow = true; },
    acquire: () => { installShadow(); shadowCages++; },
    release: () => { if (shadowCages > 0 && --shadowCages === 0 && !permanentShadow) releaseShadow(); },
  });
  return {
    shadowReleased: () => Promise.resolve(shadowReleased),
    unregister: () => {
      if (authoredVariantFactories.get(material) === acquire) authoredVariantFactories.delete(material);
      authoredShadowFactories.delete(material);
      releaseShadow();
    },
  };
}

registerLatticeShadowAdapter((material) => {
  const factory = authoredShadowFactories.get(material);
  if (!factory) return false;
  factory.acquire(); return true;
}, (material) => authoredShadowFactories.get(material)?.release());

function isEngineErrorSampler(texture: Texture): boolean {
  const engine =
    texture.getScene()?.getEngine() ??
    (
      texture as Texture & {
        _engine?: { emptyTexture?: unknown };
      }
    )._engine;
  const internal = texture.getInternalTexture();
  if (!engine || !internal) return false;
  return internal === engine.emptyTexture;
}

/**
 * Every texture a block of `material` was given, the cubes too, which Babylon's `getAllTextureBlocks` leaves out: it goes
 * by class name. Not the anisotropy variant a sample draws with, which can be of a texture that was just replaced.
 */
export function nodeMaterialTextures(material: NodeMaterial): Texture[] {
  return material.attachedBlocks.flatMap((block) => (block instanceof QualityTextureBlock ? block.sourceTexture : (block as { texture?: Texture | null }).texture) ?? []);
}

/** True when a TextureBlock can sample authored texels, not Babylon's error sampler. */
export function isGpuTextureSampleReady(texture: Texture): boolean {
  if (texture.loadingError) return false;
  if (!texture.isReady()) return false;
  return !isEngineErrorSampler(texture);
}

export function nodeMaterialTexturesSampleReady(
  material: NodeMaterial,
): boolean {
  for (const block of material.attachedBlocks) {
    if (block instanceof EnvironmentSampleBlock && !block.isReady()) return false;
    const textured = block as { texture?: Texture | null };
    if (!textured.texture) continue;
    if (!isGpuTextureSampleReady(textured.texture)) return false;
  }
  return true;
}

function markCompiledMaterialDirty(material: NodeMaterial): void {
  const scene = material.getScene();
  const blocked = scene.blockMaterialDirtyMechanism;
  scene.blockMaterialDirtyMechanism = false;
  try {
    material.markDirty();
  } finally {
    scene.blockMaterialDirtyMechanism = blocked;
  }
}

/**
 * Explicit guard rather than a bare `result.ok` check: `apps/editor` compiles
 * these sources without `strictNullChecks`, where TypeScript does not narrow a
 * union by a boolean discriminant.
 */
export function materialCompileFailed(
  result: CompileMaterialResult,
): result is FailedMaterial {
  return result.ok === false;
}

/** Diagnostics anchor to the outermost call node so tapping one navigates. */
function anchorNodeId(operation: MaterialOperation): string {
  return operation.source.callPath[0] ?? operation.source.nodeId;
}

/** A node as a message names it: its catalog title, never its node type. */
function operationTitle(operation: MaterialOperation): string {
  return materialNodeDefinition(operation.nodeType)?.title ?? "A Material node";
}

/** An input as a message names it: its pin name, never its pin id. */
function operationPinName(operation: MaterialOperation, pinId: string): string {
  return materialNodeDefinition(operation.nodeType)?.inputs.find((pin) => pin.id === pinId)?.name ?? humanizePropertyLabel(pinId);
}

/**
 * What the compiler names its plumbing blocks (the surface's transforms, lighting, fog, outputs) in every Material:
 * never the Material's own name, which would make each Material's shader text, and so its program, its own.
 */
export const MATERIAL_BLOCK_PREFIX = "material";

/**
 * The name of the blocks realizing a plan's `index`th operation: letters only, since Babylon strips digits from the
 * shader symbols it derives from block names, so each operation keeps a symbol of its own whatever its node id.
 */
export function materialOperationBlockName(index: number): string {
  return `op${indexLetters(index)}`;
}

/** Babylon removes digits before allocating unique shader symbols. Collapse the
 * separators after that removal so generated names cannot introduce GLSL's
 * reserved double underscore, including when an adapter appends a suffix. */
function operationBlockName(id: string): string {
  const name = id.replace(/[^A-Za-z0-9_]/g, "_").replace(/[0-9]/g, "").replace(/_+/g, "_").replace(/^_|_$/g, "");
  return !name || name.startsWith("gl_") ? `haptic_${name || "node"}` : name;
}

/**
 * Blocks whose bound values a draw batch reproduces (`overlay-draw-batcher.ts`): the Scene's or the Material's own
 * (textures, image processing, fog, the environment), per-mesh ones a batch carries with its vertices (the overlay
 * style, a text glyph's rectangles, colour and visibility) or requires its members to share (the lighting's Receive
 * Shadows, a text's atlas, mode and outline, what its file and size say of the object drawn), and per-mesh ones of meshes that never
 * batch (bones, morphs, a lattice) or of a pass that draws no batch (a fragment output's geometry terms; its
 * logarithmic depth is the Scene's). The screen size (Screen Size, Screen UV, User Interface Input) is the render
 * target's, which every member of a batch draws into, and a Scene Layer Multiply's layer kind is the Scene's, which every
 * member draws on. A block that binds and is not listed keeps its Material out of batches. Listed at the first compile,
 * not as this module evaluates: a module cycle (the text block's, the unlit Material's) can leave a class undefined
 * until then.
 */
let batchBindings: ReadonlyArray<abstract new (...parameters: never[]) => NodeMaterialBlock> | null = null;

function bindsAsABatchDoes(block: NodeMaterialBlock): boolean {
  batchBindings ??= [
    BonesBlock, MorphTargetsBlock, LatticeDeformerBlock, OverlayStyleBlock, FragmentOutputBlock, HapticLightingBlock,
    ImageProcessingBlock, TextureBlock, ImageSourceBlock, SceneFogBlock, EnvironmentSampleBlock, CubeTextureSampleBlock, TextMaterialBlock,
    ScreenSizeBlock, LayerMultiplyBlock, MaterialRecordReadBlock, MeshAxesBlock,
  ];
  return block.bind === NodeMaterialBlock.prototype.bind || batchBindings.some((known) => block instanceof known);
}

/** The most texture samples a Text Material's graph may take for its batches to sample glyph pages of their own (`TextMaterialBlock.mixes`): the pages' samplers and its own then fit the sixteen WebGL2 promises. */
const MIXED_TEXT_SAMPLES = 8;

/**
 * Compile a lowered plan into a real Babylon NodeMaterial.
 *
 * Every operation becomes one or more Babylon blocks with actual connections,
 * so editing the graph changes the generated shader. This never emits shader
 * source itself; portability comes from staying inside Babylon's block set.
 */
export function compileMaterialPlan(
  plan: MaterialBuildPlan,
  options: CompileMaterialOptions,
): CompileMaterialResult {
  const { scene } = options;
  const outlineMask = options.surfaceVariant === "outlineMask";
  const auxiliary = options.surfaceVariant !== undefined;
  const shadowDepth = options.surfaceVariant === "shadowDepth";
  const objectId = options.surfaceVariant === "objectId";
  const cacheableShadowShape = !auxiliary && (plan.domain === "surface" || plan.domain === "landscape") && plan.blendMode === "opaque" &&
    plan.cost.customBlocks === 0 && plan.outputFlags.identityWorldPositionOffset;
  const material = new NodeMaterial(options.name, scene, {
    shaderLanguage: ShaderLanguage.GLSL,
  });
  /** What the Materials drawing this graph, the built one and its copies, carry before it is built. */
  const describe = (material: NodeMaterial) => {
    if (auxiliary) material.allowShaderHotSwapping = false;
    trackMirroredWinding(material);
    // `plannedStockVertexStage`: its plan's vertex stage is Babylon's own (identity World Position Offset, no custom
    // blocks), known before the build that `hasStockVertexStage` waits for (`instance-pool.ts` groups by it at once).
    material.metadata = { boundsPadding: plan.boundsPadding ?? 0, materialDomain: plan.domain, plannedStockVertexStage: cacheableShadowShape, textureUnits: materialTextureUnits(plan) };
    if ((!auxiliary || objectId) && options.overlay) drawsLayer3DWithDepth(material, plan);
    if (!auxiliary && planCouldReflect(plan)) noteReflectiveMaterial(material);
    // Drawn late by the views of its Scene, with their depth to read. A Scene Layer's has none.
    if (!auxiliary && !options.overlay && plan.domain === "surface" && plan.bufferRequirements.sceneDepth) markSceneDepthMaterial(material);
    if (!auxiliary && !options.overlay && plan.domain === "surface" && plan.bufferRequirements.sceneColor) markSceneColorMaterial(material);
  };
  describe(material);
  // CEL and Screen-Space Shadows are HapticLightingBlock's scene-level defines, set from the Scene's settings.
  const readsSceneLighting = (plan.domain === "surface" || plan.domain === "landscape" || plan.domain === "decal") && !auxiliary && plan.shadingModel !== "unlit";
  const configureSurface = (material: NodeMaterial) => {
    if (objectId) {
      // The pick pass sorts, blends and tests the variant's draws as it would the Material's own.
      applyAuthoredSurfaceBlend(material, plan);
      if (options.overlay) { material.transparencyMode = Material.MATERIAL_ALPHABLEND; material.needDepthPrePass = false; }
    } else if (auxiliary) {
      material.backFaceCulling = plan.twoSided !== true;
      material.transparencyMode = Material.MATERIAL_OPAQUE;
      material.alphaMode = Constants.ALPHA_DISABLE;
    } else {
      applyAuthoredSurfaceBlend(material, plan);
      if (plan.blendMode === "masked" && !options.water && !options.overlay && plan.domain !== "text" && plan.domain !== "ui") registerAlphaToCoverage(material);
      if (options.overlay) {
        // Scene Layer content sorts back to front by Z-Order in the blended list, and an actor's Opacity fades any
        // Material: every draw blends (no depth writes), except a 3D visual's with an Opaque or Masked Material
        // (`drawsLayer3DWithDepth`).
        material.transparencyMode = Material.MATERIAL_ALPHABLEND; material.needDepthPrePass = false;
      }
      // A Scene Layer's Multiply (a Surface's overlay compile, any User Interface or Text Material) blends by its layer's kind.
      if (plan.blendMode === "multiply" && (options.overlay || plan.domain === "text" || plan.domain === "ui")) followLayerMultiplyAlphaMode(material);
      syncSceneLighting(scene);
    }
  };
  material.mode =
    plan.domain === "postProcess"
      ? NodeMaterialModes.PostProcess
      : plan.domain === "particle" && !options.particlePreview
        ? NodeMaterialModes.Particle
        : NodeMaterialModes.Material;

  const created: NodeMaterialBlock[] = [];
  const instanceParameters: Array<InstanceParameter & { value: MaterialParameterValue }> = [];
  // Samples of one asset share a Texture; one load must rebuild once.
  const pendingTextures = new Set<Texture>();
  const diagnostics: MaterialDiagnostic[] = [];
  const realized = new Map<string, BlockRealization>();
  const plumbing: MaterialPlumbing = { particlePreview: plan.domain === "particle" && options.particlePreview,
    logicalSceneBuffers: plan.domain === "postProcess" && options.logicalSceneBuffers, fogsTowardFog: fogTarget(plan.blendMode) === "fog" };
  if (plan.operations.some((operation) => ["input.worldPosition", "input.cameraPosition", "input.objectPosition", "input.objectPivot", "input.particlePosition", "texture.triplanar", "landscape.uv", "landscape.height", POSITION_TRANSFORM_TYPE].includes(operation.nodeType))) {
    const origin = new InputBlock("hapticFloatingOrigin", undefined, NodeMaterialBlockConnectionPointTypes.Vector3);
    origin.valueCallback = () => scene.floatingOriginOffset;
    plumbing.worldOrigin = origin.output;
    created.push(origin);
  }
  if (plan.domain === "postProcess" && plan.operations.some((operation) => operation.nodeType === VECTOR_TRANSFORM_TYPE)) {
    const view = new InputBlock("hapticSceneView", undefined, NodeMaterialBlockConnectionPointTypes.Matrix);
    view.valueCallback = () => scene.activeCamera?.getViewMatrix() ?? scene.getViewMatrix();
    plumbing.sceneView = view.output;
    created.push(view);
  }
  const outputNodes: NodeMaterialBlock[] = [];
  /** The output pin that holds what of the surface shows. */
  const opacityPin = plan.domain === "portal" ? "mask" : "opacity";
  let textGlyph: TextMaterialBlock | undefined;
  // Blocks are named by the operation's place in the plan, never its node id, so Materials of one graph shape generate
  // the same shader text and share a program (`shareCompiledProgram`).
  const blockNames = new Map(plan.operations.map((operation, index) => [operation.id, materialOperationBlockName(index)]));
  /** The operations being realized for the vertex stage which the pixel stage gets blocks of its own for. */
  let vertexCopies: ReadonlySet<string> = new Set();
  /** Whether the operations being realized feed World Position Offset. */
  let vertexStage = false;
  /** The same operations while the pixel stage's blocks are realized. */
  let pixelCopies: ReadonlySet<string> = new Set();
  const blockNameOf = (operation: MaterialOperation): string => `${blockNames.get(operation.id)!}${vertexCopies.has(operation.id) ? "_vertex" : ""}`;
  // A root-level parameter marked Per Instance reads each mesh's value from an instanced attribute. A decal's box
  // carries only the decal's own instance rows, so in the Decal domain it stays a uniform.
  const isPerInstance = (operation: MaterialOperation) => isPerInstanceOperation(plan, operation);
  // Every Material-mode program reads its parameters and hoisted literals from the Material's record
  // (`material-record.ts`); Particle and Post-Process programs, and a plan past the safe record slot limit, keep plain
  // uniforms.
  const recordPlan = material.mode === NodeMaterialModes.Material ? planMaterialRecord(plan, isPerInstance) : null;
  const record = recordPlan ? new MaterialRecord(scene.getEngine(), recordPlan.slots) : null;
  if (record) material.onDisposeObservable.addOnce(() => record.dispose());
  /** A block reading `slot` of the record, which holds `value` (a parameter's default or a hoisted literal). */
  const recordRead = (name: string, type: MaterialValueType, value: readonly number[], asColor: boolean, slot: number) =>
    new MaterialRecordReadBlock(operationBlockName(name),
      asColor ? (type === "vec3" ? NodeMaterialBlockConnectionPointTypes.Color3 : NodeMaterialBlockConnectionPointTypes.Color4) : babylonTypeFor(type),
      slot, record!, babylonValueFor(type, value, asColor) as MaterialRecordValue, asColor, scene.getEngine().useExactSrgbConversions);

  const fail = (): CompileMaterialResult => {
    for (const block of created) block.dispose();
    detachEngineOwnedTextures(material);
    material.dispose(false, false);
    return { ok: false, diagnostics };
  };

  const track = (realization: BlockRealization): BlockRealization => {
    created.push(...realization.blocks);
    return realization;
  };

  // Engine-owned plumbing must exist before operations so nodes such as World
  // Normal and Screen UV read the real transformed values.
  try {
    if (material.mode === NodeMaterialModes.Particle) {
      prepareNodeMaterialParticleBindings(material);
      const uv = new InputBlock(`${MATERIAL_BLOCK_PREFIX}_particleUv`, undefined, NodeMaterialBlockConnectionPointTypes.Vector2);
      uv.setAsAttribute("particle_uv");
      created.push(uv);
      plumbing.uv = uv.output;
    }
    if (plan.domain === "postProcess") {
      outputNodes.push(
        ...createPostProcessPlumbing(MATERIAL_BLOCK_PREFIX, created, plumbing),
      );
    } else if (plan.domain === "decal") {
      outputNodes.push(...createDecalPlumbing(MATERIAL_BLOCK_PREFIX, created, plumbing));
    } else if (plan.domain !== "particle" || options.particlePreview) {
      outputNodes.push(
        ...createSurfacePlumbing(MATERIAL_BLOCK_PREFIX, created, plumbing),
      );
    }
    // One Water Waves block per graph, at the rest point, whichever surface variant this is: every variant compiles the
    // same plan, so the depth, shadow, outline and capture programs displace as the colour pass does.
    if (plumbing.restWorldPosition && plumbing.position && plumbing.world && plan.operations.some((operation) => operation.nodeType === "input.waterWaves")) {
      const waves = new WaterWavesBlock(`${MATERIAL_BLOCK_PREFIX}_waterWaves`);
      plumbing.restWorldPosition.connectTo(waves.worldPosition);
      plumbing.worldNormal?.connectTo(waves.worldNormal);
      plumbing.position.connectTo(waves.localPosition);
      plumbing.world.connectTo(waves.world);
      created.push(waves);
      plumbing.waterWaves = waves;
    }
    if (plan.domain === "text") {
      textGlyph = new TextMaterialBlock(`${MATERIAL_BLOCK_PREFIX}_textGlyph`);
      textGlyph.mixes = plan.cost.textureSamples <= MIXED_TEXT_SAMPLES;
      const uv = new InputBlock(`${MATERIAL_BLOCK_PREFIX}_glyphUV`, undefined, NodeMaterialBlockConnectionPointTypes.Vector2);
      uv.setAsAttribute("uv");
      uv.output.connectTo(textGlyph.glyphUV);
      plumbing.uv = textGlyph.uv;
      created.push(uv, textGlyph);
      plumbing.worldPosition?.connectTo(plumbing.clipPosition!);
    }
    // A User Interface Material draws the mesh where it is, from its UV (Element UV), unlit and unfogged.
    if (plan.domain === "ui") plumbing.worldPosition?.connectTo(plumbing.clipPosition!);
    // A Portal Material draws the surface where it is; its UV is the opening's own, whatever stands in for it nearer the eye.
    if (plan.domain === "portal") {
      plumbing.worldPosition?.connectTo(plumbing.clipPosition!);
      const opening = createPortalOpening(MATERIAL_BLOCK_PREFIX, created, plumbing);
      plumbing.uv = opening.uv;
      plumbing.portalPoint = opening.point;
      if (plan.operations.some((operation) => operation.nodeType === "shading.fresnel")) {
        plumbing.worldNormal?.connectTo(opening.meshNormal);
        plumbing.portalNormal = opening.normal;
      }
    }
    // Only Surface and Landscape meshes have a second UV set. A particle quad (the Material preview's plane too), a
    // glyph and a User Interface element have one, which a UV node on channel 1 reads, as decals and Play's particles do.
    if (plan.domain !== "surface" && plan.domain !== "landscape") plumbing.uv2 = undefined;
  } catch (error) {
    diagnostics.push({
      code: "material.compile.plumbingFailed",
      message: buildFailureMessage("The Material's shared setup failed to build", error, "Reopen the Material."),
      severity: "error",
    });
    return fail();
  }

  /** Materialise a constant literal as its own InputBlock. */
  const constantPoint = (
    type: MaterialValueType,
    value: readonly number[],
    name: string,
    asColor: boolean,
    slot?: number,
  ): NodeMaterialConnectionPoint => {
    const block = record && slot !== undefined ? recordRead(name, type, value, asColor, slot) : createConstantBlock(name, type, value, asColor);
    created.push(block);
    return block.output;
  };

  const convertedPoints = new Map<string, { operationId: string; point: NodeMaterialConnectionPoint }>();
  const pointForOperand = (
    operand: MaterialOperand,
    name: string,
    asColor: boolean,
  ): NodeMaterialConnectionPoint | null => {
    if (operand.kind === "constant") {
      return constantPoint(operand.type, operand.value, name, asColor && !operand.wired, recordPlan?.operandSlot.get(operand));
    }
    const producer = realized.get(operand.operationId);
    if (!producer) return null;
    let point = producer.outputs[operand.pinId];
    if (!point) return null;
    if (!operand.conversions?.length) return point;
    const key = JSON.stringify([operand.operationId, operand.pinId, operand.conversions]);
    const cached = convertedPoints.get(key);
    if (cached) return cached.point;
    for (const [index, conversion] of operand.conversions.entries()) {
      const blockName = operationBlockName(`${name}_resize${index}`);
      if (componentCount(conversion.from) < componentCount(conversion.to)) {
        const merge = new VectorMergerBlock(blockName);
        created.push(merge);
        point.connectTo(conversion.from === "float" ? merge.x : conversion.from === "vec2" ? merge.xyIn : merge.xyzIn);
        // The widening rule (`fitVectorComponents`): a Float fills every channel; a vector's added z is 0 and its
        // added w is 1, so Vector2 → Vector4 is (x, y, 0, 1).
        const from = point;
        const padding = (channel: number) => conversion.from === "float"
          ? from
          : constantPoint("float", [channel === 3 ? 1 : 0], `${blockName}_padding${channel === 3 ? "W" : "Z"}`, false);
        const channels = [merge.x, merge.y, merge.z, merge.w];
        for (let channel = componentCount(conversion.from); channel < componentCount(conversion.to); channel += 1) {
          padding(channel).connectTo(channels[channel]!);
        }
        point = conversion.to === "vec2" ? merge.xyOut : conversion.to === "vec3" ? merge.xyzOut : merge.xyzw;
      } else {
        const split = new VectorSplitterBlock(blockName);
        created.push(split);
        point.connectTo(conversion.from === "vec2" ? split.xyIn : conversion.from === "vec3" ? split.xyzIn : split.xyzw);
        point = conversion.to === "float" ? split.x : conversion.to === "vec2" ? split.xyOut : split.xyzOut;
      }
    }
    convertedPoints.set(key, { operationId: operand.operationId, point });
    return point;
  };

  const realizeOperation = (operation: MaterialOperation): boolean => {
    if (realized.has(operation.id)) return true;
    if (operation.nodeType === MATERIAL_GLOBAL_PARAMETER_NODE_TYPE) {
      // Without a parameter the node has no outputs, so nothing reads it.
      const selection = globalParameterSelection(operation.properties);
      const blocks: NodeMaterialBlock[] = [];
      const outputs: Record<string, NodeMaterialConnectionPoint> = {};
      if (selection) {
        const block = createGlobalParameterBlock(blockNameOf(operation), selection, options.globalParameters ?? globalParameterDefaults);
        blocks.push(block);
        outputs.out = block.output;
        if (selection.valueType === "color") {
          const split = new VectorSplitterBlock(`${blockNameOf(operation)}_rgb`);
          block.output.connectTo(split.xyzw);
          blocks.push(split);
          outputs.rgb = split.xyzOut;
          outputs.a = split.w;
        }
      }
      created.push(...blocks);
      realized.set(operation.id, { blocks, inputs: {}, outputs });
      return true;
    }
    const isConstant =
      operation.nodeType.startsWith("const.") ||
      operation.nodeType.startsWith("param.");
    if (isConstant) {
      if (isMaterialTextureParameter(operation.nodeType)) {
        const cube = materialNodeTakesCubeTexture(operation.nodeType) ? new CubeTextureSourceBlock(blockNameOf(operation)) : null;
        const { sources, outputs } = cube ? { sources: [cube], outputs: { out: cube.source } } : textureSourceBlocks(operation, blockNameOf(operation), "out");
        created.push(...sources);
        const realization: BlockRealization = { blocks: sources, inputs: {}, outputs, textureSources: sources };
        realized.set(operation.id, realization);
        return bindTexture(operation, plan, realization, options, diagnostics, pendingTextures);
      }
      const value = Array.isArray(operation.properties.value)
        ? (operation.properties.value as number[])
        : [0];
      const definition = materialNodeDefinition(operation.nodeType);
      const pin = definition?.outputs[0];
      const asColor = pin?.colorHint === true;
      // Take the width from the catalog so a Color constant stays whatever the
      // pin declares rather than being forced to four components.
      const type =
        pin && pin.type.kind !== "generic"
          ? (pin.type.kind as MaterialValueType)
          : "float";
      const perInstance = isPerInstance(operation);
      const kind = operation.nodeType === "param.color" ? "color" : "float";
      const slot = recordPlan?.slotOf.get(operation.id);
      const block = perInstance
        ? createInstanceParameterBlock(instanceParameterAttribute(instanceParameters.length, kind), kind)
        // A parameter reads the Material's record, or a uniform, which `setParameter` rewrites; a constant node is
        // written into the shader.
        : record && slot !== undefined
          ? recordRead(blockNameOf(operation), type, value, asColor, slot)
          : createConstantBlock(blockNameOf(operation), type, value, asColor, operation.nodeType.startsWith("param."));
      if (perInstance) instanceParameters.push({
        name: String(operation.properties.name ?? "").trim(), attribute: block.name, kind,
        value: kind === "color" ? { kind, value: [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 1] } : { kind, value: value[0] ?? 0 },
      });
      created.push(block);
      const blocks: NodeMaterialBlock[] = [block];
      const outputs: Record<string, NodeMaterialConnectionPoint> = {
        out: block.output,
      };
      if (operation.nodeType === "param.color") {
        const split = new VectorSplitterBlock(`${blockNameOf(operation)}_rgb`);
        block.output.connectTo(split.xyzw);
        created.push(split);
        blocks.push(split);
        outputs.rgb = split.xyzOut;
        outputs.a = split.w;
      }
      realized.set(operation.id, {
        blocks,
        inputs: {},
        outputs,
      });
      return true;
    }

    if (operation.nodeType === PER_INSTANCE_RANDOM_TYPE) {
      // One attribute, however many nodes read it.
      let block = created.find((each) => each.name === INSTANCE_RANDOM.attribute) as ReturnType<typeof createInstanceParameterBlock> | undefined;
      if (!block) {
        created.push(block = createInstanceParameterBlock(INSTANCE_RANDOM.attribute, INSTANCE_RANDOM.kind));
        instanceParameters.push({ ...INSTANCE_RANDOM, value: { kind: "float", value: 0 } });
      }
      realized.set(operation.id, { blocks: [block], inputs: {}, outputs: { random: block.output } });
      return true;
    }

    const adapter = blockAdapterFor(operation.nodeType);
    if (!adapter) {
      diagnostics.push({
        code: "material.compile.unsupportedNode",
        message: `"${operationTitle(operation)}" cannot be built by this version of the engine. Delete the node or replace it.`,
        severity: "error",
        nodeId: anchorNodeId(operation),
      });
      return false;
    }
    if (operation.nodeType === "input.environmentSample" && !scene.getEngine().getCaps().textureLOD) {
      diagnostics.push({ code: "material.capability", message: "Environment Sample needs cube mip sampling, which this device does not support. Use another node.", severity: "error", nodeId: anchorNodeId(operation) });
      return false;
    }

    let realization: BlockRealization;
    try {
      realization = track(
        adapter({
          operation,
          name: blockNameOf(operation),
          resolveTexture: options.resolveTexture,
          vertex: vertexStage,
          // As World Position: a node World Position Offset reads too keeps the position before the offset.
          plumbing: pixelCopies.has(operation.id) && operation.nodeType === "landscape.uv" ? { ...plumbing, worldPosition: plumbing.restWorldPosition } : plumbing,
        }),
      );
    } catch (error) {
      diagnostics.push({
        code: "material.compile.blockFailed",
        message: `"${operationTitle(operation)}" failed to build: ${
          error instanceof Error ? error.message : String(error)
        }`,
        severity: "error",
        nodeId: anchorNodeId(operation),
      });
      return false;
    }
    realized.set(operation.id, realization);

    if (
      materialNodeHandsTextureOn(operation.nodeType) && !operation.inputs.texture
    ) {
      if (
        !bindTexture(
          operation,
          plan,
          realization,
          options,
          diagnostics,
          pendingTextures,
        )
      ) {
        return false;
      }
    }

    for (const [pinId, operand] of Object.entries(operation.inputs)) {
      const target = realization.inputs[pinId];
      if (!target) continue;
      try {
        const point = pointForOperand(
          operand,
          operationBlockName(`${blockNameOf(operation)}_${pinId}`),
          false,
        );
        if (!point) continue;
        point.connectTo(target);
        for (const further of realization.fanIn?.[pinId] ?? []) point.connectTo(further);
        if (pinId === "texture" && materialNodeHandsTextureOn(operation.nodeType)) {
          realization.outputs.textureOut = point;
        }
      } catch (error) {
        diagnostics.push({
          code: "material.compile.connectionFailed",
          message: `"${operationTitle(operation)}" could not accept "${operationPinName(operation, pinId)}": ${
            error instanceof Error ? error.message : String(error)
          }`,
          severity: "error",
          nodeId: anchorNodeId(operation),
          pinId,
        });
        return false;
      }
    }

    const uvTarget = realization.inputs.uv;
    const uvFallback = plumbing.uv ?? plumbing.screenUv;
    if (uvTarget && !uvTarget.isConnected && uvFallback) {
      try {
        uvFallback.connectTo(uvTarget);
        for (const further of realization.fanIn?.uv ?? []) uvFallback.connectTo(further);
      } catch (error) {
        diagnostics.push({
          code: "material.compile.connectionFailed",
          message: `"${operationTitle(operation)}" could not accept "${operationPinName(operation, "uv")}": ${
            error instanceof Error ? error.message : String(error)
          }`,
          severity: "error",
          nodeId: anchorNodeId(operation),
          pinId: "uv",
        });
        return false;
      }
    }
    return true;
  };

  const realizeOperations = (ids?: ReadonlySet<string>): boolean => {
    for (const operation of plan.operations) {
      if (ids && !ids.has(operation.id)) continue;
      if (!realizeOperation(operation)) return false;
    }
    return true;
  };

  if ((plan.domain === "surface" || plan.domain === "landscape")) {
    const vertexIds = collectOperationIds(plan, [plan.outputs.worldPositionOffset]);
    // A node both stages read is built once in each, as Unreal compiles an expression per stage: one block would run per
    // vertex, and the pixels would read its value interpolated between them.
    const pixelIds = collectOperationIds(plan, Object.entries(plan.outputs).flatMap(([pinId, operand]) => (pinId === "worldPositionOffset" ? [] : [operand])));
    const shared = new Set(plan.operations.filter(({ id, nodeType }) => vertexIds.has(id) && pixelIds.has(id) && !readsAlikeInBothStages(nodeType)).map(({ id }) => id));
    vertexCopies = shared;
    vertexStage = true;
    if (!realizeOperations(vertexIds)) return fail();
    const offsetOperand = plan.outputs.worldPositionOffset ?? null;
    if (!plan.outputFlags.identityWorldPositionOffset && offsetOperand) {
      const offset = pointForOperand(
        offsetOperand,
        `${MATERIAL_BLOCK_PREFIX}_worldPositionOffset`,
        false,
      );
      if (offset) {
        applyWorldPositionOffset(MATERIAL_BLOCK_PREFIX, created, plumbing, offset);
      }
    }
    vertexCopies = new Set();
    vertexStage = false;
    pixelCopies = shared;
    for (const id of shared) realized.delete(id);
    for (const [key, { operationId }] of convertedPoints) if (shared.has(operationId)) convertedPoints.delete(key);
    applyLatticeDeformerPlumbing(MATERIAL_BLOCK_PREFIX, created, plumbing, scene, plan.operations.some((operation) => operation.nodeType === "input.worldTangent" || operation.nodeType === "shading.normalMap" || operation.nodeType === VECTOR_TRANSFORM_TYPE || operation.nodeType === "texture.bumpOffset"));
    if (!realizeOperations()) return fail();
    if (plumbing.clipPosition && plumbing.worldPosition) {
      plumbing.worldPosition.connectTo(plumbing.clipPosition);
    }
  } else if (!realizeOperations()) {
    return fail();
  }

  if (plan.domain === "particle" && options.particlePreview) {
    plumbing.worldPosition?.connectTo(plumbing.clipPosition!);
    material.backFaceCulling = false;
  }
  let flatNormal: FlatNormalBlock | undefined;
  const outputPoint = (
    pinId: string,
    name: string,
    asColor: boolean,
  ): NodeMaterialConnectionPoint | null => {
    const operand = plan.outputs[pinId];
    if (!operand && pinId === "normal" && plan.defaultNormals === "flat") {
      if (!flatNormal && plumbing.worldPosition && plumbing.worldNormal) {
        flatNormal = new FlatNormalBlock(`${MATERIAL_BLOCK_PREFIX}_flatNormal`);
        created.push(flatNormal);
        plumbing.worldPosition.connectTo(flatNormal.worldPosition);
        plumbing.worldNormal.connectTo(flatNormal.modelNormal);
      }
      return flatNormal?.output ?? null;
    }
    if (!operand) return null;
    return pointForOperand(operand, name, asColor);
  };

  try {
    if (plan.domain === "text" && textGlyph) {
      const fragment = new DisplayFragmentOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`);
      const multiply = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_textFill`);
      // The graph's colour is linear (a Color, Parameter, Gradient or texture colour is the decoded pick); the glyph's
      // span colour and the overlay style are display colours. Encode the graph's once, then multiply.
      const display = new ColorEncodingBlock(`${MATERIAL_BLOCK_PREFIX}_textColor`, "display");
      outputPoint("color", `${MATERIAL_BLOCK_PREFIX}_color`, true)?.connectTo(display.input);
      display.output.connectTo(multiply.left);
      textGlyph.color.connectTo(multiply.right);
      const style = new OverlayStyleBlock(`${MATERIAL_BLOCK_PREFIX}_overlayStyle`);
      const styled = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayFill`);
      multiply.output.connectTo(styled.left);
      style.rgba.connectTo(styled.right);
      created.push(fragment, display, multiply, style, styled);
      if (plan.blendMode === "multiply") {
        // Fill × glyph coverage × style, in display colour: its rgb is the factor's colour, its alpha the amount.
        const split = new ColorSplitterBlock(`${MATERIAL_BLOCK_PREFIX}_multiplyFill`);
        const layer = new LayerMultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_layerMultiply`);
        layer.linearInput = false;
        styled.output.connectTo(split.rgba);
        split.rgbOut.connectTo(layer.color);
        split.a.connectTo(layer.alpha);
        layer.rgba.connectTo(fragment.rgba);
        created.push(split, layer);
      } else styled.output.connectTo(fragment.rgba);
      outputNodes.push(fragment);
    } else if (plan.domain === "ui") {
      // (Color, Opacity) times the component's tint and opacity (`OverlayStyleBlock`, white by default): the colour is
      // linear until the output encodes it, so the tint, a display colour, is decoded first.
      const fragment = new UserInterfaceFragmentOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`);
      const style = new OverlayStyleBlock(`${MATERIAL_BLOCK_PREFIX}_overlayStyle`);
      created.push(fragment, style);
      const styled = (value: NodeMaterialConnectionPoint | null, tint: NodeMaterialConnectionPoint, suffix: string) => {
        if (!value) return tint;
        const multiply = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_${suffix}`);
        created.push(multiply);
        value.connectTo(multiply.left);
        tint.connectTo(multiply.right);
        return multiply.output;
      };
      const color = styled(outputPoint("color", `${MATERIAL_BLOCK_PREFIX}_color`, true), style.linearRgb, "overlayColor");
      const alpha = styled(outputPoint("opacity", `${MATERIAL_BLOCK_PREFIX}_opacity`, false), style.alpha, "overlayAlpha");
      if (plan.blendMode === "multiply") {
        // The linear factor; the output encodes its colour for display once, as any User Interface colour.
        const layer = new LayerMultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_layerMultiply`);
        created.push(layer);
        color.connectTo(layer.color);
        alpha.connectTo(layer.alpha);
        layer.rgba.connectTo(fragment.rgba);
      } else {
        color.connectTo(fragment.rgb);
        alpha.connectTo(fragment.a);
      }
      outputNodes.push(fragment);
    } else if (plan.domain === "postProcess" || plan.domain === "particle") {
      const fragment = plan.domain === "particle"
        ? new DisplayFragmentOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`)
        : new SceneFragmentOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`);
      created.push(fragment);
      let color = outputPoint("color", `${MATERIAL_BLOCK_PREFIX}_color`, true);
      if (color && plan.domain === "particle") {
        // The graph's colour is linear (Particle Color decodes where it enters, `input.particleColor`): encoded for
        // display once, where the multiply blend and the display output expect it.
        const display = new ColorEncodingBlock(`${MATERIAL_BLOCK_PREFIX}_particleDisplay`, "display");
        created.push(display);
        color.connectTo(display.input);
        color = display.output;
      }
      if (color && material.mode === NodeMaterialModes.Particle) {
        connectParticleBlend(MATERIAL_BLOCK_PREFIX, created, color, fragment.rgba);
      } else if (color) color.connectTo(fragment.rgba);
      outputNodes.push(fragment);
    } else if (plan.domain === "decal") {
      outputNodes.push(...attachDecalShading(plan, created, plumbing, outputPoint));
    } else {
      // A water variant keeps built-in water's cut (removal volumes, land above the water, a blending neighbour's water),
      // in each of its own variants (outline, capture). It reads the final displaced position, and the geometry's own
      // waterline: the Water Waves node's vertex height on the GPU path.
      if (plan.domain === "surface" && options.water && plumbing.worldPosition) {
        const cut = new WaterCutBlock(`${MATERIAL_BLOCK_PREFIX}_waterCut`);
        plumbing.worldPosition.connectTo(cut.worldPosition);
        if (plumbing.waterWaves) {
          const vertexHeight = new WaterSurfaceBlock(`${MATERIAL_BLOCK_PREFIX}_waterCutHeight`);
          plumbing.waterWaves.height.connectTo(vertexHeight.gpuWaveHeight);
          vertexHeight.waveHeight.connectTo(cut.waveHeight);
          created.push(vertexHeight);
        }
        created.push(cut);
        outputNodes.push(cut);
      }
      if (outlineMask) {
        const identity = new SharedOutlineIdentityBlock(`${MATERIAL_BLOCK_PREFIX}_identity`);
        const output = new SharedOutlineOutputBlock(`${MATERIAL_BLOCK_PREFIX}_outline`);
        identity.identity.connectTo(output.rgb);
        if (blendsOverScene(plan.blendMode))
          outputPoint(opacityPin, `${MATERIAL_BLOCK_PREFIX}_opacity`, false)?.connectTo(output.a);
        created.push(identity, output); outputNodes.push(output);
      } else if (shadowDepth) {
        // The shadow pass owns the final projection so native normal bias is
        // applied after WPO/runtime deformation and before clip conversion.
        for (let index = outputNodes.length - 1; index >= 0; index--)
          if (outputNodes[index] instanceof VertexOutputBlock) outputNodes.splice(index, 1);
        outputNodes.push(createAuthoredShadowVertexOutput(MATERIAL_BLOCK_PREFIX, created, plumbing));
        const output = new AuthoredShadowFragmentOutput(`${MATERIAL_BLOCK_PREFIX}_shadowFragment`);
        if (blendsOverScene(plan.blendMode))
          outputPoint(opacityPin, `${MATERIAL_BLOCK_PREFIX}_opacity`, false)?.connectTo(output.opacity);
        created.push(output); outputNodes.push(output);
      } else if (objectId) {
        outputNodes.push(attachObjectIdOutput(plan, options, created, outputPoint));
      } else if (options.surfaceVariant === "captureDepth" || options.surfaceVariant === "captureNormal") {
        outputNodes.push(createGeometryCaptureOutput(scene, options.surfaceVariant === "captureDepth", created, plumbing));
      } else if (plan.domain === "portal") outputNodes.push(attachPortalView(plan, created, plumbing, outputPoint));
      else outputNodes.push(attachSurfaceShading(plan, options, created, plumbing, outputPoint));
      if (plan.blendMode === "masked") {
        // The colour variant writes alpha-to-coverage under MSAA (`alpha-to-coverage.ts`); pass variants only discard.
        const discard = new CoverageClipBlock(`${MATERIAL_BLOCK_PREFIX}_alphaClip`);
        discard.coverage = !auxiliary && !options.water && !options.overlay;
        const cutoff = createConstantBlock(`${MATERIAL_BLOCK_PREFIX}_alphaCutoff`, "float", [plan.alphaCutoff]);
        const mask = outputPoint(plan.outputs.alphaClip ? "alphaClip" : opacityPin, `${MATERIAL_BLOCK_PREFIX}_clipMask`, false);
        mask?.connectTo(discard.value);
        cutoff.output.connectTo(discard.cutoff);
        created.push(discard, cutoff);
        outputNodes.push(discard);
      }
    }
    for (const node of outputNodes) material.addOutputNode(node);
    if (readsSceneLighting) followLightingDefines(material);
  } catch (error) {
    diagnostics.push({
      code: "material.compile.buildFailed",
      message: buildFailureMessage("The Material failed to build", error, BUILD_FAILED_ACTION),
      severity: "error",
    });
    return fail();
  }

  // Babylon reports build failures through an observable rather than throwing,
  // so a silent failure would otherwise look like a successful compile.
  let buildError: string | null = null;
  let buildState: CompiledMaterial["buildState"] = "pending";
  let disposed = false;
  let checkingShader = false;
  // Builds `rebuildWhenReady` started whose build observer has not run yet: the same plan, rebuilt for a loaded texture.
  let ownRebuilds = 0;
  /** Each pending own rebuild's shader text before it, oldest first. */
  const rebuiltFrom: Array<string | null> = [];
  let shaderTimer: ReturnType<typeof setTimeout> | undefined;
  let shaderProbe: Mesh | null = null;
  let failedShaderEffect: Effect | null = null;
  let linkReported = false;
  const reportLinkFailure = (effect: Effect | null, errors: string) => {
    // While the build is pending, its own probe turns the failure into the result (`ready`).
    if (buildState !== "ready" || disposed || linkReported) return;
    linkReported = true;
    // Whoever compiles the same shaders next must not adopt this build id, whether or not the owner retires this one.
    forgetSharedProgram(material);
    const program = options.surfaceVariant ? `${SURFACE_VARIANT_LABELS[options.surfaceVariant]} program: ` : "";
    const report = options.onLinkError ?? ((rows: readonly MaterialDiagnostic[]) => rows.forEach((row) => options.onTextureError?.(row)));
    report(materialGlslDiagnostics(errors || (effect?.getCompilationError() ?? ""), plan.operations, effect).map(({ message, line, nodeId }) => ({
      code: "material.compile.failed",
      message: program + (message || "The Material's shader failed to link. Reopen the Material."),
      severity: "error",
      // Only a mapped line proves the Custom GLSL node is at fault: a link can fail for the Scene's lights.
      ...(line ? { line, nodeId } : {}),
    })));
  };
  material.onError = (effect, errors) => {
    failedShaderEffect = effect;
    reportLinkFailure(effect, errors);
  };
  if (options.onLinkError) linkFailureOwners.set(material, (errors) => reportLinkFailure(null, errors));
  // The Engine returns a cached Effect to a second requester without calling its `onError`. Materials that share a
  // program (a root, its Material Instances and per-component copies adopt one build id) would otherwise stay bound
  // to an Effect that never links. Babylon raises this once per failed Effect, named by its first creator's build id.
  // A material built after the failure adopts the dead program without hearing of it.
  const effectErrorObservable = scene.getEngine().onEffectErrorObservable;
  const effectErrors = effectErrorObservable.add(({ effect, errors }) => {
    const name: unknown = effect.name;
    if (typeof name === "object" && name !== null && (name as { vertex?: unknown }).vertex === `nodeMaterial${material.buildId}`)
      reportLinkFailure(effect, errors);
  });
  // A material disposed directly (a harness, Babylon's own teardown) never reaches `disposeCompiled`.
  material.onDisposeObservable.addOnce(() => effectErrorObservable.remove(effectErrors));
  let shaderPostProcess: OwnedPostProcess | null = null;
  let shaderParticles: ParticleSystem | null = null;
  const shaderRetirement = new PostProcessRetirement();
  const finishShaderCheck = () => {
    if (shaderTimer !== undefined) clearTimeout(shaderTimer);
    shaderProbe?.dispose();
    if (shaderPostProcess) {
      const pass = shaderPostProcess;
      shaderPostProcess = null;
      try {
        pass.dispose();
      } finally {
        // An already-released pass confirms itself; only pending or failed
        // releases keep the material quarantined until actual release.
        if (!pass.isReleased) shaderRetirement.add(pass);
      }
    }
    shaderParticles?.dispose();
    shaderProbe = null;
    shaderParticles = null;
  };
  let settleBuild!: (errors: readonly MaterialDiagnostic[]) => void;
  const ready = new Promise<readonly MaterialDiagnostic[]>((resolve) => { settleBuild = resolve; });
  materialBuilds.set(material, ready);
  const errorObserver = material.onBuildErrorObservable.add((message) => {
    buildError = message;
    // A failed build emits no build notification: the next one is not ours unless `rebuildWhenReady` starts it.
    ownRebuilds = 0;
    rebuiltFrom.length = 0;
    const diagnostic: MaterialDiagnostic = { code: "material.compile.buildFailed", message: buildFailureMessage("The Material failed to build", message, BUILD_FAILED_ACTION), severity: "error" };
    if (buildState === "pending") {
      buildState = "failed";
      settleBuild([diagnostic]);
    } else {
      options.onTextureError?.(diagnostic);
    }
  });
  // Babylon's first build of a page waits for its blocks' shader code and finishes in a callback, where nothing hears a
  // block that throws: the build would stay in progress and `ready` pending for good. It fails as any other build does.
  let building = false;
  // Babylon skips a block that already carries the id a build starts with. A rebuild that kept its program was given the
  // id its blocks were last built under (`shareCompiledProgram`, `shareNamedProgram`), so the next would skip them all
  // and generate no shader: every build starts under an id no block has. Until it ends, the Material keeps the one it had.
  const build = () => {
    const id = material.buildId;
    material.buildId = freshBuildId();
    building = true;
    try { material.build(); } finally {
      building = false;
      if (nodeMaterialBuildInProgress(material)) material.buildId = id;
    }
  };
  const deferred = material as unknown as { _finishBuildProcess(...args: unknown[]): void; _buildIsInProgress: boolean };
  const finishBuild = deferred._finishBuildProcess;
  deferred._finishBuildProcess = function (...args) {
    try {
      finishBuild.apply(this, args);
    } catch (error) {
      if (building) throw error;
      this._buildIsInProgress = false;
      material.onBuildErrorObservable.notifyObservers(error instanceof Error ? error.message : String(error));
    }
  };
  const buildObserver = material.onBuildObservable.add(() => {
    configureSurface(material);
    if (ownRebuilds > 0) {
      ownRebuilds--;
      const before = rebuiltFrom.shift();
      if (typeof before === "string" && before === material.compiledShaders) noteSameShaderRebuild(scene.getEngine());
      // The plan's vertex stage is unchanged, so a cacheable shape stays so at its new build id.
      if (buildState === "ready" && cacheableShadowShape) registerCacheableShadowMaterial(material);
    }
    if (buildState === "pending") {
      if (checkingShader) return;
      if (plan.cost.customBlocks > 0 && scene.getEngine().getClassName() !== "NullEngine") {
        checkingShader = true;
        try {
        if (material.mode === NodeMaterialModes.Material) {
          shaderProbe = CreateBox(`${options.name}_compileProbe`, { size: 1 }, scene);
          shaderProbe.setEnabled(false);
          shaderProbe.material = material;
        } else if (plan.domain === "postProcess") {
          const pass = new OwnedPostProcess(`${options.name}PostProcess`, "postprocess", {
            camera: null,
            engine: scene.getEngine(),
            size: 1,
            samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
            blockCompilation: true,
            shaderLanguage: material.shaderLanguage,
          });
          // Assign before effect creation so a throw still retires the pass.
          shaderPostProcess = pass;
          material.createEffectForPostProcess(pass);
        } else {
          shaderParticles = new ParticleSystem(`${options.name}_compileProbe`, 1, scene);
          provideParticleValues(shaderParticles, particleReads(material));
          material.createEffectForParticles(shaderParticles);
        }
        } catch (error) {
          finishShaderCheck();
          buildState = "failed";
          settleBuild(materialGlslDiagnostics(String(error), plan.operations));
          return;
        }
        // Where links are synchronous the readiness probe links the probe effect
        // before it returns; a link that held the thread is not charged, and both
        // bounds start again while shaders keep finishing on the Engine. Each has
        // its own watch, so one bound's renewal never spends the other's progress.
        // On a parallel-compile driver a probe effect still pending renews either
        // bound until it has been pending SCENE_DRIVER_COMPILE_TIMEOUT_MS
        // (DriverCompileWatch), so a hung compile fails after about 75 s, not 15 s.
        const dependencyBound = createHeldThreadBound(CUSTOM_GLSL_TEXTURE_TIMEOUT_MS, undefined, renewOnCompileProgress(scene.getEngine()));
        const compileWatch = new DriverCompileWatch(scene.getEngine());
        const compileProgress = (now: number) => compileWatch.renew(now);
        let compileBound = createHeldThreadBound(CUSTOM_GLSL_COMPILE_TIMEOUT_MS, undefined, compileProgress);
        let awaitingEffect = false;
        const check = () => {
          if (disposed) return;
          try {
            const subMesh = shaderProbe?.subMeshes[0];
            const effects = shaderParticles
              ? [shaderParticles.getCustomEffect(ParticleSystem.BLENDMODE_ONEONE), shaderParticles.getCustomEffect(ParticleSystem.BLENDMODE_MULTIPLY)]
              : [shaderPostProcess?.getEffect()];
            const ready = shaderProbe && subMesh ? material.isReadyForSubMesh(shaderProbe, subMesh) : effects.every((effect) => effect?.isReady());
            if (ready) {
              finishShaderCheck();
              buildState = "ready";
              settleBuild([]);
              return;
            }
            // Blocking textures defer effect creation. The compile budget starts
            // with the effect; a separate, longer bound covers the dependency wait.
            // It is checked at every poll, so a long compile never reads as one held gap.
            const dependenciesExpired = dependencyBound.expired();
            if (shaderProbe && !subMesh?.effect) {
              if (dependenciesExpired) {
                finishShaderCheck();
                buildState = "failed";
                settleBuild([{ code: "material.missingTexture", message: "The Material's Textures did not finish loading. Reopen the Material, or reimport its Textures.", severity: "error" }]);
                return;
              }
              compileBound = createHeldThreadBound(CUSTOM_GLSL_COMPILE_TIMEOUT_MS, undefined, compileProgress);
              awaitingEffect = true;
            } else if (awaitingEffect) {
              // The compile budget starts with the effect: shaders that finished while textures loaded renew nothing.
              awaitingEffect = false;
              compileWatch.restart();
            }
            const effect = subMesh?.effect ?? effects.find((entry) => entry?.getCompilationError());
            const error = effect?.getCompilationError();
            if (error && effect?.allFallbacksProcessed()) throw new Error(error);
            if (compileBound.expired()) throw new MaterialCompileStalled("The Custom GLSL shader took too long to compile. Simplify its Function Body, or reopen the Material.");
            shaderTimer = setTimeout(check, 16);
          } catch (error) {
            const glsl = materialGlslDiagnostics(error instanceof Error ? error.message : String(error), plan.operations, failedShaderEffect ?? shaderProbe?.subMeshes[0]?.effect ?? shaderPostProcess?.getEffect() ?? shaderParticles?.getCustomEffect());
            const failure = error instanceof MaterialCompileStalled ? glsl.map((row) => ({ ...row, code: "material.compile.stalled" })) : glsl;
            finishShaderCheck();
            buildState = "failed";
            settleBuild(failure);
          }
        };
        check();
        return;
      }
      buildState = "ready";
      if (cacheableShadowShape) registerCacheableShadowMaterial(material);
      settleBuild([]);
    }
  });
  // Frozen NodeMaterials skip forced bindings when another mesh shared the effect.
  // Bone palettes, morph weights and text atlases belong to each mesh, even
  // when their material is static.
  // So do Cast Shadows (the geometry pass's caster mark), an imported model's own axes (Object Orientation and Scale) and, below, Receive Shadows and what the water nodes read of
  // the body they draw (its fields, cut and colours).
  const perMeshBlocks = created.filter(
    (block): block is BonesBlock | MorphTargetsBlock | TextMaterialBlock | LatticeDeformerBlock | OverlayStyleBlock | WaterWavesBlock | GeometrySurfaceOutputBlock | MeshAxesBlock =>
      block instanceof BonesBlock || block instanceof MorphTargetsBlock || block instanceof TextMaterialBlock || block instanceof LatticeDeformerBlock || block instanceof OverlayStyleBlock || block instanceof WaterWavesBlock || block instanceof GeometrySurfaceOutputBlock || block instanceof MeshAxesBlock,
  );
  // The stock vertex stage keeps a surface's, a text's or a User Interface Material's vertices on its mesh: no custom
  // blocks, and no World Position Offset (which is also how a graph's water waves move them).
  const bounded = (plan.domain === "surface" || plan.domain === "text" || plan.domain === "ui") && plan.cost.customBlocks === 0 &&
    plan.outputFlags.identityWorldPositionOffset;
  const batches = bounded && (options.overlay || plan.domain === "text" || plan.domain === "ui") && created.every(bindsAsABatchDoes);
  if (batches) {
    // A batch cuts each member by the member's own clip.
    const clip = new DrawBatchClipBlock(`${MATERIAL_BLOCK_PREFIX}_batchClip`);
    created.push(clip);
    material.addOutputNode(clip);
  }
  // A Scene Layer Material with the stock vertex stage draws every mesh the same but for its world matrix, its overlay
  // style, Receive Shadows and what it reads of the object (`MeshAxesBlock`), so its draws may batch, provided nothing else it binds can depend on the mesh. A text's
  // Material binds each glyph's own rectangles, colour and visibility, which a batch of glyphs carries with them. A
  // User Interface Material is a Scene Layer's whether or not it compiles with `overlay`.
  const markDraws = (material: NodeMaterial) => {
    if (bounded) markBoundedMaterial(material);
    if (batches) markDrawBatchMaterial(material, plan.domain === "text", plumbing.meshAxes?.shared);
    if (batches && textGlyph?.mixes) markMixesBatchTextures(material);
  };
  markDraws(material);
  // The light block rebinds only its receiver terms.
  const lightingBlocks = created.filter((block): block is HapticLightingBlock => block instanceof HapticLightingBlock);
  const waterBlocks = created.filter((block): block is WaterNodeBlock => block instanceof WaterNodeBlock);
  const bindFrozenDraws = (material: NodeMaterial, record: MaterialRecord | null) => {
    if (perMeshBlocks.length === 0 && lightingBlocks.length === 0 && waterBlocks.length === 0 && !record) return;
    // `bindForSubMesh` asks `_mustRebind` once for each draw, binds every block if it says so, then notifies the observer
    // below: a draw it bound in full holds this mesh's values already.
    let boundInFull = false, bound: SubMesh | undefined;
    if (perMeshBlocks.length > 0 || waterBlocks.length > 0) {
      const draws = material as unknown as { _mustRebind(scene: Scene, effect: Effect, subMesh: SubMesh, visibility?: number): boolean };
      const mustRebind = draws._mustRebind;
      draws._mustRebind = (scene, effect, subMesh, visibility) => {
        bound = subMesh;
        return (boundInFull = mustRebind.call(material, scene, effect, subMesh, visibility));
      };
    }
    material.onBindObservable.add((mesh) => {
      const subMesh = bound;
      bound = undefined;
      // A pool member Babylon draws on its own (`_actAsRegularMesh`, its handedness apart from its source's) binds as
      // itself: an instance carries no bones, morphs or per-mesh text, so it rebinds as a rigid mesh does.
      if (!(mesh instanceof Mesh || mesh instanceof InstancedMesh) || !material.isFrozen) return;
      const effect = material.getEffect();
      if (effect) {
        if (!boundInFull) for (const block of perMeshBlocks) block.bind(effect, material, mesh as Mesh, subMesh);
        for (const block of lightingBlocks) block.bindReceiver(effect, mesh as Mesh);
        if (!boundInFull && waterBlocks.length > 0) {
          // Water Reflection reads the drawn sub-mesh's defines, which every sub-mesh this program draws shares.
          // A loop: a callback over `effect` would allocate its scope for every draw this observer sees.
          let drawn: SubMesh | undefined;
          for (let index = 0; !drawn && index < mesh.subMeshes.length; index++) if (mesh.subMeshes[index]!.effect === effect) drawn = mesh.subMeshes[index];
          for (const block of waterBlocks) block.bind(effect, material, mesh as Mesh, drawn);
        }
        // The Material's record too: one binding point serves every program's record.
        if (record && effect.getUniformBuffersNames().includes(MATERIAL_RECORD_BLOCK)) record.bind(effect);
      }
    });
  };
  bindFrozenDraws(material, record);
  // Custom GLSL keeps its own readiness probe; everything else in Material mode may reuse a byte-identical program
  // compiled for another material, whatever its name. Particle and post-process programs share only under one name:
  // Babylon names their Effect after the material and its build id.
  if (material.mode === NodeMaterialModes.Material && plan.cost.customBlocks === 0) {
    shareCompiledProgram(material, JSON.stringify([options.surfaceVariant ?? null, options.overlay === true, material.shaderLanguage]), () => ownRebuilds > 0);
  } else if ((material.mode === NodeMaterialModes.Particle || material.mode === NodeMaterialModes.PostProcess) && plan.cost.customBlocks === 0) {
    shareNamedProgram(material, JSON.stringify([options.name, material.mode, material.shaderLanguage]), material.mode === NodeMaterialModes.PostProcess);
  }
  try {
    if (plan.operations.some((operation) => operation.nodeType === "input.environmentSample")) {
      const release = retainEnvironmentSample(scene, material);
      material.onDisposeObservable.addOnce(release);
    }
    build();
  } catch (error) {
    buildError =
      error instanceof Error ? error.message : "Material failed to build";
  }
  if (buildError !== null) {
    material.onBuildErrorObservable.remove(errorObserver);
    material.onBuildObservable.remove(buildObserver);
    effectErrorObservable.remove(effectErrors);
    diagnostics.push({
      code: "material.compile.buildFailed",
      message: buildFailureMessage("The Material failed to build", buildError, BUILD_FAILED_ACTION),
      severity: "error",
    });
    settleBuild(diagnostics);
    return fail();
  }

  configureSurface(material);
  noteMaterialBuild(material);

  const loadObservers: Array<() => void> = [];
  let rebuildQueued = false;
  const rebuildWhenReady = (): void => {
    // Particle effects bind every sampler on each draw. A new build id instead makes
    // Babylon swap in a new effect mid-draw and draw the old one without its textures.
    if (disposed || material.mode === NodeMaterialModes.Particle) return;
    // Babylon drops a build() while an earlier one still waits for its blocks' shader code (it only warns): rebuild
    // once that build settles, which clears the flag before notifying.
    if (nodeMaterialBuildInProgress(material)) {
      if (rebuildQueued) return;
      rebuildQueued = true;
      const observer = material.onBuildObservable.addOnce(() => {
        rebuildQueued = false;
        rebuildWhenReady();
      });
      loadObservers.push(() => material.onBuildObservable.remove(observer));
      return;
    }
    const wasFrozen = material.isFrozen;
    if (wasFrozen) material.unfreeze();
    // The census asks whether the rebuild changed the program at all (`sameShaderRebuilds`).
    rebuiltFrom.push(nodeMaterialBuilt(material) ? material.compiledShaders : null);
    ownRebuilds++;
    try {
      build();
      configureSurface(material);
      markCompiledMaterialDirty(material);
    } catch (error) {
      ownRebuilds = 0;
      rebuiltFrom.length = 0;
      // Must not throw into Texture.onLoadObservable / onErrorObservable.
      options.onTextureError?.({
        code: "material.compile.buildFailed",
        message: buildFailureMessage("The Material failed to rebuild after a Texture loaded", error, BUILD_FAILED_ACTION),
        severity: "error",
      });
    } finally {
      if (wasFrozen && !material.isFrozen) material.freeze();
    }
  };
  for (const texture of pendingTextures) {
    if (isGpuTextureSampleReady(texture)) continue;
    if (texture.loadingError) {
      options.onTextureError?.({
        code: "material.missingTexture",
        message: textureErrorMessage(undefined),
        severity: "error",
      });
    }
    const observer = texture.onLoadObservable.addOnce(() => {
      rebuildWhenReady();
    });
    if (observer) {
      loadObservers.push(() => {
        texture.onLoadObservable.remove(observer);
      });
    }
    const errors = gpuTextureErrorObservable(texture);
    if (errors) {
      const errorObserver = errors.addOnce((payload) => {
        options.onTextureError?.({
          code: "material.missingTexture",
          message: textureErrorMessage(payload),
          severity: "error",
        });
      });
      if (errorObserver) {
        loadObservers.push(() => {
          errors.remove(errorObserver);
        });
      }
    }
  }

  attachInstanceParameters(material, instanceParameters);
  const parameters = createMaterialParameterBindings(
    plan,
    graphParameterStore(realized),
    material,
    options.resolveTexture,
  );
  const surface = registerSurfaceVariants(material, plan, options, parameters, (kind) => {
    // A variant that cannot link would never be ready for its pass (outline, capture, shadow, water) while the surface
    // stays bound, so its failure reaches the owner like the surface's own: the owner retires the generation.
    const compiled = kind === "water"
      ? compileMaterialPlan(plan, { ...options, name: `${options.name}:water`, water: true })
      : compileMaterialPlan(plan, { ...options, name: `${options.name}:${kind}`, surfaceVariant: kind });
    if (materialCompileFailed(compiled)) throw new Error(compiled.diagnostics.map((entry) => entry.message).join("; "));
    return { compiled, release: () => compiled.whenReleased() };
  });
  // The NodeMaterial stays quarantined until every owned compile-time pass
  // confirms actual native release; a release failure keeps it alive.
  let released: Promise<void> | null = null;
  const disposeCompiled = () => {
    if (disposed) return;
    disposed = true;
    surface.dispose();
    finishShaderCheck();
    if (buildState === "pending") {
      buildState = "failed";
      settleBuild([{ code: "material.compile.cancelled", message: "Material build was cancelled", severity: "error" }]);
    }
    material.onBuildErrorObservable.remove(errorObserver);
    material.onBuildObservable.remove(buildObserver);
    effectErrorObservable.remove(effectErrors);
    parameters.dispose();
    for (const unsubscribe of loadObservers) unsubscribe();
    detachEngineOwnedTextures(material);
    if (shaderRetirement.releasedConfirmed) {
      material.dispose(false, false);
      released = Promise.resolve();
    } else {
      released = shaderRetirement.whenReleased().then(() => {
        if (!isDisposedNodeMaterial(material, scene)) material.dispose(false, false);
      });
      void released.catch((error: unknown) => {
        console.warn(`[render] Material "${options.name}" is quarantined until actual release: ${String(error)}`);
      });
    }
  };
  const compiled: CompiledMaterial = {
    ok: true,
    material,
    ready,
    get buildState() { return buildState; },
    setParameter: surface.setParameter,
    getParameter: parameters.getParameter,
    resetParameter: surface.resetParameter,
    dispose: disposeCompiled,
    whenReleased: () => {
      disposeCompiled();
      return Promise.all([released, surface.shadowReleased()]).then(() => {});
    },
  };
  if (sharesMaterialGraph(plan)) materialGraphs.set(compiled, {
    plan, options, realized, record, instanceParameters, reportLinkFailure,
    cacheableShadowShape,
    describe,
    dress: (copy, copyRecord) => {
      markDraws(copy);
      if (readsSceneLighting) followLightingDefines(copy);
      bindFrozenDraws(copy, copyRecord);
    },
    configureSurface,
  });
  return compiled;
}

/** What a compiled Material lends the Materials that draw its graph (`copyCompiledMaterial`). */
interface MaterialGraph {
  readonly plan: MaterialBuildPlan;
  readonly options: CompileMaterialOptions;
  readonly realized: ReadonlyMap<string, BlockRealization>;
  readonly record: MaterialRecord | null;
  readonly instanceParameters: ReadonlyArray<InstanceParameter & { value: MaterialParameterValue }>;
  readonly cacheableShadowShape: boolean;
  /** Reports a program of the graph that cannot link to its owner, once. */
  readonly reportLinkFailure: (effect: Effect | null, errors: string) => void;
  /** Gives a Material drawing the graph its metadata and the predicates its blending asks. */
  readonly describe: (material: NodeMaterial) => void;
  /** Marks and observes a copy as the compiler does the Material it built. */
  readonly dress: (copy: NodeMaterial, record: MaterialRecord | null) => void;
  /** Gives a Material drawing the graph the plan's blend, culling and depth state. */
  readonly configureSurface: (material: NodeMaterial) => void;
}
const materialGraphs = new WeakMap<CompiledMaterial, MaterialGraph>();

/**
 * Whether Materials of `plan` that differ only in parameter values can draw one built graph (`copyCompiledMaterial`):
 * a Material-mode plan whose values all sit in its record or in per-instance attributes. A plan past the record's size
 * holds them in its blocks, and a Particle or Post-Process pass takes its shader from the Material itself.
 */
export function sharesMaterialGraph(plan: MaterialBuildPlan): boolean {
  return plan.domain !== "particle" && plan.domain !== "postProcess" && materialRecordHoldsParameters(plan, (operation) => isPerInstanceOperation(plan, operation));
}

/** A root-level parameter marked Per Instance; a decal's box carries only the decal's own instance rows, so there it stays a value. */
function isPerInstanceOperation(plan: MaterialBuildPlan, operation: MaterialOperation): boolean {
  return operation.source.callPath.length === 0 && plan.domain !== "decal" && isPerInstanceParameter(operation.nodeType, operation.properties);
}

interface CopyMaterialOptions {
  name: string;
  resolveTexture?: CompileMaterialOptions["resolveTexture"];
  /** The graph's program failed to link after `ready` accepted it (`CompileMaterialOptions.onLinkError` of its owner). */
  onLinkError?: CompileMaterialOptions["onLinkError"];
  /** Runs once the copy, and every pass variant of it, no longer draws the graph. */
  onReleased?: () => void;
}

/**
 * A Material of its own that draws `source`'s built graph: blocks, shader code and programs are `source`'s, the
 * parameter values, per-instance defaults, render state and pass variants are the copy's, and the values start as the
 * plan's. `source` must outlive its copies; nothing should set its parameters. Null when `source` cannot be shared
 * (`sharesMaterialGraph`).
 */
export function copyCompiledMaterial(source: CompiledMaterial, options: CopyMaterialOptions): CompiledMaterial | null {
  const graph = materialGraphs.get(source);
  if (!graph) return null;
  const { plan, realized } = graph;
  const built = source.material;
  const { scene } = graph.options;
  const material = new MaterialGraphCopy(options.name, scene, built);
  graph.describe(material);
  const record = graph.record?.copy() ?? null;
  if (record) setCopyRecord(material, record);
  // Babylon asks the Material that requests an Effect; the graph's owner tells every copy (`onLinkError`).
  material.onError = (effect, errors) => { graph.reportLinkFailure(effect, errors); };
  if (options.onLinkError) linkFailureOwners.set(material, (errors) => graph.reportLinkFailure(null, errors));
  graph.dress(material, record);
  graph.configureSurface(material);

  let disposed = false;
  let settle: ((errors: readonly MaterialDiagnostic[]) => void) | undefined;
  const ready = source.buildState === "pending"
    ? new Promise<readonly MaterialDiagnostic[]>((resolve) => { settle = resolve; void source.ready.then(resolve); })
    : source.ready;
  materialBuilds.set(material, ready);
  const registerShadowShape = () => { if (graph.cacheableShadowShape && source.buildState === "ready") registerCacheableShadowMaterial(material); };
  registerShadowShape();
  let builtOnce = nodeMaterialBuilt(built);
  const rebuilt = built.onBuildObservable.add(() => {
    graph.configureSurface(material);
    registerShadowShape();
    if (!builtOnce) {
      // Nothing drew before the first build: no mesh has defines to start over, and many copies share the graph.
      builtOnce = true;
      material.onBuildObservable.notifyObservers(material);
      return;
    }
    // A rebuild for a texture that arrived: as Babylon does for the Material it built, the defines of what the copy
    // draws start over.
    for (const mesh of scene.meshes) for (const subMesh of mesh.subMeshes ?? []) {
      if (subMesh.getMaterial() !== material || !subMesh.materialDefines) continue;
      subMesh.materialDefines.markAllAsDirty();
      subMesh.materialDefines.reset();
    }
    markCompiledMaterialDirty(material);
    material.onBuildObservable.notifyObservers(material);
  });

  attachInstanceParameters(material, graph.instanceParameters);
  const recordRead = (operation: MaterialOperation): MaterialRecordReadBlock | null => {
    const block = realized.get(operation.id)?.blocks[0];
    return block instanceof MaterialRecordReadBlock ? block : null;
  };
  const parameters = createMaterialParameterBindings(plan, {
    read: (operation) => recordRead(operation)?.valueIn(material),
    write: (operation, value) => { if (record) recordRead(operation)?.writeTo(record, value); },
    textures: (operation) => (realized.get(operation.id)?.textureSources ?? []).map((source) => material.textureOf(source)),
  }, material, options.resolveTexture);
  const surface = registerSurfaceVariants(material, plan, graph.options, parameters, (kind) => {
    // The pass program's graph is shared too: `source`'s own variant lends it for as long as the copy's draws.
    const lent = kind === "water" ? acquireWaterVariant(built) : acquireAuthoredMaterialVariant(built, kind);
    const compiled = lent && copyCompiledMaterial(lent.compiled, { name: `${options.name}:${kind}`, resolveTexture: options.resolveTexture, onLinkError: options.onLinkError });
    if (!compiled) throw new Error("A copy's pass variant has no graph to draw.");
    return { compiled, release: async () => { await compiled.whenReleased(); await lent.release(); } };
  });

  let released: Promise<void> | undefined;
  const disposeCopy = () => {
    if (disposed) return;
    disposed = true;
    settle?.([{ code: "material.compile.cancelled", message: "Material build was cancelled", severity: "error" }]);
    built.onBuildObservable.remove(rebuilt);
    surface.dispose();
    parameters.dispose();
    if (!isDisposedNodeMaterial(material, scene)) material.dispose(false, false);
    record?.dispose();
    released = surface.drained().then(() => options.onReleased?.());
  };
  // A Material disposed directly (Babylon's own teardown, a mesh disposed with its materials) leaves the graph too.
  material.onDisposeObservable.addOnce(disposeCopy);
  return {
    ok: true,
    material,
    ready,
    get buildState() { return disposed ? "failed" : source.buildState; },
    setParameter: surface.setParameter,
    getParameter: parameters.getParameter,
    resetParameter: surface.resetParameter,
    dispose: disposeCopy,
    whenReleased: () => { disposeCopy(); return released!; },
  };
}

type ParameterBindings = ReturnType<typeof createMaterialParameterBindings>;

/**
 * The pass and water variants of a Surface or Landscape Material (none for any other domain or for a variant itself),
 * made by `make` on first use, shared and counted, and its parameter writes, which reach the variants made.
 */
function registerSurfaceVariants(
  material: NodeMaterial, plan: MaterialBuildPlan, options: Pick<CompileMaterialOptions, "surfaceVariant" | "water" | "overlay">,
  parameters: ParameterBindings, make: (kind: AuthoredVariantKind) => AuthoredMaterialVariant,
) {
  const variants = new Map<AuthoredVariantKind, { made: AuthoredMaterialVariant; references: number }>();
  /** Variants whose last holder let go and which have not confirmed their release. */
  let releasing = 0;
  let noteDrained: (() => void) | undefined;
  let disposed = false;
  let registration: AuthoredVariantRegistration | undefined;
  const auxiliary = options.surfaceVariant !== undefined;
  followReflectiveParameters(material, plan, parameters.getParameter);
  // A water mesh is no glowing object, and a Scene Layer draws no light.
  if (plan.emitLight && !auxiliary && !options.water && !options.overlay) noteEmissiveLightMaterial(material, plan, parameters.getParameter);
  if ((plan.domain === "surface" || plan.domain === "landscape") && !auxiliary) {
    const acquireVariant = (kind: AuthoredVariantKind): AuthoredMaterialVariant => {
      if (disposed) throw new Error("Cannot retain a disposed authored material.");
      let variant = variants.get(kind);
      if (!variant) {
        const made = make(kind);
        for (const operation of plan.operations) if (operation.nodeType.startsWith("param.") && operation.source.callPath.length === 0) {
          const name = String(operation.properties.name ?? "").trim();
          const value = parameters.getParameter(name);
          if (value) made.compiled.setParameter(name, value);
        }
        variant = { made, references: 0 };
        variants.set(kind, variant);
        if (kind === "water") waterVariantBases.set(made.compiled.material, material);
      }
      const retained = variant;
      retained.references++;
      let released = false;
      return { compiled: retained.made.compiled, release: async () => {
        if (released) return; released = true;
        if (--retained.references === 0) {
          if (variants.get(kind) === retained) variants.delete(kind);
          releasing += 1;
          try {
            await retained.made.release();
          } finally {
            releasing -= 1;
            if (variants.size === 0 && releasing === 0) noteDrained?.();
          }
        }
      } };
    };
    const variantRegistration = registration = registerAuthoredVariants(material, (kind) =>
      kind === "objectId" && !picksByVariant(plan, options) ? undefined : acquireVariant(kind));
    if (plan.domain === "surface" && !options.water) waterVariantFactories.set(material, () => acquireVariant("water"));
    // Static opaque surfaces retain Babylon's cheap native/cached path. Water never casts, so a water variant needs none.
    if (!options.water && (!plan.outputFlags.identityWorldPositionOffset || plan.blendMode === "masked"))
      ensureAuthoredShadowDepthWrapper(material);
    // A cutout built only from inputs the shadow refresh observes caches its maps as an opaque caster does.
    if (!options.water && !options.overlay && hasStaticShadowCutout(plan)) registerStaticShadowCutout(material);
    // Any other one on the mesh's own shape redraws only where its casters stand (`ShadowMapRefresh.trackCascades`).
    else if (!options.water && !options.overlay && hasInPlaceShadowCutout(plan)) registerInPlaceShadowCutout(material);
    material.onDisposeObservable.addOnce(() => {
      waterVariantFactories.delete(material);
      variantRegistration.unregister();
    });
  }
  return {
    setParameter: (name: string, value: MaterialParameterValue): boolean => {
      if (!parameters.setParameter(name, value)) return false;
      refreshReflection(material);
      refreshEmissiveLight(material);
      for (const { made } of variants.values()) made.compiled.setParameter(name, value);
      return true;
    },
    resetParameter: (name: string): boolean => {
      if (!parameters.resetParameter(name)) return false;
      refreshReflection(material);
      refreshEmissiveLight(material);
      const value = parameters.getParameter(name);
      if (value) for (const { made } of variants.values()) made.compiled.setParameter(name, value);
      return true;
    },
    dispose: () => {
      disposed = true;
      waterVariantFactories.delete(material);
      // A water mesh still holding this generation's water variant (its library entry retired without a successor)
      // falls back as a mesh holding the retired generation does; its holder's release finds the variant disposed.
      variants.get("water")?.made.compiled.dispose();
      registration?.unregister();
    },
    shadowReleased: () => registration?.shadowReleased() ?? Promise.resolve(),
    /** Settles once no pass holds a variant and each has confirmed its release. Call after `dispose`. */
    drained: () => variants.size === 0 && releasing === 0 ? Promise.resolve() : new Promise<void>((resolve) => { noteDrained = resolve; }),
  };
}

/** Live materials on each program keep its entry; the last one to dispose drops it. */
/** `shaders` is the registry's key, which every user refers to rather than holding a copy of its own code. */
type SharedProgram = { buildId: number; shaders: string; users: Set<NodeMaterial> };
/** Per Engine, per key, the programs by their generated code. */
const sharedPrograms = new WeakMap<AbstractEngine, Map<string, Map<string, SharedProgram>>>();
const sharedProgramForgetters = new WeakMap<NodeMaterial, () => void>();

/** Drop the program a material shares from the registry, so no later compile adopts its build id. */
function forgetSharedProgram(material: NodeMaterial): void {
  sharedProgramForgetters.get(material)?.();
}

function freshBuildId(): number {
  // Babylon's own build-id source, so an assigned id can never collide.
  return (NodeMaterial as unknown as { _BuildIdGenerator: number })._BuildIdGenerator++;
}

/**
 * Babylon keys a NodeMaterial effect by build id, so each build compiles and links its own GPU program even when the
 * generated code is identical, as it is for every Material of one graph shape and values (the compiler names its blocks
 * by plan position, never by Material), their Instances and per-component parameter copies. After its first build, a
 * material adopts the build id of a live build under the same key whose generated vertex and fragment code is
 * byte-identical: the engine's effect cache then returns the already compiled program and only uniforms and textures
 * differ. Source equality is the test, so a changed graph or a texture-dependent variant never reuses a mismatched
 * program.
 */
export function shareCompiledProgram(material: NodeMaterial, key: string, ownRebuild: () => boolean = () => false): void {
  const engine = material.getScene().getEngine();
  let byKey = sharedPrograms.get(engine);
  if (!byKey) sharedPrograms.set(engine, (byKey = new Map()));
  let programs = byKey.get(key);
  if (!programs) byKey.set(key, (programs = new Map()));
  const registry = programs;
  /** The code this material's program is registered under. */
  let registered: string | undefined;
  const leave = () => {
    if (registered === undefined) return;
    const known = registry.get(registered);
    if (known?.users.delete(material) && known.users.size === 0) registry.delete(registered);
    registered = undefined;
  };
  // The program failed to link: the Engine hands a later requester that Effect without an error to report.
  sharedProgramForgetters.set(material, () => {
    if (registered !== undefined && registry.get(registered)?.users.has(material)) registry.delete(registered);
  });
  let adopted: number | undefined;
  let firstBuild = true;
  // First observer: later observers (shadow/cluster policies) record the final id.
  material.onBuildObservable.add(() => {
    // A rebuild that kept an adopted id may no longer match that program.
    if (adopted !== undefined && material.buildId === adopted) material.buildId = freshBuildId();
    adopted = undefined;
    const shaders = material.compiledShaders;
    // The compiler's own rebuild (a texture arriving) whose code did not change keeps the program it had: Babylon gave
    // the build a new id, which would link the same program again. Any other rebuild keeps its new id.
    const kept = !firstBuild && ownRebuild() && registered === shaders ? registry.get(registered) : undefined;
    if (kept?.users.has(material)) {
      material.buildId = adopted = kept.buildId;
      return;
    }
    leave();
    const known = registry.get(shaders);
    // Only the compiler's own first build adopts another material's program: a rebuild whose code changed keeps its
    // new id, so policies that trust a compiled build id see the change.
    if (firstBuild && known) {
      firstBuild = false;
      material.buildId = adopted = known.buildId;
      known.users.add(material);
      registered = known.shaders;
      noteAdoptedProgram(engine);
      return;
    }
    firstBuild = false;
    registry.set(shaders, { buildId: material.buildId, shaders, users: new Set([material]) });
    registered = shaders;
  }, undefined, true);
  material.onDisposeObservable.addOnce(leave);
}

/** Particle and post-process programs an Engine remembers for adoption (`shareNamedProgram`), least recently used first out. */
export const NAMED_PROGRAM_CACHE_SIZE = 256;
/** A remembered program: its generated code, the equality check behind its digest, and its build id. */
type NamedProgram = { shaders: string; buildId: number };
/** Per Engine, named programs by key and digest of their generated code, least recently used first. */
const namedPrograms = new WeakMap<AbstractEngine, Map<string, NamedProgram>>();

/**
 * A particle or post-process NodeMaterial names its Effect after the material and its build id (`name + buildId`,
 * plus `"_" + blendMode` for particles), and the Engine's Effect cache keys on that name, so every build compiles its
 * own program even when its code is the same: each emitter's instance of one particle Material, and each world graph
 * build's pass of a post-process stack entry (every build acquires the Material anew), which linked one more program
 * at every settings change and restore. Adopt the id an earlier build under the same key and byte-identical code
 * took, so they share one Effect. Ids outlive their materials: a later build or Play then names the Effect the Play
 * keep (`keepPlayEffects`) or a live pass still holds. The Engine remembers the last `NAMED_PROGRAM_CACHE_SIZE`
 * programs, keyed by a digest of their code and checked against the code itself, so a digest collision adopts
 * nothing; forgetting one only means a later build compiles its own program (no Effect is disposed: they belong to the
 * Engine's cache and the materials using them). Particle Materials adopt at their first build only (they never
 * rebuild); a post-process Material adopts at every build (`everyBuild`), its own texture-driven rebuilds included, as
 * its owner (`AuthoredPostProcessTask`) makes a new pass for each build. Sharing a pass's source name is safe:
 * `OwnedPostProcess` removes a source with the last live pass that registered it, not the first to retire, and a
 * retired pass's Babylon apply callback (which deletes its build's sources after a rebuild) never runs again.
 */
function shareNamedProgram(material: NodeMaterial, key: string, everyBuild: boolean): void {
  const engine = material.getScene().getEngine();
  let programs = namedPrograms.get(engine);
  if (!programs) namedPrograms.set(engine, (programs = new Map()));
  const registry = programs;
  let entry: string | undefined;
  sharedProgramForgetters.set(material, () => {
    if (entry !== undefined && registry.get(entry)?.buildId === material.buildId) registry.delete(entry);
  });
  let adopted: number | undefined;
  let firstBuild = true;
  material.onBuildObservable.add(() => {
    if (adopted !== undefined && material.buildId === adopted) material.buildId = freshBuildId();
    adopted = undefined;
    if (!firstBuild && !everyBuild) {
      entry = undefined;
      return;
    }
    firstBuild = false;
    const shaders = material.compiledShaders;
    entry = `${key}#${fnv1a(shaders)}`;
    const known = registry.get(entry);
    registry.delete(entry);
    if (known?.shaders === shaders) {
      registry.set(entry, known);
      material.buildId = adopted = known.buildId;
      noteAdoptedProgram(engine);
      return;
    }
    // Unknown code, or other code under the same digest: this build's program takes the slot.
    registry.set(entry, { shaders, buildId: material.buildId });
    if (registry.size > NAMED_PROGRAM_CACHE_SIZE) registry.delete(registry.keys().next().value!);
  }, undefined, true);
}

/** Drop ResourceCache textures so NodeMaterial.dispose cannot free engine-owned GPU wrappers. */
function detachEngineOwnedTextures(material: NodeMaterial): void {
  for (const block of material.attachedBlocks) {
    // A connected sample's getter forwards its ImageSourceBlock's texture (a cube sample's always its source's), while
    // its setter addresses separate, possibly uninitialized storage. Clear the
    // source owner instead so Babylon never scans materials with an undefined texture.
    if ((block instanceof TextureBlock && block.hasImageSource) || block instanceof CubeTextureSampleBlock) continue;
    const textured = block as { texture?: Texture | null };
    if (!textured.texture || !isEngineOwnedGpuTexture(textured.texture)) {
      continue;
    }
    textured.texture = null;
  }
}

type GpuTextureErrorObservable = {
  addOnce: (callback: (payload: unknown) => void) => unknown;
  remove: (observer: unknown) => void;
};

function gpuTextureErrorObservable(
  texture: Texture,
): GpuTextureErrorObservable | null {
  const host = texture as Texture & {
    onErrorObservable?: GpuTextureErrorObservable | null;
  };
  return host.onErrorObservable ?? null;
}

/** What to do about a failed build whose cause the engine names. */
const BUILD_FAILED_ACTION = "Fix the node it names, or reopen the Material.";

/** A build failure as a message names it: what failed, the engine's reason when it gives one, and what to do. */
function buildFailureMessage(what: string, cause: unknown, action: string): string {
  const reason = (cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "").trim().replace(/\.$/, "");
  return reason ? `${what}: ${reason}. ${action}` : `${what}. ${action}`;
}

function textureErrorMessage(payload: unknown): string {
  if (typeof payload === "string" && payload.trim().length > 0) {
    return `A Texture of the Material failed to load: ${payload.trim()}. Reimport it, or choose another Texture.`;
  }
  if (payload && typeof payload === "object" && "message" in payload) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return `A Texture of the Material failed to load: ${message.trim()}. Reimport it, or choose another Texture.`;
    }
  }
  return "A Texture of the Material failed to load. Reimport it, or choose another Texture.";
}

/** Whether a NodeMaterial's last build succeeded, so reading its `compiledShaders` does not build it again. */
function nodeMaterialBuilt(material: NodeMaterial): boolean {
  return (material as unknown as { _buildWasSuccessful?: boolean })._buildWasSuccessful === true;
}

/** Whether a NodeMaterial's build still waits for its blocks' shader code; Babylon ignores another build() until then. */
function nodeMaterialBuildInProgress(material: NodeMaterial): boolean {
  return (material as unknown as { _buildIsInProgress?: boolean })._buildIsInProgress === true;
}

interface PlanIndex {
  operations: ReadonlyMap<string, MaterialOperation>;
  /** The bindings of each texture's source, one for each way it is read. */
  textures: ReadonlyMap<string, readonly MaterialBuildPlan["textures"][number][]>;
}
/** Plans are shared and never changed, so each is indexed once for every compile of it. */
const planIndices = new WeakMap<MaterialBuildPlan, PlanIndex>();

function planIndex(plan: MaterialBuildPlan): PlanIndex {
  let index = planIndices.get(plan);
  if (index) return index;
  const operations = new Map<string, MaterialOperation>();
  for (const operation of plan.operations) if (!operations.has(operation.id)) operations.set(operation.id, operation);
  const textures = new Map<string, MaterialBuildPlan["textures"][number][]>();
  for (const binding of plan.textures) textures.set(binding.operationId, [...textures.get(binding.operationId) ?? [], binding]);
  planIndices.set(plan, (index = { operations, textures }));
  return index;
}


/** Blend modes that draw over the scene by their opacity (the coverage passes read it as translucent ones do). */
function blendsOverScene(mode: MaterialBuildPlan["blendMode"]): boolean {
  return mode === "translucent" || mode === "additive" || mode === "multiply";
}

/** The alpha mode a Decal Material draws with; Opaque and Masked write their colour (Masked after its discard). */
export function decalAlphaMode(mode: MaterialBuildPlan["blendMode"]): number {
  switch (mode) {
    case "translucent": return Constants.ALPHA_COMBINE;
    case "additive": return Constants.ALPHA_ADD;
    case "multiply": return Constants.ALPHA_MULTIPLY;
    default: return Constants.ALPHA_DISABLE;
  }
}

/** Map authored blend / two-sided onto Babylon after `material.build()`. */
function applyAuthoredSurfaceBlend(
  material: NodeMaterial,
  plan: MaterialBuildPlan,
): void {
  if (plan.domain === "text" || plan.domain === "ui") {
    material.backFaceCulling = false;
    material.alphaMode = plan.blendMode === "additive" ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
    material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    material.needDepthPrePass = false;
    return;
  }
  if (plan.domain === "postProcess" || plan.domain === "particle") {
    return;
  }
  if (plan.domain === "decal") {
    // The decal pass draws every Decal Material after the opaque surfaces, culls the box's front faces itself and
    // blends by the Material's alpha mode. Alpha blending (not the blend mode) keeps Screen-Space Shadows out of its
    // lighting, so every blend mode compiles the same lighting defines.
    material.backFaceCulling = true;
    material.needDepthPrePass = false;
    material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    material.alphaMode = decalAlphaMode(plan.blendMode);
    return;
  }
  material.backFaceCulling = plan.twoSided !== true;
  material.alphaMode = plan.blendMode === "additive" ? Constants.ALPHA_ADD : plan.blendMode === "multiply" ? Constants.ALPHA_MULTIPLY : Constants.ALPHA_COMBINE;
  material.needDepthPrePass = false;
  switch (plan.blendMode) {
    case "masked":
      material.transparencyMode = Material.MATERIAL_ALPHATEST;
      return;
    case "translucent":
    case "additive":
    case "multiply":
      material.transparencyMode = Material.MATERIAL_ALPHABLEND;
      material.needDepthPrePass = true;
      return;
    default:
      material.transparencyMode = Material.MATERIAL_OPAQUE;
  }
}

/**
 * A Scene Layer Material (`overlay`) of the surface domain with an Opaque or Masked blend mode draws a 3D visual
 * (`isLayerDepthVisual`: a MeshComponent's primitive or model, Text3D) as the world draws it: in its rendering group's
 * opaque or alpha-tested list, so the draw writes depth and 3D meshes in the layer occlude each other, as in the editor's
 * Scene Layer tab. Every other mesh it draws (2D layer content) keeps the blended list and its Z-Order sort. A mesh that
 * fades (`visibility`, vertex alpha, or an actor's Opacity through `overlay-visual-style.ts`) still blends. Installed
 * once, outside the surface setup a rebuild repeats, so the overlay style's wrapper around it stays.
 */
export function drawsLayer3DWithDepth(material: Material, plan: Pick<MaterialBuildPlan, "domain" | "blendMode">): void {
  if (plan.domain !== "surface" || (plan.blendMode !== "opaque" && plan.blendMode !== "masked")) return;
  const masked = plan.blendMode === "masked";
  const blends = material.needAlphaBlendingForMesh.bind(material);
  const tests = material.needAlphaTestingForMesh.bind(material);
  material.needAlphaBlendingForMesh = (mesh) => isLayerDepthVisual(mesh) ? mesh.visibility < 1 || mesh.hasVertexAlpha : blends(mesh);
  material.needAlphaTestingForMesh = (mesh) => isLayerDepthVisual(mesh) ? masked && !material.needAlphaBlendingForMesh(mesh) : tests(mesh);
}

const neutralParamTextures = new WeakMap<AbstractEngine, RawTexture>();

/**
 * Shared Engine-owned 1×1 white fallback for an unset Texture Parameter (`whiteCube` for a Cube Texture Parameter): ensures bound and unbound texture
 * parameter instances compile to one GPU program and assigning a texture at runtime triggers no shader recompile.
 */
function neutralParamTexture(engine: AbstractEngine): RawTexture {
  let texture = neutralParamTextures.get(engine);
  if (!texture || isDisposedGpuTexture(texture)) {
    texture = RawTexture.CreateRGBATexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      engine,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
      undefined,
      undefined,
      // As the colors most parameters hold are uploaded. White is white either way.
      true,
    );
    texture.name = "haptic:neutralParamTexture";
    neutralParamTextures.set(engine, texture);
    const owned = texture;
    engine.onDisposeObservable.addOnce(() => {
      if (neutralParamTextures.get(engine) === owned) neutralParamTextures.delete(engine);
      if (!isDisposedGpuTexture(owned)) owned.dispose();
    });
  }
  return texture;
}

/** Gives a texture's source its textures. */
function bindTexture(
  operation: MaterialOperation,
  plan: MaterialBuildPlan,
  realization: BlockRealization,
  options: CompileMaterialOptions,
  diagnostics: MaterialDiagnostic[],
  pendingTextures: Set<Texture>,
): boolean {
  const bindings = planIndex(plan).textures.get(operation.id);
  for (const [index, source] of (realization.textureSources ?? []).entries()) {
    const binding = bindings?.[index];
    if (!binding) {
      const engine = options.scene.getEngine();
      if (isMaterialTextureParameter(operation.nodeType))
        source.texture = materialNodeTakesCubeTexture(operation.nodeType) ? whiteCube(engine) as Texture : neutralParamTexture(engine);
      continue;
    }
    const texture = options.resolveTexture?.(binding.textureGuid, binding.read) ?? null;
    if (!texture || isDisposedGpuTexture(texture) || texture.isCube !== (binding.read === "cube")) {
      diagnostics.push({
        code: "material.missingTexture",
        message: `The Texture on "${operationTitle(operation)}" could not be loaded. Reimport it, or choose another Texture.`,
        severity: "error",
        nodeId: anchorNodeId(operation),
      });
      return false;
    }
    source.texture = texture;
    if (!isGpuTextureSampleReady(texture)) pendingTextures.add(texture);
  }
  return true;
}

/**
 * Emitters own blend. Under Babylon's MULTIPLY particle effect a transparent texel must
 * leave the destination unchanged, so the colour passes through Babylon's
 * `ParticleBlendMultiplyBlock` (`rgb·a + (1 − a)`); outside BLENDMULTIPLYMODE it is a
 * pass-through, so the other blend modes are unaffected.
 */
function connectParticleBlend(
  name: string,
  created: NodeMaterialBlock[],
  color: NodeMaterialConnectionPoint,
  target: NodeMaterialConnectionPoint,
): void {
  const blend = new ParticleBlendMultiplyBlock(`${name}_particleBlend`);
  const alpha = new ColorSplitterBlock(`${name}_particleAlpha`);
  const one = createConstantBlock(`${name}_particleAlphaColor`, "float", [1]);
  created.push(blend, alpha, one);
  color.connectTo(blend.color);
  color.connectTo(alpha.rgba);
  alpha.a.connectTo(blend.alphaTexture);
  one.output.connectTo(blend.alphaColor);
  blend.blendColor.connectTo(target);
}

function collectOperationIds(plan: MaterialBuildPlan, roots: readonly (MaterialOperand | null | undefined)[]): Set<string> {
  const ids = new Set<string>();
  const { operations } = planIndex(plan);
  const visit = (operand: MaterialOperand | null | undefined): void => {
    if (!operand || operand.kind !== "operation") return;
    if (ids.has(operand.operationId)) return;
    ids.add(operand.operationId);
    const operation = operations.get(operand.operationId);
    if (!operation) return;
    for (const input of Object.values(operation.inputs)) {
      visit(input);
    }
  };
  for (const root of roots) visit(root);
  return ids;
}

/**
 * Nodes one set of blocks serves both stages of: uniforms, constants and textures, the values a mesh holds per vertex
 * (interpolated either way), and the water blocks that build themselves in each stage. World Position is among them: it
 * is the position before World Position Offset, which only the vertex stage has.
 */
const SAME_IN_BOTH_STAGES: ReadonlySet<string> = new Set([
  "input.time", "input.uv", "input.vertexColor", "input.vertexPosition", "input.vertexNormal", "input.objectPosition", "input.objectPivot", "input.cameraPosition",
  "input.worldPosition", "landscape.height", "landscape.layers", "input.waterWaves", "input.waterSurface", MATERIAL_GLOBAL_PARAMETER_NODE_TYPE,
]);
function readsAlikeInBothStages(nodeType: string): boolean {
  return nodeType.startsWith("const.") || nodeType.startsWith("param.") || SAME_IN_BOTH_STAGES.has(nodeType);
}

/**
 * Add an authored world-space vec3 to the plumbed world position, then keep w.
 * Clip and PBR read the updated plumbing tap; graph World Position nodes that
 * already compiled still see the pre-offset position.
 */
function applyWorldPositionOffset(
  name: string,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
  offset: NodeMaterialConnectionPoint,
): void {
  if (!plumbing.worldPosition) return;
  const split = new VectorSplitterBlock(`${name}_worldPosSplit`);
  plumbing.worldPosition.connectTo(split.xyzw);
  const add = new AddBlock(`${name}_worldPosOffset`);
  split.xyzOut.connectTo(add.left);
  offset.connectTo(add.right);
  const merge = new VectorMergerBlock(`${name}_worldPosDisplaced`);
  add.output.connectTo(merge.xyzIn);
  split.w.connectTo(merge.w);
  created.push(split, add, merge);
  plumbing.worldPosition = merge.xyzw;
}

/**
 * A post-process material still needs a vertex program: Babylon draws a
 * fullscreen quad from the `position2d` attribute, and the screen UV is that
 * position remapped from clip space into 0..1.
 */
function createPostProcessPlumbing(
  name: string,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
): NodeMaterialBlock[] {
  const position = new InputBlock(
    `${name}_position2d`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Vector2,
  );
  position.setAsAttribute("position2d");

  const one = new InputBlock(
    `${name}_one`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Float,
  );
  one.isConstant = true;
  one.value = 1;

  const merger = new VectorMergerBlock(`${name}_position3d`);
  position.output.connectTo(merger.xyIn);
  one.output.connectTo(merger.w);

  const vertexOutput = new VertexOutputBlock(`${name}_vertexOutput`);
  merger.xyzw.connectTo(vertexOutput.vector);

  // The pass's screen UV runs 0 to 1 from the top left, as every engine UV: (x + 1) / 2 and (1 − y) / 2.
  const fromBottom = new RemapBlock(`${name}_screenUvFromBottom`);
  position.output.connectTo(fromBottom.input);
  const rows = new VectorSplitterBlock(`${name}_screenRow`);
  fromBottom.output.connectTo(rows.xyIn);
  const fromTop = new OneMinusBlock(`${name}_screenRowTurned`);
  rows.y.connectTo(fromTop.input);
  const screenUv = new VectorMergerBlock(`${name}_screenUv`);
  rows.x.connectTo(screenUv.x);
  fromTop.output.connectTo(screenUv.y);

  created.push(position, one, merger, vertexOutput, fromBottom, rows, fromTop, screenUv);
  plumbing.screenUv = screenUv.xyOut;
  return [vertexOutput];
}

// ImageProcessingBlock normally expects display-space input and skips processing
// when no effects are enabled. Our lit and unlit surface colors are linear, so
// they still need the standard gamma conversion in that case, just like
// Babylon's PBR final output. Under a Scene Linear display stage
// (IMAGEPROCESSINGPOSTPROCESS) they stay linear for that stage to encode.
/** Image processing of a linear surface colour, encoded for display even where the Scene's processing is off. */
export class LinearSurfaceImageProcessingBlock extends ImageProcessingBlock {
  override getClassName(): string {
    return "LinearSurfaceImageProcessingBlock";
  }

  override prepareDefines(
    defines: NodeMaterialDefines,
    material: NodeMaterial,
  ): void {
    super.prepareDefines(defines, material);
    if (!defines.IMAGEPROCESSINGPOSTPROCESS) defines.IMAGEPROCESSING = true;
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    const before = state.compilationString;
    super._buildBlock(state);
    const color = this.output.associatedVariableName;
    state.compilationString = before + checkedShader(state.compilationString.slice(before.length), "image processing of a surface")
      .replace(`applyImageProcessing(${color})`, `applyImageProcessing(${encodableColor(color)})`).value;
    return this;
  }
}

RegisterClass(
  "BABYLON.LinearSurfaceImageProcessingBlock",
  LinearSurfaceImageProcessingBlock,
);

// Particle and Text outputs write display color: Particle Color and glyph span
// colors are display-space (a Text or Particle graph's own linear colour is encoded first, `ColorEncodingBlock`), and Display
// Space shows the output unchanged. Like
// Babylon's own particle and Standard shaders, they decode to linear when a
// Scene Linear display stage (applyByPostProcess) encodes the frame once.
class DisplayFragmentOutputBlock extends FragmentOutputBlock {
  override getClassName(): string {
    return "DisplayFragmentOutputBlock";
  }

  override prepareDefines(
    defines: NodeMaterialDefines,
    material: NodeMaterial,
  ): void {
    this.convertToLinearSpace = material.imageProcessingConfiguration.applyByPostProcess;
    super.prepareDefines(defines, material);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitSceneColorLimit(state);
    return this;
  }
}

RegisterClass(
  "BABYLON.DisplayFragmentOutputBlock",
  DisplayFragmentOutputBlock,
);

// User Interface colour is linear, as a Color node's or an unlit surface's is: encoded for display here (as a Scene
// Layer's unlit surface encodes it, plain `toGammaSpace`, no image processing), except under a Scene Linear display
// stage (applyByPostProcess), which encodes the frame once. Scene Layer Scenes never have that stage; the editor's Scene
// Layer tab and the Material preview may.
class UserInterfaceFragmentOutputBlock extends FragmentOutputBlock {
  override getClassName(): string {
    return "UserInterfaceFragmentOutputBlock";
  }

  override prepareDefines(
    defines: NodeMaterialDefines,
    material: NodeMaterial,
  ): void {
    this.convertToLinearSpace = false;
    this.convertToGammaSpace = !material.imageProcessingConfiguration.applyByPostProcess;
    super.prepareDefines(defines, material);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    const start = state.compilationString.length;
    super._buildBlock(state);
    encodeOutputFromZero(state, start);
    return this;
  }
}

RegisterClass(
  "BABYLON.UserInterfaceFragmentOutputBlock",
  UserInterfaceFragmentOutputBlock,
);

/**
 * Wire the authored surface channels into either the PBR shading block or a
 * direct fragment write for unlit materials.
 */
/** The Portal Output: the view through the portal, shifted by Offset and lit by Emissive; Translucent blends it by Mask. */
function attachPortalView(
  plan: MaterialBuildPlan,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
  outputPoint: (pinId: string, name: string, asColor: boolean) => NodeMaterialConnectionPoint | null,
): NodeMaterialBlock {
  const fragment = new GeometrySurfaceOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`);
  connectGeometrySurfaceOutput(fragment, plumbing, null, created);
  const view = new PortalViewBlock(`${MATERIAL_BLOCK_PREFIX}_portalView`);
  created.push(fragment, view);
  plumbing.portalPoint!.connectTo(view.point);
  plumbing.uv!.connectTo(view.uv);
  // An unwired zero costs nothing and leaves the picture bit for bit.
  const wired = (pin: string) => {
    const operand = plan.outputs[pin];
    return !!operand && !(operand.kind === "constant" && operand.value.every((value) => value === 0));
  };
  if (wired("offset")) outputPoint("offset", `${MATERIAL_BLOCK_PREFIX}_offset`, false)?.connectTo(view.offset);
  if (wired("emissive")) outputPoint("emissive", `${MATERIAL_BLOCK_PREFIX}_emissive`, true)?.connectTo(view.emissive);
  view.color.connectTo(fragment.rgb);
  if (blendsOverScene(plan.blendMode)) {
    // A mask often runs past 0 and 1 (a distance, a sum), which a float target would blend by as it is.
    const coverage = new ClampBlock(`${MATERIAL_BLOCK_PREFIX}_portalMask`);
    created.push(coverage);
    outputPoint("mask", `${MATERIAL_BLOCK_PREFIX}_opacity`, false)?.connectTo(coverage.value);
    coverage.output.connectTo(fragment.a);
  }
  return fragment;
}

/**
 * Whether the `objectId` variant reproduces a surface's alpha. Water raises a translucent Material's coverage from its
 * shaded colour, and a Scene Layer's Multiply writes its factor's alpha: the pick pass draws those Materials themselves.
 */
function picksByVariant(plan: MaterialBuildPlan, options: Pick<CompileMaterialOptions, "water" | "overlay">): boolean {
  return !(options.water && plan.blendMode === "translucent") && !(options.overlay && plan.blendMode === "multiply");
}

/**
 * The pick pass's output (`gpu-object-id-picker.ts`): the object id Babylon's fragment output writes where the surface's
 * alpha passes 0.4, with the alpha `attachSurfaceShading` gives it and no colour, so no texture, light or fog that only
 * colours it. A tap then compiles a fraction of the Material's program, and Materials alike in shape share one.
 */
function attachObjectIdOutput(
  plan: MaterialBuildPlan,
  options: Pick<CompileMaterialOptions, "overlay">,
  created: NodeMaterialBlock[],
  outputPoint: (pinId: string, name: string, asColor: boolean) => NodeMaterialConnectionPoint | null,
): NodeMaterialBlock {
  const fragment = new FragmentOutputBlock(`${MATERIAL_BLOCK_PREFIX}_objectId`);
  const color = createConstantBlock(`${MATERIAL_BLOCK_PREFIX}_objectIdColor`, "vec3", [0, 0, 0], true);
  color.output.connectTo(fragment.rgb);
  created.push(fragment, color);
  // A Multiply surface writes its factor with alpha 1 (`MultiplyBlendFactorBlock`).
  const opacity = options.overlay || blendsOverScene(plan.blendMode) && plan.blendMode !== "multiply"
    ? outputPoint("opacity", `${MATERIAL_BLOCK_PREFIX}_opacity`, false)
    : null;
  if (options.overlay && plan.shadingModel === "unlit") {
    const style = new OverlayStyleBlock(`${MATERIAL_BLOCK_PREFIX}_overlayStyle`);
    created.push(style);
    if (opacity) {
      const alpha = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayAlpha`);
      opacity.connectTo(alpha.left); style.alpha.connectTo(alpha.right); alpha.output.connectTo(fragment.a);
      created.push(alpha);
    } else style.alpha.connectTo(fragment.a);
  } else opacity?.connectTo(fragment.a);
  return fragment;
}

function attachSurfaceShading(
  plan: MaterialBuildPlan,
  options: CompileMaterialOptions,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
  outputPoint: (
    pinId: string,
    name: string,
    asColor: boolean,
  ) => NodeMaterialConnectionPoint | null,
): NodeMaterialBlock {
  const fragment = new GeometrySurfaceOutputBlock(`${MATERIAL_BLOCK_PREFIX}_fragment`);
  connectGeometrySurfaceOutput(fragment, plumbing, outputPoint("normal", `${MATERIAL_BLOCK_PREFIX}_geometryNormal`, false), created);
  created.push(fragment);

  const baseColor = outputPoint("baseColor", `${MATERIAL_BLOCK_PREFIX}_baseColor`, true);
  const emissionOperand = plan.outputs.emissive;
  // The compile-time choices from Material Output literals are the plan's flags (`MaterialOutputFlags`): the literals
  // themselves are hoisted into the record.
  const hasEmission = emissionOperand && !plan.outputFlags.emissiveZero;
  const emissive = hasEmission
    ? outputPoint("emissive", `${MATERIAL_BLOCK_PREFIX}_emissive`, true)
    : null;
  const addColor = (
    left: NodeMaterialConnectionPoint,
    right: NodeMaterialConnectionPoint,
    suffix: string,
  ) => {
    const add = new AddBlock(`${MATERIAL_BLOCK_PREFIX}_${suffix}`);
    created.push(add);
    left.connectTo(add.left);
    right.connectTo(add.right);
    return add.output;
  };
  // A world Multiply surface writes its factor (`writeMultiplyFactor`); a Scene Layer's writes its layer's
  // (`LayerMultiplyBlock`, below).
  const multiply = plan.blendMode === "multiply" && !options.overlay;
  // The scene's fog, by the one rule every surface fogs by (`SceneFogBlock`); a Multiply factor fades toward 1.
  const applyFog = (color: NodeMaterialConnectionPoint) => {
    if (options.overlay || !plumbing.worldPosition || !plumbing.view) return color;
    const fog = new SceneFogBlock(`${MATERIAL_BLOCK_PREFIX}_fog`);
    fog.toward = fogTarget(plan.blendMode);
    color.connectTo(fog.input);
    plumbing.worldPosition.connectTo(fog.worldPosition);
    plumbing.view.connectTo(fog.view);
    created.push(fog);
    return fog.output;
  };
  // Built-in water's coverage raise for a translucent Material on water, before the fog (`WaterCoverageBlock`): water
  // variants only.
  const covered = (color: NodeMaterialConnectionPoint, alpha: NodeMaterialConnectionPoint) => {
    if (options.overlay || !options.water || plan.domain !== "surface" || plan.blendMode !== "translucent") return { color, alpha };
    const coverage = new WaterCoverageBlock(`${MATERIAL_BLOCK_PREFIX}_waterCoverage`);
    created.push(coverage);
    color.connectTo(coverage.color);
    alpha.connectTo(coverage.alpha);
    return { color: coverage.rgb, alpha: coverage.a };
  };

  // Opacity, where the surface draws by it: a blending mode, or a Scene Layer's (which binds its own opacity). An Opaque
  // or Masked world surface draws unblended, so an alpha would reach the target as it is (a Masked one clips by Opacity
  // in its `CoverageClipBlock`, which writes its own coverage alpha).
  const opacity = options.overlay || blendsOverScene(plan.blendMode)
    ? outputPoint("opacity", `${MATERIAL_BLOCK_PREFIX}_opacity`, false)
    : null;
  // A Multiply surface writes its factor, encoded for display alone, and alpha 1 (`MultiplyBlendFactorBlock`).
  const writeShown = (color: NodeMaterialConnectionPoint, alpha: NodeMaterialConnectionPoint | null) => {
    if (!multiply) {
      writeLinearSurfaceColor(color, fragment, MATERIAL_BLOCK_PREFIX, created);
      alpha?.connectTo(fragment.a);
      return;
    }
    writeMultiplyFactor(color, alpha, fragment, MATERIAL_BLOCK_PREFIX, created);
  };

  if (plan.shadingModel === "unlit") {
    // Screen overlays draw after the Display Color stage, so they always
    // encode for display themselves.
    fragment.convertToGammaSpace = options.overlay === true;
    const color =
      baseColor && emissive
        ? addColor(baseColor, emissive, "unlitEmission")
        : (baseColor ?? emissive);
    if (options.overlay && plan.blendMode === "multiply") {
      // The colour × the style's tint, by Opacity × the style's alpha, as the layer's Multiply: a linear factor the
      // output encodes for display, as it does every overlay colour.
      const style = new OverlayStyleBlock(`${MATERIAL_BLOCK_PREFIX}_overlayStyle`);
      const layer = new LayerMultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_layerMultiply`);
      created.push(style, layer);
      if (color) {
        const tint = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayColor`);
        color.connectTo(tint.left); style.linearRgb.connectTo(tint.right); tint.output.connectTo(layer.color);
        created.push(tint);
      } else style.linearRgb.connectTo(layer.color);
      if (opacity) {
        const alpha = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayAlpha`);
        opacity.connectTo(alpha.left); style.alpha.connectTo(alpha.right); alpha.output.connectTo(layer.alpha);
        created.push(alpha);
      } else style.alpha.connectTo(layer.alpha);
      layer.rgba.connectTo(fragment.rgba);
    } else if (options.overlay) {
      const style = new OverlayStyleBlock(`${MATERIAL_BLOCK_PREFIX}_overlayStyle`);
      created.push(style);
      if (color) {
        const tint = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayColor`);
        color.connectTo(tint.left); style.linearRgb.connectTo(tint.right); tint.output.connectTo(fragment.rgb);
        created.push(tint);
      }
      if (opacity) {
        const alpha = new MultiplyBlock(`${MATERIAL_BLOCK_PREFIX}_overlayAlpha`);
        opacity.connectTo(alpha.left); style.alpha.connectTo(alpha.right); alpha.output.connectTo(fragment.a);
        created.push(alpha);
      } else style.alpha.connectTo(fragment.a);
    } else {
      // Like lit surfaces, world unlit color is linear: it stays linear for a
      // Scene Linear display stage and is encoded for display otherwise.
      const shown = color && opacity ? covered(color, opacity) : { color, alpha: opacity };
      if (shown.color) writeShown(applyFog(shown.color), shown.alpha);
      else shown.alpha?.connectTo(fragment.a);
    }
    return fragment;
  }

  const surfaceColor = baseColor ?? (() => {
    const fallback = createConstantBlock(`${MATERIAL_BLOCK_PREFIX}_baseColorFallback`, "vec3", [0.8, 0.8, 0.8], true);
    created.push(fallback);
    return fallback.output;
  })();
  surfaceColor.connectTo(fragment.geometryBaseColor);
  const metallic = outputPoint("metallic", `${MATERIAL_BLOCK_PREFIX}_metallic`, false);
  if (metallic) metallic.connectTo(fragment.geometryMetallic);
  const roughness = outputPoint("roughness", `${MATERIAL_BLOCK_PREFIX}_roughness`, false);
  if (roughness) roughness.connectTo(fragment.geometryRoughness);
  const normal = outputPoint("normal", `${MATERIAL_BLOCK_PREFIX}_normalInput`, false);
  const environmentOperand = plan.outputs.environmentInfluence;
  const influence = environmentOperand && !plan.outputFlags.environmentInfluenceOne
    ? outputPoint("environmentInfluence", `${MATERIAL_BLOCK_PREFIX}_environmentInfluence`, false)
    : null;
  const occlusion = plan.outputFlags.ambientOcclusionOne ? null : outputPoint("ambientOcclusion", `${MATERIAL_BLOCK_PREFIX}_ambientOcclusion`, false);
  // A non-metal's reflectance, F0 = 0.08 x Specular; the blocks' own default is 0.5 (F0 0.04).
  const specularOperand = plan.outputs.specular;
  const specular = specularOperand && !plan.outputFlags.specularDefault
    ? outputPoint("specular", `${MATERIAL_BLOCK_PREFIX}_specular`, false)
    : null;
  specular?.connectTo(fragment.geometrySpecular);

  // The surface's direct and environment light (scaled by Environment Influence), from the light block.
  const lighting = new HapticLightingBlock(`${MATERIAL_BLOCK_PREFIX}_lighting`);
  // A constant Environment Influence of 0 (built-in water's) compiles the environment's light out.
  lighting.noEnvironment = plan.outputFlags.environmentInfluenceZero;
  created.push(lighting);
  plumbing.worldPosition?.connectTo(lighting.worldPosition);
  plumbing.worldNormal4?.connectTo(lighting.worldNormal);
  plumbing.cameraPosition?.connectTo(lighting.cameraPosition);
  plumbing.viewDirection?.connectTo(lighting.viewDirection);
  surfaceColor.connectTo(lighting.baseColor);
  // The Material Output's own defaults, for a plan that leaves a channel out.
  const constant = (value: number, suffix: string) => {
    const block = createConstantBlock(`${MATERIAL_BLOCK_PREFIX}_${suffix}`, "float", [value]);
    created.push(block);
    return block.output;
  };
  (metallic ?? constant(0, "metallicDefault")).connectTo(lighting.metallic);
  (roughness ?? constant(0.5, "roughnessDefault")).connectTo(lighting.roughness);
  normal?.connectTo(lighting.normal);
  influence?.connectTo(lighting.environmentInfluence);
  occlusion?.connectTo(lighting.ambientOcclusion);
  specular?.connectTo(lighting.specular);
  const alpha = opacity;
  const lit = addColor(lighting.diffuseDirect, lighting.specularDirect, "litColor");
  const indirect = addColor(lighting.diffuseIndirect, lighting.specularIndirect, "environmentColor");

  // These are the linear contributions supported by our surface compiler.
  const total = addColor(lit, indirect, "totalLighting");
  const color = emissive ? addColor(total, emissive, "surfaceEmission") : total;
  const shown = alpha ? covered(color, alpha) : { color, alpha };
  writeShown(applyFog(shown.color), shown.alpha);
  return fragment;
}

/** Route a linear surface color through the scene's image processing. */
function writeLinearSurfaceColor(
  color: NodeMaterialConnectionPoint,
  fragment: FragmentOutputBlock,
  name: string,
  created: NodeMaterialBlock[],
): void {
  const imageProcessing = new LinearSurfaceImageProcessingBlock(
    `${name}_imageProcessing`,
  );
  imageProcessing.convertInputToLinearSpace = false;
  created.push(imageProcessing);
  color.connectTo(imageProcessing.color);
  imageProcessing.rgb.connectTo(fragment.rgb);
}

/**
 * A Multiply blend's output: `mix(1, color, alpha)` with alpha 1, gamma-encoded alone (never tone mapped or exposed,
 * so a factor of 1 stays 1) unless a Scene Linear display stage encodes the frame.
 */
function writeMultiplyFactor(
  color: NodeMaterialConnectionPoint,
  alpha: NodeMaterialConnectionPoint | null,
  fragment: GeometrySurfaceOutputBlock | MultiplyFactorOutputBlock,
  name: string,
  created: NodeMaterialBlock[],
): void {
  const factor = new MultiplyBlendFactorBlock(`${name}_multiplyFactor`);
  const one = createConstantBlock(`${name}_multiplyAlpha`, "float", [1]);
  created.push(factor, one);
  color.connectTo(factor.color);
  (alpha ?? one.output).connectTo(factor.alpha);
  factor.factor.connectTo(fragment.rgb);
  one.output.connectTo(fragment.a);
  if (fragment instanceof GeometrySurfaceOutputBlock) fragment.linearFactor = true;
}

/**
 * The Decal domain's shading, after its projection (`createDecalPlumbing`): Base Color and Emissive times the decal's
 * Tint, lit by the shared light block unless the Material is Unlit; alpha is Opacity times the decal's Opacity and its
 * fade. The fog fades the colour toward what leaves the scene as it is (the fog colour for Translucent, black for
 * Additive, white for Multiply). Opaque discards where the fade is under half, Masked under Alpha Cutoff; both write
 * alpha 1. The pass blends by the Material's alpha mode (`decalAlphaMode`).
 */
function attachDecalShading(
  plan: MaterialBuildPlan,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
  outputPoint: (pinId: string, name: string, asColor: boolean) => NodeMaterialConnectionPoint | null,
): NodeMaterialBlock[] {
  const projection = plumbing.decal;
  if (!projection || !plumbing.worldPosition) throw new Error("A Decal Material needs its projection");
  const name = MATERIAL_BLOCK_PREFIX;
  const constant = (type: MaterialValueType, value: number[], suffix: string, asColor = false) => {
    const block = createConstantBlock(`${name}_${suffix}`, type, value, asColor);
    created.push(block);
    return block.output;
  };
  const multiply = (left: NodeMaterialConnectionPoint, right: NodeMaterialConnectionPoint, suffix: string) => {
    const block = new MultiplyBlock(`${name}_${suffix}`);
    created.push(block);
    left.connectTo(block.left);
    right.connectTo(block.right);
    return block.output;
  };
  const add = (left: NodeMaterialConnectionPoint, right: NodeMaterialConnectionPoint, suffix: string) => {
    const block = new AddBlock(`${name}_${suffix}`);
    created.push(block);
    left.connectTo(block.left);
    right.connectTo(block.right);
    return block.output;
  };
  const baseColor = multiply(outputPoint("baseColor", `${name}_baseColor`, true) ?? constant("vec3", [0.8, 0.8, 0.8], "baseColorDefault", true),
    projection.tint, "tintedBaseColor");
  const emissiveOperand = plan.outputs.emissive;
  const emissive = emissiveOperand && !plan.outputFlags.emissiveZero
    ? outputPoint("emissive", `${name}_emissive`, true)
    : null;

  let color = baseColor;
  if (plan.shadingModel !== "unlit") {
    const lighting = new HapticLightingBlock(`${name}_lighting`);
    created.push(lighting);
    plumbing.worldPosition.connectTo(lighting.worldPosition);
    projection.worldNormal.connectTo(lighting.worldNormal);
    projection.cameraPosition.connectTo(lighting.cameraPosition);
    projection.viewDirection.connectTo(lighting.viewDirection);
    baseColor.connectTo(lighting.baseColor);
    (outputPoint("metallic", `${name}_metallic`, false) ?? constant("float", [0], "metallicDefault")).connectTo(lighting.metallic);
    (outputPoint("roughness", `${name}_roughness`, false) ?? constant("float", [0.5], "roughnessDefault")).connectTo(lighting.roughness);
    outputPoint("normal", `${name}_normalInput`, false)?.connectTo(lighting.normal);
    if (!plan.outputFlags.ambientOcclusionOne) outputPoint("ambientOcclusion", `${name}_ambientOcclusion`, false)?.connectTo(lighting.ambientOcclusion);
    color = add(add(lighting.diffuseDirect, lighting.specularDirect, "litColor"), add(lighting.diffuseIndirect, lighting.specularIndirect, "environmentColor"), "totalLighting");
  }
  if (emissive) color = add(color, multiply(emissive, projection.tint, "tintedEmissive"), "decalEmission");

  const opacity = outputPoint("opacity", `${name}_opacity`, false) ?? constant("float", [1], "opacityDefault");
  const alpha = multiply(multiply(opacity, projection.opacity, "decalOpacity"), projection.fade, "decalAlpha");

  const fog = new SceneFogBlock(`${name}_fog`);
  fog.toward = fogTarget(plan.blendMode);
  created.push(fog);
  color.connectTo(fog.input);
  plumbing.worldPosition.connectTo(fog.worldPosition);
  projection.viewPosition.connectTo(fog.viewPosition);

  const outputs: NodeMaterialBlock[] = [];
  if (plan.blendMode === "opaque" || plan.blendMode === "masked") {
    const clip = new CoverageClipBlock(`${name}_decalClip`);
    clip.coverage = false;
    (plan.blendMode === "masked" ? alpha : projection.fade).connectTo(clip.value);
    constant("float", [plan.blendMode === "masked" ? plan.alphaCutoff : 0.5], "decalCutoff").connectTo(clip.cutoff);
    created.push(clip);
    outputs.push(clip);
  }
  if (plan.blendMode === "multiply") {
    const fragment = new MultiplyFactorOutputBlock(`${name}_fragment`);
    created.push(fragment);
    writeMultiplyFactor(fog.output, alpha, fragment, name, created);
    outputs.push(fragment);
    return outputs;
  }
  const fragment = new SceneFragmentOutputBlock(`${name}_fragment`);
  created.push(fragment);
  writeLinearSurfaceColor(fog.output, fragment, name, created);
  (plan.blendMode === "translucent" || plan.blendMode === "additive" ? alpha : constant("float", [1], "decalOpaqueAlpha")).connectTo(fragment.a);
  outputs.push(fragment);
  return outputs;
}

/**
 * A compile saw no shader finish for its whole bound (the replacement warm-up, Custom GLSL's probe): a stall, which
 * says nothing about the program. It settles as `material.compile.stalled`, which the library never latches.
 */
export class MaterialCompileStalled extends Error {
  constructor(message = "The Material's shader took too long to compile. Simplify the Material, or reopen it.") {
    super(message);
    this.name = "MaterialCompileStalled";
  }
}

/**
 * Settles when `material`'s running build ends: true once it built, false when the build failed or the Material was
 * disposed first (nothing draws it then, and a failed build reports through its own diagnostics). A build that never
 * ends (a block whose shader code never arrives) rejects as a stall once `bound` expires, as the compile after it does.
 */
function materialBuildEnded(material: NodeMaterial, bound: HeldThreadBound): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detach = () => {
      if (timer !== undefined) clearTimeout(timer);
      material.onBuildObservable.remove(builtObserver);
      material.onBuildErrorObservable.remove(failedObserver);
      material.onDisposeObservable.remove(goneObserver);
    };
    const settle = (built: boolean) => { detach(); resolve(built); };
    const builtObserver = material.onBuildObservable.add(() => settle(true));
    const failedObserver = material.onBuildErrorObservable.add(() => settle(false));
    const goneObserver = material.onDisposeObservable.add(() => settle(false));
    const check = () => {
      if (bound.expired()) { detach(); reject(new MaterialCompileStalled()); }
      else timer = setTimeout(check, 16);
    };
    timer = setTimeout(check, 16);
  });
}

/** `prewarmMaterial` for what draws `mesh`: the mesh itself, its instances, or both. */
export async function prewarmDrawnMaterial(material: NodeMaterial, mesh: Mesh): Promise<void> {
  const drawn = drawnMaterialVariants(mesh);
  if (drawn.plain) await prewarmMaterial(material, mesh);
  if (drawn.instanced) await prewarmMaterial(material, mesh, true);
}

/**
 * Pre-warm a compiled material so the first draw does not wait for its link.
 * Surface materials compile against the mesh they will actually be drawn with.
 * The compile may take `SCENE_SHADER_WARM_TIMEOUT_MS` plus the time it held the
 * thread, up to one `SCENE_THREAD_HELD_BUDGET_MS`: where links are synchronous
 * one poll links the effect before it returns, and a plain timer would fire
 * overdue ahead of the next poll. The bound starts again while shaders keep
 * finishing on the Engine (`renewOnCompileProgress`), up to its ceiling.
 */
export async function prewarmMaterial(
  material: NodeMaterial,
  mesh: Mesh | null,
  useInstances = false,
): Promise<void> {
  const errors = await materialBuilds.get(material);
  if (errors?.length) throw new Error(errors[0]!.message);
  if (!mesh) return;
  if (material.mode === NodeMaterialModes.Particle) return;
  // A Material still building (a Scene's first of its kind: its blocks' shader code arrives over a few task turns)
  // has no program to ask for and no blocks to check yet. Babylon's compile poll would only find it built at its
  // next 16 ms turn, a frame later on a busy thread: the warm-up goes on in the task that ends the build.
  if (material.buildIsInProgress &&
    !(await materialBuildEnded(material, createHeldThreadBound(SCENE_SHADER_WARM_TIMEOUT_MS, undefined, renewOnCompileProgress(mesh.getEngine()))))) return;
  if (!nodeMaterialTexturesSampleReady(material)) return;
  // Glyph atlases are bound per mesh rather than through TextureBlocks. As
  // with authored textures, rendering readiness owns their pending upload;
  // do not start Babylon's uncancellable compilation poll before it finishes.
  if (material.attachedBlocks.some((block) => block instanceof TextMaterialBlock && !block.isReady(mesh))) return;
  if (mesh.isDisposed()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = createHeldThreadBound(SCENE_SHADER_WARM_TIMEOUT_MS, undefined, renewOnCompileProgress(mesh.getEngine()));
  // Babylon's compile poll never settles for a Material disposed while it polls (a replaced or superseded one), and
  // nothing will draw that variant: the warm-up ends there instead of waiting out its bound and reporting a stall.
  let gone!: () => void;
  const disposed = new Promise<void>((resolve) => { gone = resolve; });
  const materialGone = material.onDisposeObservable.addOnce(gone);
  const meshGone = mesh.onDisposeObservable.addOnce(gone);
  try {
    await Promise.race([
      useInstances ? material.forceCompilationAsync(mesh, { useInstances }) : material.forceCompilationAsync(mesh),
      disposed,
      new Promise<never>((_, reject) => {
        const check = () => {
          if (bound.expired()) reject(new MaterialCompileStalled());
          else timer = setTimeout(check, 16);
        };
        timer = setTimeout(check, 16);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    material.onDisposeObservable.remove(materialGone);
    mesh.onDisposeObservable.remove(meshGone);
  }
}
