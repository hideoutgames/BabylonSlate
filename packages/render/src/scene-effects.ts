import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type {
  PostProcessingDetailField,
  PostProcessingEffectField,
  PostProcessingQuality,
  RenderEffectsSettings,
  RenderEffectsToneMapping,
  RenderMode,
  ScreenShadowsQuality,
} from "@haptic/core";
import type { PixelArtStyle } from "@haptic/core";
import type { PixelArtResolveMode } from "./pixel-art-shaders";

/** Display Color stage inputs. The vignette also runs in Display Space and
 * CEL, where exposure, contrast and tone mapping stay at identity. */
export interface SceneEffectsImageProcessingPlan {
  /** Linear HDR scene color resolves through the configured display stage. */
  sceneLinear: boolean;
  vignette: RenderEffectsSettings["vignette"] | null;
  /** Ready LUT strip graded after tone mapping, in display space. */
  colorGrading: BaseTexture | null;
}

/** Scene state beyond the project settings that changes the compiled chain. */
export interface SceneEffectsInputs {
  /**
   * Local Fog Volumes request the volumetric pass with zero scene density. The
   * plan follows authored presence; the pass idles per frame while none is in
   * front of the camera (spatial-effects-graph.ts), so camera moves never rebuild.
   */
  fogVolumesPresent?: boolean;
  /**
   * False until a Material that could show a reflection has loaded (`reflective-materials.ts`): Real-Time Reflections are then
   * left out, and with them the geometry pass where nothing else needs it. Omitted plans them.
   */
  reflectiveMaterials?: boolean;
  /** The project's LUT, once loaded; null leaves color grading off. */
  colorGradingTexture?: BaseTexture | null;
  /**
   * Screen-space effects the quality tier can afford (Post-Processing quality).
   * Omitted allows every effect the project enables.
   */
  allowed?: Pick<PostProcessingQuality, PostProcessingEffectField>;
  /**
   * How much of Ambient Occlusion's and Volumetric Lighting's work the tier runs (Post-Processing quality); omitted,
   * all of it. `reducedOcclusion` and `reducedVolumetrics` apply it to the plan.
   */
  detail?: Pick<PostProcessingQuality, PostProcessingDetailField>;
  /** Screen-Space Shadows' level from the resolved shadow settings (off in CEL and without shadows). */
  screenShadows?: ScreenShadowsQuality;
  /** The quality tier's Anti-Aliasing is FXAA (a world view's): the only source of the FXAA pass. */
  fxaa?: boolean;
  /** The view draws its world as Pixel Art (`scenePixelArt`): what of it the chain is built from. */
  pixelArt?: SceneEffectsPixelArtPlan;
}

/** Pixel Art as the chain builds it. Colors, widths and fades are read each frame and are not part of it. */
export interface SceneEffectsPixelArtPlan {
  /** Game pixels down the picture, as asked for (`pixelArtGrid` makes the grid for an output). */
  height: number;
  /** Samples a side of a game pixel the device asks for. */
  samples: number;
  resolve: PixelArtResolveMode;
  /** What its pixels stay with (`PixelArtSettings.style`). */
  style: PixelArtStyle;
}

/** Composed effect chain: authored stack output → ambient occlusion →
 * reflections → volumetric lighting → bloom → image processing →
 * FXAA → FSR 1 upscale and sharpen → output. Null means the project renders exactly as it always has. */
export interface SceneEffectsPlan {
  /** Half-float linear intermediates and the linear→display conversion. */
  sceneLinear: boolean;
  bloom: RenderEffectsSettings["bloom"] | null;
  imageProcessing: SceneEffectsImageProcessingPlan | null;
  fxaa: boolean;
  /** `singleBlur`: one 3 × 3 blur pass in place of the two separable ones (`ambientOcclusionDetail` `reduced`). */
  ambientOcclusion: (RenderEffectsSettings["ambientOcclusion"] & { singleBlur?: boolean }) | null;
  reflections: RenderEffectsSettings["reflections"] | null;
  volumetricLighting: RenderEffectsSettings["volumetricLighting"] | null;
  /** The chain renders at `renderScale`, then FSR 1 restores the output size. */
  upscale: RenderEffectsSettings["upscaling"] | null;
  /**
   * Screen-Space Shadows' level: a march over the spatial geometry pass's depth before the objects draw. It needs that
   * pass, so it alone makes the plan, and adds the pass when no other effect would.
   */
  screenShadows: Exclude<ScreenShadowsQuality, "off"> | null;
  /**
   * Pixel Art: the chain draws at the picture's sample size and ends in the resolve to game pixels, the picture's
   * outlines and its enlargement onto the output, with no FXAA or FSR. It alone makes the plan. Absent or null without.
   */
  pixelArt?: SceneEffectsPixelArtPlan | null;
}

/** Whether the project and the quality tier have Real-Time Reflections on, whatever the Scene's Materials. */
function wantsReflections(effects: RenderEffectsSettings, allowed: SceneEffectsInputs["allowed"]): boolean {
  return effects.reflections.enabled && allowed?.reflections !== false;
}

/** Internal render size of a chain whose plan upscales to `width`×`height`. */
export function upscaledRenderSize(
  plan: Pick<SceneEffectsPlan, "upscale"> | null | undefined,
  width: number,
  height: number,
): { width: number; height: number } {
  const scale = plan?.upscale?.renderScale ?? 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Resolve the normalized settings into the renderable chain. CEL renders
 * display-space by construction, so the Scene Linear stage (and therefore
 * tone mapping, exposure and contrast) only applies to PBR projects; vignette,
 * bloom and the tier's FXAA remain available in every mode. Ambient occlusion is
 * PBR-only so CEL keeps its hard-stepped shading. Real-Time Reflections
 * follow the one Post-Processing setting in both modes, once a Material that
 * could show one has loaded.
 */
export function planSceneEffects(
  effects: RenderEffectsSettings,
  mode: RenderMode,
  enabled = true,
  inputs: SceneEffectsInputs = {},
): SceneEffectsPlan | null {
  const pixelArt = inputs.pixelArt ?? null;
  // Pixel Art is how the view draws, not an effect the session's toggle turns off: its stages stay, alone.
  if (!enabled) return pixelArt ? { sceneLinear: false, bloom: null, imageProcessing: null, fxaa: false, ambientOcclusion: null, reflections: null,
    volumetricLighting: null, upscale: null, screenShadows: null, pixelArt } : null;
  const fogVolumesPresent = inputs.fogVolumesPresent === true;
  const sceneLinear =
    mode === "pbr" && effects.colorPipeline.mode === "sceneLinear";
  // Display-space colour is never brighter than white, so a Threshold of 1 or more leaves nothing to glow.
  const bloom = effects.bloom.enabled && (sceneLinear || effects.bloom.threshold < 1) ? effects.bloom : null;
  const vignette = effects.vignette.enabled ? effects.vignette : null;
  const colorGrading = effects.colorGrading.enabled ? inputs.colorGradingTexture ?? null : null;
  // The display stage is required to convert linear HDR scene color, and is
  // the only pass which can apply the vignette or LUT on either pipeline.
  const imageProcessing =
    sceneLinear || vignette || colorGrading ? { sceneLinear, vignette, colorGrading } : null;
  // Pixel Art's pixels are hard: no FXAA, whatever the tier draws.
  const fxaa = inputs.fxaa === true && !pixelArt;
  const allowed = inputs.allowed;
  const occlusion = mode === "pbr" && effects.ambientOcclusion.enabled && allowed?.ambientOcclusion !== false
    ? effects.ambientOcclusion : null;
  const ambientOcclusion = occlusion && inputs.detail?.ambientOcclusionDetail === "reduced" ? reducedOcclusion(occlusion) : occlusion;
  const reflections = wantsReflections(effects, allowed) && inputs.reflectiveMaterials !== false ? effects.reflections : null;
  // A tier without volumetric lighting keeps authored Fog Volumes: the pass
  // then runs exactly as with the project's scene-wide volumetrics off.
  const volume = effects.volumetricLighting.enabled && allowed?.volumetricLighting !== false
    ? effects.volumetricLighting
    : fogVolumesPresent ? { ...effects.volumetricLighting, enabled: true, density: 0 } : null;
  const volumetricLighting = volume && inputs.detail?.volumetricDetail === "reduced" ? reducedVolumetrics(volume) : volume;
  // The picture's size is Pixel Art's own, and its pixels are enlarged whole.
  const upscale = !pixelArt && effects.upscaling.enabled && effects.upscaling.renderScale < 1 ? effects.upscaling : null;
  // sceneLinear always yields imageProcessing, so it needs no separate term.
  const screenShadows = mode === "pbr" && inputs.screenShadows && inputs.screenShadows !== "off" ? inputs.screenShadows : null;
  if (!bloom && !imageProcessing && !fxaa && !ambientOcclusion && !reflections && !volumetricLighting && !upscale &&
    !screenShadows && !pixelArt)
    return null;
  return { sceneLinear, bloom, imageProcessing, fxaa, ambientOcclusion, reflections, volumetricLighting, upscale, screenShadows,
    ...(pixelArt ? { pixelArt } : {}) };
}

/**
 * Ambient Occlusion at `reduced` detail: two thirds of the project's Samples (rounded; at least one) and one 3 × 3 blur
 * pass. Its march and blur compile as their own programs, so `full` keeps exactly the programs it had.
 */
export function reducedOcclusion(
  occlusion: RenderEffectsSettings["ambientOcclusion"],
): RenderEffectsSettings["ambientOcclusion"] & { singleBlur: true } {
  return { ...occlusion, samples: Math.max(1, Math.round(occlusion.samples * 2 / 3)), singleBlur: true };
}

/**
 * Volumetric Lighting at `reduced` detail: half the project's Steps (at least one) at half its Resolution Scale (the
 * march's quarter-scale floor still holds). Fog at another scale than occlusion's loses the compose's shared depth reads.
 */
export function reducedVolumetrics(
  volume: RenderEffectsSettings["volumetricLighting"],
): RenderEffectsSettings["volumetricLighting"] {
  return { ...volume, steps: Math.max(1, Math.floor(volume.steps / 2)), resolutionScale: volume.resolutionScale / 2 };
}

/**
 * The plan for a view whose image another view shows and post-processes (a High Quality Render Target Capture on a
 * monitor): it keeps what that view cannot add (ambient occlusion, reflections, volumetrics, Screen-Space Shadows,
 * upscaling and FXAA) and leaves out bloom, the vignette and the LUT, which the showing view applies once. In Scene
 * Linear its display stage only encodes linear colour (`displayEncodingEffects`). Null when nothing is left.
 */
export function planWithoutScreenEffects(plan: SceneEffectsPlan | null): SceneEffectsPlan | null {
  if (!plan) return null;
  const next: SceneEffectsPlan = {
    ...plan,
    bloom: null,
    imageProcessing: plan.sceneLinear ? { sceneLinear: true, vignette: null, colorGrading: null } : null,
  };
  // Nor Pixel Art: the showing view draws its own picture.
  delete next.pixelArt;
  return next.imageProcessing || next.fxaa || next.ambientOcclusion || next.reflections || next.volumetricLighting ||
    next.upscale || next.screenShadows ? next : null;
}

/**
 * The plan a view's chain builds: without the stages whose output provably equals their input bit for bit, so they
 * neither draw nor hold targets. A weight or strength is part of `sceneEffectsKey`, so a change rebuilds the graph and
 * the view's readiness holds it as for any graph change. Every proof holds for finite colour: a non-finite pixel within
 * a stage's reach turns `blur · 0` into NaN, which the skipped stage no longer writes.
 * - Bloom at weight 0, in either pipeline: the Display Color pass's merge computes `base + blur · 0` = `base` and holds
 *   it as a target of the source's type stores it, which leaves a value read from such a target as it is; the rest of
 *   the pass then reads what it reads without bloom. Kept when it is the chain's only stage: the plan would turn null
 *   and the view would draw straight to its output.
 * - Real-Time Reflections at strength 0, in Scene Linear only: the compose's reflection multiplier is
 *   `clamp(pow(F · 0, 1))` = 0, so its term writes `color · 1 + ssr · 0` into a half-float target, as the half-float
 *   source holds it. In Display Space a compose of reflections alone converts to linear and back (`pow` 2.2), which is
 *   not exact. Kept when an authored stack feeds the chain (its output can be smaller than the render size; the compose
 *   resamples it into a full-size half-float target), and
 *   when its removal would leave the volumetric march the geometry pass alone, which then draws other meshes
 *   (`SpatialEffectsGraph.seeded`), a different depth.
 * - Ambient occlusion is never left out: at strength 0 the march and blurs write 1, but the compose divides by
 *   `max(Σ weights, 1e-6)`, and a pixel whose four taps are all depth-rejected (a surface near the camera against one
 *   ~10⁴ times farther) sums below the floor and darkens. No camera bounds that: an oblique mirror projection reaches
 *   past the far plane.
 */
export function withoutIdleStages(plan: SceneEffectsPlan, view: { authoredInput: boolean }): SceneEffectsPlan {
  const reflections = plan.reflections && plan.reflections.strength === 0 && plan.sceneLinear && !view.authoredInput &&
    (plan.ambientOcclusion || plan.screenShadows || !plan.volumetricLighting) ? null : plan.reflections;
  const others = plan.imageProcessing || plan.fxaa || plan.ambientOcclusion || reflections || plan.volumetricLighting ||
    plan.upscale || plan.screenShadows || plan.pixelArt;
  const bloom = plan.bloom && plan.bloom.weight === 0 && others ? null : plan.bloom;
  return bloom === plan.bloom && reflections === plan.reflections ? plan : { ...plan, bloom, reflections };
}

/** Display Color without the tone curve, exposure, contrast or white balance: linear colour encoded for display. */
export function displayEncodingEffects(effects: RenderEffectsSettings): RenderEffectsSettings {
  return { ...effects, toneMapping: "none", exposure: 1, contrast: 1, whiteBalance: { ...effects.whiteBalance, enabled: false } };
}

const TONE_MAPPING_TYPES: Record<RenderEffectsToneMapping, number> = {
  none: ImageProcessingConfiguration.TONEMAPPING_STANDARD,
  standard: ImageProcessingConfiguration.TONEMAPPING_STANDARD,
  aces: ImageProcessingConfiguration.TONEMAPPING_ACES,
  neutral: ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL,
};

/**
 * The Display Color configuration. Every consumer must build a dedicated
 * instance: a thin or camera ImageProcessingPostProcess owns its configuration
 * and resets applyByPostProcess when it is disposed, so sharing the Scene's
 * configuration would corrupt per-material image processing.
 *
 * Babylon's image-processing shader always finishes in toGammaSpace. With
 * fromLinearSpace it converts linear HDR to display while applying the
 * configured processing; without it the pass decodes display-space input,
 * applies the enabled processing and re-encodes, which keeps CEL and Legacy
 * Display output identity while allowing the vignette.
 */
export function sceneEffectsImageProcessingConfiguration(
  effects: RenderEffectsSettings,
  plan: SceneEffectsImageProcessingPlan,
): ImageProcessingConfiguration {
  const config = new ImageProcessingConfiguration();
  const linear = plan.sceneLinear;
  config.toneMappingEnabled = linear && effects.toneMapping !== "none";
  config.toneMappingType = linear
    ? TONE_MAPPING_TYPES[effects.toneMapping]
    : ImageProcessingConfiguration.TONEMAPPING_STANDARD;
  config.exposure = linear ? effects.exposure : 1;
  config.contrast = linear ? effects.contrast : 1;
  // A gradient (a sky, fog) spans many pixels per step of eight-bit colour: noise of a step hides the bands.
  if (linear) {
    config.ditheringEnabled = true;
    config.ditheringIntensity = 1 / 255;
  }
  if (linear && effects.whiteBalance.enabled) {
    config.whiteBalanceEnabled = true;
    config.temperature = effects.whiteBalance.temperature;
    config.tint = effects.whiteBalance.tint;
  }
  const vignette = plan.vignette;
  if (vignette) {
    config.vignetteEnabled = true;
    config.vignetteWeight = vignette.weight;
    config.vignetteColor = new Color4(
      vignette.color[0],
      vignette.color[1],
      vignette.color[2],
      1,
    );
    config.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
  }
  if (plan.colorGrading) {
    // A 3D LUT: Babylon's 2D-strip polyfill is GLSL-only on Babylon 9.40.
    config.colorGradingTexture = plan.colorGrading;
    config.colorGradingEnabled = true;
  }
  return config;
}

/**
 * A change in this key invalidates every compiled effect instance and the
 * prepared graph: settings are baked into pass defines and texture types.
 */
export function sceneEffectsKey(
  effects: RenderEffectsSettings,
  mode: RenderMode,
  enabled: boolean,
  inputs: SceneEffectsInputs = {},
): string {
  // The chain is built for a height asked for, a sample count and one way of choosing.
  const art = inputs.pixelArt;
  const pixelArt = art ? `:pixelArt${art.height}x${art.samples}${art.resolve === "final" ? "" : `:${art.resolve}`}${art.style === "world" ? ":world" : ""}` : "";
  if (!enabled) return `off${pixelArt}`;
  const lut = effects.colorGrading.enabled ? inputs.colorGradingTexture?.uniqueId : undefined;
  const allowed = inputs.allowed;
  const skipped = allowed
    ? `:skip${allowed.ambientOcclusion ? "" : "O"}${allowed.reflections ? "" : "R"}${allowed.volumetricLighting ? "" : "V"}`
    : "";
  // Presence only: a level is uniforms the pass reads live (`ScreenShadowsGraph`), so changing it rebuilds nothing.
  const screen = mode === "pbr" && inputs.screenShadows && inputs.screenShadows !== "off" ? ":screen" : "";
  const fxaa = inputs.fxaa ? ":fxaa" : "";
  const unreflective = inputs.reflectiveMaterials === false && wantsReflections(effects, allowed) ? ":unreflective" : "";
  // The reduced details compile other programs and targets.
  const detail = `${inputs.detail?.ambientOcclusionDetail === "reduced" ? ":aoReduced" : ""}${inputs.detail?.volumetricDetail === "reduced" ? ":volReduced" : ""}`;
  return `${mode}${JSON.stringify(effects)}${fxaa}${detail}${inputs.fogVolumesPresent ? ":fogVolumes" : ""}${lut === undefined ? "" : `:lut${lut}`}${skipped}${screen}${unreflective}${pixelArt}`;
}
