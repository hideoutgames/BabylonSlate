import {
  MAX_TEXT2D_PIXEL_SCALE,
  parseText2DProperties,
  parseText3DProperties,
  resolveText2DRenderer,
  SCENE_LAYER_HIT_TEST_LABELS,
  SCENE_LAYER_HIT_TESTS,
  TEXT2D_ALIGNMENT_LABELS,
  TEXT2D_ALIGNMENTS,
  TEXT2D_OVERFLOW_POLICIES,
  TEXT2D_OVERFLOW_POLICY_LABELS,
  TEXT2D_RENDERER_LABELS,
  TEXT2D_RENDERERS,
  TEXT2D_VERTICAL_ALIGNMENT_LABELS,
  TEXT2D_VERTICAL_ALIGNMENTS,
  TEXT3D_ALIGNMENT_LABELS,
  TEXT3D_ALIGNMENTS,
  text2DEffectiveFontGuid,
  text2dMsdfDescription,
  text2dMsdfStatus,
  type SerializedComponent,
  UNITS_PER_METRE,
} from "@haptic/core";
import type { AlignmentGlyph, AlignmentOption, PropertyRow } from "@haptic/editor-kit";
import {
  assetRow,
  genericRows,
  rowId,
  sliderRow,
  unlitCastShadowsRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";
import { richTextAppearPropertyRows } from "./rich-text-appear-property-rows";
import { OVERLAY_VISUAL_STYLE_KEYS, overlayVisualStylePropertyRows } from "./overlay-visual-style-property-rows";

const TEXT_ALIGNMENT_GLYPHS: Record<string, AlignmentGlyph> = { left: "start", top: "start", center: "center", right: "end", bottom: "end" };

/** Text alignments as the Alignment control offers them. */
function alignmentOptions<V extends string>(values: readonly V[], labels: Record<V, string>): AlignmentOption[] {
  return values.map((value) => ({ value, label: labels[value], glyph: TEXT_ALIGNMENT_GLYPHS[value] ?? "center" }));
}

export function text3DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const parsed = parseText3DProperties(component.properties);
  const hasFacetype = Boolean(
    parsed.fontAssetGuid && context.fontHasFacetype?.(parsed.fontAssetGuid),
  );
  const rows: PropertyRow[] = [
    {
      ...sliderRow(
        actorId,
        component.id,
        "size",
        "Size",
        parsed.size,
        0.01 * UNITS_PER_METRE,
        100 * UNITS_PER_METRE,
        update,
        1,
        UNITS_PER_METRE,
      ),
    },
    {
      kind: "color",
      id: rowId(actorId, component.id, "color"),
      label: "Color",
      value: parsed.color,
      defaultValue: [1, 1, 1],
      onChange: (next) => update("color", next),
    },
    {
      kind: "alignment",
      id: rowId(actorId, component.id, "alignment"),
      label: "Alignment",
      axis: "horizontal",
      variant: "text",
      value: parsed.alignment,
      defaultValue: "left",
      options: alignmentOptions(TEXT3D_ALIGNMENTS, TEXT3D_ALIGNMENT_LABELS),
      onChange: (next) => update("alignment", next ?? "left"),
    },
    assetRow(
      actorId,
      component,
      "fontAssetGuid",
      "Font",
      ["Font"],
      update,
      context,
      "Pick Font",
    ),
    unlitCastShadowsRow(actorId, component, update),
  ];
  if (!hasFacetype) {
    rows.push({
      kind: "text",
      id: rowId(actorId, component.id, "typeface-note"),
      label: "Typeface",
      value: "Built-in",
      status: parsed.fontAssetGuid ? "This Font has no typeface data for 3D Text. Import its facetype.js JSON to use it." : undefined,
      disabled: true,
      onChange: () => {},
    });
  }
  rows.push(
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["text", "size", "color", "fontAssetGuid", "alignment", "editorOnly", "castShadows"]),
    ),
  );
  return rows;
}

/** 2D Text and 2D Rich Text. */
export function text2DPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const parsed = parseText2DProperties(component.properties, {
    rich: component.classId === "2DRichTextComponent",
  });
  // A text without a Font draws the project's Default Font, MSDF atlas included.
  const effectiveFont = (guid: string | null) => text2DEffectiveFontGuid(guid, context.defaultFontGuid);
  const hasPair = (guid: string | null) => Boolean(guid && context.fontHasMsdfJson?.(guid) && context.fontHasMsdfPng?.(guid));
  const fontGuid = effectiveFont(parsed.fontAssetGuid);
  const viaDefault = !parsed.fontAssetGuid && fontGuid !== null;
  const hasMsdfPair = hasPair(fontGuid);
  const msdfStatus = text2dMsdfStatus(fontGuid, {
    json: Boolean(fontGuid && context.fontHasMsdfJson?.(fontGuid)),
    png: Boolean(fontGuid && context.fontHasMsdfPng?.(fontGuid)),
  });
  const rendererValue = resolveText2DRenderer(parsed.renderer, hasMsdfPair);
  const font = assetRow(
    actorId,
    component,
    "fontAssetGuid",
    "Font",
    ["Font"],
    update,
    context,
    "Pick Font",
  ) as Extract<PropertyRow, { kind: "asset" }>;
  const coerceRendererOnFontChange = (next: string | null) => {
    const guid = typeof next === "string" && next.trim() ? next.trim() : null;
    const pair = hasPair(effectiveFont(guid));
    update(
      "fontAssetGuid",
      next,
      !pair && parsed.renderer === "msdf" ? { renderer: "bitmap" } : undefined,
    );
  };
  const msdfStyleNote =
    rendererValue === "msdf"
      ? " Bold thickens the field and Italic leans the glyphs; an outline is limited by the atlas's distance range."
      : "";
  // A pixel font always draws as Bitmap, at whole multiples of its Pixel Size: Scale replaces Size and Renderer.
  const pixelSize = context.fontPixelSize?.(parsed.fontAssetGuid) ?? 0;
  const rendererRow: PropertyRow = {
    kind: "enum",
    id: rowId(actorId, component.id, "renderer"),
    label: "Renderer",
    value: rendererValue,
    defaultValue: "bitmap",
    options: TEXT2D_RENDERERS.map((value) => ({
      value,
      label: TEXT2D_RENDERER_LABELS[value],
      disabled: value === "msdf" && msdfStatus !== "ready",
    })),
    description: msdfStatus === "ready" ? `${text2dMsdfDescription(msdfStatus, viaDefault)}${msdfStyleNote}` : msdfStyleNote.trim() || undefined,
    // Why MSDF is unavailable stays visible: the Font (or the Default Font it follows) needs an atlas first.
    status: msdfStatus === "ready" ? undefined : text2dMsdfDescription(msdfStatus, viaDefault),
    onChange: (next) => update("renderer", resolveText2DRenderer(next, hasMsdfPair)),
  };
  const sizeRow: PropertyRow = pixelSize > 0
    ? {
      kind: "number",
      id: rowId(actorId, component.id, "pixelScale"),
      label: "Scale",
      value: parsed.pixelScale,
      defaultValue: 1,
      min: 1,
      max: MAX_TEXT2D_PIXEL_SCALE,
      precision: 0,
      description: "Whole multiples of the pixel font's Pixel Size, so every font pixel stays square and sharp.",
      status: `${pixelSize * parsed.pixelScale} px`,
      onChange: (next) => update("pixelScale", Math.min(MAX_TEXT2D_PIXEL_SCALE, Math.max(1, Math.round(next)))),
    }
    : sliderRow(actorId, component.id, "size", "Size", parsed.size, 1, 256, update, 1, 32);
  return [
    ...(component.classId === "2DRichTextComponent" ? richTextAppearPropertyRows(actorId, component, update, context) : []),
    {
      ...font,
      description:
        "Empty draws the project's Default Font. Bitmap uses the Font's face; MSDF needs a JSON + PNG atlas on it.",
      onChange: coerceRendererOnFontChange,
    },
    {
      ...assetRow(actorId, component, "materialGuid", "Text Material", ["Material", "MaterialInstance"], update, context, "Pick Text Material", "None", "text"),
      kind: "asset",
      description: "A Text-domain Material multiplies the glyph and rich-text colors while preserving letter coverage.",
    } as Extract<PropertyRow, { kind: "asset" }>,
    {
      kind: "enum",
      id: rowId(actorId, component.id, "materialUv"),
      label: "Material UV",
      value: parsed.materialUv,
      defaultValue: "text",
      options: [{ value: "text", label: "Text Box" }, { value: "glyph", label: "Each Glyph" }],
      onChange: (next) => update("materialUv", next),
    },
    ...(pixelSize > 0 ? [] : [rendererRow]),
    sizeRow,
    {
      kind: "color",
      id: rowId(actorId, component.id, "color"),
      label: "Color",
      value: parsed.color,
      defaultValue: [1, 1, 1],
      onChange: (next) => update("color", next),
    },
    sliderRow(
      actorId,
      component.id,
      "outline",
      "Outline",
      parsed.outline,
      0,
      16,
      update,
      1,
      0,
    ),
    {
      kind: "color",
      id: rowId(actorId, component.id, "outlineColor"),
      label: "Outline Color",
      value: parsed.outlineColor,
      defaultValue: [0, 0, 0],
      onChange: (next) => update("outlineColor", next),
    },
    {
      kind: "alignment",
      id: rowId(actorId, component.id, "alignment"),
      label: "Alignment",
      axis: "horizontal",
      variant: "text",
      value: parsed.alignment,
      defaultValue: "left",
      options: alignmentOptions(TEXT2D_ALIGNMENTS, TEXT2D_ALIGNMENT_LABELS),
      onChange: (next) => update("alignment", next ?? "left"),
    },
    {
      kind: "alignment",
      id: rowId(actorId, component.id, "verticalAlignment"),
      label: "Vertical Alignment",
      axis: "vertical",
      variant: "text",
      value: parsed.verticalAlignment,
      defaultValue: "center",
      options: alignmentOptions(TEXT2D_VERTICAL_ALIGNMENTS, TEXT2D_VERTICAL_ALIGNMENT_LABELS),
      onChange: (next) => update("verticalAlignment", next ?? "center"),
    },
    {
      kind: "slider",
      id: rowId(actorId, component.id, "wrapWidth"),
      label: "Wrap Width",
      value: parsed.wrapWidth,
      min: 0,
      max: 1024,
      // The box handles and scripts set any size, and a layer is often wider than the track.
      fieldMax: Number.MAX_SAFE_INTEGER,
      step: 1,
      unit: "px",
      defaultValue: 0,
      description: "The widest a line runs before it wraps; 0 for no limit.",
      onChange: (next) => update("wrapWidth", next),
    },
    {
      kind: "slider",
      id: rowId(actorId, component.id, "wrapHeight"),
      label: "Wrap Height",
      value: parsed.wrapHeight,
      min: 0,
      max: 1024,
      // The box handles and scripts set any size, and a layer is often wider than the track.
      fieldMax: Number.MAX_SAFE_INTEGER,
      step: 1,
      unit: "px",
      defaultValue: 0,
      description: "The text box's height when nothing lays it out; 0 for its lines' height.",
      onChange: (next) => update("wrapHeight", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "autoWrap"),
      label: "Auto Wrap Text",
      value: parsed.autoWrap,
      defaultValue: true,
      description: "Inside a parent, wraps the lines at the width the parent gives it; off, the text keeps its own size.",
      onChange: (next) => update("autoWrap", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "overflowPolicy"),
      label: "Overflow Policy",
      value: parsed.overflowPolicy,
      defaultValue: "overflow",
      options: TEXT2D_OVERFLOW_POLICIES.map((value) => ({ value, label: TEXT2D_OVERFLOW_POLICY_LABELS[value] })),
      description: "What happens to lines the text's box cannot hold: drawn past it, cut at it, or ended with an ellipsis.",
      onChange: (next) => update("overflowPolicy", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "minDesiredWidth"),
      label: "Min Desired Width",
      value: parsed.minDesiredWidth,
      min: 0,
      unit: "px",
      defaultValue: 0,
      description: "Inside a parent, the least width the text asks for; Size Limits also bound what the slot gives it.",
      onChange: (next) => update("minDesiredWidth", Math.max(0, next)),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "bold"),
      label: "Bold",
      value: parsed.bold,
      defaultValue: false,
      onChange: (next) => update("bold", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "italic"),
      label: "Italic",
      value: parsed.italic,
      defaultValue: false,
      onChange: (next) => update("italic", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "underline"),
      label: "Underline",
      value: parsed.underline,
      defaultValue: false,
      onChange: (next) => update("underline", next),
    },
    ...overlayVisualStylePropertyRows(actorId, component, update),
    {
      kind: "enum",
      id: rowId(actorId, component.id, "hitTest"),
      label: "Hit Test",
      value: parsed.hitTest,
      defaultValue: "ignore",
      options: SCENE_LAYER_HIT_TESTS.map((value) => ({
        value,
        label: SCENE_LAYER_HIT_TEST_LABELS[value],
      })),
      description:
        parsed.hitTest === "ignore"
          ? "Clicks pass through this text. Pointer events still need a 2D Button on the same actor."
          : parsed.hitTest === "block"
            ? "Clicks hit this text and stop. Pointer events still need a 2D Button on the same actor."
            : "Clicks hit this text and continue. Pointer events still need a 2D Button on the same actor.",
      onChange: (next) => update("hitTest", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "text",
        "materialGuid",
        "materialUv",
        "fontAssetGuid",
        "renderer",
        "size",
        "pixelScale",
        "color",
        "outline",
        "outlineColor",
        "alignment",
        "verticalAlignment",
        "wrapWidth",
        "wrapHeight",
        "autoWrap",
        "overflowPolicy",
        "minDesiredWidth",
        "bold",
        "italic",
        "underline",
        "hitTest",
        ...OVERLAY_VISUAL_STYLE_KEYS,
        "appearModes",
        "appearTransition",
        "appearStart",
        "appearInterval",
        "appearDuration",
        "appearSizeToRevealed",
        "appearSound",
        "appearSoundAssetGuid",
        "appearSoundPlay",
        "appearSoundOffset",
      ]),
    ),
  ];
}
