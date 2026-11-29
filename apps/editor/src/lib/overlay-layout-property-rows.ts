import { parseOverlayContainerProperties, parseOverlayLayoutProperties, type SerializedComponent } from "@haptic/core";
import { humanizePropertyLabel, type AlignmentOption, type ClassPickerEntry, type MarginValue, type PropertyRow } from "@haptic/editor-kit";
import { marginRow, type ComponentPropertyUpdate } from "./component-property-row-helpers";

/** A layout box's child alignment along each axis, as the Alignment control offers it. */
const BOX_ALIGNMENT_OPTIONS: readonly AlignmentOption[] = [
  { value: "start", label: "Start", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "end", label: "End", glyph: "end" },
  { value: "stretch", label: "Stretch", glyph: "fill" },
];

/** Four-sided insets edited as one Margin field: the keys of each side, Left, Top, Right, Bottom. */
const INSETS = {
  padding: ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"],
  inset: ["insetLeft", "insetTop", "insetRight", "insetBottom"],
} as const;

export function overlayLayoutPropertyRows(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate, classes: readonly ClassPickerEntry[] = []): PropertyRow[] {
  const props = { ...parseOverlayLayoutProperties(component.properties, component.classId), ...parseOverlayContainerProperties(component.properties) };
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const number = (key: keyof typeof props, min = 0): PropertyRow => ({ kind: "number", id: id(key), label: humanizePropertyLabel(key), value: Number(props[key]), min, onChange: value => update(key, value) });
  const select = (key: keyof typeof props, values: string[], label?: string): PropertyRow => ({ kind: "enum", id: id(key), label: label ?? humanizePropertyLabel(key), value: String(props[key]), options: values.map(value => ({ value, label: humanizePropertyLabel(value) })), onChange: value => update(key, value) });
  const bool = (key: keyof typeof props): PropertyRow => ({ kind: "boolean", id: id(key), label: humanizePropertyLabel(key), value: Boolean(props[key]), onChange: value => update(key, value) });
  const alignment = (key: "horizontalAlignment" | "verticalAlignment", axis: "horizontal" | "vertical"): PropertyRow => ({
    kind: "alignment", id: id(key), label: humanizePropertyLabel(key), axis, options: BOX_ALIGNMENT_OPTIONS, value: props[key],
    onChange: value => { if (value !== null) update(key, value); },
  });
  const inset = (name: keyof typeof INSETS, label: string): PropertyRow =>
    marginRow(actorId, component.id, name, label, INSETS[name], INSETS[name].map(key => Number(props[key])) as MarginValue, update, { min: 0 });
  if (component.classId === "2DMaskComponent") return [number("width"), number("height")];
  const rows: PropertyRow[] = [select("widthMode", ["fixed", "content", "fill"]), ...(props.widthMode === "fixed" || component.classId === "2DSpacerComponent" ? [number("width")] : []), select("heightMode", ["fixed", "content", "fill"]), ...(props.heightMode === "fixed" || component.classId === "2DSpacerComponent" ? [number("height")] : []), number("fillWeight")];
  if (component.classId === "2DSpacerComponent") return rows;
  rows.push(number("gap"), alignment("horizontalAlignment", "horizontal"), alignment("verticalAlignment", "vertical"), inset("padding", "Padding"));
  const virtual = component.classId === "2DVirtualizedListComponent" || component.classId === "2DVirtualizedGridComponent";
  if (component.classId === "2DScrollBoxComponent" || virtual) rows.push(select("scrollAxis", component.classId === "2DVirtualizedGridComponent" ? ["vertical"] : virtual ? ["vertical", "horizontal"] : ["vertical", "horizontal", "both"]), number("scrollX"), number("scrollY"));
  if (virtual) {
    rows.push({ kind: "enum", id: id("itemClassId"), label: "Item Class", value: props.itemClassId ?? "", options: [{ value: "", label: "None" }, ...classes.map(entry => ({ value: entry.id, label: humanizePropertyLabel(entry.name) }))], onChange: value => update("itemClassId", value || null) }, number("itemCount"), number("itemWidth", 0.001), number("itemHeight", 0.001), number("overscan"));
    if (component.classId === "2DVirtualizedGridComponent") rows.push(number("columns"));
  }
  if (component.classId === "2DSafeAreaComponent") rows.push(...(["useSafeArea", "safeLeft", "safeRight", "safeTop", "safeBottom"] as const).map(bool), inset("inset", "Inset"));
  return rows;
}
