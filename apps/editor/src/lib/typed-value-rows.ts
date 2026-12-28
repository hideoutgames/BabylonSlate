/**
 * Inspector rows for one typed value held outside the graph (a Class variable's value, a Behaviour Tree node's Value):
 * every type a variable's Default edits, with the project's types, assets and Classes. `useValueRowEditors` builds the
 * catalogs, and `ValueRowPickers` shows the picker an Asset or Class row opens.
 */
import type { ClassPickerEntry, PropertyRow, SceneActorPickerEntry } from "@haptic/editor-kit";
import type { TypeSchemas } from "@haptic/scripting";
import { variableDefaultPropertyRows, type EnumMemberChoices } from "./graph-inspector";

/** What an Asset, Class or actor row asks for when tapped; the picker hands the choice to `write` (`""` for None). */
export type ValuePickRequest = {
  kind: "asset" | "class" | "actor";
  /** The asset type, or the base Class, the value or actor must be of; empty takes any. */
  constraint: string;
  write: (value: string) => void;
};

export type ValueRowEditors = {
  schemas: TypeSchemas;
  enumMembers: EnumMemberChoices;
  assetEntries: ReadonlyArray<{ id: string; name: string; type: string; path?: string }>;
  classEntries: readonly ClassPickerEntry[];
  /**
   * The Scene's actors an Object variable of a Class can hold, or null when the Class is no Actor's. Only values a Scene
   * stores have it: an Object value elsewhere has nothing to refer to.
   */
  sceneActors?: (classId: string | undefined) => readonly SceneActorPickerEntry[] | null;
  onPick: (request: ValuePickRequest) => void;
};

/** An actor of the Scene as a Class variable's stored value names it (`hydrateScenePropertyReferences`). */
function actorReference(actorId: string): { $sceneValue: "reference"; actorId: string } {
  return { $sceneValue: "reference", actorId };
}

function referencedActorId(value: unknown): string | null {
  const reference = value as { $sceneValue?: unknown; actorId?: unknown } | null | undefined;
  return reference?.$sceneValue === "reference" && typeof reference.actorId === "string" ? reference.actorId : null;
}

/**
 * The rows of `value`: none for a type without an editor (an Object outside a Scene or of no Actor Class, a Structure
 * that is gone, arrays and maps).
 */
export function typedValueRows(
  typeId: string,
  value: unknown,
  onChange: (value: unknown) => void,
  editors: ValueRowEditors,
  options: Pick<NonNullable<Parameters<typeof variableDefaultPropertyRows>[3]>, "typeClassId" | "container" | "label" | "pinId" | "unit">,
): PropertyRow[] {
  if (typeId === "object" && !options.container) {
    const actors = editors.sceneActors?.(options.typeClassId);
    if (!actors) return [];
    const actorId = referencedActorId(value);
    const actor = actors.find((entry) => entry.actorId === actorId);
    // A pasted row can name an actor of another Scene, which Play would not find.
    const write = (picked: string | null) => {
      if (!picked) onChange(null);
      else if (actors.some((entry) => entry.actorId === picked)) onChange(actorReference(picked));
    };
    return [{
      kind: "asset", id: options.pinId ?? "default", label: options.label ?? "Default", value: actorId,
      placeholder: "None",
      ...(actorId ? { displayLabel: actor?.actorName ?? "Missing Actor", displayType: actor?.classId } : {}),
      ...(actor ? { visual: { classId: actor.classId, family: "class" as const } } : {}),
      onPick: () => editors.onPick({ kind: "actor", constraint: options.typeClassId ?? "", write }),
      onChange: write,
    }];
  }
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
