import type { SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";

export type ChoiceRow = Extract<PropertyRow, { kind: "enum" }>;
/** A row whose value the Inspector shows in words: a choice or On and Off. */
export type NamedValueRow = Extract<PropertyRow, { kind: "enum" | "boolean" }>;

/** Only what the row builders need to tell a choice list apart; no asset or layer names. */
const CHOICE_ROWS_CONTEXT: ComponentPropertyContext = {
  sortingLayers: [], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => {},
};

/** The component's Inspector rows for a choice or On and Off, by the property key their id ends with; an unset property has its default. */
export function componentNamedValueRows(actorId: string, component: SerializedComponent): Map<string, NamedValueRow> {
  const prefix = `${actorId}-${component.id}-`;
  return new Map(componentPropertyRows(actorId, component, () => {}, CHOICE_ROWS_CONTEXT)
    .filter((row): row is NamedValueRow => (row.kind === "enum" || row.kind === "boolean") && row.id.startsWith(prefix))
    .map((row) => [row.id.slice(prefix.length), row]));
}

/** Of those, the ones that edit a choice list. */
export function componentChoiceRows(actorId: string, component: SerializedComponent): Map<string, ChoiceRow> {
  return new Map([...componentNamedValueRows(actorId, component)].filter((entry): entry is [string, ChoiceRow] => entry[1].kind === "enum"));
}
