import { assetVariableGuidsFromGraph } from "./asset-variable-references";
import { classIdsFromVariableMembers } from "./class-variable-references";
import type { GraphClassMember } from "./project";

export type ActorPropertyReferenceClass = { parentClassId?: string | null; members?: readonly GraphClassMember[] };

/**
 * Resolve typed instance/default overrides, never arbitrary authored text. Includes nested switcher entries. A record
 * with a `classId` (a placed actor, a component or a switcher entry) holds its Class variables' values in `variables`
 * by member id, and engine properties in `properties` / `defaults` by key.
 */
export function actorPropertyReferences(value: unknown, classById: (classId: string) => ActorPropertyReferenceClass | null | undefined): { assetGuids: string[]; classIds: string[] } {
  const assetGuids = new Set<string>(), classIds = new Set<string>();
  // Per Class: its lineage's variables by stored key, a child's member replacing an ancestor's of the same key: by
  // `propertyKey ?? name` for `properties` / `defaults`, by `propertyKey ?? id` for `variables`.
  const schemas = new Map<string, { byName: GraphClassMember[]; byId: GraphClassMember[] }>();
  const membersFor = (classId: string): { byName: GraphClassMember[]; byId: GraphClassMember[] } => {
    const cached = schemas.get(classId);
    if (cached) return cached;
    const chain: ActorPropertyReferenceClass[] = [], seen = new Set<string>();
    let current: string | null | undefined = classId;
    while (current && !seen.has(current)) {
      seen.add(current);
      const schema = classById(current);
      if (!schema) break;
      chain.unshift(schema);
      current = schema.parentClassId;
    }
    const byName = new Map<string, GraphClassMember>(), byId = new Map<string, GraphClassMember>();
    for (const schema of chain) for (const member of schema.members ?? []) if (member.kind === "variable" && !member.functionId) {
      byName.set(member.propertyKey ?? member.name, member);
      byId.set(member.propertyKey ?? member.id, member);
    }
    const result = { byName: [...byName.values()], byId: [...byId.values()] };
    schemas.set(classId, result);
    return result;
  };
  const visit = (source: unknown): void => {
    if (!source || typeof source !== "object") return;
    if (Array.isArray(source)) { source.forEach(visit); return; }
    const record = source as Record<string, unknown>;
    if (typeof record.classId === "string") {
      const lineage = membersFor(record.classId);
      for (const [candidate, keyOf, list] of [
        [record.properties, (member: GraphClassMember) => member.propertyKey ?? member.name, lineage.byName],
        [record.defaults, (member: GraphClassMember) => member.propertyKey ?? null, lineage.byName],
        [record.variables, (member: GraphClassMember) => member.propertyKey ? null : member.id, lineage.byId],
      ] as const) {
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
        const properties = candidate as Record<string, unknown>;
        const members = list.flatMap(member => {
          const key = keyOf(member);
          return key !== null && Object.hasOwn(properties, key) ? [{ ...member, defaultValue: properties[key] }] : [];
        });
        for (const guid of assetVariableGuidsFromGraph({ nodes: [], edges: [], members })) assetGuids.add(guid);
        for (const id of classIdsFromVariableMembers(members)) classIds.add(id);
      }
    }
    for (const nested of Object.values(record)) visit(nested);
  };
  visit(value);
  return { assetGuids: [...assetGuids], classIds: [...classIds] };
}
