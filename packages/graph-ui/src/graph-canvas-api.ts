import { freeNodePosition } from "./graph-placement";
import type { GraphDocument, SerializedPin } from "./graph-types";
import type { GraphValueDropTarget } from "./graph-value-drop";
import { GRAPH_NODE_FALLBACK_HEIGHT, GRAPH_NODE_FALLBACK_WIDTH, type GraphVirtualizeNode } from "./graph-virtualize";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Rect = Point & Size;

/**
 * A value dragged onto the canvas from outside it (a Class variable's Get): `move` snaps it to the nearest input its
 * output `pin` connects to, as a dragged wire's release would, and draws the wire it would make; `drop` places `node`
 * with that output wired to the input; `end` clears the preview.
 */
export type GraphValueDrag = {
  /** The input a release at this client point would wire `pin` to, previewed on the canvas; null clears the preview. */
  move(clientX: number, clientY: number, pin: SerializedPin): GraphValueDropTarget | null;
  /**
   * Place `node` (its pins in `data.__pins`) to the left of the input a release here snaps to, its `pinId` output
   * wired there, selected, as one graph change. False, changing nothing, when the release snaps to no input.
   */
  drop(clientX: number, clientY: number, node: GraphDocument["nodes"][number], pinId: string): boolean;
  /** Clear the preview (the drag ended or left the canvas). */
  end(): void;
};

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
  /** Snapping a value dragged in from outside onto an input; absent where the canvas offers none. */
  valueDrag?: GraphValueDrag;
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
  return freeNodePosition(center, size, nodes, canvasViewInFlow(element, clientToFlow)?.covered ?? []);
}

/**
 * The visible canvas `element` in flow units, and the chrome drawn over it (`data-graph-overlay`: the toolbar and the
 * navigation island), where a node placed cannot be seen or pressed. Null when the element has no size.
 */
export function canvasViewInFlow(
  element: HTMLElement | null,
  clientToFlow: (point: Point) => Point,
): { rect: Rect; covered: Rect[] } | null {
  const bounds = element?.getBoundingClientRect();
  if (!element || !bounds || bounds.width <= 0 || bounds.height <= 0) return null;
  const toFlow = (client: { left: number; top: number; right: number; bottom: number }): Rect => {
    const from = clientToFlow({ x: client.left, y: client.top });
    const to = clientToFlow({ x: client.right, y: client.bottom });
    return { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
  };
  const covered = [...element.querySelectorAll<HTMLElement>("[data-graph-overlay]")].flatMap((overlay) => {
    const rect = overlay.getBoundingClientRect();
    return rect.width <= 0 || rect.height <= 0 ? [] : [toFlow(rect)];
  });
  return { rect: toFlow(bounds), covered };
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
  valueDrag?: GraphValueDrag,
): GraphCanvasDropApi {
  return {
    ...(valueDrag ? { valueDrag } : {}),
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
