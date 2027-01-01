import {
  parsePortalProperties, portalFrame, PORTAL_CLASS_ID, UNITS_PER_METRE,
  type PortalFrame, type PortalOpening, type PortalProperties, type Transform, type Vec3,
} from "@haptic/core";
import { ActorComponent, type Actor, type World } from "@haptic/object-model";
import { ParsedComponentProperties } from "./parsed-component-properties";
import { componentWorldTransform } from "./tween-transforms";
import { componentOwners } from "./world-component-index";

const settings = new ParsedComponentProperties<PortalProperties>((raw) => parsePortalProperties({ ...raw as object, linkTo: null }));

/** Whether a value names a portal one can lead to: a live Portal component in the world, itself included. */
export function isLivePortal(value: unknown): value is ActorComponent {
  return value instanceof ActorComponent && !value.destroyed && value.classId === PORTAL_CLASS_ID &&
    !!value.owner && !value.owner.destroyed && !value.owner.sceneLayerId;
}

/** What names a portal among the live ones, for the renderer too: component ids can repeat across actors. */
export function portalKey(component: ActorComponent): string {
  return `${component.owner?.guid ?? ""}/${component.guid}`;
}

/** What the renderer draws a Portal component from (`assignMesh`); where it leads follows on its own (`portalLinks`). */
export function playPortalOf(component: ActorComponent): { key: string; properties: PortalProperties } {
  return { key: portalKey(component), properties: settings.get(component) };
}

/** A Portal component as paths go through it: `link` is an index in the same list, -1 while it leads nowhere. */
export type LivePortal = PortalOpening & {
  component: ActorComponent;
  key: string;
  properties: PortalProperties;
  /** Whether its actor takes part in this frame. */
  eligible: boolean;
  /** The portal it is linked to, open or closed. */
  exit: ActorComponent | null;
  /** The Scene Streaming actors into whose Scenes it leads. */
  into: readonly Actor[];
  /** One of those Scenes is not there: its `link` is -1 until it is. */
  waits: boolean;
};

/** Where a Portal leads: its exit, or the Scene Streaming actor whose Scene that is to come with; neither for nowhere. */
export type PortalTarget = { exit: ActorComponent | null; awaited: Actor | null };

/** What streamed Scenes have to do with where Portals lead (`StreamedPortals.rooms`), asked once for a frame. */
export interface PortalRooms {
  target(component: ActorComponent): PortalTarget;
  /** The Scene Streaming actors whose copies hold the exit; for one in no copy, those with Auto Load on in whose bounds it stands. */
  around(exit: ActorComponent, position: Vec3): readonly Actor[];
  ready(streaming: Actor): boolean;
}
const NO_SCENES: readonly Actor[] = [];

/**
 * Where each portal of the world leads, open or closed, by their keys, and for those that lead into streamed Scenes
 * whether these are there. `known` has this frame's portals: only one that was linked since is looked at again.
 */
export function portalLinks(world: World, rooms: PortalRooms, known: readonly LivePortal[]): { links: [key: string, link: string | null][]; streamed: [key: string, ready: boolean][] } {
  const links: [string, string | null][] = [], streamed: [string, boolean][] = [];
  const owners = componentOwners(world, PORTAL_CLASS_ID);
  if (!owners.length) return { links, streamed };
  const placed = new Map(known.map((portal) => [portal.component, portal]));
  for (const owner of owners) {
    if (owner.destroyed || owner.sceneLayerId) continue;
    for (const component of owner.components) {
      if (component.classId !== PORTAL_CLASS_ID || component.destroyed) continue;
      const { exit, awaited } = rooms.target(component), portal = placed.get(component);
      links.push([portalKey(component), exit && portalKey(exit)]);
      if (!portal) continue;
      const at = exit && placed.get(exit);
      const into = awaited ? [awaited] : !at ? NO_SCENES : exit === portal.exit ? portal.into : rooms.around(at.component, at.frame.position);
      if (into.length) streamed.push([portal.key, !awaited && into.every((streaming) => rooms.ready(streaming))]);
    }
  }
  return { links, streamed };
}

/** The world's enabled portals where they are now, in world order. */
export function livePortals(world: World, present: (actor: Actor) => boolean, eligible: (actor: Actor) => boolean, rooms: PortalRooms): LivePortal[] {
  const owners = componentOwners(world, PORTAL_CLASS_ID);
  if (!owners.length) return [];
  const findActor = (guid: string) => world.findActor(guid);
  const found: LivePortal[] = [], indexOf = new Map<ActorComponent, number>();
  for (const owner of owners) {
    if (owner.destroyed || owner.sceneLayerId || !present(owner)) continue;
    const takesPart = eligible(owner);
    for (const component of owner.components) {
      if (component.classId !== PORTAL_CLASS_ID || component.destroyed) continue;
      const properties = settings.get(component);
      if (!properties.enabled) continue;
      const pose = componentWorldTransform(component, findActor);
      if (!pose) continue;
      indexOf.set(component, found.length);
      found.push({
        component, key: portalKey(component), properties, frame: portalFrame(pose, properties.width, properties.height), link: -1,
        eligible: takesPart, exit: null, into: NO_SCENES, waits: false,
      });
    }
  }
  for (const portal of found) {
    const { exit, awaited } = rooms.target(portal.component);
    portal.exit = exit;
    if (awaited) { portal.into = [awaited]; portal.waits = true; continue; }
    const index = exit ? indexOf.get(exit) : undefined;
    if (index === undefined) continue;
    portal.into = rooms.around(exit!, found[index]!.frame.position);
    portal.waits = !portal.into.every((streaming) => rooms.ready(streaming));
    if (!portal.waits) portal.link = index;
  }
  return found;
}

/** The portals whose actors take part, linked among themselves. */
export function takingPart(portals: readonly LivePortal[]): readonly LivePortal[] {
  if (portals.every(({ eligible }) => eligible)) return portals;
  const kept = portals.filter(({ eligible }) => eligible), indexOf = new Map(kept.map((portal, index) => [portal, index]));
  return kept.map((portal) => ({ ...portal, link: portal.link < 0 ? -1 : indexOf.get(portals[portal.link]!) ?? -1 }));
}

/** Whether something within `radius` of `point` may reach into the opening. */
export function nearOpening(frame: PortalFrame, point: Transform["position"], radius: number): boolean {
  const reach = radius + Math.hypot(frame.halfWidth, frame.halfHeight);
  return Math.hypot(point.x - frame.position.x, point.y - frame.position.y, point.z - frame.position.z) <= reach;
}

/** How close an actor is to an opening when the renderer starts watching for it to reach through. */
export const PORTAL_NEAR = 6 * UNITS_PER_METRE;
