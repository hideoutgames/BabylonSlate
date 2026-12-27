import { framePacingWindow, type FramePacingWindow } from "./frame-pacing-window";
import type { DrawPass, RenderDiagnostics, WebGlCallGroup, WebGlCallTotals } from "@haptic/render";
import type { PlaySessionResult } from "./play-session";
import type { FrameAttribution, LongFrameAttribution } from "./frame-attribution";
import type { PlayProbe, ViewportProbe } from "./runtime-probes";
import { RENDER_QUALITY_PROFILES, SHADOW_PROFILES } from "@haptic/core";
import type { HostDeviceState, ThermalState } from "@haptic/vfs";
import { describeError } from "../lib/diagnostic-info";
import type { CpuSyntheticLoad } from "../lib/cpu-synthetic-load";
import { FEATURE_TEST_CHECK_SCENES } from "./feature-test-check-scenes";
import type { CollectionCounts } from "@haptic/debugger";
import { FEATURE_TEST_SOAK_DEFAULTS, runSoak, type FeatureTestSoakOptions, type FeatureTestSoakResult, type FeatureTestSoakTools } from "./feature-test-soak";
import { FEATURE_TEST_MAIN_CAMERA, FEATURE_TEST_PROFILE_VIEWS } from "../lib/feature-test/layout";

/** Console commands each scene runs in Play; the main scene exercises the full set. */
function featureTestCheckCommands(sceneName: string, mode: FeatureTestCheckMode): string[] {
  if (sceneName === "main" && mode === "full") return ["ft_stats", "ft_spawn 10", "ft_stats", "ft_stream", "ft_cel", "ft_pbr", "ft_fxaa", "ft_msaa"];
  // Occlusion Culling is the project's, on in the starter; the yardstick turns it on in case it was turned off.
  if (sceneName === "FT_Occlusion") return ["ft_stats", "ft_occlusion"];
  return ["ft_stats"];
}

/** Every check, in the order the dialog offers them. */
export const FEATURE_TEST_CHECK_MODES = ["quick", "full", "benchmark", "breakdown", "profile", "soak"] as const;
export type FeatureTestCheckMode = (typeof FEATURE_TEST_CHECK_MODES)[number];

/**
 * Performance profiles a Benchmark sweeps per scene: each quality tier. A
 * profile's commands can rebuild shaders and render targets, so sampling waits
 * for the view to draw again.
 */
export const FEATURE_TEST_BENCHMARK_PROFILES: readonly { label: string; commands: readonly string[] }[] = [
  { label: "low", commands: ["quality low"] },
  { label: "medium", commands: ["quality medium"] },
  { label: "high", commands: ["quality high"] },
  { label: "ultra", commands: ["quality ultra"] },
];

/**
 * How a Breakdown measures each feature's GPU cost. A tablet GPU near its cap runs at two speeds with hysteresis, so a
 * change measured there says only whether the step crossed the cap, not what the feature costs.
 * - `add-one` (the default): from a light base well below the cap (`FEATURE_TEST_BREAKDOWN_BASES`), each step turns
 *   one feature on at its Medium value, so every sample stays below the cap and a change is that feature's own cost.
 * - `remove-one`: from the Medium tier, each step turns one feature off or lowers one cost: what it saves at a shipping
 *   tier, meaningful only while that tier is below the cap.
 */
/**
 * `water`: what each part of water costs, removed one at a time from the Medium tier at half resolution (`FEATURE_TEST_BREAKDOWN_WATER_STEPS`).
 * `shadows`: what each part of shadows costs, removed the same way (`FEATURE_TEST_BREAKDOWN_SHADOW_STEPS`).
 */
export type FeatureTestBreakdownMethod = "add-one" | "remove-one" | "water" | "shadows";
export const FEATURE_TEST_BREAKDOWN_METHODS: readonly FeatureTestBreakdownMethod[] = ["add-one", "remove-one", "water", "shadows"];
export const FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD: FeatureTestBreakdownMethod = "add-one";

/** What a Breakdown's baselines run: applied after `quality reset` before the warm-up and after every step. */
export interface FeatureTestBreakdownBase {
  /** How the report names it (`FeatureTestBreakdownInfo.tier`). */
  label: string;
  commands: readonly string[];
}

const MEDIUM = { ...RENDER_QUALITY_PROFILES.medium, shadows: SHADOW_PROFILES.medium };

export const FEATURE_TEST_BREAKDOWN_BASES: Readonly<Record<FeatureTestBreakdownMethod, FeatureTestBreakdownBase>> = {
  "add-one": {
    label: "low at resolution 0.5, without post-processing, anti-aliasing, water reflections, water refraction, occlusion culling or captures; shadow filter low; water detail low",
    // Each feature a step turns on is off here by name, so the base does not depend on what the Low tier holds.
    commands: [
      "quality low",
      "quality resolution scale 0.5",
      "quality shadows filter low",
      "quality water shadingDetail low",
      "quality water reflections sky",
      "quality water refraction off",
      "quality geometry occlusion off",
      "antialiasing method off",
      "quality postprocessing ambientOcclusion off",
      "quality postprocessing reflections off",
      "quality postprocessing volumetricLighting off",
      "postprocessing off",
      "rendertargets off",
    ],
  },
  "remove-one": {
    label: "medium",
    commands: ["quality medium"],
  },
  // Half resolution keeps a tablet's GPU below the point where it drops to its slower speed (SATURATED at full
  // resolution), so each water step's change is that part's own cost.
  water: { label: "medium at resolution 0.5", commands: ["quality medium", "quality resolution scale 0.5"] },
  // As for water: half resolution is the measuring base only, so each shadow step's change is that part's own cost.
  shadows: { label: "medium at resolution 0.5", commands: ["quality medium", "quality resolution scale 0.5"] },
};

/**
 * An add-one Breakdown keeps every sample below this GPU-busy time (mean frame time without fences): past it the GPU
 * nears its cap and may change speed, so a baseline over it flags the run OVER CAP.
 */
export const ADD_ONE_CAP_MS = 30;

/** Scenes a Breakdown measures unless every scene is asked for: the GPU-heaviest, and the occlusion culling yardstick. */
export const FEATURE_TEST_BREAKDOWN_SCENES = FEATURE_TEST_CHECK_SCENES.filter((scene) => scene.name === "FT_World" || scene.name === "FT_Occlusion");
/** A Shadows Breakdown's scenes unless every scene is asked for: the three whose frames shadows weigh on most. */
export const FEATURE_TEST_BREAKDOWN_SHADOW_SCENES = FEATURE_TEST_CHECK_SCENES.filter((scene) => scene.name === "main" || scene.name === "FT_Occlusion" || scene.name === "FT_Stress");
/** A Water Breakdown's scenes unless every scene is asked for: FT_World, which holds every water body kind. */
export const FEATURE_TEST_BREAKDOWN_WATER_SCENES = FEATURE_TEST_CHECK_SCENES.filter((scene) => scene.name === "FT_World");

/** A Breakdown step: its commands, what undoes them besides `quality reset` and the base, and the render settings it may change. */
export interface FeatureTestBreakdownStep {
  label: string;
  commands: readonly string[];
  restore?: readonly string[];
  /** A baseline: the base, nothing changed. */
  baseline?: boolean;
  /**
   * Render-settings fingerprint fields (`RenderDiagnostics.settings`) the step changes: any other change is flagged,
   * and a step that changes none of them is skipped (its setting already holds that value).
   */
  fields?: readonly string[];
  /**
   * Remove-one and Profile: its saving overlaps another step's (a lower setting of a feature another step turns off, one
   * effect of the post-processing another step turns off, or a resolution scale that shrinks every pass), so the
   * NON-ADDITIVE check and a Profile's sum of savings leave it out.
   */
  overlaps?: boolean;
  /** Add-one: the label of another step whose cost this one includes (AO and SSR run in the post-processing stack). */
  includes?: string;
  /**
   * Profile: the step adds work rather than removing it (the geometry pass drawn a second time), so its positive change
   * is the cost of that work; it ranks after the steps that save.
   */
  adds?: boolean;
  /**
   * Profile: the row is sampled with the Check's own samplers off (`gpubusy off`, no GPU probes, no half-second
   * diagnostics reads): only its animation frames and what ran in its long ones. Each later row turns them on again.
   */
  samplersOff?: boolean;
  /** Profile: windows the step is measured in, each between two baselines (`PROFILE_STEP_REPEATS` when absent). */
  repeats?: number;
}

const POST_FIELDS = [
  "post.scale", "post.ambientOcclusion", "post.reflections", "post.volumetricLighting", "post.antiAliasingQuality", "post.antiAliasing", "post.samples",
  "post.ambientOcclusionDetail", "post.volumetricDetail",
] as const;
const ANTI_ALIASING_FIELDS = ["post.antiAliasingQuality", "post.antiAliasing", "post.samples"] as const;
const WATER_DETAIL_FIELDS = ["water.shadingDetail", "water.fft"] as const;

/**
 * Remove-one (`FEATURE_TEST_BREAKDOWN_BASES["remove-one"]`, the Medium tier): one feature off (or one cost lowered) at
 * a time, so its change against the baselines around it is what that feature saves. At Medium, `shadows medium`,
 * `shadow filter medium`, `water detail medium`, `volumetrics off` and `MSAA 2x` already hold and are skipped.
 */
export const FEATURE_TEST_BREAKDOWN_STEPS: readonly FeatureTestBreakdownStep[] = [
  { label: "shadows off", commands: ["quality shadows enabled off"], fields: ["shadows", "shadows.filter"] },
  { label: "shadows medium", commands: ["quality shadows medium"], fields: ["shadows", "shadows.filter"], overlaps: true },
  // The shadow filter alone: Castaño's 5 × 5 kernel (nine taps) in place of the level's (High's 7 × 7, sixteen).
  { label: "shadow filter medium", commands: ["quality shadows filter medium"], fields: ["shadows.filter"], overlaps: true },
  { label: "water refraction off", commands: ["quality water refraction off"], fields: ["water.refraction"] },
  { label: "water reflections sky", commands: ["quality water reflections sky"], fields: ["water.reflections"] },
  { label: "water detail low", commands: ["quality water shadingDetail low"], fields: WATER_DETAIL_FIELDS },
  { label: "water detail medium", commands: ["quality water shadingDetail medium"], fields: WATER_DETAIL_FIELDS, overlaps: true },
  { label: "post low", commands: ["quality postprocessing low"], fields: POST_FIELDS, overlaps: true },
  { label: "AO off", commands: ["quality postprocessing ambientOcclusion off"], fields: ["post.ambientOcclusion"], overlaps: true },
  { label: "SSR off", commands: ["quality postprocessing reflections off"], fields: ["post.reflections"], overlaps: true },
  { label: "volumetrics off", commands: ["quality postprocessing volumetricLighting off"], fields: ["post.volumetricLighting"], overlaps: true },
  // The project's method off for the session; `quality reset` returns it.
  { label: "MSAA off", commands: ["antialiasing method off"], fields: ANTI_ALIASING_FIELDS },
  // Its saving is part of "MSAA off": a lower setting of the same feature.
  { label: "MSAA 2x", commands: ["quality postprocessing antialiasing medium"], fields: ANTI_ALIASING_FIELDS, overlaps: true },
  { label: "post off", commands: ["postprocessing off"], restore: ["postprocessing on"], fields: ["post.enabled"] },
  { label: "captures off", commands: ["rendertargets off"], restore: ["rendertargets on"], fields: ["captures"] },
  { label: "resolution 0.5", commands: ["quality resolution scale 0.5"], fields: ["resolution.scale"], overlaps: true },
];

/**
 * Add-one (`FEATURE_TEST_BREAKDOWN_BASES["add-one"]`): one feature on at its Medium value at a time, so its change
 * against the baselines around it is that feature's own cost below the GPU cap. The base's commands undo each step.
 */
export const FEATURE_TEST_BREAKDOWN_ADD_ONE_STEPS: readonly FeatureTestBreakdownStep[] = [
  // The base turns the method off; each step names the method and its quality.
  { label: "MSAA 2x", commands: ["antialiasing method msaa", "quality postprocessing antialiasing medium"], fields: ANTI_ALIASING_FIELDS },
  { label: "MSAA 4x", commands: ["antialiasing method msaa", "quality postprocessing antialiasing high"], fields: ANTI_ALIASING_FIELDS },
  // FXAA runs in the post-processing stack, so its step includes it, as AO's and SSR's do.
  {
    label: "AA fxaa", commands: ["postprocessing on", "antialiasing method fxaa"],
    fields: ["post.enabled", ...ANTI_ALIASING_FIELDS], includes: "post-processing",
  },
  {
    label: `shadow filter ${MEDIUM.shadows.filterQuality}`,
    commands: [`quality shadows filter ${MEDIUM.shadows.filterQuality}`], fields: ["shadows.filter"],
  },
  // FXAA, AO and SSR run in the post-processing stack, so their steps include it; this one measures the stack alone.
  { label: "post-processing", commands: ["postprocessing on"], fields: ["post.enabled"] },
  {
    label: "AO", commands: ["postprocessing on", "quality postprocessing ambientOcclusion on"],
    fields: ["post.enabled", "post.ambientOcclusion"], includes: "post-processing",
  },
  {
    label: "SSR", commands: ["postprocessing on", "quality postprocessing reflections on"],
    fields: ["post.enabled", "post.reflections"], includes: "post-processing",
  },
  // Each from the base on its own; the notes name the FFT grid it ran, resolution-independent work the detail may change.
  { label: "water detail medium", commands: ["quality water shadingDetail medium"], fields: WATER_DETAIL_FIELDS },
  { label: "water detail high", commands: ["quality water shadingDetail high"], fields: WATER_DETAIL_FIELDS },
  {
    label: "water refraction",
    commands: ["quality water refraction on", `quality water refractionScale ${MEDIUM.water.refractionScale}`],
    fields: ["water.refraction", "water.refractionScale"],
  },
  // Medium's own reflections march the scene copy; planar, which renders the scene again for flat water, is High's.
  {
    label: "screen-space water reflection",
    commands: ["quality water reflections screenSpace", `quality water reflectionSteps ${MEDIUM.water.reflectionSteps}`],
    fields: ["water.reflections"],
  },
  {
    label: "planar water reflection",
    commands: ["quality water reflections planar", `quality water planarScale ${MEDIUM.water.planarScale}`],
    fields: ["water.reflections", "water.planarScale"],
  },
  { label: "captures", commands: ["rendertargets on"], fields: ["captures"] },
  { label: `resolution ${MEDIUM.resolution.scale}`, commands: [`quality resolution scale ${MEDIUM.resolution.scale}`], fields: ["resolution.scale"] },
];

/** A `waterdebug` part off, undone by switching it back on (`quality reset` leaves debug switches as they are). */
const waterPartOff = (part: string, label: string): FeatureTestBreakdownStep => ({
  label, commands: [`waterdebug ${part} off`], restore: [`waterdebug ${part} on`], fields: ["water.debug"], overlaps: true,
});

/**
 * Water (`FEATURE_TEST_BREAKDOWN_BASES.water`, the Medium tier at half resolution): every water surface off, then one part of water off, or
 * one water setting lowered, at a time. Every step but `water off` is a share of what that one saves (`overlaps`). At
 * Medium, Contact Resolution 256 already holds. Medium's FFT Size and Water Mesh Density are already the lowest, so
 * those two steps raise them to the previous Medium's (128, 0.75): their change is what that would cost.
 */
export const FEATURE_TEST_BREAKDOWN_WATER_STEPS: readonly FeatureTestBreakdownStep[] = [
  { label: "water off", commands: ["waterdebug water off"], restore: ["waterdebug water on"], fields: ["water.debug"] },
  waterPartOff("prepass", "water pre-pass off"),
  waterPartOff("lighting", "water lighting off"),
  waterPartOff("shadows", "water shadows off"),
  waterPartOff("waves", "water waves off"),
  waterPartOff("foam", "water foam off"),
  { label: "water reflections sky", commands: ["quality water reflections sky"], fields: ["water.reflections"], overlaps: true },
  { label: "water refraction off", commands: ["quality water refraction off"], fields: ["water.refraction"], overlaps: true },
  { label: "water detail low", commands: ["quality water shadingDetail low"], fields: WATER_DETAIL_FIELDS, overlaps: true },
  { label: "water fft 1 cascade", commands: ["quality water fftCascades 1"], fields: ["water.fft"], overlaps: true },
  { label: "water fft 128", commands: ["quality water fftSize 128"], fields: ["water.fft"], overlaps: true },
  { label: "water mesh 0.75", commands: ["quality water meshDensity 0.75"], fields: ["water.meshDensity"], overlaps: true },
];

/** A `shadowdebug` part off, undone by switching it back on (`quality reset` leaves debug switches as they are). */
const shadowPartOff = (part: string, label: string): FeatureTestBreakdownStep => ({
  label, commands: [`shadowdebug ${part} off`], restore: [`shadowdebug ${part} on`], fields: ["shadows.debug"], overlaps: true,
});

/**
 * Shadows (`FEATURE_TEST_BREAKDOWN_BASES.shadows`, the Medium tier at half resolution): shadows off as a whole, then one
 * part off, or one setting lowered, at a time. Every step but `shadows off` is a share of what that one saves
 * (`overlaps`). `shadow casters off` leaves each map layer bound and cleared and draws nothing into it, so its saving
 * is the casters' geometry; `shadow passes off` stops the map passes, so what it saves beyond the casters is the
 * passes themselves; what `shadows off` saves beyond both is the sampling in lit surfaces.
 */
export const FEATURE_TEST_BREAKDOWN_SHADOW_STEPS: readonly FeatureTestBreakdownStep[] = [
  { label: "shadows off", commands: ["quality shadows enabled off"], fields: ["shadows", "shadows.filter"] },
  shadowPartOff("casters", "shadow casters off"),
  shadowPartOff("passes", "shadow passes off"),
  { label: "shadows low", commands: ["quality shadows low"], fields: ["shadows", "shadows.filter"], overlaps: true },
  { label: "shadow filter low", commands: ["quality shadows filter low"], fields: ["shadows.filter"], overlaps: true },
  { label: "screen-space shadows off", commands: ["quality shadows screen off"], fields: ["shadows.screen"], overlaps: true },
  { label: "reflection shadows off", commands: ["quality shadows reflections off"], fields: ["shadows.reflections"], overlaps: true },
];

/** The scenes a Breakdown by `method` measures: every Feature Test scene with `allScenes`. */
export function featureTestBreakdownScenes(method: FeatureTestBreakdownMethod, allScenes: boolean): readonly { name: string; path: string }[] {
  if (allScenes) return FEATURE_TEST_CHECK_SCENES;
  if (method === "shadows") return FEATURE_TEST_BREAKDOWN_SHADOW_SCENES;
  return method === "water" ? FEATURE_TEST_BREAKDOWN_WATER_SCENES : FEATURE_TEST_BREAKDOWN_SCENES;
}

/** The only scene a Profile plays: the main scene, whose frame the session's own quality tier draws. */
export const FEATURE_TEST_PROFILE_SCENES = FEATURE_TEST_CHECK_SCENES.filter((scene) => scene.name === "main");

/** The session before a Profile's first step: what its toggling steps turn back to. */
export interface FeatureTestProfileState {
  /** Whether post-processing runs and every-frame captures draw: their steps turn them off, then back. */
  postProcessing: boolean;
  captures: boolean;
  /** Whether Play composites its Scene Layers (`scenelayers`). */
  layers: boolean;
}

/** The session's state from a baseline's settings fingerprint; a missing field reads as Play's default. */
export function profileState(settings: Readonly<Record<string, string>> | undefined): FeatureTestProfileState {
  return {
    postProcessing: settings?.["post.enabled"] !== "false",
    captures: settings?.captures !== "suspended",
    layers: settings?.layers !== "hidden",
  };
}

/**
 * The resolution a Profile holds for every row: the session's scale, from its fingerprint before it. `quality reset`
 * clears a session's own scale, so `quality resolution scale` at it is the Profile's base, applied again after every
 * reset.
 */
export function profileResolutionPin(settings: Readonly<Record<string, string>> | undefined): { scale: number } {
  const scale = Number(settings?.["resolution.scale"] ?? 1);
  return { scale: Number.isFinite(scale) && scale > 0 ? scale : 1 };
}

const GEOMETRY_EFFECT_FIELDS = ["post.ambientOcclusion", "post.reflections", "post.volumetricLighting", "shadows.screen"] as const;

/** A Profile view's name in its labels (`light shadows off`), by `FEATURE_TEST_PROFILE_VIEWS`. */
export type FeatureTestProfileViewName = keyof typeof FEATURE_TEST_PROFILE_VIEWS;
/**
 * The view a Profile warms up at and revisits unchanged through the run, so its baselines show how the device drifted
 * (`profileDrift`): the heavy one, whose steps take most of the run.
 */
export const PROFILE_CONTROL_VIEW: FeatureTestProfileViewName = "heavy";

/** The command that holds the camera at a Profile view. */
export function possessProfileView(view: FeatureTestProfileViewName): string {
  return `possess "${FEATURE_TEST_PROFILE_VIEWS[view].name}"`;
}

/**
 * A Profile's plan (`featureTestProfileSequence`): each step on top of the session's own quality tier and undone by
 * `quality reset` and its `restore` before the next, measured at fixed camera views between baselines of the same view,
 * so its change against them is what it saves there. A step at two views shows whether its cost follows the pixels (the
 * same at both) or what the view draws. Steps marked `overlaps` save part of another step's saving. Every step sizes an
 * architecture option:
 *
 * - the whole-frame switch: the world hidden (no world mesh, no shadow map redrawn, no capture, no post-processing:
 *   clears, Scene Layers and presentation, the pipeline's floor);
 * - the shadow map passes: all of them off (the maps stay allocated and sampled), the sun's alone, the spot and point
 *   lights' alone, and every map drawn at half its edge (`shadowdebug fulltiles off`: the same maps and draws, a
 *   quarter of the texels, in the same atlas), so the passes' cost is split by light and told apart from their texels;
 * - the passes that draw the world again: every geometry effect off, the geometry pass they read drawn a second time
 *   (`worlddebug geometryonce off`, a cost added: its positive change is one pass's cost) and that second pass under a
 *   1x1 scissor (`geometryoncescissor off`: its draws and vertices without its fragments), and all of them with the
 *   captures and Mirrors' live reflection at once (`world drawn once`).
 *
 * A Profile step never changes a setting that releases the shadow atlas (`quality shadows enabled off`, a shadow level
 * or resolution change): `quality reset` would re-create it, a 256 MiB depth texture array, on top of the programs the
 * steps have compiled, and a memory-limited device kills the page. `shadow tiles half` plans its smaller maps in the
 * level's atlas, which stays the same object.
 *
 * `light` (few draws) takes first one window with the Check's own samplers off (`samplersOff`), right after its first
 * baseline so a run that stops later still has it, then the world hidden, the shadow map passes and their splits, the
 * geometry effects together, and the world drawn once. `heavy` (many draws, no Mirror on screen; the control view) takes what follows the draws rather
 * than the pixels: the world hidden, the shadow map passes, the geometry effects together and the geometry pass drawn
 * twice, whole and scissored (where it draws the most), and the world drawn once: the measurement rows sit in the heavy view only, which draws the most passes and binds, so the run stays within the 720 s the unit test bounds its windows to. `mirror` (both Mirrors and the capture monitors on screen) takes
 * the captures, the Mirrors' reflection and the world drawn once.
 */
export function featureTestProfilePlan(state: FeatureTestProfileState): FeatureTestBreakdownPlan {
  const world = (label: string, part: string): FeatureTestBreakdownStep =>
    ({ label, commands: [`worlddebug ${part} off`], restore: [`worlddebug ${part} on`], fields: ["world.debug"], overlaps: true });
  const captures = `rendertargets ${state.captures ? "on" : "off"}`;
  const post = `postprocessing ${state.postProcessing ? "on" : "off"}`;
  const worldHidden: FeatureTestBreakdownStep = {
    label: "world hidden", commands: ["worlddebug world off", "shadowdebug passes off", "rendertargets off", "postprocessing off"],
    restore: ["worlddebug world on", "shadowdebug passes on", captures, post],
    fields: ["world.debug", "shadows.debug", "captures", "post.enabled"], overlaps: true,
  };
  // No map redrawn, the last maps still sampled: what redrawing the maps costs.
  const shadowPassesOff = shadowPartOff("passes", "shadow passes off");
  // The same for the sun's maps alone and for the spot and point lights' alone: which maps the passes' cost follows.
  const sunPassesOff = shadowPartOff("sunpasses", "sun shadow passes off");
  const localPassesOff = shadowPartOff("localpasses", "local shadow passes off");
  // Every map drawn again at half its edge (a quarter of its texels) with the same lights, cascades and casters, into
  // the same atlas: whether the passes' cost follows their texels or their draws.
  const halfTiles = shadowPartOff("fulltiles", "shadow tiles half");
  // The geometry pass the four effects read, drawn once more first into targets nothing reads, the picture unchanged:
  // what one geometry pass costs (a cost added). Scissored to 1x1, the second pass keeps its draws and vertices and
  // drops its fragments, so the two say whether the pass is bound by its draws and vertices or by its pixels.
  const geometryTwice = (label: string, part: string): FeatureTestBreakdownStep => ({ ...world(label, part), adds: true });
  const geometryRepeat = geometryTwice("geometry pass drawn twice", "geometryonce");
  const geometryRepeatScissored = geometryTwice("geometry pass drawn twice, scissored", "geometryoncescissor");
  // Every effect that reads the geometry pass, so the pass itself goes too.
  const geometryOff: FeatureTestBreakdownStep = {
    label: "geometry effects off",
    commands: [
      "quality postprocessing ambientOcclusion off", "quality postprocessing reflections off",
      "quality postprocessing volumetricLighting off", "quality shadows screen off",
    ],
    fields: GEOMETRY_EFFECT_FIELDS, overlaps: true,
  };
  // Every pass that draws the world again besides the main one off together: what drawing it once would save. The shadow
  // map passes stop while the maps stay allocated and sampled, so no atlas is released.
  const once: FeatureTestBreakdownStep = {
    label: "world drawn once",
    commands: [
      "shadowdebug passes off", "quality postprocessing ambientOcclusion off", "quality postprocessing reflections off",
      "quality postprocessing volumetricLighting off", "quality shadows screen off", "rendertargets off", "quality geometry mirrors environment",
    ],
    restore: ["shadowdebug passes on", captures],
    fields: ["shadows.debug", ...GEOMETRY_EFFECT_FIELDS, "captures", "geometry.mirrors"], overlaps: true,
  };
  // The Check's own samplers off for one window: whether they cause long frames (the iPhone's at any load).
  const samplersOff: FeatureTestBreakdownStep = { label: "samplers off", commands: [], samplersOff: true, repeats: 1 };
  return {
    views: [
      {
        name: "light", enter: [possessProfileView("light")], steps: [
          samplersOff, worldHidden, shadowPassesOff, sunPassesOff, localPassesOff, halfTiles, geometryOff, once,
        ],
      },
      {
        name: "heavy", enter: [possessProfileView("heavy")], steps: [
          worldHidden, shadowPassesOff, geometryOff, geometryRepeat, geometryRepeatScissored, once,
        ],
      },
      {
        name: "mirror", enter: [possessProfileView("mirror")], steps: [
          { label: "captures off", commands: ["rendertargets off"], restore: [captures], fields: ["captures"] },
          { label: "mirrors environment", commands: ["quality geometry mirrors environment"], fields: ["geometry.mirrors"] },
          once,
        ],
      },
    ],
  };
}

/**
 * A Profile's run order after its warm-up at the control view: each view's steps interleaved with its baselines in
 * short windows, A B A B A C A C A … (`interleavedSequence`), so a change of the device's speed during a step falls on
 * its baselines alike; then the control view once more, unchanged (`heavy drift`), so the drift line spans the whole run.
 */
export function featureTestProfileSequence(state: FeatureTestProfileState): FeatureTestBreakdownSequenceStep[] {
  return [
    ...interleavedSequence(featureTestProfilePlan(state).views),
    { label: `${PROFILE_CONTROL_VIEW} drift`, commands: [possessProfileView(PROFILE_CONTROL_VIEW)], baseline: true, view: PROFILE_CONTROL_VIEW },
  ];
}

/** The Profile step a sample measured, by its label (`heavy shadows off`); undefined for baselines and warm-up windows. */
export function profileStep(label: string): FeatureTestBreakdownSequenceStep | undefined {
  const step = featureTestProfileSequence({ postProcessing: true, captures: true, layers: true }).find((entry) => entry.label === label);
  return step?.baseline ? undefined : step;
}

/** A camera a Breakdown measures from: `enter` switches to it before its first baseline, and it stays until the next view's. */
export interface FeatureTestBreakdownView {
  /** Prefixes the view's labels; none for the scene's own camera. */
  name?: string;
  enter?: readonly string[];
  steps: readonly FeatureTestBreakdownStep[];
}

/** What a Breakdown measures in one scene. */
export interface FeatureTestBreakdownPlan {
  views: readonly FeatureTestBreakdownView[];
}

const OCCLUSION_STEPS: Readonly<Record<Exclude<FeatureTestBreakdownMethod, "water" | "shadows">, FeatureTestBreakdownStep>> = {
  "add-one": { label: "occlusion on", commands: ["quality geometry occlusion on"], fields: ["geometry.occlusion"] },
  "remove-one": { label: "occlusion off", commands: ["quality geometry occlusion off"], fields: ["geometry.occlusion"] },
};

/**
 * FT_Occlusion (`lib/feature-test/occlusion.ts`): Occlusion Culling against baselines that hold the other value (off in
 * the add-one base, on at Medium), from the street (the scene's main camera, `Camera`) and from a doorway of the rooms
 * (`Rooms Camera`), each possessed by name.
 */
function occlusionPlan(method: Exclude<FeatureTestBreakdownMethod, "water" | "shadows">): FeatureTestBreakdownPlan {
  const step = OCCLUSION_STEPS[method];
  return {
    views: [{ steps: [step] }, { name: "rooms", enter: ['possess "Rooms Camera"'], steps: [step] }],
  };
}

/**
 * A scene's Breakdown plan: a Water Breakdown measures its water steps in any scene; otherwise FT_Occlusion measures
 * occlusion culling from two cameras (on either method's base), every other scene the method's feature steps.
 */
export function featureTestBreakdownPlan(
  sceneName: string, method: FeatureTestBreakdownMethod = FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD,
): FeatureTestBreakdownPlan {
  if (method === "water") return { views: [{ steps: FEATURE_TEST_BREAKDOWN_WATER_STEPS }] };
  if (method === "shadows") return { views: [{ steps: FEATURE_TEST_BREAKDOWN_SHADOW_STEPS }] };
  if (sceneName === "FT_Occlusion") return occlusionPlan(method);
  return { views: [{ steps: method === "add-one" ? FEATURE_TEST_BREAKDOWN_ADD_ONE_STEPS : FEATURE_TEST_BREAKDOWN_STEPS }] };
}

/** A step in a Breakdown's run order, its label prefixed with its view's name. */
export interface FeatureTestBreakdownSequenceStep extends FeatureTestBreakdownStep {
  view?: string;
}

/**
 * The order a Breakdown measures in: per view, a baseline before every step and one after the last (A B A C A …), so
 * each step is compared with the two baselines immediately around it and slow drift (thermal throttling, background
 * work) cancels. A view's first baseline runs its `enter` commands. A baseline right after a skipped step's is not
 * measured again (`benchmarkProfiles`).
 */
export function breakdownSequence(
  views: readonly FeatureTestBreakdownView[] = featureTestBreakdownPlan("FT_World").views,
): FeatureTestBreakdownSequenceStep[] {
  const sequence: FeatureTestBreakdownSequenceStep[] = [];
  for (const view of views) {
    const prefix = view.name ? `${view.name} ` : "";
    const tag = view.name ? { view: view.name } : {};
    const baseline = (n: number): FeatureTestBreakdownSequenceStep => ({
      label: `${prefix}baseline ${n}`, commands: n === 1 ? view.enter ?? [] : [], baseline: true, ...tag,
    });
    view.steps.forEach((step, index) => sequence.push(baseline(index + 1), { ...step, label: `${prefix}${step.label}`, ...tag }));
    sequence.push(baseline(view.steps.length + 1));
  }
  return sequence;
}

/** Windows each Profile step is measured in, each between two baselines (A B A B A). */
export const PROFILE_STEP_REPEATS = 2;

/**
 * A Profile's order per view: a baseline, then each step `PROFILE_STEP_REPEATS` times with a baseline after each
 * (A B A B A C A C A …). The repeats carry the step's label, and its comparison is their mean (`profileRanking`).
 */
export function interleavedSequence(views: readonly FeatureTestBreakdownView[]): FeatureTestBreakdownSequenceStep[] {
  const sequence: FeatureTestBreakdownSequenceStep[] = [];
  for (const view of views) {
    const prefix = view.name ? `${view.name} ` : "";
    const tag = view.name ? { view: view.name } : {};
    let baselines = 0;
    const baseline = (): FeatureTestBreakdownSequenceStep => {
      baselines += 1;
      return { label: `${prefix}baseline ${baselines}`, commands: baselines === 1 ? view.enter ?? [] : [], baseline: true, ...tag };
    };
    sequence.push(baseline());
    for (const step of view.steps) {
      for (let repeat = 0; repeat < (step.repeats ?? PROFILE_STEP_REPEATS); repeat++) sequence.push({ ...step, label: `${prefix}${step.label}`, ...tag }, baseline());
    }
  }
  return sequence;
}

/** The step a Breakdown sample of `sceneName` measured, by its label; undefined for warm-up windows and unknown labels. */
export function breakdownStep(
  sceneName: string, label: string, method: FeatureTestBreakdownMethod = FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD,
): FeatureTestBreakdownSequenceStep | undefined {
  return breakdownSequence(featureTestBreakdownPlan(sceneName, method).views).find((step) => step.label === label);
}

/**
 * Why a Breakdown step is skipped: its fingerprint `fields` hold the same values with the step applied (`settings`)
 * as at the baseline before it (`reference`), so measuring it would compare the baseline with itself. Null when it
 * changes one, or when it names no fields or either fingerprint is missing.
 */
export function breakdownSkip(
  fields: readonly string[] | undefined,
  reference: Readonly<Record<string, string>> | undefined,
  settings: Readonly<Record<string, string>> | undefined,
): string | null {
  if (!fields?.length || !reference || !settings) return null;
  if (fields.some((field) => reference[field] !== settings[field])) return null;
  return `already ${fields.map((field) => `${field} ${settings[field] ?? "-"}`).join(", ")}`;
}

/** Whether a sample is a Breakdown baseline (never a warm-up window). */
export function isBreakdownBaseline(sample: FeatureTestBenchmarkSample): boolean {
  return !sample.warmup && sample.baseline === true;
}

/**
 * What a Breakdown compares: the median GPU-busy time per frame (`gpuBusy`, from fences, unaffected by display pacing)
 * when both sides measured it, else the mean frame interval.
 */
function breakdownValue(sample: FeatureTestBenchmarkSample, gpu: boolean): number | null {
  return gpu ? sample.gpuBusy?.medianMs ?? null : meanFrameMs(sample.frames);
}

/**
 * A sample's mean frame interval: the window over its frames. The median snaps to a multiple of the display's refresh
 * interval (a vsync-paced frame lasts 16.7, 33.3 or 50 ms, nothing between), so a few frames moving between two of
 * them jump it by a whole interval; the mean moves in proportion.
 */
export function meanFrameMs(frames: FrameStats | null): number | null {
  return frames?.meanMs ?? null;
}

/** A change against baselines: in ms, and as a share of them. */
export interface BaselineDelta {
  ms: number;
  percent: number;
}

/**
 * A sample's change in `value` against the baselines of its view around it (the mean of the nearest measured before
 * and after it), or null when it or they are unmeasured. A baseline's change is against its view's first baseline:
 * its drift. Warm-up windows have none and are never references.
 */
function deltaAroundBaselines(
  samples: readonly FeatureTestBenchmarkSample[],
  sample: FeatureTestBenchmarkSample,
  value: (entry: FeatureTestBenchmarkSample) => number | null,
): BaselineDelta | null {
  const index = samples.indexOf(sample);
  const own = index < 0 || sample.warmup ? null : value(sample);
  if (own === null) return null;
  const measured = (entry: FeatureTestBenchmarkSample) => isBreakdownBaseline(entry) && entry.view === sample.view && value(entry) !== null;
  const around = (isBreakdownBaseline(sample)
    ? [samples.find(measured)]
    : [samples.slice(0, index).reverse().find(measured), samples.slice(index + 1).find(measured)])
    .filter((entry): entry is FeatureTestBenchmarkSample => entry !== undefined);
  if (!around.length) return null;
  const base = around.reduce((total, entry) => total + value(entry)!, 0) / around.length;
  const ms = own - base;
  return { ms, percent: (ms / base) * 100 };
}

/**
 * A Breakdown step's change against the baselines of its view around it (`deltaAroundBaselines`): in median GPU-busy
 * time per frame when the step and those baselines measured it (`basis: "gpu"`), else in mean frame interval
 * (`"frame"`).
 */
export function breakdownDelta(
  samples: readonly FeatureTestBenchmarkSample[],
  sample: FeatureTestBenchmarkSample,
): (BaselineDelta & { basis: "gpu" | "frame" }) | null {
  for (const gpu of [true, false]) {
    const delta = deltaAroundBaselines(samples, sample, (entry) => breakdownValue(entry, gpu));
    if (delta) return { ...delta, basis: gpu ? "gpu" : "frame" };
  }
  return null;
}

/**
 * A Profile step against the baselines of its view on either side of it (A B A): each in median GPU-busy time per frame
 * where the step and both baselines measured it (`basis: "gpu"`; display pacing quantises frame time, never it), else
 * in mean frame time. `change` is the step against their mean; `spread`, how far the two baselines differ. When they
 * differ by more than the step's own change and by more than `PROFILE_SETTLED_SPREAD` of their mean (`unsettled`), the view drifted across it as much as the step moved it, and
 * the change says nothing. `after` is null where the baseline after it was not measured (the sweep stopped); the
 * change is then against the one before. `cpu` is the median CPU frame cost's change, the same way.
 */
export interface ProfileComparison {
  label: string;
  view: string | undefined;
  /**
   * What the change is in (`profileValue`), the first that the step and both baselines around it have: `burst`, the
   * burst probe's frame period where every row is GPU-bound; `serial`, the serial probe's whole-frame time; else `gpu`,
   * GPU busy; else `frame`, mean frame time.
   */
  basis: ProfileBasis;
  before: number;
  step: number;
  after: number | null;
  change: BaselineDelta;
  spread: number | null;
  unsettled: boolean;
  cpu: BaselineDelta | null;
  overlaps: boolean;
  /** The step adds work (`FeatureTestBreakdownStep.adds`): its positive change is what that work costs, not a loss. */
  adds: boolean;
  /** The state both baselines were in (`profileFrameState`); null when unknown or when they differ. */
  state: ProfileFrameState | null;
  /** Its two baselines are in different states: the device changed cadence across it, so its change is not ranked. */
  straddles: boolean;
  /**
   * The same comparison with each row scaled to the run's fastest synthetic load (`profileReferenceSpeed`): what the
   * change would be at that speed; null where a row has no synthetic load.
   */
  normalised: { before: number; step: number; after: number | null; change: BaselineDelta } | null;
  /** The step's repeats compared (`PROFILE_STEP_REPEATS`), averaged in `profileRanking`; 1 for a single comparison. */
  repeats: number;
  /** Its baselines ran at its own GPU speed (`PROFILE_SPEED_BIN`); false where none did and the nearest were taken. */
  speedMatched: boolean;
  /** The step or a baseline it was compared with ran its synthetic CPU load slow (`profileCpuSlow`). */
  cpuSlow: boolean;
}

export type ProfileBasis = "burst" | "serial" | "gpu" | "frame";
export const PROFILE_BASES: readonly ProfileBasis[] = ["burst", "serial", "gpu", "frame"];

/**
 * A row is GPU-bound where its burst period (`BurstProbeResult.periodMs`, the unquantised frame period with frames
 * queued) is past this multiple of both its serial frames' CPU submission and the display interval (from the window's
 * animation frame rate, at least 60 Hz): the GPU, not the CPU or the display, sets the period.
 */
export const PROFILE_GPU_BOUND_RATIO = 1.2;
/**
 * A serial frame whose CPU submission is past this multiple of the window's median CPU frame cost (plus
 * `PROFILE_SERIAL_STALL_MS`) caught other work on the main thread while it rendered (a compile, a collection, another
 * process): its frame time is not the row's.
 */
export const PROFILE_SERIAL_STALL_RATIO = 1.5;
export const PROFILE_SERIAL_STALL_MS = 2;

/** Whether a row's serial frames were submitted as fast as its window's frames (`PROFILE_SERIAL_STALL_RATIO`). */
export function serialUnstalled(sample: FeatureTestBenchmarkSample): boolean {
  const sub = sample.gpuProbe?.serial?.cpuMs;
  return sub === null || sub === undefined || sample.cpuMs === null || sub <= sample.cpuMs * PROFILE_SERIAL_STALL_RATIO + PROFILE_SERIAL_STALL_MS;
}

/** A row's value in `basis`; null where it has none (`burst` where the row is not GPU-bound, `serial` where it stalled). */
function profileValue(sample: FeatureTestBenchmarkSample, basis: ProfileBasis): number | null {
  if (basis === "burst") {
    const period = sample.gpuProbe?.burst?.periodMs, sub = sample.gpuProbe?.serial?.cpuMs;
    if (period === null || period === undefined || sub === null || sub === undefined) return null;
    const display = 1000 / Math.max(sample.gpuProbe?.raf?.perSecond ?? 60, 60);
    return period > Math.max(sub, display) * PROFILE_GPU_BOUND_RATIO ? period : null;
  }
  if (basis === "serial") return serialUnstalled(sample) ? sample.gpuProbe?.serial?.frameMs ?? null : null;
  return breakdownValue(sample, basis === "gpu");
}

/** A row's synthetic load time (`SerialProbeResult.syntheticMs`): the GPU's own speed as it was measured; null unmeasured. */
export function syntheticMs(sample: FeatureTestBenchmarkSample): number | null {
  const value = sample.gpuProbe?.serial?.syntheticMs;
  return value === null || value === undefined || !(value > 0) ? null : value;
}

/**
 * Rows whose synthetic loads are within this share of each other ran at the same GPU speed: a Profile step is compared
 * only with baselines at its own speed.
 */
export const PROFILE_SPEED_BIN = 0.15;

/** The run's fastest synthetic load: the speed a normalised value is scaled to; null where none was measured. */
export function profileReferenceSpeed(samples: readonly FeatureTestBenchmarkSample[]): number | null {
  const loads = samples.flatMap((sample) => syntheticMs(sample) ?? []);
  return loads.length ? Math.min(...loads) : null;
}

/** A row's synthetic CPU load (`FeatureTestBenchmarkSample.cpuSynthetic`): its fastest compute repeat in ms; null unmeasured. */
export function cpuSyntheticMs(sample: FeatureTestBenchmarkSample): number | null {
  const value = sample.cpuSynthetic?.minMs;
  return value === undefined || !(value > 0) ? null : value;
}

/** The run's fastest synthetic CPU load: the CPU speed a normalised CPU cost is scaled to; null where none was measured. */
export function profileCpuReferenceSpeed(samples: readonly FeatureTestBenchmarkSample[]): number | null {
  const loads = samples.flatMap((sample) => cpuSyntheticMs(sample) ?? []);
  return loads.length ? Math.min(...loads) : null;
}

/** A row whose synthetic CPU load ran more than this share slower than the run's fastest ran on a slowed CPU (CPU SLOW). */
export const PROFILE_CPU_SLOW_SHARE = 0.15;

/** Whether a row's synthetic CPU load ran more than `PROFILE_CPU_SLOW_SHARE` slower than the run's fastest. */
export function profileCpuSlow(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): boolean {
  const load = cpuSyntheticMs(sample), reference = profileCpuReferenceSpeed(samples);
  return load !== null && reference !== null && load > reference * (1 + PROFILE_CPU_SLOW_SHARE);
}

/** A row's CPU frame cost scaled to the run's fastest synthetic CPU load: what it would cost at that speed; null unmeasured. */
export function profileCpuNormalised(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): number | null {
  const load = cpuSyntheticMs(sample), reference = profileCpuReferenceSpeed(samples);
  return load === null || reference === null || sample.cpuMs === null ? null : sample.cpuMs * (reference / load);
}

/**
 * The run's synthetic CPU load from the first row that ran it to the last, in run order: how far the device's CPU speed
 * moved over the run; null without two.
 */
export function profileCpuSyntheticDrift(samples: readonly FeatureTestBenchmarkSample[]): { firstMs: number; lastMs: number; percent: number } | null {
  const loads = samples.flatMap((sample) => cpuSyntheticMs(sample) ?? []);
  if (loads.length < 2) return null;
  const firstMs = loads[0]!, lastMs = loads.at(-1)!;
  return { firstMs, lastMs, percent: ((lastMs - firstMs) / firstMs) * 100 };
}

/**
 * A row's estimated cost of its synthetic CPU load (`runCpuSyntheticLoad`, about 70 ms on a desktop), with room for a
 * tablet several times slower: what a Profile's plan adds per probed row.
 */
export const PROFILE_CPU_SYNTHETIC_ESTIMATE_MS = 500;

/** Whether two rows ran at the same GPU speed; true where either has no synthetic load (nothing to tell them apart). */
function sameSpeed(a: FeatureTestBenchmarkSample, b: FeatureTestBenchmarkSample): boolean {
  const first = syntheticMs(a), second = syntheticMs(b);
  return first === null || second === null || Math.abs(second - first) <= Math.min(first, second) * PROFILE_SPEED_BIN;
}

/**
 * A row's frame state (`profileFrameState`), for rows without a synthetic load only: FAST within `PROFILE_SLOW_RATIO` of
 * the best baseline or warm-up window of its view in gpu busy, else SLOW. A row with a synthetic load has none: its speed
 * is the load itself, which bins the comparisons (`PROFILE_SPEED_BIN`) and scales the normalised values; a label from
 * it flipped with the noise of a small load on a CPU-bound desktop.
 */
export type ProfileFrameState = "FAST" | "SLOW";
export const PROFILE_SLOW_RATIO = 1.5;

/** A measured row's state against its view's best baseline, in GPU busy where it has it, else mean frame time; null unmeasured. */
export function profileFrameState(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): ProfileFrameState | null {
  if (sample.skipped || !sample.frames || syntheticMs(sample) !== null) return null;
  const gpu = sample.gpuBusy !== undefined;
  const value = breakdownValue(sample, gpu);
  const references = samples.flatMap((entry) => {
    if (entry.view !== sample.view || !(entry.warmup || isBreakdownBaseline(entry))) return [];
    const reference = breakdownValue(entry, gpu);
    return reference === null ? [] : [reference];
  });
  if (value === null || !references.length) return null;
  return value > Math.min(...references) * PROFILE_SLOW_RATIO ? "SLOW" : "FAST";
}

/**
 * Baselines within this share of their mean of each other agree whatever the step's change (a step that changes
 * nothing is then settled, not UNSETTLED by a few hundredths of a millisecond of noise).
 */
export const PROFILE_SETTLED_SPREAD = 0.02;

/** The measured baselines of `sample`'s view nearest before and after it. */
function baselinesAround(
  samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample, measured: (entry: FeatureTestBenchmarkSample) => boolean,
): { before: FeatureTestBenchmarkSample | undefined; after: FeatureTestBenchmarkSample | undefined } {
  const index = samples.indexOf(sample);
  const own = (entry: FeatureTestBenchmarkSample) => isBreakdownBaseline(entry) && entry.view === sample.view && measured(entry);
  return { before: samples.slice(0, index).reverse().find(own), after: samples.slice(index + 1).find(own) };
}

/** A measured Profile step's comparison with the baselines around it (`ProfileComparison`); null for baselines, warm-up windows and unmeasured steps. */
export function profileComparison(samples: readonly FeatureTestBenchmarkSample[], sample: FeatureTestBenchmarkSample): ProfileComparison | null {
  if (sample.warmup || sample.skipped || isBreakdownBaseline(sample) || !samples.includes(sample)) return null;
  for (const basis of PROFILE_BASES) {
    // A probe's basis (burst, serial) takes the measured baselines right around the step, and both must have it.
    const probe = basis === "burst" || basis === "serial";
    const value = (entry: FeatureTestBenchmarkSample) => profileValue(entry, basis);
    const step = value(sample);
    if (step === null) continue;
    // Baselines at the step's own GPU speed; where there are none, the nearest at any speed (`speedMatched` false: a step
    // that lightens the GPU's load can lower its clock, and so its synthetic load's speed, by itself).
    const pick = (matched: boolean) => {
      let { before, after } = baselinesAround(samples, sample,
        (entry) => (probe ? entry.frames !== null : value(entry) !== null) && (!matched || sameSpeed(entry, sample)));
      // Only a baseline after it: that one alone.
      if (!before) [before, after] = [after, undefined];
      if (!before || (probe && (value(before) === null || !after || value(after) === null))) return null;
      return { before, after };
    };
    const pair = pick(true) ?? pick(false);
    if (!pair) continue;
    const { before, after } = pair;
    const speedMatched = sameSpeed(before, sample) && (!after || sameSpeed(after, sample));
    // Both baselines, or the one before alone where the sweep measured none after: never a gpu basis on one side only.
    const afterValue = after ? value(after) : null;
    const base = afterValue === null ? value(before)! : (value(before)! + afterValue) / 2;
    const ms = step - base;
    const spread = afterValue === null ? null : Math.abs(afterValue - value(before)!);
    const beforeState = profileFrameState(samples, before);
    const afterState = after ? profileFrameState(samples, after) : beforeState;
    const straddles = beforeState !== null && afterState !== null && beforeState !== afterState;
    const reference = profileReferenceSpeed(samples);
    const scaled = (entry: FeatureTestBenchmarkSample) => {
      const load = syntheticMs(entry), own = value(entry);
      return reference === null || load === null || own === null ? null : own * (reference / load);
    };
    const normalisedRows = { before: scaled(before), step: scaled(sample), after: after && afterValue !== null ? scaled(after) : null };
    const normalisedBase = normalisedRows.before === null ? null
      : afterValue === null ? normalisedRows.before : normalisedRows.after === null ? null : (normalisedRows.before + normalisedRows.after) / 2;
    const normalised = normalisedRows.step === null || normalisedRows.before === null || normalisedBase === null ? null : {
      before: normalisedRows.before, step: normalisedRows.step, after: normalisedRows.after,
      change: { ms: normalisedRows.step - normalisedBase, percent: ((normalisedRows.step - normalisedBase) / normalisedBase) * 100 },
    };
    return {
      label: sample.label, view: sample.view, basis, before: value(before)!, step, after: afterValue,
      change: { ms, percent: (ms / base) * 100 }, spread,
      unsettled: spread !== null && spread > Math.max(Math.abs(ms), base * PROFILE_SETTLED_SPREAD),
      cpu: deltaAroundBaselines(samples, sample, (entry) => entry.cpuMs),
      overlaps: profileStep(sample.label)?.overlaps === true,
      adds: profileStep(sample.label)?.adds === true,
      state: straddles ? null : beforeState, straddles, normalised, repeats: 1, speedMatched,
      cpuSlow: [before, sample, after].some((entry) => entry !== undefined && profileCpuSlow(samples, entry)),
    };
  }
  return null;
}

/**
 * A Profile's measured steps per view, in the order the views ran, each view's ranked by its change (the largest
 * saving first, a step that cost time last); unmeasured steps and steps that straddle a state change left out. A step's
 * repeats (`PROFILE_STEP_REPEATS`) are one entry in the first basis any of them has (`PROFILE_BASES`), their changes in
 * it averaged; a repeat with only a later basis (its serial frames stalled) is left out.
 */
export function profileRanking(samples: readonly FeatureTestBenchmarkSample[]): { view: string | undefined; steps: ProfileComparison[] }[] {
  const views: { view: string | undefined; steps: ProfileComparison[] }[] = [];
  for (const sample of samples) {
    const comparison = profileComparison(samples, sample);
    if (!comparison || comparison.straddles) continue;
    let group = views.find((entry) => entry.view === comparison.view);
    if (!group) views.push(group = { view: comparison.view, steps: [] });
    const earlier = group.steps.findIndex((entry) => entry.label === comparison.label && entry.basis === comparison.basis);
    if (earlier < 0) group.steps.push(comparison);
    else group.steps[earlier] = mergeRepeats(group.steps[earlier]!, comparison);
  }
  for (const group of views) {
    const best = new Map<string, number>();
    for (const entry of group.steps) best.set(entry.label, Math.min(best.get(entry.label) ?? Infinity, PROFILE_BASES.indexOf(entry.basis)));
    group.steps = group.steps.filter((entry) => PROFILE_BASES.indexOf(entry.basis) === best.get(entry.label));
    // A step that adds work ranks after every step that removes some, by what it adds, the largest first.
    group.steps.sort((a, b) => Number(a.adds) - Number(b.adds) || (a.adds ? b.change.ms - a.change.ms : a.change.ms - b.change.ms));
  }
  return views;
}

/** Two repeats of one step as one comparison: their values and changes averaged by how many each holds. */
function mergeRepeats(a: ProfileComparison, b: ProfileComparison): ProfileComparison {
  const n = a.repeats, total = n + 1;
  const mix = (x: number, y: number) => (x * n + y) / total;
  const mixNullable = (x: number | null, y: number | null) => x === null ? y : y === null ? x : mix(x, y);
  const delta = (x: BaselineDelta, y: BaselineDelta): BaselineDelta => ({ ms: mix(x.ms, y.ms), percent: mix(x.percent, y.percent) });
  return {
    ...a,
    before: mix(a.before, b.before), step: mix(a.step, b.step), after: mixNullable(a.after, b.after), change: delta(a.change, b.change),
    spread: mixNullable(a.spread, b.spread), unsettled: a.unsettled || b.unsettled,
    cpu: a.cpu && b.cpu ? delta(a.cpu, b.cpu) : a.cpu ?? b.cpu,
    state: a.state === b.state ? a.state : null,
    normalised: a.normalised && b.normalised ? {
      before: mix(a.normalised.before, b.normalised.before), step: mix(a.normalised.step, b.normalised.step),
      after: mixNullable(a.normalised.after, b.normalised.after), change: delta(a.normalised.change, b.normalised.change),
    } : a.normalised ?? b.normalised,
    repeats: total,
    speedMatched: a.speedMatched && b.speedMatched,
    cpuSlow: a.cpuSlow || b.cpuSlow,
  };
}

/** A visit of a Profile's control view: unchanged, so its change over the run is the device's drift. */
export interface ProfileDriftVisit {
  label: string;
  /** When it began sampling, from the start of the sweep. */
  atMs: number | null;
  gpuMs: number | null;
  cpuMs: number | null;
  /** The visit's CPU cost scaled to the run's fastest synthetic CPU load (`profileCpuNormalised`): what remains is ours. */
  cpuNormalisedMs: number | null;
}

/** Every visit of a Profile's control view (`PROFILE_CONTROL_VIEW`) in run order: its warm-up windows and its baselines. */
export function profileDrift(samples: readonly FeatureTestBenchmarkSample[]): ProfileDriftVisit[] {
  return samples.filter((sample) => sample.view === PROFILE_CONTROL_VIEW && (sample.warmup || isBreakdownBaseline(sample)) && sample.frames)
    .map((sample) => ({
      label: sample.label, atMs: sample.atMs ?? null, gpuMs: sample.gpuBusy?.medianMs ?? null, cpuMs: sample.cpuMs,
      cpuNormalisedMs: profileCpuNormalised(samples, sample),
    }));
}

/**
 * Whether a remove-one Breakdown's changes add up, per view (none for add-one, whose changes are costs on a base): the savings of its steps that overlap no other step's
 * (`overlaps`), summed in the view's first baseline's basis (GPU-busy median where measured, else mean frame time),
 * against that baseline. A sum past it is NON-ADDITIVE: removing features saved more than the whole frame cost, as
 * when the GPU is saturated and frames queue behind it.
 */
export function breakdownAdditivity(
  sceneName: string,
  samples: readonly FeatureTestBenchmarkSample[],
  method: FeatureTestBreakdownMethod = FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD,
): { view: string | undefined; savingsMs: number; baselineMs: number; basis: "gpu" | "frame"; nonAdditive: boolean }[] {
  if (method === "add-one") return [];
  const views = [...new Set(samples.filter(isBreakdownBaseline).map((sample) => sample.view))];
  return views.flatMap((view) => {
    const first = samples.find((sample) => isBreakdownBaseline(sample) && sample.view === view)!;
    const gpu = breakdownValue(first, true) !== null;
    const baselineMs = breakdownValue(first, gpu);
    if (baselineMs === null) return [];
    const basis = gpu ? "gpu" as const : "frame" as const;
    let savingsMs = 0;
    for (const sample of samples) {
      if (sample.warmup || isBreakdownBaseline(sample) || sample.view !== view) continue;
      if (breakdownStep(sceneName, sample.label, method)?.overlaps) continue;
      const delta = breakdownDelta(samples, sample);
      if (delta?.basis === basis && delta.ms < 0) savingsMs -= delta.ms;
    }
    return [{ view, savingsMs, baselineMs, basis, nonAdditive: savingsMs > baselineMs }];
  });
}

/**
 * An add-one Breakdown's baselines past `ADD_ONE_CAP_MS` (GPU-busy median where measured, else mean frame time): the
 * base nears the GPU's cap, where it may change speed, so the run is OVER CAP.
 */
export function breakdownOverCap(
  samples: readonly FeatureTestBenchmarkSample[],
): { label: string; ms: number; basis: "gpu" | "frame" }[] {
  return samples.flatMap((sample) => {
    if (!isBreakdownBaseline(sample)) return [];
    const gpu = breakdownValue(sample, true) !== null;
    const ms = breakdownValue(sample, gpu);
    return ms !== null && ms > ADD_ONE_CAP_MS ? [{ label: sample.label, ms, basis: gpu ? "gpu" as const : "frame" as const }] : [];
  });
}

/**
 * A Breakdown's warm-up drift: its first warm-up window against the last (the steady one the steps start from), in
 * GPU-busy median when both measured it, else mean frame time; null without two measured windows. A large drift shows
 * the GPU changed speed while warming up.
 */
export function breakdownWarmupDrift(
  samples: readonly FeatureTestBenchmarkSample[],
): { firstMs: number; steadyMs: number; percent: number; windows: number; basis: "gpu" | "frame" } | null {
  const windows = samples.filter((sample) => sample.warmup);
  const first = windows[0];
  const steady = windows.at(-1);
  if (!first || !steady || first === steady) return null;
  for (const gpu of [true, false]) {
    const firstMs = breakdownValue(first, gpu);
    const steadyMs = breakdownValue(steady, gpu);
    if (firstMs === null || steadyMs === null) continue;
    return { firstMs, steadyMs, percent: ((steadyMs - firstMs) / firstMs) * 100, windows: windows.length, basis: gpu ? "gpu" : "frame" };
  }
  return null;
}

/** Above this share of baseline frames lasting four or more display intervals, a Breakdown is SATURATED. */
export const SATURATED_SHARE = 0.5;

/**
 * The share of a Breakdown's baseline frames that lasted four or more display intervals (weighted by frame count), or
 * null when no baseline recorded its pacing. Past `SATURATED_SHARE` the GPU is saturated: frames queue behind it, so a
 * removed feature's saving is not its own cost.
 */
export function breakdownSaturation(samples: readonly FeatureTestBenchmarkSample[]): number | null {
  let frames = 0;
  let saturated = 0;
  for (const sample of samples) {
    if (!isBreakdownBaseline(sample) || !sample.frames) continue;
    frames += sample.frames.frames;
    saturated += sample.frames.vsync[3] * sample.frames.frames;
  }
  return frames > 0 ? saturated / frames : null;
}

/**
 * The live preserveDrawingBuffer of the first of `scenes` that measured a Breakdown baseline (`presentation.preserve`
 * in its settings fingerprint): "true", "false", or undefined when none recorded it.
 */
export function livePreserve(scenes: readonly FeatureTestCheckSceneResult[]): string | undefined {
  for (const scene of scenes) {
    const value = scene.play.benchmark.find((sample) => isBreakdownBaseline(sample) && sample.settings)?.settings?.["presentation.preserve"];
    if (value !== undefined) return value;
  }
  return undefined;
}

/** A Breakdown that starts within this long of the previous check's end runs on a warm device. */
export const WARM_DEVICE_MS = 10 * 60_000;

/** Whole minutes since the previous check ended, when it ended within `WARM_DEVICE_MS` before `startedAt`; else null. */
export function warmDeviceMinutes(startedAt: number, previousEndedAt: number | null): number | null {
  if (previousEndedAt === null) return null;
  const elapsed = startedAt - previousEndedAt;
  return elapsed >= 0 && elapsed < WARM_DEVICE_MS ? Math.floor(elapsed / 60_000) : null;
}

/** The display interval a Breakdown's 60 fps cap paces frames to. */
export const VSYNC_MS = 1000 / 60;

/**
 * What limits a sample's frames: `vsync` when the mean frame interval is within 15% of the 60 Hz interval (the cap,
 * not the device), `gpu` when it is more than half again the CPU frame cost (the CPU waits on the GPU), otherwise
 * `cpu`; null without frames or CPU cost.
 */
export function frameBound(frames: FrameStats | null, cpuMs: number | null): "vsync" | "gpu" | "cpu" | null {
  const mean = meanFrameMs(frames);
  if (mean === null || cpuMs === null) return null;
  if (mean <= VSYNC_MS * 1.15) return "vsync";
  return mean > cpuMs * 1.5 ? "gpu" : "cpu";
}

/** Render-settings fingerprint fields that differ between two snapshots, as `field=value` of `after`. */
export function settingsChanges(
  before: Readonly<Record<string, string>> | undefined,
  after: Readonly<Record<string, string>> | undefined,
): string[] {
  if (!before || !after) return [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys.filter((key) => before[key] !== after[key]).map((key) => `${key}=${after[key] ?? "-"}`);
}

/** Above any display refresh, so a Benchmark measures the device rather than the project frame cap. */
export const BENCHMARK_FRAME_CAP = 240;
/**
 * A Breakdown samples at the normal 60 fps cap. iOS Safari paces requestAnimationFrame to the display, so a lifted cap
 * gains no frames there; it only lets submitted frames queue behind a busy GPU, which made frames slower than capped
 * Play and drift during the run.
 */
const BREAKDOWN_FRAME_CAP = 60;

/** Play's frame cap as a check found it (`framecap`): `fps` 0 follows the display; `automatic`: the project left it to the device. */
export interface FeatureTestFrameCap {
  fps: number;
  automatic: boolean;
}

/** Reads `framecap`'s answer; null when it names no cap. */
export function parseFrameCap(output: string): FeatureTestFrameCap | null {
  const fps = /\d+(?:\.\d+)?/.exec(output)?.[0];
  return fps === undefined ? null : { fps: Number(fps), automatic: /\bAutomatic\b/.test(output) };
}

export interface FeatureTestBenchmarkSample {
  label: string;
  frames: FrameStats | null;
  runtimeFps: number | null;
  /** Median CPU and GPU frame cost while sampling; GPU is null where timer queries are unavailable. */
  cpuMs: number | null;
  gpuMs: number | null;
  /** Median draw calls per frame while sampling, or the last frame's where the counters were not read. */
  drawCalls: number;
  /** The per-frame counters while sampling; `draws` is absent, and `cpu` and `gpu` null, where they were not read. */
  draws?: CounterStats;
  cpu?: CounterStats | null;
  gpu?: CounterStats | null;
  resolution: string | null;
  failed: string[];
  /** Whether a Breakdown sample is a baseline; absent outside a Breakdown. */
  baseline?: boolean;
  /** A Breakdown warm-up window at the baseline, before the steps (never a reference). */
  warmup?: boolean;
  /** The Breakdown view (`FeatureTestBreakdownView.name`) the sample was measured from; absent for the scene's own camera. */
  view?: string;
  /**
   * Occlusion culling while sampled (`stat draws`' occlusion row), the median of each: meshes tested and culled,
   * occluder triangles rasterised and the culling's ms; `idle`, the share of readings on a frame that skipped the
   * filter while it backed off (its runs culled nothing; absent when none did); absent while the view did not cull.
   */
  occlusion?: { tested: number; culled: number; triangles: number; ms: number; idle?: number };
  /** GPU-busy time per frame from fences while sampled (`gpubusy`); absent where unmeasured. */
  gpuBusy?: NonNullable<RenderDiagnostics["gpuBusy"]>;
  /** The Engine's GPU backpressure while sampled (`framesinflight`): its mode and the renders it skipped; absent where unmeasured. */
  framesInFlight?: { mode: "off" | 2 | 3; skipped: number };
  /** The step's render-settings fingerprint (`RenderDiagnostics.settings`) while sampled. */
  settings?: Record<string, string>;
  /** A Breakdown step not measured, and why (`breakdownSkip`): it has no frames. */
  skipped?: string;
  /** Shaders first drawn and Effects compiling during the sample (both should be 0), and how long settling took. */
  unsettled?: { firstDraws: number; compiling: number; settleMs: number };
  /**
   * What the row's commands cost before its window, from the commands to the end of its settle: the Effects first drawn,
   * the frames that held one and ran long (`FirstDrawStats.stalls`), the programs the Engine gained, and how long it took.
   * Absent where the view reports no first draws.
   */
  switched?: { ms: number; firstDraws: number; stalls: number; programs: number | null };
  /** Each pass's median draw calls per frame while sampled (`RenderDiagnostics.drawPasses`); absent where unattributed. */
  drawPasses?: Partial<Record<DrawPass, number>>;
  /** Each pass's median main-thread ms per frame while sampled (`RenderDiagnostics.drawPassMs`); absent where untimed. */
  drawPassMs?: Partial<Record<DrawPass, number>>;
  /** The programs the Engine held as the sample ended (`RenderDiagnostics.programs`); absent where the Engine reports none. */
  programs?: NonNullable<RenderDiagnostics["programs"]>;
  /**
   * Frames the view drew and held while sampled, over `ms` of the check's clock, and why it held them
   * (`RenderDiagnostics.presentation.heldReasons`); absent where the view reports no counts.
   */
  presentation?: SampledPresentation;
  /** The world renderer's work while sampled (`RenderDiagnostics.rendererWork`); absent where the view reports none. */
  work?: SampledRendererWork;
  /** The native host's memory counters as the sample ended (`FeatureTestCheckDeps.hostMemory`); absent where none. */
  memory?: HostMemory;
  /** The deepest the Engine's GPU queue ran while sampled (`FrameBackpressureStats.inFlightCounts`); absent where unreported. */
  inFlightPeak?: number;
  /** The Engine's backbuffer while sampled (`RenderDiagnostics.backbuffer`), beside the world's `resolution`; absent where unreported. */
  backbuffer?: string;
  /** When the sample began, from the start of its sweep: when a Profile's control view was revisited (`profileDrift`). */
  atMs?: number;
  /** The shadow atlas and its maps as the sample ended (`RenderDiagnostics.shadowAtlas`); absent where unreported. */
  shadowAtlas?: NonNullable<RenderDiagnostics["shadowAtlas"]>;
  /** A Profile row's GPU probes (`SampledGpuProbe`); absent where the Engine has none. */
  gpuProbe?: SampledGpuProbe;
  /**
   * A Profile view's first baseline: where a frame's main-thread time went inside WebGL (`sampleWebGlCalls`), sampled
   * after its window and probes, before the next step; absent elsewhere and where unmeasured.
   */
  webGl?: WebGlCallSample;
  /** The window's long frames by what ran in them (`frame-attribution.ts`); absent where unmeasured. */
  longFrames?: LongFrameAttribution;
  /** The narrowing's commands as run for this row (`FeatureTestCheckNarrowing.commands`), each with its answer. */
  commands?: FeatureTestCheckCommandResult[];
  /** The frame presented after the window, as a file beside the report (`FeatureTestCheckDeps.savePicture`). */
  picture?: string;
  /** Sampled with the Check's own samplers off (`FeatureTestBreakdownStep.samplersOff`): frames only. */
  samplersOff?: boolean;
  /**
   * The fixed synthetic CPU load, run on the main thread after the row's window (`FeatureTestCheckDeps.cpuSyntheticLoad`):
   * how fast the CPU ran then, whatever the view asked of it; absent where not run.
   */
  cpuSynthetic?: CpuSyntheticLoad;
  /** A Benchmark row's fixed GPU load, run after `cpuSynthetic`: the warm median, and the first run. */
  gpuSynthetic?: { ms: number; coldMs: number | null };
  /** The device's thermal state, Low Power Mode and battery as the sample ended; absent where the host reports none. */
  device?: HostDeviceState;
}

type GpuProbeDiagnostics = NonNullable<RenderDiagnostics["gpuProbe"]>;

/**
 * A Profile row's GPU probes (`gpuprobe`, `RenderDiagnostics.gpuProbe`). Passive, over the sample window: the GL call
 * signature, the shadow map counters and the `requestAnimationFrame` rate. Perturbing, right after the window and
 * before the row's restore: `serial`, frames rendered one at a time with a fence after each stage, then the synthetic
 * load; absent where it was not run (a hold window before the last) or did not finish. Then `burst`, the frame period
 * with frames queued and unpaced, and `timers`, GPU time per stage and pass from timer queries (reporting them absent
 * where the context has none).
 */
export interface SampledGpuProbe {
  signature: GpuProbeDiagnostics["signature"];
  shadows: GpuProbeDiagnostics["shadows"];
  raf: GpuProbeDiagnostics["raf"];
  serial?: NonNullable<GpuProbeDiagnostics["serial"]>;
  burst?: NonNullable<GpuProbeDiagnostics["burst"]>;
  timers?: NonNullable<GpuProbeDiagnostics["timers"]>;
}

/** The world renderer's work over a sample window: how much each `RenderDiagnostics.rendererWork` counter grew. */
export type SampledRendererWork = NonNullable<RenderDiagnostics["rendererWork"]>;

/** What the view presented over a sample window: frames drawn and held, the window's length and the holds by reason. */
export interface SampledPresentation {
  drawn: number;
  held: number;
  ms: number;
  heldReasons: Record<string, number>;
}

/** What a Profile found besides its rows. */
export interface FeatureTestProfileResult {
  /** The scene's instance pool when the warm-up ended (`RenderDiagnostics.instancePool`); null where unreported. */
  instancePool: RenderDiagnostics["instancePool"] | null;
  /**
   * Settings fingerprint fields that differ, once everything was restored, from before the first step (`field=value`
   * as restored); null when not checked (cancelled, or no fingerprint).
   */
  endChanges: string[] | null;
  /**
   * The scene's own held frames over the warm-up windows (`profileHoldRate`): per second and as a share of the view's
   * attempts. Each step waits against it (`PROFILE_HOLD_MARGIN`). Null where the view reports no counts.
   */
  holdRate: ProfileHoldRate | null;
  /**
   * The resolution every row held (`profileResolutionPin`): its scale, and the scaling level Play was at before the
   * Profile pinned it; null when not reached.
   */
  resolution?: { scale: number; levelBefore: number | null } | null;
}

/** How often a view held frames: per second, and as a share of its attempts (drawn plus held). */
export interface ProfileHoldRate {
  heldPerSecond: number;
  share: number;
}

/**
 * A per-frame counter (draw calls, CPU or GPU frame cost) over a sample window, read every half second. One frame's
 * value is not representative: a pass that draws on alternate frames (a static view's planar reflection) moves the draw
 * count by its whole draw count.
 */
export interface CounterStats {
  median: number;
  min: number;
  max: number;
  samples: number;
}

/** What the Play view presented while it was measured. */
export interface PlayPresentation {
  /**
   * Frames the view drew, held (kept its last image, waiting for shaders or settings) and skipped (`framesinflight`)
   * while its frames were sampled, and the holds by reason (`RenderDiagnostics.presentation.heldReasons`); null where
   * the view reports no counts.
   */
  frames: { drawn: number; held: number; skipped: number; heldReasons: Record<string, number> } | null;
  /** Graphics context losses since Play started. */
  contextLosses: number;
  /** Each image sample's near-black share (`PresentedImageSample.blackShare`), oldest first; null where no frame was presented to sample. */
  imageBlack: Array<number | null>;
}

/** Play's per-frame counters while it was sampled. */
export interface PlayCounters {
  draws: CounterStats | null;
  cpuMs: CounterStats | null;
  gpuMs: CounterStats | null;
  /** Each pass's median draw calls per frame while sampled (`RenderDiagnostics.drawPasses`); absent where unattributed. */
  drawPasses?: Partial<Record<DrawPass, number>> | null;
  /** Each pass's median main-thread ms per frame while sampled (`RenderDiagnostics.drawPassMs`); absent where untimed. */
  drawPassMs?: Partial<Record<DrawPass, number>> | null;
  /**
   * A frame's CPU time with its draws, clears and uniform uploads turned into no-ops (`PlayProbe.stubWebGlDraws`),
   * sampled right after `cpuMs`: what the engine's own JavaScript and state setting cost, so the rest of `cpuMs` is
   * what the draws cost on this thread. Absent or null where the view cannot be stubbed.
   */
  cpuMsWithoutDraws?: CounterStats | null;
  /**
   * A frame's CPU time with the Engine's frame-end fence off (`framesinflight off`), read as `cpuMsWithoutDraws` is and
   * restored after: what the fence's wait costs the next frame's calls. Absent or null where it was not measured.
   */
  cpuMsWithoutFrameFence?: CounterStats | null;
  /** Where a frame's main-thread time goes inside WebGL (`sampleWebGlCalls`), sampled after the above; absent or null unmeasured. */
  webGl?: WebGlCallSample | null;
}

/**
 * A frame's main-thread time inside WebGL (`PlayProbe.timeWebGlCalls`): per group of calls, the median over
 * `WEBGL_CALL_WINDOWS` windows of at least a second of each window's time and calls divided by its rendered frames
 * (Safari's clock steps in about 1 ms, so single calls read 0 or 1 ms; sums over a second of frames average that out).
 * `cpuMs` is the frame's CPU time read meanwhile (the timing's own cost included), for scale.
 */
export interface WebGlCallSample {
  windows: number;
  /** Rendered frames per window, median. */
  frames: number;
  cpuMs: number | null;
  /** Every group's time together per frame, median over the windows. */
  totalMs: number;
  groups: Partial<Record<WebGlCallGroup, { ms: number; calls: number }>>;
}

export interface FrameStats {
  frames: number;
  durationMs: number;
  fps: number;
  /** Median frame interval. */
  medianMs: number;
  /** Mean frame interval (durationMs / frames). */
  meanMs: number;
  /** Shares of frames lasting about 1, 2, 3 and 4 or more 60 Hz intervals. */
  vsync: [number, number, number, number];
  p95Ms: number;
  maxMs: number;
  /** Frame intervals longer than 100 ms. */
  stalls: number;
  /** How many frames lasted about 1, 2, 3, 4 and 5 or more 60 Hz intervals. */
  intervals?: [number, number, number, number, number];
  /** Frames per second of each half second in turn, which shows a device that changed its speed inside the window. */
  halfSeconds?: number[];
}

export interface FeatureTestCheckCommandResult {
  line: string;
  success: boolean;
  output: string;
  ms: number;
}

export interface FeatureTestCheckSceneResult {
  name: string;
  path: string;
  /** The Breakdown pass (1 or 2 of its preserveDrawingBuffer A/B) the scene was measured in; absent for other modes. */
  pass?: number;
  editor: {
    status: "ready" | "failed" | "timeout" | "not-opened";
    ms: number;
    phase: string | null;
    frames: FrameStats | null;
    /** The viewport's load failure, one line per message, frame and cause. */
    error: string[] | null;
    gpu: ReturnType<ViewportProbe["gpu"]>;
  };
  play: {
    /** `starting` while the check waits for Play to load: what a run cancelled there reports, with `phase`. */
    status: "loaded" | "timeout" | "closed" | "starting" | "not-started" | "skipped";
    ms: number;
    /** Where Play's load stood when it timed out or the run was cancelled (`playStartState`). */
    phase: string | null;
    frames: FrameStats | null;
    /** Play's sampled window's long frames by what ran in them (`frame-attribution.ts`); absent where unmeasured. */
    longFrames?: LongFrameAttribution | null;
    /**
     * The render loop's frames in the last second as the sample ended (the Play view's scheduler, `renderedFps`, which
     * the Stats HUD shows as FPS); not the game's tick rate, which is `ticksPerSecond`.
     */
    runtimeFps: number | null;
    /** Game ticks per second over Play's sample (the tick index's growth); null where unread. */
    ticksPerSecond?: number | null;
    /** How Play waited for its frames over that sample; null where unread. */
    pacing?: FramePacingWindow | null;
    /**
     * The frame cap Play's own sample ran under, which a Profile and a Soak keep (a Benchmark and a Breakdown then set
     * theirs); null where unread, absent when Play did not load.
     */
    frameCap?: FeatureTestFrameCap | null;
    snapshot: ReturnType<PlayProbe["snapshot"]> | null;
    /** Play's per-frame counters while it was sampled; absent when Play did not load. */
    counters?: PlayCounters | null;
    /** What Play presented while it was measured: frames drawn, held and skipped, context losses and image samples. */
    presentation: PlayPresentation | null;
    /** Shaders first drawn after the scene presented, read when its commands finished. */
    firstDraws: NonNullable<RenderDiagnostics["firstDraws"]> | null;
    /**
     * The same, read before a Benchmark's, Breakdown's or Profile's sweep began: what ordinary Play first drew after
     * its load. `firstDraws` then also counts what each of the sweep's quality changes first drew. Absent otherwise.
     */
    firstDrawsBeforeSweep?: NonNullable<RenderDiagnostics["firstDraws"]> | null;
    /**
     * The world renderer's work while Play was sampled, and the frames the view drew then; absent where the view
     * reports neither.
     */
    work?: { drawn: number; work: SampledRendererWork } | null;
    commands: FeatureTestCheckCommandResult[];
    benchmark: FeatureTestBenchmarkSample[];
    /** A Profile's instance pool and end-of-run restore check; absent for other modes. */
    profile?: FeatureTestProfileResult;
    /** A Soak's rows, in place of `benchmark`; absent for other modes. */
    soak?: FeatureTestSoakResult;
    logs: Array<{ severity: string; message: string }>;
  };
  session: {
    diagnostics: PlaySessionResult["diagnostics"];
    droppedDiagnostics: number;
    runtimeMode: PlaySessionResult["runtimeMode"] | null;
    textures: { before: number; after: number | null; leak: boolean; quarantined: boolean } | null;
  } | null;
  passed: boolean;
  problems: string[];
}

/**
 * A page of the app that stopped without closing (a freeze, a crash, a force close), as its stored session trail left
 * it: with or without a check running, so an ordinary Play session that froze is told by the next report.
 */
export interface FeatureTestStoppedSession {
  /** The page's id in the stored trails: an unfinished check names its own (`unfinished.page`). */
  page: string;
  /** When the page last renewed its trail (`Date.now()`): at its last mark or event, or within seconds of stopping. */
  lastAliveAt: number;
  /** The stages it passed through last, oldest first. */
  marks: { at: number; stage: string }[];
  /**
   * What it recorded that may say why it stopped (`SessionTrailEvent`: errors, failed chunk imports, reloads of ours,
   * error screens, lost graphics contexts, the page's lifecycle), by their latest occurrence, oldest first.
   */
  events: { at: number; first: number; kind: string; detail: string; count: number }[];
  /** Writes of its trail that failed (storage full or unavailable) before its last stored one; absent when none. */
  failedWrites?: number;
}

/** What the editor held at one moment of a check: shader programs, textures and memory. */
export interface FeatureTestCheckResources {
  /** Milliseconds since the check started. */
  atMs: number;
  step: string;
  /** Babylon Effects (shader programs) every Engine holds, and how many of them are still compiling. */
  effects: number;
  compiling: number;
  /**
   * Frames the Play view drew and held (kept its last image, waiting for shaders or settings), and the graphics
   * context losses it saw, since Play started.
   */
  playFrames: { drawn: number; held: number; contextLosses: number } | null;
  textures: number;
  /** Estimated GPU bytes of those textures, render targets included (`estimateTextureMemory`). */
  textureBytes: number;
  /** Where the browser reports them: the JS heap (Chromium) and the native shell's footprint. */
  jsHeapBytes: number | null;
  appFootprintBytes: number | null;
  /** Where the native host reports them: the device's free and inactive memory, and the app's headroom (`HostMemory`). */
  deviceAvailableBytes: number | null;
  appAvailableBytes: number | null;
  /** Meshes, Materials and textures every Engine's Scenes hold (their lists' lengths). */
  sceneObjects?: { meshes: number; materials: number; textures: number } | null;
  /** The render change journals of those Scenes: entries held, and how far their slowest reader is behind. */
  changeJournal?: { entries: number; maxLag: number } | null;
  /** The device's thermal state, Low Power Mode and battery then; null where the host reports none. */
  device?: HostDeviceState | null;
  /** The size of the check's stored record as last written (characters of its JSON), which grows with the report. */
  recordChars?: number | null;
}

/**
 * Memory the native host reports (iOS): the device's free and inactive memory, which also falls as the web content
 * and GPU processes grow (the app cannot read theirs), and how much more the app process may allocate.
 */
export interface HostMemory {
  deviceAvailableBytes: number | null;
  appAvailableBytes: number | null;
}

/** What the native host said of the device over a check: `atStart` null where it reports nothing. */
export interface FeatureTestDeviceStates {
  atStart: HostDeviceState | null;
  /** Each change of thermal state or Low Power Mode, from the start of the check. */
  changes: { atMs: number; from: HostDeviceState; to: HostDeviceState }[];
}

/**
 * What makes a check differ from a plain one of its mode, for measuring a suspect: named scenes and tiers, and console
 * commands. A report with one is compared only with one like it.
 */
export interface FeatureTestCheckNarrowing {
  scenes?: string[];
  /** A Benchmark's profiles, by label. */
  tiers?: string[];
  /**
   * Console lines run once Play has loaded, before its first sample, and again after each Benchmark profile's own
   * commands, as `quality <tier>` replaces the session's overrides. `PROBE_COMMAND` instead runs a Profile's GPU probes
   * after each profile's window.
   */
  commands?: string[];
}

/** In `FeatureTestCheckNarrowing.commands`: each Benchmark row carries `gpuProbe`, its passes and its GPU time per stage. */
export const PROBE_COMMAND = "gpuprobe on";

/** A check an automation request started (`feature-test-automation.ts`), and how it waited for the device to cool. */
export interface FeatureTestAutomationInfo {
  id: string;
  /** Whether this run made the project it checked, or found it. */
  project: "created" | "reused";
  /**
   * When the app was not on screen (another app in front, the screen off): it draws nothing then, so a run with any is no
   * measurement. `atMs` from the start of the run, its thermal wait included; `ms` null while it lasts.
   */
  hidden: { atMs: number; ms: number | null }[];
  /** Engine Settings' Drop Editor World During Simulation and Play as the run had it, asked for or not; absent before its project opened. */
  dropEditorWorldDuringPlay?: boolean;
  /** The request's `waitForThermal`; absent without one. */
  thermalWait?: {
    target: ThermalState;
    waitedMs: number;
    startedAt: ThermalState | null;
    endedAt: ThermalState | null;
    /** `unreported`: the host tells no thermal state, so the check started at once. */
    outcome: "reached" | "timed-out" | "unreported";
  };
}

export interface FeatureTestCheckReport {
  mode: FeatureTestCheckMode;
  startedAt: number;
  durationMs: number;
  cancelled: boolean;
  scenes: FeatureTestCheckSceneResult[];
  pageErrors: string[];
  /** A check the app stopped during (a crash or reload): its last step and resource samples, oldest first. */
  unfinished?: {
    step: string;
    resources: FeatureTestCheckResources[];
    /** What stopped it, as the native shell knows it; absent where it is only guessed from the session trail (`stopCause`). */
    stoppedBy?: string;
    /** The session trail page the check ran in (`stoppedSessions`), whose events tell why it stopped. */
    page?: string;
  };
  /** Pages that stopped without closing since the last report told of them, oldest first (the session trail). */
  stoppedSessions?: FeatureTestStoppedSession[];
  /** A Breakdown's measurement context; absent for other modes. */
  breakdown?: FeatureTestBreakdownInfo;
  /** The device's thermal state and Low Power Mode over the check; absent where nothing asked for them. */
  deviceStates?: FeatureTestDeviceStates;
  /** The automated run the check belongs to; absent for one a person started. */
  automation?: FeatureTestAutomationInfo;
  /** How a run was narrowed or changed (`FeatureTestCheckNarrowing`); absent for a plain one. */
  narrowing?: FeatureTestCheckNarrowing;
}

/** What a Breakdown measured under: its tier, the device's warmth, and its preserveDrawingBuffer A/B. */
export interface FeatureTestBreakdownInfo {
  /** How each feature was measured; its base names what every scene's baselines ran. */
  method: FeatureTestBreakdownMethod;
  /** The base's label (`FEATURE_TEST_BREAKDOWN_BASES[method].label`). */
  tier: string;
  /** Whether the preserveDrawingBuffer A/B was asked for (the Check dialog's checkbox, off by default): one pass without. */
  ab: boolean;
  /** Whole minutes since the previous check ended, when that was within `WARM_DEVICE_MS` of the Breakdown's start. */
  warmMinutes: number | null;
  /**
   * Each pass of the A/B in order, with the stored preserveDrawingBuffer setting it ran with; the live context
   * attribute is in each scene's samples (`presentation.preserve`). Scenes name their pass (`pass`, 1-based).
   */
  passes: { preserveDrawingBuffer: boolean }[];
  /** How the A/B ended when not as planned, and when the restored setting applies. */
  notes: string[];
}

export interface FeatureTestCheckDeps {
  /** Opens the scene document; resolves once the editor accepted the request. */
  openScene: (path: string) => Promise<void>;
  activeDocumentId: () => string | null;
  viewport: (documentId: string) => ViewportProbe | null;
  /** Starts Play from the active scene without the unsaved-changes prompt. */
  startPlay: () => Promise<void>;
  play: () => PlayProbe | null;
  /** True when no game session is preparing, running or stopping. */
  sessionIdle: () => boolean;
  /** True while an Engine's graphics context is lost and not yet restored; absent where unknown. */
  renderingContextLost?: () => boolean;
  onSessionClosed: (listener: (result: PlaySessionResult) => void) => () => void;
  sampleFrames: (durationMs: number, signal: AbortSignal) => Promise<FrameStats | null>;
  /** Shader programs still compiling across every Engine; absent where unknown. */
  compiling?: () => number;
  /** The native host's memory counters; absent, or null, where it reports none. */
  hostMemory?: () => Promise<HostMemory | null>;
  /** Counts the page's garbage collections from now on (`CollectionCounter`), with times from now; absent where the browser cannot. */
  countCollections?: () => { read(): CollectionCounts; stop(): void };
  /** Keeps `picture` beside the report under a file name made of `name`, which it returns; absent where nobody collects them. */
  savePicture?: (name: string, picture: Blob) => Promise<string>;
  /** What the Scenes and their render change journals hold now: list lengths and counters. */
  sceneHoldings?: () => Pick<FeatureTestCheckResources, "sceneObjects" | "changeJournal">;
  /** The device's thermal state, Low Power Mode and battery; absent, or null, where the host reports none. */
  hostState?: () => Promise<HostDeviceState | null>;
  /** Calls back as the thermal state or Low Power Mode changes, where the host tells; returns the unsubscribe. */
  onHostStateChange?: (listener: (state: HostDeviceState) => void) => () => void;
  /** Estimated GPU bytes of every Engine's textures, render targets included (`estimateTextureMemory`); absent where unknown. */
  textureBytes?: () => number;
  /**
   * Marks a stage in the session trail (`markSessionTrail`). Benchmark, Breakdown and Profile mark each command they
   * run and the end of each wait for draws and settle, with the app's headroom and texture megabytes then
   * (`trailMemoryText`), so a page killed for memory leaves the command it died after and the memory it had left.
   */
  markTrail?: (stage: string) => void;
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  onProgress?: (message: string) => void;
  /**
   * Wraps the main thread's callback sources for the Check's length (`installFrameAttribution`), on the clock of `now`;
   * the Check stops it as it ends. Absent where unmeasured.
   */
  attributeFrames?: () => FrameAttribution;
  /** Set by the Check while its attribution runs: the long frames between two readings of `now`. */
  longFrames?: (fromMs: number, toMs: number) => LongFrameAttribution;
  /**
   * Runs the fixed synthetic CPU load once (`runCpuSyntheticLoad`): a Profile calls it after each probed row's window,
   * with its GPU probes, before the row's restore. Absent: rows carry none.
   */
  cpuSyntheticLoad?: () => CpuSyntheticLoad;
}

export interface FeatureTestCheckTimeouts {
  sceneOpenMs: number;
  playLoadMs: number;
  playCloseMs: number;
  commandMs: number;
  releaseMs: number;
  /** Quiet time, with no shader first drawn and none compiling, a profile waits for before it samples. */
  profileSettleMs: number;
  /**
   * Most a profile waits for the view to draw again without held frames (a Profile: within its hold margin), before the
   * settle; past it, the sweep stops (a Profile's only when the view stopped drawing). Benchmark and Breakdown also
   * bound the settle by it.
   */
  profileCompileMs: number;
  /** A Profile's bound on the settle (`profileSettleMs` of quiet), in place of `profileCompileMs`. */
  profileSettleBoundMs: number;
  /**
   * Most a Profile's first warm-up window waits for the view to draw within `PROFILE_HOLD_MARGIN` of no holds, before it
   * knows the scene's own hold rate; past it, a view that still draws is sampled as it draws.
   */
  profileFirstWaitMs: number;
  editorSampleMs: number;
  playSampleMs: number;
  /** A Breakdown's warm-up window: it ends once two consecutive windows differ by under 3%. */
  breakdownWarmupWindowMs: number;
  /** Most a Breakdown warms up before its first step, stable or not. */
  breakdownWarmupMs: number;
  /** A Profile's warm-up window; it warms up for at most `PROFILE_WARMUP_WINDOWS` of them. */
  profileWarmupWindowMs: number;
  /** Most a Profile row waits for its serial GPU probe (`gpuprobe serial`) to report, and its burst probe. */
  profileSerialMs: number;
  /** Most a Profile row waits for its pass timers (`gpuprobe timers`), which give each frame a GPU head start. */
  profileTimersMs: number;
  /** A Profile step's and its baselines' window, short so a step alternates with its baselines (A B A B A). */
  profileStepSampleMs: number;
  /** A Profile's quiet time before it samples (in place of `profileSettleMs`): its probes carry the measurement. */
  profileStepSettleMs: number;
}

const DEFAULT_FEATURE_TEST_CHECK_TIMEOUTS: FeatureTestCheckTimeouts = {
  sceneOpenMs: 120_000,
  playLoadMs: 120_000,
  playCloseMs: 30_000,
  commandMs: 60_000,
  releaseMs: 10_000,
  profileSettleMs: 3_000,
  profileCompileMs: 90_000,
  profileSettleBoundMs: 20_000,
  profileFirstWaitMs: 10_000,
  editorSampleMs: 3_000,
  playSampleMs: 5_000,
  breakdownWarmupWindowMs: 10_000,
  breakdownWarmupMs: 90_000,
  profileWarmupWindowMs: 5_000,
  profileSerialMs: 6_000,
  profileTimersMs: 25_000,
  profileStepSampleMs: 3_000,
  profileStepSettleMs: 1_000,
};

/** A Profile warms up for at most this many windows (fewer when the first two agree within 3%): a short run on a tablet. */
export const PROFILE_WARMUP_WINDOWS = 2;

/** Consecutive warm-up windows within this share of each other end a Breakdown's warm-up. */
const WARMUP_STABLE = 0.03;

const POLL_MS = 250;

/** Frame statistics from rAF intervals in milliseconds. */
export function frameStats(intervals: readonly number[]): FrameStats | null {
  if (!intervals.length) return null;
  const sorted = [...intervals].sort((a, b) => a - b);
  const durationMs = intervals.reduce((total, value) => total + value, 0);
  return {
    frames: intervals.length,
    durationMs,
    fps: durationMs > 0 ? (intervals.length * 1000) / durationMs : 0,
    medianMs: sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2,
    meanMs: durationMs / intervals.length,
    vsync: vsyncShares(intervals),
    p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    maxMs: sorted[sorted.length - 1],
    stalls: intervals.filter((value) => value > 100).length,
    intervals: intervalCounts(intervals),
    halfSeconds: halfSecondRates(intervals),
  };
}

const RATE_SPAN_MS = 500;

/** Frames per second over each span of at least half a second in turn; a last, shorter span is left out. */
export function halfSecondRates(intervals: readonly number[]): number[] {
  const rates: number[] = [];
  let frames = 0;
  let spanMs = 0;
  for (const interval of intervals) {
    frames += 1;
    spanMs += interval;
    if (spanMs < RATE_SPAN_MS) continue;
    rates.push((frames * 1000) / spanMs);
    frames = 0;
    spanMs = 0;
  }
  return rates;
}

/** How many of `intervals` lasted about 1, 2, 3, 4 and 5 or more 60 Hz display intervals. */
export function intervalCounts(intervals: readonly number[]): [number, number, number, number, number] {
  const counts: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const interval of intervals) counts[Math.min(4, Math.max(0, Math.round(interval / VSYNC_MS) - 1))] += 1;
  return counts;
}

/** Shares of `intervals` lasting about 1, 2, 3 and 4 or more 60 Hz display intervals. */
export function vsyncShares(intervals: readonly number[]): [number, number, number, number] {
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  for (const interval of intervals) counts[Math.min(3, Math.max(0, Math.round(interval / VSYNC_MS) - 1))] += 1;
  return counts.map((count) => (intervals.length ? count / intervals.length : 0)) as [number, number, number, number];
}

function timeout<T>(promise: Promise<T>, ms: number, deps: FeatureTestCheckDeps, signal: AbortSignal): Promise<T | "timeout"> {
  return Promise.race([promise, deps.sleep(ms, signal).then(() => "timeout" as const)]);
}

/** Polls `done` until it returns a value, the deadline passes, or the run is cancelled. */
async function waitFor<T>(deps: FeatureTestCheckDeps, signal: AbortSignal, ms: number, done: () => T | null | undefined): Promise<T | null> {
  const deadline = deps.now() + ms;
  for (;;) {
    signal.throwIfAborted();
    const value = done();
    if (value !== null && value !== undefined) return value;
    if (deps.now() >= deadline) return null;
    await deps.sleep(POLL_MS, signal);
  }
}

/**
 * Follows the device's state over a check: every change of thermal state or Low Power Mode, whether the host announced
 * it or a reading found it.
 */
async function followDeviceState(deps: FeatureTestCheckDeps, startedAt: number): Promise<{
  states: FeatureTestDeviceStates; read: () => Promise<HostDeviceState | null>; stop: () => void;
} | null> {
  const { hostState } = deps;
  if (!hostState) return null;
  const states: FeatureTestDeviceStates = { atStart: await hostState().catch(() => null), changes: [] };
  let last = states.atStart;
  const note = (state: HostDeviceState | null) => {
    if (state && last && (state.thermal !== last.thermal || state.lowPowerMode !== last.lowPowerMode)) {
      states.changes.push({ atMs: deps.now() - startedAt, from: last, to: state });
    }
    last = state ?? last;
  };
  const stop = deps.onHostStateChange?.(note) ?? (() => {});
  return {
    states, stop,
    read: async () => {
      const state = await hostState().catch(() => null);
      note(state);
      return state;
    },
  };
}

/**
 * Walks Feature Test scenes in the editor and in Play and records what a
 * developer needs to debug a device remotely. Never throws for a scene
 * failure; cancellation stops Play and returns the partial report.
 */
export async function runFeatureTestCheck(options: {
  mode: FeatureTestCheckMode;
  /** Scene paths to check; Quick passes the current scene. */
  scenes: ReadonlyArray<{ name: string; path: string }>;
  deps: FeatureTestCheckDeps;
  signal: AbortSignal;
  timeouts?: Partial<FeatureTestCheckTimeouts>;
  pageErrors?: () => string[];
  /** Each progress step with the report so far, which a crash would otherwise lose. */
  onStep?: (step: string, report: FeatureTestCheckReport) => void;
  /** A Breakdown's context, kept in the report; its scenes belong to the last of its `passes`. */
  breakdown?: FeatureTestBreakdownInfo;
  /** A Soak's length, row spacing and tier (`FEATURE_TEST_SOAK_DEFAULTS`). */
  soak?: FeatureTestSoakOptions;
  /** The automated run this check belongs to, kept in the report. */
  automation?: FeatureTestAutomationInfo;
  /** Its tiers and commands; its scenes are `scenes` already. */
  narrowing?: FeatureTestCheckNarrowing;
}): Promise<FeatureTestCheckReport> {
  const { signal, mode, breakdown } = options;
  const limits = { ...DEFAULT_FEATURE_TEST_CHECK_TIMEOUTS, ...options.timeouts };
  const startedAt = options.deps.now();
  const wallClock = Date.now();
  const scenes: FeatureTestCheckSceneResult[] = [];
  const device = await followDeviceState(options.deps, startedAt);
  const report = (cancelled: boolean): FeatureTestCheckReport => ({
    mode, startedAt: wallClock, durationMs: options.deps.now() - startedAt, cancelled, scenes, pageErrors: options.pageErrors?.() ?? [],
    ...(breakdown ? { breakdown } : {}),
    ...(device ? { deviceStates: device.states } : {}),
    ...(options.automation ? { automation: options.automation } : {}),
    ...(options.narrowing ? { narrowing: options.narrowing } : {}),
  });
  const partial = () => report(false);
  // What ran in long frames, wrapped only while the Check runs.
  // A browser that refuses a wrap leaves the long frames unmeasured; the Check itself still runs.
  let attribution: FrameAttribution | null = null;
  try {
    // A Soak reports no long frames, and wrapping every callback for up to an hour would cost it.
    if (mode !== "soak") attribution = options.deps.attributeFrames?.() ?? null;
  } catch {
    attribution = null;
  }
  const deps: FeatureTestCheckDeps = {
    ...options.deps,
    onProgress: (message) => {
      options.deps.onProgress?.(message);
      options.onStep?.(message, partial());
    },
    ...(attribution ? { longFrames: (fromMs: number, toMs: number) => attribution.read(fromMs, toMs) } : {}),
    ...(device ? { hostState: device.read } : {}),
  };
  let cancelled = false;
  try {
    for (const scene of options.scenes) {
      if (signal.aborted) { cancelled = true; break; }
      const result = emptySceneResult(scene);
      if (breakdown?.passes.length) result.pass = breakdown.passes.length;
      scenes.push(result);
      try {
        await checkScene(result, mode, deps, signal, limits, breakdown?.method ?? FEATURE_TEST_BREAKDOWN_DEFAULT_METHOD, {
          options: options.soak ?? FEATURE_TEST_SOAK_DEFAULTS, startMs: () => options.deps.now() - startedAt,
        }, options.narrowing ?? {});
      } catch (error) {
        if (!signal.aborted) throw error;
        cancelled = true;
        result.problems.push("Cancelled while checking this scene.");
        deps.play()?.stop();
        break;
      }
    }
  } finally {
    attribution?.stop();
    device?.stop();
  }
  return report(cancelled);
}

function emptySceneResult(scene: { name: string; path: string }): FeatureTestCheckSceneResult {
  return {
    name: scene.name, path: scene.path,
    editor: { status: "not-opened", ms: 0, phase: null, frames: null, error: null, gpu: null },
    play: {
      status: "not-started", ms: 0, phase: null, frames: null, runtimeFps: null, snapshot: null, presentation: null, firstDraws: null,
      commands: [], benchmark: [], logs: [],
    },
    session: null, passed: false, problems: [],
  };
}

/** Fills `result` in place, so a cancelled run still reports how far the scene got. */
async function checkScene(
  result: FeatureTestCheckSceneResult,
  mode: FeatureTestCheckMode,
  deps: FeatureTestCheckDeps,
  signal: AbortSignal,
  limits: FeatureTestCheckTimeouts,
  method: FeatureTestBreakdownMethod,
  soak: { options: FeatureTestSoakOptions; startMs: () => number },
  narrowing: FeatureTestCheckNarrowing,
): Promise<void> {
  const scene = result;
  const documentId = `scene:${scene.path}`;
  deps.onProgress?.(`${scene.name}: opening in the editor`);
  const started = deps.now();
  // From before the load: which full collection came last before a soak decides whether WebKit starts more in it.
  const collections = mode === "soak" ? deps.countCollections?.() : undefined;
  await deps.openScene(scene.path);
  const opened = await waitFor(deps, signal, limits.sceneOpenMs, () => {
    if (deps.activeDocumentId() !== documentId) return null;
    const viewport = deps.viewport(documentId);
    if (viewport?.failed()) return "failed" as const;
    return viewport?.ready() ? "ready" as const : null;
  });
  result.editor.ms = deps.now() - started;
  const viewport = deps.viewport(documentId);
  result.editor.gpu = viewport?.gpu() ?? null;
  const error = viewport?.error();
  if (error !== undefined && error !== null) result.editor.error = describeError(error);
  if (opened === null) {
    const active = deps.activeDocumentId() === documentId;
    result.editor.status = active ? "timeout" : "not-opened";
    result.editor.phase = deps.viewport(documentId)?.phase() ?? null;
    result.problems.push(active
      ? `Editor viewport did not finish loading in ${seconds(limits.sceneOpenMs)}${result.editor.phase ? ` (stuck at ${result.editor.phase})` : ""}.`
      : "Scene did not open; an unsaved-changes prompt or another dialog may have blocked it.");
    return;
  }
  result.editor.status = opened;
  if (opened === "failed") {
    result.editor.phase = deps.viewport(documentId)?.phase() ?? null;
    result.problems.push(`Editor viewport reported Scene Loading Failed${result.editor.phase ? ` at ${result.editor.phase}` : ""}.`);
    return;
  }
  deps.onProgress?.(`${scene.name}: measuring the editor viewport`);
  result.editor.frames = await deps.sampleFrames(limits.editorSampleMs, signal);

  const playStartedAt = deps.now();
  let attempt = await startPlay(result, deps, signal, limits);
  const playLoadedAt = deps.now();
  const lost = attempt.closedEarly ? lostContextLoading(attempt.closedEarly) : null;
  if (attempt.loaded === "closed" && attempt.closedEarly && lost) {
    // A device that dropped the context under memory pressure may load once the context is back: start Play again, once.
    deps.onProgress?.(`${scene.name}: Play lost the rendering context while loading; waiting to start it again`);
    const failedAfter = result.play.ms;
    await timeout(attempt.closedEarly.released, limits.releaseMs, deps, signal);
    await waitFor(deps, signal, limits.playCloseMs, () => deps.sessionIdle() || null);
    const restored = await waitFor(deps, signal, limits.sceneOpenMs, () => {
      if (deps.renderingContextLost?.()) return null;
      const editor = deps.viewport(documentId);
      return !editor || editor.ready() || editor.failed() ? true : null;
    });
    if (restored === null) {
      result.problems.push(`The rendering context was not restored in ${seconds(limits.sceneOpenMs)}, so Play was not started again.`);
    } else {
      result.problems.push(`Play's first load failed after ${seconds(failedAfter)}, so Play was started again: ${sentence(lost)}`);
      attempt = await startPlay(result, deps, signal, limits);
    }
  }
  const { loaded } = attempt;
  const closedEarly = () => attempt.closedEarly;
  const play = deps.play();
  if (loaded === "loaded" && play) {
    result.play.status = "loaded";
    const run = (line: string) => runCommand(deps.play() ?? play, line, deps, signal, limits);
    for (const line of (narrowing.commands ?? []).filter((entry) => entry !== PROBE_COMMAND)) {
      deps.onProgress?.(`${scene.name}: running ${line}`);
      const command = await run(line);
      result.play.commands.push(command);
      if (!command.success) result.problems.push(`Command ${line} failed: ${sentence(command.output || "no output")}`);
    }
    if (result.play.commands.length) await settleView(play, deps, signal, limits.profileSettleMs, limits.profileCompileMs);
    // After the run's own commands, which may set it.
    const cap = await run("framecap");
    result.play.frameCap = cap.success ? parseFrameCap(cap.output) : null;
    deps.onProgress?.(`${scene.name}: measuring Play`);
    const before = presentationCounts(play);
    const workBefore = play.snapshot().rendering?.rendererWork;
    const ticksBefore = { tick: play.tickIndex(), at: deps.now() };
    const loopBefore = play.snapshot().rendering?.engineLoop;
    const sampled = await sampleWithCounters(play, deps.sampleFrames(limits.playSampleMs, signal), deps, signal);
    const sampledUntil = deps.now();
    const ticked = sampledUntil - ticksBefore.at;
    result.play.ticksPerSecond = ticked > 0 ? ((play.tickIndex() - ticksBefore.tick) * 1000) / ticked : null;
    result.play.frames = sampled.frames;
    result.play.longFrames = deps.longFrames?.(ticksBefore.at, sampledUntil) ?? null;
    result.play.counters = { draws: sampled.draws, cpuMs: sampled.cpu, gpuMs: sampled.gpu, drawPasses: sampled.drawPasses, drawPassMs: sampled.drawPassMs };
    result.play.runtimeFps = play.runtimeFps();
    result.play.snapshot = play.snapshot();
    result.play.pacing = framePacingWindow(loopBefore, result.play.snapshot.rendering?.engineLoop);
    const sampledWork = rendererWorkSince(workBefore, result.play.snapshot.rendering?.rendererWork);
    const drawnAfter = presentationCounts(play);
    result.play.work = sampledWork && before && drawnAfter ? { drawn: drawnAfter.drawn - before.drawn, work: sampledWork } : null;
    result.play.presentation = await samplePresentation(play, before, deps, signal);
    result.problems.push(...presentationProblems(result.play.presentation));
    // A Soak goes straight to its rows: these would warm the device before the first one.
    if (mode !== "soak") {
      deps.onProgress?.(`${scene.name}: measuring Play without draws`);
      result.play.counters.cpuMsWithoutDraws = await sampleCpuWithoutDraws(play, deps, signal);
      deps.onProgress?.(`${scene.name}: measuring Play without the frame-end fence`);
      result.play.counters.cpuMsWithoutFrameFence = await sampleCpuWithoutFrameFence(play, deps, signal);
      deps.onProgress?.(`${scene.name}: timing Play's WebGL calls`);
      result.play.counters.webGl = await sampleWebGlCalls(play, deps, signal);
    }
    if (mode === "benchmark" || mode === "breakdown" || mode === "profile") {
      result.play.firstDrawsBeforeSweep = play.snapshot().rendering?.firstDraws ?? null;
      if (mode === "profile") result.play.profile = { instancePool: null, endChanges: null, holdRate: null, resolution: null };
      await benchmarkProfiles(scene.name, mode, method, play, run, deps, signal, limits, result.play.benchmark, result.play.frameCap?.fps ?? null, result.play.profile, narrowing);
      for (const sample of result.play.benchmark) {
        for (const failure of sample.failed) result.problems.push(`${sample.label}: ${failure}`);
      }
    } else if (mode === "soak") {
      const rows: FeatureTestSoakResult = { options: soak.options, startMs: soak.startMs(), rows: [], ended: null };
      result.play.soak = rows;
      const restartPlay = async (): Promise<string | null> => {
        const loadMs = result.play.ms;
        deps.play()?.stop();
        const ended = await timeout(attempt.closed, limits.playCloseMs, deps, signal);
        if (ended === "timeout") return "Play did not close to start again";
        await timeout(ended.released, limits.releaseMs, deps, signal);
        await waitFor(deps, signal, limits.playCloseMs, () => deps.sessionIdle() || null);
        await waitFor(deps, signal, limits.sceneOpenMs, () => {
          const editor = deps.viewport(documentId);
          return !editor || editor.ready() || editor.failed() ? true : null;
        });
        attempt = await startPlay(result, deps, signal, limits);
        // The scene's own load time stays the first's.
        result.play.ms = loadMs;
        if (attempt.loaded !== "loaded" || !deps.play()) return "Play did not start again";
        result.play.status = "loaded";
        for (const line of (narrowing.commands ?? []).filter((entry) => entry !== PROBE_COMMAND)) result.play.commands.push(await run(line));
        return null;
      };
      result.problems.push(...await soakScene(scene.name, rows, () => deps.play() ?? play, run, () => closedEarly() !== null, restartPlay, deps, signal, limits, {
        load: { openedAt: started, playStartedAt, playLoadedAt },
        pageCollections: collections && (() => { const counts = collections.read(); return { ...counts, fullAtMs: counts.fullAtMs.map((at) => at + started) }; }),
      }).finally(() => collections?.stop()));
    } else {
      for (const line of featureTestCheckCommands(scene.name, mode)) {
        deps.onProgress?.(`${scene.name}: running ${line}`);
        const command = await run(line);
        result.play.commands.push(command);
        if (!command.success) result.problems.push(`Command ${line} failed: ${sentence(command.output || "no output")}`);
      }
    }
    result.play.firstDraws = play.snapshot().rendering?.firstDraws ?? null;
  } else if (loaded === "closed") {
    result.play.status = "closed";
    result.problems.push("Play closed before the scene finished loading.");
  } else if (loaded === null) {
    result.play.status = "timeout";
    result.problems.push(`Play did not finish loading in ${seconds(limits.playLoadMs)} (stuck at ${result.play.phase}).`);
  }
  if (play) result.play.logs = (deps.play() ?? play).problemLogs();

  deps.onProgress?.(`${scene.name}: stopping Play`);
  if (!closedEarly()) deps.play()?.stop();
  // The last session's: a Soak may have started Play again.
  const session = await timeout(attempt.closed, limits.playCloseMs, deps, signal);
  if (session === "timeout") {
    result.problems.push(`Play did not close in ${seconds(limits.playCloseMs)}.`);
  } else {
    const released = await timeout(session.released, limits.releaseMs, deps, signal);
    result.session = {
      diagnostics: session.diagnostics,
      droppedDiagnostics: session.droppedDiagnostics,
      runtimeMode: session.runtimeMode,
      textures: {
        before: session.textureCountBefore,
        after: released === "timeout" ? null : released.textureCountAfter,
        leak: released !== "timeout" && released.textureLeak,
        quarantined: released !== "timeout" && released.quarantined,
      },
    };
    const errors = session.diagnostics.filter((entry) => entry.severity === "error");
    if (errors.length) result.problems.push(`Session report has ${errors.length} error${errors.length === 1 ? "" : "s"}.`);
    if (result.session.textures?.quarantined) result.problems.push("Game resources did not confirm release.");
  }
  await waitFor(deps, signal, limits.playCloseMs, () => deps.sessionIdle() || null);
  result.passed = result.problems.length === 0;
}

/**
 * Runs the GPU's fixed load (`gpuprobe serial`, eight frames one at a time and then the load) and takes the probe off
 * again: the median of its warm runs, and its first, before the load itself can have raised the GPU's clock. Null where
 * the Engine reports no probes or did not finish.
 */
async function readGpuSynthetic(
  play: PlayProbe, run: (line: string) => Promise<FeatureTestCheckCommandResult>, deps: FeatureTestCheckDeps, signal: AbortSignal, limits: FeatureTestCheckTimeouts,
): Promise<{ ms: number; coldMs: number | null } | null> {
  const before = play.snapshot().rendering?.gpuProbe?.serial?.id ?? 0;
  if (!(await run("gpuprobe serial")).success) return null;
  try {
    // An Engine that reports no probes answers none.
    if (!play.snapshot().rendering?.gpuProbe) return null;
    const serial = await waitFor(deps, signal, limits.profileSerialMs, () => {
      const latest = play.snapshot().rendering?.gpuProbe?.serial;
      return latest && latest.id !== before ? latest : null;
    });
    return serial && serial.syntheticMs !== null ? { ms: serial.syntheticMs, coldMs: serial.syntheticColdMs } : null;
  } finally {
    if (!signal.aborted) await run("gpuprobe off");
  }
}

/** Runs a Soak (`runSoak`) with the sweeps' own samplers: their counters, waits and GPU probe. */
function soakScene(
  sceneName: string,
  result: FeatureTestSoakResult,
  play: () => PlayProbe,
  run: (line: string) => Promise<FeatureTestCheckCommandResult>,
  playClosed: () => boolean,
  restartPlay: () => Promise<string | null>,
  deps: FeatureTestCheckDeps,
  signal: AbortSignal,
  limits: FeatureTestCheckTimeouts,
  fromLoad: Pick<FeatureTestSoakTools, "load" | "pageCollections">,
): Promise<string[]> {
  return runSoak(sceneName, result, {
    ...fromLoad,
    play, deps, run, playClosed, restartPlay,
    sample: async (ms, stop, onRead) => {
      signal.throwIfAborted();
      // Either signal ends the window; only the check's own ends the check.
      const window = new AbortController();
      const end = () => window.abort();
      signal.addEventListener("abort", end, { once: true });
      stop.addEventListener("abort", end, { once: true });
      try {
        const sampled = await sampleWithCounters(play(), deps.sampleFrames(ms, window.signal), deps, signal, onRead);
        return { frames: sampled.frames, cpuMs: sampled.cpu?.median ?? null, passMs: sampled.drawPassMs ?? null };
      } finally {
        signal.removeEventListener("abort", end);
      }
    },
    settle: async () => {
      if (!await viewDrawsSteadily(play(), deps, signal, limits.profileCompileMs)) return `The view did not draw steadily within ${seconds(limits.profileCompileMs)} of the tier change.`;
      const settled = await settleView(play(), deps, signal, limits.profileSettleMs, limits.profileCompileMs);
      return settled.quiet ? null : `Shaders were still first drawn or compiling ${seconds(settled.ms)} after the tier change; the first rows include them.`;
    },
    gpuSyntheticMs: async () => (await readGpuSynthetic(play(), run, deps, signal, limits))?.ms ?? null,
  });
}

/** Where a starting Play stands: its load phase, or why it has not ticked since its first frame. */
export function playStartState(play: PlayProbe | null): string {
  if (!play) return "no Play view yet";
  const phase = play.loadingPhase();
  if (phase) return `${phase.phase} ${Math.round(phase.progress)}%`;
  if (play.tickIndex() > 0) return "running";
  return play.paused() ? "first frame shown, paused before the first tick" : "first frame shown, no tick yet";
}

/** The message of the load failure a lost graphics context caused, when that is how `session` ended. */
function lostContextLoading(session: PlaySessionResult): string | null {
  return session.diagnostics.find((entry) => entry.code === "scene.loading.contextLost")?.message ?? null;
}

interface PlayAttempt {
  loaded: "loaded" | "closed" | null;
  /** The session's close, whenever it comes. */
  closed: Promise<PlaySessionResult>;
  /** Set once the session closed. */
  closedEarly: PlaySessionResult | null;
}

/**
 * Starts Play and waits for its load: the first presented frame and a game tick. While it waits, the status and
 * `result.play` say where the load stands (`playStartState`), so a run cancelled or timed out here reports it.
 */
async function startPlay(
  result: FeatureTestCheckSceneResult,
  deps: FeatureTestCheckDeps,
  signal: AbortSignal,
  limits: FeatureTestCheckTimeouts,
): Promise<PlayAttempt> {
  const attempt: PlayAttempt = {
    loaded: null,
    closed: new Promise<PlaySessionResult>((resolve) => {
      const stop = deps.onSessionClosed((session) => { stop(); resolve(session); });
      signal.addEventListener("abort", stop, { once: true });
    }),
    closedEarly: null,
  };
  void attempt.closed.then((session) => { attempt.closedEarly = session; });
  const started = deps.now();
  let shown: string | null = null;
  const track = (state: string) => {
    result.play.ms = deps.now() - started;
    result.play.phase = state;
    if (state === shown) return;
    shown = state;
    deps.onProgress?.(`${result.name}: starting Play (${state})`);
  };
  result.play.status = "starting";
  track("requested");
  await deps.startPlay();
  attempt.loaded = await waitFor(deps, signal, limits.playLoadMs, () => {
    if (attempt.closedEarly) return "closed" as const;
    const play = deps.play();
    if (play && play.loadingPhase() === null && play.tickIndex() > 0) return "loaded" as const;
    track(playStartState(play));
    return null;
  });
  result.play.ms = deps.now() - started;
  if (attempt.loaded !== null) result.play.phase = null;
  return attempt;
}

async function runCommand(
  play: PlayProbe,
  line: string,
  deps: FeatureTestCheckDeps,
  signal: AbortSignal,
  limits: FeatureTestCheckTimeouts,
): Promise<FeatureTestCheckCommandResult> {
  const started = deps.now();
  const outcome = await timeout(play.executeConsoleCommand(line), limits.commandMs, deps, signal)
    .catch((error: unknown) => ({ success: false, output: error instanceof Error ? error.message : String(error) }));
  const ms = deps.now() - started;
  return outcome === "timeout"
    ? { line, success: false, output: `No reply in ${seconds(limits.commandMs)}`, ms }
    : { line, success: outcome.success, output: outcome.output, ms };
}

/** Image samples per scene, `PRESENTED_IMAGE_SPACING_MS` apart, after Play's frames are measured. */
const PRESENTED_IMAGE_SAMPLES = 3;
const PRESENTED_IMAGE_SPACING_MS = 1_000;
/** Most one image sample waits for a presented frame. */
const PRESENTED_IMAGE_WAIT_MS = 5_000;
/**
 * An image sample is black when at least this share of it is near-black. Every Feature Test scene shows a lit sky or
 * backdrop, which samples none; a black world under main's HUD still leaves most of the image black.
 */
const BLACK_IMAGE_SHARE = 0.6;

function presentationCounts(play: PlayProbe): {
  drawn: number; held: number; skipped: number; contextLosses: number; heldReasons: Readonly<Record<string, number>>;
} | null {
  const rendering = play.snapshot().rendering;
  const presentation = rendering?.presentation;
  return presentation ? {
    drawn: presentation.drawn, held: presentation.held, skipped: rendering.frameBackpressure?.skipped ?? 0,
    contextLosses: presentation.contextLosses, heldReasons: presentation.heldReasons,
  } : null;
}

/** The native host's memory counters now, or null where it reports neither or the read fails. */
async function readHostMemory(deps: FeatureTestCheckDeps): Promise<HostMemory | null> {
  const memory = await deps.hostMemory?.().catch(() => null);
  return memory && (memory.deviceAvailableBytes !== null || memory.appAvailableBytes !== null) ? memory : null;
}

/**
 * The memory a session trail mark carries: ` · app headroom 412 MB · textures 300 MB`, each part only where it is
 * known; empty when neither is.
 */
export function trailMemoryText(memory: HostMemory | null, textureBytes: number | null): string {
  const megabytes = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
  return [
    ...(memory?.appAvailableBytes != null ? [`app headroom ${megabytes(memory.appAvailableBytes)}`] : []),
    ...(textureBytes !== null ? [`textures ${megabytes(textureBytes)}`] : []),
  ].map((part) => `, ${part}`).join("");
}

/** How much each of the world renderer's work counters grew between two `RenderDiagnostics.rendererWork` readings. */
function rendererWorkSince(
  before: SampledRendererWork | undefined, after: SampledRendererWork | undefined,
): SampledRendererWork | null {
  if (!before || !after) return null;
  return {
    graphBuilds: after.graphBuilds - before.graphBuilds,
    shadowAdmissions: after.shadowAdmissions - before.shadowAdmissions,
    shadowAdmissionMs: after.shadowAdmissionMs - before.shadowAdmissionMs,
    strictReadinessChecks: after.strictReadinessChecks - before.strictReadinessChecks,
    readinessProbeMs: after.readinessProbeMs - before.readinessProbeMs,
    outlineReadinessChecks: after.outlineReadinessChecks - before.outlineReadinessChecks,
    readinessProbeReasons: heldReasonsSince(before.readinessProbeReasons, after.readinessProbeReasons),
    readinessSwapRechecks: after.readinessSwapRechecks - before.readinessSwapRechecks,
    failedReadinessProbes: after.failedReadinessProbes - before.failedReadinessProbes,
    scopedReadinessProbes: after.scopedReadinessProbes - before.scopedReadinessProbes,
    scopedReadinessMismatches: after.scopedReadinessMismatches - before.scopedReadinessMismatches,
    scopedReadinessIdleRequests: after.scopedReadinessIdleRequests - before.scopedReadinessIdleRequests,
    scopedReadinessMismatchCauses: after.scopedReadinessMismatchCauses?.slice(before.scopedReadinessMismatchCauses?.length ?? 0),
    // Only what failed in between: the last failure before it says nothing of this sample.
    readinessBlockers: after.failedReadinessProbes > before.failedReadinessProbes ? after.readinessBlockers : [],
  };
}

/** The holds each reason added between two `RenderDiagnostics.presentation.heldReasons` readings; reasons that added none left out. */
export function heldReasonsSince(
  before: Readonly<Record<string, number>>, after: Readonly<Record<string, number>>,
): Record<string, number> {
  const since: Record<string, number> = {};
  for (const [reason, count] of Object.entries(after)) {
    const added = count - (Object.hasOwn(before, reason) ? before[reason]! : 0);
    if (added > 0) since[reason] = added;
  }
  return since;
}

/** The share of a view's attempts (drawn plus held) it held, or null without an attempt. */
export function heldShare(counts: { drawn: number; held: number }): number | null {
  const attempts = counts.drawn + counts.held;
  return attempts > 0 ? counts.held / attempts : null;
}

/**
 * A Profile's hold rate: the frames its warm-up windows held, per second of their windows and as a share of their
 * attempts; null without counts or attempts.
 */
export function profileHoldRate(samples: readonly FeatureTestBenchmarkSample[]): ProfileHoldRate | null {
  let drawn = 0;
  let held = 0;
  let ms = 0;
  for (const sample of samples) {
    if (!sample.warmup || !sample.presentation) continue;
    drawn += sample.presentation.drawn;
    held += sample.presentation.held;
    ms += sample.presentation.ms;
  }
  const share = heldShare({ drawn, held });
  return share === null || ms <= 0 ? null : { heldPerSecond: (held * 1000) / ms, share };
}

/** The frames presented since `before`, then `PRESENTED_IMAGE_SAMPLES` samples of the image the player sees. */
async function samplePresentation(
  play: PlayProbe, before: ReturnType<typeof presentationCounts>, deps: FeatureTestCheckDeps, signal: AbortSignal,
): Promise<PlayPresentation> {
  const after = presentationCounts(play);
  const imageBlack: Array<number | null> = [];
  for (let index = 0; index < PRESENTED_IMAGE_SAMPLES; index += 1) {
    if (index) await deps.sleep(PRESENTED_IMAGE_SPACING_MS, signal);
    const sample = await timeout(play.samplePresentedImage(), PRESENTED_IMAGE_WAIT_MS, deps, signal);
    imageBlack.push(sample === "timeout" || sample === null ? null : sample.blackShare);
  }
  const last = presentationCounts(play) ?? after;
  return {
    frames: before && after
      ? {
        drawn: after.drawn - before.drawn, held: after.held - before.held, skipped: after.skipped - before.skipped,
        heldReasons: heldReasonsSince(before.heldReasons, after.heldReasons),
      }
      : null,
    contextLosses: last?.contextLosses ?? 0,
    imageBlack,
  };
}

/** A lost graphics context, an image black in most samples, or no presented frame to sample fails the scene. */
function presentationProblems(presentation: PlayPresentation): string[] {
  const problems: string[] = [];
  const losses = presentation.contextLosses;
  if (losses) problems.push(`The graphics context was lost ${losses === 1 ? "once" : `${losses} times`} during Play.`);
  const samples = presentation.imageBlack;
  const black = samples.filter((share) => share !== null && share >= BLACK_IMAGE_SHARE).length;
  if (black * 2 > samples.length) problems.push(`Play image was black in ${black} of ${samples.length} samples.`);
  else if (samples.length && samples.every((share) => share === null)) {
    problems.push(`Play presented no frame to sample in ${seconds(PRESENTED_IMAGE_WAIT_MS)}.`);
  }
  return problems;
}

/** Polls of new draws without a held one before a recompiling profile samples (one second at POLL_MS). */
const STEADY_POLLS = 4;

/** The trailing window over which a Profile reads the view's held share after commands. */
export const PROFILE_HOLD_WINDOW_MS = 2_000;

/**
 * How much more of its attempts than the scene's own hold rate (`ProfileHoldRate.share`, from the warm-up) a Profile's
 * view may hold over `PROFILE_HOLD_WINDOW_MS` and still draw steadily: 15 percentage points (with no rate yet, 15% in
 * all). A step's new shaders or rebuilt targets hold nearly every frame, far past it; a scene's own steady holds stay
 * within it in most windows: at a 23% share and about 20 attempts in 2 s (10 fps), one window's share spreads about 9
 * points, and the wait checks a new window every poll.
 */
export const PROFILE_HOLD_MARGIN = 0.15;

/**
 * How a sweep's wait for the view ended: `steady` (it drew as the rule asks), `holding` (a Profile's view still draws
 * but holds more than its margin allows, sampled as it is) or `stopped` (no frame drawn: the sweep ends).
 */
type DrawWait = { outcome: "steady" | "holding" | "stopped"; share: number | null };

/**
 * Benchmark and Breakdown: waits, bounded by `ms`, until the Play view draws without holding frames
 * (shaders a profile asked for are ready). True when it
 * did, or when the view reports no presentation counts to watch.
 */
async function viewDrawsSteadily(play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal, ms: number): Promise<boolean> {
  let last: { drawn: number; held: number } | null = null;
  let steady = 0;
  const done = await waitFor(deps, signal, ms, () => {
    const presentation = play.snapshot().rendering?.presentation;
    if (!presentation) return true;
    steady = last && presentation.held === last.held && presentation.drawn > last.drawn ? steady + 1 : 0;
    last = { drawn: presentation.drawn, held: presentation.held };
    return steady >= STEADY_POLLS ? true : null;
  });
  return done === true;
}

/**
 * A Profile: waits, bounded by `bounds.ms`, until over the last `PROFILE_HOLD_WINDOW_MS` the view drew frames and held
 * at most `bounds.share` of its attempts (`steady`), so a scene that holds frames at a steady rate does not wait for
 * none. Past `bounds.acceptAfterMs` a view that still drew in that window is taken as it is (`holding`); one that drew
 * none by `bounds.ms` has `stopped`. A view without presentation counts is steady. `share` is the last window's.
 */
async function viewDrawsWithinHoldShare(
  play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal, bounds: { share: number; acceptAfterMs: number; ms: number },
): Promise<DrawWait> {
  const started = deps.now();
  const trail: { at: number; drawn: number; held: number }[] = [];
  let share: number | null = null;
  const outcome = await waitFor(deps, signal, bounds.ms, () => {
    const presentation = play.snapshot().rendering?.presentation;
    if (!presentation) return "steady" as const;
    const now = deps.now();
    trail.push({ at: now, drawn: presentation.drawn, held: presentation.held });
    // The window starts at the newest reading at least a window old.
    while (trail.length > 1 && now - trail[1]!.at >= PROFILE_HOLD_WINDOW_MS) trail.shift();
    const start = trail[0]!;
    if (now - start.at < PROFILE_HOLD_WINDOW_MS) return null;
    const drawn = presentation.drawn - start.drawn;
    share = heldShare({ drawn, held: presentation.held - start.held });
    if (drawn <= 0) return null;
    if (share !== null && share <= bounds.share) return "steady" as const;
    return now - started >= bounds.acceptAfterMs ? "holding" as const : null;
  });
  return { outcome: outcome ?? "stopped", share };
}

/**
 * Waits, bounded by `ms`, until no shader has been first drawn and none compiled for `quietMs`, so a sample measures
 * the step and not the variants it asked for. Shaders first drawn are read from `RenderDiagnostics.firstDraws` (WebGL2
 * only) and compiling Effects from `deps.compiling`; with neither, it waits `quietMs`. Returns how long it waited and
 * whether it went quiet.
 */
async function settleView(
  play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal, quietMs: number, ms: number,
): Promise<{ quiet: boolean; ms: number }> {
  const started = deps.now();
  let last: number | null = null;
  let quietSince = started;
  const quiet = await waitFor(deps, signal, ms, () => {
    const draws = play.snapshot().rendering?.firstDraws?.draws ?? 0;
    const busy = (deps.compiling?.() ?? 0) > 0 || (last !== null && draws !== last);
    last = draws;
    if (busy) quietSince = deps.now();
    return deps.now() - quietSince >= quietMs ? true : null;
  });
  return { quiet: quiet === true, ms: deps.now() - started };
}

/** Where a row's commands began: the check's clock, the view's first draws and the Engine's programs; null without first draws. */
type SwitchPoint = { at: number; firstDraws: number; stalls: number; programs: number | null };

function switchPoint(play: PlayProbe, deps: FeatureTestCheckDeps): SwitchPoint | null {
  const rendering = play.snapshot().rendering;
  if (!rendering?.firstDraws) return null;
  return { at: deps.now(), firstDraws: rendering.firstDraws.draws, stalls: rendering.firstDraws.stalls, programs: rendering.programs?.programs ?? null };
}

/** What a row's commands first drew and compiled since `from` (`FeatureTestBenchmarkSample.switched`). */
function switchedSince(play: PlayProbe, deps: FeatureTestCheckDeps, from: SwitchPoint): NonNullable<FeatureTestBenchmarkSample["switched"]> {
  const rendering = play.snapshot().rendering;
  const programs = rendering?.programs?.programs;
  return {
    ms: deps.now() - from.at,
    firstDraws: (rendering?.firstDraws?.draws ?? from.firstDraws) - from.firstDraws,
    stalls: (rendering?.firstDraws?.stalls ?? from.stalls) - from.stalls,
    programs: programs !== undefined && from.programs !== null ? programs - from.programs : null,
  };
}

/** A Profile's base: the session's own quality tier, so no commands; `quality reset` alone returns to it. */
const PROFILE_BASE: FeatureTestBreakdownBase = { label: "the session's quality", commands: [] };

/**
 * Sweeps FEATURE_TEST_BENCHMARK_PROFILES (a Benchmark, frame cap lifted), the scene's Breakdown plan (a Breakdown at
 * the normal cap on its method's base) or a Profile's plan (at the session's own tier and frame cap), undoing each
 * Breakdown or Profile step after it, into `samples`, one as each finishes. A Profile then restores the session's
 * quality and checks it; a Benchmark and a Breakdown restore the cap alone, their session ending with the sweep. A step
 * whose fields already hold its values is skipped (`breakdownSkip`), and so is the baseline after it, the one before
 * still being adjacent. A Profile also fills `profile`. `sessionCap` is the cap Play ran under before the sweep.
 */
async function benchmarkProfiles(
  sceneName: string,
  mode: "benchmark" | "breakdown" | "profile",
  method: FeatureTestBreakdownMethod,
  play: PlayProbe,
  run: (line: string) => Promise<FeatureTestCheckCommandResult>,
  deps: FeatureTestCheckDeps,
  signal: AbortSignal,
  limits: FeatureTestCheckTimeouts,
  samples: FeatureTestBenchmarkSample[],
  sessionCap: number | null,
  profile?: FeatureTestProfileResult,
  narrowing: FeatureTestCheckNarrowing = {},
): Promise<void> {
  const breakdown = mode === "breakdown";
  const ownCommands = (narrowing.commands ?? []).filter((line) => line !== PROBE_COMMAND);
  /** A Profile's GPU probes, or a narrowed Benchmark's. */
  const probes = mode === "profile" || (mode === "benchmark" && (narrowing.commands ?? []).includes(PROBE_COMMAND));
  const sweepStarted = deps.now();
  // Breakdown and Profile alternate baselines and steps, time the GPU with fences and fingerprint every sample.
  const interleaved = mode !== "benchmark";
  const plan = featureTestBreakdownPlan(sceneName, method);
  // A Profile's base holds the resolution its session started at (`profileResolutionPin`), so `quality reset` does not
  // change the scale every row draws at; its fingerprint before that is what the end compares with.
  const sessionSettings = mode === "profile" ? play.snapshot().rendering?.settings : undefined;
  const pin = mode === "profile" ? profileResolutionPin(sessionSettings) : null;
  if (pin && profile) profile.resolution = { ...pin, levelBefore: play.snapshot().rendering?.scalingLevel ?? null };
  const base: FeatureTestBreakdownBase = breakdown ? FEATURE_TEST_BREAKDOWN_BASES[method]
    : pin ? { ...PROFILE_BASE, commands: [`quality resolution scale ${pin.scale}`] } : PROFILE_BASE;
  // A Profile keeps the session's frame cap.
  if (mode !== "profile") await run(`framecap ${breakdown ? BREAKDOWN_FRAME_CAP : BENCHMARK_FRAME_CAP}`);
  // A Profile's plan depends on the session as its warm-up found it.
  let steps: readonly FeatureTestBreakdownSequenceStep[] = mode === "benchmark"
    ? FEATURE_TEST_BENCHMARK_PROFILES.filter((entry) => !narrowing.tiers || narrowing.tiers.includes(entry.label))
    : breakdown ? breakdownSequence(plan.views) : [];
  /** Marks `stage` in the session trail with the memory the app has now (`FeatureTestCheckDeps.markTrail`). */
  const markMemory = async (stage: string) => {
    if (!deps.markTrail) return;
    const memory = await readHostMemory(deps);
    deps.markTrail(`${sceneName}: ${stage}${trailMemoryText(memory, deps.textureBytes?.() ?? null)}`);
  };
  /** Runs `lines`, adding each failure to `failed`, and marks the trail after each. */
  const runAll = async (lines: readonly string[], failed: string[]) => {
    for (const line of lines) {
      const command = await run(line);
      if (!command.success) failed.push(`${line} failed: ${sentence(command.output || "no output")}`);
      await markMemory(`ran ${line}`);
    }
  };
  const pendingRestore: string[] = [];
  // Failures of the base or of a step's undo, reported on the next sample: the one they would skew.
  const carried: string[] = [];
  /** Back to the base: `quality reset` clears every session override, the base's included. */
  const restore = async () => {
    if (!interleaved) return;
    await run("quality reset");
    await markMemory("ran quality reset");
    await runAll(base.commands, carried);
    await runAll(pendingRestore.splice(0), carried);
  };
  const profileMode = mode === "profile";
  /**
   * Waits for the view to draw after commands, or before a warm-up window. Benchmark and Breakdown: strictly, without a
   * held frame (`viewDrawsSteadily`). A Profile: against the scene's own hold rate from the warm-up windows so far
   * (`viewDrawsWithinHoldShare`, `PROFILE_HOLD_MARGIN`); before the first, a view that draws is sampled after
   * `profileFirstWaitMs`. `note` says when a Profile's view still held more than that allows, against a known rate.
   */
  const waitForDraws = async (): Promise<DrawWait & { note: string | null }> => {
    const drew = await waitForViewDraws();
    await markMemory(`waited for draws: ${drew.outcome}`);
    return drew;
  };
  const waitForViewDraws = async (): Promise<DrawWait & { note: string | null }> => {
    if (!profileMode) {
      return { outcome: await viewDrawsSteadily(play, deps, signal, limits.profileCompileMs) ? "steady" : "stopped", share: null, note: null };
    }
    const rate = profileHoldRate(samples);
    const allowed = (rate?.share ?? 0) + PROFILE_HOLD_MARGIN;
    const drew = await viewDrawsWithinHoldShare(play, deps, signal, {
      share: allowed, acceptAfterMs: rate ? limits.profileCompileMs : limits.profileFirstWaitMs, ms: limits.profileCompileMs,
    });
    const note = drew.outcome === "holding" && rate && drew.share !== null
      ? `The view still held ${percent(drew.share)} of its frames over the last ${seconds(PROFILE_HOLD_WINDOW_MS)} after ${seconds(limits.profileCompileMs)}, past the ${percent(allowed)} its warm-up allows (${percent(rate.share)} plus ${Math.round(PROFILE_HOLD_MARGIN * 100)} points); these frames include them.`
      : null;
    return { ...drew, note };
  };
  /** Why the sweep ends after a wait in which the view stopped drawing. */
  const stoppedNote = profileMode
    ? `The view drew no frame in the last ${seconds(PROFILE_HOLD_WINDOW_MS)} of ${seconds(limits.profileCompileMs)}; the remaining profiles were skipped.`
    : `The view did not draw steadily within ${seconds(limits.profileCompileMs)}; the remaining profiles were skipped.`;
  // A Profile bounds the wait for quiet shaders more tightly: a tablet's steady scene may never go quiet for long.
  const settleBoundMs = profileMode ? limits.profileSettleBoundMs : limits.profileCompileMs;
  const settle = async (boundMs = settleBoundMs) => {
    const settled = await settleView(play, deps, signal, profileMode ? limits.profileStepSettleMs : limits.profileSettleMs, boundMs);
    await markMemory(`settled: ${settled.quiet ? "quiet" : "still compiling"} after ${seconds(settled.ms)}`);
    return settled;
  };
  const unsettledNote = (what: string, boundMs = settleBoundMs) =>
    `Shaders were still first drawn or compiling after ${seconds(boundMs)}; this ${what}'s frames include them.`;
  // GPU-busy time per frame from fences, which display pacing does not quantise; restarted per sample.
  let gpuBusy = false;
  /**
   * A Profile row's GPU probes: `gpuprobe on` records the window, `gpuprobe serial` then runs the perturbing probe, and
   * `gpuprobe off` takes the recorder off the context again before the row's restore.
   */
  const probed = async <T extends FeatureTestBenchmarkSample>(serial: boolean, sampleWindow: () => Promise<T>): Promise<T> => {
    const sample = await probedGpu(serial, sampleWindow);
    // The synthetic CPU load, outside the window and before the restore, beside the GPU's.
    if (profileMode && serial && deps.cpuSyntheticLoad && !signal.aborted) sample.cpuSynthetic = deps.cpuSyntheticLoad();
    return sample;
  };
  const probedGpu = async <T extends FeatureTestBenchmarkSample>(serial: boolean, sampleWindow: () => Promise<T>): Promise<T> => {
    if (!probes || !(await run("gpuprobe on")).success) return sampleWindow();
    try {
      const sample = await sampleWindow();
      const probe = play.snapshot().rendering?.gpuProbe;
      // An Engine that reports no probes has none to serialise either.
      if (!probe) return sample;
      sample.gpuProbe = { signature: probe.signature, shadows: probe.shadows, raf: probe.raf };
      if (serial) {
        // Each perturbing probe in turn, once the one before reported: serial, burst, timers.
        const perturb = async <K extends "serial" | "burst" | "timers">(action: K, name: string) => {
          const before = play.snapshot().rendering?.gpuProbe?.[action]?.id ?? 0;
          if (!(await run(`gpuprobe ${action}`)).success) return null;
          const bound = action === "timers" ? limits.profileTimersMs : limits.profileSerialMs;
          const result = await waitFor(deps, signal, bound, () => {
            const latest = play.snapshot().rendering?.gpuProbe?.[action];
            return latest && latest.id !== before ? latest : null;
          });
          if (!result) sample.failed.push(`The ${name} GPU probe did not report within ${seconds(bound)}.`);
          return result as NonNullable<GpuProbeDiagnostics[K]> | null;
        };
        const serialResult = await perturb("serial", "serial");
        if (serialResult) sample.gpuProbe.serial = { ...serialResult };
        const burst = await perturb("burst", "burst");
        if (burst) sample.gpuProbe.burst = { ...burst };
        const timers = await perturb("timers", "timer");
        if (timers) sample.gpuProbe.timers = { ...timers };
      }
      return sample;
    } finally {
      if (!signal.aborted) await run("gpuprobe off");
    }
  };
  /**
   * Samples the view as it is now into a sample labelled `label`; `failed` collects what went wrong. A Profile row also
   * carries its GPU probes; `serial` false leaves the perturbing one out (a hold window that another follows).
   */
  const measure = (
    label: string, failed: string[], sampleMs: number, settled: { quiet: boolean; ms: number }, serial = true, samplersOff = false,
  ) => samplersOff ? measureWindow(label, failed, sampleMs, settled, true) : probed(serial, () => measureWindow(label, failed, sampleMs, settled));
  /**
   * `samplersOff`: the GPU-busy probe stops polling for the window, and only its animation frames are sampled (no
   * half-second diagnostics reads); the next window's `gpubusy on` starts the probe again.
   */
  const measureWindow = async (label: string, failed: string[], sampleMs: number, settled: { quiet: boolean; ms: number }, samplersOff = false) => {
    const firstDrawsBefore = play.snapshot().rendering?.firstDraws?.draws ?? 0;
    const skippedBefore = play.snapshot().rendering?.frameBackpressure?.skipped ?? 0;
    const depthsBefore = play.snapshot().rendering?.frameBackpressure?.inFlightCounts;
    if (interleaved && samplersOff) {
      if (gpuBusy) await run("gpubusy off");
      gpuBusy = false;
    } else if (interleaved) gpuBusy = (await run("gpubusy on")).success;
    const presentedBefore = presentationCounts(play);
    const workBefore = play.snapshot().rendering?.rendererWork;
    const sampleStarted = deps.now();
    const atMs = sampleStarted - sweepStarted;
    const sampled = samplersOff
      ? { frames: await deps.sampleFrames(sampleMs, signal), draws: null, cpu: null, gpu: null, compiling: 0, occlusion: null, drawPasses: null, drawPassMs: null }
      : await sampleWithCounters(play, deps.sampleFrames(sampleMs, signal), deps, signal);
    const sampleEnded = deps.now();
    const longFrames = deps.longFrames?.(sampleStarted, sampleEnded);
    const presentedAfter = presentationCounts(play);
    const sampleMsTaken = sampleEnded - sampleStarted;
    const memory = await readHostMemory(deps);
    const device = await deps.hostState?.() ?? null;
    const snapshot = play.snapshot();
    const rendering = snapshot.rendering;
    const work = rendererWorkSince(workBefore, rendering?.rendererWork);
    const sample: FeatureTestBenchmarkSample = {
      label,
      frames: sampled.frames,
      runtimeFps: play.runtimeFps(),
      cpuMs: sampled.cpu?.median ?? null,
      gpuMs: sampled.gpu?.median ?? null,
      drawCalls: sampled.draws?.median ?? snapshot.drawCalls,
      draws: sampled.draws ?? undefined,
      cpu: sampled.cpu,
      gpu: sampled.gpu,
      resolution: rendering ? `${rendering.width}x${rendering.height}@${rendering.scalingLevel.toFixed(2)}` : null,
      ...(rendering?.backbuffer ? { backbuffer: `${rendering.backbuffer.width}x${rendering.backbuffer.height}` } : {}),
      ...((() => {
        const after = rendering?.frameBackpressure?.inFlightCounts;
        if (!after || !depthsBefore) return {};
        const peak = after.findLastIndex((count, depth) => count > (depthsBefore[depth] ?? 0));
        return { inFlightPeak: Math.max(0, peak) };
      })()),
      failed: [...carried.splice(0), ...failed],
      ...(rendering?.frameBackpressure ? { framesInFlight: { mode: rendering.frameBackpressure.mode, skipped: rendering.frameBackpressure.skipped - skippedBefore } } : {}),
      ...(presentedBefore && presentedAfter ? {
        presentation: {
          drawn: presentedAfter.drawn - presentedBefore.drawn, held: presentedAfter.held - presentedBefore.held, ms: sampleMsTaken,
          heldReasons: heldReasonsSince(presentedBefore.heldReasons, presentedAfter.heldReasons),
        },
      } : {}),
      ...(work ? { work } : {}),
      ...(memory ? { memory } : {}),
      ...(device ? { device } : {}),
      ...(sampled.drawPasses ? { drawPasses: sampled.drawPasses } : {}),
      ...(sampled.drawPassMs ? { drawPassMs: sampled.drawPassMs } : {}),
      ...(rendering?.programs ? { programs: rendering.programs } : {}),
      ...(rendering?.shadowAtlas ? { shadowAtlas: { edge: rendering.shadowAtlas.edge, maps: rendering.shadowAtlas.maps.map((map) => ({ ...map })) } } : {}),
      atMs,
      ...(rendering?.settings ? { settings: { ...rendering.settings } } : {}),
      ...(interleaved ? {
        ...(gpuBusy && rendering?.gpuBusy ? { gpuBusy: { ...rendering.gpuBusy } } : {}),
        unsettled: { firstDraws: (rendering?.firstDraws?.draws ?? 0) - firstDrawsBefore, compiling: sampled.compiling, settleMs: settled.ms },
        ...(sampled.occlusion ? { occlusion: sampled.occlusion } : {}),
      } : {}),
      ...(longFrames ? { longFrames } : {}),
      ...(samplersOff ? { samplersOff: true } : {}),
    };
    return sample;
  };
  /** The settings of the last baseline or warm-up window measured from `view`: what a step there is compared with. */
  const reference = (view: string | undefined) =>
    samples.findLast((sample) => (sample.warmup || isBreakdownBaseline(sample)) && sample.view === view && sample.settings)?.settings;
  // The last step skipped: the baseline after it would repeat the one before it.
  let skippedLast = false;
  /** The Profile views whose first baseline has had its WebGL calls timed (`sampleWebGlCalls`). */
  const timedViews = new Set<string>();
  try {
    // The base first, so the warm-up runs at the baseline the steps are compared with.
    if (interleaved) {
      await runAll(base.commands, carried);
      // A Profile warms up at its control view, which it revisits unchanged through the run. Without it (a Feature Test
      // project made before its Profile cameras) every row would measure the moving tour: nothing is sampled.
      if (profileMode) {
        const line = possessProfileView(PROFILE_CONTROL_VIEW);
        const possessed = await run(line);
        if (!possessed.success) {
          samples.push({
            label: "warm-up 1", frames: null, runtimeFps: null, cpuMs: null, gpuMs: null, drawCalls: 0, resolution: null, warmup: true,
            failed: [...carried.splice(0), `${line} failed: ${sentence(possessed.output || "no output")} This project has no Profile cameras; create the Feature Test project again, then run the Profile.`],
          });
          return;
        }
      }
      // The warm-up windows run no serial probe: the hold windows follow them back to back.
      const measureWarmup = (label: string, failed: string[], sampleMs: number, settled: { quiet: boolean; ms: number }) =>
        measure(label, failed, sampleMs, settled, false);
      await warmUp(sceneName, deps, { draws: waitForDraws, settle, unsettledNote }, measureWarmup, samples, mode === "profile"
        ? { windowMs: limits.profileWarmupWindowMs, windows: PROFILE_WARMUP_WINDOWS, ms: Number.POSITIVE_INFINITY }
        : { windowMs: limits.breakdownWarmupWindowMs, windows: Number.POSITIVE_INFINITY, ms: limits.breakdownWarmupMs });
    }
    if (mode === "profile") {
      // The warm-up windows are the control view's first visits.
      for (const sample of samples) if (sample.warmup) sample.view = PROFILE_CONTROL_VIEW;
      const rendering = play.snapshot().rendering;
      if (profile) {
        profile.instancePool = rendering?.instancePool ?? null;
        profile.holdRate = profileHoldRate(samples);
      }
      steps = featureTestProfileSequence(profileState(samples.find((sample) => sample.warmup)?.settings));
    }
    for (const [index, step] of steps.entries()) {
      // The baseline after a skipped step would repeat the one before it; one that enters a view does not.
      if (step.baseline && skippedLast && !step.commands.length) { skippedLast = false; continue; }
      /**
       * Back to the base for the step that follows. After a Breakdown's last one nothing follows but Stop (see the end
       * of the sweep); `skipsBaseline`: the baseline right after this step is not measured.
       */
      const restoreForNext = async (skipsBaseline: boolean) => {
        const follows = steps.slice(index + 1).some((later, offset) => !(skipsBaseline && offset === 0 && later.baseline));
        if (profile || follows) await restore();
      };
      deps.onProgress?.(`${sceneName}: ${interleaved ? "measuring" : "benchmarking"} ${step.label}`);
      const failed: string[] = [];
      if (step.restore) pendingRestore.push(...step.restore);
      const switchedFrom = interleaved ? switchPoint(play, deps) : null;
      await runAll(step.commands, failed);
      // After the tier's, which replaces the session's overrides.
      const commands: FeatureTestCheckCommandResult[] = [];
      if (mode === "benchmark") {
        for (const line of ownCommands) {
          const command = await run(line);
          commands.push(command);
          if (!command.success) failed.push(`${line} failed: ${sentence(command.output || "no output")}`);
        }
      }
      // A view that does not draw again (shaders, render targets or a lost graphics context) ends this scene's
      // sweep: more changes on top would only pile up work and memory.
      const drew = await waitForDraws();
      const steady = drew.outcome !== "stopped";
      if (!steady) failed.push(stoppedNote);
      const skip = interleaved && steady && !step.baseline && !failed.length
        ? breakdownSkip(step.fields, reference(step.view), play.snapshot().rendering?.settings)
        : null;
      if (skip) {
        deps.onProgress?.(`${sceneName}: skipped ${step.label} (${skip})`);
        samples.push({
          label: step.label, frames: null, runtimeFps: null, cpuMs: null, gpuMs: null, drawCalls: 0, resolution: null,
          failed: carried.splice(0), baseline: false, skipped: skip, ...(step.view ? { view: step.view } : {}),
        });
        skippedLast = true;
        await restoreForNext(true);
        continue;
      }
      skippedLast = false;
      if (drew.note) failed.push(drew.note);
      // The view draws again, but the variants a step asked for may still be first drawing or compiling: sampling
      // them would measure their compiles, not the step.
      const settled = steady ? await settle(settleBoundMs) : { quiet: true, ms: 0 };
      if (!settled.quiet) failed.push(unsettledNote("step", settleBoundMs));
      const switched = switchedFrom ? switchedSince(play, deps, switchedFrom) : null;
      const sample = await measure(step.label, failed, mode === "profile" ? limits.profileStepSampleMs : limits.playSampleMs, settled, true, step.samplersOff === true);
      if (switched) sample.switched = switched;
      if (commands.length) sample.commands = commands;
      // How fast the device itself ran right after the window: a slow row with slow loads is a slow device.
      if (mode === "benchmark" && steady) {
        if (deps.cpuSyntheticLoad) sample.cpuSynthetic = deps.cpuSyntheticLoad();
        const synthetic = sample.gpuProbe?.serial
          ? { ms: sample.gpuProbe.serial.syntheticMs, coldMs: sample.gpuProbe.serial.syntheticColdMs }
          : await readGpuSynthetic(play, run, deps, signal, limits);
        if (synthetic?.ms != null) sample.gpuSynthetic = { ms: synthetic.ms, coldMs: synthetic.coldMs };
      }
      if (mode === "benchmark" && steady && deps.savePicture && play.presentedPicture) {
        const picture = await timeout(play.presentedPicture(), PRESENTED_IMAGE_WAIT_MS, deps, signal);
        if (picture && picture !== "timeout") {
          try {
            sample.picture = await deps.savePicture(`${sceneName}-${step.label}`, picture);
          } catch (error) {
            failed.push(`The picture could not be kept: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
      if (interleaved) {
        sample.baseline = step.baseline === true;
        if (step.view) sample.view = step.view;
      }
      samples.push(sample);
      if (!steady) break;
      // A Profile view's first baseline: its WebGL calls timed once its window and probes are done (the timing
      // perturbs the CPU, so never inside a window), before the next step changes anything.
      if (profileMode && sample.baseline && step.view && !timedViews.has(step.view)) {
        timedViews.add(step.view);
        deps.onProgress?.(`${sceneName}: timing ${step.label}'s WebGL calls`);
        const webGl = await sampleWebGlCalls(play, deps, signal);
        if (webGl) sample.webGl = webGl;
      }
      await restoreForNext(false);
    }
  } finally {
    if (!signal.aborted) {
      if (gpuBusy) await run("gpubusy off");
      if (profile) {
        // The session's own quality again, as Play started it.
        await run("quality reset");
        for (const line of pendingRestore.splice(0)) await run(line);
        // The tour camera again.
        await run(`possess "${FEATURE_TEST_MAIN_CAMERA.name}"`);
        // Back as the session was before the first step: `quality reset` must not have dropped or kept anything else.
        await checkProfileRestored(play, waitForDraws, sessionSettings ?? samples.find((sample) => sample.warmup)?.settings, profile);
      } else {
        // A Benchmark's or a Breakdown's session ends with its sweep: the caller stops Play next. Nothing the view draws
        // is restored (quality, render path, camera), since a view about to be torn down would prepare it first: a tier
        // switch allocates its render targets beside the last step's and compiles its variants, with Stop already under
        // way. The cap is pacing only.
        await run(`framecap ${sessionCap ?? 60}`);
      }
    }
  }
}

/** Waits for the view to draw the restored settings, then records what still differs from `before` in `profile.endChanges`. */
async function checkProfileRestored(
  play: PlayProbe, waitForDraws: () => Promise<DrawWait>,
  before: Readonly<Record<string, string>> | undefined, profile: FeatureTestProfileResult,
): Promise<void> {
  if (!before) return;
  await waitForDraws();
  const after = play.snapshot().rendering?.settings;
  if (after) profile.endChanges = settingsChanges(before, after);
}

/**
 * Before a Breakdown's or Profile's first step: samples the baseline in windows of `bounds.windowMs` until two
 * consecutive windows differ by under 3% (GPU-busy median where measured, else mean frame interval), for at most
 * `bounds.windows` windows and `bounds.ms`, so a device that heats up during the run starts the steps near its steady
 * state. Each window is kept as a `warmup` sample. Each waits as the sweep's steps do (`waits`); a wait in which the
 * view stopped drawing (a Breakdown's: did not draw without held frames) ends the warm-up.
 */
async function warmUp(
  sceneName: string,
  deps: FeatureTestCheckDeps,
  waits: {
    draws: () => Promise<DrawWait & { note: string | null }>;
    settle: () => Promise<{ quiet: boolean; ms: number }>;
    unsettledNote: (what: string) => string;
  },
  measure: (label: string, failed: string[], sampleMs: number, settled: { quiet: boolean; ms: number }) => Promise<FeatureTestBenchmarkSample>,
  samples: FeatureTestBenchmarkSample[],
  bounds: { windowMs: number; windows: number; ms: number },
): Promise<void> {
  const started = deps.now();
  let previous: number | null = null;
  for (let window = 1; ; window++) {
    deps.onProgress?.(`${sceneName}: warming up (${window})`);
    const drew = await waits.draws();
    const steady = drew.outcome !== "stopped";
    const settled = steady ? await waits.settle() : { quiet: true, ms: 0 };
    const failed = [...drew.note ? [drew.note] : [], ...settled.quiet ? [] : [waits.unsettledNote("window")]];
    const sample = await measure(`warm-up ${window}`, failed, bounds.windowMs, settled);
    sample.warmup = true;
    samples.push(sample);
    const value = sample.gpuBusy?.medianMs ?? meanFrameMs(sample.frames);
    const stable = value !== null && previous !== null && Math.abs(value - previous) <= previous * WARMUP_STABLE;
    if (!steady || stable || value === null || window >= bounds.windows || deps.now() - started >= bounds.ms) return;
    previous = value;
  }
}

/** How many frames' CPU times a stubbed sample reads, half a second apart, after half a second for the first stubbed frames to end. */
const STUBBED_CPU_READS = 4;

/**
 * A frame's CPU time while the game view's draws are stubbed (`PlayProbe.stubWebGlDraws`); null where they cannot be.
 * Each read follows half a second of stubbed frames, so none is of a frame that still drew. The canvas shows no new
 * frame meanwhile, and the view draws again however the sample ends.
 */
async function sampleCpuWithoutDraws(play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal): Promise<CounterStats | null> {
  if (!play.stubWebGlDraws(true)) return null;
  const cpu: number[] = [];
  try {
    for (let read = 0; read < STUBBED_CPU_READS; read++) {
      await deps.sleep(500, signal);
      const rendering = play.snapshot().rendering;
      if (rendering) cpu.push(rendering.cpuMs);
    }
  } finally {
    play.stubWebGlDraws(false);
  }
  return counterStats(cpu);
}

/**
 * A frame's CPU time with the Engine's frame-end fence off (`framesinflight off`: no frame submits a fence or waits for
 * one), read as `sampleCpuWithoutDraws` reads, then the mode it found put back however the sample ends; null where the
 * view reports no frames in flight, already runs without them (after waiting as long), or the command fails.
 */
async function sampleCpuWithoutFrameFence(play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal): Promise<CounterStats | null> {
  const mode = play.snapshot().rendering?.frameBackpressure?.mode;
  if (mode === undefined) return null;
  if (mode === "off") {
    // Nothing to compare, but the same wait: a device changes its speed some seconds into a load, so a check that skipped
    // this stage would sample its later windows sooner after the one before it and read a different share of each speed.
    await deps.sleep(STUBBED_CPU_READS * 500, signal);
    return null;
  }
  if (!(await play.executeConsoleCommand("framesinflight off")).success) return null;
  const cpu: number[] = [];
  try {
    for (let read = 0; read < STUBBED_CPU_READS; read++) {
      await deps.sleep(500, signal);
      const rendering = play.snapshot().rendering;
      if (rendering) cpu.push(rendering.cpuMs);
    }
  } finally {
    await play.executeConsoleCommand(`framesinflight ${mode}`);
  }
  return counterStats(cpu);
}

/** Windows a WebGL call sample sums over (`sampleWebGlCalls`), each at least `WEBGL_CALL_WINDOW_MS`. */
export const WEBGL_CALL_WINDOWS = 3;
export const WEBGL_CALL_WINDOW_MS = 1000;
/** The timing's first frames, which a window does not count: the frame that turned it on ran partly untimed. */
const WEBGL_CALL_SETTLE_MS = 250;

/** The median of `values`; null without one. */
function medianOf(values: readonly number[]): number | null {
  return counterStats(values)?.median ?? null;
}

/**
 * Where a frame's main-thread time goes inside WebGL (`PlayProbe.timeWebGlCalls`): the calls are timed for
 * `WEBGL_CALL_WINDOWS` windows of `WEBGL_CALL_WINDOW_MS`, each window's totals divided by the frames that rendered in
 * it, and the median window kept per group. The timing always ends, however the sample does. Null where the view
 * cannot be timed or no window rendered a frame.
 */
export async function sampleWebGlCalls(play: PlayProbe, deps: FeatureTestCheckDeps, signal: AbortSignal): Promise<WebGlCallSample | null> {
  if (!play.timeWebGlCalls(true)) return null;
  const windows: { frames: number; groups: WebGlCallTotals["groups"]; cpuMs: number | null }[] = [];
  try {
    await deps.sleep(WEBGL_CALL_SETTLE_MS, signal);
    let before = play.webGlCallTotals();
    for (let window = 0; window < WEBGL_CALL_WINDOWS && before; window++) {
      await deps.sleep(WEBGL_CALL_WINDOW_MS, signal);
      const after = play.webGlCallTotals();
      if (!after) break;
      const frames = after.frames - before.frames;
      if (frames > 0) {
        const groups = Object.fromEntries(Object.entries(after.groups).map(([group, total]) => {
          const start = before!.groups[group as WebGlCallGroup];
          return [group, { ms: (total.ms - start.ms) / frames, calls: (total.calls - start.calls) / frames }];
        })) as WebGlCallTotals["groups"];
        const rendering = play.snapshot().rendering;
        windows.push({ frames, groups, cpuMs: rendering?.cpuMeanMs ?? rendering?.cpuMs ?? null });
      }
      before = after;
    }
  } finally {
    play.timeWebGlCalls(false);
  }
  if (!windows.length) return null;
  const groups: WebGlCallSample["groups"] = {};
  for (const group of Object.keys(windows[0]!.groups) as WebGlCallGroup[]) {
    groups[group] = {
      ms: medianOf(windows.map((window) => window.groups[group].ms))!,
      calls: medianOf(windows.map((window) => window.groups[group].calls))!,
    };
  }
  return {
    windows: windows.length,
    frames: medianOf(windows.map((window) => window.frames))!,
    cpuMs: medianOf(windows.flatMap((window) => window.cpuMs ?? [])),
    totalMs: medianOf(windows.map((window) => Object.values(window.groups).reduce((sum, entry) => sum + entry.ms, 0)))!,
    groups,
  };
}

/** Reads the per-frame counters every half second while `frames` samples the frame intervals; `onRead` runs with each reading. */
async function sampleWithCounters(
  play: PlayProbe, frames: Promise<FrameStats | null>, deps: FeatureTestCheckDeps, signal: AbortSignal, onRead?: () => void,
): Promise<{
  frames: FrameStats | null; draws: CounterStats | null; cpu: CounterStats | null; gpu: CounterStats | null; compiling: number;
  occlusion: FeatureTestBenchmarkSample["occlusion"] | null;
  drawPasses: FeatureTestBenchmarkSample["drawPasses"] | null;
  drawPassMs: FeatureTestBenchmarkSample["drawPassMs"] | null;
}> {
  let compiling = 0;
  const cpu: number[] = [];
  const gpu: number[] = [];
  const draws: number[] = [];
  const passes = new Map<DrawPass, number[]>();
  const passMs = new Map<DrawPass, number[]>();
  const occlusion = { tested: [] as number[], culled: [] as number[], triangles: [] as number[], ms: [] as number[], idle: 0 };
  let sampling = true;
  const done = frames.finally(() => { sampling = false; });
  while (sampling) {
    onRead?.();
    const snapshot = play.snapshot();
    draws.push(snapshot.drawCalls);
    compiling = Math.max(compiling, deps.compiling?.() ?? 0);
    const rendering = snapshot.rendering;
    if (rendering) {
      cpu.push(rendering.cpuMs);
      if (rendering.gpuMs !== null) gpu.push(rendering.gpuMs);
      for (const [pass, count] of Object.entries(rendering.drawPasses ?? {}) as [DrawPass, number][]) {
        const counts = passes.get(pass) ?? [];
        counts.push(count);
        passes.set(pass, counts);
      }
      // Before the view's first timed frame (reading diagnostics starts the timing) every pass reads zero.
      const timed = rendering.drawPassMs && Object.values(rendering.drawPassMs).some((ms) => ms > 0);
      for (const [pass, ms] of Object.entries(timed ? rendering.drawPassMs! : {}) as [DrawPass, number][]) {
        const times = passMs.get(pass) ?? [];
        times.push(ms);
        passMs.set(pass, times);
      }
      if (rendering.occlusion) {
        occlusion.tested.push(rendering.occlusion.tested);
        occlusion.culled.push(rendering.occlusion.culled);
        occlusion.triangles.push(rendering.occlusion.triangles);
        occlusion.ms.push(rendering.occlusion.ms);
        if (rendering.occlusion.idle) occlusion.idle += 1;
      }
    }
    await Promise.race([done, deps.sleep(500, signal)]);
  }
  const median = (values: number[]) => counterStats(values)!.median;
  return {
    frames: await done, draws: counterStats(draws), cpu: counterStats(cpu), gpu: counterStats(gpu), compiling,
    occlusion: occlusion.tested.length ? {
      tested: median(occlusion.tested), culled: median(occlusion.culled), triangles: median(occlusion.triangles), ms: median(occlusion.ms),
      ...(occlusion.idle ? { idle: occlusion.idle / occlusion.tested.length } : {}),
    } : null,
    drawPasses: passes.size ? Object.fromEntries([...passes].map(([pass, counts]) => [pass, median(counts)])) : null,
    drawPassMs: passMs.size ? Object.fromEntries([...passMs].map(([pass, times]) => [pass, median(times)])) : null,
  };
}

/** The median, minimum and maximum of a counter's samples, or null without one. */
export function counterStats(values: readonly number[]): CounterStats | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { median, min: sorted[0]!, max: sorted.at(-1)!, samples: sorted.length };
}

/** Ends `text` with exactly one full stop. */
function sentence(text: string): string {
  return /[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

function seconds(ms: number): string {
  return `${Math.round(ms / 1000)} s`;
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}
