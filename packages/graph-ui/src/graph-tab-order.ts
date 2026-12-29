/**
 * Tab among a graph's nodes in the order a reader meets them (`readingOrder`), whatever order React Flow keeps
 * their elements in: a node, then the controls inside it, then the next node. React Flow's own order is the order
 * the nodes were added in, and a reordered list would repaint overlapping nodes and drop the focus of a moved one.
 */

const NODE = ".react-flow__node";
const NODES = ".react-flow__nodes";
const CONTROLS = 'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]';

const shown = (element: Element): boolean => element.checkVisibility?.({ visibilityProperty: true }) ?? true;
const isStop = (element: HTMLElement): boolean => element.tabIndex >= 0 && !element.matches(":disabled") && shown(element);

/** A node's Tab stops in order: the node itself, then the controls inside it. */
function stopsOf(node: HTMLElement): HTMLElement[] {
  return [node, ...[...node.querySelectorAll<HTMLElement>(CONTROLS)].filter(isStop)];
}

export function graphNodeElement(root: HTMLElement, nodeId: string): HTMLElement | null {
  for (const node of root.querySelectorAll<HTMLElement>(NODE)) {
    if (node.dataset.id === nodeId) return node;
  }
  return null;
}

export type GraphTabOrderOptions = {
  /** Every node's id in reading order, read at each key press. */
  order: () => readonly string[];
  /**
   * Called for a node that is next but not on the canvas now (a large graph mounts only the nodes near the view):
   * the host mounts it and then focuses `end` of it with `focusGraphNode`.
   */
  reveal: (nodeId: string, end: "first" | "last") => void;
};

/** Focuses a mounted, measured node, or the last control inside it for a backward Tab. False while it is not there yet. */
export function focusGraphNode(root: HTMLElement, nodeId: string, end: "first" | "last"): boolean {
  const node = graphNodeElement(root, nodeId);
  if (!node || !shown(node)) return false;
  // React Flow brings a node the keyboard focuses into view itself; the browser's own scroll would shift the canvas.
  // It does so for the node alone, never for a control inside it, so the node takes the focus first either way.
  node.focus({ preventScroll: true });
  if (end === "last") stopsOf(node).at(-1)!.focus({ preventScroll: true });
  return true;
}

/**
 * Makes Tab and Shift+Tab walk the nodes under `root` in `order`. Between two nodes the focus is moved here; inside
 * a node, and past the first or last node, the browser moves it as it always does, so the controls around the
 * canvas keep their places. Returns the function that detaches it.
 */
export function attachGraphTabOrder(root: HTMLElement, { order, reveal }: GraphTabOrderOptions): () => void {
  /** The Tab press whose move the browser has yet to make: where it lands tells an entry from a move inside. */
  let pressed: { back: boolean } | null = null;
  let restore: (() => void) | null = null;
  const nodeOf = (target: EventTarget | null): HTMLElement | null => {
    const node = target instanceof Element ? target.closest<HTMLElement>(NODE) : null;
    return node && root.contains(node) ? node : null;
  };
  const go = (nodeId: string, end: "first" | "last") => {
    if (!focusGraphNode(root, nodeId, end)) reveal(nodeId, end);
  };

  /** Past the last node (or before the first) the browser decides: every stop among the nodes is skipped once. */
  const leaveNodes = () => {
    const container = root.querySelector(NODES);
    if (!container || restore) return;
    const saved = [...container.querySelectorAll<HTMLElement>(CONTROLS)]
      .filter((element) => element.tabIndex >= 0)
      .map((element) => [element, element.getAttribute("tabindex")] as const);
    for (const [element] of saved) element.setAttribute("tabindex", "-1");
    const timer = setTimeout(() => restore?.(), 0);
    restore = () => {
      clearTimeout(timer);
      restore = null;
      for (const [element, value] of saved) {
        if (value === null) element.removeAttribute("tabindex");
        else element.setAttribute("tabindex", value);
      }
    };
  };

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.ctrlKey || event.altKey || event.metaKey) return;
    const press = { back: event.shiftKey };
    pressed = press;
    setTimeout(() => {
      if (pressed === press) pressed = null;
    }, 0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
    const node = nodeOf(event.target);
    if (!node || !(event.target instanceof HTMLElement)) return;
    const stops = stopsOf(node);
    const at = stops.indexOf(event.target);
    // From a control that is no stop of its own, the browser finds the next one.
    if (at < 0 || (event.shiftKey ? at > 0 : at < stops.length - 1)) return;
    const ids = order();
    const place = ids.indexOf(node.dataset.id ?? "");
    const next = place < 0 ? undefined : ids[place + (event.shiftKey ? -1 : 1)];
    if (next === undefined) {
      leaveNodes();
      return;
    }
    event.preventDefault();
    go(next, event.shiftKey ? "last" : "first");
  };

  const onFocusIn = (event: FocusEvent) => {
    const press = pressed;
    if (!press || restore) return;
    const node = nodeOf(event.target);
    const container = root.querySelector(NODES);
    if (!node || !container) return;
    // A move from one stop among the nodes to another is this module's own, or the browser's inside one node.
    if (event.relatedTarget instanceof Node && container.contains(event.relatedTarget)) return;
    const ids = order();
    const wanted = press.back ? ids.at(-1) : ids[0];
    if (wanted === undefined) return;
    const end = press.back ? "last" : "first";
    const wantedNode = graphNodeElement(root, wanted);
    if (wantedNode && event.target === (end === "last" ? stopsOf(wantedNode).at(-1) : wantedNode)) return;
    // The node the browser entered at is only where React Flow happens to keep the first one: nothing reacts to it.
    event.stopPropagation();
    pressed = null;
    go(wanted, end);
  };

  document.addEventListener("keydown", onDocumentKeyDown, true);
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("focusin", onFocusIn, true);
  return () => {
    document.removeEventListener("keydown", onDocumentKeyDown, true);
    root.removeEventListener("keydown", onKeyDown);
    root.removeEventListener("focusin", onFocusIn, true);
    restore?.();
  };
}
