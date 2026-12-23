import { useCallback, useLayoutEffect, useRef } from "react";

/** How far above its end a log still counts as read to the end. */
const NEAR_END_PX = 48;

/**
 * Keeps a log's newest line in view: it opens at its end and stays there as `content` grows or its window resizes, until
 * the person scrolls up, and again once they scroll back down or reopen it. Put `endRef` on an element after the last
 * line, inside the log's ScrollArea. `follow` goes back to the end with the next line.
 */
export function useFollowOutput(content: unknown): { endRef: (end: HTMLElement | null) => (() => void) | undefined; follow: () => void } {
  const scrollerRef = useRef<HTMLElement | null>(null);
  const followingRef = useRef(true);
  const toEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (scroller && followingRef.current) scroller.scrollTop = scroller.scrollHeight;
  }, []);
  const endRef = useCallback((end: HTMLElement | null) => {
    const scroller = end?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!scroller) return undefined;
    scrollerRef.current = scroller;
    followingRef.current = true;
    const onScroll = () => {
      // A hidden window reads 0.
      if (scroller.clientHeight === 0) return;
      followingRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_END_PX;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    let shown = scroller.clientHeight > 0;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      const visible = scroller.clientHeight > 0;
      if (visible && !shown) followingRef.current = true;
      shown = visible;
      toEnd();
    });
    resize?.observe(scroller);
    toEnd();
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      resize?.disconnect();
      scrollerRef.current = null;
    };
  }, [toEnd]);
  useLayoutEffect(toEnd, [content, toEnd]);
  const follow = useCallback(() => { followingRef.current = true; }, []);
  return { endRef, follow };
}
