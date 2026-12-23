import type { CommandMessage } from "@haptic/bridge";
import { overlayPaintOrder } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import type { SceneLayerStructureChange } from "./scene-layer-structure-changes";
import { sceneLayerActors } from "./world-layer-index";

export interface SceneLayerPaintOrderHost {
  world: World;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

/** Ranks left between two neighbours, so what comes between them later takes a place without moving either. */
const RANK_GAP = 1024;

/** An actor's component order, and the slot and place it was last sent. */
interface Placed {
  components: string[];
  slotId: number | undefined;
  rank: number;
}

/**
 * Scene Layer 2D paint order, sent as `setOverlayPaintOrder` per actor slot: each layer's actors in hierarchy order
 * (`overlayPaintOrder`: parents before children, siblings in World order, which is authored order for loaded actors
 * and spawn order after) with their components in attach-tree order. The renderer breaks Z-Order ties with it, by which
 * of two ranks is higher and nothing else: actors keep their ranks while those still rise in order. One that spawns,
 * goes or moves later sends its own and not every one after it; one that moves earlier keeps its rank, above which those
 * it passed take new ones.
 *
 * Read again after a structure change in a layer (a spawn, destroy, re-parent or component change; the world's own leave
 * it), only the layers and the components of the actors it names, or when an actor gets its render slot.
 */
export class SceneLayerPaintOrder {
  private readonly host: SceneLayerPaintOrderHost;
  /** Actors on a render slot nothing was sent for yet. */
  private readonly slotted = new Set<Actor>();
  /** Per layer, its actors as last read. */
  private readonly layers = new Map<string, Map<Actor, Placed>>();

  constructor(host: SceneLayerPaintOrderHost) {
    this.host = host;
  }

  /** A layer actor got its render slot. */
  noteSlot(actor: Actor): void {
    this.slotted.add(actor);
  }

  sync(change: SceneLayerStructureChange | "all" | null): void {
    if (change === null && this.slotted.size === 0) return;
    const { world } = this.host;
    /** The layers to read: those of the actors named, or every one where an actor left the layer it was in. */
    let touched: Set<string> | null = new Set();
    if (change === "all") touched = null;
    else for (const actor of [...change?.actors ?? [], ...this.slotted]) {
      if (actor.sceneLayerId === null) { touched = null; break; }
      touched.add(actor.sceneLayerId);
    }
    const live = new Set<string>();
    for (const layer of world.getSceneLayers()) {
      live.add(layer.guid);
      const before = this.layers.get(layer.guid);
      if (before && touched && !touched.has(layer.guid)) continue;
      const placed = new Map<Actor, Placed>();
      const actors = sceneLayerActors(world, layer.guid).filter((actor) => !actor.destroyed);
      const order = overlayPaintOrder(actors.map((actor) => ({ id: actor.guid, parentId: actorParentGuid(actor), components: NO_COMPONENTS })));
      const byGuid = new Map(actors.map((actor) => [actor.guid, actor]));
      /** In paint order: each actor with what was sent of it, unless its components are to be read again. */
      const ordered = [...order.keys()].map((guid) => byGuid.get(guid)!);
      const ranks = keptRanks(ordered.map((actor) => before?.get(actor)?.rank));
      ordered.forEach((actor, index) => {
        const last = before?.get(actor), slotId = this.host.slot(actor), rank = ranks[index]!;
        const read = !last || change === "all" || change?.actors.has(actor);
        const components = read ? componentOrder(actor) : last.components;
        placed.set(actor, { components, slotId, rank });
        if (slotId === undefined || last && last.slotId === slotId && last.rank === rank && !this.slotted.has(actor) &&
          (components === last.components || sameIds(components, last.components))) return;
        this.host.emit({ type: "setOverlayPaintOrder", slotId, rank, components });
      });
      this.layers.set(layer.guid, placed);
    }
    this.slotted.clear();
    for (const layerId of this.layers.keys()) if (!live.has(layerId)) this.layers.delete(layerId);
  }
}

const NO_COMPONENTS: readonly [] = [];

const componentOrder = (actor: Actor): string[] => {
  const components = actor.components.filter((component) => !component.destroyed);
  if (components.length <= 1) return components.map((component) => component.guid);
  const self = { id: actor.guid, parentId: null, components: components.map((component) => ({ id: component.guid, parentId: component.parentId })) };
  return overlayPaintOrder([self]).get(actor.guid)!.components;
};

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Rising ranks for actors in order, from those they had: one that is above every rank before it stays, and the others
 * share the room up to the next that does.
 */
function keptRanks(last: ReadonlyArray<number | undefined>): number[] {
  const ranks: number[] = [];
  let previous = -1;
  for (let index = 0; index < last.length;) {
    let next = index;
    // Up to the first rank with room for all of those before it.
    while (next < last.length && !(last[next]! > previous + (next - index))) next++;
    const waiting = next - index, end = next < last.length ? last[next]! : previous + (waiting + 1) * RANK_GAP;
    for (let place = 1; place <= waiting; place++) ranks.push(previous + Math.floor(((end - previous) * place) / (waiting + 1)));
    if (next < last.length) ranks.push(end);
    previous = ranks[ranks.length - 1]!;
    index = next + 1;
  }
  return ranks;
}
