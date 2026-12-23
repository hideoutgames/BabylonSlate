import { overlayActorDraws } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import type { RenderCommandEmitter } from "./render-command-emitter";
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
 * Read again after `note`, all of them, and after a structure change in a layer the helpers around the actors it
 * names; only an actor whose buttons differ from what its last assignment sent is sent.
 */
export class SceneLayerButtonHelpers {
  private readonly host: SceneLayerButtonHelpersHost;
  private dirty = true;
  private readonly slotted = new Set<Actor>();
  /** Each helper with the parent it had when last read: one that lost its last helper is found here. */
  private readonly helpers = new Map<Actor, Actor | null>();

  constructor(host: SceneLayerButtonHelpersHost) {
    this.host = host;
  }

  /** A 2D Button's property or an element's Visibility was written. */
  note(): void {
    this.dirty = true;
  }

  /** A layer actor got its render slot, and was left out until then. */
  noteSlot(actor: Actor): void {
    this.slotted.add(actor);
  }

  sync(change: SceneLayerStructureChange | "all" | null): void {
    if (!this.dirty && change === null && this.slotted.size === 0) return;
    const affected = new Set(this.slotted);
    this.slotted.clear();
    if (this.dirty || change === "all") {
      this.dirty = false;
      for (const parent of this.helpers.values()) if (parent) affected.add(parent);
      this.helpers.clear();
      for (const actor of componentOwners(this.host.world, "2DButtonComponent")) this.read(actor, affected);
    } else if (change !== null) this.follow(change, affected);
    const { slot, render } = this.host;
    for (const actor of affected) {
      const slotId = actor.destroyed ? undefined : slot(actor);
      if (slotId !== undefined) render.refreshOverlayButtons(actor, slotId);
    }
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
    if (this.helpers.size === 0 && ![...actors].some((actor) => actor.components.some((component) => component.classId === "2DButtonComponent"))) return;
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
    for (const actor of near) this.read(actor, affected);
  }
}
