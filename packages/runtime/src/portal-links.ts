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

/** The live portal a Portal component leads to, or null. */
function portalLinkedTo(component: ActorComponent): ActorComponent | null {
  const link = component.getVariable("linkTo");
  return isLivePortal(link) ? link : null;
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
  /** The Scene Streaming actors with Auto Load on into whose Scenes it leads. */
  into: readonly Actor[];
  /** One of those Scenes is not there yet: its `link` is -1 until it is. */
  waits: boolean;
};

/** What Auto Load knows of where Portals lead (`SceneAutoStreams.portalScenes`). */
export interface PortalScenes {
  /** The Scene Streaming actors with Auto Load on whose Scene the exit belongs to or stands in. */
  around(exit: ActorComponent, position: Vec3): readonly Actor[];
  ready(streaming: Actor): boolean;
}
const NO_SCENES: readonly Actor[] = [];

/** Where each portal of the world leads, open or closed, by their keys. */
export function portalLinks(world: World): [key: string, link: string | null][] {
  return componentOwners(world, PORTAL_CLASS_ID).flatMap((owner) => owner.destroyed || owner.sceneLayerId ? [] :
    owner.components.filter((component) => component.classId === PORTAL_CLASS_ID && !component.destroyed)
      .map((component): [string, string | null] => {
        const target = portalLinkedTo(component);
        return [portalKey(component), target && portalKey(target)];
      }));
}

/** The world's enabled portals where they are now, in world order. */
export function livePortals(world: World, eligible: (actor: Actor) => boolean, scenes?: PortalScenes | null): LivePortal[] {
  const owners = componentOwners(world, PORTAL_CLASS_ID);
  if (!owners.length) return [];
  const findActor = (guid: string) => world.findActor(guid);
  const found: LivePortal[] = [];
  for (const owner of owners) {
    if (owner.destroyed || owner.sceneLayerId || !eligible(owner)) continue;
    for (const component of owner.components) {
      if (component.classId !== PORTAL_CLASS_ID || component.destroyed) continue;
      const properties = settings.get(component);
      if (!properties.enabled) continue;
      const pose = componentWorldTransform(component, findActor);
      if (pose) found.push({ component, key: portalKey(component), properties, frame: portalFrame(pose, properties.width, properties.height), link: -1, into: NO_SCENES, waits: false });
    }
  }
  for (const portal of found) {
    const target = portalLinkedTo(portal.component);
    if (target) portal.link = found.findIndex(({ component }) => component === target);
    const exit = scenes && found[portal.link];
    if (!exit) continue;
    portal.into = scenes.around(exit.component, exit.frame.position);
    if (portal.into.every((streaming) => scenes.ready(streaming))) continue;
    portal.waits = true;
    portal.link = -1;
  }
  return found;
}

/** Whether something within `radius` of `point` may reach into the opening. */
export function nearOpening(frame: PortalFrame, point: Transform["position"], radius: number): boolean {
  const reach = radius + Math.hypot(frame.halfWidth, frame.halfHeight);
  return Math.hypot(point.x - frame.position.x, point.y - frame.position.y, point.z - frame.position.z) <= reach;
}

/** How close an actor is to an opening when the renderer starts watching for it to reach through. */
export const PORTAL_NEAR = 6 * UNITS_PER_METRE;
