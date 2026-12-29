import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Profiler } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  TREE_ROW_HEIGHT,
  TREE_SWIPE_ADD_PX,
  TreeView,
  rangeSelectTreeIds,
  treeDropPlacement,
  type TreeViewNode,
} from "./tree-view";
import { treeGuideSegments, treePath } from "./tree-guides";
import { dispatchPointerEvent } from "./test-support/pointer-events";
import { CONTEXT_MENU_LONG_PRESS_MS, DOUBLE_TAP_MS, DRAG_ARM_MS, setGestureTiming } from "./gesture-timing";
import { setTouchTargetScale, setTouchUi } from "./touch-ui";

const nodes: TreeViewNode[] = [
  { id: "root", label: "Root", depth: 0, hasChildren: true, expanded: true },
  {
    id: "child",
    label: "Child",
    depth: 1,
    hasChildren: false,
    expanded: false,
  },
  {
    id: "other",
    label: "Other",
    depth: 0,
    hasChildren: false,
    expanded: false,
  },
];

function dispatchTouchMove(
  target: Element,
  clientX: number,
  clientY: number,
  touches = 1,
): TouchEvent {
  const event = new TouchEvent("touchmove", {
    bubbles: true,
    cancelable: true,
    touches: Array.from(
      { length: touches },
      (_, identifier) =>
        ({
          identifier,
          clientX,
          clientY,
        }) as Touch,
    ),
  });
  act(() => target.dispatchEvent(event));
  return event;
}

describe("tree guide endpoints", () => {
  it("ends the last sibling at its branch and omits finished ancestor guides below it", () => {
    const depths = [0, 1, 2, 2, 1, 2, 3, 0];
    expect(treeGuideSegments(depths.map((depth) => ({ depth })))).toEqual([
      [],
      ["full"],
      ["full", "full"],
      ["full", "end"],
      ["end"],
      [null, "end"],
      [null, null, "end"],
      [],
    ]);
  });

  it("ends a collapsed sibling group without carrying its guides into the next root", () => {
    expect(
      treeGuideSegments([
        { depth: 0 },
        { depth: 1 },
        { depth: 0 },
        { depth: 1 },
      ]),
    ).toEqual([[], ["end"], [], ["end"]]);
  });
});

describe("treePath", () => {
  const nodes = [0, 1, 2, 2, 1, 2, 0, 1].map((depth) => ({ depth }));

  it("runs from each parent past the earlier siblings, their children included, and turns in at the way to the row", () => {
    expect(treePath(nodes, 5)).toEqual([{ start: 1, end: 4 }, { start: 5, end: 5 }]);
    expect(treePath(nodes, 3)).toEqual([{ start: 1, end: 1 }, { start: 2, end: 3 }]);
    expect(treePath(nodes, 7)).toEqual([{ start: 7, end: 7 }]);
  });

  it("has nothing to draw for a root row or a row that is not listed", () => {
    expect(treePath(nodes, 6)).toEqual([]);
    expect(treePath(nodes, -1)).toEqual([]);
  });
});

describe("TreeView", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("reveals an externally selected row after keyboard navigation without moving focus", () => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(56);
    try {
      const items = Array.from({ length: 100 }, (_, index) => ({ id: `item-${index}`, label: `Item ${index}`, depth: 0, hasChildren: false, expanded: false }));
      const view = render(<><input aria-label="Values" /><TreeView nodes={items} selectedId="item-0" aria-label="Entries" /></>);
      const tree = screen.getByRole("tree", { name: "Entries" });
      fireEvent.keyDown(tree, { key: "End" });
      const input = screen.getByRole("textbox", { name: "Values" });
      input.focus();
      view.rerender(<><input aria-label="Values" /><TreeView nodes={items} selectedId="item-10" aria-label="Entries" /></>);
      const row = screen.getByTestId("tree-row-item-10");
      expect(tree.getAttribute("aria-activedescendant")).toBe(row.id);
      expect(tree.scrollTop).toBe(10 * TREE_ROW_HEIGHT);
      expect(document.activeElement).toBe(input);
    } finally { height.mockRestore(); }
  });

  it("hands the keyboard to the row that takes a deleted one's place, never to the first", () => {
    const rows = ["a", "b", "c", "d"].map((id): TreeViewNode => ({ id, label: id, depth: 0, hasChildren: false, expanded: false }));
    const without = (...ids: string[]) => rows.filter((row) => !ids.includes(row.id));
    const active = () => document.getElementById(screen.getByRole("tree").getAttribute("aria-activedescendant")!)?.dataset.testid;
    const view = render(<TreeView aria-label="Tree" nodes={rows} selectedId="b" onSelect={vi.fn()} />);
    // The rows and the selection can change in either order.
    view.rerender(<TreeView aria-label="Tree" nodes={without("b")} selectedId="b" onSelect={vi.fn()} />);
    view.rerender(<TreeView aria-label="Tree" nodes={without("b")} selectedId={null} onSelect={vi.fn()} />);
    expect(active()).toBe("tree-row-c");
    view.rerender(<TreeView aria-label="Tree" nodes={without("b")} selectedId="d" onSelect={vi.fn()} />);
    view.rerender(<TreeView aria-label="Tree" nodes={without("b", "d")} selectedId={null} onSelect={vi.fn()} />);
    expect(active()).toBe("tree-row-c");
  });

  it("positions its rows, and the window of them it mounts, by Touch Target Size in the touch layout", () => {
    const rows = Array.from({ length: 200 }, (_, index): TreeViewNode => ({ id: `r${index}`, label: `R${index}`, depth: 0, hasChildren: false, expanded: false }));
    const view = render(<TreeView aria-label="Tree" nodes={rows} />);
    const top = (id: string) => screen.getByTestId(`tree-row-${id}`).style.top;
    const height = () => screen.getByTestId("tree-row-r1").style.height;
    act(() => setTouchTargetScale(2));
    // Compact Mode keeps the desktop's rows.
    expect([top("r3"), height()]).toEqual(["84px", "28px"]);
    act(() => setTouchUi(true));
    expect([top("r3"), height()]).toEqual(["168px", "56px"]);
    view.rerender(<TreeView aria-label="Tree" nodes={rows} touchRows />);
    expect([top("r3"), height()]).toEqual(["264px", "88px"]);
    act(() => {
      setTouchUi(false);
      setTouchTargetScale(1);
    });
  });

  it("hands the keyboard to a folder that collapses over the active row", () => {
    const view = render(<TreeView aria-label="Tree" nodes={nodes} selectedId="child" onSelect={vi.fn()} />);
    view.rerender(<TreeView aria-label="Tree" nodes={[{ ...nodes[0]!, expanded: false }, nodes[2]!]} selectedId="child" onSelect={vi.fn()} />);
    expect(screen.getByRole("tree").getAttribute("aria-activedescendant")).toBe(screen.getByTestId("tree-row-root").id);
  });

  describe("a focused tree whose rows are rebuilt", () => {
    const VIEW_HEIGHT = 4 * TREE_ROW_HEIGHT;
    const list = (from: number, to: number): TreeViewNode[] => Array.from({ length: to - from }, (_, offset) => (
      { id: `item-${from + offset}`, label: `Item ${from + offset}`, depth: 0, hasChildren: false, expanded: false }));

    function scrollTo(tree: HTMLElement, scrollTop: number) {
      tree.scrollTop = scrollTop;
      fireEvent.scroll(tree);
    }

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(VIEW_HEIGHT);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([["its active row", "item-1"], ["no active row", null]])("stays where it was scrolled to, with %s out of view", (_name, selectedId) => {
      const view = render(<TreeView nodes={list(0, 100)} selectedId={selectedId} aria-label="World" />);
      const tree = screen.getByRole("tree", { name: "World" });
      tree.focus();
      scrollTo(tree, 40 * TREE_ROW_HEIGHT);
      view.rerender(<TreeView nodes={list(0, 100)} selectedId={selectedId} aria-label="World" />);
      expect(tree.scrollTop).toBe(40 * TREE_ROW_HEIGHT);
      // An Actor spawned above moves every row down one.
      view.rerender(<TreeView nodes={[{ ...list(0, 1)[0]!, id: "spawned" }, ...list(0, 100)]} selectedId={selectedId} aria-label="World" />);
      expect(tree.scrollTop).toBe(40 * TREE_ROW_HEIGHT);
    });

    it("follows its active row when the row was in view", () => {
      const view = render(<TreeView nodes={list(0, 100)} selectedId="item-1" aria-label="World" />);
      const tree = screen.getByRole("tree", { name: "World" });
      tree.focus();
      // Item 1 sorts to the end, as after a rename.
      view.rerender(<TreeView nodes={[...list(0, 1), ...list(2, 100), ...list(1, 2)]} selectedId="item-1" aria-label="World" />);
      expect(tree.scrollTop).toBe(100 * TREE_ROW_HEIGHT - VIEW_HEIGHT);
    });
  });

  it("reveals an externally selected row once its collapsed folder opens, and only then", () => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(56);
    try {
      const folder = (expanded: boolean): TreeViewNode[] => [
        { id: "folder", label: "Folder", depth: 0, hasChildren: true, expanded },
        ...(expanded ? Array.from({ length: 50 }, (_, index) => ({ id: `item-${index}`, label: `Item ${index}`, depth: 1, hasChildren: false, expanded: false })) : []),
      ];
      const view = render(<TreeView nodes={folder(false)} selectedId={null} aria-label="Entries" />);
      const tree = screen.getByRole("tree", { name: "Entries" });
      view.rerender(<TreeView nodes={folder(false)} selectedId="item-30" aria-label="Entries" />);
      view.rerender(<TreeView nodes={folder(true)} selectedId="item-30" aria-label="Entries" />);
      expect(tree.scrollTop).toBe(32 * TREE_ROW_HEIGHT - 56);
      tree.scrollTop = 0;
      view.rerender(<TreeView nodes={folder(true)} selectedId="item-30" aria-label="Entries" />);
      expect(tree.scrollTop).toBe(0);
    } finally { height.mockRestore(); }
  });

  it.each([
    ["a press", () => act(() => dispatchPointerEvent(screen.getByTestId("tree-row-folder"), "pointerdown", { pointerType: "mouse", clientX: 10, clientY: 10 }))],
    ["a key", (tree: HTMLElement) => { fireEvent.keyDown(tree, { key: "ArrowDown" }); }],
  ])("leaves the tree where it is when a hidden selection's folder is opened after %s in the tree", (_name, takeOver) => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(56);
    try {
      const folder = (expanded: boolean): TreeViewNode[] => [
        { id: "folder", label: "Folder", depth: 0, hasChildren: true, expanded },
        ...(expanded ? Array.from({ length: 50 }, (_, index) => ({ id: `item-${index}`, label: `Item ${index}`, depth: 1, hasChildren: false, expanded: false })) : []),
      ];
      const view = render(<TreeView nodes={folder(false)} selectedId={null} aria-label="Entries" />);
      const tree = screen.getByRole("tree", { name: "Entries" });
      view.rerender(<TreeView nodes={folder(false)} selectedId="item-30" aria-label="Entries" />);
      takeOver(tree);
      view.rerender(<TreeView nodes={folder(true)} selectedId="item-30" aria-label="Entries" />);
      expect(tree.scrollTop).toBe(0);
    } finally { height.mockRestore(); }
  });

  it.each(["touch", "pen", "mouse"] as const)("ends a value being typed before a %s tap selects a row", (pointerType) => {
    const log: string[] = [];
    render(<>
      <input aria-label="Position" onBlur={() => log.push("blur")} />
      <TreeView nodes={nodes} selectedId="root" onSelect={(id) => log.push(`select ${id}`)} aria-label="Actors" />
    </>);
    screen.getByRole("textbox", { name: "Position" }).focus();
    const row = screen.getByTestId("tree-row-child");
    act(() => dispatchPointerEvent(row, "pointerdown", { pointerType }));
    act(() => dispatchPointerEvent(row, "pointerup", { pointerType }));
    expect(log).toEqual(["blur", "select child"]);
  });

  it("preserves picker arrow focus while selectedId is unchanged and follows a new external selection", () => {
    const onSelect = vi.fn();
    const view = render(<TreeView nodes={nodes} selectedId="root" selectionFollowsFocus={false} onSelect={onSelect} aria-label="Picker" />);
    const tree = screen.getByRole("tree", { name: "Picker" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    view.rerender(<TreeView nodes={[...nodes]} selectedId="root" selectionFollowsFocus={false} onSelect={onSelect} aria-label="Picker" />);
    expect(tree.getAttribute("aria-activedescendant")).toBe(screen.getByTestId("tree-row-child").id);
    expect(onSelect).not.toHaveBeenCalled();
    view.rerender(<TreeView nodes={nodes} selectedId="other" selectionFollowsFocus={false} onSelect={onSelect} aria-label="Picker" />);
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("other");
  });

  it("keeps the last keyboard destination mounted and visible in a windowed tree", () => {
    const height = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(56);
    try {
      const longTree = Array.from({ length: 100 }, (_, index) => ({
        id: `item-${index}`,
        label: `Item ${index}`,
        depth: index === 0 ? 0 : 1,
        hasChildren: index === 0,
        expanded: index === 0,
      }));
      const onSelect = vi.fn();
      render(
        <TreeView
          nodes={longTree}
          onSelect={onSelect}
          aria-label="Long Tree"
        />,
      );
      const tree = screen.getByRole("tree", { name: "Long Tree" });
      tree.focus();
      fireEvent.keyDown(tree, { key: "End" });
      expect(onSelect).toHaveBeenLastCalledWith("item-99");
      expect(
        document.getElementById(tree.getAttribute("aria-activedescendant")!),
      ).toBe(screen.getByRole("treeitem", { name: "Item 99" }));
      expect(tree.scrollTop).toBe(100 * TREE_ROW_HEIGHT - 56);
      expect(screen.getAllByRole("treeitem").length).toBeLessThan(15);
    } finally {
      height.mockRestore();
    }
  });

  it("never renders every row of a long tree, not even before its first measurement", () => {
    // A laid-out list: its first render precedes the measurement of its height.
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
    const rendered = new Set<string>();
    function Trailing({ id }: { id: string }) {
      rendered.add(id);
      return null;
    }
    try {
      render(
        <TreeView
          nodes={Array.from({ length: 500 }, (_, index) => ({
            id: `item-${index}`,
            label: `Item ${index}`,
            depth: 0,
            hasChildren: false,
            expanded: false,
            trailing: <Trailing id={`item-${index}`} />,
          }))}
          aria-label="Long Tree"
        />,
      );
      expect(screen.getAllByRole("treeitem").length).toBeLessThan(20);
      expect(rendered.size).toBeGreaterThan(0);
      expect(rendered.size).toBeLessThan(60);
      expect(rendered.has("item-499")).toBe(false);
    } finally {
      height.mockRestore();
    }
  });

  it("renders one window rather than every row while inside a hidden tab", () => {
    // jsdom has no layout; a hidden tab's view reports no visible box.
    Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
      configurable: true,
      value: () => false,
    });
    try {
      render(
        <TreeView
          nodes={Array.from({ length: 500 }, (_, index) => ({
            id: `item-${index}`,
            label: `Item ${index}`,
            depth: 0,
            hasChildren: false,
            expanded: false,
          }))}
          aria-label="Hidden Tree"
        />,
      );
      const rows = screen.getAllByRole("treeitem");
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThan(60);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).checkVisibility;
    }
  });

  it("keeps keyboard navigation available after clicking a disclosure", () => {
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onSelect={onSelect}
        onToggleExpanded={() => {}}
        data-testid="tree"
      />,
    );
    const disclosure = screen.getByRole("button", { name: "Collapse Root" });
    disclosure.focus();
    fireEvent.click(disclosure);
    expect(document.activeElement).toBe(screen.getByTestId("tree"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("child");
  });

  it("selects through a value preview while keeping trailing actions separate", () => {
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={[
          {
            ...nodes[1]!,
            preview: <span data-testid="preview">75</span>,
            trailing: <button type="button">Action</button>,
          },
        ]}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("treeitem", { name: "Child 75" })).toBeTruthy();
    const preview = screen.getByTestId("preview");
    dispatchPointerEvent(preview, "pointerdown");
    dispatchPointerEvent(preview, "pointerup");
    expect(onSelect).toHaveBeenLastCalledWith("child");
    onSelect.mockClear();
    const action = screen.getByRole("button", { name: "Action" });
    dispatchPointerEvent(action, "pointerdown");
    dispatchPointerEvent(action, "pointerup");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("navigates, selects and collapses from one keyboard focus target", () => {
    const onSelect = vi.fn();
    const onToggleExpanded = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onSelect={onSelect}
        onToggleExpanded={onToggleExpanded}
        data-testid="keyboard-tree"
      />,
    );
    const tree = screen.getByTestId("keyboard-tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(onSelect).toHaveBeenLastCalledWith("child");
    expect(tree.getAttribute("role")).toBe("tree");
    const active = document.getElementById(
      tree.getAttribute("aria-activedescendant") ?? "",
    );
    expect(active?.textContent).toContain("Child");
    expect(active?.getAttribute("aria-level")).toBe("2");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("root");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(onToggleExpanded).toHaveBeenLastCalledWith("root");
    fireEvent.keyDown(tree, { key: "End" });
    expect(onSelect).toHaveBeenLastCalledWith("other");
  });

  it("navigates the hierarchy, selects a range, and activates with the keyboard", () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const onToggleExpanded = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onSelect={onSelect}
        onActivate={onActivate}
        onToggleExpanded={onToggleExpanded}
      />,
    );
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("child");
    const child = screen.getByTestId("tree-row-child");
    expect(tree.getAttribute("aria-activedescendant")).toBe(child.id);
    expect(child.getAttribute("aria-level")).toBe("2");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("root");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(onToggleExpanded).toHaveBeenCalledWith("root");
    fireEvent.keyDown(tree, { key: "End", shiftKey: true });
    expect(onSelect).toHaveBeenLastCalledWith("other", { range: true });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(onActivate).toHaveBeenCalledWith("other");
    expect(document.activeElement).toBe(tree);
  });

  it("does not consume keys from trailing controls and survives removing the active row", () => {
    const onSelect = vi.fn();
    const rows = [
      { ...nodes[0]!, trailing: <button>Action</button> },
      nodes[2]!,
    ];
    const { rerender } = render(<TreeView aria-label="Tree" nodes={rows} onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Action" }), {
      key: "Enter",
    });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("tree"), { key: "End" });
    rerender(<TreeView aria-label="Tree" nodes={[rows[0]!]} onSelect={onSelect} />);
    expect(screen.getByRole("tree").getAttribute("aria-activedescendant")).toBe(
      screen.getByTestId("tree-row-root").id,
    );
  });

  it("classifies drop placement from the Y offset inside a row", () => {
    expect(treeDropPlacement(0)).toBe("before");
    expect(treeDropPlacement(7)).toBe("before");
    expect(treeDropPlacement(8)).toBe("into");
    expect(treeDropPlacement(14)).toBe("into");
    expect(treeDropPlacement(TREE_ROW_HEIGHT - 9)).toBe("into");
    expect(treeDropPlacement(TREE_ROW_HEIGHT - 8)).toBe("after");
    expect(treeDropPlacement(TREE_ROW_HEIGHT - 1)).toBe("after");
  });

  it("renders one row per visible node with disclosure state", () => {
    render(<TreeView aria-label="Tree" nodes={nodes} data-testid="tree" />);
    expect(
      screen.getByTestId("tree-row-root").getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      screen.getByTestId("tree-row-child").getAttribute("aria-expanded"),
    ).toBeNull();
    expect(
      screen.getByTestId("tree-row-child").getAttribute("data-depth"),
    ).toBe("1");
  });

  it("selects a row on tap", () => {
    const onSelect = vi.fn();
    render(<TreeView aria-label="Tree" nodes={nodes} onSelect={onSelect} data-testid="tree" />);
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
    expect(onSelect).toHaveBeenCalledWith("child");
    expect(onSelect.mock.calls[0]).toHaveLength(1);
  });

  it.each([
    ["ctrlKey", { additive: true }],
    ["metaKey", { additive: true }],
    ["shiftKey", { range: true }],
  ] as const)("selects with %s click as %o", (modifier, options) => {
    const onSelect = vi.fn();
    render(<TreeView aria-label="Tree" nodes={nodes} onSelect={onSelect} data-testid="tree" />);
    const row = screen.getByTestId("tree-row-other");
    const init = {
      pointerType: "mouse" as const,
      clientX: 10,
      clientY: 10,
      [modifier]: true,
    };
    dispatchPointerEvent(row, "pointerdown", init);
    dispatchPointerEvent(row, "pointerup", init);
    expect(onSelect).toHaveBeenCalledWith("other", options);
  });

  it("adds a row on a horizontal swipe of at least 44px", () => {
    const onSelect = vi.fn();
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onSelect={onSelect}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 50 });
    dispatchPointerEvent(row, "pointermove", {
      clientX: 10 + TREE_SWIPE_ADD_PX,
      clientY: 50,
    });
    dispatchPointerEvent(row, "pointerup", {
      clientX: 10 + TREE_SWIPE_ADD_PX,
      clientY: 50,
    });
    expect(onSelect).toHaveBeenCalledWith("child", { additive: true });
    expect(onReparent).not.toHaveBeenCalled();
  });

  it("range-selects from the current row to a two-finger tap", () => {
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        selectedId="root"
        onSelect={onSelect}
        data-testid="tree"
      />,
    );
    const first = screen.getByTestId("tree-row-root");
    const second = screen.getByTestId("tree-row-other");
    dispatchPointerEvent(first, "pointerdown", {
      pointerId: 1,
      clientX: 12,
      clientY: 10,
    });
    dispatchPointerEvent(second, "pointerdown", {
      pointerId: 2,
      clientX: 12,
      clientY: 60,
    });
    dispatchPointerEvent(second, "pointerup", {
      pointerId: 2,
      clientX: 12,
      clientY: 60,
    });
    dispatchPointerEvent(first, "pointerup", {
      pointerId: 1,
      clientX: 12,
      clientY: 10,
    });
    expect(onSelect).toHaveBeenCalledWith("other", { range: true });
  });

  it("highlights every id in selectedIds", () => {
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        selectedIds={["root", "other"]}
        data-testid="tree"
      />,
    );
    expect(
      screen.getByTestId("tree-row-root").getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.getByTestId("tree-row-child").getAttribute("aria-selected"),
    ).toBe("false");
    expect(
      screen.getByTestId("tree-row-other").getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("slices inclusive range ids between two visible rows", () => {
    expect(
      rangeSelectTreeIds(["root", "child", "other"], "root", "other"),
    ).toEqual(["root", "child", "other"]);
    expect(
      rangeSelectTreeIds(["root", "child", "other"], "other", "child"),
    ).toEqual(["child", "other"]);
  });

  it("toggles expansion from the disclosure control", () => {
    const onToggleExpanded = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onToggleExpanded={onToggleExpanded}
        data-testid="tree"
      />,
    );
    screen.getByTestId("tree-disclosure-root").click();
    expect(onToggleExpanded).toHaveBeenCalledWith("root");
    expect(screen.queryByTestId("tree-disclosure-child")).toBeNull();
  });

  it("expands a touch-sized disclosure without selecting its row", () => {
    const onSelect = vi.fn();
    const onToggleExpanded = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        rowHeight={44}
        onSelect={onSelect}
        onToggleExpanded={onToggleExpanded}
      />,
    );
    const disclosure = screen.getByTestId("tree-disclosure-root");
    dispatchPointerEvent(disclosure, "pointerdown", {
      clientX: 20,
      clientY: 20,
    });
    dispatchPointerEvent(disclosure, "pointerup", { clientX: 20, clientY: 20 });
    disclosure.click();
    expect(onToggleExpanded).toHaveBeenCalledWith("root");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("reparents when a row is held then dragged onto another row", () => {
    vi.useFakeTimers();
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree" nodes={nodes} onReparent={onReparent} data-testid="tree" />,
    );

    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 96 }) as DOMRect;

    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    act(() => {
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    dispatchPointerEvent(row, "pointermove", { clientX: 10, clientY: 70 });
    dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 70 });

    expect(onReparent).toHaveBeenCalledWith("child", "other", "into");
    vi.useRealTimers();
  });

  it("reparents with mouse click-drag", () => {
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );

    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;

    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 60,
      clientY: 70,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 60,
      clientY: 70,
    });

    expect(onReparent).toHaveBeenCalledWith("child", "other", "into");
  });

  it("keeps early touch movement scrollable", () => {
    vi.useFakeTimers();
    const onReparent = vi.fn();
    const onContextMenu = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        onContextMenu={onContextMenu}
        data-testid="tree"
      />,
    );

    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 96 }) as DOMRect;

    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    dispatchPointerEvent(row, "pointermove", { clientX: 10, clientY: 80 });
    expect(dispatchTouchMove(row, 10, 80).defaultPrevented).toBe(false);
    act(() => vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS));
    dispatchPointerEvent(row, "pointermove", { clientX: 10, clientY: 70 });
    expect(dispatchTouchMove(row, 10, 70).defaultPrevented).toBe(false);
    dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 80 });

    expect(onReparent).not.toHaveBeenCalled();
    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it("holds then drags touch rows without native scrolling or swipe-selection", () => {
    vi.useFakeTimers();
    const onReparent = vi.fn();
    const onSelect = vi.fn();
    const onContextMenu = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        onSelect={onSelect}
        onContextMenu={onContextMenu}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    act(() => vi.advanceTimersByTime(DRAG_ARM_MS));
    // The first tiny move must block panning before the drag crosses 8px.
    expect(dispatchTouchMove(row, 10, 42).defaultPrevented).toBe(true);
    dispatchPointerEvent(row, "pointermove", { clientX: 70, clientY: 70 });
    expect(dispatchTouchMove(row, 70, 70).defaultPrevented).toBe(true);
    act(() => vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS));
    dispatchPointerEvent(tree, "pointerup", { clientX: 70, clientY: 70 });
    expect(onReparent).toHaveBeenCalledWith("child", "other", "into");
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(dispatchTouchMove(row, 70, 75).defaultPrevented).toBe(false);
  });

  it("leaves scrollbar gestures outside rows free of drag and context menu handling", () => {
    vi.useFakeTimers();
    const onReparent = vi.fn();
    const onSelect = vi.fn();
    const onContextMenu = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        onSelect={onSelect}
        onContextMenu={onContextMenu}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    dispatchPointerEvent(tree, "pointerdown", {
      pointerType: "mouse",
      clientX: 199,
      clientY: 5,
    });
    dispatchPointerEvent(tree, "pointermove", {
      pointerType: "mouse",
      clientX: 199,
      clientY: 70,
    });
    dispatchPointerEvent(tree, "pointerup", {
      pointerType: "mouse",
      clientX: 199,
      clientY: 70,
    });
    dispatchPointerEvent(tree, "pointerdown", { clientX: 199, clientY: 5 });
    act(() => vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS));
    expect(dispatchTouchMove(tree, 199, 70).defaultPrevented).toBe(false);
    dispatchPointerEvent(tree, "pointerup", { clientX: 199, clientY: 70 });
    expect(onReparent).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onContextMenu).not.toHaveBeenCalled();
  });

  it.each(["scroll", "pointercancel", "blur", "unmount"] as const)(
    "cancels pending holds on %s",
    (reason) => {
      vi.useFakeTimers();
      const onReparent = vi.fn();
      const onContextMenu = vi.fn();
      const { unmount } = render(
        <TreeView aria-label="Tree"
          nodes={nodes}
          onReparent={onReparent}
          onContextMenu={onContextMenu}
          data-testid="tree"
        />,
      );
      const tree = screen.getByTestId("tree");
      const row = screen.getByTestId("tree-row-child");
      dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
      if (reason === "scroll")
        fireEvent.scroll(tree, { target: { scrollTop: 10 } });
      else if (reason === "pointercancel")
        dispatchPointerEvent(tree, "pointercancel");
      else if (reason === "blur") fireEvent(window, new Event("blur"));
      else unmount();
      act(() => vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS));
      expect(dispatchTouchMove(row, 10, 70).defaultPrevented).toBe(false);
      dispatchPointerEvent(tree, "pointerup", { clientX: 10, clientY: 70 });
      expect(onReparent).not.toHaveBeenCalled();
      expect(onContextMenu).not.toHaveBeenCalled();
    },
  );

  it("cancels an active touch drag when a second finger arrives", () => {
    vi.useFakeTimers();
    const onReparent = vi.fn();
    const onExternalDragEnd = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        onExternalDragEnd={onExternalDragEnd}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    act(() => vi.advanceTimersByTime(DRAG_ARM_MS));
    dispatchPointerEvent(tree, "pointermove", { clientX: 10, clientY: 70 });
    dispatchPointerEvent(row, "pointerdown", {
      pointerId: 2,
      isPrimary: false,
      clientX: 40,
      clientY: 40,
    });
    expect(dispatchTouchMove(row, 10, 70, 2).defaultPrevented).toBe(false);
    dispatchPointerEvent(tree, "pointerup", { clientX: 10, clientY: 70 });
    expect(onReparent).not.toHaveBeenCalled();
    expect(onExternalDragEnd).toHaveBeenCalledOnce();
  });

  it("does not capture the pointer on down when reparent uses hold so the list can scroll", () => {
    const capture = vi.fn();
    render(<TreeView aria-label="Tree" nodes={nodes} onReparent={() => {}} data-testid="tree" />);
    const tree = screen.getByTestId("tree");
    tree.setPointerCapture = capture;
    dispatchPointerEvent(screen.getByTestId("tree-row-child"), "pointerdown", {
      clientX: 10,
      clientY: 40,
      pointerId: 7,
    });
    expect(capture).not.toHaveBeenCalled();
  });

  it("captures the pointer after the reparent hold arms", () => {
    vi.useFakeTimers();
    const capture = vi.fn();
    render(<TreeView aria-label="Tree" nodes={nodes} onReparent={() => {}} data-testid="tree" />);
    const tree = screen.getByTestId("tree");
    tree.setPointerCapture = capture;
    dispatchPointerEvent(screen.getByTestId("tree-row-child"), "pointerdown", {
      clientX: 10,
      clientY: 40,
      pointerId: 7,
    });
    expect(capture).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    expect(capture).toHaveBeenCalledWith(7);
    vi.useRealTimers();
  });

  it("lets rows pan vertically instead of taking touch-action none", () => {
    render(<TreeView aria-label="Tree" nodes={nodes} data-testid="tree" />);
    expect(screen.getByTestId("tree-row-child").className).not.toContain(
      "touch-none",
    );
  });

  it("does not select a row on a short drag that is not a swipe-add", () => {
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onSelect={onSelect}
        onReparent={() => {}}
        data-testid="tree"
      />,
    );
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 50 });
    dispatchPointerEvent(row, "pointermove", { clientX: 20, clientY: 50 });
    dispatchPointerEvent(row, "pointerup", { clientX: 20, clientY: 50 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("opens the context menu on a stationary long press", () => {
    vi.useFakeTimers();
    const onContextMenu = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onContextMenu={onContextMenu}
        data-testid="tree"
      />,
    );
    const row = screen.getByTestId("tree-row-root");
    dispatchPointerEvent(row, "pointerdown", { clientX: 12, clientY: 20 });
    act(() => {
      vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS);
    });
    expect(onContextMenu).toHaveBeenCalledWith("root", 12, 20);
    vi.useRealTimers();
  });

  it("activates a row on double tap", () => {
    const onActivate = vi.fn();
    render(
      <TreeView aria-label="Tree" nodes={nodes} onActivate={onActivate} data-testid="tree" />,
    );
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
    expect(onActivate).toHaveBeenCalledWith("child");
  });

  it("counts a second tap within the Double-Tap Time, not a fixed one", () => {
    vi.useFakeTimers();
    setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: 800 });
    try {
      const onActivate = vi.fn();
      render(<TreeView aria-label="Tree" nodes={nodes} onActivate={onActivate} />);
      const row = screen.getByTestId("tree-row-child");
      const tap = () => {
        dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
        dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
      };
      tap();
      vi.advanceTimersByTime(600);
      tap();
      expect(onActivate).toHaveBeenCalledWith("child");
    } finally {
      setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: DOUBLE_TAP_MS });
    }
  });

  it("renames a renamable row from a label double tap and commits on Enter", () => {
    const onActivate = vi.fn();
    const onRenameRequest = vi.fn();
    const onRenameDone = vi.fn();
    const rows = nodes.map((node) => node.id === "child" ? { ...node, renamable: true } : node);
    const { rerender } = render(
      <TreeView aria-label="Tree" nodes={rows} onActivate={onActivate} onRenameRequest={onRenameRequest} onRenameDone={onRenameDone} />,
    );
    const label = screen.getByText("Child");
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointerEvent(label, "pointerdown", { clientX: 10, clientY: 10 });
      dispatchPointerEvent(label, "pointerup", { clientX: 10, clientY: 10 });
    }
    expect(onRenameRequest).toHaveBeenCalledWith("child");
    expect(onActivate).not.toHaveBeenCalled();
    const row = screen.getByTestId("tree-row-child");
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
      dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
    }
    expect(onActivate).toHaveBeenCalledWith("child");
    rerender(
      <TreeView aria-label="Tree" nodes={rows} renamingId="child" onActivate={onActivate} onRenameRequest={onRenameRequest} onRenameDone={onRenameDone} />,
    );
    const input = screen.getByRole("textbox", { name: "Rename Child" }) as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Child".length]);
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameDone).toHaveBeenCalledWith("child", "Renamed");
  });

  it("edits only the rename value and keeps the bracketed suffix outside the input", () => {
    const onRenameDone = vi.fn();
    const rows = [{ id: "mesh", label: "Mesh (mannequin)", depth: 0, hasChildren: false, expanded: false, renamable: true, renameValue: "Mesh", renameSuffix: "(mannequin)" }];
    render(<TreeView aria-label="Tree" nodes={rows} renamingId="mesh" onRenameDone={onRenameDone} />);
    const input = screen.getByRole("textbox", { name: "Rename Mesh (mannequin)" }) as HTMLInputElement;
    expect(input.value).toBe("Mesh");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Mesh".length]);
    expect(screen.getByText("(mannequin)")).toBeTruthy();
    fireEvent.change(input, { target: { value: "MyCustomNamedComponent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameDone).toHaveBeenCalledWith("mesh", "MyCustomNamedComponent");
  });

  it("draws only the muted parts of a label muted, as one text and one name", () => {
    const row = { depth: 0, hasChildren: false, expanded: false };
    render(<TreeView aria-label="Tree" selectedId="arm" nodes={[
      { ...row, id: "arm", label: "Arm 2 (Mesh) (arm-2)", tone: "warning", labelParts: [{ text: "Arm 2" }, { text: "(Mesh)", muted: true }, { text: "(arm-2)", muted: true }] },
      { ...row, id: "plain", label: "Wall (Mesh)" },
    ]} />);
    const arm = screen.getByRole("treeitem", { name: "Arm 2 (Mesh) (arm-2)", selected: true });
    expect(arm.textContent).toBe("Arm 2 (Mesh) (arm-2)");
    expect([...arm.querySelectorAll(".text-muted-foreground")].map((part) => part.textContent)).toEqual(["(Mesh)", "(arm-2)"]);
    const plain = screen.getByRole("treeitem", { name: "Wall (Mesh)" });
    expect(screen.getByText("Wall (Mesh)").childElementCount).toBe(0);
    expect(plain.querySelector(".text-muted-foreground")).toBeNull();
  });

  it("renames a label in parts by its name, from a double-click on any part", () => {
    const onRenameRequest = vi.fn();
    const onRenameDone = vi.fn();
    const rows = [{ id: "wall", label: "Wall (Mesh)", labelParts: [{ text: "Wall" }, { text: "(Mesh)", muted: true }], depth: 0, hasChildren: false, expanded: false, renamable: true, renameValue: "Wall", renameSuffix: "(Mesh)" }];
    const { rerender } = render(<TreeView aria-label="Tree" nodes={rows} onRenameRequest={onRenameRequest} />);
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointerEvent(screen.getByText("(Mesh)"), "pointerdown", { clientX: 10, clientY: 10 });
      dispatchPointerEvent(screen.getByText("(Mesh)"), "pointerup", { clientX: 10, clientY: 10 });
    }
    expect(onRenameRequest).toHaveBeenCalledWith("wall");
    rerender(<TreeView aria-label="Tree" nodes={rows} renamingId="wall" onRenameDone={onRenameDone} />);
    const input = screen.getByRole("textbox", { name: "Rename Wall (Mesh)" }) as HTMLInputElement;
    expect(input.value).toBe("Wall");
    expect(screen.getAllByText("(Mesh)")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "Gate" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameDone).toHaveBeenCalledWith("wall", "Gate");
  });

  it("renders an empty label with no nodes", () => {
    render(<TreeView aria-label="Tree" nodes={[]} emptyLabel="No actors" data-testid="tree" />);
    expect(screen.getByText("No actors")).toBeTruthy();
  });

  it("does not start a reparent from trailing controls", () => {
    const onReparent = vi.fn();
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={[
          {
            ...nodes[2]!,
            trailing: (
              <button type="button" data-testid="row-menu">
                …
              </button>
            ),
          },
        ]}
        onReparent={onReparent}
        onSelect={onSelect}
        data-testid="tree"
      />,
    );
    const menu = screen.getByTestId("row-menu");
    dispatchPointerEvent(menu, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointerEvent(menu, "pointermove", { clientX: 10, clientY: 40 });
    dispatchPointerEvent(menu, "pointerup", { clientX: 10, clientY: 40 });
    expect(onReparent).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps the click of a tap on a row from the trailing control its selection shows under the finger", () => {
    const onMenu = vi.fn();
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={[{ ...nodes[2]!, trailing: <button type="button" data-testid="row-menu" onMouseDown={onMenu} onClick={onMenu}>…</button> }]}
        onSelect={onSelect}
        data-testid="tree"
      />,
    );
    const row = screen.getByTestId(`tree-row-${nodes[2]!.id}`);
    const menu = screen.getByTestId("row-menu");
    const tap = (target: Element) => {
      dispatchPointerEvent(target, "pointerdown", { pointerType: "touch", clientX: 10, clientY: 10 });
      dispatchPointerEvent(target, "pointerup", { pointerType: "touch", clientX: 10, clientY: 10 });
      // The browser finds what lies under the finger again for these.
      fireEvent.mouseDown(menu, { detail: 1 });
      fireEvent.click(menu, { detail: 1 });
    };
    tap(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onMenu).not.toHaveBeenCalled();
    fireEvent.click(menu, { detail: 0 });
    expect(onMenu).toHaveBeenCalledTimes(1);
    tap(menu);
    expect(onMenu).toHaveBeenCalledTimes(3);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("drops a row onto a client point with mouse after 8px without reparent", () => {
    const onExternalDrop = vi.fn();
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        onSelect={onSelect}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    expect(onExternalDrop).toHaveBeenCalledWith("child", 260, 180);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("drags a row out at once when touch leaves the list sideways, and only with dragOutSideways", () => {
    const onExternalDrop = vi.fn();
    const onExternalDragMove = vi.fn();
    const renderTree = (dragOutSideways: boolean) => {
      cleanup();
      render(
        <TreeView aria-label="Tree"
          nodes={nodes}
          onExternalDrop={onExternalDrop}
          onExternalDragMove={onExternalDragMove}
          dragOutSideways={dragOutSideways}
          data-testid="tree"
        />,
      );
      const tree = screen.getByTestId("tree");
      tree.getBoundingClientRect = () =>
        ({ top: 0, left: 0, right: 200, bottom: 84, width: 200, height: 84 }) as DOMRect;
      return { tree, row: screen.getByTestId("tree-row-child") };
    };

    let { tree, row } = renderTree(true);
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    expect(dispatchTouchMove(tree, 40, 44).defaultPrevented).toBe(true);
    dispatchPointerEvent(row, "pointermove", { clientX: 260, clientY: 50 });
    expect(onExternalDragMove).toHaveBeenCalledWith("child", 260, 50);
    dispatchPointerEvent(row, "pointerup", { clientX: 260, clientY: 50 });
    expect(onExternalDrop).toHaveBeenCalledWith("child", 260, 50);

    // A vertical move scrolls: native panning stays and nothing drags.
    onExternalDrop.mockClear();
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    expect(dispatchTouchMove(tree, 12, 70).defaultPrevented).toBe(false);
    dispatchPointerEvent(row, "pointermove", { clientX: 12, clientY: 120 });
    dispatchPointerEvent(row, "pointerup", { clientX: 12, clientY: 120 });
    expect(onExternalDrop).not.toHaveBeenCalled();

    // Without the option, touch still needs the hold.
    ({ tree, row } = renderTree(false));
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    expect(dispatchTouchMove(tree, 40, 44).defaultPrevented).toBe(false);
    dispatchPointerEvent(row, "pointermove", { clientX: 260, clientY: 50 });
    dispatchPointerEvent(row, "pointerup", { clientX: 260, clientY: 50 });
    expect(onExternalDrop).not.toHaveBeenCalled();
  });

  it("does not drag a row marked draggable false", () => {
    const onExternalDrop = vi.fn();
    const onExternalDragMove = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes.map((node) =>
          node.id === "child" ? { ...node, draggable: false } : node,
        )}
        onExternalDrop={onExternalDrop}
        onExternalDragMove={onExternalDragMove}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    expect(onExternalDragMove).not.toHaveBeenCalled();
    expect(onExternalDrop).not.toHaveBeenCalled();
  });

  it("still external-drops after a horizontal move that would swipe-add", () => {
    const onExternalDrop = vi.fn();
    const onSelect = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        onSelect={onSelect}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 10 + TREE_SWIPE_ADD_PX,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    expect(onExternalDrop).toHaveBeenCalledWith("child", 260, 180);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not external-drop a touch drag until the hold arms", () => {
    vi.useFakeTimers();
    const onExternalDrop = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    dispatchPointerEvent(row, "pointermove", { clientX: 260, clientY: 180 });
    dispatchPointerEvent(row, "pointerup", { clientX: 260, clientY: 180 });
    expect(onExternalDrop).not.toHaveBeenCalled();

    dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 40 });
    act(() => {
      vi.advanceTimersByTime(DRAG_ARM_MS);
    });
    dispatchPointerEvent(row, "pointermove", { clientX: 260, clientY: 180 });
    dispatchPointerEvent(row, "pointerup", { clientX: 260, clientY: 180 });
    expect(onExternalDrop).toHaveBeenCalledWith("child", 260, 180);
    vi.useRealTimers();
  });

  it("does not external-drop when the pointer is released inside the tree", () => {
    const onExternalDrop = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 20,
      clientY: 70,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 20,
      clientY: 70,
    });
    expect(onExternalDrop).not.toHaveBeenCalled();
  });

  it("external-drops outside the tree even when onReparent is also set", () => {
    const onExternalDrop = vi.fn();
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    expect(onExternalDrop).toHaveBeenCalledWith("child", 260, 180);
    expect(onReparent).not.toHaveBeenCalled();
  });

  it.each([
    ["above", 10, 60],
    ["below", 10, 240],
    ["beside", 260, 110],
  ])("drops nothing when a row is released %s the tree", (_side, clientX, clientY) => {
    const onReparent = vi.fn();
    render(<TreeView aria-label="Tree" nodes={nodes} onReparent={onReparent} data-testid="tree" />);
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 100, left: 0, right: 200, bottom: 184, width: 200, height: 84 }) as DOMRect;
    // Scrolled rows continue above the box, so a point over the header still lines up with one.
    tree.scrollTop = 50;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", { pointerType: "mouse", clientX: 10, clientY: 140 });
    act(() => dispatchPointerEvent(row, "pointermove", { pointerType: "mouse", clientX: 10, clientY: 115 }));
    expect(tree.querySelector("[data-drop-target], [data-drop-before], [data-drop-after]")).not.toBeNull();
    act(() => dispatchPointerEvent(row, "pointermove", { pointerType: "mouse", clientX, clientY }));
    expect(tree.querySelector("[data-drop-target], [data-drop-before], [data-drop-after]")).toBeNull();
    dispatchPointerEvent(row, "pointerup", { pointerType: "mouse", clientX, clientY });
    expect(onReparent).not.toHaveBeenCalled();
  });

  it("still reparents when both callbacks are set and the pointer stays inside", () => {
    const onExternalDrop = vi.fn();
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={onExternalDrop}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 70,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 70,
    });
    expect(onReparent).toHaveBeenCalledWith("child", "other", "into");
    expect(onExternalDrop).not.toHaveBeenCalled();
  });

  it("shows a before-line on the hovered row without outlining it or the row above", () => {
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={() => {}}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    act(() => {
      dispatchPointerEvent(tree, "pointermove", {
        pointerType: "mouse",
        clientX: 10,
        clientY: 58,
      });
    });

    const other = screen.getByTestId("tree-row-other");
    const child = screen.getByTestId("tree-row-child");
    expect(other.getAttribute("data-drop-before")).toBe("true");
    expect(other.getAttribute("data-drop-target")).toBeNull();
    expect(other.getAttribute("data-drop-after")).toBeNull();
    expect(child.getAttribute("data-drop-target")).toBeNull();
    expect(child.getAttribute("data-drop-before")).toBeNull();
    expect(screen.getByTestId("tree-drop-before-other")).toBeTruthy();
    expect(other.className).not.toContain("outline-ring");
  });

  it("shows an after-line on the hovered row without outlining the next row", () => {
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={() => {}}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    act(() => {
      dispatchPointerEvent(tree, "pointermove", {
        pointerType: "mouse",
        clientX: 10,
        clientY: 27,
      });
    });

    const root = screen.getByTestId("tree-row-root");
    const child = screen.getByTestId("tree-row-child");
    expect(root.getAttribute("data-drop-after")).toBe("true");
    expect(root.getAttribute("data-drop-target")).toBeNull();
    expect(child.getAttribute("data-drop-before")).toBeNull();
    expect(child.getAttribute("data-drop-target")).toBeNull();
    expect(screen.getByTestId("tree-drop-after-root")).toBeTruthy();
    expect(root.className).not.toContain("outline-ring");
  });

  it("reparents before a row when released in the top edge band", () => {
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 58,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 58,
    });
    expect(onReparent).toHaveBeenCalledWith("child", "other", "before");
  });

  it("reparents after a row when released in the bottom edge band", () => {
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 27,
    });
    dispatchPointerEvent(row, "pointerup", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 27,
    });
    expect(onReparent).toHaveBeenCalledWith("child", "root", "after");
  });

  it("reports external drag move outside the tree when onReparent is also set", () => {
    const onExternalDragMove = vi.fn();
    const onReparent = vi.fn();
    render(
      <TreeView aria-label="Tree"
        nodes={nodes}
        onExternalDrop={() => {}}
        onExternalDragMove={onExternalDragMove}
        onReparent={onReparent}
        data-testid="tree"
      />,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 84,
        width: 200,
        height: 84,
      }) as DOMRect;
    const row = screen.getByTestId("tree-row-child");
    dispatchPointerEvent(row, "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    dispatchPointerEvent(row, "pointermove", {
      pointerType: "mouse",
      clientX: 260,
      clientY: 180,
    });
    expect(onExternalDragMove).toHaveBeenCalledWith("child", 260, 180);
    expect(
      screen.getByTestId("tree-row-other").getAttribute("data-drop-target"),
    ).toBeNull();
  });

  it("re-renders on scroll only when the mounted rows change", () => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
    try {
      const items = Array.from({ length: 100 }, (_, index) => ({
        id: `item-${index}`, label: `Item ${index}`, depth: 0, hasChildren: false, expanded: false,
      }));
      let commits = 0;
      render(
        <Profiler id="tree" onRender={() => { commits += 1; }}>
          <TreeView aria-label="Tree" nodes={items} data-testid="tree" />
        </Profiler>,
      );
      const tree = screen.getByTestId("tree");
      const mounted = () =>
        screen.getAllByRole("treeitem").map((row) => Number(row.textContent?.replace("Item ", "")));
      const range = (first: number, last: number) =>
        Array.from({ length: last - first + 1 }, (_, index) => first + index);
      const scrollTo = (top: number) => fireEvent.scroll(tree, { target: { scrollTop: top } });
      // Ten 28px rows fill the viewport, plus four overscan rows.
      expect(mounted()).toEqual(range(0, 13));
      scrollTo(30);
      expect(mounted()).toEqual(range(0, 15));
      // React may render once more after a commit to confirm an unchanged
      // state; later unchanged updates skip rendering.
      scrollTo(33);
      const settled = commits;
      // Scrolls inside the second row keep the same rows mounted.
      for (const top of [35, 40, 45, 50, 55]) scrollTo(top);
      expect(commits).toBe(settled);
      expect(mounted()).toEqual(range(0, 15));
      scrollTo(200);
      expect(commits).toBe(settled + 1);
      // The keyboard's active row (the first) stays mounted.
      expect(mounted()).toEqual([0, ...range(3, 21)]);
    } finally {
      height.mockRestore();
    }
  });

  it("re-renders during a reparent drag only when the drop hint changes", () => {
    let commits = 0;
    render(
      <Profiler id="tree" onRender={() => { commits += 1; }}>
        <TreeView aria-label="Tree" nodes={nodes} onReparent={() => {}} data-testid="tree" />
      </Profiler>,
    );
    const tree = screen.getByTestId("tree");
    tree.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 200, bottom: 84 }) as DOMRect;
    const moveTo = (clientY: number) =>
      act(() => {
        dispatchPointerEvent(tree, "pointermove", { pointerType: "mouse", clientX: 10, clientY });
      });
    dispatchPointerEvent(screen.getByTestId("tree-row-child"), "pointerdown", {
      pointerType: "mouse",
      clientX: 10,
      clientY: 40,
    });
    // The middle of Other (rows are 28px from 0): nest into it.
    moveTo(66);
    expect(screen.getByTestId("tree-row-other").getAttribute("data-drop-target")).toBe("true");
    // React may render once more after a commit to confirm an unchanged
    // state; later unchanged updates skip rendering.
    moveTo(67);
    const settled = commits;
    for (const clientY of [68, 70, 72, 74]) moveTo(clientY);
    expect(commits).toBe(settled);
    // Its bottom edge band: drop after it.
    moveTo(80);
    expect(commits).toBe(settled + 1);
    expect(screen.getByTestId("tree-row-other").getAttribute("data-drop-after")).toBe("true");
  });

  it("opens a tree row's context menu with the Menu key and Shift+F10", () => {
    const onContextMenu = vi.fn();
    const row = (id: string) => ({ id, label: id, depth: 0, hasChildren: false, expanded: false });
    render(<TreeView aria-label="Actors" nodes={[row("a"), row("b")]} selectedId="b" onSelect={vi.fn()} onContextMenu={onContextMenu} />);
    const tree = screen.getByRole("tree", { name: "Actors" });
    expect(fireEvent.keyDown(tree, { key: "F10" })).toBe(true);
    // Handled keys keep the browser from asking the tree itself for a menu.
    expect(fireEvent.keyDown(tree, { key: "F10", shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(tree, { key: "ContextMenu" })).toBe(false);
    expect(onContextMenu.mock.calls.map(([id]) => id)).toEqual(["b", "b"]);
  });
});
