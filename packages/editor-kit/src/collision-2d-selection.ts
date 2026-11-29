import { useCallback, useSyncExternalStore } from "react";
import type { Collision2D, Collision2DShapeKind } from "@haptic/assets";

export const COLLISION_2D_SHAPE_LABELS: Readonly<Record<Collision2DShapeKind, string>> = {
  box: "Box",
  circle: "Circle",
  polygon: "Polygon",
  chain: "Chain",
};

/** A shape's name in lists: its kind and its place among shapes of that kind. */
export function collision2DShapeName(shapes: Collision2D, index: number): string {
  const kind = shapes[index]!.kind;
  const ordinal = shapes.slice(0, index + 1).filter((shape) => shape.kind === kind).length;
  return `${COLLISION_2D_SHAPE_LABELS[kind]} ${ordinal}`;
}

/* Selection is shared between a host's preview overlay and its Inspector list, which live in separate dock panels. */
const selections = new Map<string, number | null>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The selected shape of the collision host `key` (a document and host), shared by every panel that shows it. */
export function useCollision2DSelection(key: string): [number | null, (index: number | null) => void] {
  const selected = useSyncExternalStore(subscribe, () => selections.get(key) ?? null, () => null);
  const select = useCallback((index: number | null) => {
    if ((selections.get(key) ?? null) === index) return;
    selections.set(key, index);
    for (const listener of listeners) listener();
  }, [key]);
  return [selected, select];
}

/** `selected` if it names a shape of `shapes`, else null. */
export function validCollision2DSelection(shapes: Collision2D, selected: number | null): number | null {
  return selected !== null && selected >= 0 && selected < shapes.length ? selected : null;
}
