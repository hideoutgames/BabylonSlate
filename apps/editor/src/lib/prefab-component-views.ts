import type { IndexedAsset } from "@haptic/assets";
import type { SerializedComponent } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import { classIdForGraphPath } from "../services/script-compiler";
import { collectClassGraphsForPalette } from "./logic-graph-document";
import type { PrefabComponentView } from "./prefab-preview";

export type PrefabAncestor = {
  classId: string;
  components: readonly SerializedComponent[];
};

export const NO_PREFAB_ANCESTORS: readonly PrefabAncestor[] = [];

/** Every component view as a stored component: owned rows and inherited overrides alike. */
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
      parentId: rest.parentId ?? null,
      ...(rest.transform ? { transform: rest.transform } : {}),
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
    if (components?.length) ancestors.push({ classId: id, components });
  }
  return ancestors.length > 0 ? ancestors : NO_PREFAB_ANCESTORS;
}
