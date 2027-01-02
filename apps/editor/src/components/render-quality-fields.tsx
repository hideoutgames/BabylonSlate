import {
  QUALITY_GROUP_LABELS,
  QUALITY_GROUPS,
  QUALITY_LEVELS,
  DEFAULT_QUALITY_LEVEL,
  overallQualityLabel,
  qualityGroupLabel,
  qualityPresetPatch,
  resolveRenderingQuality,
  applyScalabilityPatch,
  qualitySettingPatch,
  QUALITY_TARGET_LABELS,
  LOD_DISTANCE_SCALE_MAX,
  LOD_DISTANCE_SCALE_MIN,
  WATER_CONTACT_RESOLUTION_MAX,
  WATER_CONTACT_RESOLUTION_MIN,
  WATER_FFT_CASCADES_MAX,
  WATER_FFT_CASCADES_MIN,
  WATER_FFT_SIZES,
  WATER_MESH_DENSITY_MAX,
  WATER_MESH_DENSITY_MIN,
  WATER_REFLECTION_MODES,
  WATER_REFLECTION_STEPS_MAX,
  WATER_REFLECTION_STEPS_MIN,
  ANTI_ALIASING_QUALITIES,
  DEFAULT_ANTI_ALIASING_METHOD,
  isAntiAliasingQuality,
  isQualityLevel,
  type AntiAliasingMethod,
  type AntiAliasingQuality,
  WATER_SHADING_DETAILS,
  WATER_TARGET_SCALE_MAX,
  WATER_TARGET_SCALE_MIN,
  resolveLocalLightBudget,
  type ScalabilitySettings,
  type QualityGroup,
  type QualityLevel,
  type RenderingQuality,
  type WaterReflectionMode,
  type WaterShadingDetail,
  MIRROR_REFLECTS,
  type MirrorReflects,
  type PostProcessingEffectField,
  EFFECT_DETAILS,
  isEffectDetail,
  type EffectDetail,
  type PostProcessingDetailField,
  PIXEL_ART_SAMPLES,
} from "@haptic/core";
import { LabelHint, NumberField } from "@haptic/editor-kit";
import {
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
  FieldGroup,
} from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { Switch } from "@haptic/ui/components/switch";
import { settingReset, withoutQualityGroups, type SettingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

/** Each runs only when the project's Effects also enable it. */
const postProcessingEffects: { field: PostProcessingEffectField; label: string; hint: string }[] = [
  { field: "ambientOcclusion", label: "Allow Ambient Occlusion", hint: "Runs the project's Ambient Occlusion when it is enabled." },
  { field: "reflections", label: "Allow Reflections", hint: "Runs the project's screen-space Reflections when they are enabled." },
  { field: "volumetricLighting", label: "Allow Volumetric Lighting", hint: "Runs the project's scene-wide Volumetric Lighting when it is enabled. Fog Volumes always render." },
];
/** How much of each effect's authored work the tier runs. */
const postProcessingDetails: { field: PostProcessingDetailField; id: string; label: string; hint: string }[] = [
  {
    field: "ambientOcclusionDetail", id: "ambient-occlusion-detail", label: "Ambient Occlusion Detail",
    hint: "Reduced takes two thirds of the project's Samples and blurs once.",
  },
  {
    field: "volumetricDetail", id: "volumetric-detail", label: "Volumetric Detail",
    hint: "Reduced takes half the project's Steps at half its Resolution Scale.",
  },
];
const effectDetailLabels: Record<EffectDetail, string> = { full: "Full", reduced: "Reduced" };
const antiAliasingQualityLabels: Record<AntiAliasingQuality, string> = { low: "Low", medium: "Medium", high: "High" };
const antiAliasingMethodLabels: Record<AntiAliasingMethod, string> = { msaa: "MSAA", fxaa: "FXAA", off: "Off" };
const mirrorLabels: Record<MirrorReflects, string> = {
  everything: "Everything",
  movingActors: "Moving Actors",
  environment: "Environment",
};
const reflectionLabels: Record<WaterReflectionMode, string> = {
  sky: "Sky Only",
  screenSpace: "Screen Space",
  planar: "Planar",
};

/** Scalability presets and quality fields: this device's (Engine Settings → Scalability) or a project's for its packages. */
export function RenderQualityFields({
  settings,
  onChange,
  groupReset,
  pixelated = false,
  pixelArt = false,
  antiAliasingMethod = DEFAULT_ANTI_ALIASING_METHOD,
  hideTitle = false,
}: {
  settings: ScalabilitySettings;
  /** `groups`: those the edit is about. */
  onChange: (settings: ScalabilitySettings, groups: readonly QualityGroup[]) => void;
  /**
   * The Reset of a group, or of all of them, where groups are set whole: every row of the group has it. Without, a field
   * goes back to its group's level, and a level to the one every device starts at.
   */
  groupReset?: (group?: QualityGroup) => SettingReset;
  /** The open project's Upscaling is Pixelated, which overrides Resolution Scale. */
  pixelated?: boolean;
  /** The open project draws Pixel Art, whose picture has a size of its own. */
  pixelArt?: boolean;
  /** The open project's Anti-Aliasing Method: only MSAA has qualities to choose between. */
  antiAliasingMethod?: AntiAliasingMethod;
  hideTitle?: boolean;
}) {
  const effective = resolveRenderingQuality(settings);
  const apply = (level: QualityLevel, group?: QualityGroup) => {
    onChange(
      applyScalabilityPatch(settings, qualityPresetPatch(level, group)),
      group ? [group] : QUALITY_GROUPS,
    );
  };
  const edit = <G extends QualityGroup>(
    group: G,
    patch: Parameters<typeof qualitySettingPatch<G>>[1],
  ) =>
    onChange(
      applyScalabilityPatch(settings, qualitySettingPatch(group, patch)),
      [group],
    );
  // An edit taken back with Escape leaves a group following: no draft on the way makes it the project's.
  const commitOnEnd = groupReset !== undefined;
  const displayLabel = (value: string) =>
    value[0]!.toUpperCase() + value.slice(1);
  const overall = overallQualityLabel(effective);
  /** A quality level goes back to the one every device starts at, which the group then follows. */
  const restoreLevel = (group: QualityGroup, level: QualityLevel) => {
    if (level === DEFAULT_QUALITY_LEVEL) onChange(withoutQualityGroups(settings, [group]), [group]);
    else apply(level, group);
  };
  const levelReset = (group?: QualityGroup): SettingReset => {
    const groups = group ? [group] : QUALITY_GROUPS;
    return groupReset?.(group) ?? {
      changed: (group ? qualityGroupLabel(effective, group) : overall) !== DEFAULT_QUALITY_LEVEL,
      restore: () => onChange(withoutQualityGroups(settings, groups), groups),
    };
  };
  /** A field goes back to its group's level, and the group with it once its last changed field is back. */
  const fieldReset = <G extends Exclude<QualityGroup, "shadows">>(group: G, key: keyof RenderingQuality[G]): SettingReset => {
    if (groupReset) return groupReset(group);
    const level = effective[group].profile ?? DEFAULT_QUALITY_LEVEL;
    const expected = qualityPresetPatch(level, group)[group] as unknown as Record<PropertyKey, unknown>;
    const own = effective[group] as unknown as Record<PropertyKey, unknown>;
    return settingReset(own[key], expected[key], (value) => {
      if (Object.keys(expected).every((field) => field === key || field === "preset" || own[field] === expected[field])) restoreLevel(group, level);
      else edit(group, { [key]: value } as Parameters<typeof qualitySettingPatch<G>>[1]);
    });
  };
  const water = effective.water;
  // Refraction and Screen Space reflections (also Planar's fallback) share one scene copy.
  const sceneCopy = water.refraction || water.reflections !== "sky";
  return (
    <FieldSet>
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>Scalability</FieldLegend>
      <FieldGroup className="gap-2">
        <h4 className="settings-group-heading">Presets</h4>
        {([undefined, ...QUALITY_GROUPS] as (QualityGroup | undefined)[]).map(
          (group) => {
            const label = (
              <FieldLabel htmlFor={`quality-${group ?? "all"}`}>
                {group ? `${QUALITY_GROUP_LABELS[group]} Quality` : "Overall Quality"}
              </FieldLabel>
            );
            return (
              <SettingsField key={group ?? "all"} name={group ? `${QUALITY_GROUP_LABELS[group]} Quality` : "Overall Quality"} reset={levelReset(group)}>
                {group ? label : (
                  <LabelHint hint="Low targets a budget Android phone, Medium an Apple A16, and Ultra a high-end gaming PC.">
                    {label}
                  </LabelHint>
                )}
                <Select
                  value={group ? qualityGroupLabel(effective, group) : overall}
                  onValueChange={(value) => {
                    if (value && value !== "custom")
                      apply(value as QualityLevel, group);
                  }}
                >
                  <SelectTrigger id={`quality-${group ?? "all"}`}>
                    <SelectValue>
                      {displayLabel(
                        group ? qualityGroupLabel(effective, group) : overall,
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="custom" disabled>
                        Custom
                      </SelectItem>
                      {QUALITY_LEVELS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {level[0]!.toUpperCase() + level.slice(1)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </SettingsField>
            );
          },
        )}
        <h4 className="settings-group-heading">Resolution</h4>
        <SettingsField name="Resolution Scale" reset={fieldReset("resolution", "scale")}>
          <LabelHint hint="Fraction of the target width and height.">
            <FieldLabel htmlFor="quality-resolution-scale">
              Resolution Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-resolution-scale"
            value={effective.resolution.scale}
            min={0.25}
            max={1}
            step={0.05}
            onChange={(scale) => edit("resolution", { scale })}
          />
          {pixelated ? (
            <FieldDescription data-testid="quality-resolution-pixelated">
              This project's Upscaling is Pixelated: Play and packaged games
              draw at full resolution, so Resolution Scale does not apply.
            </FieldDescription>
          ) : pixelArt ? (
            <FieldDescription data-testid="quality-resolution-pixel-art">
              This project draws Pixel Art: the picture has its own size, so
              Resolution Scale only limits Pixel Art Samples.
            </FieldDescription>
          ) : null}
        </SettingsField>
        <SettingsField name="Pixel Art Samples" reset={fieldReset("resolution", "pixelArtSamples")}>
          <LabelHint hint="Samples a side that each game pixel of a Pixel Art picture is chosen from. More hold a moving picture steadier and draw more.">
            <FieldLabel htmlFor="quality-resolution-pixel-art-samples">
              Pixel Art Samples
            </FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-resolution-pixel-art-samples"
            value={effective.resolution.pixelArtSamples}
            min={PIXEL_ART_SAMPLES[0]}
            max={PIXEL_ART_SAMPLES[1]}
            step={1}
            onChange={(pixelArtSamples) => edit("resolution", { pixelArtSamples })}
          />
        </SettingsField>
        <h4 className="settings-group-heading">Textures</h4>
        <SettingsField name="Texture LOD Bias" reset={fieldReset("textures", "lodBias")}>
          <FieldLabel htmlFor="quality-textures-lod">
            Texture LOD Bias
          </FieldLabel>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-textures-lod"
            min={0}
            max={8}
            value={effective.textures.lodBias}
            onChange={(lodBias) => edit("textures", { lodBias })}
          />
        </SettingsField>
        <SettingsField name="Texture Anisotropy" reset={fieldReset("textures", "anisotropy")}>
          <FieldLabel htmlFor="quality-textures-anisotropy">
            Texture Anisotropy
          </FieldLabel>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-textures-anisotropy"
            min={1}
            max={16}
            value={effective.textures.anisotropy}
            onChange={(anisotropy) => edit("textures", { anisotropy })}
          />
        </SettingsField>
        <SettingsField name="Texture Budget (MiB)" reset={fieldReset("textures", "byteBudget")}>
          <LabelHint hint="Unused textures are released above this budget.">
            <FieldLabel htmlFor="quality-textures-budget">
              Texture Budget (MiB)
            </FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-textures-budget"
            min={1}
            value={Math.round(effective.textures.byteBudget / 1024 ** 2)}
            onChange={(mib) =>
              edit("textures", { byteBudget: Math.round(mib) * 1024 ** 2 })
            }
          />
        </SettingsField>
        <h4 className="settings-group-heading">Materials</h4>
        <SettingsField name="Quality Switch" reset={fieldReset("materials", "qualitySwitch")}>
          <LabelHint hint="The input that Quality Switch nodes take in every Material.">
            <FieldLabel htmlFor="quality-materials-switch">Quality Switch</FieldLabel>
          </LabelHint>
          <Select
            value={effective.materials.qualitySwitch}
            onValueChange={(qualitySwitch) => {
              if (isQualityLevel(qualitySwitch)) edit("materials", { qualitySwitch });
            }}
          >
            <SelectTrigger id="quality-materials-switch">
              <SelectValue>{displayLabel(effective.materials.qualitySwitch)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {QUALITY_LEVELS.map((level) => (
                  <SelectItem key={level} value={level}>
                    {displayLabel(level)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsField>
        <h4 className="settings-group-heading">Geometry</h4>
        <SettingsField name="Auto LOD" reset={fieldReset("geometry", "autoLod")}>
          <LabelHint hint="Distant models draw simplified meshes. Each Model's Auto LOD controls whether levels are generated.">
            <FieldLabel htmlFor="quality-geometry-lod">Auto LOD</FieldLabel>
          </LabelHint>
          <Switch
            id="quality-geometry-lod"
            checked={effective.geometry.autoLod}
            onCheckedChange={(autoLod) => edit("geometry", { autoLod })}
          />
        </SettingsField>
        <SettingsField name="LOD Distance Scale" dependent disabled={!effective.geometry.autoLod} reset={fieldReset("geometry", "lodDistanceScale")}>
          <LabelHint hint="Higher values keep full detail farther away.">
            <FieldLabel htmlFor="quality-geometry-distance">
              LOD Distance Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-geometry-distance"
            min={LOD_DISTANCE_SCALE_MIN}
            max={LOD_DISTANCE_SCALE_MAX}
            step={0.25}
            value={effective.geometry.lodDistanceScale}
            disabled={!effective.geometry.autoLod}
            onChange={(lodDistanceScale) => edit("geometry", { lodDistanceScale })}
          />
        </SettingsField>
        <SettingsField name="Mirror Reflections" reset={fieldReset("geometry", "mirrorReflections")}>
          <LabelHint hint="The most a Mirror draws live, whatever its own Reflects asks. Everything leaves each Mirror as authored.">
            <FieldLabel htmlFor="quality-geometry-mirrors">Mirror Reflections</FieldLabel>
          </LabelHint>
          <Select
            value={effective.geometry.mirrorReflections}
            onValueChange={(mirrorReflections) => {
              if (MIRROR_REFLECTS.includes(mirrorReflections as MirrorReflects))
                edit("geometry", { mirrorReflections: mirrorReflections as MirrorReflects });
            }}
          >
            <SelectTrigger id="quality-geometry-mirrors">
              <SelectValue>{mirrorLabels[effective.geometry.mirrorReflections]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {MIRROR_REFLECTS.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {mirrorLabels[mode]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsField>
        <h4 className="settings-group-heading">Water</h4>
        <SettingsField name="Water Shading Detail" reset={fieldReset("water", "shadingDetail")}>
          <LabelHint hint="Built-in water shading terms. Buoyancy and wave queries never change.">
            <FieldLabel htmlFor="quality-water-shading">Water Shading Detail</FieldLabel>
          </LabelHint>
          <Select
            value={water.shadingDetail}
            onValueChange={(shadingDetail) => {
              if (WATER_SHADING_DETAILS.includes(shadingDetail as WaterShadingDetail))
                edit("water", { shadingDetail: shadingDetail as WaterShadingDetail });
            }}
          >
            <SelectTrigger id="quality-water-shading">
              <SelectValue>{displayLabel(water.shadingDetail)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {WATER_SHADING_DETAILS.map((detail) => (
                  <SelectItem key={detail} value={detail}>
                    {displayLabel(detail)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsField>
        <SettingsField name="Water Mesh Density" reset={fieldReset("water", "meshDensity")}>
          <LabelHint hint="Multiplies each body's Surface Resolution.">
            <FieldLabel htmlFor="quality-water-mesh">Water Mesh Density</FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-mesh"
            min={WATER_MESH_DENSITY_MIN}
            max={WATER_MESH_DENSITY_MAX}
            step={0.25}
            value={water.meshDensity}
            onChange={(meshDensity) => edit("water", { meshDensity })}
          />
        </SettingsField>
        <SettingsField name="Contact Resolution" reset={fieldReset("water", "contactResolution")}>
          <LabelHint hint="Maximum contact foam cells per side.">
            <FieldLabel htmlFor="quality-water-contact">Contact Resolution</FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-contact"
            min={WATER_CONTACT_RESOLUTION_MIN}
            max={WATER_CONTACT_RESOLUTION_MAX}
            step={128}
            value={water.contactResolution}
            onChange={(contactResolution) => edit("water", { contactResolution })}
          />
        </SettingsField>
        <SettingsField name="Water Refraction" reset={fieldReset("water", "refraction")}>
          <FieldLabel htmlFor="quality-water-refraction">Water Refraction</FieldLabel>
          <Switch
            id="quality-water-refraction"
            data-testid="quality-water-refraction"
            checked={water.refraction}
            onCheckedChange={(refraction) => edit("water", { refraction })}
          />
        </SettingsField>
        <SettingsField name="Refraction Resolution" disabled={!sceneCopy} reset={fieldReset("water", "refractionScale")}>
          <LabelHint hint="Scene copy scale, shared with Screen Space reflections.">
            <FieldLabel htmlFor="quality-water-refraction-scale">Refraction Resolution</FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-refraction-scale"
            min={WATER_TARGET_SCALE_MIN}
            max={WATER_TARGET_SCALE_MAX}
            step={0.05}
            value={water.refractionScale}
            disabled={!sceneCopy}
            onChange={(refractionScale) => edit("water", { refractionScale })}
          />
        </SettingsField>
        <SettingsField name="Water Reflections" reset={fieldReset("water", "reflections")}>
          <LabelHint hint="Planar mirrors flat water and uses Screen Space elsewhere.">
            <FieldLabel htmlFor="quality-water-reflections">Water Reflections</FieldLabel>
          </LabelHint>
          <Select
            value={water.reflections}
            onValueChange={(reflections) => {
              if (WATER_REFLECTION_MODES.includes(reflections as WaterReflectionMode))
                edit("water", { reflections: reflections as WaterReflectionMode });
            }}
          >
            <SelectTrigger id="quality-water-reflections">
              <SelectValue>{reflectionLabels[water.reflections]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {WATER_REFLECTION_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {reflectionLabels[mode]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsField>
        <SettingsField name="Reflection Steps" dependent disabled={water.reflections === "sky"} reset={fieldReset("water", "reflectionSteps")}>
          <FieldLabel htmlFor="quality-water-reflection-steps">Reflection Steps</FieldLabel>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-reflection-steps"
            min={WATER_REFLECTION_STEPS_MIN}
            max={WATER_REFLECTION_STEPS_MAX}
            step={1}
            value={water.reflectionSteps}
            disabled={water.reflections === "sky"}
            onChange={(reflectionSteps) => edit("water", { reflectionSteps })}
          />
        </SettingsField>
        <SettingsField name="Planar Resolution" dependent disabled={water.reflections !== "planar"} reset={fieldReset("water", "planarScale")}>
          <FieldLabel htmlFor="quality-water-planar-scale">Planar Resolution</FieldLabel>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-planar-scale"
            min={WATER_TARGET_SCALE_MIN}
            max={WATER_TARGET_SCALE_MAX}
            step={0.05}
            value={water.planarScale}
            disabled={water.reflections !== "planar"}
            onChange={(planarScale) => edit("water", { planarScale })}
          />
        </SettingsField>
        <SettingsField name="FFT Size" reset={fieldReset("water", "fftSize")}>
          <FieldLabel htmlFor="quality-water-fft-size">FFT Size</FieldLabel>
          <Select
            value={String(water.fftSize)}
            onValueChange={(size) => {
              if (size) edit("water", { fftSize: Number(size) });
            }}
          >
            <SelectTrigger id="quality-water-fft-size">
              <SelectValue>{water.fftSize}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {WATER_FFT_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsField>
        <SettingsField name="FFT Cascades" reset={fieldReset("water", "fftCascades")}>
          <LabelHint hint="Short-wave detail the GPU ocean draws; floating objects follow the same waves on every tier.">
            <FieldLabel htmlFor="quality-water-fft-cascades">FFT Cascades</FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-water-fft-cascades"
            min={WATER_FFT_CASCADES_MIN}
            max={WATER_FFT_CASCADES_MAX}
            step={1}
            value={water.fftCascades}
            onChange={(fftCascades) => edit("water", { fftCascades })}
          />
        </SettingsField>
        <h4 className="settings-group-heading">Post-Processing</h4>
        <SettingsField name="Post-Processing Resolution Scale" reset={fieldReset("postprocessing", "resolutionScale")}>
          <LabelHint hint="Applies to passes with Scalable Resolution.">
            <FieldLabel htmlFor="quality-postprocessing-scale">
              Post-Processing Resolution Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
            commitOnEnd={commitOnEnd}
            id="quality-postprocessing-scale"
            min={0.25}
            max={1}
            step={0.05}
            value={effective.postprocessing.resolutionScale}
            onChange={(resolutionScale) =>
              edit("postprocessing", { resolutionScale })
            }
          />
        </SettingsField>
        <SettingsField name="Anti-Aliasing Quality" reset={fieldReset("postprocessing", "antiAliasingQuality")}>
          <LabelHint hint="How much the project's Anti-Aliasing Method may cost. With MSAA: Low draws FXAA, Medium MSAA 2x and High MSAA 4x.">
            <FieldLabel htmlFor="quality-postprocessing-antialiasing">Anti-Aliasing Quality</FieldLabel>
          </LabelHint>
          <Select
            value={effective.postprocessing.antiAliasingQuality}
            onValueChange={(antiAliasingQuality) => {
              if (isAntiAliasingQuality(antiAliasingQuality)) edit("postprocessing", { antiAliasingQuality });
            }}
          >
            <SelectTrigger id="quality-postprocessing-antialiasing" data-testid="quality-postprocessing-antialiasing">
              <SelectValue>{antiAliasingQualityLabels[effective.postprocessing.antiAliasingQuality]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {ANTI_ALIASING_QUALITIES.map((quality) => (
                  <SelectItem key={quality} value={quality}>
                    {antiAliasingQualityLabels[quality]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {antiAliasingMethod !== "msaa" ? (
            <FieldDescription data-testid="quality-antialiasing-method">
              This project's Anti-Aliasing Method is {antiAliasingMethodLabels[antiAliasingMethod]}: quality has no
              effect.
            </FieldDescription>
          ) : null}
        </SettingsField>
        {postProcessingEffects.map(({ field, label, hint }) => (
          <SettingsField key={field} name={label} reset={fieldReset("postprocessing", field)}>
            <LabelHint hint={hint}>
              <FieldLabel htmlFor={`quality-postprocessing-${field}`}>{label}</FieldLabel>
            </LabelHint>
            <Switch
              id={`quality-postprocessing-${field}`}
              data-testid={`quality-postprocessing-${field}`}
              checked={effective.postprocessing[field]}
              onCheckedChange={(allowed) => edit("postprocessing", { [field]: allowed })}
            />
          </SettingsField>
        ))}
        {postProcessingDetails.map(({ field, id, label, hint }) => (
          <SettingsField key={field} name={label} reset={fieldReset("postprocessing", field)}>
            <LabelHint hint={hint}>
              <FieldLabel htmlFor={`quality-postprocessing-${id}`}>{label}</FieldLabel>
            </LabelHint>
            <Select
              value={effective.postprocessing[field]}
              onValueChange={(detail) => {
                if (isEffectDetail(detail)) edit("postprocessing", { [field]: detail });
              }}
            >
              <SelectTrigger id={`quality-postprocessing-${id}`} data-testid={`quality-postprocessing-${id}`}>
                <SelectValue>{effectDetailLabels[effective.postprocessing[field]]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {EFFECT_DETAILS.map((detail) => (
                    <SelectItem key={detail} value={detail}>
                      {effectDetailLabels[detail]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </SettingsField>
        ))}
        <h4 className="settings-group-heading">Lighting</h4>
        <SettingsField name="Local Light Budget Mode" reset={fieldReset("lighting", "localLightMode")}>
          <LabelHint hint="Sun and fill lights use separate slots.">
            <FieldLabel htmlFor="quality-lighting-mode">
              Local Light Budget Mode
            </FieldLabel>
          </LabelHint>
          <Select
            value={effective.lighting.localLightMode}
            onValueChange={(mode) => {
              if (mode === "auto" || mode === "manual")
                edit("lighting", { localLightMode: mode });
            }}
          >
            <SelectTrigger id="quality-lighting-mode">
              <SelectValue>
                {effective.lighting.localLightMode === "auto"
                  ? "Auto"
                  : "Manual"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="auto">Auto</SelectItem>
                <SelectItem value="manual">Manual</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <FieldDescription>
            {resolveLocalLightBudget(effective.lighting)} local lights requested.{" "}
            {effective.lighting.localLightMode === "auto"
              ? `Auto follows the ${QUALITY_TARGET_LABELS[effective.lighting.profile ?? "medium"]} target.`
              : null}
          </FieldDescription>
        </SettingsField>
        {effective.lighting.localLightMode === "manual" ? (
          <SettingsField name="Local Light Budget" dependent reset={fieldReset("lighting", "maxLocalLights")}>
            <FieldLabel htmlFor="quality-lighting-budget">
              Local Light Budget
            </FieldLabel>
            <NumberField
              commitOnEnd={commitOnEnd}
              id="quality-lighting-budget"
              min={0}
              value={effective.lighting.maxLocalLights}
              onChange={(maxLocalLights) =>
                edit("lighting", { maxLocalLights })
              }
            />
          </SettingsField>
        ) : null}
        <SettingsField name="Allow Emissive Light" reset={fieldReset("lighting", "emissiveLight")}>
          <LabelHint hint="Draws the light of Materials with Emit Light on.">
            <FieldLabel htmlFor="quality-lighting-emissive">Allow Emissive Light</FieldLabel>
          </LabelHint>
          <Switch
            id="quality-lighting-emissive"
            data-testid="quality-lighting-emissive"
            checked={effective.lighting.emissiveLight}
            onCheckedChange={(emissiveLight) => edit("lighting", { emissiveLight })}
          />
        </SettingsField>
      </FieldGroup>
    </FieldSet>
  );
}
