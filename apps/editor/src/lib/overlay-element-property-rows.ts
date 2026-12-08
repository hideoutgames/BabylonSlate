import {
  BACKGROUND_BLUR_MAX_STRENGTH,
  DEFAULT_BACKGROUND_BLUR_STRENGTH,
  OVERLAY_BUTTON_MATERIAL_KEYS,
  OVERLAY_BUTTON_STATE_LABELS,
  OVERLAY_BUTTON_STATES,
  parseBackgroundBlurProperties,
  parseJoystick2DProperties,
  parseOverlayPanelProperties,
  parsePostProcessingPanelProperties,
  SCENE_LAYER_ANCHOR_LABELS,
  SCENE_LAYER_ANCHORS,
  SCENE_LAYER_HIT_TEST_LABELS,
  SCENE_LAYER_HIT_TESTS,
  SCENE_LAYER_PANEL_SOURCE_LABELS,
  SCENE_LAYER_PANEL_SOURCES,
  type SerializedComponent,
} from "@haptic/core";
import type { MarginValue, PropertyRow } from "@haptic/editor-kit";
import {
  assetRow,
  genericRows,
  LAYOUT_PIXEL_ROW,
  marginRow,
  rowId,
  sliderRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";
import { focusPropertyRows } from "./focus-property-rows";
import { OVERLAY_VISUAL_STYLE_KEYS, overlayVisualStylePropertyRows } from "./overlay-visual-style-property-rows";

export function anchor2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const current = String(component.properties.anchor ?? "center");
  return [
    {
      kind: "anchor-grid",
      id: rowId(actorId, component.id, "anchor"),
      label: "Anchor",
      value: current,
      options: SCENE_LAYER_ANCHORS.map((value) => ({
        value,
        label: SCENE_LAYER_ANCHOR_LABELS[value],
      })),
      onChange: (next) => update("anchor", next),
    },
    // Offsets are stored in pixels.
    ...(["offsetX", "offsetY"] as const).map((key): PropertyRow => ({
      kind: "number", id: rowId(actorId, component.id, key), label: key === "offsetX" ? "Offset X" : "Offset Y",
      value: typeof component.properties[key] === "number" ? component.properties[key] : 0, defaultValue: 0, ...LAYOUT_PIXEL_ROW,
      onChange: (next) => update(key, next),
    })),
    ...genericRows(actorId, component, update, new Set(["anchor", "offsetX", "offsetY"])),
  ];
}

export function joystick2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const joystick = parseJoystick2DProperties(component.properties);
  const numeric = (property: "radius" | "joystickRadius" | "deadZone", label: string, min: number, max?: number): PropertyRow => ({
    kind: "number", id: rowId(actorId, component.id, property), label, value: joystick[property], min, max,
    // The radii are stored in pixels.
    ...(property === "deadZone" ? {} : LAYOUT_PIXEL_ROW),
    onChange: value => update(property, value),
  });
  const axis = (property: "horizontalControl" | "verticalControl", label: string): PropertyRow => ({
    kind: "enum", id: rowId(actorId, component.id, property), label, value: joystick[property],
    options: [
      { value: "joystick-x", label: "Joystick X" }, { value: "joystick-y", label: "Joystick Y" },
      { value: "dpad-x", label: "D-Pad X" }, { value: "dpad-y", label: "D-Pad Y" },
    ],
    description: "Select the Touch binding used by your Input Axis asset.",
    onChange: value => update(property, value),
  });
  return [
    { kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled", value: joystick.enabled, onChange: value => update("enabled", value) },
    assetRow(actorId, component, "backgroundMaterialGuid", "Background Material", ["Material", "MaterialInstance"], update, context, "Pick Background Material", "None", "ui"),
    assetRow(actorId, component, "joystickMaterialGuid", "Joystick Material", ["Material", "MaterialInstance"], update, context, "Pick Joystick Material", "None", "ui"),
    numeric("radius", "Background Radius", 1),
    numeric("joystickRadius", "Joystick Radius", 1, joystick.radius * 0.95),
    ...overlayVisualStylePropertyRows(actorId, component, update),
    numeric("deadZone", "Dead Zone", 0, 0.99),
    axis("horizontalControl", "Horizontal Axis"), axis("verticalControl", "Vertical Axis"),
  ];
}

/** 2D Button, 2D Texture and 2D Material. */
export function visual2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const hitTest = String(
    component.properties.hitTest ??
      (component.classId === "2DButtonComponent" ? "block" : "ignore"),
  );
  const assetProperty =
    component.classId === "2DMaterialComponent"
      ? "materialGuid"
      : component.classId === "2DTextureComponent"
        ? "textureGuid"
        : null;
  const assetRows = assetProperty
    ? [
        assetRow(
          actorId,
          component,
          assetProperty,
          assetProperty === "materialGuid" ? "Material" : "Texture",
          assetProperty === "materialGuid" ? ["Material", "MaterialInstance"] : ["Texture"],
          update,
          context,
          assetProperty === "materialGuid"
            ? "Pick Material"
            : "Pick Texture",
          "None",
          assetProperty === "materialGuid" ? "ui" : undefined,
        ),
      ]
    : [];
  const button = component.classId === "2DButtonComponent";
  // A button's Material per state, each a User Interface Material, all empty by default; then Is Enabled.
  const buttonRows: PropertyRow[] = button
    ? [
        ...OVERLAY_BUTTON_STATES.map((state) => assetRow(actorId, component, OVERLAY_BUTTON_MATERIAL_KEYS[state], `${OVERLAY_BUTTON_STATE_LABELS[state]} Material`,
          ["Material", "MaterialInstance"], update, context, `Pick ${OVERLAY_BUTTON_STATE_LABELS[state]} Material`, "None", "ui")),
        {
          kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Is Enabled", value: component.properties.enabled !== false, defaultValue: true,
          description: "Off, the button takes no clicks, hover or focus and draws its Disabled Material.",
          onChange: (next) => update("enabled", next),
        },
      ]
    : [];
  return [
    ...assetRows,
    ...buttonRows,
    ...overlayVisualStylePropertyRows(actorId, component, update),
    ...(component.classId === "2DButtonComponent" ? focusPropertyRows(actorId, component, update, context.focusTargets) : []),
    {
      kind: "enum",
      id: rowId(actorId, component.id, "hitTest"),
      label: "Hit Test",
      value: hitTest,
      options: SCENE_LAYER_HIT_TESTS.map((value) => ({
        value,
        label: SCENE_LAYER_HIT_TEST_LABELS[value],
      })),
      onChange: (next) => update("hitTest", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "hitTest",
        ...OVERLAY_VISUAL_STYLE_KEYS,
        ...(assetProperty ? [assetProperty] : []),
        ...(component.classId === "2DButtonComponent" ? ["focusEnabled", "focusInitial", "focusUp", "focusDown", "focusLeft", "focusRight", "focused", "hovered", "pressed", "enabled", ...Object.values(OVERLAY_BUTTON_MATERIAL_KEYS)] : []),
      ]),
    ),
  ];
}

/** 2D Background Blur: Blur Strength and Corner Radius, then its Tint, Opacity and Hit Test. */
export function backgroundBlurPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const parsed = parseBackgroundBlurProperties(component.properties);
  return [
    sliderRow(actorId, component.id, "blurStrength", "Blur Strength", parsed.blurStrength, 0, BACKGROUND_BLUR_MAX_STRENGTH, update, 1,
      DEFAULT_BACKGROUND_BLUR_STRENGTH),
    ...overlayVisualStylePropertyRows(actorId, component, update),
    {
      kind: "number", id: rowId(actorId, component.id, "cornerRadius"), label: "Corner Radius", value: parsed.cornerRadius, min: 0, defaultValue: 0,
      onChange: (value) => update("cornerRadius", value),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "hitTest"),
      label: "Hit Test",
      value: String(component.properties.hitTest ?? "ignore"),
      options: SCENE_LAYER_HIT_TESTS.map((value) => ({ value, label: SCENE_LAYER_HIT_TEST_LABELS[value] })),
      onChange: (next) => update("hitTest", next),
    },
    ...genericRows(actorId, component, update, new Set(["blurStrength", "cornerRadius", "hitTest", ...OVERLAY_VISUAL_STYLE_KEYS])),
  ];
}

export function postProcessingPanelPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const parsed = parsePostProcessingPanelProperties(component.properties);
  return [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "enabled"),
      label: "Enabled",
      value: parsed.enabled,
      description: "Off, the actors inside draw as under a plain parent, at no extra cost.",
      onChange: (value) => update("enabled", value),
    },
    {
      ...assetRow(actorId, component, "materialGuid", "Material", ["Material", "MaterialInstance"], update, context,
        "Pick Post-Process Material", "None", "postProcess"),
      description: "Runs in Play over this actor and everything under it, cut to the panel's rectangle.",
    },
    ...genericRows(actorId, component, update, new Set(["enabled", "materialGuid", ...OVERLAY_VISUAL_STYLE_KEYS])),
    ...overlayVisualStylePropertyRows(actorId, component, update),
  ];
}

const NINE_SLICE_MARGIN_KEYS = ["marginLeft", "marginTop", "marginRight", "marginBottom"] as const;

export function panel2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const parsed = parseOverlayPanelProperties(component.properties);
  const assetProperty =
    parsed.source === "material" ? "materialGuid" : "textureGuid";
  return [
    {
      kind: "enum",
      id: rowId(actorId, component.id, "source"),
      label: "Source",
      value: parsed.source,
      options: SCENE_LAYER_PANEL_SOURCES.map((value) => ({
        value,
        label: SCENE_LAYER_PANEL_SOURCE_LABELS[value],
      })),
      onChange: (next) => update("source", next),
    },
    assetRow(
      actorId,
      component,
      assetProperty,
      parsed.source === "material" ? "Material" : "Texture",
      parsed.source === "material" ? ["Material", "MaterialInstance"] : ["Texture"],
      update,
      context,
      parsed.source === "material" ? "Pick Material" : "Pick Texture",
      "None",
      parsed.source === "material" ? "ui" : undefined,
    ),
    // Nine-slice borders as fractions of the source, each side 0 to 1.
    marginRow(
      actorId,
      component.id,
      "nineSliceMargin",
      "Nine Slice Margin",
      NINE_SLICE_MARGIN_KEYS,
      NINE_SLICE_MARGIN_KEYS.map((key) => parsed[key]) as MarginValue,
      update,
      { min: 0, max: 1, defaultValue: [0, 0, 0, 0] },
    ),
    ...overlayVisualStylePropertyRows(actorId, component, update),
    {
      kind: "enum",
      id: rowId(actorId, component.id, "hitTest"),
      label: "Hit Test",
      value: parsed.hitTest,
      options: SCENE_LAYER_HIT_TESTS.map((value) => ({
        value,
        label: SCENE_LAYER_HIT_TEST_LABELS[value],
      })),
      onChange: (next) => update("hitTest", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "source",
        "textureGuid",
        "materialGuid",
        "marginLeft",
        "marginRight",
        "marginTop",
        "marginBottom",
        "hitTest",
        ...OVERLAY_VISUAL_STYLE_KEYS,
      ]),
    ),
  ];
}
