/**
 * Save Game Component rows. A selection names a Class variable by its member id (`actorVariables`, and per component
 * `componentVariables`), so renaming the variable keeps it selected; an engine class's property (an actor or component
 * with no Class asset) is named by its property name. A selected id that names no variable any more, or the selection of
 * a component the actor no longer has, is kept and shown with **Remove**.
 */
import { createElement } from "react";
import type { SerializedComponent, SerializedGraph } from "@haptic/core";
import { humanizePropertyLabel, type PropertyRow } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import type { ComponentPropertyContext } from "./component-property-rows";
import { rowId } from "./component-property-row-helpers";
import { lineageVariables } from "./class-variable-value-rows";

/** The variables a Save Game Component can select on a Class: `null` for an engine class, whose properties have no member ids. */
export type SaveGameVariables = { className: string; variables: ReadonlyArray<{ id: string; name: string }> } | null;

/** The persistent variables of `classId`, inherited ones included (never function locals or engine properties). */
export function saveGameVariables(classId: string, graphs: Readonly<Record<string, SerializedGraph>>, parentOf: (id: string) => string | null | undefined): SaveGameVariables {
  if (!Object.hasOwn(graphs, classId)) return null;
  return { className: classId, variables: lineageVariables(classId, graphs, parentOf).map(({ id, name }) => ({ id, name })) };
}

/** The message for a selection whose variable is gone. */
export function danglingSelectionMessage(className: string): string {
  return `${className} no longer has the variable this selection was for. Remove it`;
}

/** A selection that names nothing any more: what it was for, and **Remove**. */
function danglingRow(entry: string, id: string, label: string, error: string, remove: () => void): PropertyRow {
  return {
    kind: "custom",
    id,
    testId: `save-game-dangling-${entry}`,
    label,
    value: entry,
    error,
    render: () => createElement(Button, {
      type: "button", variant: "outline", size: "sm",
      "data-testid": `save-game-remove-${entry}`,
      onClick: remove,
      children: "Remove",
    } as Parameters<typeof Button>[0]),
  };
}

/**
 * One row per variable of `available` (checked when `selected` has its id), then one per selected entry it does not
 * have: an engine property by its name, else a selection whose variable is gone, with **Remove**.
 */
function selectionRows(input: {
  idPrefix: string;
  labelPrefix: string;
  description?: string;
  available: SaveGameVariables;
  selected: readonly string[];
  write: (entries: string[]) => void;
}): PropertyRow[] {
  const { idPrefix, labelPrefix, selected, write } = input;
  const toggle = (entry: string) => (checked: boolean) =>
    write(checked ? [...new Set([...selected, entry])] : selected.filter((item) => item !== entry));
  const description = input.description ? { description: input.description } : {};
  const rows: PropertyRow[] = [];
  const known = new Set<string>();
  for (const variable of input.available?.variables ?? []) {
    known.add(variable.id);
    rows.push({
      id: `${idPrefix}-${variable.id}`, kind: "boolean", label: `${labelPrefix}${humanizePropertyLabel(variable.name)}`,
      value: selected.includes(variable.id), ...description, onChange: toggle(variable.id),
    });
  }
  for (const entry of selected) {
    if (known.has(entry)) continue;
    if (!input.available) {
      rows.push({
        id: `${idPrefix}-${entry}`, kind: "boolean", label: `${labelPrefix}${humanizePropertyLabel(entry)}`, value: true,
        ...description, onChange: toggle(entry),
      });
      continue;
    }
    rows.push(danglingRow(entry, `${idPrefix}-dangling-${entry}`, `${labelPrefix}Unknown Variable`,
      danglingSelectionMessage(input.available.className), () => write(selected.filter((item) => item !== entry))));
  }
  return rows;
}

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

export function saveGamePropertyRows(actorId: string, component: SerializedComponent, update: (property: string, value: unknown) => void, context: ComponentPropertyContext): PropertyRow[] {
  const selected = strings(component.properties.actorVariables);
  const byComponent = component.properties.componentVariables && typeof component.properties.componentVariables === "object" ? component.properties.componentVariables as Record<string, string[]> : {};
  // Under the actor and component, as every other component row: a multi-selection matches rows by what follows them.
  const id = (key: string) => rowId(actorId, component.id, key);
  const rows: PropertyRow[] = [
    { id: id("save-transform"), kind: "boolean", label: "Save Transform", value: component.properties.saveTransform !== false, defaultValue: true, description: "Save and restore this actor's position, rotation, and scale.", onChange: (value) => update("saveTransform", value) },
    { id: id("persist-destruction"), kind: "boolean", label: "Persist Destruction", value: component.properties.persistDestruction !== false, defaultValue: true, description: "Keep this actor destroyed when loading a later checkpoint.", onChange: (value) => update("persistDestruction", value) },
  ];
  rows.push(...selectionRows({
    idPrefix: id("actor-variable"), labelPrefix: "Save ",
    available: context.actorSaveVariables?.(actorId) ?? null, selected,
    write: (entries) => update("actorVariables", entries),
  }));
  const targets = context.actorComponents?.(actorId);
  const present = new Set<string>();
  for (const target of targets ?? []) {
    if (target.id === component.id) continue;
    const key = target.sourceId ?? target.id;
    present.add(key);
    rows.push(...selectionRows({
      idPrefix: id(`${key}-variable`), labelPrefix: `Save ${humanizePropertyLabel(target.classId.replace(/Component$/, ""))} `,
      description: `Script variable on ${humanizePropertyLabel(target.classId)} (${key}).`,
      available: context.componentSaveVariables?.(target.classId) ?? null, selected: strings(byComponent[key]),
      write: (entries) => update("componentVariables", { ...byComponent, [key]: entries }),
    }));
  }
  for (const key of targets ? Object.keys(byComponent) : []) {
    if (present.has(key) || strings(byComponent[key]).length === 0) continue;
    rows.push(danglingRow(key, id(`dangling-component-${key}`), "Save Unknown Component",
      "This actor no longer has the component this selection was for. Remove it", () => {
        update("componentVariables", Object.fromEntries(Object.entries(byComponent).filter(([id]) => id !== key)));
      }));
  }
  return rows;
}
