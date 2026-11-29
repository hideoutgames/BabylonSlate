import type { Camera } from "@babylonjs/core/Cameras/camera";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { CommandMessage } from "@haptic/bridge";
import { isEditorHelperMesh } from "./helper-mesh";
import type { SlotRootMap } from "./snapshot-binding";
import { playVisualComponentsOf } from "./snapshot-component-commands";

type WatchCommand = Extract<CommandMessage, { type: "watchInsideFrustum" }>;

/** What the watches read of the Play binding: each slot's root, and the component an optimized root draws. */
export interface InsideFrustumBinding {
  meshes: Pick<SlotRootMap, "get" | "hasRoot">;
  primaryComponentIds: ReadonlyMap<number, string>;
}

interface Entry {
  readonly slotId: number;
  readonly componentId: string;
}

/** A node's children as Babylon holds them (Babylon 9.29 internals): `getChildren` would allocate on every walk. */
function childrenOf(node: Node): readonly Node[] | null | undefined {
  return (node as unknown as { _children?: Node[] | null })._children;
}

/**
 * The renderer's side of Inside Frustum (`watchInsideFrustum`, `insideFrustum`). Only components a script has read
 * are watched; with none, a frame costs one size test. After each world render, every watch walks its component's
 * drawn meshes (the visual and its descendants, less helpers and other slots' roots, such as an actor on one of its
 * bones) until one meets the frustum of the camera the world was drawn through, with the bounds that camera culls
 * it with (skinned pose, Material and deformer padding included). The walk allocates nothing, and the bitset goes to
 * the worker only when an answer or the newest watch changed. A new watch is measured once the commands that brought
 * it are applied, so a still scene answers without drawing a frame.
 */
export class InsideFrustumWatches {
  private readonly entries = new Map<number, Entry>();
  private readonly binding: InsideFrustumBinding;
  private readonly camera: () => Camera | null;
  private readonly report: (inside: Uint32Array, maxWatchId: number, serial: number) => void;
  /** The newest watch taken, and the one the last report covered. */
  private serial = 0;
  private reportedSerial = 0;
  private last = new Uint32Array(0);
  private scratch = new Uint32Array(0);
  private measureQueued = false;

  constructor(
    binding: InsideFrustumBinding,
    camera: () => Camera | null,
    report: (inside: Uint32Array, maxWatchId: number, serial: number) => void,
  ) {
    this.binding = binding;
    this.camera = camera;
    this.report = report;
  }

  watch(command: WatchCommand): void {
    this.entries.set(command.watchId, { slotId: command.slotId, componentId: command.componentId });
    if (command.serial > this.serial) this.serial = command.serial;
    if (this.measureQueued) return;
    // Once the batch that brought the watch (and perhaps its visual) is applied.
    this.measureQueued = true;
    queueMicrotask(() => {
      this.measureQueued = false;
      this.flush();
    });
  }

  /** The slot's despawn ends its watches; the worker ends its own with the slot, so nothing is reported. */
  releaseSlot(slotId: number): void {
    if (this.entries.size === 0) return;
    for (const [watchId, entry] of this.entries) if (entry.slotId === slotId) this.entries.delete(watchId);
  }

  /** After a world render: measures every watch and reports a change. */
  flush(): void {
    if (this.entries.size === 0 && this.reportedSerial === this.serial) return;
    const camera = this.camera();
    let maxWatchId = -1;
    for (const watchId of this.entries.keys()) if (watchId > maxWatchId) maxWatchId = watchId;
    const words = maxWatchId >= 0 ? (maxWatchId >>> 5) + 1 : 0;
    if (this.scratch.length < words) this.scratch = new Uint32Array(words);
    this.scratch.fill(0, 0, words);
    if (camera) {
      camera.getViewMatrix();
      camera.getProjectionMatrix();
      for (const [watchId, entry] of this.entries) {
        const visual = this.visual(entry);
        if (visual && this.meets(camera, visual, true)) this.scratch[watchId >>> 5]! |= 1 << (watchId & 31);
      }
    }
    let changed = this.serial !== this.reportedSerial || words !== this.last.length;
    for (let i = 0; !changed && i < words; i++) changed = this.scratch[i] !== this.last[i];
    if (!changed) return;
    this.last = this.scratch.slice(0, words);
    this.reportedSerial = this.serial;
    // A copy: the report transfers its buffer to the worker.
    this.report(this.last.slice(), maxWatchId, this.serial);
  }

  dispose(): void {
    this.entries.clear();
  }

  private visual(entry: Entry): AbstractMesh | null {
    const root = this.binding.meshes.get(entry.slotId);
    if (!root || root.isDisposed()) return null;
    if (this.binding.primaryComponentIds.get(entry.slotId) === entry.componentId) return root;
    return playVisualComponentsOf(root)?.get(entry.componentId) ?? null;
  }

  /** Whether `node` or a descendant draws inside the camera's frustum, stopping at another slot's root. */
  private meets(camera: Camera, node: Node, top: boolean): boolean {
    // The visual's own ancestors count; below it, the walk stops at the first disabled node.
    if (!node.isEnabled(top)) return false;
    if (node instanceof AbstractMesh) {
      if (!top && this.binding.meshes.hasRoot(node)) return false;
      if (node.getTotalVertices() > 0 && !isEditorHelperMesh(node) && camera.isInFrustum(node)) return true;
    }
    const children = childrenOf(node);
    if (!children) return false;
    for (let i = 0; i < children.length; i++) if (this.meets(camera, children[i]!, false)) return true;
    return false;
  }
}
