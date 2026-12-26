import { FrameSet, slotPlaces } from "@haptic/core";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import { boxInActiveView } from "./active-view";
import { posesEveryCommand } from "./anim-pose";
import { createSpriteBounds, worldSpriteBounds } from "./sprite-batch-handle";

type AnimStateCommand = Extract<CommandMessage, { type: "animState" }>;

/** What the gate reads of the Play binding: each slot's root mesh, its latest state and whether it casts shadows. */
export interface AnimVisibilityBinding {
  meshes: ReadonlyMap<number, AbstractMesh>;
  pendingAnimState?: ReadonlyMap<number, AnimStateCommand>;
  meshSorting: ReadonlyMap<number, { castShadows?: boolean }>;
}

/** Room for limbs a pose reaches past the bind-pose bounds. */
const POSE_MARGIN = 1.25;
/** A shadow caster counts as seen this many of its radii away, so a shadow falling into view is posed. */
const SHADOW_REACH = 3;

/** An actor's bounds as a sphere around its root, in the root's own units: rotation-proof, scaled at test time. */
interface ActorSphere {
  radius: number;
}

const spheres = new WeakMap<AbstractMesh, ActorSphere>();
const spriteBounds = createSpriteBounds();

/**
 * The root's visual bounds as a sphere about its origin, measured once its meshes have bounds; null before (a model
 * still loading), which counts as seen.
 */
function actorSphere(root: AbstractMesh): ActorSphere | null {
  const known = spheres.get(root);
  if (known) return known;
  const { min, max } = root.getHierarchyBoundingVectors(true);
  if (!(max.x >= min.x) || !Number.isFinite(max.x - min.x)) return null;
  const origin = root.getAbsolutePosition();
  const cx = (min.x + max.x) / 2 - origin.x;
  const cy = (min.y + max.y) / 2 - origin.y;
  const cz = (min.z + max.z) / 2 - origin.z;
  const half = Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2;
  const scale = root.absoluteScaling;
  const unit = Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)) || 1;
  if (!(half > 0)) return null;
  const sphere = { radius: (Math.hypot(cx, cy, cz) + half) / unit };
  spheres.set(root, sphere);
  return sphere;
}

/**
 * When a slot's animation state is posed.
 *
 * A state is absolute: posing the latest one gives the pose that posing every one in turn gives. So a state is not
 * posed as it arrives but before the next snapshot is applied and before each render (`flush`), and a slot that got
 * several since (the worker ran several frames between two renders) is posed once, from its latest. The exception is a
 * state with a change that steps or traces on every pose (`posesEveryCommand`: Spring Bones advance by each
 * command's time step): it is posed as it arrives, as before.
 *
 * Animation Tick Mode When Visible on the render side: a state whose actor no active camera can see is held, not
 * posed, and the latest held state is posed as soon as the actor comes into view (checked at each flush) or
 * something reads its pose (a ragdoll capture). The worker still evaluates the graph every tick, so state, events
 * and replay never depend on the view; it only leaves out an unseen slot's steady `animClocks`. Seen means the actor's bounds sphere (grown for poses, and for a shadow
 * caster by its shadow's reach) meets an active camera's frustum.
 *
 * Whatever reads a slot's pose outside a frame must call `flushSlot` first.
 */
export class AnimVisibilityGate {
  /** Slots whose latest state (the binding's pending one) is not posed yet: arrived since the last flush, or unseen. */
  private readonly waiting = new FrameSet<number>(slotPlaces());
  /** Slots currently running in `whenVisible` mode, checked during `flush()` to report visibility transitions back to the worker. */
  private readonly trackedWhenVisible = new Set<number>();
  private lastVisibilityMask = new Uint32Array(0);
  private lastVisibilityMaxSlot = -1;
  private scratchVisibilityMask = new Uint32Array(0);
  private readonly scene: Scene;
  private readonly binding: AnimVisibilityBinding;
  private readonly apply: (command: AnimStateCommand) => void;
  private readonly onVisibilityChanged?: (visible: Uint32Array, maxSlotId: number) => void;

  constructor(
    scene: Scene,
    binding: AnimVisibilityBinding,
    apply: (command: AnimStateCommand) => void,
    onVisibilityChanged?: (visible: Uint32Array, maxSlotId: number) => void,
  ) {
    this.scene = scene;
    this.binding = binding;
    this.apply = apply;
    this.onVisibilityChanged = onVisibilityChanged;
  }

  /** Takes the slot's latest state: posed at the next flush, or now when every command of it must be posed. */
  offer(command: AnimStateCommand): void {
    if (command.whenVisible) this.trackedWhenVisible.add(command.slotId);
    else this.trackedWhenVisible.delete(command.slotId);
    if (!posesEveryCommand(command.boneModifiers)) {
      this.waiting.add(command.slotId);
      return;
    }
    if (command.whenVisible && !this.seen(command.slotId)) {
      this.waiting.add(command.slotId);
      return;
    }
    this.waiting.delete(command.slotId);
    this.apply(command);
  }

  /** Before a snapshot is applied and before each render: poses the waiting slots that are Always or in view. */
  flush(publishVisibility = true): void {
    let maskWordCount = -1;
    let maskMaxSlot = -1;
    let maskChanged = false;
    // With no slot left to track, the worker still holds the last mask: one empty mask clears its unseen bits.
    if (publishVisibility && this.onVisibilityChanged && (this.trackedWhenVisible.size > 0 || this.lastVisibilityMaxSlot >= 0)) {
      const pendingMap = this.binding.pendingAnimState;
      for (const slotId of this.trackedWhenVisible) {
        const pending = pendingMap?.get(slotId);
        if (!pending || !pending.whenVisible) {
          this.trackedWhenVisible.delete(slotId);
          continue;
        }
        if (slotId > maskMaxSlot) maskMaxSlot = slotId;
      }
      maskWordCount = maskMaxSlot >= 0 ? (maskMaxSlot >>> 5) + 1 : 0;
      if (this.scratchVisibilityMask.length < maskWordCount) {
        this.scratchVisibilityMask = new Uint32Array(maskWordCount);
      }
      // Untracked slots default to 1 (visible) so non-whenVisible or freshly spawned slots are never culled.
      this.scratchVisibilityMask.fill(0xffffffff, 0, maskWordCount);
      for (const slotId of this.trackedWhenVisible) {
        if (!this.seen(slotId)) {
          this.scratchVisibilityMask[slotId >>> 5]! &= ~(1 << (slotId & 31));
        }
      }
      maskChanged = maskMaxSlot !== this.lastVisibilityMaxSlot || this.lastVisibilityMask.length !== maskWordCount;
      if (!maskChanged) {
        for (let i = 0; i < maskWordCount; i++) {
          if (this.scratchVisibilityMask[i] !== this.lastVisibilityMask[i]) {
            maskChanged = true;
            break;
          }
        }
      }
    }
    if (this.waiting.size > 0) {
      for (const slotId of this.waiting) {
        const pending = this.binding.pendingAnimState?.get(slotId);
        if (!pending) this.waiting.delete(slotId);
        else {
          const isVisible = !pending.whenVisible || (
            maskWordCount >= 0 && this.trackedWhenVisible.has(slotId)
              ? (this.scratchVisibilityMask[slotId >>> 5]! & (1 << (slotId & 31))) !== 0
              : this.seen(slotId)
          );
          if (isVisible) {
            this.waiting.delete(slotId);
            this.apply(pending);
          }
        }
      }
    }
    if (maskChanged) {
      this.lastVisibilityMaxSlot = maskMaxSlot;
      this.lastVisibilityMask = this.scratchVisibilityMask.slice(0, maskWordCount);
      // Pass a fresh copy so controlTransferables can transfer ownership without detaching `lastVisibilityMask`.
      this.onVisibilityChanged!(this.lastVisibilityMask.slice(), maskMaxSlot);
    }
  }

  /** Poses the slot's waiting state now, seen or not: something is about to read its pose. */
  flushSlot(slotId: number): void {
    if (!this.waiting.delete(slotId)) return;
    const pending = this.binding.pendingAnimState?.get(slotId);
    if (pending) this.apply(pending);
  }

  /**
   * The slot's root holds other meshes than before (a Model loaded into it, a part that arrived late): its bounds are
   * measured again when next asked for.
   */
  visualChanged(slotId: number): void {
    const root = this.binding.meshes.get(slotId);
    if (root) spheres.delete(root);
  }

  /** Whether the slot's latest state is not posed yet; after a flush, that it waits for its actor to be seen. */
  isHeld(slotId: number): boolean {
    return this.waiting.has(slotId);
  }

  private seen(slotId: number): boolean {
    const root = this.binding.meshes.get(slotId);
    if (!root || root.isDisposed()) return true;
    if (worldSpriteBounds(root, spriteBounds)) {
      const minX = spriteBounds[0]!, minY = spriteBounds[1]!, minZ = spriteBounds[2]!;
      const maxX = spriteBounds[3]!, maxY = spriteBounds[4]!, maxZ = spriteBounds[5]!;
      const dx = maxX - minX;
      const dy = maxY - minY;
      const dz = maxZ - minZ;
      const reach = this.binding.meshSorting.get(slotId)?.castShadows === false ? 1 : SHADOW_REACH;
      const half = Math.hypot(dx, dy, dz) * 0.5 * POSE_MARGIN * reach;
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      return boxInActiveView(this.scene, cx - half, cy - half, cz - half, cx + half, cy + half, cz + half);
    }
    const sphere = actorSphere(root);
    if (!sphere) return true;
    const scale = root.absoluteScaling;
    const unit = Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)) || 1;
    const reach = this.binding.meshSorting.get(slotId)?.castShadows === false ? 1 : SHADOW_REACH;
    const r = sphere.radius * unit * POSE_MARGIN * reach;
    const at = root.getAbsolutePosition();
    return boxInActiveView(this.scene, at.x - r, at.y - r, at.z - r, at.x + r, at.y + r, at.z + r);
  }
}
