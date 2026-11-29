import type { CommandMessage } from "@haptic/bridge";
import { normalizeRenderTransform, type RenderTransform2D } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { sceneLayerActors } from "./world-layer-index";

export interface SceneLayerRenderTransformsHost {
  world: World;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

type Payload = Extract<CommandMessage, { type: "setRenderTransforms" }>;

/** An actor's own render transform (`renderTransform` variable) as drawn, undefined at defaults. */
export const actorRenderTransform = (actor: Actor): RenderTransform2D | undefined => normalizeRenderTransform(actor.getVariable("renderTransform"));

const holdsRenderTransform = (actor: Actor): boolean =>
  actor.getVariable("renderTransform") !== undefined ||
  actor.components.some((component) => !component.destroyed && component.getVariable("renderTransform") !== undefined);

/**
 * Scene Layer render transforms, sent as `setRenderTransforms` per actor slot after each publish's layouts. They are
 * the `renderTransform` variables of layer actors and their components, which nothing laid out, picked or simulated
 * reads (the layout gate compares only the variables the layout reads, so a write lays nothing out again): only this
 * sends them, apart from the visuals, so a write never rebuilds one. Play's actor roots are flat, so each slot also
 * names its nearest ancestor with an actor render transform, whose transform it draws with.
 *
 * Holders (actors whose actor or components have the variable) are found on a structure change, or when a write
 * notes one (`note`); between those, a publish compares their variable revisions, and a world without any costs one
 * revision compare.
 */
export class SceneLayerRenderTransforms {
  private readonly host: SceneLayerRenderTransformsHost;
  private holders = new Set<Actor>();
  /** Layer actors under a holder: their holder ancestors, nearest first. */
  private followers = new Map<Actor, Actor[]>();
  private structureRevision = -1;
  private readonly revisions = new Map<Actor, number>();
  /** Per slot, the actor and payload last sent. */
  private readonly sent = new Map<number, { actor: Actor; key: string }>();
  private dirty = false;

  constructor(host: SceneLayerRenderTransformsHost) {
    this.host = host;
  }

  /** A script or property write gave `actor` (or one of its components) a render transform. */
  note(actor: Actor): void {
    if (!actor.sceneLayerId || actor.destroyed) return;
    if (!this.holders.has(actor)) this.structureRevision = -1;
    this.dirty = true;
  }

  sync(): void {
    const world = this.host.world;
    if (world.structuralRevision !== this.structureRevision) this.index();
    if (this.holders.size === 0 && this.sent.size === 0) return;
    let changed = this.dirty;
    if (!changed) {
      for (const actor of this.holders) {
        if (this.revisions.get(actor) !== revisionOf(actor)) { changed = true; break; }
      }
    }
    if (!changed) return;
    this.dirty = false;
    const payloads = new Map<number, { actor: Actor; payload: Payload }>();
    let complete = true;
    const add = (actor: Actor) => {
      const slotId = this.host.slot(actor);
      if (slotId === undefined) { complete = false; return; }
      payloads.set(slotId, { actor, payload: this.payload(actor, slotId) });
    };
    for (const actor of this.holders) {
      this.revisions.set(actor, revisionOf(actor));
      add(actor);
    }
    for (const actor of this.followers.keys()) if (!this.holders.has(actor)) add(actor);
    // An actor still without a render slot is read again on the next publish.
    if (!complete) this.dirty = true;
    for (const [slotId, { actor, payload }] of payloads) {
      const key = JSON.stringify(payload);
      const last = this.sent.get(slotId);
      if (last?.actor === actor && last.key === key) continue;
      this.host.emit(payload);
      this.sent.set(slotId, { actor, key });
    }
    for (const [slotId, last] of this.sent) {
      if (payloads.has(slotId)) continue;
      this.sent.delete(slotId);
      // A despawned actor's slot was cleared with it (and may hold another actor now).
      if (!last.actor.destroyed && this.host.slot(last.actor) === slotId) this.host.emit({ type: "setRenderTransforms", slotId });
    }
  }

  private payload(actor: Actor, slotId: number): Payload {
    const own = actorRenderTransform(actor);
    let inheritSlotId: number | undefined;
    for (const ancestor of this.followers.get(actor) ?? []) {
      if (ancestor.destroyed || !actorRenderTransform(ancestor)) continue;
      inheritSlotId = this.host.slot(ancestor);
      break;
    }
    const components: NonNullable<Payload["components"]> = [];
    for (const component of actor.components) {
      if (component.destroyed) continue;
      const transform = normalizeRenderTransform(component.getVariable("renderTransform"));
      if (transform) components.push({ componentId: component.guid, transform });
    }
    return {
      type: "setRenderTransforms", slotId,
      ...(own ? { actor: own } : {}),
      ...(inheritSlotId !== undefined ? { inheritSlotId } : {}),
      ...(components.length ? { components } : {}),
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
        for (let guid = actorParentGuid(actor); guid;) {
          const parent = world.findActor(guid);
          if (!parent || seen.has(parent)) break;
          seen.add(parent);
          if (holders.has(parent)) chain.push(parent);
          guid = actorParentGuid(parent);
        }
        if (chain.length) followers.set(actor, chain);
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
