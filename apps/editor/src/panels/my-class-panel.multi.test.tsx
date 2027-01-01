import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createText3DComponent, type SerializedGraph } from "@haptic/core";
import { MyClassPanel } from "./my-class-panel";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { GraphEditingProvider, useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { KeybindProvider } from "../context/keybind-context";
import { addClassMember, addVariableAccessNode, ensureEventNodeOnGraph } from "../lib/class-members";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

type PointerInit = {
  clientX?: number;
  clientY?: number;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  pointerType?: "mouse" | "touch";
  pointerId?: number;
};

/** jsdom has no PointerEvent; a MouseEvent with pointer fields drives TreeView. */
function dispatchPointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  init: PointerInit = {},
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 10,
    clientY: init.clientY ?? 10,
    ctrlKey: init.ctrlKey ?? false,
    shiftKey: init.shiftKey ?? false,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  Object.defineProperty(event, "isPrimary", { value: (init.pointerId ?? 1) === 1 });
  act(() => {
    target.dispatchEvent(event);
  });
}

function click(id: string, init: PointerInit = {}): void {
  const row = screen.getByTestId(`tree-row-${id}`);
  dispatchPointer(row, "pointerdown", init);
  dispatchPointer(row, "pointerup", init);
}

const applyGraphChange = vi.hoisted(() =>
  vi.fn<(id: string, graph: SerializedGraph) => Promise<boolean>>(async () => true),
);
const harness = vi.hoisted(() => ({
  path: "assets/Hero.class.hasset",
  graphs: {} as Record<string, SerializedGraph>,
  assets: [] as Array<{ path: string; header: { type: string; name: string; guid: string; parentClass?: string } }>,
  /** Other open documents, as tabs with unsaved content. */
  others: [] as Array<{ path: string; label: string; graph: SerializedGraph }>,
}));

vi.mock("../shell/use-platform-layout", () => ({ usePhoneLayout: () => false, usePhoneTouchSizing: () => false }));
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: `graph:${harness.path}` }),
}));
vi.mock("../context/validation-context", () => ({
  useValidation: () => ({ setFocusDiagnostic: vi.fn() }),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: [
      {
        id: `graph:${harness.path}`,
        ref: { kind: "graph", path: harness.path, label: harness.path },
        content: harness.graphs[harness.path],
        layout: null,
        dirty: false,
      },
      ...harness.others.map((other) => ({
        id: `graph:${other.path}`,
        ref: { kind: "graph" as const, path: other.path, label: other.label },
        content: other.graph,
        layout: null,
        dirty: true,
      })),
    ],
    applyGraphChange,
    assetRegistry: { list: () => harness.assets },
  })),
);

const EVENT_PINS = [{ name: "Damage", typeId: "float", direction: "out" as const }];

function heroGraph(): SerializedGraph {
  let graph: SerializedGraph = { nodes: [], edges: [] };
  graph = addClassMember(graph, "function", "Jump", () => "fn-jump");
  graph = addClassMember(graph, "variable", "Health", () => "var-health", {
    typeId: "float",
    defaultValue: 100,
  });
  graph = {
    ...graph,
    members: graph.members!.map((member) =>
      member.id === "var-health" ? { ...member, category: "Stats" } : member,
    ),
  };
  graph = addClassMember(graph, "variable", "Mana", () => "var-mana", { typeId: "int", defaultValue: 5 });
  graph = addClassMember(graph, "variable", "Pawn", () => "var-pawn", {
    typeId: "object",
    typeClassId: "Actor",
  });
  graph = ensureEventNodeOnGraph(graph, "flow.event.beginPlay", { idFactory: () => "evt-begin" });
  graph = addClassMember(graph, "event", "On Hit", () => "evt-hit", { pins: EVENT_PINS });
  graph = addClassMember(graph, "interface", "Damageable", () => "if-1", { assetGuid: "guid-1" });
  return graph;
}

function enemyGraph(): SerializedGraph {
  let graph: SerializedGraph = { nodes: [], edges: [] };
  graph = addClassMember(graph, "variable", "Health", () => "enemy-health", { typeId: "float" });
  graph = ensureEventNodeOnGraph(graph, "flow.event.beginPlay", { idFactory: () => "enemy-begin" });
  return graph;
}

function Probe() {
  const { activeFunctionId } = useGraphEditing();
  const { selectedMemberId, selectedNodeIds } = useGraphSelection();
  return (
    <output data-testid="probe">
      {JSON.stringify({ member: selectedMemberId, nodes: selectedNodeIds, fn: activeFunctionId })}
    </output>
  );
}

/** What the open graph's canvas reports: its free spot in view (null while not laid out), or no canvas at all. */
const view = { registered: true, position: null as { x: number; y: number } | null };
const canvas = {
  containsClientPoint: (clientX: number) => clientX >= 200,
  clientToFlow: (clientX: number, clientY: number) => ({ x: clientX - 200, y: clientY }),
  freeViewPosition: () => view.position,
};
function Canvas() {
  const { setCanvasDropApi } = useGraphEditing();
  useEffect(() => {
    if (!view.registered) return;
    setCanvasDropApi(canvas);
    return () => setCanvasDropApi(null);
  }, [setCanvasDropApi]);
  return null;
}

function panel() {
  return (
    <KeybindProvider>
      <EditorSessionStateProvider>
        <GraphEditingProvider>
          <Canvas />
          <Probe />
          <MyClassPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </EditorSessionStateProvider>
    </KeybindProvider>
  );
}

function renderPanel(graph = heroGraph()) {
  harness.path = "assets/Hero.class.hasset";
  harness.graphs = {
    "assets/Hero.class.hasset": graph,
    "assets/Enemy.class.hasset": enemyGraph(),
  };
  const view = render(panel());
  const tree = screen.getByTestId("my-blueprint-tree");
  tree.getBoundingClientRect = () =>
    ({ top: 0, left: 0, right: 180, bottom: 400, width: 180, height: 400 }) as DOMRect;
  return view;
}

const selected = () =>
  screen
    .getAllByRole("treeitem")
    .filter((row) => row.getAttribute("aria-selected") === "true")
    .map((row) => row.getAttribute("data-testid")!.replace("tree-row-", ""));

const probe = () => JSON.parse(screen.getByTestId("probe").textContent!) as {
  member: string | null;
  nodes: string[];
  fn: string | null;
};

/** The menu's labels, without the chord an item shows beside its label. */
const menuLabels = () =>
  screen
    .getAllByRole("menuitem")
    .map((item) => item.querySelector(".context-menu-item-label")!.textContent);

const menuItem = (name: string) =>
  screen.getAllByRole("menuitem").find((item) => item.querySelector(".context-menu-item-label")!.textContent === name)! as HTMLButtonElement;

/** The nodes a drop added to the open graph or to the open function, by title. */
const addedTitles = (graph: SerializedGraph) =>
  [...graph.nodes, ...Object.values(graph.functionGraphs ?? {}).flatMap((slice) => slice.nodes)]
    .filter((node) => /^(functions\.call|variables\.|flow\.event\.call)/.test(node.type))
    .map((node) => node.data.title);

function openMenu(id: string) {
  fireEvent.contextMenu(screen.getByTestId(`tree-row-${id}`), { clientX: 20, clientY: 30 });
}

function pressChord(target: Element, key: string) {
  fireEvent.keyDown(target, { key, code: `Key${key.toUpperCase()}`, ctrlKey: true });
}

beforeEach(() => {
  harness.graphs = {};
  harness.assets = [];
  harness.others = [];
  view.registered = true;
  view.position = null;
  applyGraphChange.mockImplementation(async (id, graph) => {
    harness.graphs[id.replace(/^graph:/, "")] = graph;
    return true;
  });
});

afterEach(() => {
  cleanup();
  applyGraphChange.mockClear();
  vi.useRealTimers();
});

describe("Class tree multi-selection", () => {
  it("toggles an entry with Ctrl click and keeps the graph on the one last chosen", () => {
    renderPanel();
    click("var-health");
    expect(selected()).toEqual(["var-health"]);
    click("var-pawn", { ctrlKey: true });
    expect(selected()).toEqual(["var-health", "var-pawn"]);
    expect(probe().member).toBe("var-pawn");
    click("var-health", { ctrlKey: true });
    expect(selected()).toEqual(["var-pawn"]);
    expect(screen.getByRole("tree").getAttribute("aria-multiselectable")).toBe("true");
  });

  it("selects a range in visible tree order with Shift click, never the section or folder rows", () => {
    renderPanel();
    click("fn-jump");
    expect(probe()).toMatchObject({ member: "fn-jump", fn: "fn-jump" });
    click("var-pawn", { shiftKey: true });
    // Visible order: Functions, Variables > Stats folder > Health, Mana, Pawn.
    expect(selected()).toEqual(["fn-jump", "var-health", "var-mana", "var-pawn"]);
    expect(probe().member).toBe("var-pawn");
    // A range can also run upwards from the same anchor.
    click("evt-begin");
    click("var-mana", { shiftKey: true });
    expect(selected()).toEqual(["var-mana", "var-pawn", "evt-begin"]);
  });

  it("extends the selection with Shift+Arrow and moves it with the arrows", () => {
    renderPanel();
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(selected()).toEqual(["fn-jump"]);
    for (let step = 0; step < 3; step += 1) fireEvent.keyDown(tree, { key: "ArrowDown", shiftKey: true });
    // Section and folder rows are passed over, not selected, and the range keeps its start.
    expect(selected()).toEqual(["fn-jump", "var-health"]);
    fireEvent.keyDown(tree, { key: "ArrowDown", shiftKey: true });
    expect(selected()).toEqual(["fn-jump", "var-health", "var-mana"]);
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(selected()).toEqual(["var-pawn"]);
  });

  it("replaces the group with a plain click", () => {
    renderPanel();
    click("var-health");
    click("var-mana", { ctrlKey: true });
    click("var-pawn");
    expect(selected()).toEqual(["var-pawn"]);
  });
});

describe("Class tree touch multi-selection", () => {
  it("selects the range up to a row tapped with a second finger", () => {
    renderPanel();
    click("var-health", { pointerType: "touch" });
    // One finger rests on a row, a second taps another.
    const resting = screen.getByTestId("tree-row-var-health");
    const tapped = screen.getByTestId("tree-row-var-pawn");
    dispatchPointer(resting, "pointerdown", { pointerType: "touch", pointerId: 1 });
    dispatchPointer(tapped, "pointerdown", { pointerType: "touch", pointerId: 2 });
    dispatchPointer(tapped, "pointerup", { pointerType: "touch", pointerId: 2 });
    expect(selected()).toEqual(["var-health", "var-mana", "var-pawn"]);
  });

  it("adds an entry from the menu a long press opens, keeping what was selected", () => {
    vi.useFakeTimers();
    renderPanel();
    click("var-health", { pointerType: "touch" });
    const row = screen.getByTestId("tree-row-evt-hit");
    dispatchPointer(row, "pointerdown", { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    // The hold replaced the selection, as it does for a single entry ...
    expect(selected()).toEqual(["evt-hit"]);
    // ... and Select puts the previous selection back with it.
    fireEvent.click(screen.getByTestId("class-menu-select"));
    expect(selected()).toEqual(["var-health", "evt-hit"]);
    dispatchPointer(row, "pointerup", { pointerType: "touch" });
  });

  it("removes an entry of a group from the menu with Deselect", () => {
    renderPanel();
    click("var-health");
    click("var-mana", { ctrlKey: true });
    openMenu("var-mana");
    fireEvent.click(screen.getByTestId("class-menu-deselect"));
    expect(selected()).toEqual(["var-health"]);
  });
});

describe("Class tree context menu", () => {
  it("acts on the group of a selected entry: Copy, Paste, Duplicate and Delete, without single-entry items", () => {
    renderPanel();
    click("fn-jump");
    click("var-health", { ctrlKey: true });
    click("evt-begin", { ctrlKey: true });
    openMenu("var-health");
    expect(selected()).toEqual(["fn-jump", "var-health", "evt-begin"]);
    expect(menuLabels()).toEqual(["Deselect", "Copy", "Paste", "Duplicate", "Delete"]);
    expect(menuItem("Paste").disabled).toBe(true);
  });

  it("offers no Copy or Duplicate when a Script Interface entry is selected, but still Delete", () => {
    renderPanel();
    click("var-health");
    click("if-1", { ctrlKey: true });
    openMenu("if-1");
    expect(menuLabels()).toEqual(["Deselect", "Paste", "Delete"]);
  });

  it("keeps the single-entry items for one entry and replaces the selection on an unselected one", () => {
    renderPanel();
    click("var-health");
    click("var-mana", { ctrlKey: true });
    openMenu("var-pawn");
    expect(selected()).toEqual(["var-pawn"]);
    expect(menuLabels()).toEqual(["Get", "Set", "Select", "Rename", "Copy", "Paste", "Duplicate", "Delete"]);
  });

  it("never renames an override or an interface implementation, whose names are their declarations'", () => {
    let graph = addClassMember(heroGraph(), "function", "Open", () => "fn-open", { overrides: { classId: "Base", memberId: "base-open" } });
    graph = addClassMember(graph, "function", "Damage", () => "fn-damage", { implementsInterface: { assetGuid: "guid-1", methodId: "damage" } });
    renderPanel(graph);
    openMenu("fn-jump");
    expect(menuLabels()).toContain("Rename");
    fireEvent.keyDown(document.body, { key: "Escape" });
    for (const id of ["fn-open", "fn-damage"]) {
      openMenu(id);
      expect(menuLabels()).toContain("Copy");
      expect(menuLabels()).not.toContain("Rename");
      fireEvent.keyDown(document.body, { key: "Escape" });
    }
  });

  it("offers Copy and Duplicate but no Delete when a component variable is selected", () => {
    const graph = heroGraph();
    graph.components = [createText3DComponent("text-1")];
    renderPanel(graph);
    click("var-health");
    click("component:text-1", { ctrlKey: true });
    openMenu("component:text-1");
    expect(menuLabels()).toEqual(["Deselect", "Copy", "Paste", "Duplicate"]);
  });

  it("offers only Paste on a section row and on the tree background", () => {
    renderPanel();
    openMenu("section-variables");
    expect(menuLabels()).toEqual(["Paste"]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    cleanup();
    renderPanel();
    fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
    expect(menuLabels()).toEqual(["Paste"]);
  });

  it("deletes the whole group as one change", () => {
    renderPanel();
    click("var-health");
    click("var-mana", { ctrlKey: true });
    click("fn-jump", { ctrlKey: true });
    openMenu("fn-jump");
    fireEvent.click(screen.getByTestId("class-menu-delete"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.map((member) => member.name)).toEqual(["Pawn", "On Hit", "Damageable"]);
    expect(Object.keys(next.functionGraphs ?? {})).toEqual([]);
  });
});

describe("Class tree Delete key", () => {
  const pressDelete = (target: Element) => fireEvent.keyDown(target, { key: "Delete", code: "Delete" });

  it("deletes the selected members while the tree has focus, as the menu's Delete does", () => {
    renderPanel();
    click("var-health");
    click("fn-jump", { ctrlKey: true });
    pressDelete(document.activeElement!);
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.map((member) => member.name)).toEqual(["Mana", "Pawn", "On Hit", "Damageable"]);
    expect(Object.keys(next.functionGraphs ?? {})).toEqual([]);
  });

  it("asks first about a referenced member, and Cancel keeps it", () => {
    const graph = addVariableAccessNode(heroGraph(), { id: "var-health", kind: "variable", name: "Health", typeId: "float" }, "get", {
      classId: "Hero",
      idFactory: () => "get-health",
    });
    renderPanel(graph);
    click("var-health");
    pressDelete(document.activeElement!);
    expect(within(screen.getByTestId("delete-references-dialog")).getByRole("heading").textContent).toBe("Delete Health?");
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("does nothing when a selected member cannot be deleted", () => {
    const graph = heroGraph();
    graph.components = [createText3DComponent("text-1")];
    renderPanel(graph);
    click("var-health");
    click("component:text-1", { ctrlKey: true });
    pressDelete(document.activeElement!);
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("leaves the key to the name field while a member is renamed", () => {
    renderPanel();
    openMenu("var-pawn");
    fireEvent.click(menuItem("Rename"));
    const field = screen.getByTestId("tree-rename-var-pawn");
    field.focus();
    pressDelete(field);
    expect(screen.getByTestId("tree-rename-var-pawn")).toBeTruthy();
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("leaves the key alone while focus is outside the tree", () => {
    renderPanel();
    click("var-health");
    (document.activeElement as HTMLElement).blur();
    pressDelete(document.body);
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("shows the shortcut on the menu's Delete", () => {
    renderPanel();
    openMenu("var-health");
    expect(menuItem("Delete").getAttribute("aria-keyshortcuts")).toBe("Delete");
  });
});

describe("Class tree delete reference check", () => {
  /** Hero's own Get Health, and an Enemy tab whose unsaved graph reads Hero's Health. */
  function referencedHealth() {
    const graph = addVariableAccessNode(heroGraph(), { id: "var-health", kind: "variable", name: "Health", typeId: "float" }, "get", {
      classId: "Hero",
      idFactory: () => "get-health",
    });
    harness.others = [{
      path: "assets/Enemy.class.hasset",
      label: "Enemy",
      graph: {
        nodes: [{ id: "enemy-get", type: "variables.get", position: { x: 0, y: 0 }, data: { variableId: "var-health", classId: "Hero", implicitSelf: false } }],
        edges: [],
      },
    }];
    return graph;
  }

  it("asks before deleting a referenced variable, and Cancel leaves the graph alone", async () => {
    renderPanel(referencedHealth());
    openMenu("var-health");
    fireEvent.click(screen.getByTestId("class-menu-delete"));
    const dialog = screen.getByTestId("delete-references-dialog");
    expect(within(dialog).getByRole("heading").textContent).toBe("Delete Health?");
    expect(screen.getByTestId("delete-references-description").textContent).toBe(
      "Health is referenced 2 times in 2 assets. Deleting it removes those nodes in this asset and leaves the references in other assets broken.",
    );
    expect(within(screen.getByTestId("delete-references-list")).getAllByRole("listitem").map((row) => row.textContent))
      .toEqual(["Hero (This Asset)1", "Enemy1"]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("delete-references-cancel")));
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("deletes a referenced variable as one change once Delete is confirmed", () => {
    renderPanel(referencedHealth());
    openMenu("var-health");
    fireEvent.click(screen.getByTestId("class-menu-delete"));
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.some((member) => member.id === "var-health")).toBe(false);
    expect(next.nodes.some((node) => node.id === "get-health")).toBe(false);
  });

  it("does not count references inside a function deleted with the variable", () => {
    const graph = addVariableAccessNode(heroGraph(), { id: "var-health", kind: "variable", name: "Health", typeId: "float" }, "get", {
      classId: "Hero",
      functionId: "fn-jump",
      idFactory: () => "jump-get-health",
    });
    renderPanel(graph);
    click("var-health");
    click("fn-jump", { ctrlKey: true });
    openMenu("fn-jump");
    fireEvent.click(screen.getByTestId("class-menu-delete"));
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
  });
});

describe("Class menu node placement", () => {
  const withDispatcher = () =>
    addClassMember(heroGraph(), "dispatcher", "On Died", () => "disp-died", {
      pins: [{ name: "Killer", typeId: "string", direction: "in" }],
    });
  /** The one node the menu item added to the Event Graph: its type and position. */
  const addedNode = (before: SerializedGraph) => {
    const known = new Set(before.nodes.map((node) => node.id));
    return applyGraphChange.mock.calls[0]![1].nodes
      .filter((node) => !known.has(node.id))
      .map((node) => [node.type, node.position]);
  };

  it.each([
    ["Get", "var-health", "variables.get"],
    ["Set", "var-health", "variables.set"],
    ["Call Event", "disp-died", "flow.dispatcher.call"],
    ["Bind Event", "disp-died", "flow.dispatcher.bind"],
  ])("puts the %s node at the free spot in the middle of the graph view", (item, row, type) => {
    view.position = { x: 640, y: 320 };
    const graph = withDispatcher();
    renderPanel(graph);
    openMenu(row);
    fireEvent.click(menuItem(item));
    expect(addedNode(graph)).toEqual([[type, { x: 640, y: 320 }]]);
  });

  it.each([
    ["no canvas is registered", false],
    ["the canvas is not laid out", true],
  ])("keeps the fixed spot below the graph's nodes when %s", (_label, registered) => {
    view.registered = registered;
    const graph = withDispatcher();
    renderPanel(graph);
    openMenu("disp-died");
    fireEvent.click(menuItem("Call Event"));
    // Two nodes are on the Event Graph (Begin Play and On Hit), so the next spot is 80 + 2 * 80 down.
    expect(graph.nodes).toHaveLength(2);
    expect(addedNode(graph)).toEqual([["flow.dispatcher.call", { x: 80, y: 240 }]]);
  });
});

describe("Event Dispatcher menu", () => {
  const withDispatcher = () =>
    addClassMember(heroGraph(), "dispatcher", "On Died", () => "disp-died", {
      pins: [{ name: "Killer", typeId: "string", direction: "in" }],
    });
  const dispatcherNodes = (nodes: SerializedGraph["nodes"]) =>
    nodes.filter((node) => node.type.startsWith("flow.dispatcher.")).map((node) => [node.type, node.data.name, node.data.classId]);

  it("leads the row menu with Call Event and Bind Event, which variables do not get", () => {
    renderPanel(withDispatcher());
    openMenu("disp-died");
    expect(menuLabels().slice(0, 2)).toEqual(["Call Event", "Bind Event"]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    openMenu("var-mana");
    expect(menuLabels()).not.toContain("Call Event");
    expect(menuLabels()).not.toContain("Bind Event");
  });

  it("places a Call node in the Event Graph and a Bind node in the open function", () => {
    renderPanel(withDispatcher());
    openMenu("disp-died");
    fireEvent.click(screen.getByTestId("class-menu-call-event"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    expect(dispatcherNodes(applyGraphChange.mock.calls[0]![1].nodes)).toEqual([["flow.dispatcher.call", "On Died", "Hero"]]);
    cleanup();
    applyGraphChange.mockClear();
    renderPanel(withDispatcher());
    click("fn-jump");
    expect(probe().fn).toBe("fn-jump");
    openMenu("disp-died");
    fireEvent.click(screen.getByTestId("class-menu-bind-event"));
    const next = applyGraphChange.mock.calls[0]![1];
    expect(dispatcherNodes(next.nodes)).toEqual([]);
    expect(dispatcherNodes(next.functionGraphs!["fn-jump"]!.nodes)).toEqual([["flow.dispatcher.bind", "On Died", "Hero"]]);
  });

});

describe("Inherited member rows", () => {
  /** Hero's parent Class, open with unsaved members. */
  function renderHeroOfBase() {
    harness.assets = [
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", guid: "hero", parentClass: "Base" } },
      { path: "assets/Base.class.hasset", header: { type: "Class", name: "Base", guid: "base", parentClass: "Actor" } },
    ];
    let base: SerializedGraph = { nodes: [], edges: [] };
    base = addClassMember(base, "dispatcher", "On Fire", () => "base-fire", { pins: [{ name: "Shots", typeId: "int", direction: "in" }] });
    base = addClassMember(base, "function", "Reload", () => "base-reload");
    base = addClassMember(base, "variable", "Ammo", () => "base-ammo", {
      typeId: "int",
      container: "map",
      keyTypeId: "enum",
      keyTypeClassId: "enum-weapon",
    });
    harness.others = [{ path: "assets/Base.class.hasset", label: "Base", graph: base }];
    renderPanel();
  }
  const AMMO = { variableId: "base-ammo", classId: "Base", typeId: "int", container: "map", keyTypeId: "enum", keyTypeClassId: "enum-weapon" };
  const added = () => applyGraphChange.mock.calls.at(-1)![1].nodes.slice(-1);

  it("binds the menu's nodes to the parent's own member, with its container and key type", () => {
    renderHeroOfBase();
    openMenu("native:dispatcher:Base:On Fire");
    expect(menuLabels().slice(0, 2)).toEqual(["Call Event", "Bind Event"]);
    fireEvent.click(screen.getByTestId("class-menu-call-event"));
    expect(added()).toMatchObject([
      { type: "flow.dispatcher.call", data: { memberId: "base-fire", name: "On Fire", classId: "Base", pins: [{ name: "Shots" }] } },
    ]);
    openMenu("native:variable:Base:Ammo");
    fireEvent.click(menuItem("Set"));
    expect(added()).toMatchObject([{ type: "variables.set", data: AMMO }]);
  });

  it("binds dragged nodes to the parent's own members", () => {
    renderHeroOfBase();
    const drop = (id: string) => {
      const row = screen.getByTestId(`tree-row-${id}`);
      dispatchPointer(row, "pointerdown");
      dispatchPointer(row, "pointermove", { clientX: 300, clientY: 120 });
      dispatchPointer(row, "pointerup", { clientX: 300, clientY: 120 });
    };
    drop("native:function:Base:Reload");
    expect(added()).toMatchObject([{ type: "functions.call", data: { memberId: "base-reload", classId: "Base" } }]);
    drop("native:variable:Base:Ammo");
    fireEvent.click(screen.getByTestId("member-access-get"));
    expect(added()).toMatchObject([{ type: "variables.get", data: AMMO }]);
    drop("native:dispatcher:Base:On Fire");
    fireEvent.click(screen.getByTestId("dispatcher-action-bind"));
    expect(added()).toMatchObject([{ type: "flow.dispatcher.bind", data: { memberId: "base-fire", classId: "Base" } }]);
  });
});

describe("Class tree copy and paste", () => {
  function copySelection() {
    click("var-health");
    click("var-mana", { ctrlKey: true });
    click("fn-jump", { ctrlKey: true });
    click("evt-begin", { ctrlKey: true });
    openMenu("evt-begin");
    fireEvent.click(screen.getByTestId("class-menu-copy"));
  }

  it("copies members of one Class and pastes them into another from its tree background", () => {
    const view = renderPanel();
    copySelection();
    expect(applyGraphChange).not.toHaveBeenCalled();

    harness.path = "assets/Enemy.class.hasset";
    view.rerender(panel());
    fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));

    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const [documentId, next] = applyGraphChange.mock.calls[0]!;
    expect(documentId).toBe("graph:assets/Enemy.class.hasset");
    const pasted = (next.members ?? []).filter((member) => !["enemy-health"].includes(member.id));
    // Health exists in Enemy, so its copy is numbered; Mana and Jump keep their names.
    expect(pasted.map((member) => [member.kind, member.name, member.category ?? null])).toEqual([
      ["variable", "Health_1", "Stats"],
      ["variable", "Mana", null],
      ["event", "Begin Play_1", null],
      ["function", "Jump", null],
    ]);
    expect(Object.keys(next.functionGraphs ?? {})).toHaveLength(1);
    // Enemy already has Begin Play, so the copy is a numbered custom event.
    expect(next.nodes.map((node) => [node.type, node.data.name ?? null])).toEqual([
      ["flow.event.beginPlay", null],
      ["flow.event.custom", "Begin Play_1"],
    ]);
    // The pasted copies become the selection once the Class shows them.
    view.rerender(panel());
    expect(selected().sort()).toEqual(
      next.members!.filter((member) => !member.functionId && member.id !== "enemy-health").map((member) => member.id).sort(),
    );
  });

  it("pastes into the same Class as duplicates, with the keyboard while the tree has focus", () => {
    renderPanel();
    copySelection();
    const tree = screen.getByRole("tree");
    tree.focus();
    pressChord(tree, "v");
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.map((member) => member.name)).toEqual([
      "Jump",
      "Health",
      "Mana",
      "Pawn",
      "On Hit",
      "Damageable",
      "Health_1",
      "Mana_1",
      "Begin Play_1",
      "Jump_1",
    ]);
  });

  it("copies with the keyboard while the tree has focus", () => {
    const view = renderPanel();
    click("var-pawn");
    pressChord(screen.getByRole("tree"), "c");
    harness.path = "assets/Enemy.class.hasset";
    view.rerender(panel());
    screen.getByRole("tree").focus();
    pressChord(screen.getByRole("tree"), "v");
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    expect(applyGraphChange.mock.calls[0]![1].members!.at(-1)).toMatchObject({ kind: "variable", name: "Pawn" });
  });

  it("leaves the copy key alone while focus is elsewhere", () => {
    renderPanel();
    click("var-pawn");
    (document.activeElement as HTMLElement).blur();
    pressChord(document.body, "c");
    fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
    expect(menuItem("Paste").disabled).toBe(true);
  });

  it("tells what a paste left out, and changes nothing when that is everything", () => {
    const view = renderPanel();
    click("evt-begin");
    openMenu("evt-begin");
    fireEvent.click(screen.getByTestId("class-menu-copy"));
    // A Function Library has no Event Graph.
    harness.graphs["assets/Lib.class.hasset"] = { nodes: [], edges: [] };
    harness.assets = [
      { path: "assets/Lib.class.hasset", header: { type: "Class", name: "Lib", guid: "lib", parentClass: "FunctionLibrary" } },
    ];
    harness.path = "assets/Lib.class.hasset";
    view.rerender(panel());
    fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    expect(applyGraphChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("class-notice").textContent).toBe(
      "Event Begin Play can't be added to this Class.",
    );
  });

  describe("local variables", () => {
    function copyLocal() {
      const hero = heroGraph();
      hero.members = [
        ...hero.members!,
        { id: "var-temp", kind: "variable", name: "Temp", typeId: "float", functionId: "fn-jump" },
      ];
      const view = renderPanel(hero);
      // Opening the function shows its local variables.
      click("fn-jump");
      click("var-temp");
      openMenu("var-temp");
      fireEvent.click(screen.getByTestId("class-menu-copy"));
      harness.graphs["assets/Enemy.class.hasset"] = addClassMember(enemyGraph(), "function", "Run", () => "fn-run");
      harness.path = "assets/Enemy.class.hasset";
      view.rerender(panel());
    }

    it("go into the function selected in the target tree", () => {
      copyLocal();
      click("fn-run");
      openMenu("fn-run");
      fireEvent.click(screen.getByTestId("class-menu-paste"));
      expect(applyGraphChange).toHaveBeenCalledTimes(1);
      expect(applyGraphChange.mock.calls[0]![1].members!.at(-1)).toMatchObject({
        kind: "variable",
        name: "Temp",
        functionId: "fn-run",
      });
    });

    it("are left out, and named, when the target has no function selected or open", () => {
      copyLocal();
      click("enemy-health");
      fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
      expect(applyGraphChange).not.toHaveBeenCalled();
      expect(screen.getByTestId("class-notice").textContent).toBe("Temp needs a function. Select or open one first.");
    });
  });
});

describe("Class tree duplicate", () => {
  it("duplicates a variable after its original in one change, selects the copy and leaves the copied members alone", () => {
    const view = renderPanel();
    // Copy Mana first: Duplicate must not replace it.
    click("var-mana");
    openMenu("var-mana");
    fireEvent.click(screen.getByTestId("class-menu-copy"));
    click("var-health");
    openMenu("var-health");
    fireEvent.click(screen.getByTestId("class-menu-duplicate"));

    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.map((member) => member.name)).toEqual([
      "Jump",
      "Health",
      "Health_1",
      "Mana",
      "Pawn",
      "On Hit",
      "Damageable",
    ]);
    const copy = next.members!.find((member) => member.name === "Health_1")!;
    expect(copy).toMatchObject({ kind: "variable", typeId: "float", defaultValue: 100, category: "Stats" });
    expect(copy.id).not.toBe("var-health");
    view.rerender(panel());
    expect(selected()).toEqual([copy.id]);

    // Paste still pastes Mana.
    fireEvent.contextMenu(screen.getByTestId("my-blueprint-tree"), { clientX: 5, clientY: 390 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    expect(applyGraphChange.mock.calls[1]![1].members!.at(-1)).toMatchObject({ kind: "variable", name: "Mana_1" });
  });

  it("duplicates a function with its body and local variables", () => {
    const hero = heroGraph();
    hero.members = [
      ...hero.members!,
      { id: "var-temp", kind: "variable", name: "Temp", typeId: "float", functionId: "fn-jump" },
    ];
    hero.functionGraphs = {
      ...hero.functionGraphs,
      "fn-jump": {
        nodes: [...(hero.functionGraphs?.["fn-jump"]?.nodes ?? []), { id: "print", type: "debug.print", position: { x: 0, y: 0 }, data: {} }],
        edges: hero.functionGraphs?.["fn-jump"]?.edges ?? [],
      },
    };
    renderPanel(hero);
    click("fn-jump");
    openMenu("fn-jump");
    fireEvent.click(screen.getByTestId("class-menu-duplicate"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    const copy = next.members!.find((member) => member.name === "Jump_1")!;
    expect(next.members![1]).toBe(copy);
    expect(next.members!.filter((member) => member.functionId === copy.id).map((member) => member.name)).toEqual(["Temp_1"]);
    expect(next.functionGraphs![copy.id]!.nodes.map((node) => node.type)).toContain("debug.print");
  });

  it("keeps a duplicated local variable in its own function, not the other selected one", () => {
    const hero = addClassMember(heroGraph(), "function", "Run", () => "fn-run");
    hero.members = [
      ...hero.members!,
      { id: "var-temp", kind: "variable", name: "Temp", typeId: "float", functionId: "fn-jump" },
    ];
    renderPanel(hero);
    click("fn-jump");
    click("var-temp");
    click("fn-run", { ctrlKey: true });
    const tree = screen.getByRole("tree");
    tree.focus();
    pressChord(tree, "d");
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.members!.find((member) => member.name === "Temp_1")).toMatchObject({ functionId: "fn-jump" });
    expect(next.members!.some((member) => member.name === "Run_1")).toBe(true);
  });

  it("leaves Mod+D alone when the selection cannot be copied", () => {
    renderPanel();
    click("if-1");
    const tree = screen.getByRole("tree");
    tree.focus();
    pressChord(tree, "d");
    expect(applyGraphChange).not.toHaveBeenCalled();
  });
});

describe("Class tree drag to the graph", () => {
  function drag(id: string, to = { clientX: 300, clientY: 120 }) {
    const row = screen.getByTestId(`tree-row-${id}`);
    dispatchPointer(row, "pointerdown", { clientX: 10, clientY: 20 });
    dispatchPointer(row, "pointermove", to);
    return {
      drop: () => dispatchPointer(row, "pointerup", to),
    };
  }

  it("drops every selected function and event as one stack of Call nodes from the drop point", () => {
    renderPanel();
    click("fn-jump");
    click("evt-hit", { ctrlKey: true });
    const gesture = drag("fn-jump");
    expect(screen.getByTestId("graph-member-drop-hint").textContent).toContain("Add 2 Nodes");
    gesture.drop();

    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const added = applyGraphChange.mock.calls[0]![1].nodes.filter(
      (node) => node.type === "functions.call" || node.type === "flow.event.call",
    );
    expect(added.map((node) => [node.type, node.data.functionName ?? node.data.name])).toEqual([
      ["functions.call", "Jump"],
      ["flow.event.call", "On Hit"],
    ]);
    expect(added[0]!.position).toEqual({ x: 100, y: 120 });
    expect(added[1]!.position.x).toBe(100);
    expect(added[1]!.position.y).toBeGreaterThan(120 + 100);
  });

  it("asks Get or Set once for the variables, then drops them all in one change", () => {
    renderPanel();
    click("var-health");
    click("var-mana", { ctrlKey: true });
    click("fn-jump", { ctrlKey: true });
    drag("var-mana").drop();
    expect(applyGraphChange).not.toHaveBeenCalled();
    const chooser = screen.getByTestId("member-access-chooser");
    expect(within(chooser).getByText("2 Variables")).toBeTruthy();
    fireEvent.click(within(chooser).getByTestId("member-access-set"));

    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    expect(addedTitles(applyGraphChange.mock.calls[0]![1])).toEqual(["Jump", "Set Health", "Set Mana"]);
  });

  it("asks for the Event Dispatcher's nodes, then Get or Set, where the entries were dropped", () => {
    renderPanel(addClassMember(heroGraph(), "dispatcher", "On Died", () => "disp-died"));
    click("var-health");
    click("disp-died", { ctrlKey: true });
    drag("var-health").drop();
    const at = (id: string) => {
      const { left, top } = screen.getByTestId(id).style;
      return [left, top];
    };
    const place = at("dispatcher-action-chooser");
    expect(place).toEqual(["300px", "120px"]);
    fireEvent.click(screen.getByTestId("dispatcher-action-call"));
    expect(at("member-access-chooser")).toEqual(place);
    fireEvent.click(screen.getByTestId("member-access-get"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
  });

  it("drops only the dragged entry when it is not part of the selection", () => {
    renderPanel();
    click("fn-jump");
    click("evt-hit", { ctrlKey: true });
    drag("var-pawn").drop();
    fireEvent.click(screen.getByTestId("member-access-get"));
    expect(addedTitles(applyGraphChange.mock.calls[0]![1])).toEqual(["Get Pawn"]);
    expect(selected()).toEqual(["fn-jump", "evt-hit"]);
  });

  it("skips the entries that cannot drop and says so", () => {
    renderPanel();
    click("fn-jump");
    click("if-1", { ctrlKey: true });
    click("evt-begin", { ctrlKey: true });
    drag("fn-jump").drop();
    const added = applyGraphChange.mock.calls[0]![1].nodes.filter((node) => node.type === "functions.call");
    expect(added).toHaveLength(1);
    expect(screen.getByTestId("class-notice").textContent).toBe(
      "Event Begin Play and Damageable can't be added to a graph.",
    );
  });

  it("does nothing when released away from the graph", () => {
    renderPanel();
    click("fn-jump");
    click("evt-hit", { ctrlKey: true });
    drag("fn-jump", { clientX: 100, clientY: 50 }).drop();
    expect(applyGraphChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("class-notice")).toBeNull();
  });
});

describe("Events add menu", () => {
  it("adds a native event of a Class with a parent Class wired to Call Parent, like its inherited row", () => {
    harness.path = "assets/Child.class.hasset";
    harness.graphs = { "assets/Child.class.hasset": { nodes: [], edges: [] } };
    harness.assets = [
      { path: "assets/Child.class.hasset", header: { type: "Class", name: "Child", guid: "child", parentClass: "Base" } },
      { path: "assets/Base.class.hasset", header: { type: "Class", name: "Base", guid: "base", parentClass: "Actor" } },
    ];
    render(panel());
    fireEvent.click(screen.getByTestId("class-add-events"));
    fireEvent.click(
      within(screen.getByTestId("add-event-menu")).getByTestId("search-item-native:flow.event.beginPlay"),
    );
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.nodes.map((node) => node.type)).toEqual(["flow.event.beginPlay", "flow.event.callParent"]);
    expect(next.nodes[1]!.data).toMatchObject({ eventType: "flow.event.beginPlay" });
    expect(next.nodes[1]!.data).not.toHaveProperty("parentClassId");
    expect(next.edges).toHaveLength(1);
  });

  it("adds a native event of an engine class's child alone, enabled", () => {
    harness.path = "assets/Child.class.hasset";
    harness.graphs = { "assets/Child.class.hasset": { nodes: [], edges: [] } };
    harness.assets = [
      { path: "assets/Child.class.hasset", header: { type: "Class", name: "Child", guid: "child", parentClass: "Actor" } },
    ];
    render(panel());
    fireEvent.click(screen.getByTestId("class-add-events"));
    fireEvent.click(
      within(screen.getByTestId("add-event-menu")).getByTestId("search-item-native:flow.event.beginPlay"),
    );
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.nodes.map((node) => node.type)).toEqual(["flow.event.beginPlay"]);
    expect(next.nodes[0]!.data).not.toHaveProperty("autoDisabled");
    expect(next.edges).toEqual([]);
  });
});

it("names the Class an event or function comes from by its name in the override menus", () => {
  const child = "assets/Child.class.hasset", level = "assets/Level_c477a4.class.hasset";
  harness.path = child;
  harness.graphs = { [child]: { nodes: [], edges: [] } };
  const jump = addClassMember({ nodes: [], edges: [] }, "function", "Jump", () => "jump");
  const parent = addClassMember({ ...jump, members: jump.members!.map((member) => ({ ...member, overridable: true })) }, "event", "Alarm", () => "alarm");
  harness.others = [{ path: level, label: "日本 Level", graph: parent }];
  harness.assets = [
    { path: child, header: { type: "Class", name: "Child", guid: "child", parentClass: "Level_c477a4" } },
    { path: level, header: { type: "Class", name: "日本 Level", guid: "level", parentClass: "Actor" } },
  ];
  render(panel());
  const seen = ([["class-add-functions", "add-function-menu"], ["class-add-events", "add-event-menu"]] as const).map(([button, menu]) => {
    fireEvent.click(screen.getByTestId(button));
    const groups = screen.getByTestId(menu).textContent!.match(/Parent: (?:日本 )?[A-Za-z0-9_]+/g);
    fireEvent.keyDown(screen.getByTestId(menu), { key: "Escape" });
    return groups;
  });
  expect(seen).toEqual([["Parent: 日本 LevelJump"], ["Parent: 日本 LevelAlarm"]]);
});

it("takes no edit of a read-only Class's members, which can still be selected and copied", async () => {
  harness.path = "assets/Hero.class.hasset";
  harness.graphs = { "assets/Hero.class.hasset": heroGraph(), "assets/Enemy.class.hasset": enemyGraph() };
  render(<ReadOnlyEditor>{panel()}</ReadOnlyEditor>);
  const pressed = await tryEveryCommand();
  expect(applyGraphChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
  expect(pressed.some((name) => name.startsWith("menu: Copy"))).toBe(true);
  expect(selected()).toHaveLength(1);
}, 15_000);

it("says the Class's name at the top of its Class window, with its id in the tooltip", () => {
  harness.path = "assets/Level_c477a4.class.hasset";
  harness.graphs = { [harness.path]: heroGraph() };
  harness.assets = [{ path: harness.path, header: { type: "Class", name: "日本 Level", guid: "level", parentClass: "Actor" } }];
  render(panel());
  expect(screen.getByText("日本 Level").title).toBe("日本 Level (Level_c477a4)");
});
