import type { SerializedComponent } from "@haptic/core";
import { nextCopyName } from "@haptic/assets";
import { prefabComponentLabelParts, renamedComponentName } from "../panels/add-component-catalog";
import { componentSlotUnder } from "./add-into-container";
import { componentSubtreeIds, nextPrefabComponentId } from "./prefab-preview";

/**
 * Duplicate: a copy of each root's subtree, right after that subtree, as one list. Copies get new ids, parent links
 * and `…ComponentId` properties that point inside the copy, and every other value of the original. Each copy is
 * named like a pasted component variable (`Mesh_1`), free among the components and `takenNames`. A root nested in
 * another root is copied with it. A root copied into a grid takes the next free cell. Returns the list and the ids
 * of the root copies, in order.
 */
export function duplicatePrefabComponents<T extends SerializedComponent>(
  components: readonly T[],
  rootIds: readonly string[],
  takenNames: readonly string[] = [],
): { components: T[]; copyIds: string[] } {
  const roots = rootIds.filter(
    (id) =>
      components.some((component) => component.id === id) &&
      !rootIds.some((other) => other !== id && componentSubtreeIds(components, other).has(id)),
  );
  const taken = new Set([...takenNames, ...components.map((component) => prefabComponentLabelParts(component).name)]);
  let next: T[] = [...components];
  const copyIds: string[] = [];
  for (const rootId of roots) {
    const subtree = componentSubtreeIds(next, rootId);
    const originals = next.filter((component) => subtree.has(component.id));
    const ids = new Map<string, string>();
    // Ids already given out count as taken: only `id` is read.
    const claimed: SerializedComponent[] = [...next];
    for (const original of originals) {
      const id = nextPrefabComponentId(claimed);
      ids.set(original.id, id);
      claimed.push({ id, classId: "", properties: {} });
    }
    const copies = originals.map((original) => {
      const name = nextCopyName(prefabComponentLabelParts(original).name, [...taken]);
      taken.add(name);
      const copy = structuredClone(original);
      copy.id = ids.get(original.id)!;
      if (original.id !== rootId) copy.parentId = ids.get(original.parentId!)!;
      for (const [key, value] of Object.entries(copy.properties)) {
        if (key.endsWith("ComponentId") && typeof value === "string" && ids.has(value)) copy.properties[key] = ids.get(value);
      }
      const stored = renamedComponentName(original.classId, name);
      if (stored) copy.name = stored;
      else delete copy.name;
      return copy;
    });
    const root = copies.find((copy) => copy.id === ids.get(rootId))!;
    const parent = root.parentId ? next.find((component) => component.id === root.parentId) : undefined;
    if (parent && root.properties.layoutSlot !== undefined) {
      const slot = componentSlotUnder(next, parent);
      if (slot) root.properties.layoutSlot = slot;
    }
    const after = Math.max(...originals.map((component) => next.indexOf(component)));
    next = [...next.slice(0, after + 1), ...copies, ...next.slice(after + 1)];
    copyIds.push(root.id);
  }
  return { components: next, copyIds };
}
