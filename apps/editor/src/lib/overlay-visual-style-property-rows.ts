import { isUIControl2DClass, OVERLAY_OPACITY_RANGE, parseOverlayVisualStyle, supportsOverlayOpacity, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { rowId } from "./component-property-row-helpers";

/** The properties the rows below edit: class builders leave them out of their generic rows. */
export const OVERLAY_VISUAL_STYLE_KEYS: readonly string[] = ["tint", "opacity"];

/** 2D components that show a Tint row; every other 2D element with an Opacity (`supportsOverlayOpacity`) shows Opacity alone. */
const TINTED_CLASSES = new Set(["2DTextureComponent", "2DMaterialComponent", "2DPanelComponent", "2DBackgroundBlurComponent"]);

function showsTint(classId: string): boolean {
  return TINTED_CLASSES.has(classId) || isUIControl2DClass(classId);
}

/**
 * A 2D element's Tint and Opacity (`OverlayVisualStyle`), for the end of its class's own rows: Tint (where its class
 * shows one), then Opacity, which a container (a layout box, Button or Post-Processing Panel) has too. Nothing for a
 * class without an Opacity.
 */
export function overlayVisualStylePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
): PropertyRow[] {
  if (!supportsOverlayOpacity(component.classId)) return [];
  const style = parseOverlayVisualStyle(component.properties);
  const rows: PropertyRow[] = [];
  if (showsTint(component.classId)) {
    rows.push({
      kind: "color4", id: rowId(actorId, component.id, "tint"), label: "Tint", value: style.tint, defaultValue: [1, 1, 1, 1],
      onChange: (value) => update("tint", value),
    });
  }
  rows.push({
    kind: "number", id: rowId(actorId, component.id, "opacity"), label: "Opacity", value: style.opacity, defaultValue: 1, ...OVERLAY_OPACITY_RANGE,
    onChange: (value) => update("opacity", value),
  });
  return rows;
}
