import type { Actor, World } from "@haptic/object-model";

const NO_ACTORS: ReadonlySet<Actor> = new Set();

/**
 * The actors of each Scene Layer that anything wrote (a variable, a transform, a component's, which components it has
 * or what they are attached to) since the layer's writes were last taken, from the World's change notifications. What a
 * layer derives from its actors is then checked for those alone, and not at all on a tick that wrote none.
 */
export class SceneLayerWrites {
  private readonly byLayer = new Map<string, Set<Actor>>();

  constructor(world: World) {
    const note = (actor: Actor): void => {
      const layerId = actor.sceneLayerId;
      if (layerId === null) return;
      this.byLayer.get(layerId)?.add(actor);
    };
    world.addChangeObserver({ onActorTransformChanged: note, onActorVariableChanged: note, onActorComponentChanged: note });
  }

  written(layerId: string): ReadonlySet<Actor> {
    return this.byLayer.get(layerId) ?? NO_ACTORS;
  }

  /** The layer's actors as they are now are known: only later writes count. Before the first call none are noted. */
  take(layerId: string): void {
    const written = this.byLayer.get(layerId);
    if (written) written.clear();
    else this.byLayer.set(layerId, new Set());
  }

  remove(layerId: string): void { this.byLayer.delete(layerId); }
  clear(): void { this.byLayer.clear(); }
}
