/**
 * Babylon internals contract: every private member, prototype method and patched behaviour of the pinned
 * `@babylonjs/core` that `packages/render/src` reads, writes, wraps or re-implements, checked on the real classes.
 * A Babylon upgrade that renames, removes or reshapes one fails here, naming the Haptic file that depends on it,
 * before it fails at runtime through a cast `tsc` cannot see. Upgrade procedure: render.md, "Babylon pin and
 * workarounds".
 *
 * The inventory is grouped by the Haptic file that depends on each member. Kinds:
 * - `method`: a function on the owner's prototype chain (`arity` where the Haptic code forwards or checks it);
 * - `static`: a member of the owner class itself;
 * - `accessor`: a getter (and setter where Haptic writes it) on the owner's prototype chain;
 * - `field`: an own or inherited property of a freshly constructed owner, of the given value type;
 * - `referenced`: a property absent from a fresh object (assigned lazily, or by a module that augments the class): the
 *   source of the class, its ancestors or its listed extension modules names it;
 * - `patched`: a method whose source carries a hunk of `patches/@babylonjs__core@9.40.0.patch` Haptic relies on.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AlphaState } from "@babylonjs/core/States/alphaCullingState";
import { Animation } from "@babylonjs/core/Animations/animation";
import { RuntimeAnimation } from "@babylonjs/core/Animations/runtimeAnimation";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { _WebAudioBus } from "@babylonjs/core/AudioV2/webAudio/webAudioBus";
import { _WebAudioEngine } from "@babylonjs/core/AudioV2/webAudio/webAudioEngine";
import { _WebAudioMainBus } from "@babylonjs/core/AudioV2/webAudio/webAudioMainBus";
import { _WebAudioMainOut } from "@babylonjs/core/AudioV2/webAudio/webAudioMainOut";
import { _WebAudioStaticSound } from "@babylonjs/core/AudioV2/webAudio/webAudioStaticSound";
import { _WebAudioStreamingSound } from "@babylonjs/core/AudioV2/webAudio/webAudioStreamingSound";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGLHardwareTexture } from "@babylonjs/core/Engines/WebGL/webGLHardwareTexture";
import { WebGLPipelineContext } from "@babylonjs/core/Engines/WebGL/webGLPipelineContext";
import { WebGLRenderTargetWrapper } from "@babylonjs/core/Engines/WebGL/webGLRenderTargetWrapper";
import { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import { FrameGraphPass } from "@babylonjs/core/FrameGraph/Passes/pass";
import { FrameGraphBloomTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/bloomTask";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import { FrameGraphCullObjectsTask } from "@babylonjs/core/FrameGraph/Tasks/Misc/cullObjectsTask";
import { FrameGraphGeometryRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/geometryRendererTask";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { AxisDragGizmo } from "@babylonjs/core/Gizmos/axisDragGizmo";
import { AxisScaleGizmo } from "@babylonjs/core/Gizmos/axisScaleGizmo";
import { Gizmo } from "@babylonjs/core/Gizmos/gizmo";
import { PlaneDragGizmo } from "@babylonjs/core/Gizmos/planeDragGizmo";
import { PlaneRotationGizmo } from "@babylonjs/core/Gizmos/planeRotationGizmo";
import { PositionGizmo } from "@babylonjs/core/Gizmos/positionGizmo";
import { RotationGizmo } from "@babylonjs/core/Gizmos/rotationGizmo";
import { ScaleGizmo } from "@babylonjs/core/Gizmos/scaleGizmo";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Light } from "@babylonjs/core/Lights/light";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { CurrentScreenBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/currentScreenBlock";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { NodeMaterialConnectionPoint, NodeMaterialConnectionPointDirection } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { InternalTexture, InternalTextureSource } from "@babylonjs/core/Materials/Textures/internalTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { Material } from "@babylonjs/core/Materials/material";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { MaterialPluginManager } from "@babylonjs/core/Materials/materialPluginManager";
import { PushMaterial } from "@babylonjs/core/Materials/pushMaterial";
import { ShadowDepthWrapper } from "@babylonjs/core/Materials/shadowDepthWrapper";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ThinDepthPeelingRenderer } from "@babylonjs/core/Rendering/thinDepthPeelingRenderer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { ParticleInputBlock } from "@babylonjs/core/Particles/Node/Blocks/particleInputBlock";
import { NodeParticleBlock } from "@babylonjs/core/Particles/Node/nodeParticleBlock";
import { NodeParticleConnectionPoint, NodeParticleConnectionPointDirection } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { Particle } from "@babylonjs/core/Particles/particle";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { ThinParticleSystem } from "@babylonjs/core/Particles/thinParticleSystem";
import { WebGL2ParticleSystem } from "@babylonjs/core/Particles/webgl2ParticleSystem";
import { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import { ThinBloomEffect } from "@babylonjs/core/PostProcesses/thinBloomEffect";
import { BoundingBoxRenderer } from "@babylonjs/core/Rendering/boundingBoxRenderer";
import { BoundingSphere } from "@babylonjs/core/Culling/boundingSphere";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { Observable } from "@babylonjs/core/Misc/observable";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import { Node } from "@babylonjs/core/node";
import { Scene } from "@babylonjs/core/scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { PARTICLE_BILLBOARD_MODES } from "./particle-render-modes";

type ValueType = "number" | "boolean" | "string" | "function" | "object" | "array" | "map" | "null";
type Row =
  | { kind: "method"; owner: OwnerName; member: string; arity?: number }
  | { kind: "static"; owner: OwnerName; member: string; type: ValueType; arity?: number }
  | { kind: "accessor"; owner: OwnerName; member: string; setter: boolean }
  | { kind: "field"; owner: OwnerName; member: string; type?: ValueType }
  | { kind: "referenced"; owner: OwnerName; member: string }
  | { kind: "patched"; owner: OwnerName; member: string; has: string[]; lacks?: string[]; why: string };

const method = (owner: OwnerName, member: string, arity?: number): Row => ({ kind: "method", owner, member, arity });
const statics = (owner: OwnerName, member: string, type: ValueType, arity?: number): Row => ({ kind: "static", owner, member, type, arity });
const accessor = (owner: OwnerName, member: string, setter = false): Row => ({ kind: "accessor", owner, member, setter });
const field = (owner: OwnerName, member: string, type?: ValueType): Row => ({ kind: "field", owner, member, type });
const referenced = (owner: OwnerName, member: string): Row => ({ kind: "referenced", owner, member });
const patched = (owner: OwnerName, member: string, why: string, has: string[], lacks?: string[]): Row =>
  ({ kind: "patched", owner, member, has, lacks, why });
const methods = (owner: OwnerName, ...members: string[]) => members.map((member) => method(owner, member));
const referencedAll = (owner: OwnerName, ...members: string[]) => members.map((member) => referenced(owner, member));

/** The Babylon classes the inventory names, with a fresh instance where `field` rows need one. */
type Context = { engine: NullEngine; scene: Scene; box: Mesh; frameGraph: FrameGraph; particles: ParticleSystem; light: DirectionalLight };
type OwnerSpec = { cls: abstract new (...args: never[]) => object; make?: (context: Context) => object };
const OWNERS = {
  AbstractMesh: { cls: AbstractMesh, make: ({ box }) => box },
  /** `AbstractMesh._internalAbstractMeshDataInfo`, whose class Babylon does not export. */
  AbstractMeshDataInfo: { cls: Object, make: ({ box }) => (box as unknown as { _internalAbstractMeshDataInfo: object })._internalAbstractMeshDataInfo },
  AlphaState: { cls: AlphaState, make: () => new AlphaState(false) },
  Animation: { cls: Animation },
  AxisDragGizmo: { cls: AxisDragGizmo },
  AxisScaleGizmo: { cls: AxisScaleGizmo },
  BaseTexture: { cls: BaseTexture, make: ({ scene }) => new BaseTexture(scene) },
  BoundingBoxRenderer: { cls: BoundingBoxRenderer },
  BoundingSphere: { cls: BoundingSphere, make: () => new BoundingSphere(Vector3.Zero(), Vector3.One()) },
  Camera: { cls: Camera, make: ({ scene }) => new TargetCamera("contract camera", Vector3.Zero(), scene) },
  CascadedShadowGenerator: { cls: CascadedShadowGenerator },
  CurrentScreenBlock: { cls: CurrentScreenBlock, make: () => new CurrentScreenBlock("contract screen") },
  DrawWrapper: { cls: DrawWrapper, make: ({ engine }) => new DrawWrapper(engine) },
  Effect: { cls: Effect },
  Engine: { cls: Engine, make: ({ engine }) => engine },
  FrameGraph: { cls: FrameGraph, make: ({ frameGraph }) => frameGraph },
  FrameGraphBloomTask: { cls: FrameGraphBloomTask },
  FrameGraphCullObjectsTask: { cls: FrameGraphCullObjectsTask },
  FrameGraphGeometryRendererTask: {
    cls: FrameGraphGeometryRendererTask, make: ({ frameGraph, scene }) => new FrameGraphGeometryRendererTask("contract geometry", frameGraph, scene),
  },
  FrameGraphObjectRendererTask: {
    cls: FrameGraphObjectRendererTask, make: ({ frameGraph, scene }) => new FrameGraphObjectRendererTask("contract objects", frameGraph, scene),
  },
  FrameGraphPass: { cls: FrameGraphPass },
  FrameGraphPostProcessTask: { cls: FrameGraphPostProcessTask },
  FrameGraphRenderContext: { cls: FrameGraphRenderContext },
  FrameGraphTask: { cls: FrameGraphTask, make: ({ frameGraph, scene }) => new FrameGraphObjectRendererTask("contract task", frameGraph, scene) },
  Geometry: { cls: Geometry, make: ({ box }) => box.geometry! },
  Gizmo: { cls: Gizmo },
  GPUParticleSystem: {
    cls: GPUParticleSystem,
    make: ({ engine, scene }) => {
      // A shipped WebGL2 Engine has transform feedback; NullEngine reports none.
      vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), supportTransformFeedbacks: true });
      return new GPUParticleSystem("contract gpu", { capacity: 4, emitRateControl: true }, scene);
    },
  },
  ImageProcessingConfiguration: { cls: ImageProcessingConfiguration },
  InstancedMesh: { cls: InstancedMesh, make: ({ box }) => box.createInstance("contract instance") },
  InternalTexture: { cls: InternalTexture, make: ({ engine }) => new InternalTexture(engine, InternalTextureSource.Unknown) },
  KhronosTextureContainer2: { cls: KhronosTextureContainer2 },
  Light: { cls: Light, make: ({ light }) => light },
  Material: { cls: Material, make: ({ scene }) => new StandardMaterial("contract standard", scene) },
  MaterialDefines: { cls: MaterialDefines, make: () => new MaterialDefines() },
  MaterialPluginBase: { cls: MaterialPluginBase },
  MaterialPluginManager: { cls: MaterialPluginManager },
  PushMaterial: { cls: PushMaterial },
  Mesh: { cls: Mesh, make: ({ box }) => box },
  Node: { cls: Node, make: ({ box }) => box },
  /** `Node._cache`, a plain record. */
  NodeCache: { cls: Object, make: ({ scene }) => (new TransformNode("contract cache", scene) as unknown as { _cache: object })._cache },
  NodeMaterial: { cls: NodeMaterial, make: ({ scene }) => new NodeMaterial("contract node", scene) },
  NodeMaterialBlock: { cls: NodeMaterialBlock, make: () => new NodeMaterialBlock("contract block") },
  NodeMaterialBuildState: { cls: NodeMaterialBuildState, make: () => new NodeMaterialBuildState() },
  NodeMaterialConnectionPoint: {
    cls: NodeMaterialConnectionPoint, make: () => new NodeMaterialConnectionPoint("point", new NodeMaterialBlock("contract owner"), NodeMaterialConnectionPointDirection.Input),
  },
  NodeParticleBlock: { cls: NodeParticleBlock, make: () => new NodeParticleBlock("contract particle block") },
  NodeParticleConnectionPoint: {
    cls: NodeParticleConnectionPoint,
    make: () => new NodeParticleConnectionPoint("point", new NodeParticleBlock("contract owner"), NodeParticleConnectionPointDirection.Input),
  },
  ObjectRenderer: { cls: ObjectRenderer, make: ({ scene }) => new ObjectRenderer("contract renderer", scene) },
  Particle: { cls: Particle, make: ({ particles }) => new Particle(particles) },
  ParticleInputBlock: { cls: ParticleInputBlock, make: () => new ParticleInputBlock("contract input") },
  PBRBaseMaterial: { cls: PBRBaseMaterial, make: ({ scene }) => new PBRMaterial("contract pbr", scene) },
  PlaneDragGizmo: { cls: PlaneDragGizmo },
  PlaneRotationGizmo: { cls: PlaneRotationGizmo },
  PositionGizmo: { cls: PositionGizmo },
  PostProcess: { cls: PostProcess },
  RenderingGroup: { cls: RenderingGroup, make: ({ scene }) => new RenderingGroup(0, scene) },
  Observable: { cls: Observable, make: () => new Observable() },
  RenderingManager: { cls: RenderingManager, make: ({ scene }) => new RenderingManager(scene) },
  RenderTargetTexture: { cls: RenderTargetTexture, make: ({ scene }) => new RenderTargetTexture("contract target", 4, scene) },
  RenderTargetWrapper: { cls: RenderTargetWrapper },
  RotationGizmo: { cls: RotationGizmo },
  RuntimeAnimation: { cls: RuntimeAnimation },
  ScaleGizmo: { cls: ScaleGizmo },
  Scene: { cls: Scene, make: ({ scene }) => scene },
  ShadowDepthWrapper: { cls: ShadowDepthWrapper, make: ({ scene }) => new ShadowDepthWrapper(new NodeMaterial("contract caster", scene), scene) },
  ShadowGenerator: { cls: ShadowGenerator, make: ({ light }) => new ShadowGenerator(64, light) },
  StandardMaterial: { cls: StandardMaterial, make: ({ scene }) => new StandardMaterial("contract standard", scene) },
  SubMesh: { cls: SubMesh, make: ({ box }) => box.subMeshes[0]! },
  TextureBlock: { cls: TextureBlock },
  ThinBloomEffect: { cls: ThinBloomEffect },
  ThinDepthPeelingRenderer: { cls: ThinDepthPeelingRenderer },
  ThinParticleSystem: { cls: ThinParticleSystem, make: ({ particles }) => particles },
  TransformNode: { cls: TransformNode, make: ({ scene }) => new TransformNode("contract node", scene) },
  WebAudioBus: { cls: _WebAudioBus },
  WebAudioEngine: { cls: _WebAudioEngine },
  WebAudioMainBus: { cls: _WebAudioMainBus },
  WebAudioMainOut: { cls: _WebAudioMainOut },
  WebAudioStaticSound: { cls: _WebAudioStaticSound },
  WebAudioStreamingSound: { cls: _WebAudioStreamingSound },
  WebGL2ParticleSystem: { cls: WebGL2ParticleSystem },
  Texture: { cls: Texture },
  WebGLHardwareTexture: { cls: WebGLHardwareTexture },
  WebGLPipelineContext: { cls: WebGLPipelineContext, make: () => new WebGLPipelineContext() },
  WebGLRenderTargetWrapper: { cls: WebGLRenderTargetWrapper },
} satisfies Record<string, OwnerSpec>;
type OwnerName = keyof typeof OWNERS;

/** Babylon modules that install a member on a prototype from outside its class (engine extensions). */
const EXTENSION_SOURCES: Partial<Record<OwnerName, string[]>> = {
  Engine: ["Engines/Extensions/engine.query.pure.js"],
  Mesh: ["Meshes/instancedMesh.pure.js", "Meshes/thinInstanceMesh.pure.js"],
  Scene: ["Lights/areaLight.pure.js", "Rendering/depthPeelingSceneComponent.pure.js"],
};

/** The NodeMaterialBuildState API every authored node block emits through (`*-block.ts`, `material-*.ts`, …). */
const BUILD_STATE = [
  ...methods("NodeMaterialBuildState", "_getFreeVariableName", "_getFreeDefineName", "_emitUniformFromString", "_emitVaryingFromString",
    "_declareOutput", "_declareLocalVar", "_emitFunction", "_emitFunctionFromInclude", "_emitCodeFromInclude", "_emitExtension",
    "_emit2DSampler", "_emit2DArraySampler", "_emitCubeSampler", "_getShaderType", "_generateTextureSample", "_generateTextureSampleLOD"),
  field("NodeMaterialBuildState", "_attributeDeclaration"),
  field("NodeMaterialBuildState", "_samplerDeclaration"),
  field("NodeMaterialBuildState", "_injectAtEnd"),
  referenced("NodeMaterial", "_vertexState"),
  field("NodeMaterialBlock", "_inputs", "array"),
  field("NodeMaterialBlock", "_outputs", "array"),
  method("NodeMaterialBlock", "_buildBlock", 1),
  method("NodeMaterialBlock", "_deserialize", 4),
];

/** The NodeParticleBlock API the particle blocks build through. */
const PARTICLE_BLOCK = [
  field("NodeParticleBlock", "_inputs", "array"),
  field("NodeParticleBlock", "_outputs", "array"),
  method("NodeParticleBlock", "_build", 1),
  field("NodeParticleConnectionPoint", "_storedValue"),
  field("NodeParticleConnectionPoint", "_storedFunction"),
];

/** Each Haptic file in `packages/render/src` and the Babylon 9.40 internals it depends on. */
const INVENTORY: Record<string, Row[]> = {
  "node material blocks (every NodeMaterialBlock subclass)": BUILD_STATE,
  "particle graph blocks (every NodeParticleBlock subclass)": PARTICLE_BLOCK,
  "what every draw and frame runs": [
    patched("Observable", "notifyObservers", "the observers are walked by index", ["observers[index]"], ["for (const obs of"]),
    patched("NodeMaterial", "_processDefines", "the blocks are walked by index", ["blocksWithDefines[index]"], ["for (const b of this._sharedData.blocksWithDefines"]),
    patched("NodeMaterial", "isReadyForSubMesh", "the blocks are walked by index", ["blockingBlocks[index]", "animatedInputs[index]"], [" of this._sharedData"]),
    patched("NodeMaterial", "bindOnlyWorldMatrix", "the inputs are walked by index", ["inputBlocks[index]"], ["for (const inputBlock of"]),
    patched("NodeMaterial", "bindForSubMesh", "the blocks and inputs are walked by index", ["bindableBlocks[index]", "forcedBindableBlocks[index]", "inputBlocks[index]"], [" of sharedData"]),
    patched("FrameGraph", "execute", "the tasks are walked by index", ["tasks[index]"], ["for (const task of"]),
    patched("FrameGraph", "findMainObjectRenderer", "the main renderer is found without a list", ["getClassName()"], ["getTasksByClassNames"]),
    patched("FrameGraphTask", "_execute", "the passes are walked by index", ["passes[index]"], ["for (const pass of"]),
    patched("RenderingManager", "render", "the group stages are walked by index", ["before[at]", "after[at]"], ["for (const step of"]),
    patched("Scene", "_renderWithFrameGraphAfterBeforeRender", "the stages are walked by index", ["_beforeClearStage[index]"], ["for (const step of"]),
    patched("Scene", "_renderFrame", "the stages are walked by index", ["_beforeCameraUpdateStage[index]", "_afterRenderStage[index]"], ["for (const step of this._beforeCameraUpdateStage", "for (const step of this._afterRenderStage"]),
    patched("Material", "_checkScenePerformancePriority", "a closure only a new observer needs is made only then", ["_followScenePerformancePriority"], ["=>"]),
    patched("Texture", "getTextureMatrix", "a closure only an identity change needs is made only then", ["_markItsMaterialsAsTextureDirty"], ["=>"]),
  ],
  "allocation-checkpoint.ts": [field("Engine", "_renderTargetWrapperCache", "array")],
  // Re-implements the color mask.
  "alpha-to-coverage.ts": [method("Material", "_afterBind"), method("Engine", "_applyColorWriteState"), field("Engine", "_colorWrite", "boolean"), field("Engine", "_colorWriteChanged", "boolean")],
  "anim-foot-placement.ts": [field("Mesh", "_thinInstanceDataStorage", "object")],
  // Re-implements the track interpolation.
  "anim-pose.ts": [method("Animation", "_interpolate")],
  "area-light-resources.ts": [referenced("Scene", "_ltcTextures")],
  "authored-shadow-depth-wrapper.ts": [
    method("SubMesh", "_getDrawWrapper"), method("SubMesh", "_removeDrawWrapper"), method("Geometry", "_releaseVertexArrayObject"),
    field("ShadowDepthWrapper", "_subMeshToDepthWrapper", "object"), field("ShadowDepthWrapper", "_subMeshToEffect", "map"),
    // Wrapped per instance: the two releases that dispose a depth Effect at once, and the build that names its caster.
    method("ShadowDepthWrapper", "_makeEffect", 4), method("ShadowDepthWrapper", "_setDepthEffect", 6),
    method("ShadowDepthWrapper", "_deleteDepthWrapperEffect", 1), referenced("Effect", "_refCount"),
    // Babylon releases a shadow map's depth Effects with its render pass, through the deferred `DrawWrapper.dispose`.
    method("ShadowDepthWrapper", "_releaseRenderPass", 1),
    patched("ShadowDepthWrapper", "constructor", "a standalone caster whose recorded base Effect went with a released pass keeps its other generators' depth Effects",
      ["previous && previous[2] !== uniformBuffer"]),
    patched("ShadowDepthWrapper", "constructor", "every wrapper shares one source Effect token map, so materials sharing a source Effect share its depth Effects",
      ["this._sourceEffectTokens = SourceEffectTokens"]),
  ],
  "babylon-audio-backend.ts": [
    accessor("WebAudioStaticSound", "_outNode"), accessor("WebAudioStreamingSound", "_outNode"), accessor("WebAudioBus", "_outNode"),
    accessor("WebAudioMainOut", "_inNode"), accessor("WebAudioMainBus", "_inNode"), referenced("WebAudioEngine", "_audioContext"),
  ],
  "backbuffer-invalidate.ts": [referenced("Engine", "_gl"), field("Engine", "_currentFramebuffer", "null")],
  "billboard-sync.ts": [
    // What `_isSynchronized` reads besides the billboard mode, and the camera a world matrix was computed with.
    method("TransformNode", "_isSynchronized", 0), method("TransformNode", "_afterComputeWorldMatrix"), method("AbstractMesh", "_afterComputeWorldMatrix"),
    field("TransformNode", "_cache", "object"), field("TransformNode", "_billboardMode", "number"), field("TransformNode", "_infiniteDistance", "boolean"),
    field("TransformNode", "_position", "object"), field("TransformNode", "_rotation", "object"), field("TransformNode", "_scaling", "object"),
    field("TransformNode", "_rotationQuaternion"), field("TransformNode", "_transformToBoneReferal"),
    ...["billboardMode", "useBillboardPosition", "worldMatrixCamera"].map((member) => field("NodeCache", member)),
    patched("TransformNode", "computeWorldMatrix", "a camera-dependent matrix records the camera it was computed with, and any matrix takes a moved pivot",
      ["cache.worldMatrixCamera = ", "cache.pivotMatrixUpdated = false"]),
  ],
  // Mirrors the cascade split and its view-space ends.
  "cascade-split.ts": [method("CascadedShadowGenerator", "_splitFrustum"), referenced("CascadedShadowGenerator", "_viewSpaceFrustumsZ")],
  "context-lost-error.ts": [field("Engine", "_contextWasLost", "boolean"), referenced("Engine", "_gl")],
  // Takes draws out of a rendering group's queues, and repeats `_renderParticles` for the systems it takes.
  "covered-draws.ts": [
    field("ObjectRenderer", "_renderingManager", "object"), field("RenderingManager", "_renderingGroups", "array"),
    field("RenderingGroup", "_alphaTestSubMeshes", "object"), field("RenderingGroup", "_transparentSubMeshes", "object"),
    field("RenderingGroup", "_particleSystems", "object"), field("RenderingGroup", "_empty", "boolean"),
    method("RenderingGroup", "_renderParticles", 1), method("RenderingGroup", "_notifySceneObservers", 1), field("Engine", "_recordedDrawReferencesEpoch", "number"), field("Scene", "_activeParticles", "object"), field("Scene", "_activeMeshesFrozen", "boolean"),
  ],
  "create-engine.ts": [
    field("Engine", "_contextWasLost", "boolean"), field("Engine", "_frameHandler", "number"), field("Engine", "_virtualScenes", "array"),
    field("Engine", "_windowIsBackground", "boolean"), method("Engine", "_renderViews"),
  ],
  "decal-pass.ts": [method("FrameGraphRenderContext", "_applyRenderTarget"), accessor("SubMesh", "_drawWrapper"), field("FrameGraphTask", "_frameGraph", "object")],
  "direct-view-presentation.ts": [referenced("Engine", "_gl"), field("Engine", "_currentFramebuffer", "null")],
  "draw-batching.ts": [
    statics("RenderingGroup", "_RenderSorted", "function", 6), statics("RenderingGroup", "_RemoveRetired", "function", 2),
    method("RenderingGroup", "_removeReleased", 1), field("SubMesh", "_isDisposed", "boolean"), method("SubMesh", "_isRetired", 0),
    field("SubMesh", "_alphaIndex", "number"), field("SubMesh", "_distanceToCamera", "number"),
    field("Scene", "_activeMeshesFrozenButKeepClipping", "boolean"),
  ],
  "draw-calls.ts": [field("Engine", "_drawCalls", "object")],
  // Repeats `_checkReadiness`'s mesh filter and default list.
  "driver-compile.ts": [method("ObjectRenderer", "_checkReadiness"), field("Engine", "_compiledEffects", "object")],
  "dynamic-runtime-mesh.ts": [method("Geometry", "_resetPointsArrayCache")],
  "editor-debug-overlay.ts": [field("Scene", "_blockEntityCollection", "boolean"), field("Engine", "_currentRenderTarget", "null")],
  "effect-bridge.ts": [field("Engine", "_compiledEffects", "object"), referenced("Effect", "_refCount")],
  "effect-requests.ts": [field("Engine", "_compiledEffects", "object")],
  "effect-source-tokens.ts": [
    // That Babylon looks an Effect up by its shaders' tokens before their sources, its test shows by the keys it makes.
    method("Engine", "createEffect"), method("Engine", "_releaseEffect", 1), field("Engine", "_compiledEffects", "object"),
  ],
  "engine-drawing-state.ts": [
    method("Engine", "_bindUnboundFramebuffer"), field("Engine", "_currentFramebuffer", "null"), field("Engine", "_currentRenderTarget", "null"),
  ],
  "engine-gpu-timing.ts": [
    ...referencedAll("Engine", "_captureGPUFrameTime", "_currentNonTimestampToken", "_gl", "_gpuFrameTimeToken"),
    // Members of the frame-time query itself (`_TimeToken`), which the Engine's query functions alone write.
    ...referencedAll("Engine", "_endTimeQuery", "_startTimeQuery", "_timeElapsedQuery"),
  ],
  "engine-frame-phase.ts": [field("Engine", "_frameHandler", "number"), method("Engine", "_cancelFrame", 0), method("Engine", "_queueNewFrameForRenderLoop", 0)],
  "environment-base-radiance.ts": [method("Engine", "_readTexturePixels")],
  "environment-irradiance.ts": [referenced("InternalTexture", "_hardwareTexture"), referenced("InternalTexture", "_sphericalPolynomial")],
  "environment-lighting.ts": [
    field("SubMesh", "_drawWrappers", "array"), field("DrawWrapper", "_forceRebindOnNextCall", "boolean"), field("Material", "_materialContext"),
    field("BaseTexture", "_texture", "null"), referenced("BaseTexture", "_prefiltered"),
  ],
  "environment-prefilter.ts": [field("Engine", "_features", "object"), field("BaseTexture", "_texture", "null"), referenced("BaseTexture", "_prefiltered")],
  "fbx-conversion.ts": [referenced("InternalTexture", "_buffer")],
  "first-draw-stats.ts": [field("Engine", "_compiledEffects", "object"), referenced("Engine", "_currentEffect")],
  "foliage-fade.ts": [
    field("SubMesh", "_drawWrappers", "array"), method("MaterialPluginBase", "_enable"), referenced("PushMaterial", "_renderId"),
    field("DrawWrapper", "_wasPreviouslyReady", "boolean"), field("DrawWrapper", "_wasPreviouslyUsingInstances", "null"),
  ],
  "framegraph-borrowed-draw.ts": [
    field("Engine", "_currentRenderTarget", "null"), field("RenderTargetTexture", "_disableEngineStages", "boolean"),
    field("Scene", "_intermediateRendering", "boolean"),
  ],
  "framegraph-forward-scene.ts": [
    referenced("Scene", "_activeCamera"), field("Scene", "_activeMeshesFrozen", "boolean"), field("Engine", "_compiledEffects", "object"),
    field("Engine", "_currentRenderTarget", "null"), method("FrameGraphCullObjectsTask", "_execute", 0), method("SubMesh", "_getDrawWrapper"),
    field("Scene", "_intermediateRendering", "boolean"), field("FrameGraph", "_renderContext", "object"), method("FrameGraphRenderContext", "_isReady"),
    field("Scene", "_isReadyChecks", "array"), field("Camera", "_postProcesses", "array"), referenced("Scene", "_depthPeelingRenderer"),
  ],
  "framegraph-logical-buffers.ts": [
    method("FrameGraphObjectRendererTask", "_checkTextureCompatibility", 1), field("FrameGraphGeometryRendererTask", "_clearAttachmentsLayout", "map"),
    field("FrameGraphGeometryRendererTask", "_colorAttachmentsLayout", "array"), field("Engine", "_currentRenderTarget", "null"),
    field("FrameGraphTask", "_frameGraph", "object"), referenced("Engine", "_gl"), method("FrameGraphGeometryRendererTask", "_prepareRendering", 2),
    referenced("FrameGraphObjectRendererTask", "_textureWidth"), referenced("FrameGraphObjectRendererTask", "_textureHeight"),
  ],
  "framegraph-managed-shadows.ts": [
    field("FrameGraphTask", "_frameGraph", "object"), method("FrameGraphObjectRendererTask", "_getTargetHandles"),
    field("Scene", "_intermediateRendering", "boolean"), field("FrameGraphObjectRendererTask", "_onAfterRenderObservable", "null"),
    field("FrameGraphObjectRendererTask", "_onBeforeRenderObservable", "null"), method("FrameGraphObjectRendererTask", "_prepareRendering", 2),
    field("FrameGraphObjectRendererTask", "_renderer", "object"), field("FrameGraphObjectRendererTask", "_scene", "object"),
    method("FrameGraphObjectRendererTask", "_setLightsForShadow", 0), method("RenderTargetTexture", "_shouldRender"),
  ],
  "framegraph-post-process.ts": [field("FrameGraphTask", "_frameGraph", "object")],
  "framegraph-test-fixtures.ts": [method("Engine", "_createHardwareRenderTargetWrapper"), method("Engine", "_createInternalTexture")],
  "fsr1-tasks.ts": referencedAll("FrameGraphPostProcessTask", "_postProcessDrawWrapper", "_sourceWidth", "_sourceHeight", "_outputWidth", "_outputHeight"),
  "full-target-clear.ts": [
    method("FrameGraphRenderContext", "_applyRenderTarget"), referenced("FrameGraphPass", "_executeFunc"), referenced("Effect", "_fragmentSourceCode"),
    ...referencedAll("ThinBloomEffect", "_downscale", "_blurX", "_blurY", "_merge"),
  ],
  "geometry-repeat-probe.ts": [field("FrameGraphTask", "_frameGraph", "object"), method("FrameGraphGeometryRendererTask", "_prepareRendering", 2)],
  "geometry-surface-output-block.ts": [field("NodeMaterialConnectionPoint", "_enforceAssociatedVariableName", "boolean")],
  "gizmo-host.ts": [
    ...[ "AxisDragGizmo", "PlaneDragGizmo", "PlaneRotationGizmo", "AxisScaleGizmo"].flatMap((owner) =>
      referencedAll(owner as OwnerName, "_coloredMaterial", "_hoverMaterial", "_disableMaterial")),
    referenced("PositionGizmo", "_gizmoAxisCache"), referenced("RotationGizmo", "_gizmoAxisCache"), referenced("ScaleGizmo", "_gizmoAxisCache"),
    referenced("Gizmo", "_rootMesh"), field("Engine", "_currentRenderTarget", "null"), referenced("Camera", "_scene"),
  ],
  "gl-state-filter.ts": [referenced("Engine", "_gl")],
  "gpu-fence.ts": [referenced("Engine", "_gl"), field("Engine", "_lazyClearArmed", "boolean"), method("Engine", "_flushLazyClear")],
  "gpu-object-id-picker.ts": [field("AbstractMesh", "_masterMesh", "null"), method("Engine", "_readTexturePixels")],
  "gpu-pick-candidates.ts": [method("Mesh", "_getRenderingFillMode"), field("AbstractMesh", "_masterMesh", "null")],
  "gpu-probe-engine.ts": [referenced("Engine", "_captureGPUFrameTime"), referenced("Engine", "_gl")],
  "haptic-lighting-block.ts": [
    referenced("Engine", "_gl"), referenced("BaseTexture", "_texture"),
    patched("Engine", "_bindSamplerObject", "texture units bind the sampler object `_samplerObjectFor` names", ["_samplerObjectFor"]),
    patched("Engine", "_bindTexture", "every texture bind asks for its sampler object", ["_bindSamplerObject"]),
  ],
  "haptic-lights.ts": [method("Engine", "_releaseBuffer")],
  "idle-depth-peeling.ts": [
    method("ThinDepthPeelingRenderer", "_createEffects"), method("ThinDepthPeelingRenderer", "_createRenderPassIds"),
    method("ThinDepthPeelingRenderer", "_disposeTextures"),
  ],
  "instance-pool.ts": [
    field("SubMesh", "_drawWrappers", "array"), method("SubMesh", "_getDrawWrapper"), method("DrawWrapper", "setEffect"), field("DrawWrapper", "defines", "null"),
    referenced("Effect", "_refCount"), field("Node", "_internalMetadata"), field("InstancedMesh", "_sourceMesh", "object"),
    method("InstancedMesh", "_syncSubMeshes"), field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"), field("AbstractMeshDataInfo", "_currentLOD", "map"),
    field("AbstractMesh", "_masterMesh", "null"),
  ],
  "instance-uploads.ts": [
    field("AbstractMesh", "_masterMesh", "null"),
    // The rows are written, and uploaded with `updateDirectly`, as `_updateInstancedBuffers` writes them.
    field("TransformNode", "_worldMatrix", "object"), referenced("Mesh", "instancesData"),
    patched("Mesh", "_updateInstancedBuffers", "a batch's rows fill and upload only when `Scene._instanceUploads` does not keep them",
      ["_instanceUploads", ".kept(", ".uploaded("]),
    patched("Mesh", "_processInstancedBuffers", "user instance attributes upload only when `_instanceUploads` does not keep them",
      ["_instanceUploads", "attributesKept"]),
  ],
  "kept-uniform-values.ts": [
    method("WebGLPipelineContext", "_cacheMatrix", 2), method("WebGLPipelineContext", "setArray4", 2),
    field("WebGLPipelineContext", "_valueCache", "object"), referenced("WebGLPipelineContext", "_uniforms"),
  ],
  "kept-vertex-arrays.ts": [
    method("Geometry", "_disposeVertexArrayObjects"), method("Geometry", "updateVerticesData"), method("Geometry", "updateVerticesDataDirectly"),
    field("Geometry", "_vertexBuffers", "object"), field("Geometry", "_indexBuffer", "object"),
  ],
  "ktx2-image.ts": [method("KhronosTextureContainer2", "_decodeAsync", 2)],
  "landscape-mesh.ts": [field("SubMesh", "_id", "number")],
  // That they exist; that Babylon's passes ask the mesh itself for them is checked below ("a mesh's own answers").
  "lattice-deformer-binding.ts": [
    field("AbstractMesh", "_masterMesh", "null"), method("AbstractMesh", "_getWorldMatrixDeterminant", 0), method("Mesh", "_getDrawSideOrientation"),
  ],
  "lattice-deformer-block.ts": [method("NodeMaterialBlock", "_deserialize", 4)],
  "lattice-deformer-native.ts": [method("MaterialPluginBase", "_enable"), referenced("MaterialPluginBase", "_material")],
  "lattice-deformer.ts": [field("AbstractMesh", "_masterMesh", "null")],
  "layer-draw-list.ts": [
    field("ObjectRenderer", "_activeBoundingBoxes", "object"), field("ObjectRenderer", "_activeMeshes", "object"),
    field("ObjectRenderer", "_prepareRenderingManager", "function"), field("ObjectRenderer", "_renderingManager", "object"),
    field("Scene", "_activeMeshesFrozen", "boolean"), field("Scene", "_activeMeshesFrozenButKeepClipping", "boolean"),
    field("SubMesh", "_alphaIndex", "number"), field("SubMesh", "_distanceToCamera", "number"),
    field("RenderingGroup", "_opaqueSubMeshes", "object"), field("RenderingGroup", "_alphaTestSubMeshes", "object"),
    field("RenderingGroup", "_transparentSubMeshes", "object"), field("RenderingGroup", "_depthOnlySubMeshes", "object"),
    field("RenderingGroup", "_opaqueSortCompareFn"), field("RenderingGroup", "_alphaTestSortCompareFn"), field("RenderingGroup", "_transparentSortCompareFn"),
    field("RenderingGroup", "_empty", "boolean"), field("RenderingManager", "_renderingGroups", "array"),
    referenced("AbstractMesh", "_edgesRenderer"), method("Camera", "_updateFrustumPlanes", 0), referenced("Camera", "_frustumPlanes"),
  ],
  "layer-frame-stats.ts": [method("Engine", "_bindUnboundFramebuffer"), field("Engine", "_currentFramebuffer", "null")],
  "layer-image-atlas.ts": [field("InternalTexture", "_compression", "null"), field("InternalTexture", "_useSRGBBuffer", "boolean"), field("InternalTexture", "_isRGBD", "boolean")],
  "lean-render-preparation.ts": [
    // A batch's later instances join the list `_registerInstanceForRenderId` made for the pass's render id.
    field("Mesh", "_instanceDataStorage", "object"), method("Mesh", "_registerInstanceForRenderId", 2), referenced("Mesh", "visibleInstances"),
    method("AbstractMesh", "_getWorldMatrixDeterminant", 0),
    field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"), field("AbstractMeshDataInfo", "_currentLOD", "map"),
    field("AbstractMeshDataInfo", "_wasActiveLastFrame", "boolean"), field("AbstractMeshDataInfo", "_isActiveIntermediate", "boolean"),
    field("AbstractMeshDataInfo", "_onlyForInstancesIntermediate", "boolean"), field("AbstractMeshDataInfo", "_actAsRegularMesh", "boolean"),
    method("AbstractMesh", "_preActivateForIntermediateRendering", 1), method("AbstractMesh", "_activate", 2), method("AbstractMesh", "_postActivate", 0),
    field("AbstractMesh", "_renderingGroup", "null"), field("AbstractMesh", "_renderId", "number"), referenced("AbstractMesh", "_edgesRenderer"),
    field("Node", "_nodeDataStorage", "object"), field("Mesh", "_internalMeshDataInfo", "object"), referenced("InstancedMesh", "_currentLOD"),
    referenced("SubMesh", "_renderingMesh"), referenced("SubMesh", "_wasDispatched"),
    field("RenderingGroup", "_opaqueSubMeshes", "object"), field("RenderingGroup", "_alphaTestSubMeshes", "object"),
    field("RenderingGroup", "_transparentSubMeshes", "object"), field("RenderingGroup", "_depthOnlySubMeshes", "object"),
    field("RenderingGroup", "_edgesRenderers", "object"), field("RenderingGroup", "_empty", "boolean"),
    field("RenderingManager", "_renderingGroups", "array"), field("RenderingManager", "_disableDepthPrePass", "boolean"),
    field("ObjectRenderer", "_prepareRenderingManager", "function"), field("ObjectRenderer", "_renderingManager", "object"),
    field("ObjectRenderer", "_activeMeshes", "object"), field("ObjectRenderer", "_activeBoundingBoxes", "object"),
    referenced("ObjectRenderer", "_defaultRenderListPrepared"), field("ObjectRenderer", "_isFrozen", "boolean"),
    field("ObjectRenderer", "_renderPassIds", "array"), field("ObjectRenderer", "_scene", "object"),
    field("Scene", "_activeMeshesFrozen", "boolean"), method("Scene", "_prepareSkeleton", 1),
    method("BoundingBoxRenderer", "_preActiveMesh", 1), method("BoundingBoxRenderer", "_evaluateSubMesh", 2),
    method("Mesh", "_registerInstanceForRenderId", 2),
    patched("Mesh", "_registerInstanceForRenderId", "a source's visible-instance record starts anew with each Engine frame, and it is told to have drawn instances",
      ["visibleInstancesFrameId", "hasDrawnInstances"]),
    patched("Mesh", "isReady", "a mesh is asked for the program it draws with (`hasInstances`), its instances gone or not", ["this.hasInstances"]),
    patched("Scene", "isReady", "the Scene's mesh stages are asked for the same program (`hasInstances`)", ["mesh.hasInstances"]),
    // `visible-instance-lists.test.ts` draws what these give; both read what an evaluation leaves in the source's record.
    patched("Mesh", "_preActivateForIntermediateRendering", "a frame that registers no instance of a source leaves no earlier frame's list to fall back to, but that of frozen queues",
      ["visibleInstancesFrameId", "defaultRenderId = renderId", "defaultRenderId > -2"]),
    patched("Mesh", "_getInstancesRenderList", "a source evaluated without an instance, or that has none left, draws alone, by its instanced program",
      ["intermediateDefaultRenderId !== currentRenderId", ".instances.length > 0", "_NoVisibleInstances"]),
  ],
  "light-free-meshes.ts": [
    referenced("Scene", "_defaultMaterial"), field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"),
    referenced("AbstractMesh", "_materialForRenderPass"),
    patched("AbstractMesh", "_markSubMeshesAsLightDirty", "a mesh `Scene._lightFreeMesh` names is not marked light-dirty", ["_lightFreeMesh"]),
  ],
  "light-neutral-tasks.ts": [method("FrameGraphObjectRendererTask", "_setLightsForShadow", 0)],
  "logical-scene-texture-block.ts": [field("CurrentScreenBlock", "_samplerName", "string")],
  "material-compiler.ts": [
    statics("NodeMaterial", "_BuildIdGenerator", "number"), field("NodeMaterial", "_buildIsInProgress", "boolean"),
    method("NodeMaterial", "_finishBuildProcess"),
    field("NodeMaterial", "_buildWasSuccessful", "boolean"),
  ],
  "material-graph-copy.ts": [
    referenced("NodeMaterial", "_sharedData"), referenced("NodeMaterial", "_vertexCompilationState"), referenced("NodeMaterial", "_fragmentCompilationState"),
    field("NodeMaterial", "_vertexOutputNodes", "array"), field("NodeMaterial", "_fragmentOutputNodes", "array"), field("NodeMaterial", "_optimizers", "array"),
    field("NodeMaterial", "_buildId", "number"), field("NodeMaterial", "_buildWasSuccessful", "boolean"), field("NodeMaterial", "_buildIsInProgress", "boolean"),
    field("NodeMaterial", "_animationFrame", "number"), field("NodeMaterial", "attachedBlocks", "array"),
    accessor("NodeMaterialConnectionPoint", "_connectedPoint"), field("NodeMaterialConnectionPoint", "_ownerBlock", "object"),
    referenced("TextureBlock", "_texture"),
  ],
  "mesh-environment.ts": [
    method("PBRBaseMaterial", "isReadyForSubMesh"), method("PBRBaseMaterial", "bindForSubMesh", 3),
    method("NodeMaterial", "isReadyForSubMesh"), method("NodeMaterial", "bindForSubMesh", 3),
    field("Scene", "_environmentTexture", "null"), accessor("SubMesh", "_drawWrapper"), field("DrawWrapper", "_forceRebindOnNextCall", "boolean"),
  ],
  "material-dirty-batch.ts": [
    // A batch marks what these mark, over the draw wrappers it found once.
    method("Material", "_markAllSubMeshesAsDirty", 1), method("Material", "markDirty"), method("Material", "markAsDirty", 1),
    field("Material", "_drawCacheVersion", "number"), field("Material", "_blockDirtyMechanism", "boolean"), field("Material", "_materialContext"),
    field("SubMesh", "_drawWrappers", "array"), field("DrawWrapper", "_wasPreviouslyReady", "boolean"),
    field("DrawWrapper", "_wasPreviouslyUsingInstances"), field("DrawWrapper", "_forceRebindOnNextCall", "boolean"),
  ],
  "mesh-file-axes.ts": [field("AbstractMesh", "_masterMesh", "null")],
  "model-container.ts": [field("Node", "_internalMetadata")],
  "model-lod.ts": [
    referenced("InstancedMesh", "_currentLOD"), field("TransformNode", "_worldMatrix"),
    patched("ObjectRenderer", "_prepareRenderingManager", "an instance registers by its own camera's level when another camera of the frame selected another",
      ["mesh._currentLOD = meshToRender"]),
  ],
  "multisample-present.ts": [
    referenced("Engine", "_gl"), field("Engine", "_currentFramebuffer", "null"), field("FrameGraphTask", "_frameGraph", "object"),
    referenced("InternalTexture", "_hardwareTexture"),
  ],
  "nearest-textures.ts": [field("SubMesh", "_drawWrappers", "array"), field("DrawWrapper", "_forceRebindOnNextCall", "boolean")],
  "node-handover.ts": [
    referenced("RuntimeAnimation", "_target"), referenced("RuntimeAnimation", "_activeTargets"), referenced("RuntimeAnimation", "_directTarget"),
    method("RuntimeAnimation", "_preparePath"),
  ],
  "node-material-build-walk.ts": [
    method("NodeMaterial", "_initializeBlock"), method("NodeMaterial", "_finishBuildProcess"), method("NodeMaterial", "_resetDualBlocks"),
  ],
  "node-material-particles.ts": [
    // `prepareNodeMaterialParticleBindings` throws on another arity.
    method("NodeMaterial", "_createEffectForParticles", 6), method("NodeMaterial", "_checkInternals"),
    referenced("ThinParticleSystem", "_customWrappers"), method("GPUParticleSystem", "_recreateUpdateEffect"),
    patched("NodeMaterial", "_createEffectForParticles", "the particle Effect is created in the material's shader language",
      ["particleSystem, this.shaderLanguage"]),
  ],
  "draw-batch-world-block.ts": [
    referenced("NodeMaterial", "_buildId"), referenced("NodeMaterial", "_vertexCompilationState"), referenced("NodeMaterial", "_fragmentCompilationState"),
    field("SubMesh", "_drawWrappers", "array"),
  ],
  "open-alpha.ts": [field("Engine", "_alphaState", "object"), field("AlphaState", "_blendFunctionParameters", "array")],
  "overlay-draw-batcher.ts": [
    field("Scene", "_blockEntityCollection", "boolean"), method("Mesh", "_getInstancesRenderList"), field("SubMesh", "_id", "number"),
    field("Mesh", "_instanceDataStorage", "object"), field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"),
    field("AbstractMeshDataInfo", "_isActive", "boolean"), field("AbstractMeshDataInfo", "_isActiveIntermediate", "boolean"),
    referenced("Mesh", "_userInstancedBuffersStorage"), referenced("Mesh", "_occlusionDataStorage"),
  ],
  "overlay-visual-style.ts": [method("MaterialPluginBase", "_enable"), referenced("MaterialPluginBase", "_material")],
  "owned-effect-retirement.ts": [
    referenced("Effect", "_refCount"),
    // The same never-delete-a-linking-program rule, for wrappers Babylon disposes itself (render.md).
    patched("DrawWrapper", "dispose", "a deferred dispose keeps an Effect whose program still links until it settles", ["DisposeOnceLinked"]),
  ],
  "owned-post-process.ts": [method("Effect", "_isReadyInternal", 0), method("Effect", "_checkIsReady"), referenced("Effect", "_refCount"), referenced("PostProcess", "_effectWrapper")],
  "particle-effect-scale.ts": [
    // `installParticleGraphEffectScale`: a creation-queue item after `_sizeCreation`, the recycle swap, the vertex writer.
    field("ThinParticleSystem", "_sizeCreation", "object"), field("ThinParticleSystem", "_particles", "array"),
    field("ThinParticleSystem", "recycleParticle", "function"), method("ThinParticleSystem", "_appendParticleVertex", 4),
    method("ThinParticleSystem", "_appendParticleVertices", 2), field("ThinParticleSystem", "_vertexData", "object"),
    field("ThinParticleSystem", "_vertexBufferSize", "number"), method("ThinParticleSystem", "_createNewOnes", 1),
    referenced("ThinParticleSystem", "_createQueueStart"), method("Particle", "copyTo", 1),
  ],
  "particle-graph-blocks.ts": [
    referenced("NodeParticleBlock", "_buildId"), method("ThinParticleSystem", "_fetchR", 5), referenced("Particle", "_properties"),
    field("NodeParticleConnectionPoint", "_storedFunction"), referenced("ThinParticleSystem", "_tempScaledUpdateSpeed"),
    referenced("ThinParticleSystem", "_updateQueueStart"),
  ],
  "particle-material-values.ts": [
    // A second vertex buffer beside a CPU system's own, and the names of what its vertex program reads.
    field("ThinParticleSystem", "_vertexBuffers", "object"), field("ThinParticleSystem", "_particles", "array"), field("ThinParticleSystem", "_capacity", "number"),
    field("ThinParticleSystem", "_useInstancing", "boolean"), referenced("ThinParticleSystem", "_emitterWorldMatrix"), referenced("ThinParticleSystem", "_vertexArrayObject"),
    method("ThinParticleSystem", "_createVertexBuffers", 0), method("ThinParticleSystem", "_appendParticleVertex", 4),
    accessor("ThinParticleSystem", "vertexShaderName"), accessor("GPUParticleSystem", "vertexShaderName"),
    method("ThinParticleSystem", "fillUniformsAttributesAndSamplerNames", 3), method("GPUParticleSystem", "fillUniformsAttributesAndSamplerNames", 3),
    referenced("GPUParticleSystem", "_platform"), method("WebGL2ParticleSystem", "createVertexBuffers", 2), referenced("GPUParticleSystem", "_attributesStrideSize"),
    field("GPUParticleSystem", "_renderVertexBuffers", "array"), ...referencedAll("GPUParticleSystem", "_velocityGradientsTexture", "_dragGradientsTexture"),
  ],
  "particle-mesh-shape.ts": [
    ...referencedAll("ThinParticleSystem", "_positionCreation", "_directionCreation", "_colorCreation"), referenced("Particle", "_properties"),
  ],
  "particle-service.ts": [
    method("ThinParticleSystem", "_calculateEmitRate"), field("ThinParticleSystem", "_drawWrappers", "array"),
    referenced("GPUParticleSystem", "_platform"), referenced("WebGL2ParticleSystem", "_updateEffect"), referenced("Effect", "_refCount"),
    field("ThinParticleSystem", "_started", "boolean"),
  ],
  "particle-spawn.ts": [referenced("ThinParticleSystem", "_updateQueueStart"), field("ThinParticleSystem", "_actualFrame", "number")],
  "particle-sprite-sheet.ts": [
    accessor("ThinParticleSystem", "_isAnimationSheetEnabled", true), referenced("ThinParticleSystem", "_sheetCreation"),
    referenced("ThinParticleSystem", "_updateQueueStart"), referenced("Particle", "_properties"),
  ],
  "particle-system-factory.ts": [
    // `gpuInternals` throws on another layout.
    field("GPUParticleSystem", "_currentActiveCount", "number"), field("GPUParticleSystem", "_writePointer", "number"),
    field("GPUParticleSystem", "_refreshColorGradient", "function"), field("GPUParticleSystem", "_refreshFactorGradient", "function"),
    ...referencedAll("GPUParticleSystem", "_sizeGradientsTexture", "_angularSpeedGradientsTexture", "_velocityGradientsTexture",
      "_limitVelocityGradientsTexture", "_dragGradientsTexture"),
    field("GPUParticleSystem", "_currentRenderId", "number"), method("GPUParticleSystem", "_recreateUpdateEffect"),
    referenced("ThinParticleSystem", "_shadersLoaded"),
    patched("GPUParticleSystem", "animate", "`paused` holds the simulation", ["this.paused"]),
    patched("GPUParticleSystem", "render", "`paused` draws the last buffers without simulating", ["this.paused"]),
    // `reset()` clears them so a paused frame after it draws nothing instead of binding released vertex arrays.
    patched("GPUParticleSystem", "render", "a paused frame without source or target buffers draws nothing",
      ["!this._sourceBuffer || !this._targetBuffer"]),
    referenced("GPUParticleSystem", "_sourceBuffer"), referenced("GPUParticleSystem", "_targetBuffer"),
    // `dispose()` releases the instanced wireframe index buffer Babylon leaves behind.
    referenced("GPUParticleSystem", "_linesIndexBufferUseInstancing"),
    // The Engine's random tables replace each system's own.
    referenced("GPUParticleSystem", "_randomTexture"), referenced("GPUParticleSystem", "_randomTexture2"),
    field("GPUParticleSystem", "_randomTextureSize", "number"),
  ],
  "particle-update-compiler.ts": [
    field("ThinParticleSystem", "_actualFrame", "number"), referenced("ThinParticleSystem", "_scaledUpdateSpeed"),
    field("ParticleInputBlock", "_contextualSource", "number"), field("ParticleInputBlock", "_systemSource", "number"),
    field("NodeParticleConnectionPoint", "_storedFunction"), referenced("ThinParticleSystem", "_updateQueueStart"), referenced("Particle", "_properties"),
  ],
  "planar-mirror.ts": [
    field("Scene", "_blockEntityCollection", "boolean"), method("Camera", "_getViewMatrix", 0), field("RenderTargetTexture", "_objectRenderer", "object"),
    referenced("RenderTargetTexture", "_renderTarget"), field("BaseTexture", "_texture", "null"),
  ],
  "pooled-model-leaves.ts": [field("Node", "_internalMetadata")],
  "pose-bounds.ts": [field("AbstractMesh", "_masterMesh", "null")],
  "presented-frame.ts": [referenced("Engine", "_gl")],
  "reflected-content.ts": [
    referenced("Geometry", "_indexBufferIsUpdatable"), referenced("NodeMaterial", "_sharedData"), field("Mesh", "_thinInstanceDataStorage", "object"),
    referenced("Mesh", "_userThinInstanceBuffersStorage"),
  ],
  "reflection-probes.ts": [
    referenced("Scene", "_forcedViewPosition"), referenced("BaseTexture", "_prefiltered"), referenced("InternalTexture", "_sphericalPolynomial"),
    field("BaseTexture", "_texture", "null"),
  ],
  "reflection-sun-shadows.ts": [referenced("Camera", "_refreshFrustumPlanes")],
  "registered-view-admission.ts": [method("Engine", "_renderFrame"), method("Engine", "_renderViews", 0), method("Engine", "_renderViewStep", 1)],
  "render-change-journal.ts": [
    method("TransformNode", "_afterComputeWorldMatrix", 0), method("AbstractMesh", "_afterComputeWorldMatrix", 0),
    method("Node", "_syncParentEnabledState", 0), accessor("Node", "isVisible", true), accessor("Node", "inheritVisibility", true),
    accessor("AbstractMesh", "visibility", true), method("AbstractMesh", "_setMaterial", 1), method("AbstractMesh", "setMaterialForRenderPass", 2),
    accessor("AbstractMesh", "renderingGroupId", true), accessor("AbstractMesh", "layerMask", true), accessor("AbstractMesh", "hasVertexAlpha", true),
    method("Mesh", "addLODLevel"), method("Mesh", "removeLODLevel", 1), method("Geometry", "_notifyUpdate", 1), method("Geometry", "applyToMesh", 1),
    method("Geometry", "releaseForMesh", 2), method("Geometry", "setVerticesBuffer"), method("Geometry", "removeVerticesData", 1),
    method("Geometry", "setIndices"), method("Geometry", "setIndexBuffer"),
    field("Node", "_scene", "object"), field("Geometry", "_scene", "object"), field("Node", "_children", "null"),
    field("Node", "_nodeDataStorage", "object"), field("Geometry", "_meshes", "array"),
  ],
  "render-frame-report.ts": [field("Engine", "_drawCalls", "object")],
  "render-diagnostics.ts": [field("Engine", "_features", "object")],
  "render-target-capture.ts": [
    referenced("BaseTexture", "_gammaSpace"), method("SubMesh", "_getDrawWrapper"), field("RenderTargetTexture", "_objectRenderer", "object"),
    method("Geometry", "_releaseVertexArrayObject"), method("SubMesh", "_removeDrawWrapper"), field("BaseTexture", "_texture", "null"),
    field("DrawWrapper", "_wasPreviouslyReady", "boolean"),
  ],
  "render-target-depth.ts": [
    referenced("RenderTargetWrapper", "_generateDepthBuffer"), field("Engine", "_currentRenderTarget", "null"), referenced("Engine", "_gl"),
  ],
  "render-target-resource-cost.ts": [
    referenced("WebGLHardwareTexture", "_MSAARenderBuffers"), referenced("WebGLRenderTargetWrapper", "_depthStencilBuffer"),
    referenced("RenderTargetWrapper", "_generateStencilBuffer"), referenced("InternalTexture", "_hardwareTexture"),
  ],
  "repeated-frames.ts": [
    field("Engine", "_boundTexturesCache", "object"), field("Engine", "_currentTextureChannel", "number"), referenced("Engine", "_currentEffect"), referenced("Engine", "_currentProgram"),
    referenced("Effect", "_samplerList"), referenced("Effect", "_samplers"), referenced("Effect", "_pipelineContext"), referenced("InternalTexture", "_hardwareTexture"),
  ],
  "resource-cache.ts": [
    field("InternalTexture", "_references", "number"), field("InternalTexture", "_source", "number"),
    patched("KhronosTextureContainer2", "_uploadAsync", "a texture disposed while its KTX2 decoded is not uploaded", ["_hardwareTexture"]),
  ],
  "sample-discard.ts": [
    referenced("WebGLRenderTargetWrapper", "_MSAAFramebuffer"), referenced("RenderTargetWrapper", "_generateStencilBuffer"), referenced("Engine", "_gl"),
    field("Engine", "_currentRenderTarget", "null"),
  ],
  // A sphere's world radius comes from here alone; the patch only raises it.
  "scaled-sphere-bounds.ts": [method("BoundingSphere", "_update", 1), field("BoundingSphere", "radiusWorld", "number")],
  "scene-effects-graph.ts": referencedAll("ThinBloomEffect", "_downscale", "_blurX", "_blurY", "_merge"),
  "scene-game-time.ts": [referenced("Scene", "_animationTimeLast")],
  "scene-loader.ts": [statics("Mesh", "_GetDefaultSideOrientation", "function", 1), referenced("Mesh", "_originalBuilderSideOrientation")],
  "scene-perf.ts": [
    referenced("MaterialDefines", "_areLightsDisposed"), accessor("SubMesh", "_drawWrapperOverride"), method("SubMesh", "_getDrawWrapper"),
    method("Material", "_getDrawWrapper"), field("Scene", "_isReadyChecks", "array"), field("Scene", "_isReadyForMeshStage", "object"),
    field("Scene", "_pendingData", "array"), referenced("PushMaterial", "_renderId"), field("Material", "_storeEffectOnSubMeshes", "boolean"),
    field("DrawWrapper", "_wasPreviouslyReady", "boolean"),
  ],
  "scene-readiness-signal.ts": [referenced("Scene", "_activeCamera")],
  "scene-texture-references.ts": [referenced("Scene", "_ltcTextures")],
  "screen-shadows.ts": [field("FrameGraphTask", "_frameGraph", "object")],
  "shadow-allocation-validation.ts": [
    referenced("WebGLRenderTargetWrapper", "_depthStencilBuffer"), referenced("WebGLRenderTargetWrapper", "_framebuffer"),
    referenced("RenderTargetWrapper", "_generateStencilBuffer"), referenced("Engine", "_gl"), referenced("InternalTexture", "_hardwareTexture"),
  ],
  "settled-poses.ts": [
    ...["_isDirty", "_isWorldMatrixFrozen", "_infiniteDistance"].map((name) => field("TransformNode", name, "boolean")),
    ...["_position", "_rotation", "_scaling", "_cache", "_worldMatrix"].map((name) => field("TransformNode", name, "object")),
    field("TransformNode", "_billboardMode", "number"), field("TransformNode", "_parentUpdateId", "number"), field("TransformNode", "_childUpdateId", "number"),
    method("TransformNode", "_isSynchronized", 0), referenced("TransformNode", "worldMatrixCamera"), field("Scene", "_activeMeshesFrozen", "boolean"),
  ],
  "shadow-atlas.ts": [
    method("CascadedShadowGenerator", "_splitFrustum"), referenced("CascadedShadowGenerator", "_cascades"),
    method("ShadowGenerator", "_applyFilterValues", 0), method("RenderTargetTexture", "_bindFrameBuffer"), method("RenderTargetTexture", "_unbindFrameBuffer"),
    method("Engine", "_bindUnboundFramebuffer"), field("Scene", "_blockEntityCollection", "boolean"),
    field("ShadowGenerator", "_cachedDirection", "object"), field("ShadowGenerator", "_cachedPosition", "object"),
    ...referencedAll("CascadedShadowGenerator", "_cascadeMinExtents", "_cascadeMaxExtents", "_frustumLengths", "_viewSpaceFrustumsZ", "_numCascades",
      "_lightSizeUVCorrection", "_depthCorrection"),
    field("Engine", "_contextWasLost", "boolean"), method("ShadowGenerator", "_createTargetRenderTexture", 0), referenced("ShadowGenerator", "_currentFaceIndex"),
    field("Engine", "_currentFramebuffer", "null"), referenced("ShadowGenerator", "_currentRenderId"), field("Engine", "_currentRenderTarget", "null"),
    referenced("RenderTargetWrapper", "_depthStencilTexture"), field("Engine", "_features", "object"), field("ShadowGenerator", "_filter", "number"),
    referenced("WebGLRenderTargetWrapper", "_framebuffer"), method("ShadowGenerator", "_getCamera"), method("ShadowGenerator", "_initializeGenerator", 0),
    method("ShadowGenerator", "_initializeShadowMap", 0), field("Engine", "_integerMRTAttachmentsMask", "number"),
    method("ShadowGenerator", "_isReadyCustomDefines", 3), field("ShadowGenerator", "_light", "object"), method("Light", "_markMeshesAsLightDirty"),
    field("RenderTargetTexture", "_objectRenderer", "object"), field("ShadowGenerator", "_projectionMatrix", "object"),
    method("RenderTargetTexture", "_rebuild", 0), referenced("RenderTargetTexture", "_renderTarget"), field("ShadowGenerator", "_scene", "object"),
    field("Light", "_shadowGenerators"), field("ShadowGenerator", "_shadowMap", "object"), field("BaseTexture", "_texture", "null"),
    patched("CascadedShadowGenerator", "_computeMatrices", "each cascade snaps to its own tile size (`_cascadeMapSizes`)", ["_cascadeMapSizes"]),
  ],
  // Asks a caster's depth readiness in the shadow map's own passes, as `forceCompilation` does.
  "shadow-caster-variants.ts": [method("ShadowGenerator", "_isReadyForShadowMap", 2)],
  "shadow-controller.ts": [
    field("ObjectRenderer", "_currentRefreshId", "number"), field("RenderTargetTexture", "_objectRenderer", "object"),
    field("Engine", "_features", "object"), field("Scene", "_intermediateRendering", "boolean"), method("Light", "_markMeshesAsLightDirty"),
    method("RenderTargetTexture", "_shouldRender"),
  ],
  "shadow-map-factory.ts": [
    field("Scene", "_blockEntityCollection", "boolean"), field("RenderTargetTexture", "_objectRenderer", "object"),
    field("Light", "_shadowGenerators"), field("ShadowGenerator", "_shadowMap", "object"),
  ],
  "shadow-map-refresh.ts": [
    referenced("Scene", "_defaultMaterial"), referenced("Geometry", "_indexBufferIsUpdatable"), field("Mesh", "_thinInstanceDataStorage", "object"),
    referenced("Mesh", "_userThinInstanceBuffersStorage"),
  ],
  "shadow-material-policy.ts": [
    referenced("MaterialPluginManager", "_plugins"), field("Mesh", "_thinInstanceDataStorage", "object"),
    referenced("Mesh", "_userThinInstanceBuffersStorage"),
  ],
  "shadow-mesh-policy.ts": [
    accessor("Scene", "_hasDefaultMaterial"), field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"),
    referenced("AbstractMesh", "_materialForRenderPass"),
  ],
  "shadow-retained-casters.ts": [
    field("Scene", "_activeIndices", "object"), field("ShadowGenerator", "_cachedDirection", "object"), field("ShadowGenerator", "_cachedPosition", "object"),
    field("Engine", "_drawCalls", "object"), method("Material", "_getEffectiveOrientation"), method("AbstractMesh", "_getWorldMatrixDeterminant"),
    method("ShadowGenerator", "_getCamera"), referenced("Engine", "_gl"), field("ShadowGenerator", "_prepareShadowDefines", "function"),
    method("Engine", "_releaseBuffer"), method("Engine", "_resetIndexBufferBinding"), method("Engine", "_resetVertexBufferBinding"),
    // Repeats the uniforms Babylon's own caster draw sets.
    field("ShadowGenerator", "_renderSubMeshForShadowMap", "function"),
  ],
  "shared-index-buffer.ts": [field("Geometry", "_indexBuffer")],
  "shared-outline-mask.ts": [
    field("PBRBaseMaterial", "_alphaCutOff", "number"), method("Mesh", "_bind"), method("SubMesh", "_getDrawWrapper"),
    method("Material", "_getEffectiveOrientation"), method("Mesh", "_getInstancesRenderList"), method("AbstractMesh", "_getWorldMatrixDeterminant"),
    field("SubMesh", "_id", "number"), field("AbstractMesh", "_internalAbstractMeshDataInfo", "object"), field("AbstractMeshDataInfo", "_isActiveIntermediate", "boolean"),
    field("PBRBaseMaterial", "_opacityTexture", "null"), field("StandardMaterial", "_opacityTexture", "null"),
    method("Mesh", "_processRendering"), method("Geometry", "_releaseVertexArrayObject"), method("SubMesh", "_removeDrawWrapper"),
    field("PBRBaseMaterial", "_useAlphaFresnel", "boolean"), field("PBRBaseMaterial", "_useAlphaFromAlbedoTexture", "boolean"),
    // Read by name: which blocks decide a variant's program.
    referenced("NodeMaterial", "_sharedData"),
  ],
  "shared-outline-task.ts": [field("FrameGraphTask", "_frameGraph", "object"), method("FrameGraphObjectRendererTask", "_prepareRendering", 2)],
  "shared-outline.ts": [
    field("DrawWrapper", "_forceRebindOnNextCall", "boolean"), method("SubMesh", "_getDrawWrapper"), field("AbstractMesh", "_masterMesh", "null"),
    method("Mesh", "_processInstancedBuffers", 2), referenced("Mesh", "_userInstancedBuffersStorage"), method("Mesh", "_invalidateInstanceVertexArrayObject"),
  ],
  "skybox.ts": [referenced("InternalTexture", "_sphericalPolynomial")],
  "spatial-effects-graph.ts": [field("FrameGraphTask", "_frameGraph", "object")],
  "starting-state-draw.ts": [field("SubMesh", "_drawWrappers", "array"), referenced("Effect", "_refCount")],
  "texture-quality.ts": [
    method("MaterialPluginBase", "_enable"),
    // Texture Sample LOD: the sample call carries the LOD; written again after it, it declared a second variable.
    patched("TextureBlock", "_writeTextureRead", "the LOD is passed once, inside the sample call", ["_generateTextureSample"], ["_samplerLodSuffix"]),
    patched("TextureBlock", "_generateTextureLookup", "the LOD is passed once, inside the sample call", ["_generateTextureSample"], ["_samplerLodSuffix"]),
  ],
  "target-scene-color.ts": [
    referenced("Engine", "_gl"), method("Engine", "_bindTextureDirectly"), field("RenderTargetTexture", "_objectRenderer", "object"), field("RenderingGroup", "_renderTransparent", "function"),
  ],
  "transparent-depth-pre-pass.ts": [
    statics("RenderingGroup", "_RenderSorted", "function", 6), field("Scene", "_activeMeshesFrozenButKeepClipping", "boolean"),
    field("SubMesh", "_isDisposed", "boolean"), method("SubMesh", "_isRetired", 0), field("SubMesh", "_alphaIndex", "number"), field("SubMesh", "_distanceToCamera", "number"), referenced("Scene", "_frustumPlanes"),
    field("RenderingGroup", "_transparentSortCompareFn"),
  ],
  "unlit-material.ts": [method("NodeMaterial", "_prepareDefinesForAttributes", 2), method("ImageProcessingConfiguration", "_updateParameters")],
  "variant-first-draws.ts": [field("Engine", "_compiledEffects", "object"), referenced("Effect", "_isDisposed")],
  "view-occlusion.ts": [method("SubMesh", "_getDrawWrapper")],
  "water-fft.ts": [referenced("Engine", "_gl")],
  "water-scene-copy.ts": [field("FrameGraphTask", "_frameGraph", "object"), field("FrameGraphTask", "_name", "string")],
  "webgl-call-timer.ts": [referenced("Engine", "_gl")],
  "webgl-draw-stub.ts": [referenced("Engine", "_gl"), field("Engine", "_compiledEffects", "object")],
};

const SOURCE_CACHE = new Map<string, string>();
const BABYLON = createRequire(import.meta.url).resolve("@babylonjs/core/package.json").slice(0, -"package.json".length);

/** The source of `owner`'s class and every class it extends, plus the extension modules that augment it. */
function ownerSource(name: OwnerName): string {
  let text = SOURCE_CACHE.get(name);
  if (text !== undefined) return text;
  const parts: string[] = [];
  for (let cls: unknown = OWNERS[name].cls; typeof cls === "function" && cls !== Function.prototype; cls = Object.getPrototypeOf(cls)) {
    parts.push(Function.prototype.toString.call(cls));
  }
  for (const file of EXTENSION_SOURCES[name] ?? []) parts.push(readFileSync(BABYLON + file, "utf8"));
  text = parts.join("\n");
  SOURCE_CACHE.set(name, text);
  return text;
}

function lookup(target: object, member: string): PropertyDescriptor | undefined {
  for (let at: object | null = target; at; at = Object.getPrototypeOf(at) as object | null) {
    const descriptor = Object.getOwnPropertyDescriptor(at, member);
    if (descriptor) return descriptor;
  }
  return undefined;
}

function typeOf(value: unknown): ValueType | "undefined" | "other" {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (value instanceof Map) return "map";
  const type = typeof value;
  return type === "number" || type === "boolean" || type === "function" || type === "object" || type === "undefined" || type === "string"
    ? type : "other";
}

/** Why `row` does not hold, or null when it does. */
function violation(row: Row, instance: (owner: OwnerName) => object): string | null {
  const spec: OwnerSpec = OWNERS[row.owner];
  const prototype = spec.cls.prototype as object;
  switch (row.kind) {
    case "method": {
      const value = lookup(prototype, row.member)?.value as unknown;
      if (typeof value !== "function") return "is not a prototype method";
      if (row.arity !== undefined && (value as (...args: unknown[]) => unknown).length !== row.arity)
        return `takes ${(value as (...args: unknown[]) => unknown).length} parameters, not ${row.arity}`;
      return null;
    }
    case "static": {
      const value = lookup(spec.cls, row.member)?.value as unknown;
      if (typeOf(value) !== row.type) return `is ${typeOf(value)}, not a static ${row.type}`;
      if (row.arity !== undefined && (value as (...args: unknown[]) => unknown).length !== row.arity)
        return `takes ${(value as (...args: unknown[]) => unknown).length} parameters, not ${row.arity}`;
      return null;
    }
    case "accessor": {
      const descriptor = lookup(prototype, row.member);
      if (!descriptor?.get) return "is not a prototype getter";
      return row.setter && !descriptor.set ? "has no setter" : null;
    }
    case "field": {
      const object = instance(row.owner);
      if (!(row.member in object)) return "is not set on a new instance";
      const actual = typeOf((object as Record<string, unknown>)[row.member]);
      if (actual === "undefined" && !row.type) return null;
      return row.type && actual !== row.type ? `is ${actual} on a new instance, not ${row.type}` : null;
    }
    case "referenced":
      return new RegExp(`\\.${row.member}\\b`).test(ownerSource(row.owner)) ? null : "is not referenced by the class or its extensions";
    case "patched": {
      const value = lookup(prototype, row.member)?.value as unknown;
      if (typeof value !== "function") return "is not a prototype method";
      const source = Function.prototype.toString.call(value);
      const missing = row.has.filter((marker) => !source.includes(marker));
      const stale = (row.lacks ?? []).filter((marker) => source.includes(marker));
      if (missing.length || stale.length) return `lacks the patch (${row.why}): ${[...missing, ...stale.map((marker) => `still ${marker}`)].join(", ")}`;
      return null;
    }
  }
}

describe("Babylon 9.40 internals the renderer depends on", () => {
  let context: Context;
  const instances = new Map<OwnerName, object>();
  const instance = (owner: OwnerName): object => {
    let made = instances.get(owner);
    if (made) return made;
    const make = (OWNERS[owner] as OwnerSpec).make;
    if (!make) throw new Error(`${owner} has no instance factory for a field row; list the member as referenced instead`);
    made = make(context);
    instances.set(owner, made);
    return made;
  };

  beforeAll(() => {
    // NullEngine has no attachment layouts, which frame graph tasks build in their constructors.
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    const scene = new Scene(engine);
    context = {
      engine, scene, box: CreateBox("contract box", { size: 1 }, scene), frameGraph: new FrameGraph(scene),
      particles: new ParticleSystem("contract particles", 4, scene), light: new DirectionalLight("contract light", new Vector3(0, -1, 0), scene),
    };
  });
  afterAll(() => {
    vi.restoreAllMocks();
    context.engine.dispose();
  });

  it.each(Object.keys(INVENTORY))("%s", (file) => {
    const failures: string[] = [];
    for (const row of INVENTORY[file]!) {
      const reason = violation(row, instance);
      if (reason) failures.push(`${file} depends on Babylon ${row.owner}.${row.member} (${row.kind}), which ${reason}`);
    }
    expect(failures).toEqual([]);
  });
});

/**
 * `PARTICLE_VERTEX_SIZE_OFFSET` (particle-effect-scale.ts) scales the drawn size where Babylon writes it: size X and Y
 * at floats 8 and 9 of every vertex copy, in each configuration a Particle Graph slot can have.
 */
describe("Babylon 9.40 CPU particle vertex layout", () => {
  let engine: NullEngine;
  let scene: Scene;
  beforeAll(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });
  afterAll(() => engine.dispose());

  type Layout = { _useInstancing: boolean; _vertexData: Float32Array; _vertexBufferSize: number;
    _createVertexBuffers: () => void; _appendParticleVertices: (offset: number, particle: Particle) => void };
  it.each([
    { name: "Camera Facing", billboardMode: PARTICLE_BILLBOARD_MODES.all },
    { name: "Y Axis", billboardMode: PARTICLE_BILLBOARD_MODES.y },
    { name: "Stretched (adds a direction)", billboardMode: PARTICLE_BILLBOARD_MODES.stretched },
    { name: "Sprite Sheet (adds a cell index)", billboardMode: PARTICLE_BILLBOARD_MODES.all, sheet: true },
    { name: "ramp gradients (adds remap data)", billboardMode: PARTICLE_BILLBOARD_MODES.stretched, ramp: true, sheet: true },
  ].flatMap((config) => [true, false].map((instancing) => ({ ...config, instancing }))))("$name, instancing $instancing", (config) => {
    const system = new ParticleSystem("layout", 4, scene, null, config.sheet === true);
    const layout = system as unknown as Layout;
    system.isBillboardBased = true;
    system.billboardMode = config.billboardMode;
    if (config.ramp) system.useRampGradients = true;
    layout._useInstancing = config.instancing;
    layout._createVertexBuffers();
    const particle = new Particle(system);
    particle.position.set(1, 2, 3);
    particle.size = 2;
    particle.scale.set(3, 5);
    particle.remapData = new Vector4(0.1, 0.2, 0.3, 0.4);
    layout._appendParticleVertices(0, particle);
    const copies = config.instancing ? 1 : 4;
    for (let copy = 0; copy < copies; copy += 1) {
      const base = copy * layout._vertexBufferSize;
      expect([...layout._vertexData.subarray(base, base + 3)]).toEqual([1, 2, 3]);
      expect([layout._vertexData[base + 8], layout._vertexData[base + 9]]).toEqual([6, 10]);
    }
    system.dispose();
  });
});

/**
 * A Lattice cage that mirrors a mesh stands in for methods of that one mesh (`setMeshWindingTurned`). Each case gives a
 * mesh an own property and checks that Babylon follows it: a pass that kept the determinant, or asked the class,
 * would cull the wrong side with no other sign.
 */
describe("a mesh's own answers about its winding, which Babylon's passes ask", () => {
  type Winding = { _getWorldMatrixDeterminant(): number; _getDrawSideOrientation(material: StandardMaterial, effective?: AbstractMesh): number };
  const own = (mesh: AbstractMesh) => mesh as unknown as Winding;
  function fixture() {
    const engine = new NullEngine(), scene = new Scene(engine);
    scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
    scene.updateTransformMatrix(true);
    const box = MeshBuilder.CreateBox("box", {}, scene), material = new StandardMaterial("material", scene);
    box.material = material;
    const states = vi.spyOn(engine, "setState");
    /** Whether the last draw `draw` made was told to turn the winding round. */
    const reversed = (draw: () => void) => {
      states.mockClear();
      scene.incrementRenderId();
      draw();
      expect(states).toHaveBeenCalled();
      return states.mock.calls.at(-1)![3];
    };
    return { engine, scene, box, material, reversed };
  }

  it("Mesh.render turns the winding for a negative determinant of the mesh it draws, by the mesh's own side", async () => {
    const { engine, box, material, reversed } = fixture();
    await material.forceCompilationAsync(box);
    const draw = () => { box.render(box.subMeshes[0]!, false); };
    const plain = reversed(draw), side = own(box)._getDrawSideOrientation(material);
    own(box)._getWorldMatrixDeterminant = () => -1;
    expect(own(box)._getDrawSideOrientation(material)).not.toBe(side);
    expect(reversed(draw)).toBe(!plain);
    own(box)._getDrawSideOrientation = () => side;
    expect(reversed(draw)).toBe(plain);
    engine.dispose();
  });

  it("ShadowGenerator turns the winding for a negative determinant of the mesh it draws", () => {
    const { engine, scene, box, reversed } = fixture();
    const generator = new ShadowGenerator(64, new DirectionalLight("sun", new Vector3(0, -1, 0), scene));
    const shadow = generator as unknown as { _renderSubMeshForShadowMap(subMesh: SubMesh): void };
    const draw = () => shadow._renderSubMeshForShadowMap(box.subMeshes[0]!);
    const plain = reversed(draw);
    own(box)._getWorldMatrixDeterminant = () => -1;
    expect(reversed(draw)).toBe(!plain);
    engine.dispose();
  });

  it("InstancedMesh._activate batches an instance while its answer and its source's have one sign", () => {
    const { engine, scene, box } = fixture();
    const instance = box.createInstance("instance");
    const alone = () => {
      instance.getLOD(scene.activeCamera!);
      instance._activate(scene.getRenderId(), false);
      return instance._internalAbstractMeshDataInfo._actAsRegularMesh;
    };
    expect(alone()).toBe(false);
    own(instance)._getWorldMatrixDeterminant = () => -1;
    expect(alone()).toBe(true);
    own(box)._getWorldMatrixDeterminant = () => -1;
    expect(alone()).toBe(false);
    engine.dispose();
  });
});
