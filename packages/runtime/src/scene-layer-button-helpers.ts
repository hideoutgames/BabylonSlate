import { overlayActorDraws } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import type { RenderCommandEmitter } from "./render-command-emitter";
import { overlaySlotActor } from "./scene-layer-layout-inputs";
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
 * Read again after a structure change in a layer (a re-parent counts as one) or `note`; only an actor whose buttons differ from
 * what its last assignment sent is sent.
 */
export class SceneLayerButtonHelpers {
  private readonly host: SceneLayerButtonHelpersHost;
  private structureRevision = -1;
  private dirty = true;
  /** The parents helpers had when last read: one that lost its last helper is found here. */
  private parents = new Set<Actor>();

  constructor(host: SceneLayerButtonHelpersHost) {
    this.host = host;
  }

  /** A 2D Button's property was written. */
  note(): void {
    this.dirty = true;
  }

  sync(): void {
    const { world, slot, render } = this.host;
    if (!this.dirty && world.layerStructureRevision === this.structureRevision) return;
    this.dirty = false;
    this.structureRevision = world.layerStructureRevision;
    const affected = this.parents;
    this.parents = new Set();
    for (const helper of componentOwners(world, "2DButtonComponent")) {
      if (helper.destroyed || !helper.sceneLayerId || overlayActorDraws(overlaySlotActor(helper))) continue;
      affected.add(helper);
      const parentId = actorParentGuid(helper);
      const parent = parentId ? world.findActor(parentId) : undefined;
      if (!parent) continue;
      affected.add(parent);
      this.parents.add(parent);
    }
    for (const actor of affected) {
      const slotId = actor.destroyed ? undefined : slot(actor);
      if (slotId !== undefined) render.refreshOverlayButtons(actor, slotId);
    }
  }
}
