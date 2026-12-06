import { useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/*
 * A document dock is built and restored only at a real size, and a layout is
 * saved or restored only when its windows fit its grid. Dockview lays a host
 * hidden behind another tab (`display: none`) out at 0 × 0: every window is
 * clamped to its minimum size, Dockview keeps those minimums as the windows'
 * proportions, and the first real layout shares the dock out equally, a small
 * Viewport between wide side windows. A capture of such a dock stores the
 * minimums, overflowing its grid.
 */

/**
 * Whether the browser has laid `host` out at a real size. Without a layout
 * engine (jsdom gives no client rects) a host no `display: none` hides counts.
 */
export function dockHostLaidOut(host: HTMLElement): boolean {
  if (!host.isConnected) return false;
  if (host.getClientRects().length > 0) {
    return host.clientWidth > 0 && host.clientHeight > 0;
  }
  for (let element: Element | null = host; element; element = element.parentElement) {
    if (getComputedStyle(element).display === "none") return false;
  }
  return true;
}

/**
 * False until `hostRef`'s element is first laid out at a real size, then true
 * for good: a tab shown by a render is ready in that commit, one shown by a
 * resize when it is observed, before the frame paints.
 */
export function useDockHostLaidOut(hostRef: RefObject<HTMLElement | null>): boolean {
  const [laidOut, setLaidOut] = useState(false);
  // No dependency list: until laid out it checks after every render, since a
  // render that shows the tab gives the host its size in that commit. It sets
  // state only once, so it cannot loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (laidOut || !host) return;
    if (dockHostLaidOut(host)) {
      setLaidOut(true);
      return;
    }
    const observer = new ResizeObserver(() => {
      if (dockHostLaidOut(host)) flushSync(() => setLaidOut(true));
    });
    observer.observe(host);
    return () => observer.disconnect();
  });
  return laidOut;
}

type GridNode = { type?: unknown; data?: unknown; size?: unknown; visible?: unknown };

/**
 * Whether a branch's shown children fit the extent it lays them along. They
 * share it out less the gaps between them; Dockview rounds each to a pixel.
 */
function nodeFits(node: GridNode, extent: number, orthogonal: number): boolean {
  if (node.type !== "branch" || !Array.isArray(node.data)) return true;
  const children = (node.data as GridNode[]).filter((child) => child.visible !== false);
  let total = 0;
  for (const child of children) {
    if (typeof child.size !== "number" || !Number.isFinite(child.size)) return false;
    total += child.size;
  }
  if (total > extent + children.length) return false;
  return children.every((child) => nodeFits(child, orthogonal, child.size as number));
}

/**
 * Whether a saved layout's windows fit its grid. Windows laid out in a host
 * smaller than their minimum sizes (a tab hidden at 0 × 0) overflow it: they
 * hold only those minimums, so such a layout is never saved or restored.
 */
export function dockLayoutFitsGrid(layout: Record<string, unknown> | null | undefined): boolean {
  const grid = layout?.grid as { root?: GridNode; width?: unknown; height?: unknown; orientation?: unknown } | undefined;
  if (!grid?.root || typeof grid.width !== "number" || typeof grid.height !== "number") return false;
  if (grid.width <= 0 || grid.height <= 0) return false;
  const horizontal = grid.orientation === "HORIZONTAL";
  return nodeFits(grid.root, horizontal ? grid.width : grid.height, horizontal ? grid.height : grid.width);
}
