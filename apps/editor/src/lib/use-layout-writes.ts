import { useEffect, useRef } from "react";
import { watchPointerRelease } from "@haptic/core/pointer-release";
import { useDocumentActions } from "../context/document-context";
import { usePlay } from "../context/play-context";

/** How long after the last tab change, window arrangement or editor camera move `layout.json` is written. */
export const LAYOUT_WRITE_DELAY_MS = 3000;

/**
 * Keeps `layout.json`'s open tabs, window arrangements and remembered editor cameras current without a Save All, so
 * closing tabs, arranging windows or moving a camera survives a reload, a closed app or a crash: a write `LAYOUT_WRITE_DELAY_MS` after the last such change, and
 * at once when a viewport releases its camera (tab or document closed, remount). Nothing is written while the page
 * hides or unloads: a write the unload cuts short leaves `layout.json` truncated. None starts while a pointer is held or
 * something is dragged (a window, its divider): one that came due then waits as long again after. `writeLayout` writes only a change.
 * No write starts while Play runs or prepares, or while the project's writes are blocked; one that came due then is
 * written after it.
 */
export function useLayoutWrites(): void {
  const { subscribeLayoutActivity, writeLayout } = useDocumentActions();
  const { playing, preparing } = usePlay();
  const blocked = playing || preparing;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  /** A write came due during Play. */
  const waitingRef = useRef(false);
  const scheduleRef = useRef<() => void>(() => {});

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let mounted = true;
    /** The pointers down now, each with what stops watching for its release, also one the page never hears. */
    const held = new Map<number, () => void>();
    /** What a drag began on. One that leaves the page hears no end of it. */
    let dragged: EventTarget | null = null, due = false;
    const busy = () => held.size > 0 || (dragged !== null && !(dragged instanceof Node && !dragged.isConnected));
    const cancel = () => {
      due = false;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      cancel();
      timer = setTimeout(write, LAYOUT_WRITE_DELAY_MS);
    };
    const write = () => {
      cancel();
      if (busy()) {
        due = true;
        return;
      }
      waitingRef.current = blockedRef.current;
      if (blockedRef.current) return;
      void writeLayout().then((written) => {
        if (!written && mounted && timer === undefined) schedule();
      });
    };
    scheduleRef.current = schedule;
    const letGo = () => { if (due && !busy()) schedule(); };
    const release = (pointerId: number) => {
      held.get(pointerId)?.();
      if (held.delete(pointerId)) letGo();
    };
    const endDrag = () => {
      if (dragged === null) return;
      dragged = null;
      letGo();
    };
    const hands: Array<[string, (event: Event) => void]> = [
      ["pointerdown", (event) => {
        const pointer = event as PointerEvent;
        held.get(pointer.pointerId)?.();
        held.set(pointer.pointerId, watchPointerRelease(pointer, () => release(pointer.pointerId)));
        endDrag();
      }],
      ["dragstart", (event) => { dragged = event.target; }],
      // No pointer moves during a drag: one that does shows that it is over, however it ended.
      ...["dragend", "drop", "pointermove"].map((type): [string, () => void] => [type, endDrag]),
    ];
    for (const [type, listener] of hands) window.addEventListener(type, listener, { capture: true, passive: true });
    const unsubscribe = subscribeLayoutActivity((activity) => {
      if (activity === "released") write();
      else schedule();
    });
    return () => {
      mounted = false;
      for (const [type, listener] of hands) window.removeEventListener(type, listener, { capture: true });
      for (const stopWatching of held.values()) stopWatching();
      unsubscribe();
      cancel();
    };
  }, [subscribeLayoutActivity, writeLayout]);

  useEffect(() => {
    if (blocked || !waitingRef.current) return;
    waitingRef.current = false;
    scheduleRef.current();
  }, [blocked]);
}
