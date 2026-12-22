import type { IndexedAsset } from "@haptic/assets";
import { resolveRootScale, variableOverrideKey, type RootScale, type SerializedComponent } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import { classIdForGraphPath } from "../services/script-compiler";
import { overriddenComponentFields, PREFAB_MATERIAL_INSTANCE_OVERRIDE } from "./component-overrides";
import { collectClassGraphsForPalette } from "./logic-graph-document";
import { mergePrefabComponents, type PrefabComponentView } from "./prefab-preview";

export type PrefabAncestor = {
  classId: string;
  components: readonly SerializedComponent[];
};

export const NO_PREFAB_ANCESTORS: readonly PrefabAncestor[] = [];

/**
 * The components a Class stores for its Prefab's `views` (its merged rows as
 * the Prefab editor shows them): its own rows whole, and for each row it
 * inherits from `ancestors` only the fields it sets differently, as an
 * override row (`overrideKeys`). An inherited row it leaves as inherited is
 * not stored, so later edits of the ancestors keep reaching it and its
 * subclasses and instances. A Prefab asset has no ancestors and stores every
 * row whole.
 */
export function authoredPrefabComponentsFromViews(
  views: readonly PrefabComponentView[],
  ancestors: readonly PrefabAncestor[],
): SerializedComponent[] {
  const rows = stripInheritance(views);
  if (ancestors.length === 0) return rows;
  const inherited = new Map(mergePrefabComponents(ancestors, []).map((row) => [row.id, row]));
  return rows.flatMap((row, index) => {
    const base = views[index]!.inheritedFrom ? inherited.get(row.id) : undefined;
    if (!base) return [row];
    const keys = overriddenComponentFields(row, base);
    // A field the row dropped (a pasted component without it) overrides too, so it stays dropped.
    for (const key of Object.keys(base.properties)) {
      if (!Object.hasOwn(row.properties, key) && base.properties[key] !== undefined) keys.add(key);
    }
    for (const memberId of Object.keys(base.variables ?? {})) {
      if (!row.variables || !Object.hasOwn(row.variables, memberId)) keys.add(variableOverrideKey(memberId));
    }
    if (base.materialInstance !== undefined && row.materialInstance === undefined) keys.add(PREFAB_MATERIAL_INSTANCE_OVERRIDE);
    return keys.size > 0 ? [{ ...row, overrideKeys: [...keys] }] : [];
  });
}

/**
 * A Class's stored components after a reparent to `ancestors`: an override of a row the new lineage does not have
 * becomes the Class's own row (it stores every field, so it keeps what it showed), while rows it only inherited were
 * never stored and simply leave with the old parent. Returns `components` itself when nothing changes.
 */
export function rehomeOrphanedOverrides(
  components: readonly SerializedComponent[],
  ancestors: readonly PrefabAncestor[],
): readonly SerializedComponent[] {
  if (!components.some((row) => row.overrideKeys !== undefined)) return components;
  const inherited = new Set(mergePrefabComponents(ancestors, []).map((row) => row.id));
  let changed = false;
  const next = components.map((row) => {
    if (row.overrideKeys === undefined || inherited.has(row.id)) return row;
    changed = true;
    const { overrideKeys: _keys, ...own } = row;
    void _keys;
    return own;
  });
  return changed ? next : components;
}

/** Every component view as a stored component, whole: owned rows and inherited ones alike. */
export function stripInheritance(
  components: readonly PrefabComponentView[],
): SerializedComponent[] {
  return components.map((component) => {
    const { inheritedFrom: _ignored, ...rest } = component;
    void _ignored;
    return {
      id: rest.id,
      classId: rest.classId,
      ...(rest.name ? { name: rest.name } : {}),
      ...(rest.category !== undefined ? { category: rest.category } : {}),
      properties: { ...rest.properties },
      ...(rest.variables ? { variables: rest.variables } : {}),
      parentId: rest.parentId ?? null,
      ...(rest.transform ? { transform: rest.transform } : {}),
      ...(rest.materialInstance ? { materialInstance: rest.materialInstance } : {}),
    };
  });
}

/**
 * Ancestor classes (root first) that contribute prefab components. Only the
 * ancestor chain's assets and open documents are read, with the same lookup
 * and open-document precedence as the Class palette.
 */
export function prefabAncestors(
  classId: string | null,
  parentOf: (id: string) => string | null,
  assets: readonly IndexedAsset[],
  openDocuments: readonly OpenDocument[],
): readonly PrefabAncestor[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = classId ? parentOf(classId) : null;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parentOf(current);
  }
  if (chain.length === 0) return NO_PREFAB_ANCESTORS;
  const graphs = collectClassGraphsForPalette({
    assets: assets.filter((asset) => seen.has(classIdForGraphPath(asset.path))),
    openDocuments: openDocuments.filter(
      (entry) =>
        entry.ref.kind === "graph" && seen.has(classIdForGraphPath(entry.ref.path)),
    ),
    classIdForPath: classIdForGraphPath,
  });
  const ancestors: PrefabAncestor[] = [];
  for (const id of chain.reverse()) {
    const components = graphs[id]?.components;
    // An ancestor that authored components, even none now, makes the lineage's Prefab its own: no starter Box.
    if (Array.isArray(components)) ancestors.push({ classId: id, components });
  }
  return ancestors.length > 0 ? ancestors : NO_PREFAB_ANCESTORS;
}

/**
 * The Root Scale a Class inherits: its nearest ancestor Class's that sets one (`resolveRootScale`), read like
 * `prefabAncestors` (open documents over saved headers), else 1, 1, 1.
 */
export function inheritedRootScale(
  classId: string | null,
  parentOf: (id: string) => string | null,
  assets: readonly IndexedAsset[],
  openDocuments: readonly OpenDocument[],
): RootScale {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = classId ? parentOf(classId) : null;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parentOf(current);
  }
  if (chain.length === 0) return resolveRootScale([]);
  const graphs = collectClassGraphsForPalette({
    assets: assets.filter((asset) => seen.has(classIdForGraphPath(asset.path))),
    openDocuments: openDocuments.filter(
      (entry) =>
        entry.ref.kind === "graph" && seen.has(classIdForGraphPath(entry.ref.path)),
    ),
    classIdForPath: classIdForGraphPath,
  });
  return resolveRootScale(chain.map((id) => graphs[id]?.actorDefaults));
}
