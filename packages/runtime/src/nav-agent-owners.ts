import type { Actor } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";

/** Whether the actor still has a live Nav Agent. */
export function hasLiveNavAgent(actor: Actor): boolean {
  for (const component of actor.components) {
    if (component.classId === "NavAgentComponent" && !component.destroyed) return true;
  }
  return false;
}

/** Whether `actor` or an actor it is attached to, however far up, has a Nav Agent. */
export function carriedByNavAgent(actor: Actor, find: (guid: string) => Actor | null | undefined): boolean {
  if (hasLiveNavAgent(actor)) return true;
  const seen = new Set([actor.guid]);
  for (let guid = actorParentGuid(actor); guid && !seen.has(guid);) {
    seen.add(guid);
    const parent = find(guid);
    if (!parent) return false;
    if (hasLiveNavAgent(parent)) return true;
    guid = actorParentGuid(parent);
  }
  return false;
}
