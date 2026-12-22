import { select } from "d3-selection";

/**
 * React Flow drags nodes, selections and the pane with d3-drag, which takes the click that ends a drag, from the
 * window and until a timer runs. While the page is still busy with what was dropped, the next press can come before
 * that timer, and its click was lost. A new press now ends it: any click after it is the user's. Returns the detach.
 */
export function attachGraphDragClickRelease(): () => void {
  const release = () => { select(window).on("click.drag", null); };
  window.addEventListener("pointerdown", release, true);
  return () => window.removeEventListener("pointerdown", release, true);
}
