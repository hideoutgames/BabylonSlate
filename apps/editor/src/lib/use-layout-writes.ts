import { useEffect, useRef } from "react";
import { useDocumentActions } from "../context/document-context";
import { usePlay } from "../context/play-context";

/** How long after the last tab change or editor camera move `layout.json` is written. */
export const LAYOUT_WRITE_DELAY_MS = 3000;

/**
 * Keeps `layout.json`'s open tabs and remembered editor cameras current without a Save All, so closing tabs or moving
 * a camera survives a reload, a closed app or a crash: a write `LAYOUT_WRITE_DELAY_MS` after the last such change, and
 * at once when a viewport releases its camera (tab or document closed, remount). Nothing is written while the page
 * hides or unloads: a write the unload cuts short leaves `layout.json` truncated. `writeLayout` writes only a change
 * and never while the project's writes are blocked; no write starts while Play runs or prepares.
 */
export function useLayoutWrites(): void {
  const { subscribeLayoutActivity, writeLayout } = useDocumentActions();
  const { playing, preparing } = usePlay();
  const blockedRef = useRef(playing || preparing);
  blockedRef.current = playing || preparing;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (!blockedRef.current) void writeLayout();
    };
    const unsubscribe = subscribeLayoutActivity((activity) => {
      if (activity === "released") {
        write();
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(write, LAYOUT_WRITE_DELAY_MS);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [subscribeLayoutActivity, writeLayout]);
}
