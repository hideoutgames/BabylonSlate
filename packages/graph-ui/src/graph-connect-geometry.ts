import type { SafeConnectPinRef, SnapConnectPin } from "./graph-connect";

type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };

/** Grid cell size in client px. */
const CELL_PX = 128;
/** A box spanning more cells than this is kept in a list every query reads, not in the grid. */
const MAX_CELLS_PER_BOX = 256;

/**
 * The mounted canvas as one measurement: compatible pin centres and node boxes in client px, bucketed in a grid so a
 * query reads only the cells around the point. A dragged wire's live hint asks it on every pointer move, so the cost
 * of a move does not grow with the number of mounted nodes or pins; it is measured again only when its owner sees
 * the canvas change (nodes, pan or zoom). `shift` is how far the canvas moved on screen since it was measured
 * (a resized or moved dock), added to every stored point.
 */
export type ConnectGeometry = {
  /** The pins among the measured refs whose centres lie within `radius` of `pointer`. */
  pinsNear(pointer: Point, radius: number, shift?: Point): SnapConnectPin[];
  /** The topmost mounted node whose box holds `pointer`, or null. */
  nodeIdAt(pointer: Point, shift?: Point): string | null;
};

type Grid<T> = { cells: Map<number, T[]>; large: T[] };

function cellOf(value: number): number {
  return Math.floor(value / CELL_PX);
}

/** Cell coordinates stay well inside ±2^15 for any screen, so the key is exact. */
function cellKey(cx: number, cy: number): number {
  return (cx + 32768) * 65536 + (cy + 32768);
}

function insert<T>(grid: Grid<T>, box: Box, item: T): void {
  const x0 = cellOf(box.left);
  const x1 = cellOf(box.right);
  const y0 = cellOf(box.top);
  const y1 = cellOf(box.bottom);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS_PER_BOX) {
    grid.large.push(item);
    return;
  }
  for (let cx = x0; cx <= x1; cx += 1) {
    for (let cy = y0; cy <= y1; cy += 1) {
      const key = cellKey(cx, cy);
      const cell = grid.cells.get(key);
      if (cell) cell.push(item);
      else grid.cells.set(key, [item]);
    }
  }
}

function visit<T>(grid: Grid<T>, box: Box, each: (item: T) => void): void {
  for (const item of grid.large) each(item);
  const x1 = cellOf(box.right);
  const y1 = cellOf(box.bottom);
  for (let cx = cellOf(box.left); cx <= x1; cx += 1) {
    for (let cy = cellOf(box.top); cy <= y1; cy += 1) {
      const cell = grid.cells.get(cellKey(cx, cy));
      if (cell) for (const item of cell) each(item);
    }
  }
}

type MeasuredNode = { id: string; order: number; box: Box };

/**
 * Measures the pins of `refs` (their handles' centres, the first handle per pin) and every `.react-flow__node` under
 * `root`, as `screenPinsForSafeRefs` and `graphNodeIdAtClientPoint` read them, once.
 */
export function measureConnectGeometry(
  root: ParentNode,
  refs: readonly SafeConnectPinRef[],
): ConnectGeometry {
  const wanted = new Set<string>();
  for (const ref of refs) wanted.add(`${ref.nodeId}\u0000${ref.pinId}`);
  const pins: Grid<SnapConnectPin> = { cells: new Map(), large: [] };
  const seen = new Set<string>();
  for (const handle of root.querySelectorAll(".react-flow__handle")) {
    const nodeId = handle.getAttribute("data-nodeid");
    const pinId = handle.getAttribute("data-handleid");
    const key = `${nodeId}\u0000${pinId}`;
    if (nodeId === null || pinId === null || seen.has(key)) continue;
    seen.add(key);
    if (!wanted.has(key)) continue;
    const rect = handle.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    insert(pins, { left: x, top: y, right: x, bottom: y }, { nodeId, pinId, x, y });
  }
  const nodes: Grid<MeasuredNode> = { cells: new Map(), large: [] };
  let order = 0;
  for (const element of root.querySelectorAll(".react-flow__node")) {
    const rect = element.getBoundingClientRect();
    const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    insert(nodes, box, { id: element.getAttribute("data-id") ?? "", order, box });
    order += 1;
  }
  return {
    pinsNear(pointer, radius, shift = { x: 0, y: 0 }) {
      const x = pointer.x - shift.x;
      const y = pointer.y - shift.y;
      const found: SnapConnectPin[] = [];
      visit(pins, { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius }, (pin) => {
        if (Math.hypot(pin.x - x, pin.y - y) <= radius) {
          found.push({ ...pin, x: pin.x + shift.x, y: pin.y + shift.y });
        }
      });
      return found;
    },
    nodeIdAt(pointer, shift = { x: 0, y: 0 }) {
      const x = pointer.x - shift.x;
      const y = pointer.y - shift.y;
      // Later nodes paint over earlier ones.
      let top: MeasuredNode | null = null;
      visit(nodes, { left: x, top: y, right: x, bottom: y }, (node) => {
        const { box } = node;
        if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && (!top || node.order > top.order)) {
          top = node;
        }
      });
      return (top as MeasuredNode | null)?.id ?? null;
    },
  };
}
