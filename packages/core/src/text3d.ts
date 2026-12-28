import { identitySerializedTransform, type SerializedComponent } from "./scene";
import type { ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";

const DEFAULT_TEXT3D_TEXT = "Text";
const DEFAULT_TEXT3D_SIZE = UNITS_PER_METRE;
const DEFAULT_TEXT3D_COLOR: [number, number, number] = [1, 1, 1];
const DEFAULT_TEXT3D_ALIGNMENT = "left" as const;

export const TEXT3D_ALIGNMENTS = ["left", "center", "right"] as const;
export type Text3DAlignment = (typeof TEXT3D_ALIGNMENTS)[number];

export const TEXT3D_ALIGNMENT_LABELS: Record<Text3DAlignment, string> = {
  left: "Left",
  center: "Center",
  right: "Right",
};

export type Text3DProperties = {
  text: string;
  size: number;
  color: [number, number, number];
  fontAssetGuid: string | null;
  alignment: Text3DAlignment;
};

export function parseText3DText(value: unknown): string {
  return typeof value === "string" ? value : DEFAULT_TEXT3D_TEXT;
}

/** What a 3D Text's Size is held to by the Inspector and by a write while the game runs. */
export const TEXT_3D_RANGES = { size: { min: 0.01 * UNITS_PER_METRE } } as const satisfies Record<string, ValueRange>;

export function parseText3DSize(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_TEXT3D_SIZE;
}

export function parseText3DColor(value: unknown): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return [...DEFAULT_TEXT3D_COLOR];
  const r = value[0];
  const g = value[1];
  const b = value[2];
  if (
    typeof r !== "number" ||
    !Number.isFinite(r) ||
    typeof g !== "number" ||
    !Number.isFinite(g) ||
    typeof b !== "number" ||
    !Number.isFinite(b)
  ) {
    return [...DEFAULT_TEXT3D_COLOR];
  }
  return [r, g, b];
}

export function parseText3DFontAssetGuid(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function parseText3DAlignment(value: unknown): Text3DAlignment {
  return TEXT3D_ALIGNMENTS.includes(value as Text3DAlignment)
    ? (value as Text3DAlignment)
    : DEFAULT_TEXT3D_ALIGNMENT;
}

export function parseText3DProperties(value: unknown): Text3DProperties {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return {
    text: parseText3DText(source.text),
    size: parseText3DSize(source.size),
    color: parseText3DColor(source.color),
    fontAssetGuid: parseText3DFontAssetGuid(source.fontAssetGuid),
    alignment: parseText3DAlignment(source.alignment),
  };
}

export function createText3DComponent(id: string): SerializedComponent {
  return {
    id,
    classId: "Text3DComponent",
    properties: {
      text: DEFAULT_TEXT3D_TEXT,
      size: DEFAULT_TEXT3D_SIZE,
      color: [...DEFAULT_TEXT3D_COLOR],
      fontAssetGuid: null,
      alignment: DEFAULT_TEXT3D_ALIGNMENT,
    },
    parentId: null,
    transform: identitySerializedTransform(),
  };
}
