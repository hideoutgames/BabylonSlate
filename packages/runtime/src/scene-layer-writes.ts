import type { Actor, World } from "@haptic/object-model";
import { ACTOR_LAYOUT_VARIABLES } from "./scene-layer-layout-inputs";

const NO_ACTORS: ReadonlySet<Actor> = new Set();

/**
 * The actors of each Scene Layer that anything wrote (a variable its layout reads, a transform, any variable or
 * transform of a component, which components it has or what they are attached to) since the layer's writes were last taken, from the World's change notifications. What a
 * layer derives from its actors is then checked for those alone, and not at all on a tick that wrote none.
 */
export class SceneLayerWrites {
  private readonly byLayer = new Map<string, Set<Actor>>();
  /** Of those, the ones whose transform something other than physics wrote. */
  private readonly posed = new Set<Actor>();

  constructor(world: World) {
    const note = (actor: Actor): void => {
      const layerId = actor.sceneLayerId;
      if (layerId === null) return;
      this.byLayer.get(layerId)?.add(actor);
    };
    world.addChangeObserver({ variableKeys: ACTOR_LAYOUT_VARIABLES,
      onActorTransformChanged: (actor, source) => {
        note(actor);
        if (source === "script" && actor.sceneLayerId !== null && this.byLayer.has(actor.sceneLayerId)) this.posed.add(actor);
      },
      onActorVariableChanged: note, onActorComponentChanged: note });
  }

  written(layerId: string): ReadonlySet<Actor> {
    return this.byLayer.get(layerId) ?? NO_ACTORS;
  }

  /** Whether one of the actors given another pose since, by anything but physics, is one that `matters`; the others are forgotten. */
  anyPosed(matters: (actor: Actor) => boolean): boolean {
    if (this.posed.size > 0) for (const actor of this.posed) {
      if (!actor.destroyed && matters(actor)) return true;
      this.posed.delete(actor);
    }
    return false;
  }

  private readonly forgetPose = (actor: Actor): void => { this.posed.delete(actor); };

  /** The layer's actors as they are now are known: only later writes count. Before the first call none are noted. */
  take(layerId: string): void {
    const written = this.byLayer.get(layerId);
    if (written) {
      // Asked for each layer in every tick, most of which were written nothing.
      if (written.size === 0) return;
      written.forEach(this.forgetPose);
      written.clear();
    }
    else this.byLayer.set(layerId, new Set());
  }

  remove(layerId: string): void {
    for (const actor of this.written(layerId)) this.posed.delete(actor);
    this.byLayer.delete(layerId);
  }
  clear(): void { this.byLayer.clear(); this.posed.clear(); }
}
