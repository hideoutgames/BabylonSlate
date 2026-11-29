import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  normalizeOverlayLayoutContainer,
  overlayActorSizesToContent,
  overlaySlotParent,
  overlaySlotParentComponent,
  resolvedOverlayActorSlot,
  resolveOverlayLayout,
  type OverlayLayoutOptions,
  type SerializedActor,
  type SerializedTransform,
} from "@haptic/core";
import type { OverlayBoxGestureMask } from "./overlay-transform-box";
import { isText2DOverlayMesh } from "./overlay-transform-box";

type ActorLookup = (id: string) => SerializedActor | undefined;
type Vec3 = [number, number, number];

/**
 * What the 2D box offers an actor whose size layout decides: a slotted actor (no move, no handles on its Fill axes) and
 * a Size To Content one (no handles: its children size it); null for a free actor the box resizes.
 */
export function overlaySlotGestures(actor: SerializedActor | undefined, lookup: ActorLookup): OverlayBoxGestureMask | null {
  if (!actor) return null;
  const sized = normalizeOverlayLayoutContainer(actor.layoutContainer)?.sizeToContent === true && overlayActorSizesToContent(actor);
  const parent = overlaySlotParent(actor, lookup);
  if (!parent) return sized ? { move: true, resizeX: false, resizeY: false } : null;
  const slot = resolvedOverlayActorSlot(actor, parent);
  return { move: false, resizeX: !sized && slot.horizontalAlignment !== "fill", resizeY: !sized && slot.verticalAlignment !== "fill" };
}

export const sameOverlayGestures = (a: OverlayBoxGestureMask | null, b: OverlayBoxGestureMask | null): boolean =>
  a === b || !!a && !!b && a.move === b.move && a.resizeX === b.resizeX && a.resizeY === b.resizeY;

/**
 * One 2D box drag over a selection with slotted actors. A slotted actor's mesh carries its laid-out pose (a local scale
 * that cancels its parent's), so the drag's commit writes back only its own scale, changed by the drag's factor, and
 * never a position; and while the drag runs, slotted actors are laid out again each step so they keep their size and
 * slot as a parent's box changes.
 */
export class OverlaySlotDrag {
  /** Each slotted selection root's mesh scale when the drag began. */
  private readonly start = new Map<string, Vec3>();
  private readonly lookup: ActorLookup;

  constructor(lookup: ActorLookup, roots: readonly string[], meshForActor: (id: string) => AbstractMesh | null) {
    this.lookup = lookup;
    for (const id of roots) {
      const actor = lookup(id), mesh = meshForActor(id);
      if (actor && mesh && overlaySlotParent(actor, lookup)) this.start.set(id, [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z]);
    }
  }

  /** Whether `actorId` was a slotted root when the drag began. */
  slotted(actorId: string): boolean {
    return this.start.has(actorId);
  }

  /** The authored transform a slotted root's live mesh pose stands for; the live pose itself for any other actor. */
  authoredTransform(actorId: string, live: SerializedTransform): SerializedTransform {
    const start = this.start.get(actorId), actor = this.lookup(actorId);
    if (!start || !actor) return live;
    const factor = (axis: 0 | 1 | 2) => start[axis] !== 0 ? live.scale[axis] / start[axis] : 1;
    const scale = actor.transform.scale;
    return {
      position: [...actor.transform.position],
      rotation: live.rotation,
      scale: [scale[0] * factor(0), scale[1] * factor(1), scale[2] * factor(2)],
    };
  }

  /**
   * Lay the Scene Layer out again with the selection's live poses and write the slotted actors' laid-out poses to their
   * meshes, and those of slotted components. A slotted text being resized keeps the box's live preview of its wrap.
   */
  relayout(actors: readonly SerializedActor[], roots: readonly string[], meshForActor: (id: string) => AbstractMesh | null,
    readLive: (mesh: AbstractMesh) => SerializedTransform, options: OverlayLayoutOptions,
    meshForComponent: (actorId: string, componentId: string) => AbstractMesh | null = () => null): void {
    const live = new Map<string, SerializedTransform>();
    for (const id of roots) {
      const mesh = meshForActor(id);
      if (mesh) live.set(id, this.authoredTransform(id, readLive(mesh)));
    }
    if (live.size === 0) return;
    const source = actors.map((actor) => {
      const transform = live.get(actor.id);
      return transform ? { ...actor, transform } : actor;
    });
    const laidOut = resolveOverlayLayout(source, options).actors;
    if (laidOut === source) return;
    const byId = new Map(source.map((actor) => [actor.id, actor]));
    const written: AbstractMesh[] = [];
    const write = (mesh: AbstractMesh, { position, scale }: SerializedTransform) => {
      // Frozen roots would not follow a moving parent either.
      if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
      mesh.position.x = position[0];
      mesh.position.y = position[1];
      mesh.scaling.x = scale[0];
      mesh.scaling.y = scale[1];
      written.push(mesh);
    };
    for (const actor of laidOut) {
      const authored = byId.get(actor.id);
      if (!authored) continue;
      const components = new Map(authored.components.map((component) => [component.id, component]));
      for (const component of actor.components) {
        const source = components.get(component.id);
        const mesh = source && component.transform && overlaySlotParentComponent(source, (id) => components.get(id)) ? meshForComponent(actor.id, component.id) : null;
        if (mesh) write(mesh, component.transform!);
      }
      if (!overlaySlotParent(authored, (id) => byId.get(id))) continue;
      const mesh = meshForActor(actor.id);
      if (mesh && !(this.start.has(actor.id) && isText2DOverlayMesh(mesh))) write(mesh, actor.transform);
    }
    const depth = (mesh: AbstractMesh) => { let count = 0; for (let at = mesh.parent; at; at = at.parent) count++; return count; };
    for (const mesh of written.sort((a, b) => depth(a) - depth(b))) mesh.computeWorldMatrix(true);
  }
}
