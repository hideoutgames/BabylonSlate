/**
 * Scene Layer paint order: which of two 2D visuals at the same Z-Order draws beneath the other. It follows the
 * hierarchy as the Outliner and the Components tree show it: an actor's own components draw before (beneath) its child
 * actors, a component before the components attached under it, and siblings in their authored order, earlier beneath.
 * Z-Order still decides first; this order only breaks its ties.
 */

/** One actor as the paint order reads it: its Outliner parent and its components with their attach parents, in authored order. */
export interface OverlayPaintActor {
  id: string;
  parentId: string | null;
  components: readonly { id: string; parentId?: string | null }[];
}

/** An actor's place in its layer's paint order. */
export interface OverlayPaintEntry {
  /** Depth-first position among the layer's actors, parents before children, siblings in authored order. */
  rank: number;
  /** The actor's component ids, depth-first through their attach tree, siblings in authored order. */
  components: string[];
}

/** Ids in depth-first order through `parentOf`, siblings in `items` order; members of a parent cycle follow, in order. */
function depthFirst<T>(items: readonly T[], idOf: (item: T) => string, parentOf: (item: T) => string | null | undefined): T[] {
  const ids = new Set(items.map(idOf));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const item of items) {
    const parentId = parentOf(item);
    if (parentId && parentId !== idOf(item) && ids.has(parentId)) {
      const list = children.get(parentId);
      if (list) list.push(item);
      else children.set(parentId, [item]);
    } else {
      roots.push(item);
    }
  }
  const order: T[] = [];
  const seen = new Set<string>();
  const visit = (start: T) => {
    const stack = [start];
    while (stack.length > 0) {
      const item = stack.pop()!;
      const id = idOf(item);
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(item);
      const under = children.get(id);
      if (under) for (let index = under.length - 1; index >= 0; index--) stack.push(under[index]!);
    }
  };
  for (const root of roots) visit(root);
  // A malformed parent cycle has no root: its members still paint, after everything else, in authored order.
  for (const item of items) visit(item);
  return order;
}

/** Each actor's paint rank and component order (`OverlayPaintEntry`), keyed by actor id. */
export function overlayPaintOrder(actors: readonly OverlayPaintActor[]): Map<string, OverlayPaintEntry> {
  const result = new Map<string, OverlayPaintEntry>();
  const ordered = depthFirst(actors, (actor) => actor.id, (actor) => actor.parentId);
  ordered.forEach((actor, rank) => {
    if (result.has(actor.id)) return;
    result.set(actor.id, {
      rank,
      components: depthFirst(actor.components, (component) => component.id, (component) => component.parentId).map((component) => component.id),
    });
  });
  return result;
}
