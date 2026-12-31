import { UI_CONTROL_2D_DISABLED_MATERIAL_KEY, authoredUIControl2DRange, parseUIControl2DProperties, UI_TEXT_INPUT_TYPES, UI_TEXT_INPUT_TYPE_LABELS, uiControl2DVisualParts, type SerializedComponent } from "@haptic/core";
import { colorFromHex, colorToHex, humanizePropertyLabel, type PropertyRow } from "@haptic/editor-kit";
import type { ComponentPropertyContext } from "./component-property-rows";
import { focusPropertyRows } from "./focus-property-rows";
import { overlayVisualStylePropertyRows } from "./overlay-visual-style-property-rows";
import { rowOptions, rangeLimits, LAYOUT_PIXEL_ROW } from "./component-property-row-helpers";

/** Shared, typed control authoring for placed actors and Class prefabs. */
export function uiControlPropertyRows(actorId: string, component: SerializedComponent, update: (key: string, value: unknown) => void, context: ComponentPropertyContext, asset: (key: string, label: string, types: string[]) => PropertyRow): PropertyRow[] {
  const p = parseUIControl2DProperties(component.classId, component.properties);
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const number = (key: keyof typeof p, limits: { min?: number; max?: number } = rangeLimits(component.classId, key)): PropertyRow => ({ kind: "number", id: id(key), label: humanizePropertyLabel(key), value: Number(p[key]), ...limits, onChange: value => update(key, value) });
  const bool = (key: keyof typeof p): PropertyRow => ({ kind: "boolean", id: id(key), label: humanizePropertyLabel(key), value: Boolean(p[key]), onChange: value => update(key, value) });
  // Width, Height and Font Size are stored in pixels.
  const pixels = (key: "width" | "height" | "fontSize"): PropertyRow => ({ ...number(key), ...LAYOUT_PIXEL_ROW });
  const text = (key: keyof typeof p): PropertyRow => ({ kind: "text", id: id(key), label: humanizePropertyLabel(key), value: String(p[key]), onChange: value => update(key, value) });
  const rows: PropertyRow[] = [bool("enabled"), pixels("width"), pixels("height")];
  const kind = component.classId;
  const range = kind === "2DRangeSliderComponent";
  const slider = kind === "2DSliderComponent" || range;
  const numeric = kind === "2DNumericInputComponent";
  const progress = kind === "2DProgressBarComponent";
  if (slider || numeric || progress) {
    const authored = authoredUIControl2DRange(kind, component.properties);
    rows.push({ ...number("min"), value: authored.min } as PropertyRow, { ...number("max"), value: authored.max } as PropertyRow);
    rows.push(number("step"));
    rows.push(...(range ? [number("lowerValue", { min: p.min, max: p.upperValue }), number("upperValue", { min: p.lowerValue, max: p.max })] : [number("value", { min: p.min, max: p.max })]));
  }
  if (slider || progress) rows.push({ kind: "enum", id: id("orientation"), label: "Orientation", value: p.orientation, options: rowOptions(kind, "orientation"), onChange: value => update("orientation", value) });
  if (["2DCheckboxComponent", "2DRadioButtonComponent", "2DToggleComponent"].includes(kind)) rows.push(bool("checked"));
  if (kind === "2DRadioButtonComponent") rows.push(text("group"));
  if (kind === "2DTextInputComponent") {
    rows.push(text("text"), text("placeholder"),
      { kind: "enum", id: id("inputType"), label: "Input Type", value: p.inputType, defaultValue: "text", verbatim: true,
        options: UI_TEXT_INPUT_TYPES.map((value) => ({ value, label: UI_TEXT_INPUT_TYPE_LABELS[value] })), onChange: value => update("inputType", value) },
      number("maxLength"), bool("readOnly"));
  }
  if (numeric) rows.push(bool("readOnly"));
  if (kind === "2DDropdownComponent") rows.push(text("placeholder"), number("selectedIndex", { ...rangeLimits(kind, "selectedIndex"), max: p.options.length - 1 }));
  if (kind === "2DTextInputComponent" || numeric || kind === "2DDropdownComponent") {
    rows.push(pixels("fontSize"), { kind: "color", id: id("textColor"), label: "Text Color", value: colorFromHex(p.textColor), defaultValue: colorFromHex(parseUIControl2DProperties(kind, {}).textColor), onChange: value => update("textColor", colorToHex(value)) });
  }
  rows.push(...overlayVisualStylePropertyRows(actorId, component, update));
  for (const part of uiControl2DVisualParts(kind)) {
    rows.push(asset(`${part}MaterialGuid`, `${humanizePropertyLabel(part)} Material`, ["Material", "MaterialInstance"]), asset(`${part}TextureGuid`, `${humanizePropertyLabel(part)} Texture`, ["Texture"]));
    if (part === "background") rows.push({ ...asset(UI_CONTROL_2D_DISABLED_MATERIAL_KEY, "Disabled Material", ["Material", "MaterialInstance"]), description: "Drawn in place of the background while Enabled is off." });
  }
  if (!progress) rows.push(...focusPropertyRows(actorId, component, update, context.focusTargets));
  return rows;
}
