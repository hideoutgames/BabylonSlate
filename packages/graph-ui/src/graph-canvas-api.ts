import { freeNodePosition } from "./graph-placement";
import { GRAPH_NODE_FALLBACK_HEIGHT, GRAPH_NODE_FALLBACK_WIDTH, type GraphVirtualizeNode } from "./graph-virtualize";

type Point = { x: number; y: number };
type Size = { width: number; height: number };

export type GraphCanvasDropApi = {
  containsClientPoint(clientX: number, clientY: number): boolean;
  clientToFlow(clientX: number, clientY: number): { x: number; y: number };
  /**
   * Top-left flow position for a new node of `size` (default: the fallback
   * node size) in the middle of the visible canvas, stepped to the nearest
   * slot clear of every node and of the canvas chrome, as toolbar Add Node
   * places one. Null while the canvas is not laid out (hidden or unmeasured).
   */
  freeViewPosition(size?: Size): Point | null;
};

/**
 * Where toolbar Add Node puts a node with no chosen point: centred on the
 * visible canvas `element`, stepped by its footprint (`freeNodePosition`) to
 * a slot clear of `nodes` and of the chrome drawn over the canvas
 * (`data-graph-overlay`). Null when the element has no size.
 */
export function freeCanvasViewPosition(
  element: HTMLElement | null,
  clientToFlow: (point: Point) => Point,
  size: Size,
  nodes: readonly GraphVirtualizeNode[],
): Point | null {
  const bounds = element?.getBoundingClientRect();
  if (!element || !bounds || bounds.width <= 0 || bounds.height <= 0) return null;
  const center = clientToFlow({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
  // Canvas overlays (the toolbar) cover part of the view: a node placed under one cannot be
  // seen or pressed, so those areas count as taken.
  const covered = [...element.querySelectorAll<HTMLElement>("[data-graph-overlay]")].flatMap((overlay) => {
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return [];
    const from = clientToFlow({ x: rect.left, y: rect.top });
    const to = clientToFlow({ x: rect.right, y: rect.bottom });
    return [{ x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y }];
  });
  return freeNodePosition(center, size, nodes, covered);
}

function pointInRect(
  clientX: number,
  clientY: number,
  rect: DOMRect,
): boolean {
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

/**
 * Client hit-test + React Flow conversion for tree drops onto the graph, and
 * the free spot in view for nodes added from outside the canvas.
 * Chrome drawn over the canvas (`data-graph-overlay`: the toolbar and the
 * navigation island) is not graph, so a drop there is refused rather than
 * spawning under it.
 */
export function createGraphCanvasDropApi(
  element: HTMLElement | null,
  clientToFlow: (point: { x: number; y: number }) => { x: number; y: number },
  /** The canvas's live nodes, with their measured sizes. */
  nodes: () => readonly GraphVirtualizeNode[] = () => [],
): GraphCanvasDropApi {
  return {
    containsClientPoint(clientX, clientY) {
      if (!element) return false;
      if (!pointInRect(clientX, clientY, element.getBoundingClientRect())) {
        return false;
      }
      for (const overlay of element.querySelectorAll("[data-graph-overlay]")) {
        if (pointInRect(clientX, clientY, overlay.getBoundingClientRect())) {
          return false;
        }
      }
      return true;
    },
    clientToFlow(clientX, clientY) {
      return clientToFlow({ x: clientX, y: clientY });
    },
    freeViewPosition(size = { width: GRAPH_NODE_FALLBACK_WIDTH, height: GRAPH_NODE_FALLBACK_HEIGHT }) {
      return freeCanvasViewPosition(element, clientToFlow, size, nodes());
    },
  };
}
