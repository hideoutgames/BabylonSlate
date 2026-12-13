import { useState } from "react";
import { OVERLAY_CANVAS_ANCHOR_PRESETS, SCENE_LAYER_ANCHOR_LABELS, SCENE_LAYER_ANCHORS } from "@haptic/core";
import { PanelFrame, PropertyGrid, type AlignmentOption, type AnchorGridOption, type MarginValue } from "@haptic/editor-kit";

const HORIZONTAL: AlignmentOption[] = [
  { value: "left", label: "Left", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "right", label: "Right", glyph: "end" },
  { value: "fill", label: "Fill", glyph: "fill" },
];
const VERTICAL: AlignmentOption[] = [
  { value: "top", label: "Top", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "bottom", label: "Bottom", glyph: "end" },
  { value: "fill", label: "Fill", glyph: "fill" },
];
const TEXT: AlignmentOption[] = [
  { value: "left", label: "Left", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "right", label: "Right", glyph: "end" },
  { value: "justify", label: "Justify", glyph: "justify" },
];

const ANCHORS: AnchorGridOption[] = SCENE_LAYER_ANCHORS.map((anchor) => ({ value: anchor, label: SCENE_LAYER_ANCHOR_LABELS[anchor] }));
const CANVAS_PRESETS: AnchorGridOption[] = OVERLAY_CANVAS_ANCHOR_PRESETS.map((preset) => ({ value: preset.id, label: preset.label, mark: { min: preset.min, max: preset.max } }));

/** Gallery: Alignment, Anchor and Margin rows, with the unset (inherited), mixed and disabled states. */
export function GalleryAlignmentAndMargin() {
  const [horizontal, setHorizontal] = useState<string | null>(null);
  const [vertical, setVertical] = useState<string | null>("top");
  const [text, setText] = useState<string | null>("left");
  const [canvasPreset, setCanvasPreset] = useState("topStretch");
  const [margin, setMargin] = useState<MarginValue>([0.15, 0, 0, 0.13]);
  const [border, setBorder] = useState<MarginValue>([0.25, 0.25, 0.25, 0.25]);
  const [anchor, setAnchor] = useState("topLeft");
  // Two selected elements whose Top and Bottom differ: the combined field reads 0.15, —, 0, —.
  const [paddings, setPaddings] = useState<MarginValue[]>([[0.15, 1, 0, 0.5], [0.15, 2, 0, 0.75]]);
  const paddingSides = [0, 1, 2, 3].map((side) => paddings.some((item) => item[side] !== paddings[0]![side]));
  return (
    <div className="rounded-lg border border-border">
      <PanelFrame title="Alignment and margin" data-testid="gallery-alignment-margin">
        <PropertyGrid
          rows={[
            {
              kind: "alignment", id: "gallery-align-horizontal", label: "Horizontal Alignment", axis: "horizontal",
              options: HORIZONTAL, value: horizontal, inheritedValue: "center", defaultValue: null, onChange: setHorizontal,
            },
            {
              kind: "alignment", id: "gallery-align-vertical", label: "Vertical Alignment", axis: "vertical",
              options: VERTICAL, value: vertical, inheritedValue: "center", defaultValue: null, onChange: setVertical,
            },
            {
              kind: "alignment", id: "gallery-align-text", label: "Text Alignment", axis: "horizontal", variant: "text",
              options: TEXT, value: text, defaultValue: "left", onChange: (next) => setText(next ?? "left"),
            },
            {
              kind: "alignment", id: "gallery-align-mixed", label: "Mixed Alignment", axis: "vertical",
              options: VERTICAL, value: "top", mixed: true, onChange: () => {},
            },
            {
              kind: "alignment", id: "gallery-align-disabled", label: "Disabled Alignment", axis: "horizontal",
              options: HORIZONTAL.slice(0, 3), value: "center", disabled: true, onChange: () => {},
            },
            { kind: "anchor-grid", id: "gallery-anchor", label: "Anchor", options: ANCHORS, value: anchor, defaultValue: "center", onChange: setAnchor },
            { kind: "anchor-grid", id: "gallery-anchor-mixed", label: "Mixed Anchor", options: ANCHORS, value: "center", mixed: true, onChange: () => {} },
            { kind: "anchor-grid", id: "gallery-anchor-disabled", label: "Disabled Anchor", options: ANCHORS, value: "bottomRight", disabled: true, onChange: () => {} },
            { kind: "anchor-grid", id: "gallery-canvas-anchors", label: "Anchors", columns: 4, options: CANVAS_PRESETS, value: canvasPreset, onChange: setCanvasPreset },
            { kind: "margin", id: "gallery-margin", label: "Margin", value: margin, defaultValue: [0, 0, 0, 0], min: 0, onChange: setMargin },
            { kind: "margin", id: "gallery-margin-border", label: "Nine-Slice Margin", value: border, min: 0, max: 1, onChange: setBorder },
            {
              kind: "margin", id: "gallery-margin-mixed", label: "Mixed Padding", value: paddings[0]!, min: 0,
              mixed: paddingSides.some(Boolean), mixedSides: paddingSides, itemValues: paddings,
              onChange: (value) => setPaddings((items) => items.map(() => value)), onItemValuesChange: setPaddings,
            },
          ]}
        />
      </PanelFrame>
    </div>
  );
}
