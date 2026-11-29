import {
  QUALITY_GROUPS,
  QUALITY_LEVELS,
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
  ANTI_ALIASING_MODES,
  isAntiAliasingMode,
  type AntiAliasingMode,
  WATER_SHADING_DETAILS,
  WATER_TARGET_SCALE_MAX,
  WATER_TARGET_SCALE_MIN,
  resolveLocalLightBudget,
  type ScalabilitySettings,
  type QualityGroup,
  type QualityLevel,
  type WaterReflectionMode,
  type WaterShadingDetail,
  MIRROR_REFLECTS,
  type MirrorReflects,
  type PostProcessingEffectField,
  EFFECT_DETAILS,
  isEffectDetail,
  type EffectDetail,
  type PostProcessingDetailField,
} from "@haptic/core";
import { LabelHint, NumberField } from "@haptic/editor-kit";
import {
  Field,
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

const labels = {
  shadows: "Shadows",
  lighting: "Lighting",
  resolution: "Resolution",
  textures: "Textures",
  geometry: "Geometry",
  water: "Water",
  postprocessing: "Post Processing",
};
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
const antiAliasingLabels: Record<AntiAliasingMode, string> = {
  msaa4: "MSAA 4x",
  msaa2: "MSAA 2x",
  fxaa: "FXAA",
  off: "Off",
};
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
/** This device's Scalability presets and quality fields (Engine Settings → Scalability). */
export function RenderQualityFields({
  settings,
  onChange,
  pixelated = false,
  hideTitle = false,
}: {
  settings: ScalabilitySettings;
  onChange: (settings: ScalabilitySettings) => void;
  /** The open project's Upscaling is Pixelated, which overrides Resolution Scale and Anti-Aliasing. */
  pixelated?: boolean;
  hideTitle?: boolean;
}) {
  const effective = resolveRenderingQuality(settings);
  const apply = (level: QualityLevel, group?: QualityGroup) => {
    onChange(
      applyScalabilityPatch(settings, qualityPresetPatch(level, group)),
    );
  };
  const edit = <G extends QualityGroup>(
    group: G,
    patch: Parameters<typeof qualitySettingPatch<G>>[1],
  ) =>
    onChange(
      applyScalabilityPatch(settings, qualitySettingPatch(group, patch)),
    );
  const displayLabel = (value: string) =>
    value[0]!.toUpperCase() + value.slice(1);
  const groupLabels = QUALITY_GROUPS.map((group) =>
    qualityGroupLabel(effective, group),
  );
  const overall = groupLabels.every((value) => value === groupLabels[0])
    ? groupLabels[0]!
    : "custom";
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
                {group ? `${labels[group]} Quality` : "Overall Quality"}
              </FieldLabel>
            );
            return (
              <Field key={group ?? "all"} className="settings-field">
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
              </Field>
            );
          },
        )}
        <h4 className="settings-group-heading">Resolution</h4>
        <Field className="settings-field">
          <LabelHint hint="Fraction of the target width and height.">
            <FieldLabel htmlFor="quality-resolution-scale">
              Resolution Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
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
          ) : null}
        </Field>
        <h4 className="settings-group-heading">Textures</h4>
        <Field className="settings-field">
          <FieldLabel htmlFor="quality-textures-lod">
            Texture LOD Bias
          </FieldLabel>
          <NumberField
            id="quality-textures-lod"
            min={0}
            max={8}
            value={effective.textures.lodBias}
            onChange={(lodBias) => edit("textures", { lodBias })}
          />
        </Field>
        <Field className="settings-field">
          <FieldLabel htmlFor="quality-textures-anisotropy">
            Texture Anisotropy
          </FieldLabel>
          <NumberField
            id="quality-textures-anisotropy"
            min={1}
            max={16}
            value={effective.textures.anisotropy}
            onChange={(anisotropy) => edit("textures", { anisotropy })}
          />
        </Field>
        <Field className="settings-field">
          <LabelHint hint="Unused textures are released above this budget.">
            <FieldLabel htmlFor="quality-textures-budget">
              Texture Budget (MiB)
            </FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-textures-budget"
            min={1}
            value={effective.textures.byteBudget / 1024 ** 2}
            onChange={(mib) =>
              edit("textures", { byteBudget: mib * 1024 ** 2 })
            }
          />
        </Field>
        <h4 className="settings-group-heading">Geometry</h4>
        <Field className="settings-field">
          <LabelHint hint="Distant models draw simplified meshes. Each Model's Auto LOD controls whether levels are generated.">
            <FieldLabel htmlFor="quality-geometry-lod">Auto LOD</FieldLabel>
          </LabelHint>
          <Switch
            id="quality-geometry-lod"
            checked={effective.geometry.autoLod}
            onCheckedChange={(autoLod) => edit("geometry", { autoLod })}
          />
        </Field>
        <Field className="settings-field settings-field-dependent">
          <LabelHint hint="Higher values keep full detail farther away.">
            <FieldLabel htmlFor="quality-geometry-distance">
              LOD Distance Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-geometry-distance"
            min={LOD_DISTANCE_SCALE_MIN}
            max={LOD_DISTANCE_SCALE_MAX}
            step={0.25}
            value={effective.geometry.lodDistanceScale}
            disabled={!effective.geometry.autoLod}
            onChange={(lodDistanceScale) => edit("geometry", { lodDistanceScale })}
          />
        </Field>
        <Field className="settings-field">
          <LabelHint hint="In Play, objects wholly hidden behind boxes, spheres, cylinders and two-sided planes are not drawn.">
            <FieldLabel htmlFor="quality-geometry-occlusion">Occlusion Culling</FieldLabel>
          </LabelHint>
          <Switch
            id="quality-geometry-occlusion"
            checked={effective.geometry.occlusionCulling}
            onCheckedChange={(occlusionCulling) => edit("geometry", { occlusionCulling })}
          />
        </Field>
        <Field className="settings-field">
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
        </Field>
        <h4 className="settings-group-heading">Water</h4>
        <Field className="settings-field">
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
        </Field>
        <Field className="settings-field">
          <LabelHint hint="Multiplies each body's Surface Resolution.">
            <FieldLabel htmlFor="quality-water-mesh">Water Mesh Density</FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-water-mesh"
            min={WATER_MESH_DENSITY_MIN}
            max={WATER_MESH_DENSITY_MAX}
            step={0.25}
            value={water.meshDensity}
            onChange={(meshDensity) => edit("water", { meshDensity })}
          />
        </Field>
        <Field className="settings-field">
          <LabelHint hint="Maximum contact foam cells per side.">
            <FieldLabel htmlFor="quality-water-contact">Contact Resolution</FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-water-contact"
            min={WATER_CONTACT_RESOLUTION_MIN}
            max={WATER_CONTACT_RESOLUTION_MAX}
            step={128}
            value={water.contactResolution}
            onChange={(contactResolution) => edit("water", { contactResolution })}
          />
        </Field>
        <Field className="settings-field">
          <FieldLabel htmlFor="quality-water-refraction">Water Refraction</FieldLabel>
          <Switch
            id="quality-water-refraction"
            data-testid="quality-water-refraction"
            checked={water.refraction}
            onCheckedChange={(refraction) => edit("water", { refraction })}
          />
        </Field>
        <Field className="settings-field">
          <LabelHint hint="Scene copy scale, shared with Screen Space reflections.">
            <FieldLabel htmlFor="quality-water-refraction-scale">Refraction Resolution</FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-water-refraction-scale"
            min={WATER_TARGET_SCALE_MIN}
            max={WATER_TARGET_SCALE_MAX}
            step={0.05}
            value={water.refractionScale}
            disabled={!sceneCopy}
            onChange={(refractionScale) => edit("water", { refractionScale })}
          />
        </Field>
        <Field className="settings-field">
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
        </Field>
        <Field className="settings-field settings-field-dependent">
          <FieldLabel htmlFor="quality-water-reflection-steps">Reflection Steps</FieldLabel>
          <NumberField
            id="quality-water-reflection-steps"
            min={WATER_REFLECTION_STEPS_MIN}
            max={WATER_REFLECTION_STEPS_MAX}
            step={1}
            value={water.reflectionSteps}
            disabled={water.reflections === "sky"}
            onChange={(reflectionSteps) => edit("water", { reflectionSteps })}
          />
        </Field>
        <Field className="settings-field settings-field-dependent">
          <FieldLabel htmlFor="quality-water-planar-scale">Planar Resolution</FieldLabel>
          <NumberField
            id="quality-water-planar-scale"
            min={WATER_TARGET_SCALE_MIN}
            max={WATER_TARGET_SCALE_MAX}
            step={0.05}
            value={water.planarScale}
            disabled={water.reflections !== "planar"}
            onChange={(planarScale) => edit("water", { planarScale })}
          />
        </Field>
        <Field className="settings-field">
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
        </Field>
        <Field className="settings-field">
          <LabelHint hint="Short-wave detail the GPU ocean draws; floating objects follow the same waves on every tier.">
            <FieldLabel htmlFor="quality-water-fft-cascades">FFT Cascades</FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-water-fft-cascades"
            min={WATER_FFT_CASCADES_MIN}
            max={WATER_FFT_CASCADES_MAX}
            step={1}
            value={water.fftCascades}
            onChange={(fftCascades) => edit("water", { fftCascades })}
          />
        </Field>
        <h4 className="settings-group-heading">Post Processing</h4>
        <Field className="settings-field">
          <LabelHint hint="Applies to passes with Scalable Resolution.">
            <FieldLabel htmlFor="quality-postprocessing-scale">
              Post Processing Resolution Scale
            </FieldLabel>
          </LabelHint>
          <NumberField
            id="quality-postprocessing-scale"
            min={0.25}
            max={1}
            step={0.05}
            value={effective.postprocessing.resolutionScale}
            onChange={(resolutionScale) =>
              edit("postprocessing", { resolutionScale })
            }
          />
        </Field>
        <Field className="settings-field">
          <LabelHint hint="MSAA renders each pixel from several samples; FXAA blurs edges after rendering.">
            <FieldLabel htmlFor="quality-postprocessing-antialiasing">Anti-Aliasing</FieldLabel>
          </LabelHint>
          <Select
            value={effective.postprocessing.antiAliasing}
            onValueChange={(antiAliasing) => {
              if (isAntiAliasingMode(antiAliasing)) edit("postprocessing", { antiAliasing });
            }}
          >
            <SelectTrigger id="quality-postprocessing-antialiasing" data-testid="quality-postprocessing-antialiasing">
              <SelectValue>{antiAliasingLabels[effective.postprocessing.antiAliasing]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {ANTI_ALIASING_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {antiAliasingLabels[mode]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {pixelated ? (
            <FieldDescription data-testid="quality-antialiasing-pixelated">
              This project's Upscaling is Pixelated: the world draws without
              anti-aliasing.
            </FieldDescription>
          ) : null}
        </Field>
        {postProcessingEffects.map(({ field, label, hint }) => (
          <Field key={field} className="settings-field">
            <LabelHint hint={hint}>
              <FieldLabel htmlFor={`quality-postprocessing-${field}`}>{label}</FieldLabel>
            </LabelHint>
            <Switch
              id={`quality-postprocessing-${field}`}
              data-testid={`quality-postprocessing-${field}`}
              checked={effective.postprocessing[field]}
              onCheckedChange={(allowed) => edit("postprocessing", { [field]: allowed })}
            />
          </Field>
        ))}
        {postProcessingDetails.map(({ field, id, label, hint }) => (
          <Field key={field} className="settings-field">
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
          </Field>
        ))}
        <h4 className="settings-group-heading">Lighting</h4>
        <Field className="settings-field">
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
        </Field>
        {effective.lighting.localLightMode === "manual" ? (
          <Field className="settings-field settings-field-dependent">
            <FieldLabel htmlFor="quality-lighting-budget">
              Local Light Budget
            </FieldLabel>
            <NumberField
              id="quality-lighting-budget"
              min={0}
              value={effective.lighting.maxLocalLights}
              onChange={(maxLocalLights) =>
                edit("lighting", { maxLocalLights })
              }
            />
          </Field>
        ) : null}
      </FieldGroup>
    </FieldSet>
  );
}
