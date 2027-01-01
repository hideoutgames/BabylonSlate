import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { isPoolMember, materialIneligibility, sceneInstancePool } from "./instance-pool";
import { ObjectTable } from "./object-table";
import { drawAmongCutouts } from "./sorted-cutouts";

/**
 * Visuals drawn through the instance pool: a slot root or named part stays a `Mesh` without geometry, and its drawn
 * leaf is a pool member at identity under it. What is written to the root for every mesh it draws (its Material)
 * goes through here, so the leaf moves to the group that draws it, or leaves the pool when no group can.
 */

const leaves = new ObjectTable<AbstractMesh, InstancedMesh>();
/** The mesh of its own that draws a root whose leaf left the pool. */
const ownLeaves = new ObjectTable<AbstractMesh, Mesh>();

/** Records `leaf` as the pooled drawn leaf of `root`. */
export function attachPooledLeaf(root: Mesh, leaf: InstancedMesh): void {
  leaves.set(root, leaf);
  leaf.onDisposeObservable.addOnce(() => {
    if (leaves.get(root) === leaf) leaves.delete(root);
  });
}

/** The pooled drawn leaf of `root`, if it has one. */
export function pooledLeafOf(root: AbstractMesh): InstancedMesh | undefined {
  const leaf = leaves.get(root);
  return leaf && !leaf.isDisposed() ? leaf : undefined;
}

const ejectListeners = new WeakMap<Scene, Set<(root: AbstractMesh) => void>>();

/**
 * Calls `listener` with the root whose pooled leaf was replaced by a mesh of its own (`ejectPooledLeaf`), so what was
 * keyed by the leaf (outlines, deformers, probes) follows the new mesh; returns the removal.
 */
export function onPooledLeafEjected(scene: Scene, listener: (root: AbstractMesh) => void): () => void {
  let listeners = ejectListeners.get(scene);
  if (!listeners) ejectListeners.set(scene, (listeners = new Set()));
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Replaces `root`'s pooled leaf with a mesh of its own; returns it, or undefined when `root` has none. */
export function ejectPooledLeaf(root: AbstractMesh): Mesh | undefined {
  const leaf = pooledLeafOf(root);
  if (!leaf) return undefined;
  leaves.delete(root);
  const mesh = sceneInstancePool(root.getScene()).eject(leaf);
  ownLeaves.set(root, mesh);
  for (const listener of [...ejectListeners.get(root.getScene()) ?? []]) listener(root);
  return mesh;
}

/**
 * Assigns `material` to the visual `mesh` draws: the mesh itself, and a pooled leaf by moving it to the group drawn
 * with `material`, or, when no group can draw it (a blended or World Position Offset Material), by replacing the leaf
 * with a mesh of its own, which it returns (the eject listeners refresh what keyed the old leaf).
 */
export function setActorMeshMaterial(mesh: AbstractMesh, material: Material | null): Mesh | undefined {
  mesh.material = material;
  const leaf = pooledLeafOf(mesh);
  if (!leaf) return undefined;
  if (materialIneligibility(leaf.sourceMesh, material ?? mesh.getScene().defaultMaterial)) {
    const own = sceneInstancePool(mesh.getScene()).eject(leaf);
    leaves.delete(mesh);
    ownLeaves.set(mesh, own);
    own.material = material;
    for (const listener of [...ejectListeners.get(mesh.getScene()) ?? []]) listener(mesh);
    return own;
  }
  sceneInstancePool(mesh.getScene()).update(leaf, { material });
  return undefined;
}

/**
 * Assigns `material` to what `mesh` draws and returns the mesh that draws it: a pool member, such as a static model's
 * leaf (`poolModelLeaves`), by moving it to the group drawn with `material`, or, where no group can draw it, by
 * replacing it in place with a mesh of its own (the eject listeners refresh what keyed it); a pooled visual's root
 * through `setActorMeshMaterial`; any other mesh directly.
 */
export function setDrawnMaterial(mesh: AbstractMesh, material: Material | null): AbstractMesh {
  if (!isPoolMember(mesh)) return setActorMeshMaterial(mesh, material) ?? mesh;
  const pool = sceneInstancePool(mesh.getScene());
  if (!materialIneligibility(mesh.sourceMesh, material ?? mesh.getScene().defaultMaterial)) {
    pool.update(mesh, { material });
    return mesh;
  }
  const own = pool.eject(mesh);
  own.material = material;
  for (const listener of [...ejectListeners.get(own.getScene()) ?? []]) listener(own);
  return own;
}

/**
 * Gives `root`'s pooled leaf, or the mesh that replaced it, the visibility and picking written to `root`, which draws
 * nothing itself: Babylon inherits neither flag, and the leaf is what draws and what a pick meets.
 */
export function syncPooledLeafFlags(root: AbstractMesh): void {
  const leaf = pooledLeafOf(root) ?? ownLeaves.get(root);
  if (!leaf) return;
  leaf.isVisible = root.isVisible;
  leaf.isPickable = root.isPickable;
}

/**
 * Sorts `root`'s pooled leaf as an explicit sorting layer and order sort `root` (`applyComponentSorting`): the leaf,
 * whose submeshes the sorted passes compare, carries the same `alphaIndex` and sorting group, and draws in the group
 * of that order and rendering group.
 */
export function sortPooledLeaf(root: AbstractMesh): void {
  const leaf = pooledLeafOf(root);
  if (!leaf) return;
  const metadata = root.metadata as { sortingGroupId?: string; sortingLayerKey?: number } | null;
  leaf.alphaIndex = root.alphaIndex;
  leaf.metadata = { ...(leaf.metadata as object | null), sortingGroupId: metadata?.sortingGroupId, sortingLayerKey: metadata?.sortingLayerKey ?? 0 };
  drawAmongCutouts(leaf);
  sceneInstancePool(root.getScene()).update(leaf, {
    renderingGroupId: root.renderingGroupId,
    sortKey: `${root.alphaIndex}|${metadata?.sortingGroupId ?? ""}|${metadata?.sortingLayerKey ?? 0}`,
  });
}
