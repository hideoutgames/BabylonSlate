import type { CommandMessage } from "@haptic/bridge";
import { normalizeOverlayLayoutSlot, overlayInheritedOpacity, supportsOverlayVisualStyle, type OverlayOpacityActor } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { isInWorld, type SceneLayerStructureChange } from "./scene-layer-structure-changes";
import { sceneLayerActors } from "./world-layer-index";

export interface SceneLayerOpacityHost {
  world: World;
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

/**
 * Scene Layer inherited Opacity, sent as `setOverlayInheritedOpacity` per actor slot: what each visual component's
 * ancestors multiply its own Opacity by (`overlayInheritedOpacity`). Only slots whose values changed are sent.
 *
 * Nothing runs on a tick that changed nothing. An Opacity write (a script, a Tween 2D Opacity tick) or a structure
 * change in a layer (a spawn, destroy, re-parent or component change) resolves only the written or changed actor's
 * subtree, from its ancestors' values; the first sync, a new render slot and a change that names no actor resolve
 * every layer again.
 */
export class SceneLayerOpacity {
  private readonly host: SceneLayerOpacityHost;
  private full = true;
  /** Actors an Opacity write touched since the last sync. */
  private readonly written = new Set<Actor>();
  /** Per layer actor, its parent guid as last resolved; and the layer actors by guid and their children. */
  private parents = new Map<Actor, string | null>();
  private byGuid = new Map<string, Actor>();
  private children = new Map<string, Actor[]>();
  /** Per slot, the actor and values last sent; and the slot each actor was last sent on. */
  private readonly sent = new Map<number, { actor: Actor; key: string }>();
  private readonly slots = new Map<Actor, number>();

  constructor(host: SceneLayerOpacityHost) {
    this.host = host;
  }

  /** A layer actor got its render slot: its values are sent there. */
  noteSlot(actor: Actor): void {
    if (!actor.sceneLayerId) return;
    this.forget(actor);
    this.written.add(actor);
  }

  /** A component of `actor` had its Opacity or Slot Name written, or `actor` asked for another Named Slot. */
  noteOpacity(actor: Actor): void {
    if (actor.sceneLayerId) this.written.add(actor);
  }

  sync(change: SceneLayerStructureChange | "all" | null): void {
    if (change === "all") this.full = true;
    if (this.full) {
      this.full = false;
      this.written.clear();
      this.index();
      const live = new Set<number>();
      for (const layer of this.host.world.getSceneLayers()) {
        const actors = sceneLayerActors(this.host.world, layer.guid).filter((actor) => !actor.destroyed);
        this.send(actors, overlayInheritedOpacity(actors.map(opacityActor)), live);
      }
      // A despawned actor's slot forgets its values with it (and may hold another actor next).
      for (const [slotId, { actor }] of this.sent) if (!live.has(slotId)) { this.sent.delete(slotId); this.slots.delete(actor); }
      return;
    }
    if (change !== null && change !== "all") for (const actor of change.actors) this.follow(actor);
    if (this.written.size === 0) return;
    const roots = [...this.written].filter((actor) => this.parents.has(actor));
    this.written.clear();
    const done = new Set<Actor>();
    for (const root of roots) {
      if (done.has(root)) continue;
      const subtree = this.subtree(root);
      for (const actor of subtree) done.add(actor);
      const ancestors: Actor[] = [];
      const seen = new Set<Actor>([root]);
      for (let parentId = this.parents.get(root) ?? null; parentId;) {
        const parent = this.byGuid.get(parentId);
        // A parent in another layer passes nothing on, as every layer resolved by itself says (`full`).
        if (!parent || seen.has(parent) || parent.sceneLayerId !== root.sceneLayerId) break;
        seen.add(parent);
        ancestors.push(parent);
        parentId = this.parents.get(parent) ?? null;
      }
      this.send(subtree, overlayInheritedOpacity([...ancestors, ...subtree].map(opacityActor)));
    }
  }

  /** Keeps the index of the layers' actors with one that changed, and has its subtree resolved again. */
  private follow(actor: Actor): void {
    const inLayer = isInWorld(this.host.world, actor) && actor.sceneLayerId !== null, before = this.parents.get(actor);
    if (before) {
      const siblings = this.children.get(before)?.filter((entry) => entry !== actor);
      if (siblings?.length) this.children.set(before, siblings); else this.children.delete(before);
    }
    if (!inLayer) {
      if (!this.parents.delete(actor)) return;
      if (this.byGuid.get(actor.guid) === actor) this.byGuid.delete(actor.guid);
      this.forget(actor);
      // Its children inherit nothing from it any more.
      for (const child of this.children.get(actor.guid) ?? []) this.written.add(child);
      return;
    }
    this.add(actor);
    this.written.add(actor);
  }

  /** The slot an actor was sent on forgets its values with it (and may hold another actor already). */
  private forget(actor: Actor): void {
    const slotId = this.slots.get(actor);
    this.slots.delete(actor);
    if (slotId !== undefined && this.sent.get(slotId)?.actor === actor) this.sent.delete(slotId);
  }

  private index(): void {
    this.parents = new Map();
    this.byGuid = new Map();
    this.children = new Map();
    for (const layer of this.host.world.getSceneLayers()) {
      for (const actor of sceneLayerActors(this.host.world, layer.guid)) if (!actor.destroyed) this.add(actor);
    }
  }

  private add(actor: Actor): void {
    const parentId = actorParentGuid(actor);
    this.parents.set(actor, parentId);
    this.byGuid.set(actor.guid, actor);
    if (!parentId) return;
    const list = this.children.get(parentId);
    if (list) list.push(actor);
    else this.children.set(parentId, [actor]);
  }

  private subtree(root: Actor): Actor[] {
    const result: Actor[] = [];
    const seen = new Set<Actor>();
    const stack = [root];
    while (stack.length > 0) {
      const actor = stack.pop()!;
      if (seen.has(actor) || actor.destroyed) continue;
      seen.add(actor);
      result.push(actor);
      for (const child of this.children.get(actor.guid) ?? []) if (child.sceneLayerId === root.sceneLayerId) stack.push(child);
    }
    return result;
  }

  private send(actors: readonly Actor[], inherited: ReturnType<typeof overlayInheritedOpacity>, live?: Set<number>): void {
    for (const actor of actors) {
      const slotId = this.host.slot(actor);
      if (slotId === undefined) continue;
      const values = inherited.get(actor.guid);
      const components: Record<string, number> = {};
      let any = false;
      for (const component of actor.components) {
        if (component.destroyed || !supportsOverlayVisualStyle(component.classId)) continue;
        components[component.guid] = values?.get(component.guid) ?? 1;
        any = true;
      }
      if (!any) continue;
      live?.add(slotId);
      const key = JSON.stringify(components);
      const last = this.sent.get(slotId);
      if (last?.actor === actor && last.key === key) continue;
      this.host.emit({ type: "setOverlayInheritedOpacity", slotId, components });
      this.sent.set(slotId, { actor, key });
      this.slots.set(actor, slotId);
    }
  }
}

function opacityActor(actor: Actor): OverlayOpacityActor {
  const container = actor.getVariable("virtualizedContainerId");
  return {
    id: actor.guid,
    parentId: actorParentGuid(actor),
    containerComponentId: typeof container === "string" ? container : null,
    slotName: normalizeOverlayLayoutSlot(actor.getVariable("layoutSlot"))?.slotName,
    components: actor.components.filter((component) => !component.destroyed)
      .map((component) => ({ id: component.guid, classId: component.classId, parentId: component.parentId, opacity: component.getVariable("opacity"),
        properties: { slotName: component.getVariable("slotName") } })),
  };
}
