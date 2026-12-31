import { normalizePaletteColorValue, normalizeTag, parseMapDefaultEntries, type ColorPalette, type PaletteRgba, type TagContainer, type TagDefinition } from "@haptic/core";
import {
  MISSING_PALETTE_COLOR_LABEL, formatNumericDisplay, formatRangeSummary, humanizePropertyLabel, normalizeRangeFieldValue, paletteColorSummary, swatchHex, tagDisplayName,
  type CurveEditorValue, type RangeFieldValue,
} from "@haptic/editor-kit";
import { curveKindForStruct, rangeKindForStruct, structFieldKey, structInstanceDefault, type StructField, type TypeSchemas } from "@haptic/scripting";
import { enumMemberLabel, type EnumMemberChoices } from "./graph-inspector";
import { transformSummary } from "./transform-value-rows";

/** What turns the ids a Data Tree stores into what its cells show. */
export interface CellNames {
  enums: EnumMemberChoices;
  palettes: readonly ColorPalette[];
  tags: readonly TagDefinition[];
  schemas: TypeSchemas;
  assetName: (guid: string) => string | undefined;
}

/** An Enum value as a cell shows it, the name its list has (`enumMemberLabel`); undefined for a member the Enum lacks. */
export function enumCellLabel(field: StructField, value: unknown, enums: EnumMemberChoices): string | undefined {
  const member = (enums[field.typeClassId ?? ""] ?? []).find((entry) => entry.id === value);
  return member && enumMemberLabel(field.typeClassId ?? "", member.name);
}

export function tagContainerValue(value: unknown): TagContainer {
  return value && typeof value === "object" && Array.isArray((value as TagContainer).Tags) ? value as TagContainer : { Tags: [] };
}

const CELL_AXES: Readonly<Record<string, readonly string[]>> = {
  vec2: ["x", "y"], vec3: ["x", "y", "z"], vec4: ["x", "y", "z", "w"], quat: ["x", "y", "z", "w"], rotator: ["pitch", "yaw", "roll"],
};
function numbersOf(value: unknown, keys: readonly string[]): number[] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const numbers = keys.map((key) => (value as Record<string, unknown>)[key]);
  return numbers.every((entry) => typeof entry === "number") ? numbers as number[] : undefined;
}
/** A vector's or rotator's numbers, in order. */
const componentsOf = (field: StructField, value: unknown) => numbersOf(value, CELL_AXES[field.typeId] ?? []);

/** A color or palette color cell's text: the hex a color field shows, or the swatch's name. */
function colorCellText(field: StructField, value: unknown, palettes: readonly ColorPalette[]): string | undefined {
  if (field.typeId === "color") {
    const channels = numbersOf(value, ["x", "y", "z", "w"]);
    return channels && swatchHex(channels as unknown as PaletteRgba);
  }
  const summary = field.typeId === "paletteColor" ? paletteColorSummary(palettes, normalizePaletteColorValue(value)) : undefined;
  return summary && (summary.state === "set" ? `${summary.paletteName} › ${summary.name}` : summary.state === "missing" ? MISSING_PALETTE_COLOR_LABEL : "—");
}

const isCollection = (field: StructField) => field.container === "array" || field.container === "map";
const single = (field: StructField): StructField => ({ ...field, container: "single" });

/**
 * What a value shows in one line: names and numbers as the field's own editor writes them, never stored ids; an Array's
 * items, a Map's entries and a Structure's fields by the same rule (`Fire, Ice`, `Fire: 2`, `Damage: 10, Kind: Fire`).
 * With `search`, a number also as it is stored and as fields round it, so either finds it.
 */
export function cellText(field: StructField, value: unknown, names: CellNames, { search = false, visiting = new Set<string>() }: { search?: boolean; visiting?: ReadonlySet<string> } = {}): string {
  if (value === undefined || value === null) return "—";
  const inner = (entry: StructField, item: unknown, within = visiting) => {
    const text = cellText(entry, item, names, { search, visiting: within });
    // A Structure or collection inside another keeps its own commas apart.
    return isCollection(entry) || (entry.typeId === "struct" && text.includes(": ")) ? `(${text})` : text;
  };
  if (field.container === "array") {
    if (!Array.isArray(value)) return "Invalid Value";
    return value.map((item) => inner(single(field), item)).join(", ") || "No Items";
  }
  if (field.container === "map") {
    if (!Array.isArray(value)) return "Invalid Value";
    const key: StructField = { id: "key", name: "Key", typeId: field.keyTypeId ?? "string", typeClassId: field.keyTypeClassId };
    return parseMapDefaultEntries(value).map((entry) => `${inner(key, entry.key)}: ${inner(single(field), entry.value)}`).join(", ") || "No Entries";
  }
  if (field.typeId === "enum") return value === "" ? "—" : enumCellLabel(field, value, names.enums) ?? "Missing Member";
  if (field.typeId === "tag") return tagDisplayName(names.tags, normalizeTag(Number(value)));
  if (field.typeId === "transform") return transformSummary(value);
  if (field.typeId === "struct") return structText(field, value, names, visiting, search, inner);
  const color = colorCellText(field, value, names.palettes);
  if (color) return color;
  // Two decimals, as ranges and the Inspector's fields.
  const components = componentsOf(field, value);
  if (components?.length) {
    const shown = components.map((entry) => entry.toFixed(2).replace("-", "−")).join(", ");
    return search ? `${shown} ${components.join(" ")}` : shown;
  }
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return names.assetName(value) ?? value;
  if (typeof value === "number") return search ? `${value} ${formatNumericDisplay(value)}` : String(value);
  return "Invalid Value";
}

function structText(
  field: StructField, value: unknown, names: CellNames, visiting: ReadonlySet<string>, search: boolean,
  inner: (field: StructField, value: unknown, visiting: ReadonlySet<string>) => string,
): string {
  const typeClassId = field.typeClassId ?? "";
  if (typeClassId === "engine:TagContainer") return tagContainerValue(value).Tags.map((tag) => tagDisplayName(names.tags, tag)).join(", ") || "No Tags";
  const rangeKind = rangeKindForStruct(typeClassId);
  if (rangeKind) {
    const range = normalizeRangeFieldValue(rangeKind, value as RangeFieldValue);
    const shown = formatRangeSummary(rangeKind, range, field.unit);
    return search && typeof range.Min === "number" && typeof range.Max === "number" ? `${shown} ${range.Min} ${range.Max}` : shown;
  }
  if (curveKindForStruct(typeClassId)) {
    const count = Array.isArray((value as CurveEditorValue).Keys) ? (value as CurveEditorValue).Keys.length : 0;
    return `${count} ${count === 1 ? "Key" : "Keys"}`;
  }
  const schema = names.schemas.structs[typeClassId];
  if (!schema) return "Missing Structure";
  if (visiting.has(typeClassId)) return "…";
  const within = new Set([...visiting, typeClassId]);
  const authored = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const defaults = structInstanceDefault(schema.fields, names.schemas);
  return schema.fields.filter((child) => child.name).map((child) => {
    const key = structFieldKey(child);
    return `${humanizePropertyLabel(child.name)}: ${inner(child, authored[key] ?? defaults[key], within)}`;
  }).join(", ") || "No Fields";
}

export type CellSortKey = readonly (number | string)[];
const CELL_COLLATOR = new Intl.Collator(undefined, { numeric: true });

/** What a column sorts a cell by: its number, a vector's components, a range's ends, else the text it shows. */
export function cellSortKey(field: StructField, value: unknown, names: CellNames): CellSortKey {
  if (value === undefined || value === null) return [""];
  if (!isCollection(field)) {
    if (typeof value === "number" && field.typeId !== "tag" && field.typeId !== "enum") return [value];
    if (field.typeId === "enum") return [enumCellLabel(field, value, names.enums) ?? ""];
    if (field.typeId === "struct") {
      if (curveKindForStruct(field.typeClassId)) return [""];
      const rangeKind = rangeKindForStruct(field.typeClassId);
      if (rangeKind) {
        const { Min, Max } = normalizeRangeFieldValue(rangeKind, value as RangeFieldValue);
        if (typeof Min === "number" && typeof Max === "number") return [Min, Max];
      }
    }
    const components = componentsOf(field, value);
    if (components?.length) return components;
  }
  return [cellText(field, value, names)];
}

export function compareCellSortKeys(left: CellSortKey, right: CellSortKey): number {
  for (const [position, a] of left.entries()) {
    const b = right[position] ?? "";
    const order = typeof a === "number" && typeof b === "number" ? a - b : CELL_COLLATOR.compare(String(a), String(b));
    if (order) return order;
  }
  return 0;
}

/** A text to search, or the words searched for: lowercase, with the minus sign numbers show as the one a keyboard types. */
export function cellSearchText(text: string): string {
  return text.toLowerCase().replaceAll("−", "-");
}
