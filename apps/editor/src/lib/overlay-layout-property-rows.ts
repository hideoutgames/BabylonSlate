import { OVERLAY_NAMED_SLOT_CLASS_ID, overlayNamedSlotName, parseOverlayContainerProperties, parseOverlayLayoutProperties, type SerializedComponent } from "@haptic/core";
import { humanizePropertyLabel, type ClassPickerEntry, type MarginValue, type PropertyRow } from "@haptic/editor-kit";
import { engineClassDisplayName } from "./code-members";
import { rangeLimits, LAYOUT_PIXEL_ROW, marginRow, type ComponentPropertyUpdate } from "./component-property-row-helpers";
import { CONTAINER_PADDING_DESCRIPTION, CONTAINER_PADDING_LABEL } from "./overlay-slot-property-rows";
import { overlayPanelBoxPropertyRows } from "./overlay-panel-box-property-rows";
import { overlayVisualStylePropertyRows } from "./overlay-visual-style-property-rows";

/** Four-sided insets (pixels) edited as one Padding-style field: the keys of each side, Left, Top, Right, Bottom. */
const INSETS = {
  padding: ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"],
  inset: ["insetLeft", "insetTop", "insetRight", "insetBottom"],
} as const;

/** A layout box's rows, its Opacity last (every box has one; a Mask and a Spacer, which hold no visuals, have only their size). */
export function overlayLayoutPropertyRows(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate, classes: readonly ClassPickerEntry[] = [],
  classAssetGuid?: (classId: string) => string | undefined): PropertyRow[] {
  return [...boxRows(actorId, component, update, classes, classAssetGuid), ...overlayVisualStylePropertyRows(actorId, component, update)];
}

function boxRows(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate, classes: readonly ClassPickerEntry[],
  classAssetGuid?: (classId: string) => string | undefined): PropertyRow[] {
  const props = { ...parseOverlayLayoutProperties(component.properties, component.classId), ...parseOverlayContainerProperties(component.properties) };
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const number = (key: keyof typeof props): PropertyRow => ({ kind: "number", id: id(key), label: humanizePropertyLabel(key), value: Number(props[key]), ...rangeLimits(component.classId, key), onChange: value => update(key, value) });
  // Sizes, gaps, insets and scroll offsets are stored in pixels.
  const pixels = (key: keyof typeof props): PropertyRow => ({ ...number(key), ...LAYOUT_PIXEL_ROW });
  const select = (key: keyof typeof props, values: string[], label?: string): PropertyRow => ({ kind: "enum", id: id(key), label: label ?? humanizePropertyLabel(key), value: String(props[key]), options: values.map(value => ({ value, label: humanizePropertyLabel(value) })), onChange: value => update(key, value) });
  const bool = (key: keyof typeof props): PropertyRow => ({ kind: "boolean", id: id(key), label: humanizePropertyLabel(key), value: Boolean(props[key]), onChange: value => update(key, value) });
  const inset = (name: keyof typeof INSETS, label: string): PropertyRow =>
    marginRow(actorId, component.id, name, label, INSETS[name], INSETS[name].map(key => Number(props[key])) as MarginValue, update,
      { min: 0, ...LAYOUT_PIXEL_ROW, ...(name === "padding" ? { description: CONTAINER_PADDING_DESCRIPTION } : {}) });
  if (component.classId === "2DMaskComponent" || component.classId === "2DSpacerComponent") return [pixels("width"), pixels("height")];
  // A Named Slot is always its content: no Width or Height of its own.
  if (component.classId === OVERLAY_NAMED_SLOT_CLASS_ID) {
    const name = overlayNamedSlotName(component);
    return [{ kind: "text", id: id("slotName"), label: "Slot Name", value: name, onChange: value => update("slotName", value) }, inset("padding", CONTAINER_PADDING_LABEL)];
  }
  const panelBox = overlayPanelBoxPropertyRows(actorId, component, update);
  if (panelBox) return panelBox;
  // A box's own size: its Width and Height, or its children's (Content). Fill is its slot's, like any element's.
  const rows: PropertyRow[] = [select("widthMode", ["fixed", "content"]), ...(props.widthMode === "fixed" ? [pixels("width")] : []), select("heightMode", ["fixed", "content"]), ...(props.heightMode === "fixed" ? [pixels("height")] : [])];
  const stack = component.classId === "2DVerticalBoxComponent" || component.classId === "2DHorizontalBoxComponent" || component.classId === "2DScrollBoxComponent";
  rows.push(...(stack || component.classId.startsWith("2DVirtualized") ? [pixels("gap")] : []), inset("padding", CONTAINER_PADDING_LABEL));
  const virtual = component.classId === "2DVirtualizedListComponent" || component.classId === "2DVirtualizedGridComponent";
  if (component.classId === "2DScrollBoxComponent" || virtual) rows.push(select("scrollAxis", component.classId === "2DVirtualizedGridComponent" ? ["vertical"] : virtual ? ["vertical", "horizontal"] : ["vertical", "horizontal", "both"]), pixels("scrollX"), pixels("scrollY"));
  if (virtual) {
    rows.push({ kind: "enum", id: id("itemClassId"), label: "Item Class", value: props.itemClassId ?? "", openGuid: props.itemClassId ? classAssetGuid?.(props.itemClassId) ?? null : null, options: [{ value: "", label: "None" }, ...classes.map(entry => ({ value: entry.id, label: entry.group === "Engine" ? engineClassDisplayName(entry.id) : humanizePropertyLabel(entry.name) }))], onChange: value => update("itemClassId", value || null) }, number("itemCount"), pixels("itemWidth"), pixels("itemHeight"), number("overscan"));
    if (component.classId === "2DVirtualizedGridComponent") rows.push(number("columns"));
  }
  if (component.classId === "2DSafeAreaComponent") rows.push(...(["useSafeArea", "safeLeft", "safeRight", "safeTop", "safeBottom"] as const).map(bool), inset("inset", "Inset"));
  return rows;
}
