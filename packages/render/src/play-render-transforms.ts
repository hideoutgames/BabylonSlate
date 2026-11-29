import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CommandMessage } from "@haptic/bridge";
import { normalizeRenderTransform, type RenderTransform2D } from "@haptic/core";
import { setNodeRenderTransform, type NodeRenderTransformSpec } from "./render-transform";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import { playVisualComponentsOf } from "./snapshot-component-commands";

type RenderTransformsCommand = Extract<CommandMessage, { type: "setRenderTransforms" }>;

interface SlotRenderTransforms {
  actor: RenderTransform2D | null;
  inheritSlotId: number | null;
  components: Map<string, RenderTransform2D>;
  /** The root, component meshes and inherited root the last resolve wrote to; a change resolves again. */
  root: Mesh | null;
  componentMeshes: ReadonlyMap<string, Mesh> | undefined;
  inheritRoot: Mesh | null;
  nodes: Set<TransformNode>;
  dirty: boolean;
}

const bindings = new WeakMap<SnapshotSceneBinding, Map<number, SlotRenderTransforms>>();

/**
 * Play's Scene Layer render transforms, per slot (`setRenderTransforms`): kept apart from the visuals, so a rebuilt
 * visual (another root or component meshes) gets them again on the next resolve, and a write never rebuilds one.
 */
export function applyRenderTransformsCommand(binding: SnapshotSceneBinding, command: RenderTransformsCommand): void {
  let slots = bindings.get(binding);
  const actor = normalizeRenderTransform(command.actor) ?? null;
  const components = new Map<string, RenderTransform2D>();
  for (const entry of command.components ?? []) {
    const transform = normalizeRenderTransform(entry.transform);
    if (transform) components.set(entry.componentId, transform);
  }
  const inheritSlotId = typeof command.inheritSlotId === "number" ? command.inheritSlotId : null;
  const previous = slots?.get(command.slotId);
  if (!actor && !components.size && inheritSlotId === null) {
    if (previous) clearSlot(previous);
    slots?.delete(command.slotId);
    return;
  }
  if (!slots) bindings.set(binding, slots = new Map());
  const entry: SlotRenderTransforms = previous ?? { actor: null, inheritSlotId: null, components, root: null, componentMeshes: undefined, inheritRoot: null, nodes: new Set(), dirty: true };
  entry.actor = actor;
  entry.inheritSlotId = inheritSlotId;
  entry.components = components;
  entry.dirty = true;
  slots.set(command.slotId, entry);
  syncPlayRenderTransforms(binding);
}

function clearSlot(entry: SlotRenderTransforms): void {
  for (const node of entry.nodes) if (!node.isDisposed()) setNodeRenderTransform(node, null);
  entry.nodes.clear();
}

/** A despawned slot's render transforms go with it. */
export function forgetPlayRenderTransforms(binding: SnapshotSceneBinding, slotId: number): void {
  const slots = bindings.get(binding);
  const entry = slots?.get(slotId);
  if (!entry) return;
  clearSlot(entry);
  slots!.delete(slotId);
}

/** Whether any slot of the binding draws with a render transform. */
export function hasPlayRenderTransforms(binding: SnapshotSceneBinding): boolean {
  return (bindings.get(binding)?.size ?? 0) > 0;
}

/**
 * Put each slot's render transforms on the nodes that draw it now: its root (actor transform, the inherited parent
 * root, and the component transform of a single-visual root) and its component meshes. Unchanged slots cost a few
 * identity compares; the nodes' own pivots follow their poses on their Scenes' frames.
 */
export function syncPlayRenderTransforms(binding: SnapshotSceneBinding): void {
  const slots = bindings.get(binding);
  if (!slots?.size) return;
  for (const [slotId, entry] of slots) {
    const root = binding.meshes.get(slotId) ?? null;
    const componentMeshes = root ? playVisualComponentsOf(root) : undefined;
    const inheritRoot = entry.inheritSlotId === null ? null : binding.meshes.get(entry.inheritSlotId) ?? null;
    if (!entry.dirty && root === entry.root && componentMeshes === entry.componentMeshes && inheritRoot === entry.inheritRoot) continue;
    entry.dirty = false;
    entry.root = root;
    entry.componentMeshes = componentMeshes;
    entry.inheritRoot = inheritRoot;
    const specs = new Map<TransformNode, NodeRenderTransformSpec>();
    if (root && !root.isDisposed()) {
      const parts = componentMeshes ? [...componentMeshes.values()] : [root];
      specs.set(root, { actor: entry.actor, inherit: inheritRoot, actorRectSources: () => parts.filter((mesh) => !mesh.isDisposed()) });
      for (const [componentId, transform] of entry.components) {
        const mesh = componentMeshes?.get(componentId) ?? (componentMeshes ? undefined : root);
        if (!mesh || mesh.isDisposed()) continue;
        specs.set(mesh, { ...specs.get(mesh), component: transform });
      }
    }
    for (const node of entry.nodes) if (!specs.has(node) && !node.isDisposed()) setNodeRenderTransform(node, null);
    entry.nodes = new Set(specs.keys());
    // Parents first, so a component's frame reads its root's laid-out pose with the root's state in place.
    for (const [node, spec] of specs) setNodeRenderTransform(node, spec);
  }
}
