import {
  QUALITY_LEVELS,
  RENDER_EFFECTS_LIMITS,
  RENDER_QUALITY_PROFILES,
  resolveRenderEffectsSettings,
  type PostProcessingEffectField,
  type RenderEffectsOverrides,
  type RenderEffectsSettings,
} from "@haptic/core";
import { Fragment, type ReactNode } from "react";
import { ColorField, NumberField, type PropertyRow } from "@haptic/editor-kit";
import { Switch } from "@haptic/ui/components/switch";
import { FieldGroup, FieldLegend, FieldSet } from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { settingOverrideRow, type SettingControl } from "../lib/override-row";
import { EffectRow } from "./render-effects-rows";
import { readEffect, withEffect, withoutEffect, type EffectsChange, type EffectsPath, type EffectsScope } from "./render-effects-scope";

type Limits = readonly [number, number];

/**
 * One Post-Processing row. Project Settings and a Scene's overrides render
 * the same table, and the Scene Inspector's filter reads its labels and
 * hints, so a row added here appears everywhere at once.
 */
type EffectRowSpec = {
  path: EffectsPath;
  /** Id suffix after `project-effects-` or `scene-effects-`. */
  suffix: string;
  label: string;
  /** The label's tooltip and the control's screen-reader description. */
  hint?: string;
  control: SettingControl | { kind: "lut" };
  /** Further changes a value brings with it, in the same edit. */
  also?: (value: unknown, effects: RenderEffectsSettings) => EffectsChange[];
  /** Shown only while this switch is on. */
  shownWhen?: EffectsPath;
  /** Indented under the switch that shows it. */
  dependent?: boolean;
  /** Applies in the Scene Linear Color Pipeline only, so it is disabled in Display Space. */
  sceneLinear?: boolean;
  /** Softens the frame, so it never applies under Upscaling Pixelated. */
  smooths?: boolean;
};

const PIPELINE_LABELS = { displaySpace: "Display Space", sceneLinear: "Scene Linear" } as const;
const TONE_MAPPING_LABELS = { none: "None", standard: "Standard", aces: "ACES", neutral: "Neutral" } as const;
const SPATIAL_SCALE_HINT = "Multiplies Post-Processing Resolution Scale, with a quarter-resolution minimum.";

const QUALITY_NAMES = { low: "Low", medium: "Medium", high: "High", ultra: "Ultra" } as const;
/** Where an effect runs: from the lowest quality level whose Post-Processing allows it. */
function allowedByQuality(field: PostProcessingEffectField): string {
  const level = QUALITY_LEVELS.find((entry) => RENDER_QUALITY_PROFILES[entry].postprocessing[field]) ?? "ultra";
  return `Runs where Post-Processing quality allows it (${QUALITY_NAMES[level]} and above by default)`;
}

const number = (limits: Limits, step: number) => ({ kind: "number" as const, limits, step });
/** A size or count of a render target or sampling loop. */
const structural = (limits: Limits, step: number) => ({ ...number(limits, step), rebuilds: true });
const TOGGLE = { kind: "toggle" } as const;
const L = RENDER_EFFECTS_LIMITS;

/** The rows in display order, in groups; a group with a legend is its own fieldset. */
const EFFECT_GROUPS: ReadonlyArray<{ legend?: string; rows: readonly EffectRowSpec[] }> = [
  { rows: [
    { path: ["ambientOcclusion", "enabled"], suffix: "ambient-occlusion", label: "Ambient Occlusion", control: TOGGLE,
      hint: `Darkens creases and contact points between visible PBR surfaces. ${allowedByQuality("ambientOcclusion")}.` },
    { path: ["ambientOcclusion", "radius"], suffix: "occlusion-radius", label: "Occlusion Radius", control: number(L.ambientOcclusionRadius, 0.5),
      shownWhen: ["ambientOcclusion", "enabled"], hint: "Distance searched around each surface point, in world units." },
    { path: ["ambientOcclusion", "strength"], suffix: "occlusion-strength", label: "Occlusion Strength", control: number(L.ambientOcclusionStrength, 0.01),
      shownWhen: ["ambientOcclusion", "enabled"] },
    { path: ["ambientOcclusion", "maxDistance"], suffix: "occlusion-distance", label: "Occlusion Distance", control: number(L.ambientOcclusionDistance, 1),
      shownWhen: ["ambientOcclusion", "enabled"], hint: "Occlusion fades out toward this distance from the camera, in world units." },
    { path: ["ambientOcclusion", "resolutionScale"], suffix: "occlusion-scale", label: "Occlusion Resolution Scale", control: structural(L.spatialResolutionScale, 0.25),
      shownWhen: ["ambientOcclusion", "enabled"], hint: SPATIAL_SCALE_HINT },
    { path: ["ambientOcclusion", "samples"], suffix: "occlusion-samples", label: "Occlusion Samples", control: structural(L.ambientOcclusionSamples, 1),
      shownWhen: ["ambientOcclusion", "enabled"] },
    { path: ["reflections", "enabled"], suffix: "reflections", label: "Real-Time Reflections", control: TOGGLE,
      hint: `Reflects visible scene objects on lit metal and smooth surfaces, in PBR and CEL. ${allowedByQuality("reflections")}.` },
    { path: ["reflections", "resolutionScale"], suffix: "reflection-scale", label: "Reflection Resolution Scale", control: structural(L.spatialResolutionScale, 0.25),
      shownWhen: ["reflections", "enabled"] },
    { path: ["reflections", "maxSteps"], suffix: "reflection-steps", label: "Reflection Steps", control: structural(L.reflectionSteps, 1), shownWhen: ["reflections", "enabled"] },
    { path: ["reflections", "maxDistance"], suffix: "reflection-distance", label: "Reflection Distance", control: number(L.reflectionDistance, 1), shownWhen: ["reflections", "enabled"] },
    { path: ["reflections", "thickness"], suffix: "reflection-thickness", label: "Reflection Thickness", control: number(L.reflectionThickness, 0.1), shownWhen: ["reflections", "enabled"] },
    { path: ["reflections", "strength"], suffix: "reflection-strength", label: "Reflection Strength", control: number(L.reflectionStrength, 0.01), shownWhen: ["reflections", "enabled"] },
  ] },
  { legend: "Volumetric Fog", rows: [
    { path: ["volumetricLighting", "enabled"], suffix: "volumetric", label: "Scene-Wide Fog", control: TOGGLE,
      hint: `Fog lit by directional, point and spot lights; enable light shadows for occluded beams. ${allowedByQuality("volumetricLighting")}; Fog Volumes always render and share the controls below.` },
    { path: ["volumetricLighting", "density"], suffix: "volumetric-density", label: "Scene-Wide Fog Density", control: number(L.volumetricDensity, 0.00001),
      shownWhen: ["volumetricLighting", "enabled"], hint: "Fog thickness per world unit at and below Fog Height. Zero removes scene-wide haze; Fog Volumes still contribute." },
    { path: ["volumetricLighting", "height"], suffix: "volumetric-height", label: "Fog Height", control: number(L.volumetricHeight, 0.5),
      shownWhen: ["volumetricLighting", "enabled"], hint: "World height below which scene-wide fog is at full density." },
    { path: ["volumetricLighting", "heightFalloff"], suffix: "volumetric-height-falloff", label: "Fog Height Falloff", control: number(L.volumetricHeightFalloff, 0.0001),
      shownWhen: ["volumetricLighting", "enabled"], hint: "How fast fog thins above Fog Height, per world unit. Zero keeps it the same at every height." },
    { path: ["volumetricLighting", "intensity"], suffix: "volumetric-intensity", label: "Volumetric Intensity", control: number(L.volumetricIntensity, 0.01),
      hint: "Brightness of scattered light. Zero removes light beams but keeps fog darkening." },
    { path: ["volumetricLighting", "maxDistance"], suffix: "volumetric-distance", label: "Volumetric Distance", control: number(L.volumetricDistance, 1),
      hint: "How far from the camera scene-wide fog is sampled; Fog Volumes always reach the nearest surface." },
    { path: ["volumetricLighting", "anisotropy"], suffix: "volumetric-anisotropy", label: "Scattering Anisotropy", control: number(L.volumetricAnisotropy, 0.01),
      hint: "Zero scatters evenly. Positive values strengthen beams when looking toward a light; negative values favor the opposite view." },
    { path: ["volumetricLighting", "resolutionScale"], suffix: "volumetric-scale", label: "Volumetric Resolution Scale", control: structural(L.spatialResolutionScale, 0.25),
      hint: SPATIAL_SCALE_HINT },
    { path: ["volumetricLighting", "steps"], suffix: "volumetric-steps", label: "Volumetric Steps", control: structural(L.volumetricSteps, 1) },
    { path: ["volumetricLighting", "maxLights"], suffix: "volumetric-lights", label: "Volumetric Light Limit", control: structural(L.volumetricLights, 1),
      hint: "Hemispheric fill and area lights never contribute." },
  ] },
  { rows: [
    { path: ["colorPipeline", "mode"], suffix: "pipeline", label: "Color Pipeline",
      hint: "Scene Linear renders PBR in HDR, then applies tone mapping, exposure and contrast. CEL stays in display space.",
      // Scene Linear without tone mapping clips its highlights: switching to it picks Neutral.
      control: { kind: "select", options: PIPELINE_LABELS },
      also: (mode, effects) => (mode === "sceneLinear" && effects.toneMapping === "none" ? [[["toneMapping"], "neutral"]] : []) },
    { path: ["toneMapping"], suffix: "tone-mapping", label: "Tone Mapping", control: { kind: "select", options: TONE_MAPPING_LABELS }, sceneLinear: true,
      hint: "Applies in the Scene Linear display stage only." },
    { path: ["exposure"], suffix: "exposure", label: "Exposure", control: number(L.exposure, 0.01), sceneLinear: true,
      hint: "Scene Linear brightness multiplier before tone mapping." },
    { path: ["contrast"], suffix: "contrast", label: "Contrast", control: number(L.contrast, 0.01), sceneLinear: true,
      hint: "Scene Linear contrast curve strength." },
    { path: ["whiteBalance", "enabled"], suffix: "white-balance", label: "White Balance", control: TOGGLE, sceneLinear: true,
      hint: "Scene Linear correction for the color of the scene lighting." },
    { path: ["whiteBalance", "temperature"], suffix: "white-balance-temperature", label: "Temperature (K)", control: number(L.whiteBalanceTemperature, 50),
      shownWhen: ["whiteBalance", "enabled"], dependent: true, sceneLinear: true, hint: "Illuminant to neutralize. Low values cool warm light; 6500 is neutral." },
    { path: ["whiteBalance", "tint"], suffix: "white-balance-tint", label: "Tint", control: number(L.whiteBalanceTint, 1),
      shownWhen: ["whiteBalance", "enabled"], dependent: true, sceneLinear: true, hint: "Positive shifts toward magenta, negative toward green." },
    { path: ["bloom", "enabled"], suffix: "bloom", label: "Bloom", control: TOGGLE },
    { path: ["bloom", "threshold"], suffix: "bloom-threshold", label: "Bloom Threshold", control: number(L.bloomThreshold, 0.01), shownWhen: ["bloom", "enabled"], dependent: true },
    { path: ["bloom", "weight"], suffix: "bloom-weight", label: "Bloom Weight", control: number(L.bloomWeight, 0.01), shownWhen: ["bloom", "enabled"], dependent: true },
    { path: ["bloom", "kernel"], suffix: "bloom-kernel", label: "Bloom Kernel", control: structural(L.bloomKernel, 1), shownWhen: ["bloom", "enabled"], dependent: true },
    { path: ["bloom", "scale"], suffix: "bloom-scale", label: "Bloom Scale", control: structural(L.bloomScale, 0.05), shownWhen: ["bloom", "enabled"], dependent: true,
      hint: "Bloom target size relative to the post-processing resolution." },
    { path: ["vignette", "enabled"], suffix: "vignette", label: "Vignette", control: TOGGLE, hint: "Applies in every Color Pipeline mode." },
    { path: ["vignette", "weight"], suffix: "vignette-weight", label: "Vignette Weight", control: number(L.vignetteWeight, 0.01), shownWhen: ["vignette", "enabled"], dependent: true },
    { path: ["vignette", "color"], suffix: "vignette-color", label: "Vignette Color", control: { kind: "color" }, shownWhen: ["vignette", "enabled"], dependent: true },
    { path: ["colorGrading", "enabled"], suffix: "color-grading", label: "Color Grading", control: TOGGLE,
      hint: "Remaps final colors through a lookup table, in every Color Pipeline mode." },
    { path: ["colorGrading", "lutTextureGuid"], suffix: "lut", label: "LUT Texture", control: { kind: "lut" }, shownWhen: ["colorGrading", "enabled"], dependent: true,
      hint: "A horizontal strip of square slices, such as 256×16 or 1024×32. Set the Texture's Usage to Color Grading LUT so it stays uncompressed." },
    { path: ["upscaling", "enabled"], suffix: "upscaling", label: "FSR Upscaling", control: TOGGLE, smooths: true,
      hint: "Renders the scene and its effects at a lower resolution, then upscales and sharpens with AMD FSR 1." },
    { path: ["upscaling", "renderScale"], suffix: "upscaling-scale", label: "Render Scale", control: structural(L.upscalingRenderScale, 0.01),
      shownWhen: ["upscaling", "enabled"], dependent: true, hint: "Fraction of the output width and height rendered. 1 disables upscaling." },
    { path: ["upscaling", "sharpness"], suffix: "upscaling-sharpness", label: "Sharpness", control: number(L.upscalingSharpness, 0.05),
      shownWhen: ["upscaling", "enabled"], dependent: true, hint: "Sharpening reduction in stops. 0 is the sharpest." },
  ] },
];

/** What the Scene Inspector's property filter finds a row by: its label, hint and options. */
const rowSearchText = (row: EffectRowSpec): string =>
  [row.label, row.hint ?? "", ...(row.control.kind === "select" ? Object.values(row.control.options) : [])].filter(Boolean).join(" ");

/** Every row's search text and legend, for the Scene Inspector's property filter. */
export const RENDER_EFFECTS_SEARCH_TEXT = EFFECT_GROUPS.flatMap((group) => [group.legend ?? "", ...group.rows.map(rowSearchText)]).filter(Boolean).join(" ");

/**
 * The rows `filter` finds, by suffix, each with the switch that shows it (a setting of an effect that is off is found at
 * its switch) and, for one that only Scene Linear reads, with the Color Pipeline that enables it.
 */
function filteredRows(filter: (text: string) => boolean): ReadonlySet<string> {
  const rows = EFFECT_GROUPS.flatMap((group) => (group.legend && filter(group.legend) ? group.rows : group.rows.filter((row) => filter(rowSearchText(row)))));
  const switches = new Set(rows.flatMap((row) => [...(row.shownWhen ? [row.shownWhen.join(".")] : []), ...(row.sceneLinear ? ["colorPipeline.mode"] : [])]));
  return new Set([
    ...rows.map((row) => row.suffix),
    ...EFFECT_GROUPS.flatMap((group) => group.rows.filter((row) => switches.has(row.path.join("."))).map((row) => row.suffix)),
  ]);
}

const isShown = (spec: EffectRowSpec, effects: RenderEffectsSettings) => !spec.shownWhen || readEffect(effects, spec.shownWhen) === true;
const isIdle = (spec: EffectRowSpec, effects: RenderEffectsSettings) => spec.sceneLinear === true && effects.colorPipeline.mode !== "sceneLinear";
/** Live state: a row that softens the frame stays off under Upscaling Pixelated, and while the world draws as Pixel Art. */
const idleNote = (spec: EffectRowSpec, pixelated: boolean, pixelArt = false) => !spec.smooths ? undefined
  : pixelArt ? "Pixel Art is on: FSR Upscaling stays off." : pixelated ? "Upscaling is Pixelated: FSR Upscaling stays off." : undefined;

type Props = {
  scope: EffectsScope;
  /** The project's Upscaling is Pixelated (`pixelatedUpscaling`): rows that soften the frame say they stay off. */
  pixelated?: boolean;
  /** The project draws Pixel Art: the same rows say so. */
  pixelArt?: boolean;
  hideTitle?: boolean;
  /** Texture picker control for the grading LUT, owned by the host. */
  lutControl?: (control: { id: string; disabled: boolean; describedBy?: string }) => ReactNode;
};

/** The project's Post-Processing (Project Settings → Rendering). */
export function RenderEffectsFields({ scope, hideTitle = false, pixelated = false, pixelArt = false, lutControl }: Props) {
  const value = scope.value;
  const row = (spec: EffectRowSpec) => {
    if (!isShown(spec, value)) return null;
    const current = readEffect(value, spec.path);
    const control = spec.control;
    const write = (next: unknown) => scope.set([spec.path, next], ...(spec.also?.(next, value) ?? []));
    return (
      <EffectRow key={spec.suffix} scope={scope} path={spec.path} suffix={spec.suffix} label={spec.label} hint={spec.hint}
        toggle={control.kind === "toggle"} dependent={spec.dependent} disabled={isIdle(spec, value)}
        note={idleNote(spec, pixelated, pixelArt)} write={write}>
        {(field) => {
          switch (control.kind) {
            case "toggle":
              return <Switch id={field.id} aria-describedby={field.describedBy} data-testid={field.id} checked={current === true}
                disabled={field.disabled} onCheckedChange={(checked) => write(checked === true)} />;
            case "number":
              return <NumberField id={field.id} aria-describedby={field.describedBy} data-testid={field.id} value={Number(current)}
                min={control.limits[0]} max={control.limits[1]} step={control.step} disabled={field.disabled}
                onChange={write} />;
            case "select":
              return (
                <Select value={String(current)} disabled={field.disabled}
                  onValueChange={(next) => {
                    if (next !== null && next in control.options) write(next);
                  }}>
                  <SelectTrigger id={field.id} aria-describedby={field.describedBy} data-testid={field.id}>
                    <SelectValue>{control.options[String(current)]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent><SelectGroup>
                    {Object.entries(control.options).map(([option, label]) => <SelectItem key={option} value={option}>{label}</SelectItem>)}
                  </SelectGroup></SelectContent>
                </Select>
              );
            case "color":
              return <ColorField id={field.id} data-testid={field.id} value={current as [number, number, number]} disabled={field.disabled}
                onChange={write} />;
            case "lut":
              return lutControl?.(field) ?? null;
          }
        }}
      </EffectRow>
    );
  };
  return (
    <FieldSet data-testid="project-render-effects">
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>Post-Processing</FieldLegend>
      <FieldGroup className="gap-2">
        {EFFECT_GROUPS.map((group, index) => group.legend ? (
          <FieldSet key={group.legend} className="gap-2">
            <FieldLegend>{group.legend}</FieldLegend>
            <FieldGroup className="gap-2">{group.rows.map(row)}</FieldGroup>
          </FieldSet>
        ) : <Fragment key={index}>{group.rows.map(row)}</Fragment>)}
      </FieldGroup>
    </FieldSet>
  );
}

/** What the host adds to the LUT Texture row: its picker and the picked Texture's name. */
export type LutRowParts = (guid: string | null) => Pick<Extract<PropertyRow, { kind: "asset" }>, "onPick" | "displayLabel" | "displayType" | "visual">;

/** A Scene's Post-Processing over the project's, in the groups Project Settings shows. */
export function renderEffectOverrideGroups({ project, overrides, pixelated, pixelArt = false, lut, filter, onChange }: {
  project: RenderEffectsSettings;
  overrides: RenderEffectsOverrides;
  pixelated: boolean;
  /** The Scene draws Pixel Art, by the project's setting or its own. */
  pixelArt?: boolean;
  lut: LutRowParts;
  /** Keeps only the rows whose text it accepts, with the switches that show them; absent, every row. */
  filter?: (text: string) => boolean;
  onChange: (overrides: RenderEffectsOverrides) => void;
}): Array<{ title?: string; rows: PropertyRow[] }> {
  const effective = resolveRenderEffectsSettings(project, overrides);
  const rowsFound = filter && filteredRows(filter);
  // Words of two rows together find the section but no row: then it shows whole.
  const found = rowsFound?.size ? rowsFound : undefined;
  return EFFECT_GROUPS.map(({ legend, rows }) => ({
    title: legend,
    rows: rows.filter((spec) => isShown(spec, effective) && (!found || found.has(spec.suffix))).map((spec): PropertyRow => {
      const { path, control } = spec;
      const id = `scene-effects-${spec.suffix}`;
      const value = readEffect(effective, path);
      const inherited = readEffect(project, path);
      const overridden = readEffect(overrides, path) !== undefined;
      const write = (next: unknown) => onChange([[path, next] as const, ...(spec.also?.(next, effective) ?? [])]
        .reduce((edited, [changed, entry]) => withEffect(edited, changed, entry), overrides));
      const reset = () => onChange(withoutEffect(overrides, path));
      if (control.kind === "lut") {
        const guid = typeof value === "string" ? value : null;
        return {
          id, kind: "asset", label: spec.label, verbatimLabel: true, description: spec.hint, value: guid, defaultValue: typeof inherited === "string" ? inherited : null,
          placeholder: "None", assetTypes: ["Texture"], inherits: true, overridden, onReset: reset, onChange: write, ...lut(guid),
        };
      }
      return settingOverrideRow({
        id, label: spec.label, hint: spec.hint, status: idleNote(spec, pixelated, pixelArt), disabled: isIdle(spec, effective), control, value, inherited, overridden, write, reset,
      });
    }),
  })).filter(({ rows }) => rows.length > 0);
}
