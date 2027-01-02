import type { Camera } from "@babylonjs/core/Cameras/camera";
import { UNITS_PER_METRE } from "@haptic/core";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import type { Scene } from "@babylonjs/core/scene";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphCullObjectsTask } from "@babylonjs/core/FrameGraph/Tasks/Misc/cullObjectsTask";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";
import { FrameGraphCopyToBackbufferColorTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToBackbufferColorTask";
import { FrameGraphCopyToTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToTextureTask";
import { HasStencilAspect } from "@babylonjs/core/Materials/Textures/textureHelper.functions";
import "@babylonjs/core/Shaders/postprocess.vertex";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import { ManagedShadowObjectRendererTask } from "./framegraph-managed-shadows";
import { fragmentDiscards } from "./full-target-clear";
import { meshReadsSceneColor, sceneHasColorMaterials } from "./material-scene-color";
import type { LateSurfaces } from "./material-scene-depth";
import { LightNeutralObjectRendererTask } from "./light-neutral-tasks";
import {
  availableManagedRenderBytes, beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease,
} from "./managed-render-resources";
import { retireOwnedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";
import { sceneWaterQualityDeviceClamp } from "./render-settings";
import { managedRenderTextureResource, renderTargetAllocationBytes } from "./render-target-resource-cost";
import { TransparentSplitList } from "./transparent-split-list";
import { sceneWaterSamplesSceneCopy, waterMeshSamplesSceneCopy } from "./water-mesh";
import type { WaterQualityDeviceClamp } from "./water-quality-device";
import { sceneViewRenderSize } from "./scene-output-scale";

/**
 * Linear view depth, in metres, written for sky / far-plane pixels. The copy stores view depth in metres (world units
 * divided by `UNITS_PER_METRE`), which half floats hold out to 65 km, and readers scale it back to world units. Real
 * depths are clamped to it. RGBA16F stores it as its nearest half float, 64992; readers treat a copy alpha at or above
 * 0.9 × this value as sky (water-node-blocks.ts, water-shader-chunks.ts).
 */
export const WATER_SCENE_COPY_SKY_DEPTH = 65000;
const WATER_SCENE_COPY_SHADER = "hapticWaterSceneCopy";

/**
 * One view's opaque scene copy, sampled in that view's transparent pass by built-in water
 * (`waterSceneCopyForPass`) and by Materials that read the scene's color (`sceneColorForPass`).
 */
export interface WaterSceneCopy {
  /**
   * RGBA16F, CLAMP, bilinear: rgb = linear scene colour after the opaque pass;
   * a = positive linear view depth of the nearest surface in each texel's
   * footprint, WATER_SCENE_COPY_SKY_DEPTH for sky. Its internal texture is
   * attached when the graph builds, before the graph ever draws.
   */
  readonly texture: ThinTexture;
  /** 1 / full output size in pixels: the copy's uv = fragment position × invSize. */
  readonly invSize: readonly [number, number];
  /** Copy resolution relative to the output (device-effective Refraction Resolution). */
  readonly scale: number;
  /** Process-unique; changes whenever `texture` is (re)attached or the output is resized. */
  readonly revision: number;
}

/**
 * What a pass that draws the scene into a target of its own gives Materials that read its color: a plain copy of that
 * target (`target-scene-color.ts`).
 */
export interface TargetSceneColorEntry {
  /** In the target's own encoding, clamped and bilinear. Its alpha is the target's. */
  readonly texture: ThinTexture;
  /** 1 / the target's size in pixels. */
  readonly invSize: [number, number];
  readonly own: {
    /** The pass's programs write display color. */
    encoded: boolean;
    /** Its alpha where nothing drew: no picture of the scene, which something else stands in for. Null where it marks nothing. */
    openAlpha: 0 | 1 | null;
    /** The part of it that the pass draws, in uv from the middle of its first pixel to that of its last. */
    readonly within: [number, number, number, number];
  };
}

/** `water`: whether the water of the view's quality level reads it, and not only Materials. */
type RegistryEntry = { texture: ThinTexture; invSize: [number, number]; scale: number; revision: number; water: boolean };
const registries = new WeakMap<Scene, Map<number, RegistryEntry>>();
const targetEntries = new WeakMap<Scene, Map<number, TargetSceneColorEntry>>();
let revisions = 0;

/**
 * The scene's color for a render pass, or null. A ForwardSceneFrameGraph's "Forward transparent" pass has the view's
 * scene copy, and a pass that draws into a target of its own the copy of that target, which water does not read.
 */
export function sceneColorForPass(scene: Scene, renderPassId: number): WaterSceneCopy | TargetSceneColorEntry | null {
  return registries.get(scene)?.get(renderPassId) ?? targetEntries.get(scene)?.get(renderPassId) ?? null;
}

/** Gives the passes of `renderPassId` the color of their own target, until the function returned is called. */
export function registerTargetSceneColor(scene: Scene, renderPassId: number, entry: TargetSceneColorEntry): () => void {
  let entries = targetEntries.get(scene);
  if (!entries) targetEntries.set(scene, entries = new Map());
  entries.set(renderPassId, entry);
  return () => { if (entries.get(renderPassId) === entry) entries.delete(renderPassId); };
}

/**
 * The view's scene copy for water: null at a quality level without Refraction and Screen-Space Reflections, and in every
 * pass outside a view's frame graph, which keeps blended water.
 */
export function waterSceneCopyForPass(scene: Scene, renderPassId: number): WaterSceneCopy | null {
  const entry = registries.get(scene)?.get(renderPassId);
  return entry?.water ? entry : null;
}

/** Whether `renderPassId` is a main view's water pass, which samples a scene copy. */
export function isMainWaterPass(scene: Scene, renderPassId: number): boolean {
  return registries.get(scene)?.get(renderPassId)?.water === true;
}

/** Device-effective features that sample the copy (planar uses it for its screen-space fallback). */
function refractionDemand(clamp: WaterQualityDeviceClamp): boolean {
  return clamp.quality.refraction;
}
function screenSpaceDemand(clamp: WaterQualityDeviceClamp): boolean {
  const reflections = clamp.quality.reflections;
  return reflections === "screenSpace" || (reflections === "planar" && clamp.screenSpaceFallback);
}

/** Whether the water of `scene` samples a copy at the quality level it has. */
export function sceneWaterSamplesCopy(scene: Scene): boolean {
  const clamp = sceneWaterQualityDeviceClamp(scene), refraction = refractionDemand(clamp), screenSpace = screenSpaceDemand(clamp);
  return (refraction || screenSpace) && sceneWaterSamplesSceneCopy(scene, refraction, screenSpace);
}

/** A per-group clear would wipe the opaque depth before the transparent pass draws (groups share one depth buffer). */
function clearsDepthBetweenGroups(scene: Scene): boolean {
  if (!RenderingManager.AUTOCLEAR) return false;
  for (let group = 1; group < RenderingManager.MAX_RENDERINGGROUPS; group += 1) {
    const setup = scene.getAutoClearDepthStencilSetup(group);
    if (setup?.autoClear && setup.depth) return true;
  }
  return false;
}

/** An explicit colour/depth output the copy can sample directly; the backbuffer cannot be sampled. */
function sampleableOutput(camera: Camera): boolean {
  const depth = camera.outputRenderTarget?.depthStencilTexture;
  return depth !== null && depth !== undefined && !HasStencilAspect(depth.format);
}

/** A target dimension for an output dimension and scale, as FrameGraph resolves a percentage size. */
function copyDimension(output: number, scale: number): number {
  return Math.floor((scale * 100 * output) / 100);
}

/**
 * The copy scale the scene and view ask for, or 0: a Material that reads the
 * scene's color, whose copy is as large as the view, as it shows it for the
 * scene itself; or device-effective Refraction or a screen-space reflection
 * march with built-in water whose asset samples that feature (Refraction
 * above 0, or Object Reflections). Either way with half-float render targets, no per-group depth clear in groups 1–3, (when the output itself
 * cannot be sampled and an own colour/depth pair stands in) a cleared frame,
 * and an output large enough for a copy texel. Cheap and allocation-free: a
 * view compares it every frame and re-plans when it changes.
 */
export function waterSceneCopyDemand(scene: Scene, camera: Camera): number {
  const material = sceneHasColorMaterials(scene);
  if (!scene.getEngine().getCaps().textureHalfFloatRender) return 0;
  if (!material && !sceneWaterSamplesCopy(scene)) return 0;
  if (clearsDepthBetweenGroups(scene)) return 0;
  if (!sampleableOutput(camera) && !(scene.autoClear && scene.autoClearDepthAndStencil)) return 0;
  const scale = material ? 1 : sceneWaterQualityDeviceClamp(scene).quality.refractionScale;
  const { width, height } = sceneViewRenderSize(scene, camera.outputRenderTarget);
  if (copyDimension(width, scale) < 1 || copyDimension(height, scale) < 1) return 0;
  return scale;
}

/** Copy taps per axis: every source texel a downsampled texel covers at integer ratios (4×4 at 0.25). */
function copyTaps(scale: number): number {
  return scale >= 1 ? 1 : Math.min(4, Math.ceil(1 / scale - 1e-6));
}

/**
 * Whether the copy's colour comes from one filtered tap at each texel's centre instead of the tap grid: a downsampled
 * copy at a ratio that is not a whole number (High's 0.75), where the grid's taps fall between source texels and each
 * is itself a bilinear blend, so the box of them blurred the refracted bed over two to three source texels. Depth
 * keeps the grid, so silhouettes keep their nearest depth.
 */
function centredColor(scale: number): boolean {
  return scale < 1 && Math.abs(1 / scale - Math.round(1 / scale)) > 1e-6;
}

function registerWaterSceneCopyShaders(): void {
  ShaderStore.ShadersStore[`${WATER_SCENE_COPY_SHADER}PixelShader`] = `
varying vec2 vUV;
uniform sampler2D sceneColor;
uniform sampler2D sceneDepth;
uniform vec2 copyTexel;
uniform mat4 inverseProjection;
uniform vec2 depthRange;
uniform float reverseDepth;
uniform float decodeSrgb;
#include<helperFunctions>
float hapticNearer(float a, float b) { return reverseDepth > 0.5 ? max(a, b) : min(a, b); }
float hapticSky(float raw) { return reverseDepth > 0.5 ? step(raw, 0.0) : step(1.0, raw); }
// Decode each tap before averaging: display colour must not be averaged in sRGB.
vec3 hapticSceneColor(vec2 uv) {
  vec3 c = texture2D(sceneColor, uv).rgb;
  return decodeSrgb > 0.5 ? toLinearSpace(c) : c;
}
void main(void) {
  // HAPTIC_COPY_TAPS² taps spread evenly over this texel's footprint: at integer ratios, the
  // centre of every source texel it covers, so even a one-texel occluder keeps its depth. At other
  // ratios (HAPTIC_COPY_CENTRED_COLOR) colour is one filtered tap at the centre: the grid's taps would
  // each blend neighbouring source texels and blur the copy.
  vec3 rgb = vec3(0.0);
  vec3 surface = vec3(0.0);
  float surfaceTaps = 0.0;
  // Whether the colour read blends open sky in.
  float blendsSky = 0.0;
  float raw = reverseDepth > 0.5 ? 0.0 : 1.0;
  for (int y = 0; y < HAPTIC_COPY_TAPS; y++) {
    for (int x = 0; x < HAPTIC_COPY_TAPS; x++) {
      vec2 uv = vUV + ((vec2(float(x), float(y)) + 0.5) / float(HAPTIC_COPY_TAPS) - 0.5) * copyTexel;
      vec3 tap = hapticSceneColor(uv);
      float tapRaw = texture2D(sceneDepth, uv).r;
#ifndef HAPTIC_COPY_CENTRED_COLOR
      rgb += tap;
#endif
      float open = hapticSky(tapRaw);
      surface += tap * (1.0 - open);
      surfaceTaps += 1.0 - open;
      raw = hapticNearer(raw, tapRaw);
#ifndef HAPTIC_COPY_CENTRED_COLOR
      blendsSky = max(blendsSky, open);
#endif
    }
  }
#ifdef HAPTIC_COPY_CENTRED_COLOR
  rgb = hapticSceneColor(vUV);
  // The filtered centre tap blends the four source texels around it, open sky among them even where every spread tap
  // found a surface.
  vec2 sourceTexel = 1.0 / vec2(textureSize(sceneDepth, 0));
  for (int corner = 0; corner < 4; corner++) {
    vec2 offset = vec2(float(corner - (corner / 2) * 2), float(corner / 2)) - 0.5;
    blendsSky = max(blendsSky, hapticSky(texture2D(sceneDepth, vUV + offset * sourceTexel).r));
  }
#else
  rgb /= float(HAPTIC_COPY_TAPS * HAPTIC_COPY_TAPS);
#endif
  float sky = hapticSky(raw);
  // A texel whose depth is a surface's takes its colour from that surface's taps alone: blended with the open sky
  // beside it, its colour is not what its depth lets water show through (water shows nothing of open sky), dark
  // dashes along a submerged edge.
  if (sky < 0.5 && blendsSky > 0.5) rgb = surface / surfaceTaps;
  vec4 view = inverseProjection * vec4(vUV * 2.0 - 1.0, raw * depthRange.x + depthRange.y, 1.0);
  float w = abs(view.w) > 1e-8 ? view.w : 1e-8;
  // Positive distance along the view axis for either handedness.
  float viewZ = clamp(abs(view.z / w) / ${UNITS_PER_METRE}.0, 0.0, ${WATER_SCENE_COPY_SKY_DEPTH}.0);
  gl_FragColor = vec4(min(rgb, vec3(${WATER_SCENE_COPY_SKY_DEPTH}.0)), mix(viewZ, ${WATER_SCENE_COPY_SKY_DEPTH}.0, sky));
}
`;
}

/** A target the split plans, relative to the view's output size. */
type TargetSpec = { name: string; format: number; type: number; scale: number };

/**
 * The packed copy: one pass and one target. A direct FrameGraphTask with an
 * empty disabled pass, so a disabled copy costs nothing (a disabled
 * FrameGraphPostProcessTask would still copy its source).
 */
class WaterSceneCopyTask extends FrameGraphTask {
  camera!: Camera;
  readonly outputTexture: FrameGraphTextureHandle;
  /** Copy draws actually executed. */
  draws = 0;
  private readonly wrapper: EffectWrapper;
  private readonly inverseProjection = Matrix.Identity();
  /** One copy texel in uv, refreshed each time the graph records (a resize re-records). */
  private texelX = 0;
  private texelY = 0;
  private readonly sourceColor: FrameGraphTextureHandle;
  private readonly sourceDepth: FrameGraphTextureHandle;
  private retirement: OwnedEffectRetirement | undefined;

  constructor(
    name: string,
    graph: FrameGraph,
    sourceColor: FrameGraphTextureHandle,
    sourceDepth: FrameGraphTextureHandle,
    output: FrameGraphTextureHandle,
    taps: number,
    centred: boolean,
  ) {
    super(name, graph);
    this.sourceColor = sourceColor;
    this.sourceDepth = sourceDepth;
    this.outputTexture = output;
    registerWaterSceneCopyShaders();
    this.wrapper = new EffectWrapper({
      name, engine: graph.engine, useShaderStore: true, fragmentShader: WATER_SCENE_COPY_SHADER,
      uniformNames: ["copyTexel", "inverseProjection", "depthRange", "reverseDepth", "decodeSrgb"],
      samplerNames: ["sceneColor", "sceneDepth"],
      defines: `#define HAPTIC_COPY_TAPS ${taps}${centred ? "\n#define HAPTIC_COPY_CENTRED_COLOR" : ""}`,
      shaderLanguage: ShaderLanguage.GLSL,
    });
  }

  override getClassName(): string { return "WaterSceneCopyTask"; }

  override isReady(): boolean { return this.wrapper.isReady(); }

  /** The copy writes every pixel and channel of its target once its effect is ready (`full-target-clear.ts`). */
  coversOutput(): boolean { return this.wrapper.isReady() && !fragmentDiscards(this.wrapper.effect); }

  override record(): void {
    const graph = this._frameGraph;
    const size = graph.textureManager.getTextureAbsoluteDimensions(this.outputTexture);
    this.texelX = 1 / size.width;
    this.texelY = 1 / size.height;
    const pass = graph.addRenderPass(this.name);
    pass.setRenderTarget(this.outputTexture);
    pass.addDependencies([this.sourceColor, this.sourceDepth]);
    pass.setExecuteFunc((context) => {
      // Depth is read unfiltered; colour taps sit on texel centres at integer ratios.
      context.setTextureSamplingMode(this.sourceDepth, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      const engine = graph.engine;
      const effect = this.wrapper.effect;
      const drawn = context.applyFullScreenEffect(this.wrapper.drawWrapper, () => {
        // FrameGraph binds the DrawWrapper directly; the postprocess vertex shader still needs its scale.
        effect.setFloat2("scale", 1, 1);
        effect.setFloat2("copyTexel", this.texelX, this.texelY);
        this.camera.getProjectionMatrix().invertToRef(this.inverseProjection);
        effect.setMatrix("inverseProjection", this.inverseProjection);
        effect.setFloat2("depthRange", 2, -1);
        effect.setFloat("reverseDepth", engine.useReverseDepthBuffer ? 1 : 0);
        // Scene Linear colour is already linear; Display Space and CEL are exact sRGB.
        effect.setFloat("decodeSrgb", graph.scene.imageProcessingConfiguration.applyByPostProcess ? 0 : 1);
        context.bindTextureHandle(effect, "sceneColor", this.sourceColor);
        context.bindTextureHandle(effect, "sceneDepth", this.sourceDepth);
      });
      if (drawn) this.draws += 1;
      // Water samples the copy with distortion: bilinear colour (depth by texel-centre fetch).
      context.setTextureSamplingMode(this.outputTexture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
    });
    const disabled = graph.addRenderPass(`${this.name}_disabled`, true);
    disabled.setRenderTarget(this.outputTexture);
    disabled.setExecuteFunc(() => {});
  }

  override dispose(): void {
    this.retirement ??= retireOwnedEffect(this.wrapper.effect, () => this.wrapper.dispose());
    super.dispose();
  }

  whenDisposed(): Promise<void> { return this.retirement?.completion ?? Promise.resolve(); }
  whenReleased(): Promise<void> { return this.retirement?.released ?? Promise.resolve(); }
}

/** Runs once per frame after culling: switches the split on visible water or Materials that sample the copy. */
class WaterSplitTask extends FrameGraphTask {
  private readonly split: () => void;
  constructor(name: string, graph: FrameGraph, split: () => void) {
    super(name, graph);
    this.split = split;
  }
  override getClassName(): string { return "WaterSplitTask"; }
  override record(): void {
    this._frameGraph.addPass(this.name).setExecuteFunc(this.split);
  }
}

/**
 * Draws through another task's ObjectRenderer into other targets. The two never
 * draw in the same frame, so one render pass id, one set of draw wrappers and
 * one readiness probe serve both: the owner probes the same list on the same
 * pass, and its shadow toggles, registered on the shared renderer, run for
 * these draws too.
 */
class SharedObjectRendererTask extends LightNeutralObjectRendererTask {
  constructor(name: string, graph: FrameGraph, owner: FrameGraphObjectRendererTask) {
    super(name, graph, graph.scene, undefined, owner.objectRenderer);
  }
  // The shared renderer keeps its owner's name for diagnostics and inspector lookups.
  override get name(): string { return this._name; }
  override set name(value: string) { this._name = value; }
  override isReady(): boolean { return true; }
}

export interface WaterSceneCopyGraphOptions {
  frameGraph: FrameGraph;
  camera: Camera;
  /** Device-effective copy scale from waterSceneCopyScale (> 0). */
  scale: number;
  /** Full output size. */
  width: number;
  height: number;
  /**
   * The view's "Forward clear", "Forward cull" and main "Forward objects" tasks. The clear is a task of the graph only in
   * the own-pair form (`splitsClear`); otherwise the objects pass clears with its settings as it starts.
   */
  clear: FrameGraphClearTextureTask;
  cull: FrameGraphCullObjectsTask;
  objects: ManagedShadowObjectRendererTask;
  /**
   * Sampleable colour/depth the main object pass draws (an effect chain's
   * scene targets or an imported render-target output). Absent when it draws
   * the backbuffer (or a stencil depth): the split then draws into an own
   * colour + depth pair and copies its colour to `output`.
   */
  scene?: { color: FrameGraphTextureHandle; depth: FrameGraphTextureHandle };
  /** Whether `scene` is what its samples resolve to. Its depth then does so in the frames that read it. */
  multisampled: boolean;
  /** The view's output colour, written by the own pair's final copy. */
  output: { color: FrameGraphTextureHandle; texture: boolean };
  /** Optional extra consumer (such as projected decals) that also requires splitting opaque and transparent draws. */
  extraSplitDemand?: () => boolean;
  /** The view's Materials that read the scene's depth, which the later pass draws. */
  late?: LateSurfaces;
}

/**
 * Opaque/transparent split with one packed scene copy between, owned by the
 * enclosing view graph:
 *
 *   Forward cull → Water split → Forward objects (clearing as it starts; opaque
 *   only while copy-sampling water is visible) → Water scene copy → Forward
 *   transparent
 *
 * With no sampleable output the own-pair form keeps the direct path for
 * frames without such water ("Forward clear"/"Forward objects" draw the
 * output as before) and swaps to Water clear → Water opaque (Forward
 * objects' renderer) → Water scene copy → Forward transparent → Water output
 * on frames with it. The split then decides before the output clear runs:
 * Forward cull → Water split → Forward clear. Either way a frame without
 * visible copy-sampling water runs only empty disabled passes.
 */
export class WaterSceneCopyGraph {
  /** Runs after "Forward cull": before the "Forward clear" task when `splitsClear`, else just before the object pass. */
  readonly split: FrameGraphTask;
  /** The split also switches "Forward clear", so it must run before it (the own-pair form). */
  readonly splitsClear: boolean;
  /** Insert immediately after the main object pass. */
  readonly afterObjects: FrameGraphTask[] = [];
  /** Main-view passes, besides "Forward objects", that must receive the admitted shadow maps. */
  readonly shadowReceivers: ManagedShadowObjectRendererTask[] = [];
  readonly transparent: ManagedShadowObjectRendererTask;
  readonly ownTargets: boolean;
  readonly scale: number;
  private readonly scene: Scene;
  private readonly graph: FrameGraph;
  private readonly copy: WaterSceneCopyTask;
  private readonly sceneClear: FrameGraphClearTextureTask;
  private readonly cull: FrameGraphCullObjectsTask;
  private readonly objects: ManagedShadowObjectRendererTask;
  private readonly ownClear?: FrameGraphClearTextureTask;
  private readonly ownOpaque?: SharedObjectRendererTask;
  /** Targets this split allocates: the copy, then any own colour and depth. */
  private readonly targets: { handle: FrameGraphTextureHandle; spec: TargetSpec }[] = [];
  /** Targets sized relative to the backbuffer, so an output resize rebuilds this graph in place. */
  private readonly followsBackbuffer: boolean;
  /** Tasks this owner disposes (the split's own, never the view's). */
  private readonly owned: FrameGraphTask[] = [];
  /** Tasks enabled only on frames with visible copy-sampling water. */
  private readonly waterPasses: FrameGraphTask[] = [];
  private readonly refraction: boolean;
  private readonly screenSpace: boolean;
  private readonly extraSplitDemand?: () => boolean;
  private readonly late?: LateSurfaces;
  private readonly multisampled: boolean;
  /** Whether a reader of the view besides this split and `late` needs the objects pass's depth resolved every frame. */
  private readonly resolvesDepthAnyway: boolean;
  private lease: ManagedRenderLease;
  /** Leases of targets a resize replaced: released once the rebuilt targets are committed. */
  private readonly replacedLeases: ManagedRenderLease[] = [];
  private readonly leaseReleases: Promise<void>[] = [];
  private width: number;
  private height: number;
  private readonly entry: RegistryEntry;
  private readonly passId: number;
  private readonly transparentList: TransparentSplitList;
  private visible: boolean | undefined;
  private extraVisible: boolean | undefined;
  private lateVisible: boolean | undefined;
  private frames = 0;
  private visibleFrames = 0;
  private committed = false;
  private tasksDisposed = false;
  private released: Promise<void> | undefined;

  /** Reserve and plan the copy, or undefined when the shared budget refuses it (`onRefused`: what it asked for, and the room). */
  static create(options: WaterSceneCopyGraphOptions, onRefused?: (bytes: number, free: number) => void): WaterSceneCopyGraph | undefined {
    const engine = options.frameGraph.engine;
    const specs = targetSpecs(options.frameGraph.scene, options.scale, !options.scene);
    const followsBackbuffer = !options.scene && !options.output.texture;
    const bytes = plannedBytes(specs, options.width, options.height);
    const lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) {
      onRefused?.(bytes, availableManagedRenderBytes(engine));
      return undefined;
    }
    try {
      return new WaterSceneCopyGraph(options, lease, specs, followsBackbuffer);
    } catch (error) {
      lease.release();
      throw error;
    }
  }

  private constructor(options: WaterSceneCopyGraphOptions, lease: ManagedRenderLease, specs: TargetSpec[], followsBackbuffer: boolean) {
    const { frameGraph: graph, camera } = options;
    const scene = graph.scene;
    this.scene = scene;
    this.graph = graph;
    this.lease = lease;
    this.scale = options.scale;
    this.width = options.width;
    this.height = options.height;
    this.followsBackbuffer = followsBackbuffer;
    this.sceneClear = options.clear;
    this.cull = options.cull;
    this.objects = options.objects;
    this.ownTargets = !options.scene;
    // The plan belongs to one Water quality revision; a change re-plans the graph.
    const clamp = sceneWaterQualityDeviceClamp(scene);
    this.refraction = refractionDemand(clamp);
    this.screenSpace = screenSpaceDemand(clamp);
    this.extraSplitDemand = options.extraSplitDemand;
    this.late = options.late;
    this.multisampled = options.multisampled && !this.ownTargets;
    this.resolvesDepthAnyway = options.objects.resolveMSAADepth;
    const textures = graph.textureManager;
    const handles = specs.map((spec) => {
      const handle = textures.createRenderTargetTexture(spec.name, {
        size: followsBackbuffer
          ? { width: spec.scale * 100, height: spec.scale * 100 }
          : { width: Math.max(1, copyDimension(options.width, spec.scale)), height: Math.max(1, copyDimension(options.height, spec.scale)) },
        sizeIsPercentage: followsBackbuffer,
        options: { createMipMaps: false, samples: 1, types: [spec.type], formats: [spec.format], useSRGBBuffers: [false] },
      });
      this.targets.push({ handle, spec });
      return handle;
    });
    let source = options.scene;
    let opaque: FrameGraphObjectRendererTask = this.objects;
    if (!source) {
      source = { color: handles[1]!, depth: handles[2]! };
      this.ownClear = new FrameGraphClearTextureTask("Water clear", graph);
      this.ownClear.targetTexture = source.color;
      this.ownClear.depthTexture = source.depth;
      // Forward objects' own renderer: one pass id and one readiness probe for both paths.
      this.ownOpaque = new SharedObjectRendererTask("Water opaque", graph, this.objects);
      this.ownOpaque.targetTexture = this.ownClear.outputTexture;
      this.ownOpaque.depthTexture = this.ownClear.outputDepthTexture;
      this.ownOpaque.objectList = this.cull.outputObjectList;
      opaque = this.ownOpaque;
      this.owned.push(this.ownClear, this.ownOpaque);
    }
    this.copy = new WaterSceneCopyTask("Water scene copy", graph, source.color, source.depth, handles[0]!, copyTaps(options.scale), centredColor(options.scale));
    this.owned.push(this.copy);
    const transparent = new ManagedShadowObjectRendererTask("Forward transparent", graph, scene, { doNotChangeAspectRatio: false });
    this.transparent = transparent;
    this.owned.push(transparent);
    transparent.mainView = true;
    transparent.targetTexture = opaque.outputTexture;
    transparent.depthTexture = opaque.outputDepthTexture;
    transparent.renderDepthOnlyMeshes = false;
    transparent.renderOpaqueMeshes = false;
    transparent.renderAlphaTestMeshes = false;
    transparent.enableBoundingBoxRendering = false;
    // The opaque pass already wrote this frame's depth; any group clear here would wipe it.
    for (let group = RenderingManager.MIN_RENDERINGGROUPS; group < RenderingManager.MAX_RENDERINGGROUPS; group += 1)
      transparent.objectRenderer.setRenderingAutoClearDepthStencil(group, false);
    this.transparentList = new TransparentSplitList({ scene, task: transparent, late: options.late });
    // Keep the copy alive (unaliased) through the pass that samples it.
    transparent.setOwnedTextureDependencies("water", [this.copy.outputTexture]);
    this.shadowReceivers.push(transparent);
    this.split = new WaterSplitTask("Water split", graph, () => this.splitFrame());
    this.splitsClear = this.ownTargets;
    this.owned.push(this.split);
    if (this.ownClear && this.ownOpaque) {
      const output = options.output;
      let copyOut: FrameGraphTask;
      if (output.texture) {
        const task = new FrameGraphCopyToTextureTask("Water output", graph);
        task.sourceTexture = source.color;
        task.targetTexture = output.color;
        copyOut = task;
      } else {
        const task = new FrameGraphCopyToBackbufferColorTask("Water output", graph);
        task.sourceTexture = source.color;
        copyOut = task;
      }
      this.owned.push(copyOut);
      this.afterObjects.push(this.ownClear, this.ownOpaque, this.copy, transparent, copyOut);
      this.waterPasses.push(this.ownClear, this.ownOpaque, this.copy, transparent, copyOut);
    } else {
      this.afterObjects.push(this.copy, ...this.late?.copy ? [this.late.copy] : [], transparent);
      this.waterPasses.push(this.copy, transparent);
    }
    this.setCamera(camera);
    this.apply(false);
    // Registered before the first readiness probe: material variants for this
    // pass settle with the copy present, so no later dirtying is needed.
    this.passId = transparent.objectRenderer.renderPassId;
    this.late?.attach(transparent);
    const placeholder = new ThinTexture(null);
    placeholder.wrapU = placeholder.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.entry = { texture: placeholder, invSize: [1 / options.width, 1 / options.height], scale: options.scale, revision: ++revisions, water: this.refraction || this.screenSpace };
    let registry = registries.get(scene);
    if (!registry) { registry = new Map(); registries.set(scene, registry); }
    registry.set(this.passId, this.entry);
  }

  /** Declares that the own opaque pass, when there is one, samples `handle` (the objects' screen shadows). */
  readsInOpaquePass(handle: FrameGraphTextureHandle): void {
    if (!this.ownOpaque) return;
    this.ownOpaque.dependencies ??= new Set();
    this.ownOpaque.dependencies.add(handle);
  }

  setCamera(camera: Camera): void {
    this.copy.camera = camera;
    this.transparent.camera = camera;
    if (this.ownOpaque) this.ownOpaque.camera = camera;
  }

  /** Mirror the view's clear settings; called with the view's own syncSceneInputs. */
  syncInputs(): void {
    if (!this.ownClear) return;
    this.ownClear.color = this.sceneClear.color;
    this.ownClear.clearColor = this.sceneClear.clearColor;
    this.ownClear.clearDepth = this.sceneClear.clearDepth;
    this.ownClear.clearStencil = this.sceneClear.clearStencil;
  }

  /**
   * Follow a backbuffer resize in place, before the view graph rebuilds: the
   * targets re-size with the backbuffer, and every task and render pass id is
   * kept. Reserves the resized targets while the current ones stay charged;
   * false when the budget refuses them or the targets cannot follow this
   * output: the view must then re-plan, which frees the current ones first.
   */
  resize(width: number, height: number): boolean {
    if (!this.followsBackbuffer || this.tasksDisposed) return false;
    const specs = this.targets.map((target) => target.spec);
    const lease = beginManagedRenderAllocation(this.graph.engine, plannedBytes(specs, width, height));
    if (!lease) return false;
    this.replacedLeases.push(this.lease);
    this.lease = lease;
    this.committed = false;
    this.width = width;
    this.height = height;
    return true;
  }

  /**
   * Whether this plan draws `mesh` only in its transparent pass: copy-sampling water and Materials that read the scene's
   * color are alpha-blended and, on a frame one is visible, leave the main object pass. The view's other probes skip it,
   * so no variant that no pass draws is compiled.
   */
  drawsInCopyPass(mesh: AbstractMesh): boolean {
    return waterMeshSamplesSceneCopy(mesh, this.refraction, this.screenSpace) || meshReadsSceneColor(mesh, true);
  }

  /** Probe with every current candidate: the transparent pass only with those it can draw. */
  beginProbe(all: FrameGraphObjectList): void {
    this.transparentList.beginProbe(all);
  }

  endProbe(): void {
    this.transparentList.endProbe();
  }

  /** Per frame, after culling: no allocation, and only flag writes when visibility changes. */
  private splitFrame(): void {
    const culled = this.cull.outputObjectList;
    const meshes = culled.meshes ?? this.scene.meshes;
    /** Something that samples the copy is in view: water, or a Material that reads the scene's color. */
    let waterVisible = false;
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!;
      if (waterMeshSamplesSceneCopy(mesh, this.refraction, this.screenSpace) || meshReadsSceneColor(mesh)) { waterVisible = true; break; }
    }
    const extraVisible = this.extraSplitDemand?.() === true;
    const lateVisible = this.late?.prepare(meshes) === true;
    const splitActive = waterVisible || extraVisible || lateVisible;
    this.frames += 1;
    if (waterVisible) this.visibleFrames += 1;
    if (splitActive) this.transparentList.splitFrame(culled);
    else this.transparentList.clear();
    this.apply(waterVisible, extraVisible, lateVisible);
  }

  private apply(waterVisible: boolean, extraVisible = false, lateVisible = false): void {
    if (this.visible === waterVisible && this.extraVisible === extraVisible && this.lateVisible === lateVisible) return;
    // The copy samples the depth, and so do the later pass's own readers of it (`LateSurfaces`).
    if (this.multisampled) this.objects.resolveMSAADepth = this.resolvesDepthAnyway || waterVisible || lateVisible;
    this.visible = waterVisible;
    this.extraVisible = extraVisible;
    this.lateVisible = lateVisible;
    const splitActive = waterVisible || extraVisible || lateVisible;
    for (const task of this.waterPasses) {
      task.disabled = task === this.copy ? !waterVisible : !splitActive;
    }
    // The opaque pass leaves transparents, particles and sprites to the transparent pass.
    this.objects.renderTransparentMeshes = !splitActive;
    this.objects.renderParticles = !splitActive;
    this.objects.renderSprites = !splitActive;
    if (this.ownTargets) {
      // The direct path draws the output exactly as before on frames without such water.
      this.sceneClear.disabled = splitActive;
      this.objects.disabled = splitActive;
    } else {
      // A multisampled colour resolves only where something samples it before a later pass draws into it and resolves it
      // again: the copy samples the opaque pass's, or the extra consumer's (projected decals), which draws after it.
      this.objects.resolveMSAAColors = !splitActive || (waterVisible && !extraVisible);
    }
  }

  /** Whether this frame's scene copy runs: it samples the scene colour as the pass before it left it. */
  get copiesScene(): boolean { return this.visible === true; }

  /** Attach the built copy to the registry and commit the reservation; after each build. */
  reconcile(): void {
    const textures = this.graph.textureManager;
    const copy = textures.getTextureFromHandle(this.copy.outputTexture);
    if (!copy) throw new Error("Water scene copy target is not allocated.");
    const invX = 1 / this.width, invY = 1 / this.height;
    if (this.entry.texture.getInternalTexture() !== copy || this.entry.invSize[0] !== invX || this.entry.invSize[1] !== invY) {
      const texture = new ThinTexture(copy);
      texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      this.entry.texture = texture;
      this.entry.invSize = [invX, invY];
      this.entry.revision = ++revisions;
    }
    if (this.committed) return;
    const resources = this.targets.map(({ handle }) => {
      const texture = textures.getTextureFromHandle(handle);
      if (!texture) throw new Error("Water scene copy target is not allocated.");
      return managedRenderTextureResource(texture, "water", { samples: 1, allocatedMipLevels: 1 });
    });
    this.lease.commit(resources);
    this.committed = true;
    // The build disposed the replaced targets.
    for (const replaced of this.replacedLeases.splice(0))
      this.leaseReleases.push(releaseManagedRenderLeaseAfterDisposal(this.graph.engine, replaced));
  }

  /** Planning and per-frame work, for diagnostics, tests and proofs. */
  diagnostics(): {
    ownTargets: boolean; scale: number; renderPassId: number; frames: number; visibleFrames: number; copies: number;
    /** Allocated Babylon texture formats: the copy, then any own colour and depth (-1 before allocation). */
    formats: number[];
  } {
    const textures = this.graph.textureManager;
    return {
      ownTargets: this.ownTargets, scale: this.scale, renderPassId: this.passId,
      frames: this.frames, visibleFrames: this.visibleFrames, copies: this.copy.draws,
      formats: this.targets.map(({ handle }) => textures.getTextureFromHandle(handle)?.format ?? -1),
    };
  }

  /** Actual disposal (graph release): unregisters the pass before its tasks go. */
  disposeTasks(): void {
    if (this.tasksDisposed) return;
    this.tasksDisposed = true;
    const registry = registries.get(this.scene);
    if (registry?.get(this.passId) === this.entry) registry.delete(this.passId);
    // Never dispose the wrapper: it borrows the graph's texture reference.
    this.entry.texture = new ThinTexture(null);
    const errors: unknown[] = [];
    for (const task of this.owned) {
      try { task.dispose(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Water scene copy task disposal failed.");
  }

  whenDisposed(): Promise<void> {
    if (!this.tasksDisposed) return Promise.reject(new Error("Dispose water scene copy tasks before awaiting their retirement."));
    return this.copy.whenDisposed();
  }

  whenReleased(): Promise<void> {
    if (!this.tasksDisposed) return Promise.reject(new Error("Dispose water scene copy tasks before awaiting their release."));
    return this.copy.whenReleased();
  }

  /** The graph has freed the targets (cleared or disposed): their room is the replacement's. */
  releaseTargets(): void {
    for (const lease of [...this.replacedLeases, this.lease]) lease.release();
  }

  /** Release the reservations once the graph (and its targets) is disposed. */
  releaseAfterGraphDisposal(): Promise<void> {
    if (!this.tasksDisposed) throw new Error("Dispose water scene copy tasks before releasing their graph lease.");
    return (this.released ??= this.copy.whenReleased().then(async () => {
      const engine = this.graph.engine;
      const leases = [...this.replacedLeases.splice(0), this.lease];
      await Promise.all([...this.leaseReleases, ...leases.map((lease) => releaseManagedRenderLeaseAfterDisposal(engine, lease))]);
    }));
  }
}

/** Without an effect chain the materials write display colour; Scene Linear keeps half-float. */
function ownColorType(scene: Scene): number {
  return scene.imageProcessingConfiguration.applyByPostProcess ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
}

/** The split's targets: the packed copy and, with `own`, the own colour and depth pair. */
function targetSpecs(scene: Scene, scale: number, own: boolean): TargetSpec[] {
  const specs: TargetSpec[] = [{ name: "Water scene copy", format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_HALF_FLOAT, scale }];
  if (!own) return specs;
  specs.push(
    { name: "Water scene color", format: Constants.TEXTUREFORMAT_RGBA, type: ownColorType(scene), scale: 1 },
    { name: "Water scene Z", format: Constants.TEXTUREFORMAT_DEPTH32_FLOAT, type: Constants.TEXTURETYPE_FLOAT, scale: 1 },
  );
  return specs;
}

/** The ledger charge for `specs` at an output size, as FrameGraph will size them. */
function plannedBytes(specs: readonly TargetSpec[], width: number, height: number): number {
  let bytes = 0;
  for (const spec of specs) {
    bytes += renderTargetAllocationBytes({
      width: Math.max(1, copyDimension(width, spec.scale)),
      height: Math.max(1, copyDimension(height, spec.scale)),
      format: spec.format, type: spec.type,
    });
  }
  return bytes;
}
