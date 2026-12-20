import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  overlayActorElementSizesToContent,
  overlayActorRootBox,
  OVERLAY_NAMED_SLOT_CLASS_ID,
  overlaySlotParent,
  overlaySlotParentComponent,
  overlayCanvasDesignPoses,
  resolveOverlayLayout,
  type OverlayLayoutOptions,
  type SerializedActor,
  type SerializedTransform,
} from "@haptic/core";
import type { OverlayBoxGestures } from "./overlay-transform-box";

type ActorLookup = (id: string) => SerializedActor | undefined;

/**
 * What the 2D box offers: only the selection outline for a slotted actor, which its slot places and sizes; move and
 * rotate without resize handles for a free actor its content sizes (`contentSized`: Size to Content with something to
 * hold, from the layout) and for a free Named Slot (always its content); every gesture otherwise, an empty Size to Content element included.
 */
export function overlaySlotGestures(actor: SerializedActor | undefined, lookup: ActorLookup, contentSized: (actorId: string) => boolean): OverlayBoxGestures {
  if (!actor) return "edit";
  if (overlaySlotParent(actor, lookup)) return "outline";
  // A free Named Slot is always its content: no handles, as a Size to Content element.
  if (overlayActorRootBox(actor)?.classId === OVERLAY_NAMED_SLOT_CLASS_ID) return "move";
  return overlayActorElementSizesToContent(actor) && contentSized(actor.id) ? "move" : "edit";
}

/**
 * One 2D box drag over a selection with slotted actors. The box never drags a slotted actor (it is only outlined), but
 * its mesh carries its laid-out pose (a local scale that cancels its parent's), so the drag's commit writes back its
 * authored transform unchanged; and while the drag runs, slotted actors are laid out again each step so they keep
 * their size and slot as a parent's box changes.
 */
export class OverlaySlotDrag {
  /** The selection roots that were slotted when the drag began. */
  private readonly roots = new Set<string>();
  private readonly lookup: ActorLookup;

  constructor(lookup: ActorLookup, roots: readonly string[]) {
    this.lookup = lookup;
    for (const id of roots) {
      const actor = lookup(id);
      if (actor && overlaySlotParent(actor, lookup)) this.roots.add(id);
    }
  }

  /** Whether `actorId` was a slotted root when the drag began. */
  slotted(actorId: string): boolean {
    return this.roots.has(actorId);
  }

  /** The authored transform for a slotted root, whatever pose its mesh shows; the live pose itself for any other actor. */
  authoredTransform(actorId: string, live: SerializedTransform): SerializedTransform {
    const actor = this.roots.has(actorId) ? this.lookup(actorId) : undefined;
    if (!actor) return live;
    const { position, rotation, scale } = actor.transform;
    return { position: [...position], rotation: [...rotation], scale: [...scale] };
  }

  /**
   * Lay the Scene Layer out again with the selection's live poses and write the slotted actors' laid-out poses to their
   * meshes, and those of slotted components.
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
    // A top-level root is drawn where its Canvas slot puts it for the view (a Preview Size) and at its centre: lay it out
    // from the design pose that draws it there, as the drag's commit stores it.
    for (const [id, design] of overlayCanvasDesignPoses(actors, live, options)) {
      live.set(id, { position: design.position, rotation: design.rotation, scale: design.scale });
    }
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
      if (mesh) write(mesh, actor.transform);
    }
    const depth = (mesh: AbstractMesh) => { let count = 0; for (let at = mesh.parent; at; at = at.parent) count++; return count; };
    for (const mesh of written.sort((a, b) => depth(a) - depth(b))) mesh.computeWorldMatrix(true);
  }
}
