import {
  isOverlayPanelBoxClass, OVERLAY_SCALE_BOX_CLASS_ID, OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS, OVERLAY_SCALE_BOX_STRETCHES, OVERLAY_SIZE_BOX_CLASS_ID,
  OVERLAY_SIZE_BOX_KEYS, OVERLAY_UNIFORM_GRID_CLASS_ID, OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS, OVERLAY_WRAP_BOX_CLASS_ID, OVERLAY_WRAP_BOX_ORIENTATIONS,
  parseOverlayLayoutProperties, parseOverlayScaleBoxProperties, parseOverlaySizeBoxProperties, parseOverlayUniformGridProperties,
  parseOverlayWrapBoxProperties, type SerializedComponent,
} from "@haptic/core";
import { humanizePropertyLabel, type MarginValue, type PropertyRow } from "@haptic/editor-kit";
import { rangeLimits, LAYOUT_PIXEL_ROW, marginRow, type ComponentPropertyUpdate } from "./component-property-row-helpers";
import { CONTAINER_PADDING_DESCRIPTION, CONTAINER_PADDING_LABEL } from "./overlay-slot-property-rows";

const PADDING_KEYS = ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"] as const;

/**
 * The box rows of a Size Box, Scale Box, Wrap Box, Uniform Grid or Grid Panel (null for any other class): its own size
 * (Width / Height Mode and Width / Height; a Size Box has its optional overrides and desired-size bounds instead, as
 * text rows that are empty when unset, like Size Limits), Padding and its own settings. A Grid Panel's Column Fill and
 * Row Fill are lists, edited beside these rows (`GridPanelFillFields`).
 */
export function overlayPanelBoxPropertyRows(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate): PropertyRow[] | null {
  const { classId, properties } = component;
  if (!isOverlayPanelBoxClass(classId)) return null;
  const box = parseOverlayLayoutProperties(properties, classId);
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const number = (key: string, value: number): Extract<PropertyRow, { kind: "number" }> => ({ kind: "number", id: id(key), label: humanizePropertyLabel(key), value, ...rangeLimits(classId, key), onChange: (next) => update(key, next) });
  // Sizes, gaps and paddings are stored in pixels.
  const pixels = (key: string, value: number): PropertyRow => ({ ...number(key, value), ...LAYOUT_PIXEL_ROW });
  const select = (key: string, value: string, values: readonly string[]): PropertyRow => ({
    kind: "enum", id: id(key), label: humanizePropertyLabel(key), value, options: values.map((option) => ({ value: option, label: humanizePropertyLabel(option) })),
    onChange: (next) => update(key, next),
  });
  // An optional size: a number, or empty for none (stored as no value).
  const optional = (key: string, value: number | undefined): PropertyRow => ({
    kind: "text", id: id(key), label: humanizePropertyLabel(key), value: value === undefined ? "" : String(value), defaultValue: "", unit: LAYOUT_PIXEL_ROW.unit,
    onChange: (next) => {
      const trimmed = next.trim();
      if (!trimmed) { update(key, undefined); return; }
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed >= 0) update(key, parsed);
    },
  });
  const inset = (name: string, label: string, keys: readonly [string, string, string, string], values: MarginValue, description?: string) =>
    marginRow(actorId, component.id, name, label, keys, values, update, { min: 0, ...LAYOUT_PIXEL_ROW, ...(description ? { description } : {}) });
  const padding = inset("padding", CONTAINER_PADDING_LABEL, PADDING_KEYS, [box.paddingLeft, box.paddingTop, box.paddingRight, box.paddingBottom], CONTAINER_PADDING_DESCRIPTION);
  if (classId === OVERLAY_SIZE_BOX_CLASS_ID) {
    const sizes = parseOverlaySizeBoxProperties(properties);
    // An aspect ratio bound: a number above 0 (width ÷ height), or empty for none.
    const ratio = (key: string, value: number | undefined, description: string): PropertyRow => ({
      kind: "text", id: id(key), label: humanizePropertyLabel(key), value: value === undefined ? "" : String(value), defaultValue: "", description,
      onChange: (next) => {
        const trimmed = next.trim();
        if (!trimmed) { update(key, undefined); return; }
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed) && parsed > 0) update(key, parsed);
      },
    });
    return [...OVERLAY_SIZE_BOX_KEYS.map((key) => optional(key, sizes[key])),
      ratio("minAspectRatio", sizes.minAspectRatio, "Width ÷ height: content narrower than this is shortened to it. It never changes the box's own size."),
      ratio("maxAspectRatio", sizes.maxAspectRatio, "Width ÷ height: content wider than this is narrowed to it. It never changes the box's own size."),
      padding];
  }
  // A box's own size: its Width and Height, or its children's (Content). Fill is its slot's, like any element's.
  const rows: PropertyRow[] = [
    select("widthMode", box.widthMode, ["fixed", "content"]), ...(box.widthMode === "fixed" ? [pixels("width", box.width)] : []),
    select("heightMode", box.heightMode, ["fixed", "content"]), ...(box.heightMode === "fixed" ? [pixels("height", box.height)] : []),
  ];
  if (classId === OVERLAY_WRAP_BOX_CLASS_ID) {
    const wrap = parseOverlayWrapBoxProperties(properties);
    rows.push(select("orientation", wrap.orientation, OVERLAY_WRAP_BOX_ORIENTATIONS), pixels("gap", box.gap), pixels("lineGap", wrap.lineGap), optional("wrapSize", wrap.wrapSize));
  }
  rows.push(padding);
  if (classId === OVERLAY_SCALE_BOX_CLASS_ID) {
    const scale = parseOverlayScaleBoxProperties(properties);
    const user = scale.stretch === "userSpecified";
    rows.push(select("stretch", scale.stretch, OVERLAY_SCALE_BOX_STRETCHES), select("stretchDirection", scale.stretchDirection, OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS), {
      ...number("userSpecifiedScale", scale.userSpecifiedScale), defaultValue: 1, precision: 2, disabled: !user, ...(user ? {} : { status: "Used when Stretch is User Specified" }),
    });
  }
  if (classId === OVERLAY_UNIFORM_GRID_CLASS_ID) {
    const grid = parseOverlayUniformGridProperties(properties);
    rows.push(pixels("minDesiredSlotWidth", grid.minDesiredSlotWidth), pixels("minDesiredSlotHeight", grid.minDesiredSlotHeight),
      inset("slotPadding", "Slot Padding", OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS, OVERLAY_UNIFORM_GRID_SLOT_PADDING_KEYS.map((key) => grid[key]) as MarginValue));
  }
  return rows;
}
