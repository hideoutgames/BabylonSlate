import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor, type GraphEditorProps } from "./graph-editor";
import { GraphInteractionSettingsContext } from "./graph-interaction-settings";
import type { GraphDocument, PaletteNode, SerializedPin } from "./graph-types";

afterEach(() => {
  cleanup();
});

const pin = (id: string, name: string, kind: "exec" | "data", direction: "in" | "out", type: string = kind === "exec" ? "exec" : "float"): SerializedPin =>
  ({ id, name, kind, direction, type: { kind: type } });
const node = (id: string, title: string, x: number, y: number, pins: SerializedPin[]) =>
  ({ id, type: "test.node", position: { x, y }, data: { title, __pins: pins } });

/** Begin Play runs Print String; Delay and the clock stand unwired. */
function graph(edges: GraphDocument["edges"] = [{ id: "run", source: "begin", sourceHandle: "then", target: "print", targetHandle: "exec" }]): GraphDocument {
  return {
    nodes: [
      node("delay", "Delay", 800, 0, [pin("exec", "exec", "exec", "in"), pin("duration", "duration", "data", "in"), pin("then", "then", "exec", "out")]),
      node("clock", "Get Game Time", 0, 300, [pin("seconds", "seconds", "data", "out")]),
      node("print", "Print String", 400, 0, [
        pin("exec", "exec", "exec", "in"),
        pin("text", "inString", "data", "in", "string"),
        pin("seconds", "duration", "data", "in"),
        pin("then", "then", "exec", "out"),
      ]),
      node("begin", "Event Begin Play", 0, 0, [pin("then", "then", "exec", "out")]),
    ],
    edges,
  };
}

const toString: PaletteNode = {
  id: "test.toString",
  title: "To String",
  category: "string",
  pure: true,
  pins: [pin("in", "value", "data", "in"), pin("out", "out", "data", "out", "string")],
};
/** A Float into a String goes through a converter node, as a Class graph's host answers. */
const floatToString: NonNullable<GraphEditorProps["pinConversion"]> = (source, target) =>
  source.type.kind === "float" && target.type.kind === "string"
    ? { label: "Convert to String", paletteNode: toString, inPinId: "in", outPinId: "out" }
    : null;

const nodeEl = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const handle = (container: HTMLElement, nodeId: string, pinId: string) =>
  container.querySelector<HTMLElement>(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"]`)!;
const menuItem = (id: string) => screen.queryByTestId(`context-menu-item-${id}`) as HTMLButtonElement | null;
const lastGraph = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls.at(-1)![0] as GraphDocument;
const wires = (document: GraphDocument) => document.edges.map((edge) => `${edge.source}.${edge.sourceHandle} > ${edge.target}.${edge.targetHandle}`);

/** The open list as it reads: each group's name, then its rows as `title | detail`. */
function listed(): string[] {
  return [...screen.getByTestId("graph-link-menu").querySelectorAll('[role="treeitem"]')].map((row) => {
    if (row.getAttribute("aria-level") === "1") return `# ${row.querySelector("span")!.textContent}`;
    const detail = row.querySelector('[data-slot="catalog-menu-detail"]')?.textContent;
    return `${row.querySelector("span.flex-1")!.textContent} | ${detail}`;
  });
}
const rowIds = () =>
  [...screen.getByTestId("graph-link-menu").querySelectorAll("[data-catalog-item]")].map((row) => row.getAttribute("data-catalog-item"));
const search = () => screen.getByTestId("graph-link-menu-search") as HTMLInputElement;
const dialogNamed = (name: string) => screen.queryByRole("dialog", { name });

function openFromMenu(container: HTMLElement, nodeId: string, command: "connect-to" | "disconnect") {
  fireEvent.contextMenu(nodeEl(container, nodeId).firstElementChild!);
  fireEvent.click(menuItem(command)!);
}

function renderTapToConnect(ui: ReactElement) {
  return render(
    <GraphInteractionSettingsContext.Provider value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}>
      {ui}
    </GraphInteractionSettingsContext.Provider>,
  );
}

describe("Connect to", () => {
  it("lists the node's pins by section with their types and links, then the pins the chosen one connects to, and connects as one change", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} onChange={onChange} />);
    openFromMenu(container, "print", "connect-to");
    expect(dialogNamed("Pin to Connect")).not.toBeNull();
    expect(screen.getByTestId("graph-link-menu-subject").textContent).toBe("Print String");
    expect(screen.getByRole("tree", { name: "Pins of Print String" })).toBeTruthy();
    expect(listed()).toEqual([
      "# Execution",
      "Then | Exec, no links",
      "Exec | Exec, 1 link",
      "# Inputs",
      "In String | String, no links",
      "Duration | Float, no links",
    ]);
    await waitFor(() => expect(document.activeElement).toBe(search()));

    // Enter takes the highlighted first pin; the list of what it connects to replaces the pin list in the same popup.
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(dialogNamed("Connect to")).not.toBeNull();
    expect(screen.getByTestId("graph-link-menu-subject").textContent).toBe("Print String › Then");
    expect(screen.getByRole("tree", { name: "Pins That Connect to Print String › Then" })).toBeTruthy();
    expect(listed()).toEqual(["# Delay", "Exec | Exec", "# Print String", "Exec | Exec, 1 link"]);
    expect(document.activeElement).toBe(search());

    onChange.mockClear();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(wires(lastGraph(onChange))).toEqual(["begin.then > print.exec", "print.then > delay.exec"]);
    await waitFor(() => expect(screen.queryByTestId("graph-link-menu")).toBeNull());
    expect(screen.getByTestId("graph-notice").textContent).toBe("Connected Print String › Then to Delay › Exec.");
    expect(screen.getByTestId("graph-notice").getAttribute("role")).toBe("status");
  });

  it("offers a pin exactly when a tap from the chosen pin onto it makes a wire", () => {
    const pins = graph().nodes.flatMap((entry) => (entry.data.__pins as SerializedPin[]).map((target) => ({ nodeId: entry.id, pinId: target.id })));
    for (const from of [{ nodeId: "clock", pinId: "seconds" }, { nodeId: "print", pinId: "exec" }, { nodeId: "delay", pinId: "duration" }]) {
      const byTap = pins.filter((to) => {
        if (to.nodeId === from.nodeId && to.pinId === from.pinId) return false;
        const onChange = vi.fn();
        const { container, unmount } = renderTapToConnect(<GraphEditor initialGraph={graph([])} onChange={onChange} pinConversion={floatToString} />);
        fireEvent.click(handle(container, from.nodeId, from.pinId));
        fireEvent.click(handle(container, to.nodeId, to.pinId));
        const made = onChange.mock.calls.length > 0 && lastGraph(onChange).edges.length > 0;
        unmount();
        return made;
      }).map((to) => `${to.nodeId}.${to.pinId}`).sort();

      const { container, unmount } = render(<GraphEditor initialGraph={graph([])} pinConversion={floatToString} />);
      openFromMenu(container, from.nodeId, "connect-to");
      // A node with several free pins asks which one first.
      if (dialogNamed("Pin to Connect")) fireEvent.click(screen.getByTestId("graph-link-menu").querySelector(`[data-catalog-item^="pin-${from.pinId}-"]`)!);
      const byList = rowIds().map((id) => /^to-(.+)-(in|out)$/.exec(id!)![1]!.replace(/-(?=[^-]+$)/, ".")).sort();
      unmount();
      expect(byList, `from ${from.nodeId}.${from.pinId}`).toEqual(byTap);
      expect(byList.length, `from ${from.nodeId}.${from.pinId}`).toBeGreaterThan(0);
    }
  }, 60_000);

  it("marks a pin reached through the host's conversion node, and adds that node wired on both sides as one change", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} onChange={onChange} pinConversion={floatToString} />);
    // The clock has one pin, and it is free: its list of pins is skipped.
    openFromMenu(container, "clock", "connect-to");
    expect(dialogNamed("Connect to")).not.toBeNull();
    expect(listed()).toEqual([
      "# Print String",
      "In String | String, Convert to String",
      "Duration | Float",
      "# Delay",
      "Duration | Float",
    ]);
    onChange.mockClear();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    const changed = lastGraph(onChange);
    const converter = changed.nodes.find((entry) => entry.type === "test.toString")!;
    expect(changed.nodes).toHaveLength(5);
    expect(wires(changed)).toEqual(["begin.then > print.exec", `clock.seconds > ${converter.id}.in`, `${converter.id}.out > print.text`]);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Connected Get Game Time › Seconds to Print String › In String (Convert to String).");
  });

  it("filters by typed words, goes back to the pin list on Escape and closes on the next", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} onChange={onChange} pinConversion={floatToString} />);
    openFromMenu(container, "clock", "connect-to");
    fireEvent.change(search(), { target: { value: "delay dur" } });
    expect(listed()).toEqual(["# Delay", "Duration | Float"]);

    fireEvent.keyDown(search(), { key: "Escape" });
    // The step that was skipped is where Escape leads, so a pin that already has a link can still be chosen.
    expect(dialogNamed("Pin to Connect")).not.toBeNull();
    expect(search().value).toBe("");
    expect(listed()).toEqual(["# Outputs", "Seconds | Float, no links"]);

    fireEvent.keyDown(search(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("graph-link-menu")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens from its key for the node that has the focus, selects that node and hands the focus back to it", async () => {
    const { container } = render(<GraphEditor initialGraph={graph()} />);
    const print = nodeEl(container, "print");
    fireEvent.click(nodeEl(container, "delay"));
    act(() => print.focus());
    fireEvent.keyDown(print, { key: "k", code: "KeyK", altKey: true });
    expect(dialogNamed("Pin to Connect")).not.toBeNull();
    expect(screen.getByTestId("graph-link-menu-subject").textContent).toBe("Print String");
    // The focused node, not the selected one, is what the list is for, and it becomes the selection.
    expect([...container.querySelectorAll(".react-flow__node.selected")].map((entry) => entry.getAttribute("data-id"))).toEqual(["print"]);
    await waitFor(() => expect(document.activeElement).toBe(search()));
    fireEvent.keyDown(search(), { key: "Enter" });
    fireEvent.keyDown(search(), { key: "Enter" });
    await waitFor(() => expect(screen.queryByTestId("graph-link-menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(print));
  });

  it("is not offered where the host builds each wire itself, where nodes take no focus, on a read-only canvas, or for a node without pins", () => {
    for (const host of [{ connectDraggedToNode: () => null }, { nodesFocusable: false }] satisfies Array<Partial<GraphEditorProps>>) {
      const { container, unmount } = render(<GraphEditor initialGraph={graph()} {...host} />);
      fireEvent.contextMenu(nodeEl(container, "print").firstElementChild!);
      expect(menuItem("break-links")).not.toBeNull();
      expect(menuItem("connect-to")).toBeNull();
      expect(menuItem("disconnect")).toBeNull();
      // The node is selected now, and its key opens nothing either.
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.pointerDown(nodeEl(container, "print"));
      fireEvent.keyDown(nodeEl(container, "print"), { key: "k", code: "KeyK", altKey: true });
      expect(screen.queryByTestId("graph-link-menu")).toBeNull();
      unmount();
    }

    const readOnly = render(<GraphEditor initialGraph={graph()} readOnly contextMenuItemsForNode={() => [{ id: "host", label: "Host", onSelect: () => {} }]} />);
    fireEvent.contextMenu(nodeEl(readOnly.container, "print").firstElementChild!);
    expect(menuItem("host")).not.toBeNull();
    expect(menuItem("connect-to")).toBeNull();
    readOnly.unmount();

    const bare = { ...graph([]), nodes: [...graph().nodes, { id: "note", type: "test.node", position: { x: 0, y: 600 }, data: { title: "Note", __pins: [] } }] };
    const { container } = render(<GraphEditor initialGraph={bare} />);
    fireEvent.contextMenu(nodeEl(container, "note").firstElementChild!);
    expect(menuItem("refresh-node")).not.toBeNull();
    expect(menuItem("connect-to")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
  });
});

describe("Disconnect", () => {
  const twoLinks = () => graph([
    { id: "run", source: "begin", sourceHandle: "then", target: "print", targetHandle: "exec" },
    { id: "wait", source: "print", sourceHandle: "then", target: "delay", targetHandle: "exec" },
  ]);

  it("lists the node's links by their two ends, and removes the one taken as one change", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={twoLinks()} onChange={onChange} />);
    openFromMenu(container, "print", "disconnect");
    expect(dialogNamed("Disconnect")).not.toBeNull();
    expect(screen.getByRole("tree", { name: "Links of Print String" })).toBeTruthy();
    expect(listed()).toEqual([
      "# Execution",
      "Then to Delay › Exec | Exec",
      "Exec from Event Begin Play › Then | Exec",
      "# Break Links",
      "All Links | 2 links",
    ]);
    await waitFor(() => expect(document.activeElement).toBe(search()));
    onChange.mockClear();
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(wires(lastGraph(onChange))).toEqual(["print.then > delay.exec"]);
    expect(lastGraph(onChange).nodes).toHaveLength(4);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Removed the link Exec from Event Begin Play › Then.");
    await waitFor(() => expect(screen.queryByTestId("graph-link-menu")).toBeNull());
  });

  it("removes every link of the node at once, as Break Links does", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={twoLinks()} onChange={onChange} />);
    openFromMenu(container, "print", "disconnect");
    onChange.mockClear();
    fireEvent.click(screen.getByTestId("graph-link-menu-item-all-links"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastGraph(onChange).edges).toEqual([]);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Removed 2 links of Print String.");
  });

  /** Print String's Exec holds two links and its Then one. */
  const looped = () => graph([
    { id: "a", source: "begin", sourceHandle: "then", target: "print", targetHandle: "exec" },
    { id: "b", source: "delay", sourceHandle: "then", target: "print", targetHandle: "exec" },
    { id: "c", source: "print", sourceHandle: "then", target: "delay", targetHandle: "exec" },
  ]);

  it("removes every link of a pin that has several by the rule that pin's own Break Links follows", () => {
    const onChange = vi.fn();
    const plain = render(<GraphEditor initialGraph={looped()} onChange={onChange} />);
    openFromMenu(plain.container, "print", "disconnect");
    expect(listed().slice(-3)).toEqual(["# Break Links", "All Links | 3 links", "All Links of Exec | 2 links"]);
    onChange.mockClear();
    fireEvent.click(screen.getByTestId("graph-link-menu-item-all-links-exec-in"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(wires(lastGraph(onChange))).toEqual(["print.then > delay.exec"]);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Removed 2 links of Print String › Exec.");
    plain.unmount();

    // A host where a break at a pin takes every wire of its node: the row removes what the pin's menu would.
    const hostRule = render(
      <GraphEditor initialGraph={looped()} onChange={onChange} edgeBreaksAtPin={(edge, nodeId) => edge.source === nodeId || edge.target === nodeId} />,
    );
    openFromMenu(hostRule.container, "print", "disconnect");
    fireEvent.click(screen.getByTestId("graph-link-menu-item-all-links-exec-in"));
    expect(lastGraph(onChange).edges).toEqual([]);
  });

  it("offers only single links where the host hides Break Links, and no row for a pin that holds every link of its node", () => {
    const hidden = render(<GraphEditor initialGraph={looped()} hiddenToolbarActions={["breakLinks"]} />);
    openFromMenu(hidden.container, "print", "disconnect");
    expect(listed()).toEqual([
      "# Execution",
      "Then to Delay › Exec | Exec",
      "Exec from Event Begin Play › Then | Exec",
      "Exec from Delay › Then | Exec",
    ]);
    fireEvent.keyDown(search(), { key: "Escape" });
    hidden.unmount();

    // Both links are on Exec: a row for the pin would only repeat the node's.
    const { container } = render(<GraphEditor initialGraph={{ ...looped(), edges: looped().edges.slice(0, 2) }} />);
    openFromMenu(container, "print", "disconnect");
    expect(listed()).toEqual([
      "# Execution",
      "Exec from Event Begin Play › Then | Exec",
      "Exec from Delay › Then | Exec",
      "# Break Links",
      "All Links | 2 links",
    ]);
  });

  it("is disabled for a node with no links", () => {
    const { container } = render(<GraphEditor initialGraph={graph()} />);
    fireEvent.contextMenu(nodeEl(container, "delay").firstElementChild!);
    expect(menuItem("disconnect")!.disabled).toBe(true);
    expect(menuItem("connect-to")!.disabled).toBe(false);
  });
});

describe("Add Node… at the end of Connect to", () => {
  const wait: PaletteNode = {
    id: "test.wait",
    title: "Wait",
    category: "flow",
    pins: [pin("in", "exec", "exec", "in"), pin("seconds", "seconds", "data", "in"), pin("done", "completed", "exec", "out")],
  };
  const constant: PaletteNode = { id: "test.constant", title: "Constant", category: "math", pins: [pin("value", "value", "data", "out")] };
  const palette = [wait, constant];
  const last = () => rowIds().at(-1);
  const addNodeSearch = () => screen.getByTestId("node-palette-search");

  it("ends the list with pins, under a filter that leaves some or none, and stands under the message where no pin fits", () => {
    const { container, unmount } = render(<GraphEditor initialGraph={graph()} paletteNodes={palette} />);
    openFromMenu(container, "clock", "connect-to");
    expect(rowIds()).toEqual(["to-print-seconds-in", "to-delay-duration-in", "add-node"]);
    expect(screen.getByTestId("graph-link-menu-item-add-node").textContent).toBe("Add Node…");
    fireEvent.change(search(), { target: { value: "delay" } });
    expect(rowIds()).toEqual(["to-delay-duration-in", "add-node"]);
    fireEvent.change(search(), { target: { value: "no such pin" } });
    expect(rowIds()).toEqual(["add-node"]);
    expect(screen.getByTestId("graph-link-menu").textContent).toContain("No matches");
    unmount();

    const alone = { nodes: graph([]).nodes.filter((entry) => entry.id === "clock"), edges: [] };
    const single = render(<GraphEditor initialGraph={alone} paletteNodes={palette} />);
    openFromMenu(single.container, "clock", "connect-to");
    expect(rowIds()).toEqual(["add-node"]);
    expect(screen.getByTestId("graph-link-menu").textContent).toContain("No pin in this graph connects to Get Game Time › Seconds.");
    // It is what Enter takes.
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.getByTestId("node-palette")).toBeTruthy();
  });

  it("is on no other list, nor where the graph has no nodes to add", () => {
    const { container, unmount } = render(<GraphEditor initialGraph={graph()} paletteNodes={palette} />);
    openFromMenu(container, "print", "connect-to");
    expect(last()).not.toBe("add-node");
    fireEvent.keyDown(search(), { key: "Escape" });
    openFromMenu(container, "print", "disconnect");
    expect(last()).not.toBe("add-node");
    unmount();
    const bare = render(<GraphEditor initialGraph={graph()} />);
    openFromMenu(bare.container, "clock", "connect-to");
    expect(last()).not.toBe("add-node");
  });

  it("lists the nodes that fit the pin, wires the one taken as one change, says so and gives it the focus", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} paletteNodes={palette} onChange={onChange} />);
    openFromMenu(container, "clock", "connect-to");
    fireEvent.click(screen.getByTestId("graph-link-menu-item-add-node"));
    expect(screen.queryByTestId("graph-link-menu")).toBeNull();
    // Constant has only an output: nothing on it takes the clock's.
    expect(screen.getByTestId("node-palette-item-test.wait")).toBeTruthy();
    expect(screen.queryByTestId("node-palette-item-test.constant")).toBeNull();
    onChange.mockClear();
    fireEvent.keyDown(addNodeSearch(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    const added = lastGraph(onChange).nodes.find((entry) => entry.type === "test.wait")!;
    expect(wires(lastGraph(onChange))).toEqual(["begin.then > print.exec", `clock.seconds > ${added.id}.seconds`]);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Added Wait. Connected Get Game Time › Seconds to Wait › Seconds.");
    await waitFor(() => expect(document.activeElement).toBe(nodeEl(container, added.id)));
  });

  it("puts a node for an input on the input's side, and keeps it clear of the nodes there", () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} paletteNodes={palette} onChange={onChange} />);
    openFromMenu(container, "delay", "connect-to");
    fireEvent.click(screen.getByTestId("graph-link-menu").querySelector('[data-catalog-item="pin-duration-in"]')!);
    fireEvent.click(screen.getByTestId("graph-link-menu-item-add-node"));
    fireEvent.click(screen.getByTestId("node-palette-item-test.constant"));
    const { nodes } = lastGraph(onChange);
    const added = nodes.find((entry) => entry.type === "test.constant")!;
    expect(wires(lastGraph(onChange))).toContain(`${added.id}.value > delay.duration`);
    // Left of Delay (at 800), and not over Print String, which stands there from 400.
    expect(added.position.x + 320).toBeLessThan(800);
    expect(added.position.y < -96 || added.position.y > 200).toBe(true);
  });

  it("goes back to the list on Escape, with nothing added", async () => {
    const onChange = vi.fn();
    const { container } = render(<GraphEditor initialGraph={graph()} paletteNodes={palette} onChange={onChange} />);
    openFromMenu(container, "clock", "connect-to");
    fireEvent.click(screen.getByTestId("graph-link-menu-item-add-node"));
    fireEvent.keyDown(addNodeSearch(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("node-palette")).toBeNull());
    expect(dialogNamed("Connect to")).not.toBeNull();
    expect(screen.getByTestId("graph-link-menu-subject").textContent).toBe("Get Game Time › Seconds");
    expect(last()).toBe("add-node");
    expect(onChange).not.toHaveBeenCalled();
  });
});
