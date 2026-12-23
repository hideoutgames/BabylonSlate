import type { Vec3 } from "./types";

/** Something at a place, and how far it reaches from there however it is turned. */
export type Placed<T> = { readonly record: T; readonly position: Vec3; readonly reach: number };

/** From how many bodies and how many searches on, ordering the bodies costs less than looking at each every time. */
const ORDERED_FROM = 32;

/**
 * Bodies among which many others look for those near them in one step. The few of a small Scene are all looked at; the
 * many of a large one are ordered along X first, so each search meets only its neighbours.
 */
export class PlacedBodies<T> {
  private readonly bodies: readonly Placed<T>[];
  private readonly ordered: { placed: Placed<T>; index: number }[] | null;
  private readonly furthestReach: number;
  private readonly near: { placed: Placed<T>; index: number }[] = [];

  constructor(bodies: readonly Placed<T>[], searches: number) {
    this.bodies = bodies;
    const ordered = bodies.length >= ORDERED_FROM && searches >= ORDERED_FROM;
    this.ordered = ordered
      ? bodies.map((placed, index) => ({ placed, index })).sort((a, b) => a.placed.position.x - b.placed.position.x)
      : null;
    this.furthestReach = ordered ? bodies.reduce((furthest, { reach }) => Math.max(furthest, reach), 0) : 0;
  }

  /** Calls `visit` with each body whose reach may meet `reach` around `at`, in the order the bodies were given in. */
  forEachNear(at: Vec3, reach: number, visit: (record: T) => void): void {
    const { ordered, near } = this;
    if (!ordered) {
      for (const placed of this.bodies) if (mayMeet(placed, at, reach)) visit(placed.record);
      return;
    }
    const first = at.x - reach - this.furthestReach, last = at.x + reach + this.furthestReach;
    let low = 0, high = ordered.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ordered[middle]!.placed.position.x < first) low = middle + 1;
      else high = middle;
    }
    near.length = 0;
    for (; low < ordered.length && ordered[low]!.placed.position.x <= last; low++) {
      if (mayMeet(ordered[low]!.placed, at, reach)) near.push(ordered[low]!);
    }
    near.sort((a, b) => a.index - b.index);
    for (const { placed } of near) visit(placed.record);
  }
}

function mayMeet({ position, reach }: Placed<unknown>, at: Vec3, other: number): boolean {
  const near = reach + other, dx = position.x - at.x, dy = position.y - at.y, dz = position.z - at.z;
  return dx * dx + dy * dy + dz * dz <= near * near;
}
