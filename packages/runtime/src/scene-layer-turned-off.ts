import { overlayActorRootVisual, overlayComponentsTurnedOff, overlayHolderOff } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { actorHoldingBox, overlaySlotActor } from "./scene-layer-layout-inputs";
import { isInWorld, SceneLayerStructureChanges } from "./scene-layer-structure-changes";

/** An actor with something off in it: whether a 2D Button that is off holds the actor, and the components of it that one turns off. */
interface TurnedOffRecord { held: boolean; parts: ReadonlySet<string> }

const isOff = (component: ActorComponent): boolean => !component.destroyed && component.getVariable("enabled") === false;

/**
 * What 2D Buttons that are off turn off with themselves in Play (core's `overlay-turned-off.ts`): their Scene Layer's
 * elements at any depth, over components and child actors. Input, focus and the view's look all ask this.
 *
 * Settled when asked, after a button's Enabled, the layers' structure or what seats a child actor changed: the changed
 * actor is resolved from its parent's answer, and what it holds only where that has something off in it. Else a question
 * is one look-up, and a World without a button that is off keeps nothing.
 */
export class SceneLayerTurnedOff {
  private readonly world: World;
  private readonly structure: SceneLayerStructureChanges;
  private readonly records = new Map<Actor, TurnedOffRecord>();
  /** The buttons that were off when last resolved: a write that changes nothing of it costs a look-up. */
  private readonly buttons = new WeakSet<ActorComponent>();
  private readonly written = new Set<Actor>();
  /** The components whose answer changed since the view last took them. */
  private changed = new Set<ActorComponent>();

  constructor(world: World) {
    this.world = world;
    this.structure = new SceneLayerStructureChanges(world);
    world.addChangeObserver({ onActorComponentChanged: (actor, component, kind) => {
      if (kind === "variable" && component.classId === "2DButtonComponent" && actor.sceneLayerId !== null && isOff(component) !== this.buttons.has(component)) this.written.add(actor);
    } });
  }

  has(component: ActorComponent): boolean {
    this.settle();
    return !!component.owner && this.records.get(component.owner)?.parts.has(component.guid) === true;
  }

  /** What seats an actor's child actors, or the actor in its parent, was written: a Slot Name. */
  note(actor: Actor): void { this.written.add(actor); }

  /** The components whose answer changed since the last call. */
  take(): ReadonlySet<ActorComponent> {
    this.settle();
    if (this.changed.size === 0) return this.changed;
    const { changed } = this;
    this.changed = new Set();
    return changed;
  }

  private settle(): void {
    const change = this.structure.take();
    if (change === null && this.written.size === 0) return;
    const roots = new Set(this.written);
    this.written.clear();
    if (change === "all") {
      for (const actor of this.records.keys()) roots.add(actor);
      for (const actor of this.world.getActors()) if (actor.sceneLayerId !== null) roots.add(actor);
    } else if (change !== null) for (const actor of change.actors) roots.add(actor);
    for (const actor of roots) this.resolve(actor, new Set());
  }

  private resolve(actor: Actor, visited: Set<Actor>): void {
    if (visited.has(actor)) return;
    visited.add(actor);
    const before = this.records.get(actor), live = isInWorld(this.world, actor) && actor.sceneLayerId !== null;
    const held = live && this.holds(actor);
    let off = false;
    for (const component of actor.components) {
      if (component.classId !== "2DButtonComponent") continue;
      if (isOff(component)) { this.buttons.add(component); off = true; }
      else this.buttons.delete(component);
    }
    const after = live && (held || off) ? { held, parts: overlayComponentsTurnedOff(overlaySlotActor(actor).components, held) } : undefined;
    // Nothing off in it, before or now: what it holds has its answer from elsewhere.
    if (!before && !after) return;
    if (after) this.records.set(actor, after);
    else this.records.delete(actor);
    for (const component of actor.components) if ((before?.parts.has(component.guid) ?? false) !== (after?.parts.has(component.guid) ?? false)) this.changed.add(component);
    for (const child of this.world.getChildren(actor.guid) ?? []) this.resolve(child, visited);
  }

  /** Whether a 2D Button that is off holds `actor`: one of its parent that holds what the actor is in, or one around the parent. */
  private holds(actor: Actor): boolean {
    const parentId = actorParentGuid(actor), parent = parentId ? this.world.findActor(parentId) : undefined;
    const record = parent && parent.sceneLayerId === actor.sceneLayerId ? this.records.get(parent) : undefined;
    if (!parent || !record) return false;
    if (record.held) return true;
    const holder = actorHoldingBox(parent, actor) ?? overlayActorRootVisual(parent);
    if (!holder) return false;
    const { components } = overlaySlotActor(parent);
    return record.parts.has(holder.guid) || overlayHolderOff(components.find((component) => component.id === holder.guid)!, components);
  }
}

const turnedOff = new WeakMap<object, SceneLayerTurnedOff>();

/** What 2D Buttons turn off in `world`, one for all who ask. */
export function sceneLayerTurnedOff(world: World): SceneLayerTurnedOff {
  let entry = turnedOff.get(world);
  if (!entry) turnedOff.set(world, entry = new SceneLayerTurnedOff(world));
  return entry;
}

/** Whether a 2D Button that holds a Scene Layer's `component` is off, which turns it off too. Its own Enabled is not asked. */
export function layerElementTurnedOff(component: ActorComponent): boolean {
  const owner = component.owner;
  return !!owner?.world && owner.sceneLayerId !== null && sceneLayerTurnedOff(owner.world as World).has(component);
}
