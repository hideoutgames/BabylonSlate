import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";

/** Past this many changed actors a layer is read again whole: a load, a list refilled, a menu closed. */
const WHOLE_ABOVE = 128;

/**
 * Whether an actor a change names is still in the World. One that is ending is not from before its On Destroyed on, where
 * scripts may have a layout run, and nothing names it again once it is destroyed.
 */
export const isInWorld = (world: World, actor: Actor): boolean => !actor.destroyed && world.findActor(actor.guid) === actor;

/** What changed in the structure of the Scene Layers since a reader last looked. */
export interface SceneLayerStructureChange {
  /** The actors that spawned, went (`isInWorld`), moved to another parent or layer, or whose components changed. */
  readonly actors: ReadonlySet<Actor>;
  /** The guids of the parents those actors had before and after. */
  readonly parents: ReadonlySet<string>;
}

/**
 * Collects the Scene Layer actors the World's structure notifications name, for what the overlay derives from the
 * hierarchy (paint order, inherited Opacity, button helpers): a damage number that spawns is read, not the layer.
 */
export class SceneLayerStructureChanges {
  private actors = new Set<Actor>();
  private parents = new Set<string>();
  /** Anything may have changed: the readers start over. */
  private whole = true;
  /** `World.layerStructureRevision` as of the last notification, which advances for changes in layers alone. */
  private revision: number;

  constructor(world: World) {
    this.revision = world.layerStructureRevision;
    world.addStructureObserver((actor) => {
      // Already advanced, also for an actor that just left its layer.
      if (world.layerStructureRevision === this.revision) return;
      this.revision = world.layerStructureRevision;
      if (actor === null || this.actors.size >= WHOLE_ABOVE) this.whole = true;
      if (this.whole || actor === null) return;
      this.actors.add(actor);
      const parentId = actorParentGuid(actor);
      if (parentId) this.parents.add(parentId);
    });
    world.addChangeObserver({
      // Told after the notification above, which named the actor if its layer is concerned.
      onActorParentChanged: (actor, previousParentGuid) => { if (previousParentGuid && this.actors.has(actor)) this.parents.add(previousParentGuid); },
    });
  }

  /** The changes since the last call: null when none, "all" when every layer is to be read again. */
  take(): SceneLayerStructureChange | "all" | null {
    if (this.whole) {
      this.whole = false;
      this.actors.clear();
      this.parents.clear();
      return "all";
    }
    if (this.actors.size === 0) return null;
    const { actors, parents } = this;
    this.actors = new Set();
    this.parents = new Set();
    return { actors, parents };
  }

  /** Read every layer again at the next `take`. */
  reset(): void { this.whole = true; }
}
