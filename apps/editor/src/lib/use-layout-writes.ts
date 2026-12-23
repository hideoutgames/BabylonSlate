import { useEffect, useRef } from "react";
import { useDocumentActions } from "../context/document-context";
import { usePlay } from "../context/play-context";

/** How long after the last tab change or editor camera move `layout.json` is written. */
export const LAYOUT_WRITE_DELAY_MS = 3000;

/**
 * Keeps `layout.json`'s open tabs and remembered editor cameras current without a Save All, so closing tabs or moving
 * a camera survives a reload, a closed app or a crash: a write `LAYOUT_WRITE_DELAY_MS` after the last such change, and
 * at once when a viewport releases its camera (tab or document closed, remount). Nothing is written while the page
 * hides or unloads: a write the unload cuts short leaves `layout.json` truncated. `writeLayout` writes only a change.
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
    const cancel = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      cancel();
      timer = setTimeout(write, LAYOUT_WRITE_DELAY_MS);
    };
    const write = () => {
      cancel();
      waitingRef.current = blockedRef.current;
      if (blockedRef.current) return;
      void writeLayout().then((written) => {
        if (!written && mounted && timer === undefined) schedule();
      });
    };
    scheduleRef.current = schedule;
    const unsubscribe = subscribeLayoutActivity((activity) => {
      if (activity === "released") write();
      else schedule();
    });
    return () => {
      mounted = false;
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
