/**
 * Inspector rows for one typed value held outside the graph (a Class variable's value, a Behaviour Tree node's Value):
 * every type a variable's Default edits, with the project's types, assets and Classes. `useValueRowEditors` builds the
 * catalogs, and `ValueRowPickers` shows the picker an Asset or Class row opens.
 */
import type { ClassPickerEntry, PropertyRow } from "@haptic/editor-kit";
import type { TypeSchemas } from "@haptic/scripting";
import { variableDefaultPropertyRows, type EnumMemberChoices } from "./graph-inspector";

/** What an Asset or Class row asks for when tapped; the picker hands the choice to `write` (`""` for None). */
export type ValuePickRequest = {
  kind: "asset" | "class";
  /** The asset type, or the base Class, the value must be of; empty takes any. */
  constraint: string;
  write: (value: string) => void;
};

export type ValueRowEditors = {
  schemas: TypeSchemas;
  enumMembers: EnumMemberChoices;
  assetEntries: ReadonlyArray<{ id: string; name: string; type: string; path?: string }>;
  classEntries: readonly ClassPickerEntry[];
  onPick: (request: ValuePickRequest) => void;
};

/** The rows of `value`: none for a type without an editor (an Object, a Structure that is gone, arrays and maps). */
export function typedValueRows(
  typeId: string,
  value: unknown,
  onChange: (value: unknown) => void,
  editors: ValueRowEditors,
  options: Pick<NonNullable<Parameters<typeof variableDefaultPropertyRows>[3]>, "typeClassId" | "container" | "label" | "pinId" | "unit">,
): PropertyRow[] {
  // A pick writes through the row that asked, so a Structure field keeps the rest of the value.
  const pickFor = (kind: ValuePickRequest["kind"]) => (rowId: string, constraint: string) =>
    editors.onPick({
      kind,
      constraint,
      write: (picked) => {
        const row = rows.find((entry) => entry.id === rowId);
        if (row?.kind === "asset") row.onChange(picked);
      },
    });
  const rows = variableDefaultPropertyRows(typeId, value, onChange, {
    ...options,
    schemas: editors.schemas,
    enumMembers: editors.enumMembers,
    assetEntries: editors.assetEntries,
    classEntries: editors.classEntries,
    onPickAsset: pickFor("asset"),
    onPickClass: pickFor("class"),
  }).map((row): PropertyRow => row.kind === "asset"
    // Reset hands an empty reference back as null; it is stored as a cleared pick is.
    ? { ...row, onChange: (next: string | null) => row.onChange(next ?? "") }
    : row);
  return rows;
}
