import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  type KeyboardEvent,
} from "react";
import { ChevronRightIcon } from "lucide-react";
import { useEditorReadOnly } from "./editor-read-only";
import { treeGuideSegments, treePath } from "./tree-guides";
import { InlineRenameInput } from "./inline-rename";
import { TOUCH_ROW_HEIGHT, useScaledHeight } from "./touch-ui";
import { cn } from "@haptic/ui/lib/utils";
import { CONTEXT_MENU_MOVE_TOLERANCE_PX } from "./use-context-menu";
import { doubleTapWindowMs, dragArmDelayMs, holdDelayMs } from "./gesture-timing";
import {
  WINDOWED_SLICE_OVERSCAN,
  windowedScrollTop,
  windowedSlice,
  windowedViewportHeight,
  HIDDEN_VIEWPORT_HEIGHT,
} from "./windowed-slice";

/** Row height matches `--chrome-row` (28px), which Touch Target Size scales in the touch layout. */
export const TREE_ROW_HEIGHT = 28;
/** How far a line turns in toward a row, short of its disclosure and icon. */
const TREE_BRANCH_WIDTH = 8;
/** Horizontal swipe distance that adds a row to the selection (touch target). */
export const TREE_SWIPE_ADD_PX = 44;
/** Top/bottom band that inserts as a sibling instead of nesting into the row. */
const TREE_DROP_EDGE_PX = 8;

export type TreeDropPlacement = "before" | "into" | "after";

export function treeDropPlacement(
  offsetY: number,
  rowHeight: number = TREE_ROW_HEIGHT,
  edgePx: number = TREE_DROP_EDGE_PX,
): TreeDropPlacement {
  if (offsetY < edgePx) return "before";
  if (offsetY >= rowHeight - edgePx) return "after";
  return "into";
}

export type TreeSelectOptions = {
  additive?: boolean;
  range?: boolean;
};

export function rangeSelectTreeIds(
  ids: readonly string[],
  fromId: string | null | undefined,
  toId: string,
): string[] {
  const toIndex = ids.indexOf(toId);
  if (toIndex < 0) return [toId];
  const fromIndex = fromId ? ids.indexOf(fromId) : -1;
  if (fromIndex < 0) return [toId];
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  return ids.slice(start, end + 1);
}

function isTreeSwipeAdd(dx: number, dy: number): boolean {
  return Math.abs(dx) >= TREE_SWIPE_ADD_PX && Math.abs(dx) >= Math.abs(dy);
}

/**
 * A touch or pen move that leaves a vertically scrolling list sideways. Such
 * lists keep `touch-pan-y`, so the browser never pans on it and a drag out
 * (to a viewport beside the list) can start at once, without the hold.
 */
export function isSidewaysDragOut(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy);
}

export type TreeRowTone = "success" | "warning" | "destructive";

const TREE_TONE_CLASS: Record<TreeRowTone, string> = {
  success: "text-(--success)",
  warning: "text-(--warning)",
  destructive: "text-destructive",
};

/** A piece of a row's label; `muted` draws it in the muted text colour. */
export interface TreeLabelPart {
  text: string;
  muted?: boolean;
}

export interface TreeViewNode {
  id: string;
  label: string;
  /** `label` in pieces, for a row that draws part of it muted. Joined with single spaces they are exactly `label`. */
  labelParts?: readonly TreeLabelPart[];
  /** The label's tooltip: what it does not say, such as a Class's id. */
  tooltip?: string;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Trailing controls such as visibility and lock toggles. */
  trailing?: ReactNode;
  /** Noninteractive value summary; pointer gestures still select the row. */
  preview?: ReactNode;
  /** Noninteractive mark right after the label (an unsaved "*"), part of the row's name; hidden while renaming. */
  labelSuffix?: ReactNode;
  /** Optional type cue, rendered between the disclosure and the label. */
  icon?: ReactNode;
  muted?: boolean;
  /** Tints the label, except its muted parts, with a status colour: an added (`success`), changed (`warning`) or removed (`destructive`) item. */
  tone?: TreeRowTone;
  /** Double-click / double-tap on the label (or F2) requests an inline rename. */
  renamable?: boolean;
  /** Text the rename input edits when it differs from `label` (for example without a folder path). */
  renameValue?: string;
  /** Read-only text kept beside the rename input, such as a bracketed asset name. */
  renameSuffix?: string;
  /** False keeps the row from starting a reparent or external drag. */
  draggable?: boolean;
}

export interface TreeViewProps {
  /** Flattened list of visible rows, parents before children. */
  nodes: TreeViewNode[];
  selectedId?: string | null;
  /** When set, every listed id is highlighted; otherwise `selectedId`. */
  selectedIds?: readonly string[];
  onSelect?: (id: string, options?: TreeSelectOptions) => void;
  /** Pickers move focus with arrows and commit selection only with Enter/Space. */
  selectionFollowsFocus?: boolean;
  onToggleExpanded?: (id: string) => void;
  /**
   * Drop `dragId` relative to `targetId`. `into` (default) nests under the row;
   * `before` / `after` insert as a sibling. Null `targetId` means the scene root.
   */
  onReparent?: (
    dragId: string,
    targetId: string | null,
    placement?: TreeDropPlacement,
  ) => void;
  /** Drop a row onto a client point outside the tree (graph canvas spawn). */
  onExternalDrop?: (id: string, clientX: number, clientY: number) => void;
  /** Fired while an external drag is armed (for graph drop hints). */
  onExternalDragMove?: (id: string, clientX: number, clientY: number) => void;
  onExternalDragEnd?: () => void;
  /**
   * Touch and pen: a move that leaves the list sideways starts the external
   * drag at once (`isSidewaysDragOut`); vertical moves still scroll and a hold
   * still drags any way. For lists whose rows only drag out, never reparent.
   */
  dragOutSideways?: boolean;
  /** Lets a drag from outside the tree drop onto its rows. */
  dropHandle?: Ref<TreeViewDropHandle>;
  /** Double-tap / double-click a row (frame camera, open, …). */
  onActivate?: (id: string) => void;
  onContextMenu?: (id: string, clientX: number, clientY: number) => void;
  /** Row whose label is an `InlineRenameInput`. */
  renamingId?: string | null;
  /** A `renamable` label was double-clicked / double-tapped, or F2 pressed. */
  onRenameRequest?: (id: string) => void;
  /** Rename finished; `name` is null when cancelled, empty, or unchanged. */
  onRenameDone?: (id: string, name: string | null) => void;
  /** Why a row's new name is refused; the rename stays open showing it (`InlineRenameInput.validate`). */
  validateRename?: (id: string, name: string) => string | null;
  /** Rows as tall as a whole press area, for a phone's touch layout. */
  touchRows?: boolean;
  /** A height of the caller's own, taken as it is; without one the rows follow Touch Target Size. */
  rowHeight?: number;
  emptyLabel?: string;
  "data-testid"?: string;
  /** What the rows are: a page holds several trees, so none is named only "Tree". */
  "aria-label": string;
}

/**
 * For things dragged onto the tree from outside it, whose own drag asks at each move which row is under the pointer and
 * which row to mark as the one the drop goes into.
 */
export interface TreeViewDropHandle {
  /** The row at a client point; null outside the tree and beside its rows. */
  rowAt: (clientX: number, clientY: number) => string | null;
  /** Marks a row as the drop's target, as a drag inside the tree does; null marks none. */
  markDropInto: (id: string | null) => void;
}

interface DragState {
  pointerId: number;
  pointerType: string;
  nodeId: string;
  startX: number;
  startY: number;
  armed: boolean;
  canDrag: boolean;
  /** A sideways touch or pen move may start the external drag without the hold. */
  canDragOutSideways: boolean;
  moved: boolean;
  swipeAdd: boolean;
  onLabel: boolean;
  dragArmTimer: ReturnType<typeof setTimeout> | null;
  longPressTimer: ReturnType<typeof setTimeout> | null;
}

function clearDragTimers(drag: DragState): void {
  if (drag.longPressTimer) clearTimeout(drag.longPressTimer);
  if (drag.dragArmTimer) clearTimeout(drag.dragArmTimer);
  drag.longPressTimer = null;
  drag.dragArmTimer = null;
}

interface ExtraPointer {
  pointerId: number;
  nodeId: string;
  startX: number;
  startY: number;
  moved: boolean;
}

interface DropHint {
  id: string | null;
  placement: TreeDropPlacement;
}

/**
 * Virtualized touch tree. Rows are fixed height so the visible window is
 * arithmetic rather than measurement, which keeps scrolling allocation-free.
 */
export function TreeView({
  nodes,
  selectedId = null,
  selectedIds,
  onSelect,
  selectionFollowsFocus = true,
  onToggleExpanded,
  onReparent: reparentRows,
  onExternalDrop,
  onExternalDragMove,
  onExternalDragEnd,
  dragOutSideways = false,
  dropHandle,
  onActivate,
  onContextMenu,
  renamingId = null,
  onRenameRequest: requestRename,
  onRenameDone,
  validateRename,
  touchRows = false,
  rowHeight: ownRowHeight,
  emptyLabel = "Nothing here yet",
  "data-testid": testId,
  "aria-label": accessibleName,
}: TreeViewProps) {
  // Renaming and moving a row edit the document.
  const readOnly = useEditorReadOnly();
  const onReparent = readOnly ? undefined : reparentRows;
  const onRenameRequest = readOnly ? undefined : requestRename;
  const scaledRowHeight = useScaledHeight(touchRows ? TOUCH_ROW_HEIGHT : TREE_ROW_HEIGHT);
  const rowHeight = ownRowHeight ?? scaledRowHeight;
  const treeId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const onExternalDragEndRef = useRef(onExternalDragEnd);
  useLayoutEffect(() => {
    onExternalDragEndRef.current = onExternalDragEnd;
  });
  const extraPointerRef = useRef<ExtraPointer | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  // `null` until measured: the first render windows by a typical height rather than mounting every row, which a
  // large Scene's Outliner would otherwise do on each mount (a Scene mode change, a new tab). The measurement in the
  // same commit corrects it before the first paint.
  const [measuredViewportHeight, setViewportHeight] = useState<number | null>(null);
  const viewportHeight = measuredViewportHeight ?? HIDDEN_VIEWPORT_HEIGHT;
  const [dropHint, setDropHint] = useState<DropHint | undefined>(undefined);
  const [activeId, setActiveId] = useState<string | null>(null);
  const indexById = useMemo(
    () => new Map(nodes.map((node, index) => [node.id, index])),
    [nodes],
  );
  const previousSelectedId = useRef(selectedId);
  // A new selection waits for its row, which a collapsed parent the host is opening may still hide.
  const pendingRevealId = useRef<string | null>(null);
  useEffect(() => {
    if (previousSelectedId.current !== selectedId) {
      const previous = previousSelectedId.current;
      previousSelectedId.current = selectedId;
      pendingRevealId.current = selectedId ?? null;
      // A selection that ends leaves the keyboard on its row.
      setActiveId((current) => selectedId ?? current ?? previous ?? null);
    }
    const index = pendingRevealId.current == null ? undefined : indexById.get(pendingRevealId.current);
    if (index === undefined) return;
    pendingRevealId.current = null;
    const element = containerRef.current;
    if (!element || element.clientHeight <= 0) return;
    // External Inspector/validation selection reveals its row without stealing
    // focus. Picker arrows retain their own destination until selection changes.
    const top = index * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + rowHeight - element.clientHeight;
    }
    setScrollTop(element.scrollTop);
  }, [selectedId, indexById, rowHeight]);
  useEffect(() => {
    const index = renamingId == null ? undefined : indexById.get(renamingId);
    const element = containerRef.current;
    if (index === undefined || !element || element.clientHeight <= 0) return;
    const top = index * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + rowHeight - element.clientHeight;
    }
    setScrollTop(element.scrollTop);
  }, [renamingId, indexById, rowHeight]);
  const activeKey = activeId ?? selectedId;
  const activeRowIndex = activeKey == null ? undefined : indexById.get(activeKey);
  // An active row that goes (deleted, filtered out) hands the keyboard to the row that takes its place: the next one
  // that stays, else the one before, never the first row of the tree.
  const rowsBefore = useRef({ nodes, key: activeKey });
  useLayoutEffect(() => {
    const before = rowsBefore.current;
    rowsBefore.current = { nodes, key: activeKey };
    if (before.nodes === nodes || before.key == null || indexById.has(before.key)) return;
    const gone = before.nodes.findIndex((node) => node.id === before.key);
    if (gone < 0) return;
    const stays = (node: TreeViewNode) => indexById.has(node.id);
    let { depth } = before.nodes[gone]!;
    // Under a folder that collapsed, that folder.
    for (let index = gone - 1; index >= 0 && depth > 0; index -= 1) {
      const row = before.nodes[index]!;
      if (row.depth >= depth) continue;
      depth = row.depth;
      const now = nodes[indexById.get(row.id) ?? -1];
      if (!now) continue;
      if (now.hasChildren && !now.expanded) {
        setActiveId(now.id);
        return;
      }
      break;
    }
    const heir = before.nodes.slice(gone + 1).find(stays) ?? before.nodes.slice(0, gone).reverse().find(stays);
    if (heir) setActiveId(heir.id);
  }, [nodes, indexById, activeKey]);
  const activeIndex = activeRowIndex ?? 0;
  const activeNode = nodes[activeIndex];
  const rowId = (id: string) => `${treeId}-${encodeURIComponent(id)}`;
  const hierarchy = useMemo(() => {
    const parents: string[] = [];
    const counts = new Map<string, number>();
    const positions = nodes.map((node) => {
      const parent = parents[node.depth - 1] ?? "";
      parents[node.depth] = node.id;
      parents.length = node.depth + 1;
      const position = (counts.get(parent) ?? 0) + 1;
      counts.set(parent, position);
      return { parent, position };
    });
    return positions.map((entry) => ({
      ...entry,
      size: counts.get(entry.parent),
    }));
  }, [nodes]);
  const selectedSet = useMemo(
    () =>
      new Set(
        selectedIds ??
          (selectedId !== null && selectedId !== undefined ? [selectedId] : []),
      ),
    [selectedId, selectedIds],
  );

  // A measured zero height (jsdom, which lays nothing out) renders every row
  // rather than nothing, so tests see real rows.
  const { firstIndex, lastIndex } = windowedSlice({
    itemCount: nodes.length,
    rowHeight,
    scrollTop,
    viewportHeight,
    overscan: WINDOWED_SLICE_OVERSCAN,
  });
  const visibleIndexes = Array.from(
    { length: Math.max(0, lastIndex - firstIndex) },
    (_, i) => firstIndex + i,
  );
  if (activeNode && !visibleIndexes.includes(activeIndex)) {
    visibleIndexes.push(activeIndex);
    visibleIndexes.sort((a, b) => a - b);
  }

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setViewportHeight((previous) => windowedViewportHeight(element, previous ?? 0)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Keeps the focused tree's active row in view when it changes, moves (a rename re-sorts it) or the tree is resized.
  // A row the user scrolled away from stays away, however often the rows are rebuilt.
  const placedRow = useRef<{ key: string; index: number; viewportHeight: number } | null>(null);
  useEffect(() => {
    const element = containerRef.current;
    if (activeKey == null || activeRowIndex === undefined) return;
    const previous = placedRow.current;
    placedRow.current = { key: activeKey, index: activeRowIndex, viewportHeight };
    if (
      !element ||
      document.activeElement !== element ||
      !measuredViewportHeight
    )
      return;
    if (previous?.key === activeKey) {
      // Browsers round scroll positions, so a row a pixel off still counts as in view.
      const above = previous.index * rowHeight - element.scrollTop;
      if (above < -1 || above + rowHeight > previous.viewportHeight + 1) return;
    }
    const top = activeRowIndex * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + viewportHeight) {
      element.scrollTop = top + rowHeight - viewportHeight;
    }
    setScrollTop(element.scrollTop);
  }, [activeKey, activeRowIndex, rowHeight, viewportHeight, measuredViewportHeight]);
  const guides = useMemo(() => treeGuideSegments(nodes), [nodes]);
  const disclosureSize = rowHeight >= 44 ? 44 : 20;
  // With nothing to open, a disclosure column would only push every label right.
  const flat = useMemo(() => !nodes.some((node) => node.hasChildren || node.depth > 0), [nodes]);
  const path = useMemo(() => {
    const id = selectedId ?? selectedIds?.at(-1);
    return id == null ? [] : treePath(nodes, nodes.findIndex((node) => node.id === id));
  }, [nodes, selectedId, selectedIds]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.target !== event.currentTarget ||
      event.nativeEvent.isComposing ||
      !activeNode
    )
      return;
    // As a press does: a selection still waiting for its folder is not scrolled to later.
    pendingRevealId.current = null;
    const select = (index: number) => {
      const node = nodes[index];
      if (!node) return;
      setActiveId(node.id);
      const container = containerRef.current;
      if (container && container.clientHeight > 0) {
        const top = index * rowHeight;
        if (top < container.scrollTop) container.scrollTop = top;
        else if (top + rowHeight > container.scrollTop + container.clientHeight)
          container.scrollTop = top + rowHeight - container.clientHeight;
        setScrollTop(container.scrollTop);
      }
      if (selectionFollowsFocus) {
        if (event.shiftKey) onSelect?.(node.id, { range: true });
        else if (!event.ctrlKey && !event.metaKey) onSelect?.(node.id);
      }
    };
    if (event.key === "ArrowDown")
      select(Math.min(nodes.length - 1, activeIndex + 1));
    else if (event.key === "ArrowUp") select(Math.max(0, activeIndex - 1));
    else if (event.key === "Home") select(0);
    else if (event.key === "End") select(nodes.length - 1);
    else if (event.key === "ArrowRight") {
      const child = nodes[activeIndex + 1];
      if (activeNode.hasChildren && !activeNode.expanded)
        onToggleExpanded?.(activeNode.id);
      else if (child && child.depth > activeNode.depth) select(activeIndex + 1);
    } else if (event.key === "ArrowLeft") {
      if (activeNode.hasChildren && activeNode.expanded)
        onToggleExpanded?.(activeNode.id);
      else {
        for (let index = activeIndex - 1; index >= 0; index--) {
          if (nodes[index]!.depth < activeNode.depth) {
            select(index);
            break;
          }
        }
      }
    } else if (event.key === "F2" && activeNode.renamable && onRenameRequest) {
      onSelect?.(activeNode.id);
      onRenameRequest(activeNode.id);
    } else if (onContextMenu && (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) {
      const row = document.getElementById(rowId(activeNode.id));
      if (!row) return;
      const { left, bottom } = row.getBoundingClientRect();
      onContextMenu(activeNode.id, left, bottom);
    } else if (event.key === "Enter") {
      onSelect?.(activeNode.id);
      onActivate?.(activeNode.id);
    } else if (event.key === " ") {
      onSelect?.(activeNode.id, {
        additive: event.ctrlKey || event.metaKey,
        range: event.shiftKey,
      });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const measure = useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    if (element) {
      setViewportHeight((previous) => windowedViewportHeight(element, previous ?? 0));
    }
  }, []);

  const dropAtClientY = useCallback(
    (clientY: number): DropHint => {
      const container = containerRef.current;
      if (!container) return { id: null, placement: "into" };
      const rect = container.getBoundingClientRect();
      const y = clientY - rect.top + container.scrollTop;
      if (y < 0 || y >= nodes.length * rowHeight) {
        return { id: null, placement: "into" };
      }
      const index = Math.floor(y / rowHeight);
      const offsetY = y - index * rowHeight;
      return {
        id: nodes[index]?.id ?? null,
        placement: treeDropPlacement(offsetY, rowHeight),
      };
    },
    [nodes, rowHeight],
  );

  const pointerInsideTree = useCallback(
    (clientX: number, clientY: number): boolean => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return true;
      return (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      );
    },
    [],
  );

  useImperativeHandle(dropHandle, () => ({
    rowAt: (clientX, clientY) => pointerInsideTree(clientX, clientY) ? dropAtClientY(clientY).id : null,
    // Marking the same row again renders nothing.
    markDropInto: (id) => setDropHint((previous) => id === null ? undefined : previous?.id === id ? previous : { id, placement: "into" }),
  }), [dropAtClientY, pointerInsideTree]);

  const lastTapRef = useRef<{ id: string; at: number } | null>(null);
  /** The row whose own surface, not its trailing controls, the last press began on. */
  const pressedRowRef = useRef<string | null>(null);

  const clearDrag = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    extraPointerRef.current = null;
    if (drag) clearDragTimers(drag);
    if (drag && containerRef.current?.hasPointerCapture?.(drag.pointerId)) {
      try {
        containerRef.current.releasePointerCapture(drag.pointerId);
      } catch {
        /* jsdom and detached nodes */
      }
    }
    setDropHint(undefined);
    if (drag?.armed) onExternalDragEndRef.current?.();
  }, []);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onTouchMove = (event: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerType !== "touch") return;
      if (event.touches.length !== 1 || extraPointerRef.current) {
        if (drag.armed) clearDrag();
        else {
          clearDragTimers(drag);
          drag.canDrag = false;
        }
        return;
      }
      if (!drag.canDrag) {
        const touch = event.touches[0]!;
        const dx = touch.clientX - drag.startX;
        const dy = touch.clientY - drag.startY;
        if (Math.hypot(dx, dy) <= CONTEXT_MENU_MOVE_TOLERANCE_PX) return;
        if (!drag.armed && drag.canDragOutSideways && isSidewaysDragOut(dx, dy)) {
          // Leaving the list sideways drags at once; cancel this touchmove as after a hold.
          drag.canDrag = true;
          clearDragTimers(drag);
          try {
            containerRef.current?.setPointerCapture?.(drag.pointerId);
          } catch {
            /* jsdom and detached nodes */
          }
        } else {
          drag.moved = true;
          clearDragTimers(drag);
          return;
        }
      }
      // Pointer capture cannot stop native iOS panning. Cancel the first
      // touchmove after the hold, including movement below the drag threshold.
      // Changing touch-action after touchstart would not affect this gesture.
      if (event.cancelable) event.preventDefault();
      else clearDrag();
    };
    const onOtherPointer = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId === event.pointerId) return;
      if (drag.armed || !element.contains(event.target as Node)) clearDrag();
      else {
        clearDragTimers(drag);
        drag.canDrag = false;
      }
    };
    const onOutsideRelease = (event: PointerEvent) => {
      if (
        event.pointerId === dragRef.current?.pointerId &&
        !element.contains(event.target as Node)
      )
        clearDrag();
    };
    const onVisibilityChange = () => {
      if (document.hidden) clearDrag();
    };
    // Keep this listener installed before touchstart; a late listener can miss
    // WebKit's decision to allow synchronous cancellation of native scrolling.
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("pointerdown", onOtherPointer, true);
    document.addEventListener("pointerup", onOutsideRelease);
    document.addEventListener("pointercancel", onOutsideRelease);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", clearDrag);
    return () => {
      element.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("pointerdown", onOtherPointer, true);
      document.removeEventListener("pointerup", onOutsideRelease);
      document.removeEventListener("pointercancel", onOutsideRelease);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", clearDrag);
      clearDrag();
    };
  }, [clearDrag]);

  /**
   * A tap selects its row on release, which may show the row's controls under the finger; the mouse press and click the
   * browser then makes of the tap belong to the row, not to them. A click from the keyboard has no `detail`.
   */
  const refuseRowTap = (event: ReactMouseEvent, nodeId: string) => {
    if (pressedRowRef.current !== nodeId || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, nodeId: string) => {
      if (event.button !== 0) return;
      const existing = dragRef.current;
      if (!existing && event.isPrimary === false) return;
      if (existing && existing.pointerId !== event.pointerId) {
        extraPointerRef.current = {
          pointerId: event.pointerId,
          nodeId,
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
        };
        clearDragTimers(existing);
        existing.canDrag = false;
        return;
      }
      clearDrag();
      const longPressTimer =
        onContextMenu && event.pointerType !== "mouse"
          ? setTimeout(() => {
              const drag = dragRef.current;
              if (
                !drag ||
                drag.armed ||
                drag.moved ||
                extraPointerRef.current
              ) {
                return;
              }
              clearDrag();
              onContextMenu(nodeId, event.clientX, event.clientY);
            }, holdDelayMs())
          : null;
      const dragEnabled =
        Boolean(onReparent || onExternalDrop) &&
        nodes[indexById.get(nodeId) ?? -1]?.draggable !== false;
      const canDragNow = dragEnabled && event.pointerType === "mouse";
      const holdDrag = dragEnabled && !canDragNow;
      const dragArmTimer = holdDrag
        ? setTimeout(() => {
            const drag = dragRef.current;
            if (!drag || drag.moved || extraPointerRef.current) return;
            drag.canDrag = true;
            try {
              containerRef.current?.setPointerCapture?.(drag.pointerId);
            } catch {
              /* jsdom and detached nodes */
            }
          }, dragArmDelayMs())
        : null;
      dragRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        nodeId,
        startX: event.clientX,
        startY: event.clientY,
        armed: false,
        canDrag: canDragNow,
        canDragOutSideways:
          dragOutSideways && dragEnabled && Boolean(onExternalDrop) && !canDragNow,
        moved: false,
        swipeAdd: false,
        onLabel: Boolean((event.target as Element | null)?.closest?.("[data-tree-label]")),
        dragArmTimer,
        longPressTimer,
      };
      if (canDragNow) {
        try {
          containerRef.current?.setPointerCapture?.(event.pointerId);
        } catch {
          /* jsdom and detached nodes */
        }
      }
    },
    [clearDrag, dragOutSideways, indexById, nodes, onContextMenu, onExternalDrop, onReparent],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const extra = extraPointerRef.current;
      if (extra && extra.pointerId === event.pointerId) {
        const extraMoved = Math.hypot(
          event.clientX - extra.startX,
          event.clientY - extra.startY,
        );
        if (extraMoved > CONTEXT_MENU_MOVE_TOLERANCE_PX) extra.moved = true;
        return;
      }
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const moved = Math.hypot(dx, dy);
      if (moved <= CONTEXT_MENU_MOVE_TOLERANCE_PX) return;
      drag.moved = true;
      if (
        !drag.canDrag &&
        !drag.armed &&
        drag.canDragOutSideways &&
        !extraPointerRef.current &&
        isSidewaysDragOut(dx, dy)
      ) {
        drag.canDrag = true;
        try {
          containerRef.current?.setPointerCapture?.(drag.pointerId);
        } catch {
          /* jsdom and detached nodes */
        }
      }
      const inside = pointerInsideTree(event.clientX, event.clientY);
      if (
        drag.pointerType === "touch" &&
        !drag.canDrag &&
        !drag.armed &&
        inside &&
        isTreeSwipeAdd(dx, dy) &&
        !onExternalDrop
      ) {
        drag.swipeAdd = true;
        drag.canDrag = false;
        drag.armed = false;
        clearDragTimers(drag);
        setDropHint(undefined);
        return;
      }
      if (extraPointerRef.current) {
        clearDragTimers(drag);
        return;
      }
      if (!drag.canDrag) {
        clearDragTimers(drag);
        return;
      }
      if (!drag.armed) {
        drag.armed = true;
        if (drag.longPressTimer) clearTimeout(drag.longPressTimer);
        drag.longPressTimer = null;
      }
      if (!inside) {
        setDropHint(undefined);
        if (onExternalDrop) onExternalDragMove?.(drag.nodeId, event.clientX, event.clientY);
        return;
      }
      if (onReparent) {
        const target = dropAtClientY(event.clientY);
        const next = target.id === drag.nodeId ? undefined : target;
        // A move within the same row band keeps the hint, and renders nothing.
        setDropHint((previous) =>
          previous?.id === next?.id && previous?.placement === next?.placement
            ? previous
            : next,
        );
        return;
      }
      onExternalDragMove?.(drag.nodeId, event.clientX, event.clientY);
    },
    [
      dropAtClientY,
      onExternalDragMove,
      onExternalDrop,
      onReparent,
      pointerInsideTree,
    ],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const extra = extraPointerRef.current;
      const drag = dragRef.current;
      // A touch or pen press leaves focus where it was until after the release: a value being typed ends first, while
      // its field still edits what it was typed for. A mouse press has moved focus already.
      const select = (...args: Parameters<NonNullable<typeof onSelect>>) => {
        containerRef.current?.focus({ preventScroll: true });
        onSelect?.(...args);
      };
      if (extra && extra.pointerId === event.pointerId) {
        extraPointerRef.current = null;
        if (drag && !extra.moved && !drag.moved && !drag.armed) {
          select(extra.nodeId, { range: true });
          clearDrag();
        }
        return;
      }
      if (!drag || drag.pointerId !== event.pointerId) {
        clearDrag();
        return;
      }
      if (extraPointerRef.current) {
        if (!drag.moved && !extraPointerRef.current.moved && !drag.armed) {
          select(extraPointerRef.current.nodeId, { range: true });
        }
        clearDrag();
        return;
      }
      if (drag.swipeAdd) {
        select(drag.nodeId, { additive: true });
      } else if (drag.armed) {
        const inside = pointerInsideTree(event.clientX, event.clientY);
        if (!inside) {
          // With nowhere outside to take the row, a release there cancels the drag.
          onExternalDrop?.(drag.nodeId, event.clientX, event.clientY);
        } else if (onReparent) {
          const target = dropAtClientY(event.clientY);
          if (target.id !== drag.nodeId) {
            onReparent(drag.nodeId, target.id, target.placement);
          }
        }
      } else if (!drag.armed && !drag.moved) {
        // Shift extends a range like Shift+Arrow; Ctrl / Meta toggle one row.
        if (event.shiftKey) {
          select(drag.nodeId, { range: true });
        } else if (event.ctrlKey || event.metaKey) {
          select(drag.nodeId, { additive: true });
        } else {
          select(drag.nodeId);
        }
        const now = event.timeStamp;
        const last = lastTapRef.current;
        if (last && last.id === drag.nodeId && now - last.at <= doubleTapWindowMs()) {
          const node = nodes[indexById.get(drag.nodeId) ?? -1];
          if (drag.onLabel && node?.renamable && onRenameRequest) onRenameRequest(drag.nodeId);
          else onActivate?.(drag.nodeId);
          lastTapRef.current = null;
        } else {
          lastTapRef.current = { id: drag.nodeId, at: now };
        }
      }
      clearDrag();
    },
    [
      clearDrag,
      dropAtClientY,
      indexById,
      nodes,
      onActivate,
      onExternalDrop,
      onRenameRequest,
      onReparent,
      onSelect,
      pointerInsideTree,
    ],
  );

  return (
    <div
      ref={measure}
      role="tree"
      aria-label={accessibleName}
      aria-multiselectable={selectedIds ? true : undefined}
      aria-activedescendant={activeNode ? rowId(activeNode.id) : undefined}
      tabIndex={0}
      // Keyboard focus outlines the active row, not the whole scrollport; an
      // empty tree has no row, so it keeps the ring.
      className={cn(
        "group/tree text-foreground h-full min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y outline-none",
        nodes.length === 0 && "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
      )}
      data-testid={testId}
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        // Commits only when the scroll changes the mounted rows.
        const next = event.currentTarget.scrollTop;
        setScrollTop((previous) =>
          windowedScrollTop(previous, next, {
            itemCount: nodes.length,
            rowHeight,
            viewportHeight,
            overscan: WINDOWED_SLICE_OVERSCAN,
          }),
        );
        if (dragRef.current) clearDrag();
      }}
      // Touch leaves a sticky :hover on the last row it touched; rows show
      // hover only while a mouse or pen is the pointer in use.
      onPointerOverCapture={(event) => {
        event.currentTarget.dataset.pointer = event.pointerType;
      }}
      onPointerDownCapture={(event) => {
        event.currentTarget.dataset.pointer = event.pointerType;
        pressedRowRef.current = null;
        // A press takes the tree over: a folder opened by hand later scrolls nowhere.
        pendingRevealId.current = null;
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={clearDrag}
      onLostPointerCapture={(event) => {
        if (
          event.target === event.currentTarget &&
          event.pointerId === dragRef.current?.pointerId
        )
          clearDrag();
      }}
    >
      {nodes.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <div style={{ height: nodes.length * rowHeight, position: "relative" }}>
          {visibleIndexes.map((index) => {
            const node = nodes[index]!;
            const top = index * rowHeight;
            const selected = selectedSet.has(node.id);
            const placement =
              dropHint?.id === node.id ? dropHint.placement : undefined;
            const dropInto = placement === "into";
            const dropBefore = placement === "before";
            const dropAfter = placement === "after";
            const insertLeft = node.depth * 16 + 8;
            return (
              <div
                key={node.id}
                id={rowId(node.id)}
                aria-labelledby={`${rowId(node.id)}-label${node.labelSuffix && renamingId !== node.id ? ` ${rowId(node.id)}-suffix` : ""}${node.preview ? ` ${rowId(node.id)}-preview` : ""}`}
                aria-posinset={hierarchy[index]?.position}
                aria-setsize={hierarchy[index]?.size}
                role="treeitem"
                aria-level={node.depth + 1}
                aria-selected={selected}
                aria-expanded={node.hasChildren ? node.expanded : undefined}
                data-testid={`tree-row-${node.id}`}
                data-row-id={node.id}
                data-depth={node.depth}
                data-drop-target={dropInto ? "true" : undefined}
                data-drop-before={dropBefore ? "true" : undefined}
                data-drop-after={dropAfter ? "true" : undefined}
                className={cn(
                  // The clear border keeps neighbouring fills a hair apart; the whole row still takes the press.
                  "group/tree-row absolute right-1.5 left-1.5 flex items-center gap-1 rounded-lg border-y border-transparent bg-clip-padding pr-1 text-[13px] transition-colors motion-reduce:transition-none",
                  selected
                    ? "bg-accent text-accent-foreground"
                    : "group-data-[pointer=mouse]/tree:hover:bg-accent/50 group-data-[pointer=pen]/tree:hover:bg-accent/50",
                  dropInto
                    ? "bg-accent/50 outline outline-1 -outline-offset-1 outline-ring"
                    : "",
                  index === activeIndex &&
                    "group-focus-visible/tree:outline group-focus-visible/tree:outline-1 group-focus-visible/tree:-outline-offset-1 group-focus-visible/tree:outline-ring",
                )}
                style={{
                  top,
                  height: rowHeight,
                  paddingLeft: `${insertLeft}px`,
                }}
                onPointerDown={(event) => {
                  setActiveId(node.id);
                  pressedRowRef.current = node.id;
                  if (event.pointerType === "mouse")
                    containerRef.current?.focus({ preventScroll: true });
                  onPointerDown(event, node.id);
                }}
                onContextMenu={(event) => {
                  if (!onContextMenu) return;
                  event.preventDefault();
                  clearDrag();
                  onContextMenu(node.id, event.clientX, event.clientY);
                }}
              >
                {/* Each open level's line hangs from its disclosure and turns in to every child; the way to the selected row stands out. */}
                {guides[index]!.map((segment, level) => {
                  if (!segment) return null;
                  const left = level * 16 + 8 + disclosureSize / 2, way = path[level];
                  const passes = way !== undefined && index >= way.start && index < way.end, turns = way?.end === index;
                  const child = level === node.depth - 1;
                  return (
                    <Fragment key={level}>
                      {child ? (
                        <span
                          aria-hidden
                          className={cn(
                            "pointer-events-none absolute -top-px border-b border-l",
                            segment === "end" && "rounded-bl-[2px]",
                            passes || turns ? "border-l-foreground/45" : "border-l-foreground/20",
                            turns ? "border-b-foreground/45" : "border-b-foreground/20",
                          )}
                          style={{ left, width: TREE_BRANCH_WIDTH, height: "calc(50% + 1.5px)" }}
                        />
                      ) : null}
                      {segment === "full" ? (
                        <span
                          aria-hidden
                          className={cn("pointer-events-none absolute -bottom-px w-px", passes ? "bg-foreground/45" : "bg-foreground/20")}
                          style={{ left, top: child ? "calc(50% + 0.5px)" : -1 }}
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
                {dropBefore ? (
                  <span
                    aria-hidden
                    data-testid={`tree-drop-before-${node.id}`}
                    className="pointer-events-none absolute top-0 right-0 h-px bg-ring"
                    style={{ left: insertLeft }}
                  />
                ) : null}
                {dropAfter ? (
                  <span
                    aria-hidden
                    data-testid={`tree-drop-after-${node.id}`}
                    className="pointer-events-none absolute right-0 bottom-0 h-px bg-ring"
                    style={{ left: insertLeft }}
                  />
                ) : null}
                {node.hasChildren ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${node.expanded ? "Collapse" : "Expand"} ${node.label}`}
                    className={cn(
                      "relative -mr-0.5 flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none",
                      // On a tablet the press reaches past the small button, over the row's height.
                      rowHeight >= 44 ? "size-11" : "size-5 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:inset-y-[calc((20px-var(--chrome-row,28px))/2)]",
                    )}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveId(node.id);
                      containerRef.current?.focus({ preventScroll: true });
                      onToggleExpanded?.(node.id);
                    }}
                    data-testid={`tree-disclosure-${node.id}`}
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className={cn(
                        "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                        node.expanded && "rotate-90",
                      )}
                    />
                  </button>
                ) : flat ? null : (
                  <span
                    className={cn(
                      "-mr-0.5 shrink-0",
                      rowHeight >= 44 ? "size-11" : "size-5",
                    )}
                    aria-hidden
                  />
                )}
                {node.icon ? (
                  <span className="relative mr-1 flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
                    {node.icon}
                  </span>
                ) : null}
                {renamingId === node.id && onRenameDone ? (
                  <>
                    <InlineRenameInput
                      value={node.renameValue ?? node.label}
                      aria-label={`Rename ${node.label}`}
                      data-testid={`tree-rename-${node.id}`}
                      className="relative max-h-full"
                      validate={validateRename ? (name) => validateRename(node.id, name) : undefined}
                      onDone={(name, reason) => {
                        onRenameDone(node.id, name);
                        if (reason !== "blur") containerRef.current?.focus({ preventScroll: true });
                      }}
                    />
                    {node.renameSuffix ? (
                      <span className="relative shrink-0 text-muted-foreground">{node.renameSuffix}</span>
                    ) : null}
                  </>
                ) : (
                  <span
                    id={`${rowId(node.id)}-label`}
                    data-tree-label={node.renamable ? "" : undefined}
                    title={node.renamable ? `${node.label} (double-click to rename)` : node.tooltip}
                    className={cn(
                      "relative min-w-0 truncate",
                      node.renamable ? "shrink" : "flex-1",
                      selected ? "font-medium" : "font-normal text-foreground/85 group-hover/tree-row:text-foreground",
                      node.muted ? "text-muted-foreground" : "",
                      node.tone ? TREE_TONE_CLASS[node.tone] : "",
                    )}
                    data-tone={node.tone}
                  >
                    {node.labelParts
                      ? node.labelParts.map((part, at) => (
                          <Fragment key={at}>
                            {at > 0 ? " " : null}
                            <span className={part.muted ? "text-muted-foreground" : undefined}>{part.text}</span>
                          </Fragment>
                        ))
                      : node.label}
                  </span>
                )}
                {node.labelSuffix && renamingId !== node.id ? (
                  <span id={`${rowId(node.id)}-suffix`} className="-ml-1 shrink-0">
                    {node.labelSuffix}
                  </span>
                ) : null}
                {node.renamable && renamingId !== node.id ? <span className="min-w-0 flex-1" aria-hidden /> : null}
                {node.preview ? (
                  <span
                    id={`${rowId(node.id)}-preview`}
                    className="min-w-0 shrink"
                  >
                    {node.preview}
                  </span>
                ) : null}
                {node.trailing ? (
                  <div
                    className="relative flex shrink-0 items-center gap-1 text-muted-foreground group-hover/tree-row:text-foreground group-focus-within/tree-row:text-foreground"
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDownCapture={(event) => refuseRowTap(event, node.id)}
                    onClickCapture={(event) => refuseRowTap(event, node.id)}
                    onClick={(event) => event.stopPropagation()}
                  >
                    {node.trailing}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
