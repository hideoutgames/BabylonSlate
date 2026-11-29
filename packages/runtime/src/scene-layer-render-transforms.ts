import type { CommandMessage } from "@haptic/bridge";
import { isOverlaySlotBoxClass, isSceneLayerAnchorActor, POST_PROCESSING_PANEL_CLASS_ID, normalizeRenderTransform, overlayActorRootBox, type RenderTransform2D, type Transform } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { actorVirtualItem } from "./scene-layer-layout-inputs";
import { overlayBoxLayoutSize } from "./scene-layer-layout";
import { sceneLayerActors } from "./world-layer-index";

export interface SceneLayerRenderTransformsHost {
  world: World;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

type Payload = Extract<CommandMessage, { type: "setRenderTransforms" }>;

/** An actor's own render transform (`renderTransform` variable) as drawn, undefined at defaults. */
export const actorRenderTransform = (actor: Actor): RenderTransform2D | undefined => normalizeRenderTransform(actor.getVariable("renderTransform"));

const componentRenderTransform = (component: ActorComponent): RenderTransform2D | undefined =>
  normalizeRenderTransform(component.getVariable("renderTransform"));

/** A Post Processing Panel component's render transform, which turns its whole actor (its processed picture). */
const wholeActorTransform = (actor: Actor): boolean => actor.components.some((component) =>
  !component.destroyed && component.classId === POST_PROCESSING_PANEL_CLASS_ID && !!componentRenderTransform(component));

const holdsRenderTransform =(actor: Actor): boolean =>
  actor.getVariable("renderTransform") !== undefined ||
  actor.components.some((component) => !component.destroyed && component.getVariable("renderTransform") !== undefined);

const copyPose = (transform: Transform): Transform =>
  ({ position: { ...transform.position }, rotation: { ...transform.rotation }, scale: { ...transform.scale } });

/** The actor's spatial parent as layout reads it: through 2D Anchor carriers. */
function spatialParent(world: World, actor: Actor): Actor | null {
  const seen = new Set([actor]);
  for (let guid = actorParentGuid(actor); guid;) {
    const parent = world.findActor(guid);
    if (!parent || parent.destroyed || seen.has(parent)) return null;
    if (!isSceneLayerAnchorActor(parent)) return parent;
    seen.add(parent);
    guid = actorParentGuid(parent);
  }
  return null;
}

/**
 * The layout box of its parent actor that places `actor`, as layout places it: a virtualized item's container, else
 * the parent's root box. Null for an anchor carrier or an actor whose parent has no box.
 */
function placingBox(world: World, actor: Actor): { parent: Actor; box: ActorComponent } | null {
  if (isSceneLayerAnchorActor(actor)) return null;
  const parent = spatialParent(world, actor);
  if (!parent) return null;
  const item = actorVirtualItem(actor);
  const box = item
    ? parent.components.find((component) => !component.destroyed && component.guid === item.containerId)
    : overlayActorRootBox(parent);
  return box ? { parent, box } : null;
}

/**
 * Scene Layer render transforms, sent as `setRenderTransforms` per actor slot after each publish's layouts. They are
 * the `renderTransform` variables of layer actors and their components, which nothing laid out, picked or simulated
 * reads (the layout gate compares only the variables the layout reads, so a write lays nothing out again): only this
 * sends them, apart from the visuals, so a write never rebuilds one. Play's actor roots are flat, so each slot also
 * names its nearest ancestor with an actor-level transform, whose transform it draws with, and the layout boxes of its
 * parent that place it (with their poses under that parent and their laid-out sizes), which it draws inside of.
 *
 * Holders (actors whose actor or components have the variable) are found on a structure change, or when a write
 * notes one (`note`); between those, a publish compares their variable revisions (and, with holders, a layout that ran
 * since, which moves box sizes and poses), and a world without any costs one revision compare.
 */
export class SceneLayerRenderTransforms {
  private readonly host: SceneLayerRenderTransformsHost;
  private holders = new Set<Actor>();
  /** Layer actors under a holder: every ancestor actor, nearest first. */
  private followers = new Map<Actor, Actor[]>();
  private structureRevision = -1;
  private readonly revisions = new Map<Actor, number>();
  /** Per slot, the actor and payload last sent. */
  private readonly sent = new Map<number, { actor: Actor; key: string }>();
  private dirty = false;
  private laidOut = false;

  constructor(host: SceneLayerRenderTransformsHost) {
    this.host = host;
  }

  /** A script or property write gave `actor` (or one of its components) a render transform. */
  note(actor: Actor): void {
    if (!actor.sceneLayerId || actor.destroyed) return;
    if (!this.holders.has(actor)) this.structureRevision = -1;
    this.dirty = true;
  }

  /** A layer was laid out again: box sizes and poses, which box render transforms turn about, may have moved. */
  noteLayout(): void {
    this.laidOut = true;
  }

  sync(): void {
    const world = this.host.world;
    if (world.structuralRevision !== this.structureRevision) this.index();
    const laidOut = this.laidOut;
    this.laidOut = false;
    if (this.holders.size === 0 && this.sent.size === 0) return;
    let changed = this.dirty || (laidOut && this.holders.size > 0);
    if (!changed) {
      for (const actor of this.holders) {
        if (this.revisions.get(actor) !== revisionOf(actor)) { changed = true; break; }
      }
    }
    if (!changed) return;
    this.dirty = false;
    const payloads = new Map<number, { actor: Actor; payload: Payload }>();
    let complete = true;
    /** Slots whose box is not laid out yet: they keep what they last drew. */
    const waiting = new Set<number>();
    const add = (actor: Actor) => {
      const slotId = this.host.slot(actor);
      if (slotId === undefined) { complete = false; return; }
      const payload = this.payload(actor, slotId);
      if (payload) payloads.set(slotId, { actor, payload });
      else { complete = false; waiting.add(slotId); }
    };
    for (const actor of this.holders) {
      this.revisions.set(actor, revisionOf(actor));
      add(actor);
    }
    for (const actor of this.followers.keys()) if (!this.holders.has(actor)) add(actor);
    // An actor (or a parent it is placed in) still without a render slot is read again on the next publish.
    if (!complete) this.dirty = true;
    for (const [slotId, { actor, payload }] of payloads) {
      const key = JSON.stringify(payload);
      const last = this.sent.get(slotId);
      if (last?.actor === actor && last.key === key) continue;
      this.host.emit(payload);
      this.sent.set(slotId, { actor, key });
    }
    for (const [slotId, last] of this.sent) {
      if (payloads.has(slotId) || waiting.has(slotId)) continue;
      this.sent.delete(slotId);
      // A despawned actor's slot was cleared with it (and may hold another actor now).
      if (!last.actor.destroyed && this.host.slot(last.actor) === slotId) this.host.emit({ type: "setRenderTransforms", slotId });
    }
  }

  /**
   * The boxes of its parent that place `actor` and have a render transform, innermost first: the placing box and the
   * boxes holding it. Null when one has no size or its parent no slot yet.
   */
  private boxes(actor: Actor): NonNullable<Payload["boxes"]> | null {
    const placing = placingBox(this.host.world, actor);
    if (!placing || !this.holders.has(placing.parent)) return [];
    const { parent } = placing;
    const byGuid = new Map(parent.components.filter((component) => !component.destroyed).map((component) => [component.guid, component]));
    const chain: ActorComponent[] = [];
    const seen = new Set<ActorComponent>();
    for (let component: ActorComponent | undefined = placing.box; component && !seen.has(component);) {
      seen.add(component);
      chain.push(component);
      component = component.parentId ? byGuid.get(component.parentId) : undefined;
    }
    const boxes: NonNullable<Payload["boxes"]> = [];
    for (let index = 0; index < chain.length; index++) {
      const box = chain[index]!;
      if (!isOverlaySlotBoxClass(box.classId)) continue;
      const transform = componentRenderTransform(box);
      if (!transform) continue;
      const size = overlayBoxLayoutSize.get(box);
      const slotId = this.host.slot(parent);
      if (!size || slotId === undefined) return null;
      boxes.push({ componentId: box.guid, transform, slotId, poses: chain.slice(index).map((entry) => copyPose(entry.transform)), size: [size[0], size[1]] });
    }
    return boxes;
  }

  private payload(actor: Actor, slotId: number): Payload | null {
    const own = actorRenderTransform(actor);
    const boxes = this.boxes(actor);
    if (!boxes) return null;
    let inheritSlotId: number | undefined;
    for (const ancestor of this.followers.get(actor) ?? []) {
      if (ancestor.destroyed) continue;
      if (!actorRenderTransform(ancestor) && !wholeActorTransform(ancestor) && !this.boxes(ancestor)?.length) continue;
      inheritSlotId = this.host.slot(ancestor);
      break;
    }
    const components: NonNullable<Payload["components"]> = [];
    for (const component of actor.components) {
      if (component.destroyed) continue;
      const transform = componentRenderTransform(component);
      if (!transform) continue;
      // A box draws nothing: the renderer turns its contents about its laid-out rectangle.
      const size = isOverlaySlotBoxClass(component.classId) ? overlayBoxLayoutSize.get(component) : undefined;
      components.push({
        componentId: component.guid, transform, ...(size ? { size: [size[0], size[1]] as [number, number] } : {}),
        ...(component.classId === POST_PROCESSING_PANEL_CLASS_ID ? { wholeActor: true as const } : {}),
      });
    }
    return {
      type: "setRenderTransforms", slotId,
      ...(own ? { actor: own } : {}),
      ...(inheritSlotId !== undefined ? { inheritSlotId } : {}),
      ...(components.length ? { components } : {}),
      ...(boxes.length ? { boxes } : {}),
    };
  }

  /** Find the holders and the layer actors under them. */
  private index(): void {
    const world = this.host.world;
    this.structureRevision = world.structuralRevision;
    this.dirty = true;
    const holders = new Set<Actor>();
    const layers = world.getSceneLayers();
    for (const layer of layers) for (const actor of sceneLayerActors(world, layer.guid)) {
      if (!actor.destroyed && holdsRenderTransform(actor)) holders.add(actor);
    }
    this.holders = holders;
    for (const actor of this.revisions.keys()) if (!holders.has(actor)) this.revisions.delete(actor);
    const followers = new Map<Actor, Actor[]>();
    if (holders.size) {
      for (const layer of layers) for (const actor of sceneLayerActors(world, layer.guid)) {
        if (actor.destroyed) continue;
        const chain: Actor[] = [];
        const seen = new Set([actor]);
        let underHolder = false;
        for (let guid = actorParentGuid(actor); guid;) {
          const parent = world.findActor(guid);
          if (!parent || seen.has(parent)) break;
          seen.add(parent);
          chain.push(parent);
          if (holders.has(parent)) underHolder = true;
          guid = actorParentGuid(parent);
        }
        if (underHolder) followers.set(actor, chain);
      }
    }
    this.followers = followers;
  }
}

function revisionOf(actor: Actor): number {
  let revision = actor.variablesRevision;
  for (const component of actor.components) revision += component.variablesRevision;
  return revision;
}
