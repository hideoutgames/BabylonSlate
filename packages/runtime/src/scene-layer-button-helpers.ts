import { overlayActorDraws } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { isLayerControlOff, overlayButtonsGiven, type RenderCommandEmitter } from "./render-command-emitter";
import { overlaySlotActor } from "./scene-layer-layout-inputs";
import { isInWorld, type SceneLayerStructureChange } from "./scene-layer-structure-changes";
import { componentOwners } from "./world-component-index";

export interface SceneLayerButtonHelpersHost {
  world: World;
  slot(actor: Actor): number | undefined;
  render: Pick<RenderCommandEmitter, "refreshOverlayButtons">;
}

/**
 * Keeps what Play drew in step with the 2D Buttons on child actors that draw nothing themselves, which make their
 * parent's visual clickable while they hold nothing (`overlayButtonHelpers`). The parent's mesh assignment carries the
 * button and its Hit Test, and the helper's own says whether its button draws a rectangle, so each depends on other
 * actors: a helper that was spawned, attached, detached, destroyed, given or left without a label or had its Hit Test
 * written sends the two again.
 *
 * Read again after `note`, all of them, after a structure change in a layer the helpers around the actors it names, and
 * after `noteButton` that button's actor and its parent, with what is off and may leave its tap to one of the two; only
 * an actor whose buttons differ from what its last assignment sent is sent.
 */
export class SceneLayerButtonHelpers {
  private readonly host: SceneLayerButtonHelpersHost;
  private dirty = true;
  private readonly slotted = new Set<Actor>();
  /** Each helper with the parent it had when last read: one that lost its last helper is found here. */
  private readonly helpers = new Map<Actor, Actor | null>();
  /** Child actors with a control or button that is off: a tap on it goes to the button that holds the actor (`overlayButtonsHolding`). */
  private readonly off = new Set<Actor>();
  /** The actors a 2D Button of which was written. */
  private readonly written = new Set<Actor>();
  /** What the buttons of such an actor gave the others when last read (`overlayButtonsGiven`), until the tree changes around it. */
  private given = new WeakMap<Actor, string>();

  constructor(host: SceneLayerButtonHelpersHost) {
    this.host = host;
  }

  /** An element's Visibility was written. */
  note(): void {
    this.dirty = true;
  }

  /** A property of a 2D Button of `actor` was written. */
  noteButton(actor: Actor): void {
    this.written.add(actor);
  }

  /** A layer actor got its render slot, and was left out until then. */
  noteSlot(actor: Actor): void {
    this.slotted.add(actor);
    this.readOff(actor);
  }

  sync(change: SceneLayerStructureChange | "all" | null): void {
    if (!this.dirty && change === null && this.slotted.size === 0 && this.written.size === 0) return;
    const affected = new Set(this.slotted);
    this.slotted.clear();
    if (this.dirty || change === "all") {
      this.dirty = false;
      this.written.clear();
      this.given = new WeakMap();
      for (const parent of this.helpers.values()) if (parent) affected.add(parent);
      this.helpers.clear();
      for (const actor of this.off) affected.add(actor);
      // One that joined a parent in the same tick is not among them yet.
      for (const actor of change === "all" ? this.host.world.getActors() : [...this.off, ...change?.actors ?? []]) this.readOff(actor);
      for (const actor of this.off) affected.add(actor);
      for (const actor of componentOwners(this.host.world, "2DButtonComponent")) this.read(actor, affected);
    } else {
      if (change !== null) this.follow(change, affected);
      this.followWritten(affected);
    }
    const { slot, render } = this.host;
    for (const actor of affected) {
      const slotId = actor.destroyed ? undefined : slot(actor);
      if (slotId !== undefined) render.refreshOverlayButtons(actor, slotId);
    }
  }

  /**
   * A button's properties decide how taps on its actor and on the parent it may make clickable go. Anything else depends
   * on the tree and on what is off, but for what is off under those two, which leaves its tap to such a button.
   */
  private followWritten(affected: Set<Actor>): void {
    if (this.written.size === 0) return;
    const { world } = this.host, holders = new Set<Actor>();
    for (const actor of this.written) {
      if (!isInWorld(world, actor)) continue;
      const parentId = actorParentGuid(actor), parent = parentId ? world.findActor(parentId) : undefined, given = overlayButtonsGiven(actor, world);
      affected.add(actor);
      if (parent) affected.add(parent);
      if (given === this.given.get(actor)) continue;
      this.given.set(actor, given);
      holders.add(actor);
      if (parent) holders.add(parent);
    }
    this.written.clear();
    if (holders.size > 0) for (const actor of this.off) if (this.stands(actor, holders)) affected.add(actor);
  }

  private readOff(actor: Actor): void {
    if (!actor.destroyed && actor.sceneLayerId && actorParentGuid(actor) && actor.components.some(isLayerControlOff)) this.off.add(actor);
    else this.off.delete(actor);
  }

  /** Whether one of `holders` holds `actor`, at any depth. */
  private stands(actor: Actor, holders: ReadonlySet<Actor>): boolean {
    const visited = new Set<Actor>();
    for (let at: Actor | undefined = actor; at && !visited.has(at);) {
      visited.add(at);
      const parentId = actorParentGuid(at);
      at = parentId ? this.host.world.findActor(parentId) : undefined;
      if (at && holders.has(at)) return true;
    }
    return false;
  }

  /** Whether `actor` is a helper now, kept with its parent; both, and the parent it had, are `affected`. */
  private read(actor: Actor, affected: Set<Actor>): void {
    const before = this.helpers.get(actor);
    if (before) affected.add(before);
    if (!isInWorld(this.host.world, actor) || !actor.sceneLayerId || !actor.components.some((component) => component.classId === "2DButtonComponent" && !component.destroyed) ||
      overlayActorDraws(overlaySlotActor(actor))) {
      this.helpers.delete(actor);
      return;
    }
    const parentId = actorParentGuid(actor), parent = parentId ? this.host.world.findActor(parentId) ?? null : null;
    this.helpers.set(actor, parent);
    affected.add(actor);
    if (parent) affected.add(parent);
  }

  /**
   * What a changed actor's place or components decide: whether it is a helper, whether its parent holds an element (and
   * so is no click area for its own parent), whether its helper children have a visual to make clickable, and what
   * everything under it inherits of Visibility.
   */
  private follow({ actors, parents }: SceneLayerStructureChange, affected: Set<Actor>): void {
    if (this.helpers.size === 0 && this.off.size === 0 && ![...actors].some((actor) => actor.components.some((component) => component.classId === "2DButtonComponent" || isLayerControlOff(component)))) return;
    const { world } = this.host;
    const near = new Set<Actor>();
    const under = (actor: Actor) => {
      if (near.has(actor)) return;
      near.add(actor);
      for (const child of world.getChildren(actor.guid) ?? []) under(child);
    };
    for (const actor of actors) under(actor);
    for (const guid of parents) {
      const parent = world.findActor(guid);
      if (parent) near.add(parent);
    }
    // The button that an off one leaves its tap to may be a parent's helper, which is beside it and no longer is one, or is now.
    const holders = new Set(near);
    for (const actor of near) {
      const before = this.helpers.get(actor);
      this.given.delete(actor);
      this.read(actor, affected);
      for (const parent of [before, this.helpers.get(actor)]) if (parent) holders.add(parent);
      if (this.off.has(actor)) affected.add(actor);
      this.readOff(actor);
      if (this.off.has(actor)) affected.add(actor);
    }
    for (const actor of this.off) if (!near.has(actor) && this.stands(actor, holders)) affected.add(actor);
  }
}
