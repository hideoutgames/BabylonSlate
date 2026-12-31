import type { SnapshotSceneBinding } from "./snapshot-binding";

const orders = new WeakMap<SnapshotSceneBinding, { slots: Map<number, number>; next: number }>();

/**
 * The place of a slot's actor among the actors of a Play world, by when each was given its first visual: a Scene's in
 * the Scene's order, then those spawned later. It holds while the visual is built again, and ends with the actor
 * (`forgetPlaySlotOrder`), so another actor in a reused slot comes after those already there.
 */
export function playSlotOrder(binding: SnapshotSceneBinding, slotId: number): number {
  let held = orders.get(binding);
  if (!held) orders.set(binding, held = { slots: new Map(), next: 0 });
  let order = held.slots.get(slotId);
  if (order === undefined) held.slots.set(slotId, order = held.next++);
  return order;
}

export function forgetPlaySlotOrder(binding: SnapshotSceneBinding, slotId: number): void {
  orders.get(binding)?.slots.delete(slotId);
}
