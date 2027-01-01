import {
  isVirtualizedOverlayClass, OVERLAY_VIRTUALIZED_LAYER_ITEM_LIMIT, OVERLAY_VIRTUALIZED_NESTING_LIMIT, overlayLayoutKey, overlayVirtualizedItemsRealize,
  parseOverlayContainerProperties, type OverlayLayoutEntry,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";

type Pool = { layerId: string; owner: Actor; classId: string; actors: Map<number, Actor> };
/** Only visible indices (plus overscan) own Actors, components and render resources. */
export class SceneLayerVirtualization {
  private readonly pools = new Map<string, Pool>();
  /** Layers where an item could not be created: its Class may be loaded, or fit under what holds its container, later. */
  private readonly waiting = new Set<string>();

  /**
   * `byId` returns a guid index of `actors` (by default one built from them); a caller that keeps one passes it. It is
   * asked once, at the first ancestor walk, which comes before this call's first spawn or removal, so the index is the
   * one as of this call, and a layer without virtualized containers never needs one.
   */
  sync(layerId: string, actors: readonly Actor[], entries: ReadonlyMap<string, OverlayLayoutEntry>,
    spawn: (parent: Actor, classId: string, defaults: Record<string, unknown>) => Actor | null,
    remove: (actor: Actor) => void,
    byId: () => ReadonlyMap<string, Actor> = () => new Map(actors.map(actor => [actor.guid, actor]))): boolean {
    let changed = false;
    this.waiting.delete(layerId);
    const live = new Set<string>();
    let index: ReadonlyMap<string, Actor> | undefined;
    const ancestry = (actor: Actor): { depth: number; classes: Set<string> } => {
      index ??= byId();
      let parent: Actor | undefined = actor, depth = 0;
      const seen = new Set<string>(), classes = new Set<string>();
      while (parent && !seen.has(parent.guid)) {
        seen.add(parent.guid); classes.add(parent.classId);
        if (typeof parent.getVariable("virtualizedContainerId") === "string") depth++;
        const parentId = parent.getVariable("parentId");
        parent = typeof parentId === "string" ? index.get(parentId) : undefined;
      }
      return { depth, classes };
    };
    let liveCount = [...this.pools.values()].filter(pool => pool.layerId === layerId).reduce((count, pool) => count + [...pool.actors.values()].filter(actor => !actor.destroyed).length, 0);
    for (const owner of actors) {
      if (owner.destroyed || owner.sceneLayerId !== layerId) continue;
      // Most actors own no virtualized container; walk the ancestors only for those that do.
      let ancestors: ReturnType<typeof ancestry> | undefined;
      for (const component of owner.components) {
        if (component.destroyed || !isVirtualizedOverlayClass(component.classId)) continue;
        ancestors ??= ancestry(owner);
        // What a list stands under can change without its layer being laid out.
        if (ancestors.depth >= OVERLAY_VIRTUALIZED_NESTING_LIMIT) { this.waiting.add(layerId); break; }
        const key = overlayLayoutKey(owner.guid, component.guid), entry = entries.get(key);
        const p = parseOverlayContainerProperties(Object.fromEntries(component.variables));
        // One that a 2D Button turns off keeps its items, as it still draws.
        if (!entry?.virtual || !entry.realized || entry.drawn === false || component.getVariable("enabled") === false) continue;
        if (!overlayVirtualizedItemsRealize(p.itemClassId, ancestors.depth, ancestors.classes)) {
          if (p.itemClassId) this.waiting.add(layerId);
          continue;
        }
        live.add(key);
        let pool = this.pools.get(key);
        if (pool && (pool.classId !== p.itemClassId || pool.owner !== owner)) {
          for (const actor of pool.actors.values()) if (!actor.destroyed) { remove(actor); liveCount--; }
          this.pools.delete(key); pool = undefined; changed = true;
        }
        if (!pool) {
          pool = { layerId, owner, classId: p.itemClassId, actors: new Map() };
          this.pools.set(key, pool);
        }
        for (const [index, actor] of pool.actors) {
          if (index >= entry.virtual.first && index < entry.virtual.end && !actor.destroyed) continue;
          if (!actor.destroyed) { remove(actor); liveCount--; }
          pool.actors.delete(index); changed = true;
        }
        for (let index = entry.virtual.first; index < entry.virtual.end; index++) {
          if (pool.actors.has(index)) continue;
          if (liveCount >= OVERLAY_VIRTUALIZED_LAYER_ITEM_LIMIT) break;
          const actor = spawn(owner, p.itemClassId, { itemIndex: index, virtualizedContainerId: component.guid });
          if (actor && !actor.destroyed) { pool.actors.set(index, actor); liveCount++; changed = true; } else this.waiting.add(layerId);
        }
      }
    }
    for (const [key, pool] of this.pools) {
      if (pool.layerId !== layerId || live.has(key)) continue;
      for (const actor of pool.actors.values()) if (!actor.destroyed) { remove(actor); liveCount--; }
      this.pools.delete(key); changed = true;
    }
    return changed;
  }

  /**
   * Whether the layer still holds the items its last `sync` left: none was destroyed since, and none waits to be created.
   * Otherwise the next `sync` has something to do though its layout did not change.
   */
  settled(layerId: string): boolean {
    if (this.waiting.has(layerId)) return false;
    for (const pool of this.pools.values()) {
      if (pool.layerId === layerId) for (const actor of pool.actors.values()) if (actor.destroyed) return false;
    }
    return true;
  }

  remove(layerId: string): void {
    this.waiting.delete(layerId);
    for (const [key, pool] of this.pools) if (pool.layerId === layerId) this.pools.delete(key);
  }
  clear(): void { this.pools.clear(); this.waiting.clear(); }
}
