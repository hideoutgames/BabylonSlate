import type { SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";

export type ChoiceRow = Extract<PropertyRow, { kind: "enum" }>;

/** Only what the row builders need to tell a choice list apart; no asset or layer names. */
const CHOICE_ROWS_CONTEXT: ComponentPropertyContext = {
  sortingLayers: [], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => {},
};

/** The component's Inspector rows that edit a property as a choice list (an enum row whose id ends with the key), by property key. */
export function componentChoiceRows(actorId: string, component: SerializedComponent): Map<string, ChoiceRow> {
  const prefix = `${actorId}-${component.id}-`;
  return new Map(componentPropertyRows(actorId, component, () => {}, CHOICE_ROWS_CONTEXT)
    .filter((row): row is ChoiceRow => row.kind === "enum" && row.id.startsWith(prefix))
    .map((row) => [row.id.slice(prefix.length), row]));
}
