import { useEffect, useLayoutEffect, useRef } from "react";
import { watchPointerRelease } from "@haptic/core/pointer-release";

export interface PressedPoint {
  x: number;
  y: number;
}

/** What a press gives `PressedPointers.press`: a React or native `pointerdown`. */
interface PressEvent {
  pointerId?: number;
  pointerType?: string;
  clientX: number;
  clientY: number;
  currentTarget: EventTarget | null;
}

/**
 * The pointers pressed on a surface and where each is. The surface takes one out in its own `pointerup` and
 * `pointercancel` handlers (`delete`). One whose release it never hears (another app took the touch, or it lifted
 * elsewhere) goes as well, and `lost` then ends what it did, so it never counts as a finger of the next gesture.
 */
export class PressedPointers extends Map<number, PressedPoint> {
  private readonly watches = new Map<number, () => void>();

  private readonly lost: (pointerId: number) => void;

  constructor(lost: (pointerId: number) => void) {
    super();
    this.lost = lost;
  }

  press(event: PressEvent): void {
    const pointerId = event.pointerId ?? 0;
    const surface = event.currentTarget;
    this.delete(pointerId);
    this.set(pointerId, { x: event.clientX, y: event.clientY });
    this.watches.set(pointerId, watchPointerRelease({ pointerId, pointerType: event.pointerType ?? "" }, (end) => {
      // One that reaches the surface is left to its own handlers.
      const released = end.type === "pointerup" || end.type === "pointercancel";
      if (released && surface instanceof Node && end.target instanceof Node && surface.contains(end.target)) return;
      if (this.delete(pointerId)) this.lost(pointerId);
    }));
  }

  override delete(pointerId: number): boolean {
    this.watches.get(pointerId)?.();
    this.watches.delete(pointerId);
    return super.delete(pointerId);
  }

  override clear(): void {
    for (const stop of this.watches.values()) stop();
    this.watches.clear();
    super.clear();
  }
}

/** One surface's `PressedPointers`, which call its latest `lost` and stop watching when it unmounts. */
export function usePressedPointers(lost: (pointerId: number) => void): { readonly current: PressedPointers } {
  const lostRef = useRef(lost);
  useLayoutEffect(() => {
    lostRef.current = lost;
  });
  const ref = useRef<PressedPointers | null>(null);
  ref.current ??= new PressedPointers((pointerId) => lostRef.current(pointerId));
  useEffect(() => () => ref.current?.clear(), []);
  return ref as { readonly current: PressedPointers };
}
