import { displayNodeTitle } from "@haptic/core";
import {
  ENGINE_BASE_CLASSES,
  ENGINE_BT_BUILTIN_CLASSES,
  ENGINE_COMPONENT_CLASS_IDS,
} from "@haptic/object-model";
import { variableAccessTitle } from "@haptic/scripting";
import { defaultNodeRegistry } from "../services/graph-hydration";
import { hydratedNodeTitle } from "../services/graph-node-refresh";

/** Engine class ids indexed as catalog hits: base classes, built-in BT nodes, SceneLayer and every engine component. */
export const SEARCH_CATALOG_CLASS_IDS: readonly string[] = [
  ...ENGINE_BASE_CLASSES,
  ...ENGINE_BT_BUILTIN_CLASSES.map((entry) => entry.id),
  "SceneLayer",
  ...ENGINE_COMPONENT_CLASS_IDS,
];

/** A stored graph node's title as its canvas shows it: a Call its function's name, a Get its variable's. */
export function searchNodeTitle(typeId: string, data: Record<string, unknown>): string {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const variable = text(data.variableName);
  const title = (variable && variableAccessTitle(typeId, variable)) ??
    hydratedNodeTitle(typeId, data, text(data.title), defaultNodeRegistry().get(typeId)?.title ?? "");
  return displayNodeTitle(typeId, title, text(data.eventQualifier));
}
