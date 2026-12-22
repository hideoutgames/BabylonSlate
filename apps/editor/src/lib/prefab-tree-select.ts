import { rangeSelectTreeIds } from "@haptic/editor-kit";
import { PREFAB_ROOT_ID } from "./prefab-preview";

export function applyPrefabTreeSelect(input: {
  visibleIds: readonly string[];
  selectedIds: readonly string[];
  id: string;
  additive?: boolean;
  range?: boolean;
  /** Where a Shift range starts (`useRangeAnchor`); the last selected row by default. */
  anchorId?: string;
}): string[] {
  const { visibleIds, selectedIds, id, additive, range } = input;
  if (range) {
    return rangeSelectTreeIds(visibleIds, input.anchorId ?? selectedIds[selectedIds.length - 1], id);
  }
  if (additive) {
    if (id === PREFAB_ROOT_ID) return [PREFAB_ROOT_ID];
    const withoutRoot = selectedIds.filter((entry) => entry !== PREFAB_ROOT_ID);
    return withoutRoot.includes(id)
      ? withoutRoot.filter((entry) => entry !== id)
      : [...withoutRoot, id];
  }
  return [id];
}
