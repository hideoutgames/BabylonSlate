import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAssignable, type PinType } from "@haptic/scripting";
import { DocumentationContext, type DocumentationHost, type DocumentationTarget } from "@haptic/editor-kit";
import { NodePalette } from "./node-palette";
import { nodeRoleClass } from "./node-theme";
import type { PaletteNode, SerializedPin } from "./graph-types";

afterEach(() => {
  cleanup();
});

if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const execOut: SerializedPin = {
  id: "execOut",
  name: "then",
  kind: "exec",
  direction: "out",
  type: { kind: "exec" },
};

const execIn: SerializedPin = {
  id: "execIn",
  name: "exec",
  kind: "exec",
  direction: "in",
  type: { kind: "exec" },
};

const stringIn: SerializedPin = {
  id: "message",
  name: "message",
  kind: "data",
  direction: "in",
  type: { kind: "string" },
};

const log: PaletteNode = {
  id: "debug.log",
  title: "Log",
  category: "Debug",
  pins: [execIn, execOut, stringIn],
};

const begin: PaletteNode = {
  id: "flow.event.beginPlay",
  title: "Event Begin Play",
  category: "Flow",
  pins: [execOut],
};

describe("NodePalette", () => {
  function paletteItems() {
    return document.querySelectorAll('[data-testid^="node-palette-item-"]');
  }

  function itemIds() {
    return [...paletteItems()].map((el) => el.getAttribute("data-testid"));
  }

  it("does not blame Context Sensitive for a node the chosen category hides", () => {
    const listed: PaletteNode = { id: "actors.location", title: "Get Actor Location", category: "Actor", pins: [execOut] };
    const hidden: PaletteNode = { id: "math.hidden", title: "Get Actor Angle", category: "Math", pins: [execOut], outOfContext: true };
    const math: PaletteNode = { id: "math.add", title: "Add", category: "Math", pins: [execOut] };
    const { getByPlaceholderText, getByTestId, queryByTestId, getByText } = render(
      <NodePalette open onOpenChange={() => {}} onAddNode={() => {}} presentation="panel" paletteNodes={[listed, hidden, math]} />,
    );
    fireEvent.click(getByTestId("node-palette-sidebar-Math"));
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "location" } });
    expect(getByText("No matches")).toBeTruthy();
    expect(queryByTestId("node-palette-hidden")).toBeNull();
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "actor angle" } });
    expect(getByTestId("node-palette-hidden").querySelector("p")!.textContent).toBe("Context Sensitive hides Get Actor Angle.");
  });

  it("names the node Context Sensitive hides from a search, and turns it off", () => {
    // Pure nodes have no exec pin, so a wire dragged from one does not list them.
    const pure = (id: string, title: string): PaletteNode => ({ id, title, category: "Actor", pins: [{ ...stringIn, id: "value", direction: "out" }] });
    const { getByPlaceholderText, getByRole, getByTestId, queryByTestId, getByText } = render(
      <NodePalette
        open onOpenChange={() => {}} onAddNode={() => {}} filterPin={execOut}
        paletteNodes={[log, pure("actors.all", "Get All Actors of Class"), pure("actors.allTagged", "Get All Actors with Tag")]}
      />,
    );
    const search = getByPlaceholderText("Search nodes");
    fireEvent.change(search, { target: { value: "no such node" } });
    expect(getByText("No matches")).toBeTruthy();
    expect(queryByTestId("node-palette-hidden")).toBeNull();
    fireEvent.change(search, { target: { value: "get all actors of class" } });
    expect(getByTestId("node-palette-hidden").querySelector("p")!.textContent).toBe("Context Sensitive hides Get All Actors of Class.");
    fireEvent.change(search, { target: { value: "get all actors" } });
    expect(getByTestId("node-palette-hidden").querySelector("p")!.textContent).toMatch(/ and 1 other node\.$/);
    expect(itemIds()).toEqual([]);

    fireEvent.click(getByRole("button", { name: "Turn Off Context Sensitive" }));
    expect(getByTestId("node-palette-context-sensitive").getAttribute("aria-checked")).toBe("false");
    expect(itemIds().sort()).toEqual(["node-palette-item-actors.all", "node-palette-item-actors.allTagged"]);
    expect(document.activeElement).toBe(search);
  });

  it("names a hidden node that matches better than every listed one, while Enter adds the best listed", () => {
    const added: string[] = [];
    const hidden: PaletteNode = { id: "layer.remove", title: "Remove Scene Layer", category: "Scene Layer", pins: [{ ...stringIn, id: "value", direction: "out" }] };
    const listed: PaletteNode = { id: "layer.removeAll", title: "Remove Every Scene Layer", category: "Scene Layer", pins: [{ ...execOut, id: "execIn", direction: "in" }] };
    const { getByPlaceholderText, getByRole, getByTestId, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} onAddNode={(node) => added.push(node.id)} filterPin={execOut} paletteNodes={[listed, hidden]} />,
    );
    const search = getByPlaceholderText("Search nodes");
    // Every word starts a word of both titles: the hidden one is no better.
    fireEvent.change(search, { target: { value: "scene layer remove" } });
    expect(itemIds()).toEqual(["node-palette-item-layer.removeAll"]);
    expect(queryByTestId("node-palette-better-hidden")).toBeNull();
    fireEvent.change(search, { target: { value: "remove scene layer" } });
    expect(getByTestId("node-palette-better-hidden").querySelector("p")!.textContent).toBe("Context Sensitive hides Remove Scene Layer.");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(added).toEqual(["layer.removeAll"]);
    fireEvent.click(getByRole("button", { name: "Turn Off Context Sensitive" }));
    expect(queryByTestId("node-palette-better-hidden")).toBeNull();
    expect(itemIds()[0]).toBe("node-palette-item-layer.remove");
  });

  it("retains node contracts and selection when finding a node through its alias", () => {
    const onAddNode = vi.fn();
    const node = { ...log, description: "Changes only this running session.", searchAliases: ["session output"] };
    const { getByPlaceholderText, getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[node]} onAddNode={onAddNode} />,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "session output" } });
    const row = getByTestId("node-palette-item-debug.log");
    expect(row.getAttribute("title")).toBe(node.description);
    expect(row.getAttribute("aria-description")).toBe(node.description);
    fireEvent.click(row);
    expect(onAddNode).toHaveBeenCalledWith(node);
  });

  it("finds a node by its description and by its title typed without spaces", () => {
    const folder = {
      ...log,
      id: "assets.folderHasAssets",
      title: "Folder Has Assets",
      category: "Assets",
      description: "True when the folder holds a packaged asset.",
    };
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin, folder]} onAddNode={() => {}} />,
    );
    const search = getByPlaceholderText("Search nodes");
    fireEvent.change(search, { target: { value: "packaged" } });
    expect(itemIds()).toEqual(["node-palette-item-assets.folderHasAssets"]);
    fireEvent.change(search, { target: { value: "beginPlay" } });
    expect(itemIds()).toEqual(["node-palette-item-flow.event.beginPlay"]);
    fireEvent.change(search, { target: { value: "EventBeginPlay" } });
    expect(itemIds()).toEqual(["node-palette-item-flow.event.beginPlay"]);
  });

  it("ranks title matches above description matches and highlights the row Enter adds", () => {
    const asyncLoad: PaletteNode = {
      id: "assets.asyncLoadAsset",
      title: "Load Asset (Async)",
      category: "assets",
      description: "Starts loading an asset. Gameplay continues while it loads.",
    };
    const whileLoop: PaletteNode = { id: "flow.whileLoop", title: "While Loop", category: "flow" };
    const onAddNode = vi.fn();
    const { getByPlaceholderText, getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[asyncLoad, whileLoop]} onAddNode={onAddNode} />,
    );
    const input = getByPlaceholderText("Search nodes");
    const categories = () =>
      [...document.querySelectorAll('[data-testid^="node-palette-category-"]')].map((el) =>
        el.getAttribute("data-testid"),
      );
    expect(categories()).toEqual(["node-palette-category-assets", "node-palette-category-flow"]);
    expect(document.querySelector('[data-active="true"]')).toBeNull();

    fireEvent.change(input, { target: { value: "While" } });
    expect(categories()).toEqual(["node-palette-category-flow", "node-palette-category-assets"]);
    expect(itemIds()).toEqual(["node-palette-item-flow.whileLoop", "node-palette-item-assets.asyncLoadAsset"]);
    const target = getByTestId("node-palette-item-flow.whileLoop");
    expect(target.getAttribute("data-active")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(target.id);
    expect(document.querySelectorAll('[data-active="true"]')).toHaveLength(1);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAddNode).toHaveBeenCalledWith(whileLoop);
  });

  it("moves from the highlighted first match with the arrow keys", () => {
    const nodes: PaletteNode[] = [
      { id: "a.second", title: "Second Loop", category: "a" },
      { id: "b.first", title: "Loop", category: "b" },
    ];
    const { getByPlaceholderText, getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} />,
    );
    const input = getByPlaceholderText("Search nodes");
    fireEvent.change(input, { target: { value: "loop" } });
    expect(getByTestId("node-palette-item-b.first").getAttribute("data-active")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(getByTestId("node-palette-category-a").getAttribute("data-active")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(getByTestId("node-palette-item-a.second").getAttribute("data-active")).toBe("true");
  });

  it("orders matches by tier: exact title, prefix, title word prefixes, alias words, words in the title, description", () => {
    const node = (id: string, title: string, extra: Partial<PaletteNode> = {}): PaletteNode => ({
      id,
      title,
      category: id,
      ...extra,
    });
    // Listed worst tier first, so catalog order never explains the result.
    const nodes = [
      node("detail", "Format", { description: "Builds text from parts." }),
      node("alias", "Caption", { searchAliases: ["text label"] }),
      node("inside", "Context Menu"),
      node("words", "Set Text Style"),
      node("prefix", "Text Length"),
      node("exact", "Text"),
      node("none", "Branch"),
    ];
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} />,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "text" } });
    expect(itemIds()).toEqual(
      ["exact", "prefix", "words", "alias", "inside", "detail"].map((id) => `node-palette-item-${id}`),
    );
  });

  it("keeps catalog order inside a tier", () => {
    const nodes: PaletteNode[] = ["Beta Move", "Alpha Move", "Gamma Move"].map((title) => ({
      id: title,
      title,
      category: "move",
    }));
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} />,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "move" } });
    expect(itemIds()).toEqual(nodes.map((node) => `node-palette-item-${node.id}`));
  });

  it("matches query words in any order, so Int to String finds To String (Int)", () => {
    const nodes: PaletteNode[] = [
      { id: "literal.intToFloat", title: "Int to Float", category: "literal" },
      { id: "literal.toStringFloat", title: "To String (Float)", category: "literal" },
      { id: "literal.toStringInt", title: "To String (Int)", category: "literal" },
      { id: "literal.makeInt", title: "Make Int", category: "literal" },
    ];
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} />,
    );
    const search = getByPlaceholderText("Search nodes");
    for (const query of ["Int to String", "string int", "tostring(int)", "to string (int)"]) {
      fireEvent.change(search, { target: { value: query } });
      expect(itemIds(), query).toEqual(["node-palette-item-literal.toStringInt"]);
    }
  });

  it("ranks pin-filtered suggestions by the typed query, keeping suggestion order within a tier", () => {
    const makeLog: PaletteNode = { ...log, id: "debug.makeLog", title: "Make Log" };
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[makeLog, log]} onAddNode={() => {}} filterPin={execOut} />,
    );
    expect(itemIds()).toEqual(["node-palette-item-debug.makeLog", "node-palette-item-debug.log"]);
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "log" } });
    expect(itemIds()).toEqual(["node-palette-item-debug.log", "node-palette-item-debug.makeLog"]);
    expect(document.querySelector('[data-active="true"]')?.getAttribute("data-testid")).toBe(
      "node-palette-item-debug.log",
    );
  });

  it("expands categories by default, collapses on click, and expands every match while searching", () => {
    const { getByPlaceholderText, getByTestId, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} onAddNode={() => {}} />,
    );
    expect(getByTestId("node-palette-category-Debug").getAttribute("aria-expanded")).toBe("true");
    expect(itemIds()).toEqual([
      "node-palette-item-debug.log",
      "node-palette-item-flow.event.beginPlay",
    ]);

    fireEvent.click(getByTestId("node-palette-category-Debug"));
    expect(getByTestId("node-palette-category-Debug").getAttribute("aria-expanded")).toBe("false");
    expect(itemIds()).toEqual(["node-palette-item-flow.event.beginPlay"]);

    // Only Log's Debug category holds "deb": searching shows it although Debug is collapsed.
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "deb" } });
    expect(itemIds()).toEqual(["node-palette-item-debug.log"]);
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "log" } });
    expect(queryByTestId("node-palette-category-Flow")).toBeNull();
    expect(getByTestId("node-palette-category-Debug").textContent).toBe("Debug1");
  });

  it("navigates the tree from the search field and adds the active node", () => {
    const onAddNode = vi.fn();
    const { getByPlaceholderText, getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} onAddNode={onAddNode} />,
    );
    const input = getByPlaceholderText("Search nodes");
    const selected = (testId: string) => getByTestId(testId).getAttribute("aria-selected");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selected("node-palette-category-Flow")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selected("node-palette-item-flow.event.beginPlay")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      getByTestId("node-palette-item-flow.event.beginPlay").id,
    );

    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(selected("node-palette-category-Flow")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(getByTestId("node-palette-category-Flow").getAttribute("aria-expanded")).toBe("false");
    expect(itemIds()).toEqual(["node-palette-item-debug.log"]);

    fireEvent.keyDown(input, { key: "ArrowRight" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onAddNode).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAddNode).toHaveBeenCalledWith(begin);

    onAddNode.mockClear();
    fireEvent.change(input, { target: { value: "no-such-node" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAddNode).not.toHaveBeenCalled();
  });

  it("adds the first search match on Enter without moving through rows", () => {
    const onAddNode = vi.fn();
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} onAddNode={onAddNode} />,
    );
    const input = getByPlaceholderText("Search nodes");
    fireEvent.change(input, { target: { value: "begin" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAddNode).toHaveBeenCalledWith(begin);
  });

  it("leads each row with its kind icon in a chip of the node's header colour", () => {
    const delay: PaletteNode = { id: "timers.delay", title: "Delay", category: "Timers", latent: true };
    const setHealth: PaletteNode = {
      id: "variables.set:Self:Health",
      nodeType: "variables.set",
      title: "Set Health",
      category: "Variables",
    };
    const moveTo: PaletteNode = {
      id: "MoveTo",
      nodeType: "bt.node",
      title: "Move to",
      category: "Tasks",
      defaultData: { kind: "task" },
    };
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[begin, delay, setHealth, moveTo]} onAddNode={() => {}} />,
    );
    const chip = (id: string) => {
      const icon = getByTestId(`node-palette-item-${id}`).querySelector("[data-node-kind]")!;
      return { kind: icon.getAttribute("data-node-kind"), colour: icon.parentElement!.className };
    };
    expect(chip("flow.event.beginPlay")).toEqual({ kind: "event", colour: expect.stringContaining(nodeRoleClass("event")) });
    expect(chip("timers.delay")).toEqual({ kind: "latent", colour: expect.stringContaining(nodeRoleClass("latent")) });
    expect(chip("variables.set:Self:Health")).toEqual({
      kind: "variable",
      colour: expect.stringContaining(nodeRoleClass("variable")),
    });
    // Without its kind a Behaviour Tree row would take the function colour.
    expect(chip("MoveTo")).toEqual({ kind: "bt-task", colour: expect.stringContaining(nodeRoleClass("bt-task")) });
    // The kind is decoration in the list: the row's name stays its title.
    expect(getByTestId("node-palette-item-timers.delay").querySelector('[role="img"]')).toBeNull();
  });

  it("marks Particle Graph entries with their stage colour", () => {
    const particle = (direction: "in" | "out"): SerializedPin => ({
      id: "particle",
      name: "Particle",
      kind: "data",
      direction,
      type: { kind: "particle" },
    });
    const updateColor: PaletteNode = {
      id: "update.color",
      title: "Update Color",
      category: "Update",
      pins: [particle("in"), particle("out")],
      defaultData: { __particleRole: "update" },
    };
    const sphere: PaletteNode = {
      id: "shape.sphere",
      title: "Sphere Shape",
      category: "Shape",
      pins: [particle("in"), particle("out")],
      defaultData: { radius: 1, __particleRole: "shape" },
    };
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[updateColor, sphere]} onAddNode={() => {}} />,
    );
    const mark = (id: string) =>
      getByTestId(`node-palette-item-${id}`).querySelector('[class*="bg-node-"]')?.className ?? "";
    // Without the stage both would fall back to the function colour.
    expect(mark("update.color")).toContain(nodeRoleClass("pure"));
    expect(mark("shape.sphere")).toContain(nodeRoleClass("latent"));
  });

  it("opens at the anchor and stays inside the viewport near its edge", () => {
    const props = { onOpenChange: () => {}, paletteNodes: [log, begin], onAddNode: () => {} };
    const { getByTestId, rerender } = render(
      <NodePalette open {...props} anchor={{ x: 100, y: 120 }} />,
    );
    const popup = () => getByTestId("node-palette");
    expect(popup().style.left).toBe("100px");
    expect(popup().style.top).toBe("120px");

    rerender(<NodePalette open {...props} anchor={{ x: window.innerWidth - 4, y: window.innerHeight - 4 }} />);
    const left = Number.parseFloat(popup().style.left);
    const top = Number.parseFloat(popup().style.top);
    expect(left + Number.parseFloat(popup().style.width)).toBeLessThanOrEqual(window.innerWidth);
    expect(top + Number.parseFloat(popup().style.height)).toBeLessThanOrEqual(window.innerHeight);
  });

  it("opens left of the anchor when dragged from an input pin, right of it otherwise", () => {
    const props = { onOpenChange: () => {}, paletteNodes: [log, begin], onAddNode: () => {} };
    const anchor = { x: 600, y: 120 };
    const { getByTestId, rerender } = render(<NodePalette open {...props} anchor={anchor} filterPin={execIn} />);
    const popup = () => getByTestId("node-palette");
    expect(popup().style.width).toBe("360px");
    expect(popup().style.left).toBe("240px");
    expect(popup().style.top).toBe("120px");

    rerender(<NodePalette open {...props} anchor={anchor} filterPin={execOut} />);
    expect(popup().style.left).toBe("600px");
    rerender(<NodePalette open {...props} anchor={anchor} />);
    expect(popup().style.left).toBe("600px");
  });

  it("clears search and category expansion when the palette is opened again", () => {
    const props = { onOpenChange: vi.fn(), paletteNodes: [log, begin], onAddNode: vi.fn() };
    const { getByPlaceholderText, getByTestId, rerender } = render(<NodePalette open {...props} />);

    fireEvent.click(getByTestId("node-palette-category-Debug"));
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "log" } });
    rerender(<NodePalette open={false} {...props} />);
    rerender(<NodePalette open {...props} />);

    expect(getByPlaceholderText("Search nodes")).toHaveProperty("value", "");
    expect(getByTestId("node-palette-category-Debug").getAttribute("aria-expanded")).toBe("true");
  });

  it("defaults Context Sensitive to on and lists only compatible opposite pins", () => {
    const { getByTestId, getByRole, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} onAddNode={() => {}} filterPin={execOut} />,
    );
    expect(getByTestId("node-palette-context-sensitive").getAttribute("aria-checked")).toBe("true");
    expect(getByRole("tree", { name: "Suggested Nodes" })).toBeTruthy();
    expect(itemIds()).toEqual(["node-palette-item-debug.log"]);
    expect(queryByTestId("node-palette-category-Debug")).toBeNull();
  });

  it("shows the full catalog when Context Sensitive is turned off, and keeps it off after reopening", () => {
    const props = { onOpenChange: vi.fn(), paletteNodes: [log, begin], onAddNode: vi.fn(), filterPin: execOut };
    const { getByTestId, rerender } = render(<NodePalette open {...props} />);

    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(getByTestId("node-palette-context-sensitive").getAttribute("aria-checked")).toBe("false");
    expect(getByTestId("node-palette-category-Debug")).toBeTruthy();
    expect(getByTestId("node-palette-category-Flow")).toBeTruthy();

    rerender(<NodePalette open={false} {...props} />);
    rerender(<NodePalette open {...props} />);
    expect(getByTestId("node-palette-context-sensitive").getAttribute("aria-checked")).toBe("false");
    expect(getByTestId("node-palette-item-flow.event.beginPlay")).toBeTruthy();
  });

  it("finds symbol and formula aliases without confusing multiply with power", () => {
    const nodes: PaletteNode[] = [
      { id: "add", title: "Add", category: "math", pins: [], searchAliases: ["+", "a + b"] },
      { id: "multiply", title: "Multiply", category: "math", pins: [], searchAliases: ["*", "×", "a * b"] },
      { id: "power", title: "Power", category: "math", pins: [], searchAliases: ["**", "^", "pow(a, b)"] },
      { id: "sqrt", title: "Square Root", category: "math", pins: [], searchAliases: ["√", "sqrt(x)"] },
    ];
    const onAddNode = vi.fn();
    const { getByPlaceholderText, getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={onAddNode} />,
    );
    const search = getByPlaceholderText("Search nodes");
    for (const [query, expectedId] of [
      ["+", "add"],
      ["*", "multiply"],
      ["×", "multiply"],
      ["**", "power"],
      ["√", "sqrt"],
      [" A+B ", "add"],
      [" POW ( A, B ) ", "power"],
      ["SQRT (x)", "sqrt"],
      ["square root", "sqrt"],
    ]) {
      fireEvent.change(search, { target: { value: query } });
      expect(itemIds()).toEqual([`node-palette-item-${expectedId}`]);
      expect(getByTestId("node-palette-category-math").textContent).toBe("Math1");
    }
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onAddNode).toHaveBeenCalledWith(nodes[3]);
  });

  it("keeps symbol searches inside pin-compatible results until context sensitivity is disabled", () => {
    const compatible = { ...log, searchAliases: ["+"] };
    const incompatible = { ...begin, searchAliases: ["+"] };
    const { getByPlaceholderText, getByTestId, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[compatible, incompatible]}
        onAddNode={() => {}} filterPin={execOut} />,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "+" } });
    expect(getByTestId("node-palette-item-debug.log")).toBeTruthy();
    expect(queryByTestId("node-palette-item-flow.event.beginPlay")).toBeNull();
    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(getByTestId("node-palette-item-flow.event.beginPlay")).toBeTruthy();
  });

  it("hides out-of-context members while Context Sensitive is on, unless a dragged pin reaches them", () => {
    const guardTarget: SerializedPin = {
      id: "target",
      name: "Target",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Guard" },
    };
    const setAlert: PaletteNode = {
      id: "variables.set:Guard:Alert",
      title: "Set Alert",
      category: "Variables",
      pins: [execIn, execOut, guardTarget],
      outOfContext: true,
    };
    const props = { onOpenChange: vi.fn(), paletteNodes: [log, setAlert], onAddNode: vi.fn() };
    const { getByTestId, queryByTestId, rerender } = render(<NodePalette open {...props} />);
    expect(itemIds()).toEqual(["node-palette-item-debug.log"]);
    expect(queryByTestId("node-palette-category-Variables")).toBeNull();

    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(itemIds()).toEqual([
      "node-palette-item-debug.log",
      "node-palette-item-variables.set:Guard:Alert",
    ]);

    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    rerender(<NodePalette open {...props} filterPin={execOut} />);
    expect(getByTestId("node-palette-context-sensitive").getAttribute("aria-checked")).toBe("true");
    expect(itemIds()).toEqual([
      "node-palette-item-debug.log",
      "node-palette-item-variables.set:Guard:Alert",
    ]);
  });

  it("shows readable category labels and sorts categories by them", () => {
    const nodes = [
      { ...log, category: "uv" },
      { ...begin, category: "math.vector" },
    ];
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} />,
    );
    expect(getByTestId("node-palette-category-math.vector").textContent).toBe("Math Vector1");
    expect(getByTestId("node-palette-category-uv").textContent).toBe("UV1");
    const categories = [...document.querySelectorAll('[data-testid^="node-palette-category-"]')];
    expect(categories.map((el) => el.textContent)).toEqual(["Math Vector1", "UV1"]);
    expect(itemIds()).toEqual([
      "node-palette-item-flow.event.beginPlay",
      "node-palette-item-debug.log",
    ]);
  });

  function manyNodes(count: number): PaletteNode[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `n${index}`,
      title: `Node ${index}`,
      category: "Math",
      pins: [],
    }));
  }

  const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );

  function stubPaletteBodyHeight(height: number) {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        if (
          (this as HTMLElement).getAttribute?.("data-testid") ===
          "node-palette-body"
        ) {
          return height;
        }
        return clientHeightDescriptor?.get?.call(this) ?? 0;
      },
    });
  }

  afterEach(() => {
    if (clientHeightDescriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        "clientHeight",
        clientHeightDescriptor,
      );
    } else Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  });

  it("mounts every palette item when the catalog body height is 0", () => {
    render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={manyNodes(80)} onAddNode={() => {}} />,
    );
    expect(paletteItems()).toHaveLength(80);
    expect(document.querySelector('[data-testid="node-palette-item-n79"]')).toBeTruthy();
  });

  it("mounts only viewport-near rows for a ~1000-node palette", () => {
    stubPaletteBodyHeight(440);
    const { getByTestId, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={manyNodes(1000)} onAddNode={() => {}} />,
    );
    const mounted = paletteItems();
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(40);
    expect(queryByTestId("node-palette-item-n0")).toBeTruthy();
    expect(queryByTestId("node-palette-item-n999")).toBeNull();
    expect(getByTestId("node-palette-category-Math").textContent).toContain("1000");
  });

  it("search finds the last item without mounting the full palette", () => {
    stubPaletteBodyHeight(440);
    const { getByPlaceholderText, getByTestId, queryByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={manyNodes(1000)} onAddNode={() => {}} />,
    );
    act(() => {
      fireEvent.change(getByPlaceholderText("Search nodes"), {
        target: { value: "Node 999" },
      });
    });
    expect(getByTestId("node-palette-item-n999")).toBeTruthy();
    expect(queryByTestId("node-palette-item-n0")).toBeNull();
    expect(paletteItems()).toHaveLength(1);
  });

  const boolOut: SerializedPin = {
    id: "value",
    name: "value",
    kind: "data",
    direction: "out",
    type: { kind: "bool" },
  };
  const boolIn: SerializedPin = {
    id: "condition",
    name: "condition",
    kind: "data",
    direction: "in",
    type: { kind: "bool" },
  };
  const wildcardIn: SerializedPin = {
    id: "message",
    name: "message",
    kind: "data",
    direction: "in",
    type: { kind: "boxedWildcard" },
  };
  const print: PaletteNode = {
    id: "debug.print",
    title: "Print",
    category: "Debug",
    pins: [execIn, wildcardIn],
  };
  const branch: PaletteNode = {
    id: "flow.branch",
    title: "Branch",
    category: "flow",
    pins: [execIn, boolIn],
  };
  const and: PaletteNode = {
    id: "logic.and",
    title: "AND",
    category: "logic",
    pins: [
      { id: "a", name: "A", kind: "data", direction: "in", type: { kind: "bool" } },
      { id: "b", name: "B", kind: "data", direction: "in", type: { kind: "bool" } },
    ],
  };

  it("titles the menu Add Node without a pin-type subtitle", () => {
    const { getByText, queryByText, container } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[print, branch]} onAddNode={() => {}} filterPin={boolOut} />,
    );
    expect(getByText("Add Node")).toBeTruthy();
    expect(queryByText(/Compatible with/)).toBeNull();
    expect(container.querySelector('[data-slot="dialog-description"]')).toBeNull();
  });

  it("lists pin-filtered suggestions in relevance order with their category labels", () => {
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[print, branch]} onAddNode={() => {}} filterPin={boolOut} />,
    );
    expect(itemIds()).toEqual([
      "node-palette-item-flow.branch",
      "node-palette-item-debug.print",
    ]);
    expect(getByTestId("node-palette-item-flow.branch").textContent).toMatch(/Flow/i);
  });

  it("ranks Branch above AND when source pins include Exec and Bool", () => {
    render(
      <NodePalette
        open
        onOpenChange={() => {}}
        paletteNodes={[print, and, branch]}
        onAddNode={() => {}}
        filterPin={boolOut}
        sourcePins={[execOut, boolOut]}
      />,
    );
    expect(itemIds()).toEqual([
      "node-palette-item-flow.branch",
      "node-palette-item-logic.and",
      "node-palette-item-debug.print",
    ]);
  });
});

describe("NodePalette Class member categories", () => {
  // Hero inherits Actor; Cable is unrelated.
  const hierarchy = {
    isSubclassOf: (child: string, parent: string) =>
      child === parent || parent === "Object" || (child === "Hero" && parent === "Actor"),
  };
  const assignable = (outgoing: SerializedPin, incoming: SerializedPin) =>
    isAssignable(outgoing.type as PinType, incoming.type as PinType, { hierarchy });
  const dataPin = (id: string, direction: "in" | "out", type: SerializedPin["type"]): SerializedPin =>
    ({ id, name: id, kind: "data", direction, type });
  const objectPin = (direction: "in" | "out", classId: string, id = "target") =>
    dataPin(id, direction, { kind: "objectRef", classId });
  const member = (id: string, title: string, category: string, owner: string): PaletteNode => ({
    id,
    title,
    category,
    pins: [objectPin("in", owner), dataPin("value", "out", { kind: "float" })],
    targetPinId: "target",
    memberOfClassId: owner,
  });
  // Create Event for a dispatcher: its Object input takes any object, but a drag
  // may only connect to its Event output, so an object drag lists it only with
  // Context Sensitive off, and never as a member of the dragged class.
  const createEvent: PaletteNode = {
    id: "flow.delegate.create:for:Lamp:On Lit",
    title: "Create Event for On Lit",
    category: "eventDispatchers",
    pins: [objectPin("in", "Object", "object"), dataPin("event", "out", { kind: "delegate" })],
    targetPinId: "object",
    dragConnectPinIds: ["event"],
  };
  const heroHealth = member("variables.get:Hero:Health", "Get Health", "variables", "Hero");
  const heroJump = member("functions.call:Hero:Jump", "Jump", "functions", "Hero");
  const actorHide = member("functions.call:Actor:Hide", "Hide", "functions", "Actor");
  const heroDied = member("dispatchers.bind:Hero:Died", "Bind Died", "eventDispatchers", "Hero");
  const cableLength = member("variables.get:Cable:Length", "Get Length", "variables", "Cable");
  // The graph's own variable: no Target.
  const ownScore: PaletteNode = {
    id: "variables.get:Door:Score",
    title: "Get Score",
    category: "variables",
    pins: [dataPin("value", "out", { kind: "float" })],
  };
  // An engine API row taking an Actor Target, outside the member categories.
  const location: PaletteNode = { ...member("actor.getLocation", "Get Actor Location", "transform", "Actor") };
  const castHero: PaletteNode = {
    id: "casting.cast:Hero",
    nodeType: "casting.cast",
    title: "Cast to Hero",
    category: "casting",
    pins: [objectPin("in", "Object", "object"), objectPin("out", "Hero", "result")],
    defaultData: { "default:class": "Hero" },
  };
  const nodes = [heroHealth, heroJump, actorHide, heroDied, cableLength, ownScore, location, castHero, createEvent];
  const heroOut = objectPin("out", "Hero", "value");

  const rowCategory = (id: string) =>
    document.querySelector(`[data-testid="node-palette-item-${id}"]`)?.lastElementChild?.textContent;
  const categoryOf = (id: string) => {
    const rows = [...document.querySelectorAll('[role="treeitem"]')];
    const index = rows.findIndex((row) => row.getAttribute("data-testid") === `node-palette-item-${id}`);
    const heading = rows.slice(0, index).reverse().find((row) => row.getAttribute("aria-expanded") !== null);
    return heading?.getAttribute("data-testid");
  };

  it("labels the dragged class's and its ancestors' members Class Variables / Class Functions in the suggestions", () => {
    render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} filterPin={heroOut} pinCompatibility={assignable} />,
    );
    expect(rowCategory("variables.get:Hero:Health")).toBe("Class Variables");
    expect(rowCategory("functions.call:Hero:Jump")).toBe("Class Functions");
    expect(rowCategory("functions.call:Actor:Hide")).toBe("Class Functions");
    expect(rowCategory("dispatchers.bind:Hero:Died")).toBe("Class Event Dispatchers");
    expect(rowCategory("actor.getLocation")).toBe("Transform");
    expect(rowCategory("casting.cast:Hero")).toBe("Casting");
    expect(document.querySelector('[data-testid="node-palette-item-flow.delegate.create:for:Lamp:On Lit"]')).toBeNull();
    expect(document.querySelector('[data-testid="node-palette-item-variables.get:Cable:Length"]')).toBeNull();
  });

  it("groups them under their own Class categories with Context Sensitive off and adds the original row", () => {
    const onAddNode = vi.fn();
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={onAddNode} filterPin={heroOut} pinCompatibility={assignable} />,
    );
    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(categoryOf("variables.get:Hero:Health")).toBe("node-palette-category-Class Variables");
    expect(categoryOf("functions.call:Actor:Hide")).toBe("node-palette-category-Class Functions");
    expect(categoryOf("variables.get:Cable:Length")).toBe("node-palette-category-variables");
    expect(categoryOf("variables.get:Door:Score")).toBe("node-palette-category-variables");
    expect(categoryOf("flow.delegate.create:for:Lamp:On Lit")).toBe("node-palette-category-eventDispatchers");
    expect(getByTestId("node-palette-category-Class Variables").textContent).toMatch(/^Class Variables1$/);

    fireEvent.click(getByTestId("node-palette-item-variables.get:Hero:Health"));
    expect(onAddNode).toHaveBeenCalledWith(heroHealth);
  });

  it("lists the Class categories before the A-Z ones in the tree", () => {
    const { getByTestId } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} filterPin={heroOut} pinCompatibility={assignable} />,
    );
    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    const categories = [...document.querySelectorAll('[data-testid^="node-palette-category-"]')].map((el) =>
      el.getAttribute("data-testid")!.slice("node-palette-category-".length),
    );
    expect(categories).toEqual([
      "Class Event Dispatchers",
      "Class Functions",
      "Class Variables",
      "casting",
      "eventDispatchers",
      "transform",
      "variables",
    ]);
  });

  it("finds a Class row by its plain category name", () => {
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} filterPin={heroOut} pinCompatibility={assignable} />,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "dispatchers" } });
    expect(rowCategory("dispatchers.bind:Hero:Died")).toBe("Class Event Dispatchers");
  });

  it("keeps plain labels without a dragged pin and for an input-side drag", () => {
    const { getByTestId, queryByTestId, rerender } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} pinCompatibility={assignable} />,
    );
    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(queryByTestId("node-palette-category-Class Variables")).toBeNull();
    expect(categoryOf("variables.get:Hero:Health")).toBe("node-palette-category-variables");

    rerender(
      <NodePalette open onOpenChange={() => {}} paletteNodes={nodes} onAddNode={() => {}} filterPin={objectPin("in", "Hero", "value")} pinCompatibility={assignable} />,
    );
    expect(queryByTestId("node-palette-category-Class Variables")).toBeNull();
    expect(queryByTestId("node-palette-category-Class Functions")).toBeNull();
  });

  it("labels a dragged Structure's Make and Break rows Class Variables", () => {
    const structRow = (id: string, title: string, guid: string, direction: "in" | "out"): PaletteNode => ({
      id: `${id}:${guid}`,
      nodeType: id,
      title,
      category: "struct",
      pins: [dataPin("value", direction, { kind: "structRef", guid })],
      defaultData: { structGuid: guid },
    });
    const breakStats = structRow("struct.break", "Break Stats", "stats-guid", "in");
    const breakLoot = structRow("struct.break", "Break Loot", "loot-guid", "in");
    const { getByTestId } = render(
      <NodePalette
        open
        onOpenChange={() => {}}
        paletteNodes={[breakStats, breakLoot]}
        onAddNode={() => {}}
        filterPin={dataPin("out", "out", { kind: "structRef", guid: "stats-guid" })}
      />,
    );
    expect(rowCategory("struct.break:stats-guid")).toBe("Class Variables");
    fireEvent.click(getByTestId("node-palette-context-sensitive"));
    expect(categoryOf("struct.break:stats-guid")).toBe("node-palette-category-Class Variables");
    expect(categoryOf("struct.break:loot-guid")).toBe("node-palette-category-struct");
  });
});

function itemIds() {
  return [...document.querySelectorAll('[data-testid^="node-palette-item-"]')].map((el) => el.getAttribute("data-testid"));
}

describe("NodePalette documentation", () => {
  function docsHost(opened: { target: DocumentationTarget; newTab?: boolean }[]): DocumentationHost {
    return {
      canOpen: (target) => target.kind === "node" && target.nodeId === "debug.log",
      open: (target, options) => opened.push({ target, newTab: options?.newTab }),
      gesture: (event) => (event.altKey && event.button === 0 ? { newTab: event.shiftKey } : null),
      selectionKey: (event) => (event.key === "F1" ? { newTab: event.shiftKey } : null),
      nodeSummary: (graph, nodeId) => (graph === "script" && nodeId === "debug.log" ? "Writes a line to the Output Log." : undefined),
      pinDescription: () => undefined,
    };
  }

  it("describes rows with their node page's summary, finds them by it, and hands the host its own row", () => {
    const onAddNode = vi.fn();
    const { getByPlaceholderText, getByTestId } = render(
      <DocumentationContext.Provider value={docsHost([])}>
        <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} documentationGraph="script" onAddNode={onAddNode} />
      </DocumentationContext.Provider>,
    );
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "output log" } });
    const row = getByTestId("node-palette-item-debug.log");
    expect(itemIds()).toEqual(["node-palette-item-debug.log"]);
    expect(row.getAttribute("aria-description")).toBe("Writes a line to the Output Log.");
    fireEvent.click(row);
    expect(onAddNode).toHaveBeenCalledWith(log);
  });

  it("keeps a host's own description and shows none without the node reference", () => {
    const own = { ...log, description: "Host text." };
    const { getByTestId, unmount } = render(
      <DocumentationContext.Provider value={docsHost([])}>
        <NodePalette open onOpenChange={() => {}} paletteNodes={[own]} documentationGraph="script" onAddNode={() => {}} />
      </DocumentationContext.Provider>,
    );
    expect(getByTestId("node-palette-item-debug.log").getAttribute("aria-description")).toBe("Host text.");
    unmount();
    const { getByTestId: get } = render(
      <DocumentationContext.Provider value={docsHost([])}>
        <NodePalette open onOpenChange={() => {}} paletteNodes={[log]} onAddNode={() => {}} />
      </DocumentationContext.Provider>,
    );
    expect(get("node-palette-item-debug.log").getAttribute("aria-description")).toBeNull();
  });

  it("opens a row's page from its context menu and with Alt+Click, without adding the node", () => {
    const opened: { target: DocumentationTarget; newTab?: boolean }[] = [];
    const onAddNode = vi.fn();
    const onOpenChange = vi.fn();
    const { getByTestId, queryByTestId } = render(
      <DocumentationContext.Provider value={docsHost(opened)}>
        <NodePalette open onOpenChange={onOpenChange} paletteNodes={[log, begin]} documentationGraph="script" onAddNode={onAddNode} />
      </DocumentationContext.Provider>,
    );
    const target = { kind: "node", graph: "script", nodeId: "debug.log" };

    fireEvent.contextMenu(getByTestId("node-palette-item-debug.log"));
    fireEvent.click(getByTestId("open-documentation"));
    expect(opened).toEqual([{ target, newTab: undefined }]);

    const row = getByTestId("node-palette-item-debug.log");
    fireEvent.pointerDown(row, { altKey: true, shiftKey: true, button: 0 });
    fireEvent.click(row, { altKey: true, shiftKey: true, button: 0 });
    expect(opened[1]).toEqual({ target, newTab: true });
    expect(onAddNode).not.toHaveBeenCalled();

    // A row without a page offers nothing and adds as usual.
    const other = queryByTestId("node-palette-item-flow.event.beginPlay");
    if (other) {
      fireEvent.contextMenu(other);
      fireEvent.pointerDown(other, { altKey: true, button: 0 });
      fireEvent.click(other, { altKey: true, button: 0 });
      expect(opened).toHaveLength(2);
    }
  });

  it("opens the highlighted row's page, or the hovered row's, with Open Documentation for Selection", () => {
    const opened: { target: DocumentationTarget; newTab?: boolean }[] = [];
    const onAddNode = vi.fn();
    const { getByPlaceholderText, getByTestId } = render(
      <DocumentationContext.Provider value={docsHost(opened)}>
        <NodePalette open onOpenChange={() => {}} paletteNodes={[log, begin]} documentationGraph="script" onAddNode={onAddNode} />
      </DocumentationContext.Provider>,
    );
    const target = { kind: "node", graph: "script", nodeId: "debug.log" };
    const search = getByPlaceholderText("Search nodes");
    fireEvent.change(search, { target: { value: "output log" } });
    fireEvent.keyDown(search, { key: "F1" });
    expect(opened).toEqual([{ target, newTab: false }]);

    fireEvent.change(search, { target: { value: "" } });
    fireEvent.pointerMove(getByTestId("node-palette-item-debug.log"), { pointerType: "mouse" });
    fireEvent.keyDown(search, { key: "F1", shiftKey: true });
    expect(opened[1]).toEqual({ target, newTab: true });
    expect(onAddNode).not.toHaveBeenCalled();
  });
});

describe("NodePalette Suggested category", () => {
  const numberOut: SerializedPin = { id: "out", name: "Out", kind: "data", direction: "out", type: { kind: "float" } };
  const numberIn: SerializedPin = { ...numberOut, id: "a", name: "A", direction: "in" };
  const row = (id: string, category: string, weight?: number): PaletteNode => ({
    id,
    title: id[0]!.toUpperCase() + id.slice(1),
    category,
    pins: [numberIn, numberOut],
    ...(weight === undefined ? {} : { weight }),
  });
  // Catalog order on purpose differs from weight order.
  const palette = [
    row("voronoi", "Noise", 3),
    row("clamp", "Math", 7),
    row("multiply", "Math", 9),
    row("sample", "Texture", 9),
    row("divide", "Math", 8),
    row("ddx", "Derivative", 1),
  ];
  const testIds = () =>
    [...document.querySelectorAll('[data-testid^="node-palette-item-"]')].map((el) => el.getAttribute("data-testid")!);
  const suggested = () =>
    testIds().filter((id) => id.startsWith("node-palette-item-suggested:")).map((id) => id.replace("node-palette-item-suggested:", ""));
  const categories = () =>
    [...document.querySelectorAll('[data-testid^="node-palette-category-"]')].map((el) =>
      el.getAttribute("data-testid")!.replace("node-palette-category-", ""),
    );

  it("leads the tree with the heaviest rows, which stay in their own categories too, under unique test ids", () => {
    render(<NodePalette open onOpenChange={() => {}} paletteNodes={palette} onAddNode={() => {}} />);
    expect(categories()).toEqual(["Suggested", "Derivative", "Math", "Noise", "Texture"]);
    // Weight 7 or more, heaviest first, catalog order within a weight.
    expect(suggested()).toEqual(["multiply", "sample", "divide", "clamp"]);
    expect(testIds()).toContain("node-palette-item-multiply");
    expect(new Set(testIds()).size).toBe(testIds().length);
  });

  it("lists learned rows first, best first, then fills up to eight with staples, each row once", () => {
    const heavy = Array.from({ length: 8 }, (_, index) => row(`heavy${index}`, "Heavy", 9));
    const learnedScores = new Map([["ddx", 1.25], ["voronoi", 3], ["heavy3", 2], ["clamp", 0.25]]);
    render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={[...heavy, ...palette]} learnedScores={learnedScores} onAddNode={() => {}} />,
    );
    // Clamp's 0.25 is under the learned threshold of 0.5; heavy3 is learned, so the staples skip it.
    expect(suggested()).toEqual(["voronoi", "heavy3", "ddx", "heavy0", "heavy1", "heavy2", "heavy4", "heavy5"]);
  });

  it("shows a Suggested copy like its row and adds the original row when it is picked", () => {
    const onAddNode = vi.fn();
    // Material rows: the kind icon reads the category, which the copy's Suggested category must not change.
    const material = (node: PaletteNode): PaletteNode => ({ ...node, defaultData: { __material: true } });
    const texture = material({ ...palette[3]!, id: "texture.sample", title: "Texture Sample", category: "Texture" });
    const rows = [...palette.slice(0, 3).map(material), texture];
    const { getByTestId } = render(<NodePalette open onOpenChange={() => {}} paletteNodes={rows} onAddNode={onAddNode} />);
    const chip = (testId: string) => getByTestId(testId).querySelector('[aria-hidden="true"]')!.innerHTML;
    expect(chip("node-palette-item-suggested:texture.sample")).toBe(chip("node-palette-item-texture.sample"));
    expect(chip("node-palette-item-suggested:texture.sample")).not.toBe(chip("node-palette-item-multiply"));
    fireEvent.click(getByTestId("node-palette-item-suggested:texture.sample"));
    expect(onAddNode).toHaveBeenCalledTimes(1);
    expect(onAddNode.mock.calls[0]![0]).toBe(texture);
  });

  it("leaves the copies out of typed search and orders ties by learned score, then weight", () => {
    const learnedScores = new Map([["divide", 0.5]]);
    const { getByPlaceholderText } = render(
      <NodePalette open onOpenChange={() => {}} paletteNodes={palette} learnedScores={learnedScores} onAddNode={() => {}} />,
    );
    // Clamp, Multiply and Divide match "math" only through their category (one tier, in catalog order Clamp,
    // Multiply, Divide): learned Divide first, then by weight.
    fireEvent.change(getByPlaceholderText("Search nodes"), { target: { value: "math" } });
    expect(suggested()).toEqual([]);
    expect(categories()).not.toContain("Suggested");
    expect(testIds()).toEqual(["divide", "multiply", "clamp"].map((id) => `node-palette-item-${id}`));
  });

  it("is absent with nothing learned and no staples, and from the flat list of a dragged pin", () => {
    const plain = palette.map((node) => ({ ...node, weight: undefined }));
    render(<NodePalette open onOpenChange={() => {}} paletteNodes={plain} onAddNode={() => {}} />);
    expect(categories()).not.toContain("Suggested");
    cleanup();
    render(<NodePalette open onOpenChange={() => {}} paletteNodes={palette} filterPin={numberOut} onAddNode={() => {}} />);
    expect(suggested()).toEqual([]);
  });

  it("lists Suggested first in the panel's category sidebar with its count", () => {
    const host = document.createElement("div");
    document.body.append(host);
    try {
      const { getByTestId } = render(
        <NodePalette open onOpenChange={() => {}} paletteNodes={palette} onAddNode={() => {}} presentation="panel" container={{ current: host }} />,
      );
      const sidebar = [...getByTestId("node-palette-sidebar").querySelectorAll("button")].map((button) => button.textContent);
      expect(sidebar).toEqual(["All Categories10", "Suggested4", "Derivative1", "Math3", "Noise1", "Texture1"]);
      fireEvent.click(getByTestId("node-palette-sidebar-Suggested"));
      expect(suggested()).toEqual(["multiply", "sample", "divide", "clamp"]);
    } finally {
      host.remove();
    }
  });
});
