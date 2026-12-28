import { AREA_RECT_LIGHT_RANGES, DEFAULT_LIGHT_RANGE, LIGHT_2D_RANGES, LIGHT_RANGES, parseAreaRectLightProperties, parseLight2DProperties, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  WORLD_LENGTH_ROW,
  asNumber,
  assetRow,
  genericRows,
  rowId,
  sliderRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";

/** Dim lights need fractions, which the slider's whole steps over 0 to 16 could not reach. */
const INTENSITY_SLIDER_STEP = 0.05;

/**
 * The Intensity field's limit for Point and Spot lights; the slider still ends at 16, the Directional limit. A lamp
 * lights a surface `d` metres away with Intensity x (1 - (d / Range)^4)^2 / d^2, so matching Intensity 1 at one metre
 * at nine tenths of a 100 m Range (10000 units) takes 90^2 / 0.118, about 68500; the limit is the next power of ten.
 */
const MAX_LAMP_INTENSITY = 100_000;

function asRgb(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const [r, g, b] = value;
  if (
    typeof r !== "number" ||
    typeof g !== "number" ||
    typeof b !== "number"
  ) {
    return null;
  }
  return [r, g, b];
}

export function lightPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const color = asRgb(component.properties.color) ?? [1, 1, 1];
  const lightKind = String(component.properties.lightKind ?? "point");
  const rows: PropertyRow[] = [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "enabled"),
      label: "Enabled",
      description: "Viewport light icons: white means operating as configured, yellow means requested shadows are limited or unavailable, and red means disabled or not illuminating. Color remains the authored lighting color.",
      value: component.properties.enabled !== false,
      onChange: (next) => update("enabled", next),
    },
    {
      kind: "color",
      id: rowId(actorId, component.id, "color"),
      label: "Color",
      value: color,
      onChange: (next) => update("color", next),
    },
    {
      ...sliderRow(actorId, component.id, "intensity", "Intensity", asNumber(component.properties.intensity, 1), LIGHT_RANGES.intensity.min, 16, update, INTENSITY_SLIDER_STEP),
      ...(lightKind === "directional" ? {} : { fieldMax: MAX_LAMP_INTENSITY }),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "lightKind"),
      label: "Light Kind",
      value: lightKind,
      options: [
        { value: "point", label: "Point" },
        { value: "spot", label: "Spot" },
        { value: "directional", label: "Directional" },
      ],
      onChange: (next) => update("lightKind", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "castShadows"),
      label: "Cast Shadows",
      value: component.properties.castShadows === true,
      onChange: (next) => update("castShadows", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "shadowPriority"),
      label: "Shadow Priority",
      value: asNumber(component.properties.shadowPriority, 0),
      defaultValue: 0,
      onChange: (next) => update("shadowPriority", next),
    },
  ];
  if (lightKind !== "directional") {
    rows.push({
      kind: "number",
      id: rowId(actorId, component.id, "range"),
      label: "Range",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.range, DEFAULT_LIGHT_RANGE),
      min: LIGHT_RANGES.range.min,
      onChange: (next) => update("range", next),
    });
  }
  if (lightKind === "spot") {
    rows.push(
      {
        kind: "number",
        id: rowId(actorId, component.id, "innerAngle"),
        label: "Inner Angle",
        unit: "deg",
        value: asNumber(component.properties.innerAngle, 30),
        ...LIGHT_RANGES.innerAngle,
        onChange: (next) => update("innerAngle", next),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "outerAngle"),
        label: "Outer Angle",
        unit: "deg",
        value: asNumber(component.properties.outerAngle, 45),
        ...LIGHT_RANGES.outerAngle,
        onChange: (next) => update("outerAngle", next),
      },
    );
  }
  rows.push(
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "color",
        "intensity",
        "lightKind",
        "range",
        "outerAngle",
        "innerAngle",
        "enabled",
        "castShadows",
        "shadowPriority",
      ]),
    ),
  );
  return rows;
}

export function light2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const properties = parseLight2DProperties(component.properties);
  const rows: PropertyRow[] = [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "enabled"),
      label: "Enabled",
      value: properties.enabled,
      onChange: (next) => update("enabled", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "lightKind"),
      label: "Light Kind",
      value: properties.lightKind,
      options: [
        { value: "point", label: "Point" },
        { value: "global", label: "Global" },
      ],
      onChange: (next) => update("lightKind", next),
    },
    {
      kind: "color",
      id: rowId(actorId, component.id, "color"),
      label: "Color",
      value: properties.color,
      onChange: (next) => update("color", next),
    },
    sliderRow(actorId, component.id, "intensity", "Intensity", properties.intensity, LIGHT_2D_RANGES.intensity.min, 16, update, INTENSITY_SLIDER_STEP),
  ];
  if (properties.lightKind === "point") {
    rows.push(
      {
        kind: "number",
        id: rowId(actorId, component.id, "radius"),
        label: "Radius",
        ...WORLD_LENGTH_ROW,
        value: properties.radius,
        min: LIGHT_2D_RANGES.radius.min,
        onChange: (next) => update("radius", next),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "innerRadius"),
        label: "Inner Radius",
        ...WORLD_LENGTH_ROW,
        value: properties.innerRadius,
        min: LIGHT_2D_RANGES.innerRadius.min,
        max: properties.radius,
        onChange: (next) => update("innerRadius", next),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "outerAngle"),
        label: "Outer Angle",
        description: "The cone points along the actor's up (+Y); 360 lights every direction.",
        unit: "deg",
        value: properties.outerAngle,
        ...LIGHT_2D_RANGES.outerAngle,
        onChange: (next) => update("outerAngle", next),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "innerAngle"),
        label: "Inner Angle",
        unit: "deg",
        value: properties.innerAngle,
        min: LIGHT_2D_RANGES.innerAngle.min,
        max: properties.outerAngle,
        onChange: (next) => update("innerAngle", next),
      },
      {
        kind: "boolean",
        id: rowId(actorId, component.id, "castShadows"),
        label: "Cast Shadows",
        description: "Shapes that block light cast shadows: Light Only shapes, Colliders, and Sprite shapes through Sprite Collision.",
        value: properties.castShadows,
        onChange: (next) => update("castShadows", next),
      },
    );
  }
  rows.push(...genericRows(actorId, component, update,
    new Set(["enabled", "lightKind", "color", "intensity", "radius", "innerRadius", "outerAngle", "innerAngle", "castShadows"])));
  return rows;
}

export function hemisphericFillLightPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const color = asRgb(component.properties.color) ?? [1, 1, 1];
  const groundColor = asRgb(component.properties.groundColor) ?? [0, 0, 0];
  return [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "enabled"),
      label: "Enabled",
      value: component.properties.enabled !== false,
      onChange: (next) => update("enabled", next),
    },
    {
      kind: "color",
      id: rowId(actorId, component.id, "color"),
      label: "Color",
      value: color,
      onChange: (next) => update("color", next),
    },
    {
      kind: "color",
      id: rowId(actorId, component.id, "groundColor"),
      label: "Ground Color",
      value: groundColor,
      onChange: (next) => update("groundColor", next),
    },
    sliderRow(
      actorId,
      component.id,
      "intensity",
      "Intensity",
      asNumber(component.properties.intensity, 0.9),
      LIGHT_RANGES.intensity.min,
      16,
      update,
      INTENSITY_SLIDER_STEP,
    ),
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["enabled", "color", "groundColor", "intensity"]),
    ),
  ];
}

export function areaRectLightPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const properties = parseAreaRectLightProperties(component.properties);
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled", value: properties.enabled,
      description: "Unshadowed: this light can illuminate through walls. It emits along the component's forward direction (+Z).", onChange: (next) => update("enabled", next) },
    ...(["width", "height"] as const).map((key): PropertyRow => ({ kind: "number", id: rowId(actorId, component.id, key), label: key === "width" ? "Width" : "Height", ...WORLD_LENGTH_ROW, value: properties[key], min: AREA_RECT_LIGHT_RANGES[key].min, description: "Actor and parent scale apply once. Sheared transforms are unsupported.", onChange: (next) => update(key, next) })),
    { kind: "color", id: rowId(actorId, component.id, "color"), label: "Color", value: properties.color, onChange: (next) => update("color", next) },
    { kind: "number", id: rowId(actorId, component.id, "intensity"), label: "Intensity", value: properties.intensity, min: AREA_RECT_LIGHT_RANGES.intensity.min, onChange: (next) => update("intensity", next) },
    { ...assetRow(actorId, component, "textureGuid", "Emission Texture", ["Texture"], update, context, "Choose Emission Texture", "Uniform Emission"),
      status: properties.textureGuid ? context.areaEmissionStatus?.(properties.textureGuid) : undefined },
  ];
}
