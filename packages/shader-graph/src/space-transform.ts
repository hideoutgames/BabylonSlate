import type { MaterialDomain, MaterialNodeDefinition } from "./catalog";
import type { MaterialGraphNode } from "./document";

export const VECTOR_TRANSFORM_TYPE = "space.transformVector";
export const POSITION_TRANSFORM_TYPE = "space.transformPosition";

/** What a direction or a place can be told in. Local is the component's own space, view the camera's. */
export const MATERIAL_SPACES = ["tangent", "local", "world", "view"] as const;
export type MaterialSpace = (typeof MATERIAL_SPACES)[number];
const SPACE_LABELS: Record<MaterialSpace, string> = { tangent: "Tangent", local: "Local", world: "World", view: "View" };
export const materialSpaceLabel = (space: MaterialSpace): string => SPACE_LABELS[space];

export function isSpaceTransformType(type: string): boolean {
  return type === VECTOR_TRANSFORM_TYPE || type === POSITION_TRANSFORM_TYPE;
}

/** The spaces a node offers: tangent space has no origin to measure a place from, and a Post-Process pass draws no mesh. */
export function materialSpacesOf(type: string, domain?: MaterialDomain): MaterialSpace[] {
  return MATERIAL_SPACES.filter((space) => (space !== "tangent" || type === VECTOR_TRANSFORM_TYPE) &&
    (domain !== "postProcess" || space === "world" || space === "view"));
}

/** A Vector or Position Transform's spaces, as it starts where a property is unset or not one of its own. */
export function spaceTransform({ type, properties }: Pick<MaterialGraphNode, "type" | "properties">): { source: MaterialSpace; destination: MaterialSpace } {
  const offered = materialSpacesOf(type);
  const read = (value: unknown, initial: MaterialSpace) => offered.find((space) => space === value) ?? initial;
  return { source: read(properties.source, type === VECTOR_TRANSFORM_TYPE ? "tangent" : "local"), destination: read(properties.destination, "world") };
}

export function spaceTransformDefinition(node: Pick<MaterialGraphNode, "type" | "properties">, base: MaterialNodeDefinition): MaterialNodeDefinition {
  const { source, destination } = spaceTransform(node);
  return { ...base, title: `${base.title.replace(/ \(.*/, "")} (${SPACE_LABELS[source]} to ${SPACE_LABELS[destination]})` };
}

export function spaceTransformError(node: Pick<MaterialGraphNode, "type" | "properties">, title: string, domain?: MaterialDomain): string | null {
  const { source, destination } = spaceTransform(node), offered = materialSpacesOf(node.type, domain);
  const missing = [source, destination].find((space) => !offered.includes(space));
  return missing ? `"${title}" uses ${SPACE_LABELS[missing].toLowerCase()} space, which a Post-Process Material does not have. Choose World or View in the Inspector.` : null;
}
