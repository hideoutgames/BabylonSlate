import { PORTAL_CLASS_ID, type PortalLink, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { SearchDialogItem } from "@haptic/editor-kit";

const SEPARATOR = "\n";

/** A Scene that one of the open Scene's Scene Streaming actors streams, by that actor's name. */
export interface StreamedPortalSource {
  streamingActorId: string;
  name: string;
  actors: readonly Pick<SerializedActor, "id" | "components">[];
  names: ReadonlyMap<string, string>;
}
/** The Scene that a Scene Streaming actor streams: "reading" while it is, null for one that is not there. */
export type StreamedPortalLookup = (streamingActorId: string) => StreamedPortalSource | "reading" | null;

/** A Portal as a picker's value: component ids can repeat across actors. */
export const portalLinkId = ({ actorId, componentId, streamingActorId }: PortalLink): string =>
  [actorId, componentId, ...(streamingActorId ? [streamingActorId] : [])].join(SEPARATOR);

export function portalLinkFromId(id: string | null): PortalLink | null {
  const [actorId, componentId, streamingActorId] = id?.split(SEPARATOR) ?? [];
  return actorId && componentId ? { actorId, componentId, ...(streamingActorId ? { streamingActorId } : {}) } : null;
}

const portalsOf = (components: readonly SerializedComponent[]) => components.filter((component) => component.classId === PORTAL_CLASS_ID);

/** A Portal by its actor's name, numbered among that actor's Portals when it has several. */
function portalName(actorName: string, components: readonly SerializedComponent[], componentId: string): string {
  const portals = portalsOf(components);
  return portals.length > 1 ? `${actorName}: Portal ${portals.findIndex(({ id }) => id === componentId) + 1}` : actorName;
}

/** The linked Portal's name, after its Scene Streaming actor's for one in a streamed Scene; undefined when it is gone. */
export function portalLinkLabel(link: PortalLink, context: {
  actorLabel?: (actorId: string) => string | undefined; actorComponents?: (actorId: string) => readonly SerializedComponent[];
  streamedPortals?: StreamedPortalLookup;
}): string | undefined {
  if (link.streamingActorId) {
    const source = context.streamedPortals?.(link.streamingActorId);
    if (source === "reading") return "Reading Scene";
    const actor = source?.actors.find(({ id }) => id === link.actorId);
    return source && actor && portalsOf(actor.components).some(({ id }) => id === link.componentId)
      ? `${source.name}: ${portalName(source.names.get(actor.id) ?? actor.id, actor.components, link.componentId)}` : undefined;
  }
  const components = context.actorComponents?.(link.actorId) ?? [];
  const name = context.actorLabel?.(link.actorId);
  return name && portalsOf(components).some(({ id }) => id === link.componentId) ? portalName(name, components, link.componentId) : undefined;
}

/** What a Portal's Link to can name: none, itself, every other Portal of the scene, and those of the Scenes it streams. */
export function portalLinkItems(
  actors: readonly Pick<SerializedActor, "id" | "components">[], names: ReadonlyMap<string, string>, own: PortalLink, streamed: readonly StreamedPortalSource[] = [],
): SearchDialogItem[] {
  return [
    { id: "", label: "None", description: "Leads nowhere" },
    { id: portalLinkId(own), label: "Self", description: "Turns back out of the same opening" },
    ...actors.flatMap((actor) => portalsOf(actor.components)
      .filter((component) => actor.id !== own.actorId || component.id !== own.componentId)
      .map((component) => ({
        id: portalLinkId({ actorId: actor.id, componentId: component.id }),
        label: portalName(names.get(actor.id) ?? actor.id, actor.components, component.id),
        group: "Portals",
      }))),
    ...streamed.flatMap(({ streamingActorId, name, actors: inside, names: insideNames }) => inside.flatMap((actor) => portalsOf(actor.components)
      .map((component) => ({
        id: portalLinkId({ actorId: actor.id, componentId: component.id, streamingActorId }),
        // Its stream's name too: several may stream one Scene.
        label: `${name}: ${portalName(insideNames.get(actor.id) ?? actor.id, actor.components, component.id)}`,
        group: "Portals in Streamed Scenes",
      })))),
  ];
}
