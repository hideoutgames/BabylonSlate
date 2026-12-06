import type { CommandMessage } from "@haptic/bridge";
import {
  LAYER_COMPONENT_CLASS_ID,
  LAYER_COMPONENT_MAX_LIVE,
  layerComponentSource,
  parseLayerComponentProperties,
  type LayerComponentHost,
  type LayerComponentSource,
} from "@haptic/core";
import type { Actor, ActorComponent, SceneLayer, World } from "@haptic/object-model";
import type { SceneLayers } from "./scene-layers";

interface LayerComponentsHost {
  world(): World;
  stopped(): boolean;
  layers(): Pick<SceneLayers, "createHosted" | "updateHost" | "remove">;
  /** The render slot of a realized actor; undefined before realization. */
  slot(actor: Actor): number | undefined;
  /** The Scene the session plays (its asset guid), which owns the hosted layers its actors make. */
  playSceneGuid(): string | null;
  frameId(): number;
  emit(command: CommandMessage): void;
}

interface Hosted {
  layer: SceneLayer;
  /** The source the layer was created for: a change makes a new layer. */
  sourceKey: string;
  /** The last host state sent: an unchanged one is not sent again. */
  sentKey: string;
  /** A Class source's root actor. */
  root: Actor | null;
}

const sourceKey = (source: LayerComponentSource): string => source.kind === "class" ? `class:${source.classId}` : `asset:${source.assetGuid}`;

/**
 * Layer Components in Play: each realized one on a world actor hosts a Scene Layer instance of its source (its Scene
 * Layer Actor Class as one root actor, or its Scene Layer asset), created with its owner and removed with it, with the
 * component or when its source changes. Other property changes reach the renderer as `sceneLayerHost`. At most
 * `LAYER_COMPONENT_MAX_LIVE` live at once: one past it shows nothing and logs a warning.
 */
export class LayerComponents {
  private readonly hosted = new Map<ActorComponent, Hosted>();
  private readonly refused = new WeakSet<ActorComponent>();
  private admitPending = false;
  private readonly host: LayerComponentsHost;

  constructor(host: LayerComponentsHost) {
    this.host = host;
  }

  /** The owner was realized: host each of its Layer Components. */
  attach(actor: Actor): void {
    if (actor.sceneLayerId) return;
    for (const component of actor.components) {
      if (component.classId === LAYER_COMPONENT_CLASS_ID) this.sync(component);
    }
  }

  /** The owner is being removed: its components' hosted layers go first. */
  detach(actor: Actor): void {
    for (const component of actor.components) this.release(component);
  }

  /**
   * A component's properties, its visibility or its owner's slot changed (or it was just attached): create, re-create
   * or remove its hosted layer for its source, else send its host state when it changed.
   */
  sync(component: ActorComponent): void {
    const owner = component.owner;
    if (this.host.stopped() || component.destroyed || !owner || owner.destroyed || owner.sceneLayerId ||
      component.classId !== LAYER_COMPONENT_CLASS_ID) return;
    const slot = this.host.slot(owner);
    // Not realized yet: `attach` hosts it once it is.
    if (slot === undefined) return;
    const properties = parseLayerComponentProperties(Object.fromEntries(component.variables));
    const source = layerComponentSource(properties);
    const current = this.hosted.get(component);
    if (current && (current.layer.destroyed || !source || current.sourceKey !== sourceKey(source))) this.release(component);
    if (!source) return;
    const host = this.hostState(component, owner, slot);
    const live = this.hosted.get(component);
    if (live) {
      const key = JSON.stringify(host);
      if (key === live.sentKey) return;
      live.sentKey = key;
      this.host.layers().updateHost(live.layer.guid, host);
      return;
    }
    if (this.hosted.size >= LAYER_COMPONENT_MAX_LIVE) {
      if (!this.refused.has(component)) {
        this.refused.add(component);
        this.host.emit({ type: "log", severity: "warning", category: "scene-layer", frameId: this.host.frameId(),
          message: `Layer Component on "${String(owner.getVariable("name") ?? owner.guid)}" shows nothing: at most ${LAYER_COMPONENT_MAX_LIVE} Layer Components show at once` });
      }
      return;
    }
    const layer = this.host.layers().createHosted(
      { component, source, host, tickOnPause: owner.tickOnPause },
      this.host.playSceneGuid(),
    );
    if (!layer || layer.destroyed) return;
    const root = source.kind === "class"
      ? this.host.world().getActors().find((actor) => actor.sceneLayerId === layer.guid && actor.getVariable("parentId") == null) ?? null
      : null;
    this.hosted.set(component, { layer, sourceKey: sourceKey(source), sentKey: JSON.stringify(host), root });
  }

  /** Remove a component's hosted layer (the component or its owner is going, or its source changed). */
  release(component: ActorComponent): void {
    const hosted = this.hosted.get(component);
    if (!hosted) return;
    this.hosted.delete(component);
    if (!hosted.layer.destroyed) this.host.layers().remove(hosted.layer.guid);
    // A component refused at the cap may fit now: from the next tick (`admitRefused`), never in the middle of the
    // removal or destruction that freed the place, while the leaving owner may still hold its render slot.
    this.admitPending = true;
  }

  /** The hosted layer of a component; null when it shows nothing. */
  sceneLayer(component: unknown): SceneLayer | null {
    const hosted = this.hosted.get(component as ActorComponent);
    return hosted && !hosted.layer.destroyed ? hosted.layer : null;
  }

  /** A Class source's root actor; null for a Scene Layer asset source, nothing shown or a root a script destroyed. */
  layerActor(component: unknown): Actor | null {
    const hosted = this.hosted.get(component as ActorComponent);
    return hosted && !hosted.layer.destroyed && hosted.root && !hosted.root.destroyed ? hosted.root : null;
  }

  /** Request Redraw on a World component. */
  requestRedraw(component: unknown): void {
    const layer = this.sceneLayer(component);
    if (layer) this.host.emit({ type: "layerComponentRedraw", layerId: layer.guid });
  }

  /** Stop: forget every hosted layer (the World ends them). */
  clear(): void {
    this.hosted.clear();
    this.admitPending = false;
  }

  /** At the start of a tick: hosts components refused at the cap while places have freed since. */
  admitRefused(): void {
    if (!this.admitPending) return;
    this.admitPending = false;
    if (this.hosted.size >= LAYER_COMPONENT_MAX_LIVE) return;
    for (const actor of this.host.world().getActors()) {
      if (actor.sceneLayerId) continue;
      for (const component of actor.components) {
        if (this.refused.has(component) && !this.hosted.has(component)) {
          this.refused.delete(component);
          this.sync(component);
          if (this.hosted.size >= LAYER_COMPONENT_MAX_LIVE) return;
        }
      }
    }
  }

  private hostState(component: ActorComponent, owner: Actor, slot: number): LayerComponentHost {
    const { layerActorClassId: _class, layerAssetGuid: _asset, ...display } = parseLayerComponentProperties(Object.fromEntries(component.variables));
    void _class; void _asset;
    return {
      ...display,
      componentId: component.guid,
      ownerActorGuid: owner.guid,
      ownerSlotId: slot,
      // The owner's own visibility hides the node the renderer shows it from.
      visible: component.getVariable("visible") !== false,
    };
  }
}
