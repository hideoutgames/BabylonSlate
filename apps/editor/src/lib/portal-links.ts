import { PORTAL_CLASS_ID, type PortalLink, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { SearchDialogItem } from "@haptic/editor-kit";

const SEPARATOR = "\n";

/** A Portal as a picker's value: component ids can repeat across actors. */
export const portalLinkId = ({ actorId, componentId }: PortalLink): string => `${actorId}${SEPARATOR}${componentId}`;

export function portalLinkFromId(id: string | null): PortalLink | null {
  const [actorId, componentId] = id?.split(SEPARATOR) ?? [];
  return actorId && componentId ? { actorId, componentId } : null;
}

const portalsOf = (components: readonly SerializedComponent[]) => components.filter((component) => component.classId === PORTAL_CLASS_ID);

/** A Portal by its actor's name, numbered among that actor's Portals when it has several. */
function portalName(actorName: string, components: readonly SerializedComponent[], componentId: string): string {
  const portals = portalsOf(components);
  return portals.length > 1 ? `${actorName}: Portal ${portals.findIndex(({ id }) => id === componentId) + 1}` : actorName;
}

/** The linked Portal's name; undefined when it is gone. */
export function portalLinkLabel(link: PortalLink, context: {
  actorLabel?: (actorId: string) => string | undefined; actorComponents?: (actorId: string) => readonly SerializedComponent[];
}): string | undefined {
  const components = context.actorComponents?.(link.actorId) ?? [];
  const name = context.actorLabel?.(link.actorId);
  return name && portalsOf(components).some(({ id }) => id === link.componentId) ? portalName(name, components, link.componentId) : undefined;
}

/** What a Portal's Link to can name: none, itself, and every other Portal of the scene. */
export function portalLinkItems(
  actors: readonly Pick<SerializedActor, "id" | "components">[], names: ReadonlyMap<string, string>, own: PortalLink,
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
  ];
}
