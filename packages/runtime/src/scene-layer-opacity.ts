import type { CommandMessage } from "@haptic/bridge";
import { overlayInheritedOpacity, supportsOverlayVisualStyle, type OverlayOpacityActor } from "@haptic/core";
import type { Actor, World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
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
 * Nothing runs on a tick that changed nothing. A spawn, destroy or component change in a layer (the World's `layerStructureRevision`)
 * or a re-parent (a layout that moved an actor under another) resolves every layer again; an Opacity write (a script,
 * a Tween 2D Opacity tick) resolves only the written actor's subtree, from its ancestors' values.
 */
export class SceneLayerOpacity {
  private readonly host: SceneLayerOpacityHost;
  private structureRevision = -1;
  private full = true;
  private layoutMoved = false;
  /** Actors an Opacity write touched since the last sync. */
  private readonly written = new Set<Actor>();
  /** Per layer actor, its parent guid as last resolved; and the layer actors by guid and their children. */
  private parents = new Map<Actor, string | null>();
  private byGuid = new Map<string, Actor>();
  private children = new Map<string, Actor[]>();
  /** Per slot, the actor and values last sent. */
  private readonly sent = new Map<number, { actor: Actor; key: string }>();

  constructor(host: SceneLayerOpacityHost) {
    this.host = host;
  }

  /** A layer was laid out again: an actor may have changed parent. */
  noteLayout(): void {
    this.layoutMoved = true;
  }

  /** A layer actor got its render slot: every layer resolves again, as after a spawn. */
  noteSlot(): void {
    this.full = true;
  }

  /** A component of `actor` had its Opacity written. */
  noteOpacity(actor: Actor): void {
    if (actor.sceneLayerId) this.written.add(actor);
  }

  sync(): void {
    const world = this.host.world;
    if (world.layerStructureRevision !== this.structureRevision) {
      this.structureRevision = world.layerStructureRevision;
      this.full = true;
    }
    if (!this.full && this.layoutMoved) {
      // A re-parent is rare next to the layouts a scroll or a resize runs: only a changed parent resolves again.
      for (const [actor, parentId] of this.parents) if (!actor.destroyed && actorParentGuid(actor) !== parentId) { this.full = true; break; }
    }
    this.layoutMoved = false;
    if (this.full) {
      this.full = false;
      this.written.clear();
      this.index();
      const live = new Set<number>();
      for (const layer of world.getSceneLayers()) {
        const actors = sceneLayerActors(world, layer.guid).filter((actor) => !actor.destroyed);
        this.send(actors, overlayInheritedOpacity(actors.map(opacityActor)), live);
      }
      // A despawned actor's slot forgets its values with it (and may hold another actor next).
      for (const slotId of this.sent.keys()) if (!live.has(slotId)) this.sent.delete(slotId);
      return;
    }
    if (this.written.size === 0) return;
    const roots = [...this.written].filter((actor) => !actor.destroyed);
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
        if (!parent || seen.has(parent)) break;
        seen.add(parent);
        ancestors.push(parent);
        parentId = this.parents.get(parent) ?? null;
      }
      this.send(subtree, overlayInheritedOpacity([...ancestors, ...subtree].map(opacityActor)));
    }
  }

  private index(): void {
    this.parents = new Map();
    this.byGuid = new Map();
    this.children = new Map();
    for (const layer of this.host.world.getSceneLayers()) {
      for (const actor of sceneLayerActors(this.host.world, layer.guid)) {
        if (actor.destroyed) continue;
        const parentId = actorParentGuid(actor);
        this.parents.set(actor, parentId);
        this.byGuid.set(actor.guid, actor);
        if (!parentId) continue;
        const list = this.children.get(parentId);
        if (list) list.push(actor);
        else this.children.set(parentId, [actor]);
      }
    }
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
      for (const child of this.children.get(actor.guid) ?? []) stack.push(child);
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
    }
  }
}

function opacityActor(actor: Actor): OverlayOpacityActor {
  const container = actor.getVariable("virtualizedContainerId");
  return {
    id: actor.guid,
    parentId: actorParentGuid(actor),
    containerComponentId: typeof container === "string" ? container : null,
    components: actor.components.filter((component) => !component.destroyed)
      .map((component) => ({ id: component.guid, classId: component.classId, parentId: component.parentId, opacity: component.getVariable("opacity") })),
  };
}
