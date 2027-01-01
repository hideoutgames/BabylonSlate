import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Matrix, Vector2 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { ThinSSRPostProcess } from "@babylonjs/core/PostProcesses/thinSSRPostProcess";
import { ThinSSRBlurPostProcess } from "@babylonjs/core/PostProcesses/thinSSRBlurPostProcess";
// The stages' vertex shader, from the shader store.
import "@babylonjs/core/Shaders/postprocess.vertex";
import { bindViewOpenings, VIEW_OPENING_UNIFORMS } from "./portal-openings";
import type { SceneEffectsPlan } from "./scene-effects";
import {
  gpuDebugOff,
  sceneRenderingSettings,
  resolveSceneRenderingQuality,
} from "./render-settings";
import {
  bindVolumetricLights,
  createVolumetricSlots,
  fillVolumetricSlots,
  type VolumeShadow,
} from "./volumetric-lights";
import { volumetricShader } from "./volumetric-shader";
import {
  ambientOcclusionBlurShader,
  ambientOcclusionShader,
  ambientOcclusionSquareBlurShader,
  OCCLUSION_DEPTH_SLOPE_UNIFORM,
  OCCLUSION_DEPTH_UNIFORM,
  projectionUnprojectParams,
  sceneDepthSlope,
  sceneDepthTerms,
} from "./ambient-occlusion-shader";
import { spatialComposeShader, type SpatialComposeTerms } from "./spatial-compose-shader";
import { retireOwnedEffect } from "./owned-effect-retirement";
import { geometryRepeat } from "./world-debug";
import { bindFogVolumes, hasFogVolumes, selectFogVolumes } from "./fog-volumes";
import type { EffectCompileFailure } from "./effect-compile-failure";
import { HAPTIC_SHADOW_ATLAS } from "./haptic-lighting-shader";

/** Delay native define setters until all settings/camera flags are configured.
 * Babylon otherwise overwrites (and leaks) each intermediate Effect reference. */
const pendingDefines = new WeakMap<
  EffectWrapper,
  Parameters<EffectWrapper["updateEffect"]>
>();
class PreparedSSR extends ThinSSRPostProcess {
  override updateEffect(
    ...args: Parameters<EffectWrapper["updateEffect"]>
  ): void {
    pendingDefines.set(this, args);
  }
  compile(): void {
    super.updateEffect(...(pendingDefines.get(this) ?? []));
    pendingDefines.delete(this);
  }
}
export interface SpatialStage {
  /** Its pass's name and its target's. */
  name: string;
  wrapper: EffectWrapper;
  scale: number;
  /**
   * The stage target's format (half float): RGBA unless every reader of the stage's output takes one channel, as the
   * occlusion march and blurs, whose single-channel targets sample as (value, 0, 0, 1).
   */
  format?: number;
  /** What it reads as `textureSampler`: the previous stage's output, or with "scene" the chain's input colour. */
  source?: "scene";
  /** Earlier stages' outputs it also samples, bilinear: sampler name to stage index. */
  reads?: Record<string, number>;
  /** It writes the chain's colour (the compose): skipped, it passes its source through. */
  color?: boolean;
  /**
   * It samples the geometry pass's buffers, so that pass runs while it does. `follows`: only where another running
   * stage that needs them does (a compose that leaves out the terms of the idle ones), so it asks for no pass itself.
   */
  geometry: boolean | "follows";
  /** The sampler it reads the scene's own depth through, resolved after the view's object passes. */
  sceneDepth?: string;
  /**
   * Evaluated before each frame: true when running this stage would leave the
   * chain's color unchanged. The graph then skips it (a `color` stage passes its
   * source through; another draws nothing, so only an idle-capable reader may
   * read its output), and skips the geometry pass once no running stage reads
   * it. Stages that share a condition share one function, which the graph
   * evaluates once per frame; the compose's follows its stages', in chain order.
   */
  idle?: () => boolean;
  bind(effect: Effect): void;
}

/** What applies the spatial effects to a colour: the compose's own pass, or the Display Color pass (`composeInto`). */
export interface SpatialComposition {
  terms: SpatialComposeTerms;
  uniforms: string[];
  /** The geometry pass's buffers it samples, by sampler name. */
  geometry: string[];
  /** The sampler of the scene's own depth, where the occlusion was made from it. */
  sceneDepth?: string;
  /** Stage outputs it samples, bilinear: sampler name to stage index. */
  reads: Record<string, number>;
  /** With volumetric lighting: whether its march ran this frame, else its target (`fogSampler`) holds nothing to read. */
  fogRuns?: () => boolean;
  bind(effect: Effect): void;
}

export function spatialEffectsUnsupported(scene: Scene): string | undefined {
  const caps = scene.getEngine().getCaps();
  if (
    !caps.drawBuffersExtension ||
    !caps.texelFetch ||
    (caps.maxDrawBuffers ?? 0) < 4 ||
    !caps.textureHalfFloatRender ||
    !caps.textureFloatRender ||
    !caps.depthTextureExtension
  )
    return "Ambient occlusion, reflections, volumetric lighting and Screen-Space Shadows require four render targets, half-float textures and depth sampling.";
  return undefined;
}

/**
 * Screen-Space Shadows march at the render size divided by this, rounded up, each texel from the top-left pixel of its
 * block (`screen-shadows.ts`); the light block's read (`hapticScreenShadowLit`) divides its pixel by the same factor.
 */
export const SCREEN_SHADOW_SCALE = 2;

/** The plan has at least one stage composed by the spatial geometry chain. */
export function hasSpatialEffects(plan: SceneEffectsPlan | null): plan is SceneEffectsPlan {
  return !!plan && !!(plan.ambientOcclusion || plan.reflections || plan.volumetricLighting || plan.screenShadows);
}

/**
 * Whether the plan's occlusion can read the depth the view's own objects pass wrote: it is the only effect that needs
 * a depth, so no geometry pass draws the scene again for it. Reflections, volumetric lighting and Screen-Space Shadows
 * read what only that pass gives (reflectivity, blended surfaces, caster marks before the objects draw), which may
 * itself start from the scene's depth (`geometryStartsFromSceneDepth`).
 */
export function occludesFromSceneDepth(plan: SceneEffectsPlan | null): boolean {
  return !!plan?.ambientOcclusion && !plan.reflections && !plan.volumetricLighting && !plan.screenShadows;
}

/**
 * Whether the plan's geometry pass can start from the scene's depth (`geometry-depth-seed.ts`), where the view reads it:
 * occlusion then reads that depth itself, and reflections need normals and reflectivity of the surfaces that may
 * reflect alone. Screen-Space Shadows march before the objects draw, over a depth and caster marks only the meshes' own
 * draws give. Occlusion's terms take no reversed depth (`sceneDepthTerms`).
 */
export function geometryStartsFromSceneDepth(scene: Scene, plan: SceneEffectsPlan): boolean {
  return !plan.screenShadows && !gpuDebugOff(scene, "leangeometry") && !gpuDebugOff(scene, "geometryseed") &&
    !(plan.ambientOcclusion && scene.getEngine().useReverseDepthBuffer);
}

/** Binds what the occlusion passes turn the scene's raw depth into distances with. */
export function bindSceneDepthTerms(effect: Effect, camera: Camera): void {
  const terms = sceneDepthTerms(camera.getProjectionMatrix(), camera.mode === Camera.ORTHOGRAPHIC_CAMERA);
  effect.setFloat4(OCCLUSION_DEPTH_UNIFORM, terms[0], terms[1], terms[2], terms[3]);
  const slope = sceneDepthSlope(camera.getProjectionMatrix(), camera.mode === Camera.ORTHOGRAPHIC_CAMERA);
  effect.setFloat3(OCCLUSION_DEPTH_SLOPE_UNIFORM, slope[0], slope[1], slope[2]);
}

/** The bytes of the plan's MRTs, color/depth and effect targets, reserved before any native allocation.
 * Scaled targets use rounded dimensions, just like their allocation recipes. */
export function spatialEffectsBytes(
  scene: Scene,
  plan: SceneEffectsPlan,
  width: number,
  height: number,
  /** The graph's own scene colour and depth samples (MSAA), each sample counted beside the resolved texture. */
  sceneSamples = 1,
  /** Occlusion reads the scene's own depth (`occludesFromSceneDepth`): no geometry targets. */
  sceneDepth = false,
  /** The Display Color pass applies the effects: no compose target. */
  composedElsewhere = false,
  /** The geometry pass starts from the scene's depth (`geometryStartsFromSceneDepth`): no normals for occlusion. */
  seeded = false,
  /** The chain draws into its own scene colour and depth; an authored stack before it holds (and reserved) its own. */
  ownsScene = true,
): number {
  const pixels = width * height;
  const quality =
    resolveSceneRenderingQuality(scene).postprocessing.resolutionScale;
  const scaledBytes = (scale: number, pixelBytes = 8) =>
    Math.max(1, Math.round(width * Math.max(0.25, scale * quality))) *
    Math.max(1, Math.round(height * Math.max(0.25, scale * quality))) *
    pixelBytes;
  // The graph's scene color/depth and geometry Z with its view depth.
  let bytes = pixels * ((ownsScene ? 12 : 0) + (sceneDepth ? 0 : 8));
  // Multisampled scene colour (at most half-float) and depth32 store every sample.
  if (sceneSamples > 1) bytes += pixels * sceneSamples * (8 + 4);
  // Reflections and occlusion share the encoded world-normal attachment.
  const occlusionNormals = !!plan.ambientOcclusion && !sceneDepth && !seeded;
  if (occlusionNormals && !plan.reflections) bytes += pixels * 4;
  // The one RGBA16F compose of them all.
  if (!composedElsewhere && (plan.ambientOcclusion || plan.reflections || plan.volumetricLighting)) bytes += pixels * 8;
  // Occlusion's R16F march and blurs.
  if (plan.ambientOcclusion) bytes += scaledBytes(plan.ambientOcclusion.resolutionScale, 2) * 3;
  // The normal and reflectivity attachments, and the trace and its blurs.
  if (plan.reflections) bytes += pixels * 8 + scaledBytes(plan.reflections.resolutionScale) * 3;
  if (plan.volumetricLighting) bytes += scaledBytes(plan.volumetricLighting.resolutionScale);
  // Screen-Space Shadows' half-resolution RGBA16F target and the caster mark's second channel of the geometry Z (at most
  // float).
  if (plan.screenShadows)
    bytes += Math.ceil(width / SCREEN_SHADOW_SCALE) * Math.ceil(height / SCREEN_SHADOW_SCALE) * 8 + pixels * 4;
  // The geometry repeat's scratch targets (`worlddebug geometryonce off`): its depth32, view depth (at most float, with
  // the caster mark) and the normal and reflectivity attachments the real pass has.
  if (geometryRepeat(scene) !== "none") bytes += pixels * (4 + 8 + (occlusionNormals || plan.reflections ? 4 : 0) + (plan.reflections ? 4 : 0));
  return bytes;
}

/**
 * The settings, camera and size baked into a prepared graph's effect tasks. No light is among them: the volumetric
 * march binds the lights nearest the camera, with their shadow kinds, through uniforms each frame.
 */
export function liveSceneEffectsKey(
  scene: Scene,
  camera = scene.activeCamera,
): string {
  const state = sceneRenderingSettings(scene);
  const plan = state.effectsPlan;
  if (!camera || !hasSpatialEffects(plan)) return state.effectsKey;
  const size = camera.outputRenderTarget?.getSize();
  const engine = scene.getEngine();
  // The geometry repeat (`geometryRepeat`) adds a task and its targets: the graph builds again with it or without it.
  const width = size?.width ?? engine.getRenderWidth(true), height = size?.height ?? engine.getRenderHeight(true);
  const scale = resolveSceneRenderingQuality(scene).postprocessing.resolutionScale, repeat = geometryRepeat(scene);
  // Asked several times a frame by each view: the key is written again only when what it names changed.
  let kept = effectsKeys.get(camera);
  if (!kept || kept.effects !== state.effectsKey || kept.mode !== camera.mode || kept.width !== width || kept.height !== height || kept.scale !== scale || kept.repeat !== repeat) {
    const key = `${state.effectsKey}:${camera.uniqueId}:${camera.mode}:${width}x${height}:${scale}:${repeat}`;
    effectsKeys.set(camera, kept = { effects: state.effectsKey, mode: camera.mode, width, height, scale, repeat, key });
  }
  return kept.key;
}

const effectsKeys = new WeakMap<Camera, { effects: string; mode: number; width: number; height: number; scale: number; repeat: ReturnType<typeof geometryRepeat>; key: string }>();

type VolumetricPlan = NonNullable<SceneEffectsPlan["volumetricLighting"]>;

/**
 * Without scene density the volumetric march only fogs authored Fog Volumes: none in front of this camera leaves
 * every pixel unfogged, whatever the lights.
 */
function volumetricMarchIdle(
  scene: Scene,
  camera: Camera,
  volume: VolumetricPlan,
  localVolumes = hasFogVolumes(scene),
): boolean {
  return volume.density <= 0 && (!localVolumes || selectFogVolumes(scene, camera).length === 0);
}

/**
 * `fragment`'s key in the shader store, which holds it from its first use: its source's FNV-1a hash and length, so a
 * source always has the same key and Babylon's compiled Effect of a key is always that source's.
 */
function storedFragment(fragment: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < fragment.length; index++) hash = Math.imul(hash ^ fragment.charCodeAt(index), 0x01000193);
  const key = `hapticSpatialStage${(hash >>> 0).toString(16)}x${fragment.length}`;
  ShaderStore.GetShadersStore(ShaderLanguage.GLSL)[`${key}FragmentShader`] ??= fragment;
  return key;
}

/**
 * A stage's Effect, drawn from the shader store under its fragment source's key (`storedFragment`). Babylon builds an
 * inline source's Effect with its constructor, outside the Engine's Effect cache and without uniform buffers, so each
 * graph build linked every stage again and two stages of the same code (the occlusion blurs) linked twice; from the
 * store, stages of one source and defines share one cached Effect. Babylon calls the `onError` of the Effect's first
 * creator only, so each stage also hears its failure from the Effect itself, until the Effect compiles.
 */
export function customWrapper(
  scene: Scene,
  name: string,
  fragment: string,
  uniforms: string[],
  samplers: string[],
  failure?: EffectCompileFailure,
  uniformBuffers: string[] = [],
): EffectWrapper {
  const wrapper = new EffectWrapper({
    name,
    engine: scene.getEngine(),
    useAsPostProcess: true,
    shaderLanguage: 0,
    useShaderStore: true,
    // The store's own post-process vertex shader.
    vertexShader: undefined,
    fragmentShader: storedFragment(fragment),
    uniforms,
    samplers,
    uniformBuffers,
    onError: failure?.for(name),
  });
  const effect = wrapper.effect;
  if (failure && effect && !effect.isReady()) {
    const report = failure.for(name);
    const failed = () => Boolean(effect.getCompilationError()) && effect.allFallbacksProcessed();
    if (failed()) report(effect, effect.getCompilationError());
    else {
      const observer = effect.onErrorObservable.add(() => {
        if (failed()) report(effect, effect.getCompilationError());
      });
      effect.onCompileObservable.addOnce(() => effect.onErrorObservable.remove(observer));
    }
  }
  return wrapper;
}

/**
 * Pixels of a picture `height` pixels high that a reflected ray moves in one step: 2 up to 1,080 lines, and more on a
 * sharper picture, so the same Reflection Steps reach as far across it. The trace's own resolution has no part in it: a
 * ray marches over the picture's pixels (`textureHeight`) whatever Reflection Resolution Scale its target has.
 */
export const reflectionStep = (height: number): number => Math.max(2, Math.round(height / 540));

/** Spatial stages and their uniform contracts for the FrameGraph. */
export function createSpatialStages(
  scene: Scene,
  camera: Camera,
  plan: SceneEffectsPlan,
  width: number,
  height: number,
  failure?: EffectCompileFailure,
  /**
   * Occlusion's depth is the scene's own; with `composeInto` another pass applies the results. `reflects`, asked
   * each frame before the stages run: whether the view shows a surface that may reflect (`mayReflectNow`).
   */
  from: { sceneDepth?: boolean; composeInto?: (composition: SpatialComposition) => void; reflects?: () => boolean } = {},
): SpatialStage[] {
  if (spatialEffectsUnsupported(scene)) return [];
  const depthFrom = from.sceneDepth ? "scene" as const : "geometry" as const;
  const stages: SpatialStage[] = [];
  const wrappers: EffectWrapper[] = [];
  const own = <T extends EffectWrapper>(wrapper: T): T => {
    wrappers.push(wrapper);
    return wrapper;
  };
  const engine = scene.getEngine();
  const quality =
    resolveSceneRenderingQuality(scene).postprocessing.resolutionScale;
  const reflections = plan.reflections;
  // The one compose's inputs, which each effect adds: earlier stages' outputs, samplers, uniforms and their binding.
  const reads: Record<string, number> = {};
  /** The compose's sampler of the depth its occlusion was made from; the geometry pass's own is `depthSampler`. */
  const composeSceneDepth = from.sceneDepth && plan.ambientOcclusion ? "sceneDepthSampler" : undefined;
  // The geometry pass may idle while the compose runs.
  const geometryIdles = composeSceneDepth !== undefined || from.composeInto !== undefined;
  const composeSamplers = composeSceneDepth && !reflections && !plan.volumetricLighting ? [] : ["depthSampler"];
  const composeUniforms: string[] = [];
  const composeBinds: ((effect: Effect) => void)[] = [];
  let fogIdle: (() => boolean) | undefined;
  let reflectionsIdle: (() => boolean) | undefined;
  // This frame's answers, which the graph's idle sync evaluates before the frame, in chain order: the compose reads them.
  let marchIdle = false, traceIdle = false;
  // The occlusion's and the fog's resolutions: equal, the compose's two upsamples share their depth reads.
  let occlusionScale: number | null = null;
  let fogScale: number | null = null;
  try {
    const occlusion = plan.ambientOcclusion;
    if (occlusion) {
      const scale = Math.max(0.25, occlusion.resolutionScale * quality);
      occlusionScale = scale;
      const texelWidth = 1 / Math.max(1, Math.round(width * scale)),
        texelHeight = 1 / Math.max(1, Math.round(height * scale));
      const name = "Scene Ambient Occlusion";
      const depthUniforms = from.sceneDepth ? [OCCLUSION_DEPTH_UNIFORM, OCCLUSION_DEPTH_SLOPE_UNIFORM] : [];
      const uniforms = ["aoProject", "aoUnproject", "aoView", "aoSettings", "aoCamera", "aoTexelSize", ...VIEW_OPENING_UNIFORMS, ...depthUniforms];
      const samplers = from.sceneDepth ? ["depthSampler"] : ["depthSampler", "normalSampler"];
      // The march and blurs write visibility to every colour channel, and each reader (the blurs, the compose) takes
      // red alone: one half-float channel holds it, at a quarter of RGBA16F's bytes and fetch bandwidth.
      stages.push({
        name,
        wrapper: own(customWrapper(scene, name, ambientOcclusionShader(occlusion.samples, depthFrom), uniforms, samplers, failure)),
        scale,
        format: Constants.TEXTUREFORMAT_R,
        geometry: !from.sceneDepth,
        ...(from.sceneDepth ? { sceneDepth: "depthSampler" } : {}),
        bind: (effect) => {
          const orthographic = camera.mode === Camera.ORTHOGRAPHIC_CAMERA;
          const { project, unproject, zSign } = projectionUnprojectParams(
            camera.getProjectionMatrix(),
            orthographic,
            scene.useRightHandedSystem,
          );
          effect.setFloat4("aoProject", project[0], project[1], project[2], project[3]);
          effect.setFloat4("aoUnproject", unproject[0], unproject[1], unproject[2], unproject[3]);
          effect.setMatrix("aoView", camera.getViewMatrix());
          effect.setFloat4(
            "aoSettings",
            occlusion.radius,
            occlusion.strength,
            Math.min(occlusion.maxDistance, camera.maxZ || occlusion.maxDistance),
            occlusion.radius * 0.025,
          );
          if (from.sceneDepth) bindSceneDepthTerms(effect, camera);
          effect.setFloat2("aoCamera", zSign, orthographic ? 1 : 0);
          effect.setFloat2("aoTexelSize", texelWidth, texelHeight);
          bindViewOpenings(effect, camera);
        },
      });
      // Two separable 9-tap passes, or at reduced detail one 3 × 3 pass (`ambientOcclusionSquareBlurShader`) whose taps
      // lie 1.5 texels apart, its step both axes' texel times 1.5.
      const blurs: readonly (readonly [string, string, number, number])[] = occlusion.singleBlur
        ? [["Scene Ambient Occlusion Blur", ambientOcclusionSquareBlurShader(depthFrom), texelWidth * 1.5, texelHeight * 1.5]]
        : [["Scene Ambient Occlusion Blur X", ambientOcclusionBlurShader(depthFrom), texelWidth, 0], ["Scene Ambient Occlusion Blur Y", ambientOcclusionBlurShader(depthFrom), 0, texelHeight]];
      for (const [blurName, blurShader, x, y] of blurs) {
        const blur = own(
          customWrapper(
            scene,
            blurName,
            blurShader,
            ["aoBlurStep", ...depthUniforms],
            ["depthSampler"],
            failure,
          ),
        );
        stages.push({
          name: blur.name,
          wrapper: blur,
          scale,
          format: Constants.TEXTUREFORMAT_R,
          geometry: !from.sceneDepth,
          ...(from.sceneDepth ? { sceneDepth: "depthSampler" } : {}),
          bind: (effect) => {
            effect.setFloat2("aoBlurStep", x, y);
            if (from.sceneDepth) bindSceneDepthTerms(effect, camera);
          },
        });
      }
      reads.aoSampler = stages.length - 1;
      composeUniforms.push("aoTexelSize", ...depthUniforms);
      composeBinds.push((effect) => {
        effect.setFloat2("aoTexelSize", texelWidth, texelHeight);
        if (from.sceneDepth) bindSceneDepthTerms(effect, camera);
      });
    }
    if (reflections) {
      const scale = Math.max(0.25, reflections.resolutionScale * quality);
      const ssr = own(
        new PreparedSSR("Scene Reflections", scene, {
          blockCompilation: true,
          onError: failure?.for("Scene Reflections"),
        }),
      );
      ssr.camera = camera;
      ssr.maxSteps = reflections.maxSteps;
      ssr.maxDistance = reflections.maxDistance;
      ssr.step = reflectionStep(height);
      ssr.thickness = reflections.thickness;
      ssr.strength = reflections.strength;
      ssr.useBlur = true;
      ssr.useFresnel = true;
      ssr.normalsAreInWorldSpace = true;
      ssr.normalsAreUnsigned = true;
      ssr.inputTextureColorIsInGammaSpace = !plan.sceneLinear;
      ssr.generateOutputInGammaSpace = false;
      ssr.textureWidth = width;
      ssr.textureHeight = height;
      ssr.compile();
      // With nothing in view that reflects, the trace writes nothing and the compose reads none of it.
      const { reflects } = from;
      reflectionsIdle = reflects && (() => (traceIdle = !reflects()));
      // It traces the scene colour before occlusion: the compose applies both at once.
      stages.push({ name: ssr.name, wrapper: ssr, scale, source: "scene", geometry: true, idle: reflectionsIdle, bind: () => {} });
      for (const [axis, direction] of [
        ["X", new Vector2(1, 0)],
        ["Y", new Vector2(0, 1)],
      ] as const) {
        const blur = own(
          new ThinSSRBlurPostProcess(
            `Scene Reflections Blur ${axis}`,
            engine,
            direction,
            0.03,
            { onError: failure?.for(`Scene Reflections Blur ${axis}`) },
          ),
        );
        blur.textureWidth = Math.max(1, Math.round(width * scale));
        blur.textureHeight = Math.max(1, Math.round(height * scale));
        stages.push({ name: blur.name, wrapper: blur, scale, geometry: false, idle: reflectionsIdle, bind: () => {} });
      }
      reads.reflectionSampler = stages.length - 1;
      composeSamplers.push("normalSampler", "reflectivitySampler");
      composeUniforms.push("reflectionTerms", "projection", "invProjectionMatrix", "view");
      const inverseProjection = Matrix.Identity();
      composeBinds.push((effect) => {
        // Babylon's combiner's: no specular falloff, and its reflectivity threshold.
        effect.setFloat4("reflectionTerms", reflections.strength, 1, 0.04, 0);
        const projection = camera.getProjectionMatrix();
        projection.invertToRef(inverseProjection);
        effect.setMatrix("projection", projection);
        effect.setMatrix("invProjectionMatrix", inverseProjection);
        effect.setMatrix("view", camera.getViewMatrix());
        if (geometryIdles) effect.setFloat("reflectionActive", traceIdle ? 0 : 1);
      });
      if (geometryIdles) composeUniforms.push("reflectionActive");
    }
    const volume = plan.volumetricLighting;
    if (volume) {
      const localVolumes = hasFogVolumes(scene);
      // One march per settings: Max Lights slots, each taking any light type and shadow kind through uniforms.
      const slotCount = volume.maxLights;
      const uniforms = [
        "inverseProjection",
        "inverseView",
        "volumeSettings",
        "volumeCamera",
        "volumeHeight",
        "volumeShadowOffset",
        "volumeLightCount",
        ...(localVolumes ? ["fogVolumeCount", "fogVolumeInverse", "fogVolumeParameters"] : []),
      ];
      // The slots' shadows are the light block's views of its atlas.
      const samplers = ["depthSampler", HAPTIC_SHADOW_ATLAS];
      for (let i = 0; i < slotCount; i++) {
        uniforms.push(
          `volumePosition${i}`,
          `volumeDirection${i}`,
          `volumeColor${i}`,
          `volumeCone${i}`,
          `volumeDepth${i}`,
          `volumeShadow${i}`,
        );
      }
      const name = "Scene Volumetric Lighting";
      const scale = Math.max(0.25, volume.resolutionScale * quality);
      fogScale = scale;
      const inverseProjection = Matrix.Identity(),
        inverseView = Matrix.Identity();
      const slots = createVolumetricSlots();
      const scratch: VolumeShadow = { kind: "none", cascades: 0, first: 0 };
      fogIdle = () => (marchIdle = volumetricMarchIdle(scene, camera, volume, localVolumes));
      stages.push({
        name,
        wrapper: own(customWrapper(scene, name, volumetricShader(slotCount, volume.steps, localVolumes),
          uniforms, samplers, failure, ["HapticLights"])),
        scale,
        // It reads no colour: the scene's keeps no other stage's output alive until it draws.
        source: "scene",
        geometry: true,
        idle: fogIdle,
        bind: (effect) => {
          camera.getProjectionMatrix().invertToRef(inverseProjection);
          camera.getViewMatrix().invertToRef(inverseView);
          effect.setMatrix("inverseProjection", inverseProjection);
          effect.setMatrix("inverseView", inverseView);
          // Babylon rebases shadow matrices in large-world mode. Ray positions and
          // light attenuation stay in world space; only shadow lookup is rebased.
          const offset = scene.floatingOriginOffset;
          effect.setFloat3(
            "volumeShadowOffset",
            scene.floatingOriginMode ? offset.x : 0,
            scene.floatingOriginMode ? offset.y : 0,
            scene.floatingOriginMode ? offset.z : 0,
          );
          effect.setFloat4(
            "volumeSettings",
            volume.density,
            volume.intensity,
            volume.maxDistance,
            volume.anisotropy,
          );
          effect.setFloat2("volumeHeight", volume.height, volume.heightFalloff);
          effect.setFloat4(
            "volumeCamera",
            camera.minZ,
            camera.maxZ,
            scene.useRightHandedSystem ? -1 : 1,
            camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? 1 : 0,
          );
          // Selected as the march draws: the frame has moved the camera (inputs, animation) and drawn its shadow
          // maps by now, so the nearest lights and their maps are this frame's.
          // Lights near a Fog Volume past Volumetric Distance still light it.
          const fogReach = localVolumes ? bindFogVolumes(effect, scene, camera) : 0;
          fillVolumetricSlots(slots, scene, camera, volume, Math.max(volume.maxDistance, fogReach));
          bindVolumetricLights(effect, scene, camera, slots, slotCount, scratch);
        },
      });
      reads.fogSampler = stages.length - 1;
      composeUniforms.push("fogTexelSize", "cameraFar", "fogActive");
      composeBinds.push((effect) => {
        effect.setFloat2(
          "fogTexelSize",
          1 / Math.max(1, Math.round(width * scale)),
          1 / Math.max(1, Math.round(height * scale)),
        );
        effect.setFloat("cameraFar", Math.min(65000, camera.maxZ || 65000));
        effect.setFloat("fogActive", marchIdle ? 0 : 1);
      });
    }
    // The compose changes nothing while every effect it applies idles, which occlusion never does; with one running it
    // leaves out only the idle ones' terms.
    const composeIdle = plan.ambientOcclusion || (reflections && !reflectionsIdle) ? undefined
      : reflections && volume ? () => traceIdle && marchIdle
      : reflectionsIdle ?? fogIdle;
    const composition: SpatialComposition | null = !plan.ambientOcclusion && !reflections && !volume ? null : {
      terms: {
        ambientOcclusion: !!plan.ambientOcclusion,
        reflections: reflections
          ? { orthographic: camera.mode === Camera.ORTHOGRAPHIC_CAMERA, rightHanded: scene.useRightHandedSystem }
          : null,
        volumetricLighting: !!volume,
        linear: plan.sceneLinear,
        sharedUpsample: !from.sceneDepth && occlusionScale !== null && occlusionScale === fogScale,
        occlusionDepth: depthFrom,
        geometryIdles,
      },
      uniforms: composeUniforms,
      geometry: composeSamplers,
      sceneDepth: composeSceneDepth,
      reads,
      ...(volume ? { fogRuns: () => !marchIdle } : {}),
      bind: (effect) => { for (const bind of composeBinds) bind(effect); },
    };
    if (composition && from.composeInto) from.composeInto(composition);
    else if (composition) {
      const compose = own(
        customWrapper(
          scene,
          "Scene Effects Compose",
          spatialComposeShader(composition.terms),
          composeUniforms,
          [...composeSamplers, ...(composeSceneDepth ? [composeSceneDepth] : []), ...Object.keys(reads)],
          failure,
        ),
      );
      stages.push({
        name: compose.name,
        wrapper: compose,
        scale: 1,
        source: "scene",
        reads,
        color: true,
        geometry: composeSamplers.length === 0 ? false : composeSceneDepth ? "follows" : true,
        ...(composeSceneDepth ? { sceneDepth: composeSceneDepth } : {}),
        idle: composeIdle,
        bind: composition.bind,
      });
    }
    return stages;
  } catch (error) {
    for (const wrapper of wrappers) {
      const retirement = retireOwnedEffect(wrapper.effect, () =>
        wrapper.dispose(),
      );
      void retirement.completion.catch(() => {});
      void retirement.released.catch(() => {});
    }
    throw error;
  }
}
