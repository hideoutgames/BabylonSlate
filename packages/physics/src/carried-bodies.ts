import type { ConstraintDesc } from "./types";

/**
 * Fills `into` with the dynamic bodies that hang on `bodyId` by constraints that let the two they join pass each other:
 * joined to it directly, or to one that is. The native step keeps only each joined pair apart; a character controller asks
 * the world itself what is in its way, and would be pushed for ever by what it drags along. A static or kinematic body ends
 * the chain: no joint moves it, and it may be the character's ground.
 */
export function bodiesCarriedBy(
  bodyId: string,
  constraints: ReadonlyMap<string, { readonly desc: ConstraintDesc }>,
  isDynamic: (bodyId: string) => boolean,
  into: Set<string>,
): void {
  into.clear();
  for (let found = -1; found < into.size;) {
    found = into.size;
    for (const { desc } of constraints.values()) {
      if (desc.collideConnected) continue;
      const holdsA = desc.bodyAId === bodyId || into.has(desc.bodyAId), holdsB = desc.bodyBId === bodyId || into.has(desc.bodyBId);
      if (holdsA === holdsB) continue;
      const other = holdsA ? desc.bodyBId : desc.bodyAId;
      if (isDynamic(other)) into.add(other);
    }
  }
}
