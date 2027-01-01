import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DocumentationContext,
  KEY_SEQUENCE_TIMEOUT_MS,
  type DocumentationHost,
  type DocumentationTarget,
  type OpenDocumentationOptions,
} from "@haptic/editor-kit";
import { GraphEditor, type GraphPasteElements, type GraphPasteResult } from "./graph-editor";
import { createGraphClipboard } from "./graph-clipboard";
import { useGraphEditorContext, type GraphEditorContextValue } from "./graph-editor-context";
import { DEFAULT_GRAPH_KEYBINDS, forgetLastUsedGraph, GraphKeybindsContext } from "./graph-keybinds";
import { GraphInteractionSettingsContext } from "./graph-interaction-settings";
import type { GraphDocument, SerializedPin } from "./graph-types";
import { estimateGraphNodeSize } from "./graph-virtualize";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/**
 * jsdom has no PointerEvent: a MouseEvent with the pointer fields defined, as
 * the editor-kit test helper builds it (this package's rootDir cannot import it).
 */
function dispatchTouchDown(target: Element, clientX: number, clientY: number): void {
  const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  Object.defineProperty(event, "isPrimary", { value: true });
  target.dispatchEvent(event);
}

const execIn: SerializedPin = { id: "execIn", name: "exec", kind: "exec", direction: "in", type: { kind: "exec" } };
const execOut: SerializedPin = { id: "execOut", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } };
const logPins = [execIn, execOut];

function logNode(id: string, x: number, data: Record<string, unknown> = {}) {
  return { id, type: "debug.log", position: { x, y: 0 }, data: { __pins: logPins, ...data } };
}

/** log-a -> log-b and log-a -> log-c, plus an unwired log-d. */
function wiredGraph(): GraphDocument {
  return {
    nodes: [logNode("log-a", 0), logNode("log-b", 280), logNode("log-c", 560), logNode("log-d", 840)],
    edges: [
      { id: "e:log-a:execOut:log-b:execIn", source: "log-a", target: "log-b", sourceHandle: "execOut", targetHandle: "execIn" },
      { id: "e:log-a:execOut:log-c:execIn", source: "log-a", target: "log-c", sourceHandle: "execOut", targetHandle: "execIn" },
    ],
  };
}

function nodeEl(container: HTMLElement, id: string): HTMLElement {
  return container.querySelector(`.react-flow__node[data-id="${id}"]`)!;
}

/** The node's own chrome, inside the element that carries the menu gesture. */
function nodeBody(container: HTMLElement, id: string): HTMLElement {
  return container.querySelector(`.react-flow__node[data-id="${id}"] [data-node-role]`)!;
}

function selectedIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll(".react-flow__node.selected")].map((node) => node.getAttribute("data-id")!);
}

function selectNodes(container: HTMLElement, ...ids: string[]) {
  fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
  for (const id of ids) fireEvent.click(nodeEl(container, id));
  fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
}

const lastGraph = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls.at(-1)?.[0] as GraphDocument;
const ctrl = (letter: string) => ({ key: letter.toLowerCase(), code: `Key${letter}`, ctrlKey: true });
const key = (name: string) => ({ key: name, code: name });

/**
 * Presses and releases a key; true when the browser's own action for it still
 * runs. The release matters: React Flow tracks held keys for Ctrl-click.
 */
function browserKeepsKey(init: KeyboardEventInit, target: Element = document.body): boolean {
  const kept = fireEvent.keyDown(target, init);
  fireEvent.keyUp(target, init);
  return kept;
}

function engage() {
  fireEvent.pointerDown(screen.getByTestId("graph-editor"));
}

describe("Reset Graph Zoom key", () => {
  const resetKey = { key: ")", code: "Digit0", shiftKey: true };
  const viewportScale = (container: HTMLElement) =>
    (container.querySelector(".react-flow__viewport") as HTMLElement).style.transform.match(/scale\(([^)]+)\)/)?.[1];

  it("returns the engaged graph to 100%, read-only too, and follows a rebound key", () => {
    const view = render(<GraphEditor initialGraph={wiredGraph()} sessionViewport={{ x: 0, y: 0, zoom: 0.5 }} readOnly />);
    expect(viewportScale(view.container)).toBe("0.5");
    // Nothing engaged: the key belongs to no graph.
    expect(browserKeepsKey(resetKey)).toBe(true);
    expect(viewportScale(view.container)).toBe("0.5");
    engage();
    expect(browserKeepsKey(resetKey)).toBe(false);
    expect(viewportScale(view.container)).toBe("1");
    view.unmount();

    const rebound = render(
      <GraphKeybindsContext.Provider value={{ ...DEFAULT_GRAPH_KEYBINDS, resetZoom: ["Alt+0"] }}>
        <GraphEditor initialGraph={wiredGraph()} sessionViewport={{ x: 0, y: 0, zoom: 1.25 }} />
      </GraphKeybindsContext.Provider>,
    );
    engage();
    expect(browserKeepsKey(resetKey)).toBe(true);
    expect(viewportScale(rebound.container)).toBe("1.25");
    expect(browserKeepsKey({ key: "º", code: "Digit0", altKey: true })).toBe(false);
    expect(viewportScale(rebound.container)).toBe("1");
  });
});

describe("Open Documentation for Selection key", () => {
  it("opens the first selected node's page, and claims the key with nothing to open", () => {
    const opened: Array<{ target: DocumentationTarget; options?: OpenDocumentationOptions }> = [];
    const docs: DocumentationHost = {
      canOpen: (target) => target.kind === "node" && target.nodeId === "debug.log",
      open: (target, options) => opened.push({ target, options }),
      gesture: () => null,
      selectionKey: (event) => (event.key === "F1" ? { newTab: event.shiftKey } : null),
      nodeSummary: () => undefined,
      pinDescription: () => undefined,
    };
    const { container } = render(
      <DocumentationContext.Provider value={docs}>
        <GraphEditor initialGraph={wiredGraph()} documentation={{ graph: "script" }} />
      </DocumentationContext.Provider>,
    );
    engage();
    expect(browserKeepsKey(key("F1"))).toBe(false);
    expect(opened).toEqual([]);
    selectNodes(container, "log-c", "log-b");
    expect(browserKeepsKey({ ...key("F1"), shiftKey: true })).toBe(false);
    expect(opened).toEqual([{ target: { kind: "node", graph: "script", nodeId: "debug.log" }, options: { newTab: true } }]);
    expect(browserKeepsKey(key("F2"))).toBe(true);
  });
});

describe("graph keyboard shortcuts", () => {
  it("deletes the selected nodes and wires with Delete, like Backspace", () => {
    for (const name of ["Delete", "Backspace"]) {
      const onChange = vi.fn();
      const { container, unmount } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
      engage();
      fireEvent.click(nodeEl(container, "log-b"));
      expect(browserKeepsKey(key(name))).toBe(false);
      expect(lastGraph(onChange).nodes.map((node) => node.id)).toEqual(["log-a", "log-c", "log-d"]);
      expect(lastGraph(onChange).edges.map((edge) => edge.target)).toEqual(["log-c"]);
      unmount();
    }
  });

  it("keeps the graph engaged when the host re-renders after a click", () => {
    const first = vi.fn();
    const second = vi.fn();
    const graph = wiredGraph();
    const { container, rerender } = render(<GraphEditor initialGraph={graph} onChange={first} />);
    engage();
    fireEvent.click(nodeEl(container, "log-d"));
    // The host re-renders on every selection change with a fresh onChange.
    rerender(<GraphEditor initialGraph={graph} onChange={second} />);
    browserKeepsKey(key("Delete"));
    expect(first).not.toHaveBeenCalled();
    expect(lastGraph(second).nodes.map((node) => node.id)).toEqual(["log-a", "log-b", "log-c"]);
  });

  it("copies, pastes and duplicates with Mod+C, Mod+V and Mod+D", () => {
    const onChange = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
      engage();
      // Nothing to paste yet: the browser keeps Mod+V.
      expect(browserKeepsKey(ctrl("V"))).toBe(true);
      selectNodes(container, "log-a", "log-b");
      expect(browserKeepsKey(ctrl("C"))).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
      expect(browserKeepsKey(ctrl("V"))).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
      const pasted = lastGraph(onChange);
      expect(pasted.nodes).toHaveLength(6);
      expect(pasted.nodes.slice(4).map((node) => node.position)).toEqual([
        { x: 40, y: 40 },
        { x: 320, y: 40 },
      ]);
      // The copied pair keeps the wire between them and nothing else.
      expect(pasted.edges).toHaveLength(3);
    } finally {
      now.mockRestore();
    }
  });

  it("duplicates the selection as one change and leaves the clipboard alone", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    engage();
    selectNodes(container, "log-a", "log-b");
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastGraph(onChange).nodes).toHaveLength(6);
    expect(lastGraph(onChange).edges).toHaveLength(3);
    // The copies are the selection now; the clipboard is still empty.
    expect(selectedIds(container)).toHaveLength(2);
    expect(selectedIds(container).every((id) => id.includes("-copy-"))).toBe(true);
    expect(browserKeepsKey(ctrl("V"))).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps a multi-selection a host echoes back as its selected node", () => {
    const onChange = vi.fn();
    const graph = wiredGraph();
    function EchoHost() {
      const [selected, setSelected] = useState<string | undefined>();
      return (
        <GraphEditor
          initialGraph={graph}
          selectedNodeId={selected}
          onSelectionChange={(ids) => setSelected(ids[0])}
          onChange={onChange}
        />
      );
    }
    const { container } = render(<EchoHost />);
    engage();
    selectNodes(container, "log-c", "log-b");
    expect(selectedIds(container).sort()).toEqual(["log-b", "log-c"]);
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(lastGraph(onChange).nodes).toHaveLength(6);
    expect(selectedIds(container)).toHaveLength(2);
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(lastGraph(onChange).nodes).toHaveLength(8);
  });

  it("gives each copy its own nested data", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [logNode("log-a", 0, { defaults: { value: { x: 1 } } })],
      edges: [],
    };
    const { container } = render(<GraphEditor initialGraph={graph} onChange={onChange} />);
    engage();
    selectNodes(container, "log-a");
    browserKeepsKey(ctrl("C"));
    browserKeepsKey(ctrl("V"));
    browserKeepsKey(ctrl("V"));
    const [original, first, second] = lastGraph(onChange).nodes;
    const valueOf = (node: typeof original) => (node!.data.defaults as { value: { x: number } }).value;
    expect(valueOf(first)).toEqual({ x: 1 });
    valueOf(first).x = 2;
    expect(valueOf(original)).toEqual({ x: 1 });
    expect(valueOf(second)).toEqual({ x: 1 });
  });

  it("claims Mod+D while engaged even with nothing to duplicate", () => {
    const onChange = vi.fn();
    render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    expect(browserKeepsKey(ctrl("D"))).toBe(true);
    engage();
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("never copies or deletes protected nodes", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [logNode("input", 0, { __protected: true }), logNode("log-a", 280)],
      edges: [],
    };
    const { container } = render(<GraphEditor initialGraph={graph} onChange={onChange} />);
    engage();
    fireEvent.click(nodeEl(container, "input"));
    browserKeepsKey(ctrl("D"));
    browserKeepsKey(key("Delete"));
    expect(browserKeepsKey(ctrl("C"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores keys typed into fields, menus and other dialogs, and a graph nothing engaged", () => {
    const onChange = vi.fn();
    const { container } = render(
      <>
        <GraphEditor initialGraph={wiredGraph()} onChange={onChange} />
        <input aria-label="Other field" />
        <div role="menu">
          <button type="button">Menu entry</button>
        </div>
        <div role="dialog">
          <button type="button">Dialog entry</button>
        </div>
      </>,
    );
    fireEvent.click(nodeEl(container, "log-b"));
    expect(browserKeepsKey(key("Delete"))).toBe(true);
    engage();
    for (const target of [
      screen.getByLabelText("Other field"),
      screen.getByRole("button", { name: "Menu entry" }),
      screen.getByRole("button", { name: "Dialog entry" }),
    ]) {
      expect(browserKeepsKey(key("Delete"), target)).toBe(true);
      expect(browserKeepsKey(ctrl("D"), target)).toBe(true);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([false, true])("selects every node with Select All, and leaves the key to a text field (read-only %s)", async (readOnly) => {
    const onSelectionChange = vi.fn();
    const { container } = render(<><input aria-label="Other field" /><GraphEditor initialGraph={wiredGraph()} readOnly={readOnly} onSelectionChange={onSelectionChange} /></>);
    expect(browserKeepsKey(ctrl("A"))).toBe(true);
    engage();
    fireEvent.click(nodeEl(container, "log-a"));
    await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(["log-a"]));
    expect(browserKeepsKey(ctrl("A"), screen.getByLabelText("Other field"))).toBe(true);
    expect(browserKeepsKey(ctrl("A"))).toBe(false);
    await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith(wiredGraph().nodes.map((node) => node.id)));
  });

  it("follows the editor's keybinds and the host's opt-outs", () => {
    const onChange = vi.fn();
    const keybinds = { ...DEFAULT_GRAPH_KEYBINDS, duplicate: ["Alt+D"], delete: ["Mod+Backspace"] };
    const view = (extra: Partial<Parameters<typeof GraphEditor>[0]> = {}) => (
      <GraphKeybindsContext.Provider value={keybinds}>
        <GraphEditor initialGraph={wiredGraph()} onChange={onChange} {...extra} />
      </GraphKeybindsContext.Provider>
    );
    const { container, rerender } = render(view());
    engage();
    fireEvent.click(nodeEl(container, "log-d"));
    expect(browserKeepsKey(ctrl("D"))).toBe(true);
    expect(browserKeepsKey(key("Delete"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(browserKeepsKey({ key: "d", code: "KeyD", altKey: true })).toBe(false);
    expect(lastGraph(onChange).nodes).toHaveLength(5);
    expect(browserKeepsKey({ key: "Backspace", code: "Backspace", ctrlKey: true })).toBe(false);

    // A host without the toolbar's Copy and Paste has no keys for them either.
    onChange.mockClear();
    rerender(view({ hiddenToolbarActions: ["copy", "paste"] }));
    engage();
    fireEvent.click(nodeEl(container, "log-a"));
    expect(browserKeepsKey({ key: "d", code: "KeyD", altKey: true })).toBe(true);
    expect(browserKeepsKey(ctrl("C"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();

    // Unless it runs Duplicate itself; what it leaves unhandled the graph runs.
    const onSelectionCommand = vi.fn((command: string) => command === "duplicate");
    rerender(view({ hiddenToolbarActions: ["copy", "paste"], onSelectionCommand }));
    expect(browserKeepsKey({ key: "d", code: "KeyD", altKey: true })).toBe(false);
    expect(onSelectionCommand).toHaveBeenLastCalledWith("duplicate", ["log-a"]);
    expect(onChange).not.toHaveBeenCalled();
    expect(browserKeepsKey({ key: "Backspace", code: "Backspace", ctrlKey: true })).toBe(false);
    expect(onSelectionCommand).toHaveBeenLastCalledWith("delete", ["log-a"]);
    expect(lastGraph(onChange).nodes.map((node) => node.id)).not.toContain("log-a");
  });
});

describe("two-step and held graph keys", () => {
  const cut = { key: "x", code: "KeyX", altKey: true };
  const twoSteps = { ...DEFAULT_GRAPH_KEYBINDS, duplicate: ["Mod+K Mod+D"], delete: ["Mod+K Delete", "Backspace"] };
  const graph = (onChange: () => void, extra: Partial<Parameters<typeof GraphEditor>[0]> = {}) => (
    <GraphKeybindsContext.Provider value={twoSteps}>
      <GraphEditor initialGraph={wiredGraph()} onChange={onChange} {...extra} />
    </GraphKeybindsContext.Provider>
  );

  it("runs a command from a shortcut of two steps, and takes a step that does not go on as a fresh press", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { container } = render(graph(onChange));
    // Nothing engaged: the first step belongs to no graph.
    expect(browserKeepsKey(ctrl("K"))).toBe(true);
    engage();
    fireEvent.click(nodeEl(container, "log-d"));
    expect(browserKeepsKey(ctrl("K"))).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    // The modifier let go and pressed again is no step.
    browserKeepsKey({ key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(lastGraph(onChange).nodes).toHaveLength(5);

    // A step that comes too late, and one that continues nothing.
    onChange.mockClear();
    expect(browserKeepsKey(ctrl("K"))).toBe(false);
    vi.advanceTimersByTime(KEY_SEQUENCE_TIMEOUT_MS);
    expect(browserKeepsKey(ctrl("D"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(browserKeepsKey(ctrl("K"))).toBe(false);
    expect(browserKeepsKey(key("Backspace"))).toBe(false);
    expect(lastGraph(onChange).nodes).toHaveLength(4);
    onChange.mockClear();
    expect(browserKeepsKey(key("Delete"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("drops a first step when the window loses the focus", () => {
    const onChange = vi.fn(), { container } = render(graph(onChange));
    engage();
    fireEvent.click(nodeEl(container, "log-d"));
    expect(browserKeepsKey(ctrl("K"))).toBe(false);
    fireEvent.blur(window);
    expect(browserKeepsKey(ctrl("D"))).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves both steps of a shortcut a read-only canvas does not take", () => {
    render(graph(vi.fn(), { readOnly: true }));
    engage();
    expect(browserKeepsKey(ctrl("K"))).toBe(true);
    expect(browserKeepsKey(ctrl("D"))).toBe(true);
  });

  it("runs a held key's command once and keeps the browser's own action from its repeats", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    engage();
    fireEvent.click(nodeEl(container, "log-d"));
    expect(fireEvent.keyDown(document.body, ctrl("D"))).toBe(false);
    for (let index = 0; index < 3; index += 1) expect(fireEvent.keyDown(document.body, { ...ctrl("D"), repeat: true })).toBe(false);
    fireEvent.keyUp(document.body, ctrl("D"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastGraph(onChange).nodes).toHaveLength(5);
    // Cut Links would go on and off under a held key.
    const cutLinks = () => screen.getByTestId("graph-cut-links").getAttribute("aria-pressed");
    fireEvent.keyDown(document.body, cut);
    expect(cutLinks()).toBe("true");
    fireEvent.keyDown(document.body, { ...cut, repeat: true });
    expect(cutLinks()).toBe("true");
    fireEvent.keyUp(document.body, cut);
    // The mode is every graph's, so off again for the next test.
    fireEvent.keyDown(document.body, cut);
    expect(cutLinks()).toBe("false");
    fireEvent.keyUp(document.body, cut);
  });
});

describe("Format Graph key", () => {
  // Option+Shift+F types "Ï" on a Mac: the physical key still names the chord.
  const formatKey = { key: "Ï", code: "KeyF", altKey: true, shiftKey: true };

  const placed = (id: string, x: number, y: number) => ({ ...logNode(id, x), position: { x, y } });
  const execWire = (source: string, target: string) => ({
    id: `e:${source}:execOut:${target}:execIn`,
    source,
    target,
    sourceHandle: "execOut",
    targetHandle: "execIn",
  });

  /** Two exec chains: log-a -> log-b in place, and log-c -> log-d with log-d far out of line. */
  function twoChains(): GraphDocument {
    return {
      nodes: [placed("log-a", 0, 0), placed("log-b", 280, 0), placed("log-c", 0, 400), placed("log-d", 37, 913)],
      edges: [execWire("log-a", "log-b"), execWire("log-c", "log-d")],
    };
  }

  const position = (graph: GraphDocument, id: string) => graph.nodes.find((node) => node.id === id)!.position;

  it("formats the whole graph in one change whatever is selected, and keeps the selection", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={twoChains()} onChange={onChange} />);
    engage();
    selectNodes(container, "log-a");
    // The toolbar button formats only the selection's chain, so log-d stays put.
    fireEvent.click(screen.getByTestId("graph-format"));
    expect(onChange.mock.calls.every(([graph]) => position(graph as GraphDocument, "log-d").y === 913)).toBe(true);
    onChange.mockClear();

    expect(browserKeepsKey(formatKey)).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    const formatted = lastGraph(onChange);
    expect(position(formatted, "log-d")).not.toEqual({ x: 37, y: 913 });
    expect(position(formatted, "log-d").y).toBe(position(formatted, "log-c").y);
    expect(position(formatted, "log-d").x).toBeGreaterThan(position(formatted, "log-c").x);
    expect(selectedIds(container)).toEqual(["log-a"]);
  });

  it("hands a host's Format layout no selection, so it lays out the whole graph", () => {
    const onChange = vi.fn();
    const formatLayout = vi.fn(() => [{ id: "log-d", position: { x: 300, y: 400 } }]);
    const { container } = render(
      <GraphEditor initialGraph={twoChains()} onChange={onChange} formatLayout={formatLayout} />,
    );
    engage();
    selectNodes(container, "log-a", "log-c");
    expect(browserKeepsKey(formatKey)).toBe(false);
    expect(formatLayout).toHaveBeenCalledTimes(1);
    expect((formatLayout.mock.calls[0] as unknown as [{ selectedIds: string[] }])[0].selectedIds).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(position(lastGraph(onChange), "log-d")).toEqual({ x: 300, y: 400 });
    expect(selectedIds(container)).toEqual(["log-a", "log-c"]);
  });

  it("formats only the graph last pressed", () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <>
        <GraphEditor initialGraph={twoChains()} onChange={first} />
        <GraphEditor initialGraph={twoChains()} onChange={second} />
      </>,
    );
    // Nothing engaged: the key belongs to no graph.
    expect(browserKeepsKey(formatKey)).toBe(true);
    fireEvent.pointerDown(screen.getAllByTestId("graph-editor")[1]!);
    expect(browserKeepsKey(formatKey)).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(position(lastGraph(second), "log-d")).not.toEqual({ x: 37, y: 913 });
  });

  it("still formats the graph last used from a row of a panel used since, where the selection's keys stay the panel's", () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <>
        <GraphEditor initialGraph={twoChains()} onChange={first} />
        <GraphEditor initialGraph={twoChains()} onChange={second} />
        <div role="treeitem" tabIndex={0} data-testid="class-row" />
        <input data-testid="field" />
      </>,
    );
    fireEvent.pointerDown(screen.getAllByTestId("graph-editor")[1]!);
    const row = screen.getByTestId("class-row");
    fireEvent.pointerDown(row);
    row.focus();
    expect(browserKeepsKey(ctrl("D"), row)).toBe(true);
    expect(browserKeepsKey(formatKey, screen.getByTestId("field"))).toBe(true);
    expect(second).not.toHaveBeenCalled();
    expect(browserKeepsKey(formatKey, row)).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(position(lastGraph(second), "log-d")).not.toEqual({ x: 37, y: 913 });

    // A game that takes the keys over the mounted graph.
    second.mockClear();
    fireEvent.pointerDown(row);
    forgetLastUsedGraph();
    expect(browserKeepsKey(formatKey, row)).toBe(true);
    expect(second).not.toHaveBeenCalled();
  });

  it("does nothing where Format is unavailable, and follows a rebound key", () => {
    const onChange = vi.fn();
    const formatLayout = vi.fn(() => [{ id: "log-d", position: { x: 300, y: 400 } }]);
    const cases: Array<Partial<Parameters<typeof GraphEditor>[0]>> = [
      { readOnly: true },
      { hiddenToolbarActions: ["format"] },
      { formatLayout, nodesDraggable: false },
    ];
    for (const props of cases) {
      const { unmount } = render(<GraphEditor initialGraph={twoChains()} onChange={onChange} {...props} />);
      engage();
      expect(browserKeepsKey(formatKey)).toBe(true);
      unmount();
    }
    expect(formatLayout).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    render(
      <GraphKeybindsContext.Provider value={{ ...DEFAULT_GRAPH_KEYBINDS, format: ["Mod+Alt+F"] }}>
        <GraphEditor initialGraph={twoChains()} onChange={onChange} />
      </GraphKeybindsContext.Provider>,
    );
    engage();
    expect(browserKeepsKey(formatKey)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(browserKeepsKey({ key: "f", code: "KeyF", ctrlKey: true, altKey: true })).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("Format Whole Graph", () => {
  const placed = (id: string, x: number, y: number) => ({ ...logNode(id, x), position: { x, y } });
  /** log-a alone, and log-c -> log-d with log-d far out of line. */
  function graph(): GraphDocument {
    return {
      nodes: [placed("log-a", 0, 0), placed("log-c", 0, 400), placed("log-d", 37, 913)],
      edges: [{ id: "e:log-c:execOut:log-d:execIn", source: "log-c", target: "log-d", sourceHandle: "execOut", targetHandle: "execIn" }],
    };
  }
  const logD = (onChange: ReturnType<typeof vi.fn>) => lastGraph(onChange).nodes.find((node) => node.id === "log-d")!.position;
  const wholeItem = () => screen.queryByTestId("graph-format-whole") as HTMLButtonElement | null;

  it("opens from a right-click on Format and formats the whole graph whatever is selected, as the Format Graph key does", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} onChange={onChange} />);
    selectNodes(container, "log-a");
    fireEvent.contextMenu(screen.getByTestId("graph-format"), { clientX: 700, clientY: 20 });
    // The chord of the Format Graph key it shares.
    expect(wholeItem()!.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+F");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(wholeItem()!);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(logD(onChange)).not.toEqual({ x: 37, y: 913 });
    expect(selectedIds(container)).toEqual(["log-a"]);
  });

  it("opens on a touch hold without also formatting the selection on release", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} onChange={onChange} />);
    selectNodes(container, "log-a");
    const button = screen.getByTestId("graph-format");
    dispatchTouchDown(button, 700, 20);
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(wholeItem()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(wholeItem()).not.toBeNull();
    fireEvent.pointerUp(button, { pointerId: 1, pointerType: "touch" });
    fireEvent.click(button, { detail: 1 });
    expect(onChange).not.toHaveBeenCalled();
    expect(wholeItem()).not.toBeNull();
  });

  it("hands a host's Format layout no selection", () => {
    const formatLayout = vi.fn(() => [{ id: "log-d", position: { x: 300, y: 400 } }]);
    const { container } = render(<GraphEditor initialGraph={graph()} formatLayout={formatLayout} />);
    selectNodes(container, "log-a");
    fireEvent.contextMenu(screen.getByTestId("graph-format"));
    fireEvent.click(wholeItem()!);
    expect(formatLayout).toHaveBeenCalledTimes(1);
    expect((formatLayout.mock.calls[0] as unknown as [{ selectedIds: string[] }])[0].selectedIds).toEqual([]);
  });

  it("does not open while Format is unavailable", () => {
    const formatLayout = vi.fn(() => []);
    render(<GraphEditor initialGraph={graph()} formatLayout={formatLayout} nodesDraggable={false} />);
    expect(screen.getByTestId("graph-format")).toHaveProperty("disabled", true);
    fireEvent.contextMenu(screen.getByTestId("graph-format"));
    expect(wholeItem()).toBeNull();
  });
});

describe("node context menu", () => {
  const item = (id: string) => screen.queryByTestId(`context-menu-item-${id}`) as HTMLButtonElement | null;

  it("replaces the selection when the menu opens on an unselected node, and lists the graph actions", () => {
    const { container } = render(
      <GraphEditor
        initialGraph={wiredGraph()}
        contextMenuItemsForNode={(id) => [{ id: "rename-event", label: "Rename Event", onSelect: () => id }]}
      />,
    );
    fireEvent.click(nodeEl(container, "log-a"));
    fireEvent.contextMenu(nodeBody(container, "log-c"));
    expect(selectedIds(container)).toEqual(["log-c"]);
    const entries = [...screen.getByTestId("context-menu-panel").querySelectorAll('[data-testid^="context-menu-item-"]')];
    expect(entries.map((entry) => entry.getAttribute("data-testid"))).toEqual(
      ["rename-event", "copy", "paste", "duplicate", "delete", "connect-to", "disconnect", "break-links", "refresh-node"].map((id) => `context-menu-item-${id}`),
    );
    // Each label may be followed by its shortcut's keycaps.
    ["Rename Event", "Copy", "Paste", "Duplicate", "Delete", "Connect to…", "Disconnect…", "Break Links", "Refresh Node"].forEach((label, index) => {
      expect(entries[index]!.textContent).toMatch(new RegExp(`^${label}`));
    });
    expect(item("copy")!.disabled).toBe(false);
    expect(item("paste")!.disabled).toBe(true);
    expect(item("break-links")!.disabled).toBe(false);
  });

  it("keeps a multi-selection when the menu opens on one of its nodes, and acts on all of it", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    selectNodes(container, "log-b", "log-c");
    fireEvent.contextMenu(nodeBody(container, "log-c"));
    expect(selectedIds(container).sort()).toEqual(["log-b", "log-c"]);
    fireEvent.click(item("delete")!);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastGraph(onChange).nodes.map((node) => node.id)).toEqual(["log-a", "log-d"]);
    expect(lastGraph(onChange).edges).toEqual([]);
  });

  it("copies, pastes and duplicates from the menu", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    fireEvent.click(item("copy")!);
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    expect(item("paste")!.disabled).toBe(false);
    fireEvent.click(item("paste")!);
    expect(lastGraph(onChange).nodes).toHaveLength(5);
    onChange.mockClear();
    fireEvent.contextMenu(nodeBody(container, "log-a"));
    fireEvent.click(item("duplicate")!);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastGraph(onChange).nodes).toHaveLength(6);
  });

  it("breaks the links of the node it opened on", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} onChange={onChange} />);
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    expect(item("break-links")!.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("context-menu-backdrop"));
    fireEvent.contextMenu(nodeBody(container, "log-a"));
    fireEvent.click(item("break-links")!);
    expect(lastGraph(onChange).edges).toEqual([]);
    expect(lastGraph(onChange).nodes).toHaveLength(4);
  });

  it("keeps the restrictions of protected nodes", () => {
    const onChange = vi.fn();
    const graph: GraphDocument = {
      nodes: [logNode("input", 0, { __protected: true }), logNode("log-a", 280)],
      edges: [{ id: "wire", source: "input", target: "log-a", sourceHandle: "execOut", targetHandle: "execIn" }],
    };
    const { container } = render(<GraphEditor initialGraph={graph} onChange={onChange} />);
    fireEvent.contextMenu(nodeBody(container, "input"));
    for (const id of ["copy", "duplicate", "delete"]) expect(item(id)!.disabled).toBe(true);
    expect(item("break-links")!.disabled).toBe(false);
    fireEvent.click(item("delete")!);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens on a long press with the same selection rule", () => {
    vi.useFakeTimers();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} />);
    fireEvent.click(nodeEl(container, "log-a"));
    dispatchTouchDown(nodeBody(container, "log-d"), 5, 5);
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(item("copy")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(item("copy")).not.toBeNull();
    expect(selectedIds(container)).toEqual(["log-d"]);
  });

  it("offers only what a host keeps in its toolbar, and nothing on a read-only canvas", () => {
    const { container, rerender } = render(
      <GraphEditor initialGraph={wiredGraph()} hiddenToolbarActions={["copy", "paste", "breakLinks"]} />,
    );
    fireEvent.contextMenu(nodeBody(container, "log-a"));
    expect(item("delete")).not.toBeNull();
    for (const id of ["copy", "paste", "duplicate", "break-links"]) expect(item(id)).toBeNull();
    // Refresh Node is the canvas's own: hiding the toolbar's Break Links keeps it.
    expect(item("refresh-node")).not.toBeNull();
    fireEvent.click(screen.getByTestId("context-menu-backdrop"));
    rerender(<GraphEditor initialGraph={wiredGraph()} readOnly />);
    fireEvent.contextMenu(nodeBody(container, "log-a"));
    expect(item("delete")).toBeNull();
    expect(item("refresh-node")).toBeNull();
  });
});

describe("Refresh Node", () => {
  const item = (id: string) => screen.queryByTestId(`context-menu-item-${id}`) as HTMLButtonElement | null;

  it("asks the host to refresh the node it opened on, or the selection it opened on, and changes no graph", () => {
    const onRefreshNodes = vi.fn();
    const onChange = vi.fn();
    const { container } = render(
      <GraphEditor initialGraph={wiredGraph()} onRefreshNodes={onRefreshNodes} onChange={onChange} />,
    );
    selectNodes(container, "log-a", "log-b");
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    fireEvent.click(item("refresh-node")!);
    expect(onRefreshNodes.mock.calls).toEqual([[["log-d"]]]);
    selectNodes(container, "log-b");
    expect(selectedIds(container).sort()).toEqual(["log-b", "log-d"]);
    fireEvent.contextMenu(nodeBody(container, "log-b"));
    fireEvent.click(item("refresh-node")!);
    expect(onRefreshNodes.mock.calls[1]![0].sort()).toEqual(["log-b", "log-d"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("rebuilds the node from the host's graph, so pins it stopped showing render again", () => {
    const graph = wiredGraph();
    const { container } = render(<GraphEditor initialGraph={graph} />);
    const handles = () => [...nodeEl(container, "log-d").querySelectorAll(".react-flow__handle")].map((handle) => handle.getAttribute("data-handleid"));
    expect(handles()).toEqual(["execIn", "execOut"]);
    // The host's node gained a pin without a new graph object: the canvas still shows the old pins.
    const pins = graph.nodes[3]!.data.__pins as SerializedPin[];
    graph.nodes[3]!.data.__pins = [...pins, { id: "extra", name: "extra", kind: "exec", direction: "out", type: { kind: "exec" } }];
    fireEvent.contextMenu(nodeBody(container, "log-c"));
    fireEvent.click(screen.getByTestId("context-menu-backdrop"));
    expect(handles()).toEqual(["execIn", "execOut"]);
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    fireEvent.click(item("refresh-node")!);
    expect(handles()).toEqual(["execIn", "execOut", "extra"]);
  });

  const refreshKey = { key: "R", code: "KeyR", altKey: true, shiftKey: true };

  it("refreshes the selected nodes from its key, and shows the key on the menu item", () => {
    const onRefreshNodes = vi.fn();
    const graph = wiredGraph();
    const { container } = render(<GraphEditor initialGraph={graph} onRefreshNodes={onRefreshNodes} />);
    const handles = () => nodeEl(container, "log-d").querySelectorAll(".react-flow__handle").length;
    graph.nodes[3]!.data.__pins = [
      ...(graph.nodes[3]!.data.__pins as SerializedPin[]),
      { id: "extra", name: "extra", kind: "exec", direction: "out", type: { kind: "exec" } },
    ];
    engage();
    // Nothing selected: the key is the browser's.
    expect(browserKeepsKey(refreshKey)).toBe(true);
    expect(onRefreshNodes).not.toHaveBeenCalled();
    selectNodes(container, "log-b", "log-d");
    expect(browserKeepsKey(refreshKey)).toBe(false);
    expect(onRefreshNodes.mock.calls[0]![0].sort()).toEqual(["log-b", "log-d"]);
    expect(handles()).toBe(3);
    fireEvent.contextMenu(nodeBody(container, "log-d"));
    expect(item("refresh-node")!.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+R");
  });

  it("takes no key on a read-only canvas, and follows a rebound chord", () => {
    const onRefreshNodes = vi.fn();
    const keybinds = { ...DEFAULT_GRAPH_KEYBINDS, refreshNodes: ["Alt+Shift+F"] };
    const view = (readOnly: boolean) => (
      <GraphKeybindsContext.Provider value={keybinds}>
        <GraphEditor initialGraph={wiredGraph()} onRefreshNodes={onRefreshNodes} readOnly={readOnly} />
      </GraphKeybindsContext.Provider>
    );
    const { container, rerender } = render(view(true));
    engage();
    fireEvent.click(nodeEl(container, "log-a"));
    expect(browserKeepsKey({ key: "F", code: "KeyF", altKey: true, shiftKey: true })).toBe(true);
    expect(onRefreshNodes).not.toHaveBeenCalled();
    rerender(view(false));
    engage();
    fireEvent.click(nodeEl(container, "log-a"));
    expect(browserKeepsKey(refreshKey)).toBe(true);
    expect(browserKeepsKey({ key: "F", code: "KeyF", altKey: true, shiftKey: true })).toBe(false);
    expect(onRefreshNodes.mock.calls).toEqual([[["log-a"]]]);
  });
});

describe("host paste hook", () => {
  it("lets the host rewrite or leave out copies, drops their wires and shows its notice", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    let seen: { pasted: GraphPasteElements; current: GraphPasteElements; idMap: ReadonlyMap<string, string> } | undefined;
    const preparePaste = (
      pasted: GraphPasteElements,
      current: GraphPasteElements,
      idMap: ReadonlyMap<string, string>,
    ): GraphPasteResult => {
      seen = { pasted, current, idMap };
      return {
        nodes: pasted.nodes
          .filter((node) => !node.id.startsWith("log-b-"))
          .map((node) => ({ ...node, data: { ...node.data, message: "Renamed" } })),
        notice: "Log B is already in this graph.",
      };
    };
    const { container } = render(
      <GraphEditor initialGraph={wiredGraph()} preparePaste={preparePaste} onChange={onChange} />,
    );
    engage();
    selectNodes(container, "log-a", "log-b");
    browserKeepsKey(ctrl("D"));
    // The host sees the copies with their new ids and the wire between them.
    expect(seen!.pasted.nodes.map((node) => node.id.replace(/-copy-.*/, ""))).toEqual(["log-a", "log-b"]);
    expect(seen!.pasted.edges).toHaveLength(1);
    // Each original's id leads to its copy's.
    expect([...seen!.idMap.keys()]).toEqual(["log-a", "log-b"]);
    expect([...seen!.idMap.values()]).toEqual(seen!.pasted.nodes.map((node) => node.id));
    expect(seen!.current.nodes.map((node) => node.id)).toEqual(["log-a", "log-b", "log-c", "log-d"]);
    const graph = lastGraph(onChange);
    expect(graph.nodes).toHaveLength(5);
    expect(graph.nodes[4]!.data.message).toBe("Renamed");
    // Only the original wires remain: the copied wire ended at the node left out.
    expect(graph.edges).toHaveLength(2);
    expect(selectedIds(container)).toHaveLength(1);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Log B is already in this graph.");
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByTestId("graph-notice")).toBeNull();
  });

  it("adds the wires the host moved to the pins its copies have", () => {
    const onChange = vi.fn();
    const preparePaste = (pasted: GraphPasteElements): GraphPasteResult =>
      ({ nodes: pasted.nodes, edges: pasted.edges.map((edge) => ({ ...edge, targetHandle: "moved" })) });
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} preparePaste={preparePaste} onChange={onChange} />);
    engage();
    selectNodes(container, "log-a", "log-b");
    browserKeepsKey(ctrl("D"));
    const graph = lastGraph(onChange);
    expect(graph.edges.at(-1)).toMatchObject({ source: graph.nodes[4]!.id, target: graph.nodes[5]!.id, targetHandle: "moved" });
  });

  it("keeps the command handled and the graph untouched when the host leaves every copy out", () => {
    const onChange = vi.fn();
    const { container } = render(
      <GraphEditor
        initialGraph={wiredGraph()}
        preparePaste={() => ({ nodes: [], notice: "Everything is already in this graph." })}
        onChange={onChange}
      />,
    );
    engage();
    selectNodes(container, "log-a");
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(selectedIds(container)).toEqual(["log-a"]);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Everything is already in this graph.");
  });
});

describe("shared clipboard", () => {
  const editor = (view: ReturnType<typeof render>) => within(view.container).getByTestId("graph-editor");

  it("pastes what another canvas with the same clipboard copied, also once that canvas is gone", () => {
    const clipboard = createGraphClipboard();
    const onChange = vi.fn();
    const source = render(<GraphEditor initialGraph={wiredGraph()} clipboard={clipboard} />);
    const target = render(<GraphEditor initialGraph={{ nodes: [], edges: [] }} clipboard={clipboard} onChange={onChange} />);
    const paste = within(target.container).getByTestId("graph-paste") as HTMLButtonElement;
    expect(paste.disabled).toBe(true);
    fireEvent.pointerDown(editor(source));
    selectNodes(source.container, "log-a", "log-b");
    browserKeepsKey(ctrl("C"));
    expect(paste.disabled).toBe(false);
    source.unmount();
    fireEvent.click(paste);
    const graph = lastGraph(onChange);
    expect(graph.nodes.map((node) => node.type)).toEqual(["debug.log", "debug.log"]);
    // The wire between them came along.
    expect(graph.edges.map((edge) => [edge.source, edge.target])).toEqual([[graph.nodes[0]!.id, graph.nodes[1]!.id]]);
  });

  it("keeps a clipboard of its own without one", () => {
    const source = render(<GraphEditor initialGraph={wiredGraph()} />);
    const other = render(<GraphEditor initialGraph={wiredGraph()} />);
    fireEvent.pointerDown(editor(source));
    selectNodes(source.container, "log-a");
    browserKeepsKey(ctrl("C"));
    expect((within(source.container).getByTestId("graph-paste") as HTMLButtonElement).disabled).toBe(false);
    expect((within(other.container).getByTestId("graph-paste") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("wire feedback", () => {
  function probeGraph(): GraphDocument {
    const floatOut: SerializedPin = { id: "f", name: "f", kind: "data", direction: "out", type: { kind: "float" } };
    const vecIn: SerializedPin = { id: "v", name: "v", kind: "data", direction: "in", type: { kind: "vec3" } };
    const floatIn: SerializedPin = { id: "n", name: "n", kind: "data", direction: "in", type: { kind: "float" } };
    return {
      nodes: [
        { id: "src", type: "debug.log", position: { x: 0, y: 0 }, data: { __pins: [floatOut, execOut] } },
        { id: "dst", type: "debug.log", position: { x: 300, y: 0 }, data: { __pins: [vecIn, floatIn, execIn] } },
        { id: "off", type: "debug.log", position: { x: 600, y: 0 }, data: { __disabled: true, __pins: [floatIn] } },
      ],
      edges: [],
    };
  }

  function renderWithRefusal(props: Partial<Parameters<typeof GraphEditor>[0]> = {}) {
    const captured: { current?: GraphEditorContextValue["connectionRefusal"] } = {};
    function Capture(): ReactNode {
      const { connectionRefusal } = useGraphEditorContext();
      useEffect(() => {
        captured.current = connectionRefusal;
      });
      return null;
    }
    render(<GraphEditor initialGraph={probeGraph()} renderNodeBody={() => <Capture />} {...props} />);
    return (from: [string, string], to: [string, string]) =>
      captured.current!({ nodeId: from[0], pinId: from[1] }, { nodeId: to[0], pinId: to[1] });
  }

  it("says why the hovered pin refuses a wire, naming the output first", () => {
    const refusal = renderWithRefusal();
    expect(refusal(["src", "f"], ["dst", "v"])).toBe("Float does not connect to Vector3");
    expect(refusal(["dst", "v"], ["src", "f"])).toBe("Float does not connect to Vector3");
    expect(refusal(["src", "execOut"], ["dst", "n"])).toBe("Exec does not connect to Float");
    expect(refusal(["src", "f"], ["dst", "execIn"])).toBe("Float does not connect to Exec");
    expect(refusal(["src", "f"], ["dst", "n"])).toBeNull();
    expect(refusal(["src", "execOut"], ["dst", "execIn"])).toBeNull();
  });

  it("explains outputs, disabled nodes and host vetoes", () => {
    const refusal = renderWithRefusal({ canConnect: () => false });
    expect(refusal(["src", "f"], ["src", "execOut"])).toBe("Connect an output to an input");
    expect(refusal(["src", "f"], ["off", "n"])).toBe("Disabled nodes don't connect");
    expect(refusal(["src", "f"], ["dst", "n"])).toBe("These pins can't connect");
  });

  describe("replacing an exec wire", () => {
    /** Tap-to-connect is an opt-in Accessibility setting. */
    const TapToConnect = ({ children }: { children: ReactNode }) => (
      <GraphInteractionSettingsContext.Provider
        value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
      >
        {children}
      </GraphInteractionSettingsContext.Provider>
    );
    const tap = (container: HTMLElement, from: string, to: string) => {
      fireEvent.click(container.querySelector(`[data-id="${from}"] [data-handleid="execOut"]`)!);
      fireEvent.click(container.querySelector(`[data-id="${to}"] [data-handleid="execIn"]`)!);
    };
    const graph = (): GraphDocument => ({
      nodes: [logNode("log-a", 0), logNode("log-b", 280), logNode("log-c", 560)],
      edges: [{ id: "e:log-a:execOut:log-b:execIn", source: "log-a", target: "log-b", sourceHandle: "execOut", targetHandle: "execIn" }],
    });

    it("tells the person once the single-wire rule dropped the old wire, for a few seconds", () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const { container } = render(<GraphEditor initialGraph={graph()} singleExecOutputOnConnect onChange={onChange} />, { wrapper: TapToConnect });
      expect(screen.queryByTestId("graph-notice")).toBeNull();
      tap(container, "log-a", "log-c");
      expect(lastGraph(onChange).edges.map((edge) => edge.target)).toEqual(["log-c"]);
      const notice = screen.getByTestId("graph-notice");
      expect(notice.textContent).toBe("Replaced the existing wire. Use a Sequence to run several.");
      expect(notice.getAttribute("role")).toBe("status");
      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(screen.queryByTestId("graph-notice")).toBeNull();
    });

    it("stays quiet when nothing was replaced or the graph fans out", () => {
      const onChange = vi.fn();
      const first = render(<GraphEditor initialGraph={graph()} singleExecOutputOnConnect />, { wrapper: TapToConnect });
      tap(first.container, "log-b", "log-c");
      expect(screen.queryByTestId("graph-notice")).toBeNull();
      first.unmount();
      const second = render(<GraphEditor initialGraph={graph()} onChange={onChange} />, { wrapper: TapToConnect });
      tap(second.container, "log-a", "log-c");
      expect(lastGraph(onChange).edges.map((edge) => edge.target).sort()).toEqual(["log-b", "log-c"]);
      expect(screen.queryByTestId("graph-notice")).toBeNull();
    });
  });
});

describe("paste placement", () => {
  // At zoom 1 with no pan, a client point on this canvas is the same flow point.
  const viewport = { x: 0, y: 0, zoom: 1 };
  const canvas = { left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600 };
  const canvasCentre = { x: 500, y: 350 };
  const size = estimateGraphNodeSize(logPins);
  const item = (id: string) => screen.queryByTestId(`context-menu-item-${id}`) as HTMLButtonElement | null;

  /** A pointer event of `pointerType` at a client point (jsdom has no PointerEvent). */
  function dispatchPointer(type: "pointerdown" | "pointermove", target: Element, clientX: number, clientY: number, pointerType: string) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
    Object.defineProperty(event, "pointerId", { value: 1 });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    Object.defineProperty(event, "isPrimary", { value: true });
    target.dispatchEvent(event);
  }

  /** Renders the wired graph on a laid-out canvas with log-d (840, 0) on the clipboard. */
  function renderWithCopiedLogD() {
    const onChange = vi.fn();
    const view = render(<GraphEditor initialGraph={wiredGraph()} sessionViewport={viewport} onChange={onChange} />);
    const editor = screen.getByTestId("graph-editor");
    editor.getBoundingClientRect = () => ({ ...canvas, x: canvas.left, y: canvas.top, toJSON: () => ({}) }) as DOMRect;
    engage();
    fireEvent.click(nodeEl(view.container, "log-d"));
    expect(browserKeepsKey(ctrl("C"))).toBe(false);
    return { ...view, onChange, editor };
  }

  /** The top-left of a pasted log node whose box is centred on `point`. */
  const centredOn = (point: { x: number; y: number }) => ({ x: point.x - size.width / 2, y: point.y - size.height / 2 });
  const pastedPositions = (onChange: ReturnType<typeof vi.fn>) =>
    lastGraph(onChange).nodes.filter((node) => node.id.includes("-copy-")).map((node) => node.position);

  it("pastes at the mouse with the key chord, as one change that selects the copy", () => {
    const { container, onChange, editor } = renderWithCopiedLogD();
    dispatchPointer("pointermove", editor, 300, 200, "mouse");
    expect(browserKeepsKey(ctrl("V"))).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(pastedPositions(onChange)).toEqual([centredOn({ x: 300, y: 200 })]);
    expect(selectedIds(container)).toHaveLength(1);
    expect(selectedIds(container)[0]).toContain("-copy-");
  });

  it("centres a pasted group's box on the mouse and keeps its layout and wire", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={wiredGraph()} sessionViewport={viewport} onChange={onChange} />);
    const editor = screen.getByTestId("graph-editor");
    editor.getBoundingClientRect = () => ({ ...canvas, x: canvas.left, y: canvas.top, toJSON: () => ({}) }) as DOMRect;
    engage();
    selectNodes(container, "log-a", "log-b");
    browserKeepsKey(ctrl("C"));
    dispatchPointer("pointermove", editor, 600, 400, "mouse");
    browserKeepsKey(ctrl("V"));
    // log-a (0, 0) and log-b (280, 0): the box is 280 + one node wide, centred on (600, 400).
    const left = 600 - (280 + size.width) / 2;
    const top = 400 - size.height / 2;
    expect(pastedPositions(onChange)).toEqual([
      { x: left, y: top },
      { x: left + 280, y: top },
    ]);
    expect(lastGraph(onChange).edges).toHaveLength(3);
  });

  it("pastes at the closest point inside the canvas when the mouse is outside it", () => {
    const { onChange } = renderWithCopiedLogD();
    dispatchPointer("pointermove", document.body, 5, 2000, "mouse");
    browserKeepsKey(ctrl("V"));
    expect(pastedPositions(onChange)).toEqual([centredOn({ x: 116, y: 634 })]);
  });

  it("pastes at the centre of the view when the last pointer was touch or pen", () => {
    for (const pointerType of ["touch", "pen"]) {
      const { onChange, editor, unmount } = renderWithCopiedLogD();
      dispatchPointer("pointerdown", editor, 300, 200, pointerType);
      browserKeepsKey(ctrl("V"));
      expect(pastedPositions(onChange), pointerType).toEqual([centredOn(canvasCentre)]);
      unmount();
    }
  });

  it("cascades a second paste at the same point instead of stacking it", () => {
    const { onChange, editor } = renderWithCopiedLogD();
    dispatchPointer("pointermove", editor, 300, 200, "mouse");
    browserKeepsKey(ctrl("V"));
    browserKeepsKey(ctrl("V"));
    const first = centredOn({ x: 300, y: 200 });
    expect(pastedPositions(onChange)).toEqual([first, { x: first.x + 40, y: first.y + 40 }]);
  });

  it("pastes from the toolbar at the centre of the view, wherever the mouse is", () => {
    const { onChange, editor } = renderWithCopiedLogD();
    dispatchPointer("pointermove", editor, 300, 200, "mouse");
    fireEvent.click(screen.getByTestId("graph-paste"));
    expect(pastedPositions(onChange)).toEqual([centredOn(canvasCentre)]);
  });

  it("pastes from a node menu where a right click opened it", () => {
    const { container, onChange } = renderWithCopiedLogD();
    // jsdom lays nothing out, so the node's screen place is whatever the press says.
    dispatchPointer("pointerdown", nodeBody(container, "log-a"), 300, 200, "mouse");
    fireEvent.contextMenu(nodeBody(container, "log-a"), { clientX: 300, clientY: 200 });
    // Moving onto the menu does not move where the paste lands.
    dispatchPointer("pointermove", document.body, 700, 500, "mouse");
    fireEvent.click(item("paste")!);
    expect(pastedPositions(onChange)).toEqual([centredOn({ x: 300, y: 200 })]);
  });

  it("pastes from a node menu opened by a touch hold at the centre of the view", () => {
    vi.useFakeTimers();
    const { container, onChange } = renderWithCopiedLogD();
    dispatchTouchDown(nodeBody(container, "log-a"), 140, 60);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.click(item("paste")!);
    expect(pastedPositions(onChange)).toEqual([centredOn(canvasCentre)]);
  });

  it("keeps Duplicate's copies beside their originals", () => {
    const { container, onChange, editor } = renderWithCopiedLogD();
    dispatchPointer("pointermove", editor, 300, 200, "mouse");
    fireEvent.click(nodeEl(container, "log-a"));
    expect(browserKeepsKey(ctrl("D"))).toBe(false);
    expect(pastedPositions(onChange)).toEqual([{ x: 40, y: 40 }]);
  });
});
