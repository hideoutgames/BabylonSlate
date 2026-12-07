import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CommandMessage } from "@haptic/bridge";
import { OVERLAY_SURFACE_SIZE, normalizeRenderTransform, type RenderTransform2D, type RenderTransformRect } from "@haptic/core";
import { renderLayoutFrameWorld, renderLayoutWorldMatrix, setNodeRenderTransform, type NodeRenderTransformSpec, type RenderTransformBoxFollow } from "./render-transform";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import { playVisualAttachmentRevision, playVisualAttachmentsOf, playVisualComponentsOf } from "./snapshot-component-commands";

type RenderTransformsCommand = Extract<CommandMessage, { type: "setRenderTransforms" }>;

interface ComponentRenderTransform {
  transform: RenderTransform2D;
  /** A layout box's rectangle in its node's units: it draws nothing, so its attachment nodes carry it. */
  rect: RenderTransformRect | null;
  /** A Post Processing Panel's: it turns its whole actor about the panel's unit square. */
  wholeActor: boolean;
}

/** A box of the parent actor this slot is placed in: its pose under the parent root, fixed until the next command. */
interface BoxFollow {
  transform: RenderTransform2D;
  slotId: number;
  local: Matrix;
  rect: RenderTransformRect;
}

interface SlotRenderTransforms {
  actor: RenderTransform2D | null;
  inheritSlotId: number | null;
  components: Map<string, ComponentRenderTransform>;
  boxes: BoxFollow[];
  /** The root, component meshes, attachments and inherited root the last resolve wrote to; a change resolves again. */
  root: Mesh | null;
  componentMeshes: ReadonlyMap<string, Mesh> | undefined;
  attachmentRevision: number;
  inheritRoot: Mesh | null;
  nodes: Set<TransformNode>;
  dirty: boolean;
}

const bindings = new WeakMap<SnapshotSceneBinding, Map<number, SlotRenderTransforms>>();
const scratchScale = new Vector3();
const scratchPosition = new Vector3();
const scratchRotation = new Quaternion();
const scratchPose = new Matrix();

/** A Post Processing Panel's rectangle in its mesh's space: the centred `OVERLAY_SURFACE_SIZE` square. */
const PANEL_RECT: RenderTransformRect = { minX: -OVERLAY_SURFACE_SIZE / 2, maxX: OVERLAY_SURFACE_SIZE / 2, minY: -OVERLAY_SURFACE_SIZE / 2, maxY: OVERLAY_SURFACE_SIZE / 2 };
const centredRect = (size: readonly [number, number]): RenderTransformRect =>
  ({ minX: -size[0] / 2, maxX: size[0] / 2, minY: -size[1] / 2, maxY: size[1] / 2 });
const validSize = (size: unknown): size is [number, number] =>
  Array.isArray(size) && size.length === 2 && size.every((value) => typeof value === "number" && Number.isFinite(value));

/** The poses, nearest first, as one matrix: a point in the first's space to the last's parent's (row vectors). */
function poseChain(poses: NonNullable<RenderTransformsCommand["boxes"]>[number]["poses"]): Matrix {
  const out = Matrix.Identity();
  for (const pose of poses) {
    scratchScale.set(pose.scale.x, pose.scale.y, pose.scale.z);
    scratchRotation.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
    scratchPosition.set(pose.position.x, pose.position.y, pose.position.z);
    Matrix.ComposeToRef(scratchScale, scratchRotation, scratchPosition, scratchPose);
    out.multiplyToRef(scratchPose, out);
  }
  return out;
}

/**
 * Play's Scene Layer render transforms, per slot (`setRenderTransforms`): kept apart from the visuals, so a rebuilt
 * visual (another root or component meshes) gets them again on the next resolve, and a write never rebuilds one.
 */
export function applyRenderTransformsCommand(binding: SnapshotSceneBinding, command: RenderTransformsCommand): void {
  let slots = bindings.get(binding);
  const actor = normalizeRenderTransform(command.actor) ?? null;
  const components = new Map<string, ComponentRenderTransform>();
  for (const entry of command.components ?? []) {
    const transform = normalizeRenderTransform(entry.transform);
    if (transform) components.set(entry.componentId, { transform, rect: validSize(entry.size) ? centredRect(entry.size) : null, wholeActor: entry.wholeActor === true });
  }
  const boxes: BoxFollow[] = [];
  for (const entry of command.boxes ?? []) {
    const transform = normalizeRenderTransform(entry.transform);
    if (!transform || !validSize(entry.size) || typeof entry.slotId !== "number") continue;
    boxes.push({ transform, slotId: entry.slotId, local: poseChain(entry.poses ?? []), rect: centredRect(entry.size) });
  }
  const inheritSlotId = typeof command.inheritSlotId === "number" ? command.inheritSlotId : null;
  const previous = slots?.get(command.slotId);
  if (!actor && !components.size && !boxes.length && inheritSlotId === null) {
    if (previous) clearSlot(previous);
    slots?.delete(command.slotId);
    return;
  }
  if (!slots) bindings.set(binding, slots = new Map());
  const entry: SlotRenderTransforms = previous ?? {
    actor: null, inheritSlotId: null, components, boxes, root: null, componentMeshes: undefined, attachmentRevision: -1, inheritRoot: null, nodes: new Set(), dirty: true,
  };
  entry.actor = actor;
  entry.inheritSlotId = inheritSlotId;
  entry.components = components;
  entry.boxes = boxes;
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

/** A followed box's laid-out world: its poses under the parent root's laid-out TRS frame, read on every frame. */
function boxFollow(binding: SnapshotSceneBinding, box: BoxFollow): RenderTransformBoxFollow {
  return {
    transform: box.transform,
    rect: box.rect,
    frame: (out) => {
      const parent = binding.meshes.get(box.slotId);
      if (!parent || parent.isDisposed()) return null;
      renderLayoutFrameWorld(parent, out);
      return box.local.multiplyToRef(out, out);
    },
  };
}

/**
 * Put each slot's render transforms on the nodes that draw it now: its root (actor transform, the boxes it is placed
 * in, the inherited parent root, and the component transform of a single-visual root), its component meshes and, for
 * a layout box, the attachment nodes that stand for the box above each visual it holds (one per visual, all with the
 * box's rectangle, so they draw as one). Unchanged slots cost a few identity compares; the nodes' own pivots follow
 * their poses on their Scenes' frames.
 */
export function syncPlayRenderTransforms(binding: SnapshotSceneBinding): void {
  const slots = bindings.get(binding);
  if (!slots?.size) return;
  for (const [slotId, entry] of slots) {
    const root = binding.meshes.get(slotId) ?? null;
    const componentMeshes = root ? playVisualComponentsOf(root) : undefined;
    const attachmentRevision = root ? playVisualAttachmentRevision(root) : -1;
    const inheritRoot = entry.inheritSlotId === null ? null : binding.meshes.get(entry.inheritSlotId) ?? null;
    if (!entry.dirty && root === entry.root && componentMeshes === entry.componentMeshes && inheritRoot === entry.inheritRoot &&
      attachmentRevision === entry.attachmentRevision) continue;
    entry.dirty = false;
    entry.root = root;
    entry.componentMeshes = componentMeshes;
    entry.attachmentRevision = attachmentRevision;
    entry.inheritRoot = inheritRoot;
    const specs = new Map<TransformNode, NodeRenderTransformSpec>();
    if (root && !root.isDisposed()) {
      const parts = componentMeshes ? [...componentMeshes.values()] : [root];
      // A Post Processing Panel's transform turns the whole actor, about the panel's square in the panel node's frame.
      let wholeActorComponent: RenderTransformBoxFollow | null = null;
      for (const [componentId, { transform, wholeActor }] of entry.components) {
        const panel = wholeActor ? componentMeshes?.get(componentId) ?? (componentMeshes ? undefined : root) : undefined;
        if (!panel) continue;
        wholeActorComponent = { transform, rect: PANEL_RECT, frame: (out) => panel.isDisposed() ? null : renderLayoutWorldMatrix(panel, out) };
        break;
      }
      specs.set(root, {
        actor: entry.actor, inherit: inheritRoot, actorRectSources: () => parts.filter((mesh) => !mesh.isDisposed()),
        ...(wholeActorComponent ? { wholeActorComponent } : {}),
        ...(entry.boxes.length ? { boxes: entry.boxes.map((box) => boxFollow(binding, box)) } : {}),
      });
      let attachments: Map<string, TransformNode[]> | undefined;
      for (const [componentId, { transform, rect, wholeActor }] of entry.components) {
        if (wholeActor) continue;
        const mesh = componentMeshes?.get(componentId) ?? (componentMeshes ? undefined : root);
        if (mesh && !mesh.isDisposed()) {
          specs.set(mesh, { ...specs.get(mesh), component: transform });
          continue;
        }
        if (!rect || !componentMeshes) continue;
        attachments ??= playVisualAttachmentsOf(root);
        for (const node of attachments.get(componentId) ?? []) specs.set(node, { component: transform, componentRect: rect });
      }
    }
    for (const node of entry.nodes) if (!specs.has(node) && !node.isDisposed()) setNodeRenderTransform(node, null);
    entry.nodes = new Set(specs.keys());
    // Parents first, so a component's frame reads its root's laid-out pose with the root's state in place.
    for (const [node, spec] of specs) setNodeRenderTransform(node, spec);
  }
}
