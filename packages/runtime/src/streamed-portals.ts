import { PORTAL_CLASS_ID, streamedCopyId, streamedCopyIds, type Vec3 } from "@haptic/core";
import { ActorComponent, forgetStreamedPortalLink, streamedPortalLinkOf, type Actor, type StreamedPortalLink, type World } from "@haptic/object-model";
import { isLivePortal, type PortalRooms, type PortalTarget } from "./portal-links";
import type { SceneStreams } from "./scene-streams";
import { componentOwners } from "./world-component-index";

/** One Scene Streaming actor on the way to a Portal, and the ids of what is meant in its Scene, as that Scene has them. */
type Level = { streaming: Actor; /** Null for whichever Scene it streams. */ assetGuid: string | null; ids: readonly string[] };
/** Where a Portal of a streamed copy stands, outermost first: what is left to find it by once its copy is gone. */
type Place = readonly Level[];

interface StreamedPortalsHost {
  world(): World;
  streams(): Pick<SceneStreams, "actorInstance" | "actorReady" | "copyOf" | "state" | "targetGuid">;
  /** The Scene Streaming actors with Auto Load on, in whose bounds a point stands. */
  bounds(): (point: Vec3) => readonly Actor[];
  warn(component: ActorComponent): void;
}

const NOWHERE: PortalTarget = { exit: null, awaited: null };

/**
 * Links to Portals of streamed Scenes. Such a Portal goes with its copy, and the next copy has another one in its place:
 * the link stays all the same. It remembers the Scene Streaming actor and the Portal's ids as its Scene has them, waits
 * while the Scene is away, and leads to the new copy's Portal once that is there. It is forgotten when a script links the
 * Portal anew, when the Scene Streaming actor is gone, or while that one streams another Scene.
 *
 * A link chosen in the Inspector names them from the start (`StreamedPortalLink`). Its Link Back makes the other Portal
 * lead back, as the streamed Scene cannot name a Portal of the one around it.
 *
 * A link that a script gave a Portal **of** a copy, out of it, is remembered for the next copy in the same way.
 */
export class StreamedPortals {
  private readonly places = new WeakMap<ActorComponent, Place | null>();
  /** What scripts linked the Portals of a copy to, by its Scene Streaming actor and the Portal's place inside. */
  private readonly outward = new WeakMap<Actor, Map<string, { place: Place; target: ActorComponent }>>();
  /** Portals whose Link to a script wrote: nothing remembered counts for them. */
  private readonly written = new WeakSet<ActorComponent>();
  private readonly warned = new WeakSet<ActorComponent>();
  private readonly host: StreamedPortalsHost;

  constructor(host: StreamedPortalsHost) { this.host = host; }

  /** What asks once where every Portal leads: the boxes are placed at the first question. */
  rooms(): PortalRooms {
    let bounds: ReturnType<StreamedPortalsHost["bounds"]> | undefined;
    return {
      target: (component) => this.target(component),
      around: (exit, position) => {
        const streams = this.host.streams(), around: Actor[] = [];
        for (let held = exit.owner && streams.actorInstance(exit.owner)?.actor; held; held = streams.actorInstance(held)?.actor) around.push(held);
        // One of a copy is in that Scene, whichever neighbour's bounds reach past it too.
        return around.length ? around : (bounds ??= this.host.bounds())(position);
      },
      ready: (streaming) => this.ready(streaming),
    };
  }

  /** A script wrote the Portal's Link to. */
  linked(component: ActorComponent): void {
    this.written.add(component);
    forgetStreamedPortalLink(component);
    this.warned.delete(component);
    const target = component.getVariable("linkTo"), place = this.placeOf(component);
    if (isLivePortal(target)) this.placeOf(target);
    if (!place) return;
    // Seen from the outermost copy that the other Portal is not in itself: what is inside that one starts anew with it.
    const inside = new Set((isLivePortal(target) && this.placeOf(target) || []).map(({ streaming }) => streaming));
    for (const [index, { streaming }] of place.entries()) {
      const key = JSON.stringify(place.slice(index).map(({ assetGuid, ids }) => [assetGuid, ids]));
      if (isLivePortal(target) && !inside.has(streaming)) {
        let links = this.outward.get(streaming);
        if (!links) this.outward.set(streaming, links = new Map());
        links.set(key, { place: place.slice(index), target });
      } else this.outward.get(streaming)?.delete(key);
    }
  }

  /** The Scene of `streaming` is there, before its Begin Play: its Portals lead where they led, and those into it again. */
  arrived(streaming: Actor): void {
    const streams = this.host.streams();
    for (let holder: Actor | undefined = streaming; holder; holder = streams.actorInstance(holder)?.actor) {
      for (const { place, target } of this.outward.get(holder)?.values() ?? []) {
        const portal = this.find(place);
        if (!(portal instanceof ActorComponent) || !portal.owner || streams.actorInstance(portal.owner)?.actor !== streaming || this.written.has(portal)) continue;
        portal.setVariable("linkTo", target);
        forgetStreamedPortalLink(portal);
        this.written.add(portal);
      }
    }
    for (const owner of componentOwners(this.host.world(), PORTAL_CLASS_ID)) for (const component of owner.components)
      if (component.classId === PORTAL_CLASS_ID && !component.destroyed) this.target(component);
  }

  private target(component: ActorComponent): PortalTarget {
    const link = component.getVariable("linkTo");
    if (isLivePortal(link)) {
      this.placeOf(link);
      return { exit: link, awaited: null };
    }
    const authored = streamedPortalLinkOf(component);
    const place = link instanceof ActorComponent ? this.places.get(link) : authored && placeOfAuthored(authored);
    if (!place) return NOWHERE;
    const found = this.find(place);
    if (found === "gone" || found === null) {
      // One that its Scene no longer has; a script that destroyed it knows.
      if (found === "gone" && !this.warned.has(component) && !(link instanceof ActorComponent && link.guid === this.liveId(place))) {
        this.warned.add(component);
        this.host.warn(component);
      }
      return NOWHERE;
    }
    if (!(found instanceof ActorComponent)) return { exit: null, awaited: found };
    component.setVariable("linkTo", found);
    this.placeOf(found);
    if (authored && component.getVariable("linkBack") !== false && !this.written.has(found) && !streamedPortalLinkOf(found) && found.getVariable("linkTo") == null)
      found.setVariable("linkTo", component);
    return { exit: found, awaited: null };
  }

  private ready(streaming: Actor): boolean {
    const streams = this.host.streams();
    return !streaming.destroyed && streams.state(streaming) === "Loaded" && streams.actorReady(streaming);
  }

  /** The Portal at `place`, the Scene Streaming actor whose Scene it waits for, "gone" from a Scene that is there, or null for a way that ended. */
  private find(place: Place): ActorComponent | Actor | "gone" | null {
    const streams = this.host.streams(), world = this.host.world();
    let index = place.length - 1;
    while (index >= 0 && place[index]!.streaming.destroyed) index--;
    if (index < 0) return null;
    for (let streaming = place[index]!.streaming; ; index++) {
      const { assetGuid, ids } = place[index]!, copy = streams.copyOf(streaming);
      if (assetGuid !== null && (copy?.assetGuid ?? streams.targetGuid(streaming)) !== assetGuid) return null;
      if (!copy || !this.ready(streaming)) return streaming;
      const actor = world.findActor(streamedCopyId(copy.scene.guid, ids[0]!));
      if (!actor || actor.destroyed) return "gone";
      if (index < place.length - 1) { streaming = actor; continue; }
      const guid = streamedCopyId(copy.scene.guid, ...ids);
      return actor.components.find((component) => component.guid === guid && isLivePortal(component)) ?? "gone";
    }
  }

  /** The id the Portal at `place` has, or had, in the copy that is there now. */
  private liveId(place: Place): string | null {
    const { streaming, ids } = place[place.length - 1]!, copy = this.host.streams().copyOf(streaming);
    return copy ? streamedCopyId(copy.scene.guid, ...ids) : null;
  }

  /** Where a live Portal stands; null for one that is in no copy, or that a script spawned there. */
  private placeOf(component: ActorComponent): Place | null {
    const known = this.places.get(component);
    if (known !== undefined) return known;
    const streams = this.host.streams(), levels: Level[] = [];
    let ids = streamedCopyIds(component.guid), held = component.owner;
    for (let copy = held && streams.actorInstance(held); copy && ids; copy = streams.actorInstance(held)) {
      levels.unshift({ streaming: copy.actor, assetGuid: copy.assetGuid, ids });
      held = copy.actor;
      ids = streamedCopyIds(held.guid);
    }
    const place = levels.length ? levels : null;
    this.places.set(component, place);
    return place;
  }
}

function placeOfAuthored({ streaming, actorId, componentId }: StreamedPortalLink): Place {
  return [{ streaming, assetGuid: null, ids: [actorId, componentId] }];
}
