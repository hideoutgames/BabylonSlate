import {
  DECAL_RANGES,
  FOG_VOLUME_RANGES,
  holdToRange,
  MIRROR_RANGES,
  OUTLINE_RANGES,
  parseDecalProperties,
  parseFogVolumeProperties,
  parseMirrorProperties,
  parsePortalProperties,
  PORTAL_RANGES,
  portalLinkOf,
  portalLinkValue,
  parseOutlineProperties,
  parseReflectionProbeProperties,
  parseSkyboxProperties,
  DEFAULT_SKY_ATMOSPHERE,
  SKYBOX_RANGES,
  REFLECTION_PROBE_RANGES,
  REFLECTION_PROBE_RESOLUTIONS,
  SKYBOX_FACE_KEYS,
  type SerializedComponent,
  type SkyboxFaceKey,
  UPDATE_RATE_LABELS,
  UPDATE_RATES,
  UNITS_PER_METRE,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  rowOptions,
  assetRow,
  genericRows,
  rowId,
  sliderRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";
import { portalLinkFromId, portalLinkId, portalLinkLabel } from "./portal-links";

const SKYBOX_FACE_LABELS: Record<SkyboxFaceKey, string> = {
  px: "Positive X",
  py: "Positive Y",
  pz: "Positive Z",
  nx: "Negative X",
  ny: "Negative Y",
  nz: "Negative Z",
};

export function skyboxPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const { sky, atmosphere, size } = parseSkyboxProperties(component.properties);
  const kind: PropertyRow = {
    kind: "enum", id: rowId(actorId, component.id, "sky"), label: "Sky", value: sky, defaultValue: "atmosphere",
    description: "Atmosphere is computed from the scene's sun light; Cubemap shows six pictures.",
    options: [{ value: "atmosphere", label: "Atmosphere" }, { value: "cubemap", label: "Cubemap" }],
    onChange: (next) => update("sky", next),
  };
  const rest = genericRows(actorId, component, update, new Set(["sky", "haze", "clouds", "groundColor", "size", "faces"]));
  if (sky === "atmosphere") {
    return [
      kind,
      sliderRow(actorId, component.id, "haze", "Haze", atmosphere.haze, SKYBOX_RANGES.haze.min, SKYBOX_RANGES.haze.max, update, 0.01, DEFAULT_SKY_ATMOSPHERE.haze),
      sliderRow(actorId, component.id, "clouds", "Clouds", atmosphere.clouds, SKYBOX_RANGES.clouds.min, SKYBOX_RANGES.clouds.max, update, 0.01, DEFAULT_SKY_ATMOSPHERE.clouds),
      {
        kind: "color", id: rowId(actorId, component.id, "groundColor"), label: "Ground Color", value: atmosphere.groundColor,
        defaultValue: [...DEFAULT_SKY_ATMOSPHERE.groundColor], description: "Shows below the horizon and tints the light bounced up from the ground.",
        onChange: (next) => update("groundColor", next),
      },
      ...rest,
    ];
  }
  return [
    kind,
    sliderRow(actorId, component.id, "size", "Size", size, SKYBOX_RANGES.size.min, 10_000 * UNITS_PER_METRE, update),
    // A face defaults to none: the engine's own face shows.
    ...SKYBOX_FACE_KEYS.map((key): PropertyRow => ({
      ...assetRow(
        actorId,
        component,
        `faces.${key}`,
        SKYBOX_FACE_LABELS[key],
        ["Texture"],
        update,
        context,
        `Pick ${SKYBOX_FACE_LABELS[key]} Texture`,
        "Engine Default",
      ),
      defaultValue: null,
    }) as PropertyRow),
    ...rest,
  ];
}

export function outlinePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const properties = parseOutlineProperties(component.properties);
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled", value: properties.enabled,
      description: "Outline this actor's geometry. Disabling reveals any applicable global CEL outline.", onChange: (next) => update("enabled", next) },
    { kind: "color", id: rowId(actorId, component.id, "color"), label: "Color", value: properties.color, onChange: (next) => update("color", next) },
    { kind: "number", id: rowId(actorId, component.id, "width"), label: "Width", unit: "px", value: properties.width,
      ...OUTLINE_RANGES.width, sensitivity: 0.025,
      description: "In output pixels, independent of the actor's scale.", onChange: (next) => update("width", next) },
    { kind: "boolean", id: rowId(actorId, component.id, "throughMeshes"), label: "Render Through Meshes", value: properties.throughMeshes,
      description: "Show this outline through other geometry. Global CEL outlines remain occluded.", onChange: (next) => update("throughMeshes", next) },
  ];
}

export function fogVolumePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const properties = parseFogVolumeProperties(component.properties);
  const defaults = parseFogVolumeProperties({});
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: properties.enabled, defaultValue: defaults.enabled,
      description: "Local fog works independently of Scene-Wide Fog. Shared quality is in Project Settings > Rendering > Post-Processing.",
      onChange: (next) => update("enabled", next) },
    { kind: "enum", id: rowId(actorId, component.id, "shape"), label: "Shape",
      value: properties.shape, defaultValue: defaults.shape,
      options: rowOptions(component.classId, "shape"),
      onChange: (next) => update("shape", next === "sphere" ? "sphere" : "box") },
    { kind: "vector3", id: rowId(actorId, component.id, "size"), label: "Size",
      value: properties.size, defaultValue: defaults.size, sensitivity: 1,
      description: properties.shape === "sphere"
        ? "Full diameters along local X, Y and Z. Different values stretch the sphere. Actor and component scale also apply."
        : "Full width, height and depth along local X, Y and Z. Actor and component scale also apply.",
      onChange: (next) => update("size", next.slice(0, 3).map((value) => holdToRange(value, FOG_VOLUME_RANGES.size))) },
    { kind: "number", id: rowId(actorId, component.id, "density"), label: "Density",
      value: properties.density, defaultValue: defaults.density, min: FOG_VOLUME_RANGES.density.min, precision: 6, sensitivity: 0.0001,
      description: "Additional fog inside this volume. Zero contributes no fog; overlapping volumes add density.",
      onChange: (next) => update("density", holdToRange(next, FOG_VOLUME_RANGES.density)) },
    { kind: "slider", id: rowId(actorId, component.id, "edgeFalloff"), label: "Edge Falloff",
      value: properties.edgeFalloff, defaultValue: defaults.edgeFalloff, ...FOG_VOLUME_RANGES.edgeFalloff, step: 0.01,
      description: "Fraction of the half-size used for soft edges. Zero gives a hard boundary; one fades from the center.",
      onChange: (next) => update("edgeFalloff", holdToRange(next, FOG_VOLUME_RANGES.edgeFalloff)) },
  ];
}

export function decalPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const properties = parseDecalProperties(component.properties);
  const defaults = parseDecalProperties({});
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: properties.enabled, defaultValue: defaults.enabled,
      onChange: (next) => update("enabled", next) },
    assetRow(actorId, component, "materialGuid", "Material", ["Material", "MaterialInstance"], update, context, "Choose Decal Material", "None", "decal"),
    { kind: "color", id: rowId(actorId, component.id, "tint"), label: "Tint",
      value: properties.tint, defaultValue: defaults.tint,
      description: "Multiplies the Material's Base Color and Emissive for this decal.",
      onChange: (next) => update("tint", next) },
    { kind: "slider", id: rowId(actorId, component.id, "opacity"), label: "Opacity",
      value: properties.opacity, defaultValue: defaults.opacity, ...DECAL_RANGES.opacity, step: 0.01,
      description: "Multiplies the Material's Opacity for this decal.",
      onChange: (next) => update("opacity", holdToRange(next, DECAL_RANGES.opacity)) },
    { kind: "vector3", id: rowId(actorId, component.id, "size"), label: "Size",
      value: properties.size, defaultValue: defaults.size, sensitivity: 1,
      description: "Y is the projection depth: the decal projects along local -Y.",
      onChange: (next) => update("size", next.slice(0, 3).map((value) => holdToRange(value, DECAL_RANGES.size))) },
    { kind: "slider", id: rowId(actorId, component.id, "fadeAngle"), label: "Fade Angle",
      value: properties.fadeAngle, defaultValue: defaults.fadeAngle, ...DECAL_RANGES.fadeAngle, step: 1,
      description: "Fades the decal where a surface turns further than this from local +Y.",
      onChange: (next) => update("fadeAngle", holdToRange(next, DECAL_RANGES.fadeAngle)) },
    { kind: "number", id: rowId(actorId, component.id, "sortOrder"), label: "Sort Order",
      value: properties.sortOrder, defaultValue: defaults.sortOrder, sensitivity: 1, precision: 0,
      description: "Higher values draw on top of overlapping decals.",
      onChange: (next) => update("sortOrder", holdToRange(next, DECAL_RANGES.sortOrder)) },
    { kind: "number", id: rowId(actorId, component.id, "cullDistance"), label: "Cull Distance",
      value: properties.cullDistance, defaultValue: defaults.cullDistance, ...DECAL_RANGES.cullDistance, sensitivity: 1,
      description: "Scaled by Geometry quality. 0 never culls by distance.",
      onChange: (next) => update("cullDistance", holdToRange(next, DECAL_RANGES.cullDistance)) },
  ];
}

export function mirrorPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const properties = parseMirrorProperties(component.properties);
  const defaults = parseMirrorProperties({});
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: properties.enabled, defaultValue: defaults.enabled,
      description: "The reflective side faces local -Z, as a Plane mesh does. Off hides the surface.",
      onChange: (next) => update("enabled", next) },
    { kind: "enum", id: rowId(actorId, component.id, "reflects"), label: "Reflects", value: properties.reflects, defaultValue: defaults.reflects,
      options: [{ value: "everything", label: "Everything" }, { value: "movingActors", label: "Moving Actors" }, { value: "environment", label: "Environment" }],
      description: "Moving Actors and Environment show what they do not draw from the Reflection Probe the Mirror stands in, or the sky.",
      onChange: (next) => update("reflects", next) },
    ...(["width", "height"] as const).map((key): PropertyRow => ({
      kind: "number", id: rowId(actorId, component.id, key), label: key === "width" ? "Width" : "Height",
      value: properties[key], defaultValue: defaults[key], min: MIRROR_RANGES[key].min, sensitivity: 5,
      description: "Actor and component scale also apply.",
      onChange: (next) => update(key, holdToRange(next, MIRROR_RANGES[key])),
    })),
    { kind: "slider", id: rowId(actorId, component.id, "resolutionScale"), label: "Resolution Scale",
      value: properties.resolutionScale, defaultValue: defaults.resolutionScale, ...MIRROR_RANGES.resolutionScale, step: 0.05,
      description: "Reflection resolution as a fraction of the view's. Lower values save GPU time and memory.",
      onChange: (next) => update("resolutionScale", holdToRange(next, MIRROR_RANGES.resolutionScale)) },
    { kind: "enum", id: rowId(actorId, component.id, "updateRate"), label: "Update Rate", value: properties.updateRate, defaultValue: defaults.updateRate,
      options: UPDATE_RATES.map((value) => ({ value, label: UPDATE_RATE_LABELS[value] })),
      description: "In Play, a lower rate keeps the last reflection on skipped frames; the editor draws every frame.",
      onChange: (next) => update("updateRate", next) },
    { kind: "color", id: rowId(actorId, component.id, "tint"), label: "Tint", value: properties.tint,
      description: "Multiplies the reflection on the built-in surface. A Material override decides its own look.",
      onChange: (next) => update("tint", next) },
    { ...assetRow(actorId, component, "materialGuid", "Material", ["Material", "MaterialInstance"], update, context, "Choose Mirror Material", "Built-In Surface", "surface"),
      description: "Use a Mirror Reflection node to read the reflection." },
  ];
}

export function portalPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const properties = parsePortalProperties(component.properties);
  const defaults = parsePortalProperties({});
  const link = portalLinkOf(properties.linkTo);
  const itself = link?.actorId === actorId && link.componentId === component.id && !link.streamingActorId;
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: properties.enabled, defaultValue: defaults.enabled,
      description: "The opening faces local -Z, as a Plane mesh does. Off hides it, and nothing goes through.",
      onChange: (next) => update("enabled", next) },
    { kind: "asset", id: rowId(actorId, component.id, "linkTo"), label: "Link to",
      value: link && portalLinkId(link), defaultValue: null,
      displayLabel: link ? itself ? "Self" : portalLinkLabel(link, context) ?? "Missing Portal" : undefined,
      displayType: link ? "Portal" : undefined,
      visual: { classId: "PortalComponent", family: "class" },
      disabled: !context.onPickActor,
      description: context.onPickActor
        ? "The Portal this one shows and leads to. That one's own Link to says where it leads. Self turns back out of the same opening."
        : "Choose the Portal in the scene's Inspector after placing this Class in a scene.",
      onPick: () => context.onPickActor?.(component.id),
      onChange: (next) => update("linkTo", portalLinkValue(portalLinkFromId(next))) },
    ...(link?.streamingActorId ? [{ kind: "boolean", id: rowId(actorId, component.id, "linkBack"), label: "Link Back",
      value: properties.linkBack, defaultValue: defaults.linkBack,
      description: "The Portal in the streamed Scene leads back here while its own Link to is None.",
      onChange: (next) => update("linkBack", next) } satisfies PropertyRow] : []),
    { kind: "boolean", id: rowId(actorId, component.id, "teleportEnabled"), label: "Teleport Enabled",
      value: properties.teleportEnabled, defaultValue: defaults.teleportEnabled,
      description: "Off, the Portal still shows its view and nothing goes through.",
      onChange: (next) => update("teleportEnabled", next) },
    ...(["width", "height"] as const).map((key): PropertyRow => ({
      kind: "number", id: rowId(actorId, component.id, key), label: key === "width" ? "Width" : "Height",
      value: properties[key], defaultValue: defaults[key], min: PORTAL_RANGES[key].min, sensitivity: 5,
      description: "Actor and component scale also apply. What goes through keeps its size.",
      onChange: (next) => update(key, holdToRange(next, PORTAL_RANGES[key])),
    })),
    { ...assetRow(actorId, component, "materialGuid", "Material", ["Material", "MaterialInstance"], update, context, "Choose Portal Material", "Whole Opening", "portal"),
      description: "A Portal Material cuts the opening's shape with its Mask." },
    { kind: "number", id: rowId(actorId, component.id, "maxRecursion"), label: "Max Recursion",
      value: properties.maxRecursion, defaultValue: defaults.maxRecursion, min: PORTAL_RANGES.maxRecursion.min, max: PORTAL_RANGES.maxRecursion.max, sensitivity: 1, precision: 0,
      description: "How many Portals deep the view through this one is drawn. Deeper ones show their last image.",
      onChange: (next) => update("maxRecursion", holdToRange(next, PORTAL_RANGES.maxRecursion)) },
    { kind: "number", id: rowId(actorId, component.id, "maxViewDistance"), label: "Max View Distance",
      value: properties.maxViewDistance, defaultValue: defaults.maxViewDistance, min: PORTAL_RANGES.maxViewDistance.min, sensitivity: 5,
      description: "Farther viewers see its last image. 0 is any distance.",
      onChange: (next) => update("maxViewDistance", holdToRange(next, PORTAL_RANGES.maxViewDistance)) },
    { kind: "slider", id: rowId(actorId, component.id, "resolutionScale"), label: "Resolution Scale",
      value: properties.resolutionScale, defaultValue: defaults.resolutionScale, ...PORTAL_RANGES.resolutionScale, step: 0.05,
      description: "The view's resolution as a fraction of the viewer's. Below 1 it is softer than what is around it.",
      onChange: (next) => update("resolutionScale", holdToRange(next, PORTAL_RANGES.resolutionScale)) },
  ];
}

export function reflectionProbePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const properties = parseReflectionProbeProperties(component.properties);
  const defaults = parseReflectionProbeProperties({});
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: properties.enabled, defaultValue: defaults.enabled,
      description: "Captures static actors around its center. Moving actors are left out, and screen-space reflections still show them.",
      onChange: (next) => update("enabled", next) },
    { kind: "vector3", id: rowId(actorId, component.id, "size"), label: "Size",
      value: properties.size, defaultValue: defaults.size, sensitivity: 1,
      description: "Fit it to the room. Surfaces whose center is inside reflect this probe, projected onto this box; the smallest probe wins where boxes overlap. Rotation is ignored.",
      onChange: (next) => update("size", next.slice(0, 3).map((value) => holdToRange(value, REFLECTION_PROBE_RANGES.size))) },
    { kind: "enum", id: rowId(actorId, component.id, "resolution"), label: "Resolution",
      value: String(properties.resolution), defaultValue: String(defaults.resolution),
      options: REFLECTION_PROBE_RESOLUTIONS.map((size) => ({ value: String(size), label: `${size} px` })),
      description: "Size of each captured face. Larger is sharper and takes longer to capture.",
      onChange: (next) => update("resolution", Number(next)) },
  ];
}
