import { onOffRefusal, parseOnOff } from "./console-command";
import { normalizeFrameCap } from "./play-frame-cap";
import { normalizeRenderSettings, type RenderSettings } from "./scalability-settings";
import { RenderingQualitySession, qualityPresetPatch, qualitySettingPatch, QUALITY_GROUPS, QUALITY_LEVELS, isQualityLevel, WATER_REFLECTION_MODES, WATER_SHADING_DETAILS, ANTI_ALIASING_METHODS, ANTI_ALIASING_QUALITIES, isAntiAliasingMethod, type QualityGroup, type QualityOverrides } from "./render-quality";
import { SHADOW_FIRST_CASCADE_SCALES, splitShadowOverrides, type ShadowOverrides } from "./shadows";
import { MIRROR_REFLECTS } from "./mirror";
import { normalizeCelShadingOverrides, normalizeCelShadingSettings, type CelShadingOverrides } from "./cel-shading";
import { normalizePixelArtOverrides, normalizePixelArtSettings, type PixelArtOverrides } from "./pixel-art";
import { normalizeWaterOverrides, type WaterOverrides } from "./water-settings";
import { WATER_STYLE_IDS } from "./water-style";
import { normalizeEnvironmentLightingOverrides, type EnvironmentLightingOverrides } from "./environment-lighting";
import { normalizeRenderEffectsOverrides, type RenderEffectsOverrides } from "./render-effects";

export type RenderSettingsPatch<T = RenderSettings> = {
  [K in keyof T]?: NonNullable<T[K]> extends readonly unknown[] ? T[K]
    : NonNullable<T[K]> extends object ? RenderSettingsPatch<NonNullable<T[K]>> : T[K];
};
export type ScalabilityStatus = "applied" | "clamped" | "unsupported" | "rebuildPending" | "failed";
export type RenderingApplicationPolicy = "live" | "rebuild" | "authoring";
export interface ScalabilitySceneDefaults {
  shadowOverrides?: ShadowOverrides;
  celShading?: CelShadingOverrides;
  pixelArt?: PixelArtOverrides;
  water?: WaterOverrides;
  environmentLighting?: EnvironmentLightingOverrides;
  effectsOverrides?: RenderEffectsOverrides;
}
export interface RuntimeRenderingSettings { render: RenderSettings; frameCap: number }
export interface ScalabilityResult { revision: number; status: ScalabilityStatus; message: string }
export interface ScalabilityTransaction {
  revision: number;
  settings: RuntimeRenderingSettings;
  clamped?: boolean;
  /** Only explicit session fields override scene defaults. Never persisted. */
  overrides: RenderSettingsPatch;
}
export interface ScalabilityAcknowledgement extends ScalabilityResult {
  effective?: RuntimeRenderingSettings;
}
export interface ScalabilitySnapshot {
  requested: RuntimeRenderingSettings;
  /** Null until the renderer confirms its first ready frame. */
  effective: RuntimeRenderingSettings | null;
  appliedRevision: number;
  result: ScalabilityResult;
}
export type ScalabilityRequest =
  | { kind: "preset"; preset: "low" | "medium" | "high" | "ultra"; group?: QualityGroup }
  | { kind: "patch"; render?: RenderSettingsPatch; frameCap?: number }
  | { kind: "reset"; group?: QualityGroup };

const ENUMS: Record<string, readonly unknown[]> = {
  mode: ["pbr", "cel"], "cel.lightMixing": ["strongest", "additive", "blend"],
  "shadows.filter": ["pcf", "pcss"], "shadows.firstCascadeScale": SHADOW_FIRST_CASCADE_SCALES, "shadows.filterQuality": ["low", "medium", "high"],
  "shadows.localLightMode": ["auto", "manual"], "quality.lighting.localLightMode": ["auto", "manual"],
  "quality.water.shadingDetail": WATER_SHADING_DETAILS, "quality.water.reflections": WATER_REFLECTION_MODES,
  "quality.materials.qualitySwitch": QUALITY_LEVELS, "quality.geometry.mirrorReflections": MIRROR_REFLECTS,
  "antiAliasing.method": ANTI_ALIASING_METHODS, "quality.postprocessing.antiAliasingQuality": ANTI_ALIASING_QUALITIES,
  "water.style": WATER_STYLE_IDS,
  "effects.colorPipeline.mode": ["displaySpace", "sceneLinear"],
  "effects.toneMapping": ["none", "standard", "aces", "neutral"],
};
const LIVE_FIELDS = new Set([
  "frameCap", "cel.shadowBands", "cel.shadowThreshold", "cel.shadowStrength", "cel.specularStrength",
  "cel.specularSize", "cel.lightColorInfluence", "shadows.distance", "shadows.fadeFraction",
  "cel.outlinesEnabled", "cel.outlineColor", "cel.outlineWidth",
  "cel.outlineDistanceFadeEnabled", "cel.outlineFadeStart", "cel.outlineFadeEnd",
  // The outline pass reads these each frame; the rest of Pixel Art changes what the view draws at or with.
  "pixelArt.outlineColor", "pixelArt.outlineWidth", "pixelArt.outlineSurfaceTint",
  "pixelArt.outlineDistanceFadeEnabled", "pixelArt.outlineFadeStart", "pixelArt.outlineFadeEnd",
  "shadows.softness", "shadows.autoBias", "shadows.depthBias", "shadows.normalBias",
  "quality.textures.anisotropy", "quality.textures.byteBudget",
  // Each Material is built anew beside the one that draws.
  "quality.materials.qualitySwitch",
  "quality.geometry.autoLod", "quality.geometry.lodDistanceScale", "occlusionCulling",
  "quality.geometry.mirrorReflections",
  "environmentLighting.enabled", "environmentLighting.intensity", "environmentLighting.rotationYDegrees",
  "environmentLighting.celStrength",
]);
/** Conservative application policy: shader/resource changes wait at the view boundary. */
export function renderingApplicationPolicy(path: string): RenderingApplicationPolicy {
  if (/\.(profile|preset)$/.test(path)) return "authoring";
  return LIVE_FIELDS.has(path) ? "live" : "rebuild";
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!record(a) || !record(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}
/** Used only with validated known fields; arrays are values, never property bags. */
export function mergeRenderSettings<T>(base: T, patch: RenderSettingsPatch<T>): T {
  return mergeFields(base as Record<string, unknown>, patch as Record<string, unknown>) as T;
}
function mergeFields(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const result = structuredClone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || key === "__proto__" || key === "constructor" || key === "prototype") continue;
    result[key] = record(value) && record(result[key]) ? mergeFields(result[key], value) : structuredClone(value);
  }
  return result;
}
function validatePatch(patch: unknown, template: unknown, prefix = ""): string | undefined {
  if (!record(patch) || !record(template)) return `${prefix || "render"} must be a settings object.`;
  for (const [key, value] of Object.entries(patch)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!Object.hasOwn(template, key)) return `Unknown rendering setting: ${path}.`;
    if (renderingApplicationPolicy(path) === "authoring" && !same(value, template[key])) return `${path} is authoring-only; use Set Scalability Preset for quality tiers.`;
    const expected = template[key];
    if (record(expected)) {
      const error = validatePatch(value, expected, path);
      if (error) return error;
    } else if (ENUMS[path]) {
      if (!ENUMS[path].includes(value)) return `Unsupported value for ${path}.`;
    } else if (Array.isArray(expected)) {
      if (!Array.isArray(value) || value.length !== expected.length || !Array.from(value).every((n) => typeof n === "number" && Number.isFinite(n)))
        return `${path} requires ${expected.length} finite numbers.`;
    } else if (typeof value !== typeof expected || (typeof value === "number" && !Number.isFinite(value))) {
      return `${path} requires a finite ${typeof expected}.`;
    }
  }
}
/** Retain just the requested fields after normalization, so inheritance stays live. */
function selectedFields(patch: Record<string, unknown>, normalized: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).map(([key, value]) => [key,
    record(value) && record(normalized[key]) ? selectedFields(value, normalized[key]) : normalized[key]]));
}

/** One session owner for graphs, game settings UI and console commands. No engine objects. */
export class ScalabilitySession {
  private readonly start: RuntimeRenderingSettings;
  private readonly startCapAutomatic: boolean;
  private readonly submit: (transaction: ScalabilityTransaction) => void;
  private readonly quality: RenderingQualitySession;
  private visualOverrides: RenderSettingsPatch = {};
  private frameCapOverride: number | undefined;
  private scene: ScalabilitySceneDefaults;
  private clamped = false;
  private revision = 0;
  private appliedRevision = -1;
  private effective: RuntimeRenderingSettings | null = null;
  private result: ScalabilityResult = { revision: 0, status: "rebuildPending", message: "Waiting for the renderer's first ready frame." };
  /**
   * `render` is the session's start: the project's rendering settings with the running device's (or the packaged game's)
   * Scalability. `frameCapAutomatic`: the device chose `frameCap`, the project's Play Frame Cap being Automatic.
   */
  constructor(
    render: RenderSettings | undefined,
    frameCap: number | undefined,
    scene: ScalabilitySceneDefaults = {},
    submit: (transaction: ScalabilityTransaction) => void = () => {},
    frameCapAutomatic = false,
  ) {
    this.submit = submit;
    this.start = { render: normalizeRenderSettings(render), frameCap: normalizeFrameCap(frameCap) };
    this.startCapAutomatic = frameCapAutomatic;
    this.scene = structuredClone(scene);
    this.quality = new RenderingQualitySession(this.start.render, scene.shadowOverrides);
  }
  /**
   * The session's overrides. `shadows` holds both kinds: the project's shadow fields (`SHADOW_PROJECT_FIELDS`), kept
   * with the other project-owned overrides, and the device's, kept with the quality groups; readers split them again
   * with `splitShadowOverrides`.
   */
  get overrides(): RenderSettingsPatch {
    const { shadows, ...quality } = this.quality.overrides;
    const projectShadows = this.visualOverrides.shadows;
    const allShadows = projectShadows || shadows ? { ...structuredClone(projectShadows), ...structuredClone(shadows) } : undefined;
    return { ...structuredClone(this.visualOverrides), ...(allShadows ? { shadows: allShadows } : {}),
      ...(Object.keys(quality).length ? { quality: structuredClone(quality) } : {}) };
  }
  get requested(): RuntimeRenderingSettings {
    const { shadows, ...quality } = this.quality.effective();
    const inherited = mergeRenderSettings(this.start.render, {
      cel: normalizeCelShadingOverrides(this.scene.celShading),
      pixelArt: normalizePixelArtOverrides(this.scene.pixelArt),
      water: normalizeWaterOverrides(this.scene.water),
      environmentLighting: normalizeEnvironmentLightingOverrides(this.scene.environmentLighting),
      effects: normalizeRenderEffectsOverrides(this.scene.effectsOverrides),
    });
    const render = mergeRenderSettings(inherited, this.visualOverrides);
    // A session value of a project shadow field wins over the Scene's, as the Scene's wins over the project's.
    return { render: { ...render, cel: normalizeCelShadingSettings(render.cel), pixelArt: normalizePixelArtSettings(render.pixelArt), shadows: { ...shadows, ...this.visualOverrides.shadows }, quality },
      frameCap: this.frameCapOverride ?? this.start.frameCap };
  }
  snapshot(): ScalabilitySnapshot {
    return structuredClone({ requested: this.requested, effective: this.effective,
      appliedRevision: this.appliedRevision, result: this.result });
  }
  transaction(): ScalabilityTransaction {
    return { revision: this.revision, settings: this.requested, overrides: this.overrides, clamped: this.clamped };
  }
  /** Scene inheritance changes; session overrides keep their declared scope. */
  setScene(scene: ScalabilitySceneDefaults): void {
    const before = this.requested;
    this.scene = structuredClone(scene);
    this.quality.scene = scene.shadowOverrides ?? {};
    this.publish(before, "Scene rendering defaults changed.", this.overrides, false, true);
  }
  request(request: ScalabilityRequest): ScalabilityResult {
    if (!record(request)) return this.rejected("failed", "A scalability request must be an object.");
    const before = this.requested;
    const previousOverrides = this.overrides;
    if (request.kind === "preset") {
      if (!isQualityLevel(request.preset) || (request.group !== undefined && !QUALITY_GROUPS.includes(request.group)))
        return this.rejected("unsupported", "Unknown quality preset or group.");
      this.quality.overrides = { ...this.quality.overrides, ...qualityPresetPatch(request.preset, request.group) };
    } else if (request.kind === "reset") {
      if (request.group !== undefined && !QUALITY_GROUPS.includes(request.group)) return this.rejected("unsupported", "Unknown quality group.");
      if (request.group) {
        this.quality.overrides = { ...this.quality.overrides };
        delete this.quality.overrides[request.group];
      } else {
        this.visualOverrides = {};
        this.quality.overrides = {};
        this.frameCapOverride = undefined;
      }
    } else if (request.kind === "patch") {
      const error = validatePatch(request.render ?? {}, before.render);
      if (error) return this.rejected("failed", error);
      // 0 follows the display's refresh rate (`PLAY_FRAME_CAP_DISPLAY`).
      if (request.frameCap !== undefined && (typeof request.frameCap !== "number" || !Number.isFinite(request.frameCap) || request.frameCap < 0))
        return this.rejected("failed", "Frame cap must be 0 (the display's refresh rate) or a finite number of frames per second.");
      const patch = request.render ?? {};
      const normalized = normalizeRenderSettings(mergeRenderSettings(before.render, patch));
      const selected = selectedFields(patch as Record<string, unknown>, normalized as unknown as Record<string, unknown>) as RenderSettingsPatch;
      const { quality, shadows: allShadows, ...visual } = selected;
      // The project's shadow fields are session overrides of the project's values, as Anti-Aliasing Method is: a
      // quality preset or group reset leaves them, and they never mark the Shadows level Custom.
      const { project: projectShadows, scalability: shadows } = splitShadowOverrides(allShadows as ShadowOverrides | undefined);
      this.visualOverrides = mergeRenderSettings(this.visualOverrides,
        Object.keys(projectShadows).length ? { ...visual, shadows: projectShadows } : visual);
      const qualityPatch: QualityOverrides = { ...quality, ...(Object.keys(shadows).length ? { shadows } : {}) };
      for (const group of QUALITY_GROUPS) if (qualityPatch[group])
        Object.assign(this.quality.overrides, qualitySettingPatch(group, { ...this.quality.overrides[group], ...qualityPatch[group] }));
      if (request.frameCap !== undefined) this.frameCapOverride = request.frameCap;
      const clamped = !same(selected, patch);
      return this.publish(before, clamped ? "Values were clamped; waiting for the renderer." : "Waiting for the renderer.", previousOverrides, clamped);
    } else return this.rejected("unsupported", "Unknown scalability request.");
    return this.publish(before, "Waiting for the renderer.", previousOverrides);
  }
  /** Whether the frame cap in force is the one Automatic gave this device: no session override replaces it. */
  get frameCapAutomatic(): boolean {
    return this.startCapAutomatic && this.frameCapOverride === undefined;
  }
  /** `framecap reset`: drop the session's frame cap, so the one the session started with applies again. */
  resetFrameCap(): void {
    if (this.frameCapOverride === undefined) return;
    const before = this.requested;
    const previous = this.overrides;
    this.frameCapOverride = undefined;
    this.publish(before, "Waiting for the renderer.", previous);
  }
  /**
   * Console parsing stays here; graph nodes call request() directly. `quality geometry occlusion on|off` overrides the
   * project's Occlusion Culling for the session; `quality reset` (and `quality geometry reset`) drops that override, and
   * `quality reset` also the Anti-Aliasing Method's (`antialiasing method`), so a reset returns what the console set.
   */
  executeQuality(group?: QualityGroup, choice?: string, value?: string): { success: boolean; output: string } {
    const before = this.requested;
    const previous = this.overrides;
    if (group === "geometry" && choice === "occlusion") {
      const occlusionCulling = value === undefined ? undefined : parseOnOff(value);
      if (occlusionCulling === undefined) return { success: false, output: onOffRefusal("quality geometry occlusion", value) };
      this.visualOverrides = { ...this.visualOverrides, occlusionCulling };
      this.publish(before, "Waiting for the renderer.", previous);
      return { success: true, output: `quality geometry occlusion ${this.requested.render.occlusionCulling !== false ? "on" : "off"}` };
    }
    const response = this.quality.execute(group, choice, value);
    if (response.success && choice === "reset" && (group === undefined || group === "geometry")) {
      const rest = { ...this.visualOverrides };
      delete rest.occlusionCulling;
      if (group === undefined) delete rest.antiAliasing;
      this.visualOverrides = rest;
    }
    if (response.success) this.publish(before, "Waiting for the renderer.", previous);
    return response;
  }
  /**
   * `antialiasing method [msaa|fxaa|off|reset]`: the session's Anti-Aliasing Method, over the project's; `reset` returns
   * to the project's. Bare, it prints the method the session requests.
   */
  executeAntiAliasingMethod(value?: string): { success: boolean; output: string } {
    if (value !== undefined) {
      const lower = value.toLowerCase();
      if (lower !== "reset" && !isAntiAliasingMethod(lower)) return { success: false, output: "Anti-aliasing method must be msaa, fxaa, off or reset" };
      const before = this.requested;
      const previous = this.overrides;
      const rest = { ...this.visualOverrides };
      delete rest.antiAliasing;
      this.visualOverrides = lower === "reset" ? rest : { ...rest, antiAliasing: { method: lower as typeof ANTI_ALIASING_METHODS[number] } };
      this.publish(before, "Waiting for the renderer.", previous);
    }
    return { success: true, output: `antialiasing method ${this.requested.render.antiAliasing?.method ?? "msaa"}` };
  }
  /** `waterstyle [style|reset]`: the session's Water Style, over the project's and the Scene's; bare, a query. */
  executeWaterStyle(value?: string): { success: boolean; output: string } {
    if (value !== undefined) {
      const style = WATER_STYLE_IDS.find((id) => id.toLowerCase() === value.toLowerCase());
      if (!style && value.toLowerCase() !== "reset") return { success: false, output: `Water style must be ${WATER_STYLE_IDS.join(", ")} or reset` };
      const before = this.requested, previous = this.overrides, rest = { ...this.visualOverrides };
      delete rest.water;
      this.visualOverrides = style ? { ...rest, water: { style } } : rest;
      this.publish(before, "Waiting for the renderer.", previous);
    }
    return { success: true, output: `waterstyle ${this.requested.render.water?.style}` };
  }
  /** Ignore stale asynchronous completions and duplicates; only ready frames advance effective values. */
  acknowledge(ack: ScalabilityAcknowledgement): boolean {
    if (ack.revision !== this.revision || same(this.result, { revision: ack.revision, status: ack.status, message: ack.message }) && same(this.effective, ack.effective ?? this.effective)) return false;
    if (ack.effective && (ack.status === "applied" || ack.status === "clamped")) {
      this.effective = structuredClone(ack.effective);
      this.appliedRevision = ack.revision;
      this.clamped = false;
    }
    this.result = { revision: ack.revision, status: ack.status, message: ack.message };
    return true;
  }
  private rejected(status: ScalabilityStatus, message: string): ScalabilityResult {
    return { revision: this.revision, status, message };
  }
  private publish(before: RuntimeRenderingSettings, message: string, previousOverrides = this.overrides, clamped = false, force = false): ScalabilityResult {
    if (!force && same(before, this.requested) && same(previousOverrides, this.overrides))
      return clamped ? { ...this.result, status: "clamped", message: "Values were clamped to the existing request." } : { ...this.result };
    this.clamped ||= clamped;
    this.result = { revision: ++this.revision, status: "rebuildPending", message };
    this.submit(this.transaction());
    return { ...this.result };
  }
}
