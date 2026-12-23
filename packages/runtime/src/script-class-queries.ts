import type { Actor, ActorComponent, ClassRegistry, World } from "@haptic/object-model";
import { worldComponentIndex } from "./world-component-index";

/** The classes in use that are a queried Class or descend from it, for one set of classes in use and one class registry revision. */
interface Matching {
  classIds: readonly string[];
  registry: ClassRegistry | undefined;
  classes: number;
  inUse: number;
}

/** One world's resolved Classes: of actors, and of components. */
interface ClassQueries {
  actors: Map<string, Matching>;
  components: Map<string, Matching>;
}

const queries = new WeakMap<World, ClassQueries>();

/**
 * The ids of the classes in use that are `target` or descend from it. Which Classes descend from which changes only
 * with the class registry, and which are in use only when one gains its first or loses its last actor or owner, so a
 * target is resolved again only then, not on every spawn; the actors come from the index's lists.
 */
function matching(world: World, registry: ClassRegistry | undefined, target: string, kind: keyof ClassQueries): readonly string[] {
  let cache = queries.get(world);
  if (!cache) queries.set(world, cache = { actors: new Map(), components: new Map() });
  const index = worldComponentIndex(world);
  const classes = registry?.revision ?? 0;
  const inUse = kind === "actors" ? index.actorClassIdsRevision : index.classIdsRevision;
  const last = cache[kind].get(target);
  if (last && last.registry === registry && last.classes === classes && last.inUse === inUse) return last.classIds;
  const classIds: string[] = [];
  for (const id of kind === "actors" ? index.actorClassIds() : index.classIds()) {
    if (id === target || (registry?.isA(id, target) ?? false)) classIds.push(id);
  }
  cache[kind].set(target, { classIds, registry, classes, inUse });
  return classIds;
}

/**
 * The world's actors of `target` or a subclass, in world order, destroyed ones included as the actor list holds
 * them. The returned list is shared: copy it before handing it to a script.
 */
export function actorsOfClass(world: World, registry: ClassRegistry | undefined, target: string): readonly Actor[] {
  return worldComponentIndex(world).actorsOfAny(target, matching(world, registry, target, "actors"));
}

/**
 * The live components of `target` or a subclass on live actors, in world order then attachment order: appended to
 * `into`, or with no list the first one. An actor `leftOut` names is passed over.
 */
export function componentsOfClass(
  world: World,
  registry: ClassRegistry | undefined,
  target: string,
  into: ActorComponent[] | null,
  leftOut?: ((actor: Actor) => boolean) | null,
): ActorComponent | null {
  const classIds = matching(world, registry, target, "components");
  const only = classIds.length === 1 ? classIds[0]! : null;
  for (const actor of worldComponentIndex(world).ownersOfAny(target, classIds)) {
    if (actor.destroyed || leftOut?.(actor)) continue;
    for (const component of actor.components) {
      if (component.destroyed) continue;
      if (only !== null ? component.classId !== only : !classIds.includes(component.classId)) continue;
      if (!into) return component;
      into.push(component);
    }
  }
  return null;
}
