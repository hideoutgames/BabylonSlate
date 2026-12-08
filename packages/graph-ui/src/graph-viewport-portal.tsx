import { useStore } from "@xyflow/react";
import { useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * XYFlow's `ViewportPortal` (children drawn in graph coordinates, panned and zoomed with the nodes), finding the
 * portal element once per canvas: XYFlow's own looks it up with a `querySelector` in a store selector, so on every
 * store update, which is every move of a dragged wire and every frame of a pan.
 */
export function GraphViewportPortal({ children }: { children: ReactNode }) {
  const domNode = useStore((state) => state.domNode);
  const target = useMemo(() => domNode?.querySelector(".react-flow__viewport-portal") ?? null, [domNode]);
  return target ? createPortal(children, target) : null;
}
