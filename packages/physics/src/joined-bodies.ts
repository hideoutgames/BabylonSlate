import type { ConstraintDesc } from "./types";

/**
 * Fills `into` with the bodies that a constraint joins to `bodyId` without letting the two collide. The native step
 * already keeps such a pair apart; a character controller asks the world itself what is in its way, so it asks here too.
 */
export function bodiesJoinedTo(
  bodyId: string,
  constraints: ReadonlyMap<string, { readonly desc: ConstraintDesc }>,
  into: Set<string>,
): void {
  into.clear();
  for (const { desc } of constraints.values()) {
    if (desc.collideConnected) continue;
    if (desc.bodyAId === bodyId) into.add(desc.bodyBId);
    else if (desc.bodyBId === bodyId) into.add(desc.bodyAId);
  }
}
