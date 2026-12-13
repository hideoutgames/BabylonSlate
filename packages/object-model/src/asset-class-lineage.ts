import { ClassRegistry } from "./class-registry";

let engineClasses: ClassRegistry | undefined;

/**
 * Class ids from `classId` up through the project's Class and Code assets and on into
 * the engine bases, `classId` first. `projectParents` maps every project class id to its
 * header parent (a project class without one derives from Object). The Asset Registry's
 * Include Subclasses reads it, in the runtime catalog and in the export closure alike.
 */
export function assetClassLineage(
  classId: string,
  projectParents: ReadonlyMap<string, string | undefined>,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = classId;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    if (projectParents.has(current)) {
      current = projectParents.get(current) || "Object";
      continue;
    }
    engineClasses ??= new ClassRegistry();
    for (const id of engineClasses.ancestry(current).slice(1)) {
      if (seen.has(id)) break;
      seen.add(id);
      chain.push(id);
    }
    break;
  }
  return chain;
}
