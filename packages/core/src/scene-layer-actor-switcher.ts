/**
 * The rules by which Play realizes Scene Layer Actor Classes inside a layer (a Scene Layer Actor Switcher's entry and a
 * Virtualized List's or Grid's items), shared by the runtime and the editor's preview of that nested content.
 */

/** How many Scene Layer Actors one realization may spawn inside one another (a Switcher's entry holding a Switcher, …). */
export const SCENE_LAYER_SPAWN_DEPTH_LIMIT = 32;

/**
 * A Scene Layer Actor Switcher entry as the game reads it: the Class it shows and the values its actor starts with, by
 * variable name. Documents store the entry's Class variables' values by member id in `variables` beside engine keys in
 * `defaults`; Play and Export merge them into `defaults` by name (the editor's `documentValuesForRuntime`).
 */
export type SceneLayerActorSwitcherEntry = { classId: string; defaults: Record<string, unknown> };

/** One `sceneLayerActors` value as an entry; strings remain convenient graph array inputs, authored entries carry defaults. */
export function parseSceneLayerActorSwitcherEntry(value: unknown): SceneLayerActorSwitcherEntry | null {
  if (typeof value === "string" && value.trim()) return { classId: value.trim(), defaults: {} };
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.classId !== "string" || !entry.classId.trim()) return null;
  return { classId: entry.classId.trim(), defaults: entry.defaults && typeof entry.defaults === "object" && !Array.isArray(entry.defaults)
    ? structuredClone(entry.defaults as Record<string, unknown>) : {} };
}

/** The index a Switcher shows when Play starts: its Initial Index, the first entry when unset; -1 shows none. */
export function sceneLayerActorSwitcherStartIndex(properties: Readonly<Record<string, unknown>>): unknown {
  return properties.initialIndex ?? 0;
}

/**
 * The entry a Switcher shows at `index` (`switchTo`): null for -1, a non-integer or out-of-range index, or a value that
 * names no Class. Whether that Class is a Scene Layer Actor is the caller's check.
 */
export function sceneLayerActorSwitcherEntryAt(entries: unknown, index: unknown): SceneLayerActorSwitcherEntry | null {
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return null;
  return parseSceneLayerActorSwitcherEntry(Array.isArray(entries) ? entries[index] : null);
}
