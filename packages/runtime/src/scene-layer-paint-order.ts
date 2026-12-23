import type { CommandMessage } from "@haptic/bridge";
import { overlayPaintOrder } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { sceneLayerActors } from "./world-layer-index";

export interface SceneLayerPaintOrderHost {
  world: World;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

/**
 * Scene Layer 2D paint order, sent as `setOverlayPaintOrder` per actor slot: each layer's actors in hierarchy order
 * (`overlayPaintOrder`: parents before children, siblings in World order, which is authored order for loaded actors
 * and spawn order after) with their components in attach-tree order. The renderer breaks Z-Order ties with it.
 *
 * Read again after a structure change in a layer (a spawn, destroy or component change; the world's own leave it) or a layout (a re-parent is a layout
 * input); only slots whose place changed are sent.
 */
export class SceneLayerPaintOrder {
  private readonly host: SceneLayerPaintOrderHost;
  private structureRevision = -1;
  private dirty = true;
  /** Per slot, the actor and order last sent. */
  private readonly sent = new Map<number, { actor: Actor; key: string }>();

  constructor(host: SceneLayerPaintOrderHost) {
    this.host = host;
  }

  /** A layer was laid out again: an actor may have changed parent. */
  noteLayout(): void {
    this.dirty = true;
  }

  sync(): void {
    const world = this.host.world;
    if (world.layerStructureRevision !== this.structureRevision) {
      this.structureRevision = world.layerStructureRevision;
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const live = new Set<number>();
    for (const layer of world.getSceneLayers()) {
      const actors = sceneLayerActors(world, layer.guid).filter((actor) => !actor.destroyed);
      const order = overlayPaintOrder(actors.map((actor) => ({
        id: actor.guid,
        parentId: actorParentGuid(actor),
        components: actor.components.filter((component) => !component.destroyed)
          .map((component) => ({ id: component.guid, parentId: component.parentId })),
      })));
      for (const actor of actors) {
        const slotId = this.host.slot(actor);
        const entry = order.get(actor.guid);
        if (slotId === undefined || !entry) continue;
        live.add(slotId);
        const key = `${entry.rank}|${entry.components.join("|")}`;
        const last = this.sent.get(slotId);
        if (last?.actor === actor && last.key === key) continue;
        this.host.emit({ type: "setOverlayPaintOrder", slotId, rank: entry.rank, components: entry.components });
        this.sent.set(slotId, { actor, key });
      }
    }
    // A despawned actor's slot forgets its order with it (and may hold another actor next).
    for (const slotId of this.sent.keys()) if (!live.has(slotId)) this.sent.delete(slotId);
  }
}
