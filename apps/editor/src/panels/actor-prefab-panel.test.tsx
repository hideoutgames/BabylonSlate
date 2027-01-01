import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createMeshComponent } from "@haptic/core";
import {
  ActorPrefabPanel,
  flattenPrefabComponents,
} from "./actor-prefab-panel";
import { componentGraphMembers } from "../lib/component-graph-members";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";
import type { ProjectAddComponentAsset } from "./add-component-catalog";
import { KeybindProvider } from "../context/keybind-context";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const frameActor = vi.hoisted(() => vi.fn());
const setSelectedIds = vi.hoisted(() => vi.fn());
const renameComponent = vi.hoisted(() => vi.fn());
const addComponent = vi.hoisted(() => vi.fn());
const removeComponents = vi.hoisted(() => vi.fn());
const duplicateComponents = vi.hoisted(() => vi.fn());
const setSelectedMemberId = vi.hoisted(() => vi.fn());
const setSelectedNodeIds = vi.hoisted(() => vi.fn());
const setActiveFunctionId = vi.hoisted(() => vi.fn());
const reparentComponent = vi.hoisted(() => vi.fn());
const wrapComponents = vi.hoisted(() => vi.fn());
const replaceContainer = vi.hoisted(() => vi.fn());
const setFocusDiagnostic = vi.hoisted(() => vi.fn());
const applyGraphChange = vi.hoisted(() => vi.fn(async () => true));
const harness = vi.hoisted(() => ({
  components: [] as Array<{ id: string; classId: string; name?: string; parentId?: string | null; properties?: Record<string, unknown>; inheritedFrom?: string }>,
  selectedId: "prefab-root" as string | null,
  selectedIds: ["prefab-root"] as string[],
  assets: [] as ProjectAddComponentAsset[],
  /** The open Class graph, when a test needs its nodes. */
  graph: null as Record<string, unknown> | null,
  /** The open graph canvas a row can be dropped on. */
  canvas: null as { containsClientPoint: (x: number, y: number) => boolean; clientToFlow: (x: number, y: number) => { x: number; y: number } } | null,
}));

vi.mock("../context/prefab-editing-context", () => ({
  usePrefabEditing: () => ({
    components: harness.components,
    selectedId: harness.selectedId,
    selectedIds: harness.selectedIds,
    setSelectedIds,
    addComponent,
    removeComponents,
    duplicateComponents,
    reparentComponent,
    renameComponent,
    wrapComponents,
    replaceContainer,
  }),
}));

vi.mock("../context/graph-editing-context", () => ({
  useGraphEditing: () => ({
    setSelectedMemberId,
    setSelectedNodeIds,
    setActiveFunctionId,
    activeFunctionId: null,
    canvasDropApi: harness.canvas,
  }),
}));

vi.mock("../context/validation-context", () => ({
  useValidation: () => ({ setFocusDiagnostic }),
}));

vi.mock("../lib/use-class-graphs", () => ({
  useClassGraphsWithEngineBases: () => ({}),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: { list: () => harness.assets },
  applyGraphChange,
  openDocuments: harness.graph ? [{
    id: "graph:assets/Hero.class.hasset",
    ref: { kind: "graph" as const, path: "assets/Hero.class.hasset", label: "Hero" },
    content: harness.graph,
    layout: null,
    dirty: false,
  }] : [],
})));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "graph:assets/Hero.class.hasset" }),
}));

vi.mock("../context/scene-editing-context", () => ({
  useSceneEditing: () => ({
    frameActor,
  }),
}));

function dispatchPointerEvent(
  target: Element,
  type: "pointerdown" | "pointerup",
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 10,
    clientY: 10,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  target.dispatchEvent(event);
}

function doubleTap(rowId: string): void {
  const row = screen.getByTestId(`tree-row-${rowId}`);
  dispatchPointerEvent(row, "pointerdown");
  dispatchPointerEvent(row, "pointerup");
  dispatchPointerEvent(row, "pointerdown");
  dispatchPointerEvent(row, "pointerup");
}

afterEach(() => {
  cleanup();
  frameActor.mockClear();
  setSelectedIds.mockClear();
  renameComponent.mockClear();
  removeComponents.mockClear();
  duplicateComponents.mockClear();
  setSelectedMemberId.mockClear();
  setSelectedNodeIds.mockClear();
  setActiveFunctionId.mockClear();
  setFocusDiagnostic.mockClear();
  applyGraphChange.mockClear();
  reparentComponent.mockClear();
  wrapComponents.mockClear();
  replaceContainer.mockClear();
  harness.canvas = null;
  harness.assets = [];
  harness.graph = null;
});

describe("flattenPrefabComponents", () => {
  it("nests children under a parentId", () => {
    const root = createMeshComponent("root", "box");
    const child = { ...createMeshComponent("child", "sphere"), parentId: "root" };
    const nodes = flattenPrefabComponents([root, child], new Set());
    expect(nodes.map((node) => ({ id: node.id, depth: node.depth }))).toEqual([
      { id: PREFAB_ROOT_ID, depth: 0 },
      { id: "root", depth: 1 },
      { id: "child", depth: 2 },
    ]);
    expect(nodes.find((node) => node.id === "root")?.hasChildren).toBe(true);
  });

  it("lists a component under Prefab Root when its parent is missing or loops back to it", () => {
    const orphan = { ...createMeshComponent("orphan", "box"), parentId: "gone" };
    const loopA = { ...createMeshComponent("loop-a", "box"), parentId: "loop-b" };
    const loopB = { ...createMeshComponent("loop-b", "box"), parentId: "loop-a" };
    const nodes = flattenPrefabComponents([orphan, loopA, loopB], new Set());
    expect(nodes.map((node) => [node.id, node.depth])).toEqual([
      [PREFAB_ROOT_ID, 0],
      ["orphan", 1],
      ["loop-a", 1],
      ["loop-b", 1],
    ]);
  });

  it("follows a renamed component's name with its type, and renames only the name", () => {
    const body = { ...createMeshComponent("body", "box"), properties: { ...createMeshComponent("body", "box").properties, assetGuid: "model-1" } };
    const arm = { ...body, id: "arm", name: "Arm" };
    const nodes = flattenPrefabComponents([body, arm], new Set(), (guid) => (guid === "model-1" ? "mannequin" : undefined));
    expect(nodes.slice(1).map((node) => [node.label, node.renameValue, node.renameSuffix])).toEqual([
      ["Mesh (mannequin)", "Mesh", "(mannequin)"],
      ["Arm (Mesh)", "Arm", "(Mesh)"],
    ]);
  });

  it("numbers components of one name as the Class window's variables are, keeping the number out of a rename", () => {
    const mesh = (id: string, name?: string) => ({ ...createMeshComponent(id, "box"), ...(name ? { name } : {}) });
    const model = { ...mesh("rigged"), properties: { ...mesh("rigged").properties, assetGuid: "model-1" } };
    const components = [mesh("a"), mesh("b"), mesh("c", "Arm"), mesh("d", "Arm"), model, { ...model, id: "rigged-2" }];
    const assetLabel = (guid: string) => (guid === "model-1" ? "mannequin" : undefined);
    const nodes = flattenPrefabComponents(components, new Set(), assetLabel).slice(1);
    expect(nodes.map((node) => [node.label, node.renameValue])).toEqual([
      ["Mesh", "Mesh"], ["Mesh 2", "Mesh"], ["Arm (Mesh)", "Arm"], ["Arm 2 (Mesh)", "Arm"], ["Mesh (mannequin)", "Mesh"], ["Mesh (mannequin) 2", "Mesh"],
    ]);
    // The type or asset is muted; the number belongs to the name a script sees.
    expect(nodes.map((node) => node.labelParts)).toEqual([
      undefined,
      undefined,
      [{ text: "Arm" }, { text: "(Mesh)", muted: true }],
      [{ text: "Arm" }, { text: "2" }, { text: "(Mesh)", muted: true }],
      [{ text: "Mesh" }, { text: "(mannequin)", muted: true }],
      [{ text: "Mesh" }, { text: "(mannequin)", muted: true }, { text: "2" }],
    ]);
    expect(componentGraphMembers({ components, assetLabel }).map((member) => member.name)).toEqual([
      "Mesh", "Mesh 2", "Arm", "Arm 2", "Mesh (mannequin)", "Mesh (mannequin) 2",
    ]);
  });

  it("lists search matches flat under Prefab Root", () => {
    const body = createMeshComponent("body", "box");
    const arm = { ...createMeshComponent("arm", "box"), name: "Arm Mesh", parentId: "body" };
    const light = { id: "light", classId: "PointLightComponent", name: "Lamp", parentId: "arm", properties: {} };
    const nodes = flattenPrefabComponents([body, arm, light], new Set(["body"]), undefined, undefined, "arm");
    expect(nodes.map((node) => [node.id, node.depth, node.hasChildren])).toEqual([
      [PREFAB_ROOT_ID, 0, true],
      ["arm", 1, false],
    ]);
  });

  it("finds a component by its words in another order", () => {
    const arm = { ...createMeshComponent("arm", "box"), name: "Left Arm" };
    const leg = { ...createMeshComponent("leg", "box"), name: "Left Leg" };
    const nodes = flattenPrefabComponents([arm, leg], new Set(), undefined, undefined, "arm left");
    expect(nodes.map((node) => node.id)).toEqual([PREFAB_ROOT_ID, "arm"]);
  });
});

describe("ActorPrefabPanel", () => {
  it("frames Prefab Root on double-tap", () => {
    harness.components = [createMeshComponent("mesh-1", "box")];
    harness.selectedId = PREFAB_ROOT_ID;
    harness.selectedIds = [PREFAB_ROOT_ID];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    doubleTap(PREFAB_ROOT_ID);
    expect(frameActor).toHaveBeenCalledWith(PREFAB_ROOT_ID);
  });

  it("leaves the graph node and member selection when Prefab Root is picked", () => {
    harness.components = [createMeshComponent("mesh-1", "box")];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    const root = screen.getByTestId(`tree-row-${PREFAB_ROOT_ID}`);
    dispatchPointerEvent(root, "pointerdown");
    dispatchPointerEvent(root, "pointerup");
    expect(setSelectedIds).toHaveBeenLastCalledWith([PREFAB_ROOT_ID]);
    expect(setSelectedNodeIds).toHaveBeenCalledWith([]);
    expect(setSelectedMemberId).toHaveBeenCalledWith(null);
  });

  it("frames a component on double-tap", () => {
    harness.components = [createMeshComponent("mesh-1", "box")];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    doubleTap("mesh-1");
    expect(frameActor).toHaveBeenCalledWith("mesh-1");
  });

  it("renames a component from a label double-tap without its asset detail", async () => {
    harness.components = [{ id: "mesh-1", classId: "MeshComponent", parentId: null, properties: { assetGuid: "model-1" } }];
    harness.assets = [{ path: "assets/mannequin.model.hasset", header: { guid: "model-1", name: "mannequin", type: "Model" } } as unknown as ProjectAddComponentAsset];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    const label = screen.getByTitle("Mesh (mannequin) (double-click to rename)");
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointerEvent(label, "pointerdown");
      dispatchPointerEvent(label, "pointerup");
    }
    expect(frameActor).not.toHaveBeenCalled();
    const input = await screen.findByRole("textbox", { name: "Rename Mesh (mannequin)" }) as HTMLInputElement;
    expect(input.value).toBe("Mesh");
    fireEvent.change(input, { target: { value: "MyCustomNamedComponent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(renameComponent).toHaveBeenCalledWith("mesh-1", "MyCustomNamedComponent");
  });

  it("deletes from a row menu after selecting a row outside the selection", async () => {
    harness.components = [createMeshComponent("mesh-1", "box"), createMeshComponent("mesh-2", "box")];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-2"));
    expect(setSelectedIds).toHaveBeenLastCalledWith(["mesh-2"]);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(removeComponents).toHaveBeenCalledOnce();
  });

  it("keeps Delete unavailable for an inherited component", async () => {
    harness.components = [{ ...createMeshComponent("mesh-1", "box"), inheritedFrom: "BaseHero" }];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
    fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-1"));
    const remove = await screen.findByRole("menuitem", { name: "Delete" });
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Delete", code: "Delete" });
    expect(removeComponents).not.toHaveBeenCalled();
  });

  it("duplicates from a row menu after Rename, and with Mod+D while the tree has focus", async () => {
    harness.components = [createMeshComponent("mesh-1", "box"), createMeshComponent("mesh-2", "box")];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
    fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-2"));
    const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent ?? "");
    const rename = labels.findIndex((label) => label.startsWith("Rename"));
    expect(labels[rename + 1]).toMatch(/^Duplicate/);
    fireEvent.click(screen.getByTestId("prefab-row-duplicate"));
    expect(duplicateComponents).toHaveBeenCalledWith(["mesh-2"]);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "d", code: "KeyD", ctrlKey: true });
    expect(duplicateComponents).toHaveBeenLastCalledWith(["mesh-1"]);
  });

  it("offers no Duplicate for an inherited component or Prefab Root", async () => {
    harness.components = [{ ...createMeshComponent("mesh-1", "box"), inheritedFrom: "BaseHero" }];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
    fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-1"));
    await screen.findByRole("menuitem", { name: "Delete" });
    expect(screen.queryByTestId("prefab-row-duplicate")).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByTestId("prefab-row-menu-prefab-root"));
    await screen.findByRole("menuitem", { name: /Add Component/ });
    expect(screen.queryByTestId("prefab-row-duplicate")).toBeNull();
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "d", code: "KeyD", ctrlKey: true });
    expect(duplicateComponents).not.toHaveBeenCalled();
  });

  it("deletes the selection with the Delete key unless the search field has focus", async () => {
    harness.components = [createMeshComponent("mesh-1", "box")];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
    const search = screen.getByTestId("prefab-component-search");
    search.focus();
    fireEvent.keyDown(search, { key: "Delete", code: "Delete" });
    expect(removeComponents).not.toHaveBeenCalled();
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "Delete", code: "Delete" });
    await waitFor(() => expect(removeComponents).toHaveBeenCalledOnce());
  });

  describe("with graphs that use the component", () => {
    const useMesh = () => {
      harness.assets = [{ path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", guid: "hero" } }] as unknown as ProjectAddComponentAsset[];
      harness.graph = {
        nodes: [{ id: "get-mesh", type: "variables.get", position: { x: 0, y: 0 }, data: { componentId: "mesh-1", classId: "Hero" } }],
        edges: [],
      };
      harness.components = [createMeshComponent("mesh-1", "box")];
      harness.selectedId = "mesh-1";
      harness.selectedIds = ["mesh-1"];
    };

    it("asks before deleting from the row menu, and Cancel keeps the component", async () => {
      useMesh();
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-1"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
      expect(screen.getByTestId("delete-references-list").textContent).toBe("Hero (This Asset)1");
      fireEvent.click(screen.getByTestId("delete-references-cancel"));
      expect(removeComponents).not.toHaveBeenCalled();
    });

    it("deletes with the Delete key once the warning is confirmed", async () => {
      useMesh();
      render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
      const tree = screen.getByRole("tree");
      tree.focus();
      fireEvent.keyDown(tree, { key: "Delete", code: "Delete" });
      fireEvent.click(await screen.findByTestId("delete-references-confirm"));
      expect(removeComponents).toHaveBeenCalledExactlyOnceWith(["mesh-1"]);
    });

    it("deletes what was selected when Delete was pressed, not a selection made while the warning is up", async () => {
      useMesh();
      harness.components = [createMeshComponent("mesh-1", "box"), createMeshComponent("mesh-2", "box")];
      const view = render(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
      const tree = screen.getByRole("tree");
      tree.focus();
      fireEvent.keyDown(tree, { key: "Delete", code: "Delete" });
      const confirm = await screen.findByTestId("delete-references-confirm");
      harness.selectedId = "mesh-2";
      harness.selectedIds = ["mesh-2"];
      view.rerender(<KeybindProvider><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></KeybindProvider>);
      fireEvent.click(confirm);
      expect(removeComponents).toHaveBeenCalledExactlyOnceWith(["mesh-1"]);
    });
  });

  describe("Events in a Class row menu", () => {
    const useHero = (nodes: unknown[] = []) => {
      harness.assets = [{ path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", guid: "hero" } }] as unknown as ProjectAddComponentAsset[];
      harness.components = [
        { id: "col-1", classId: "ColliderComponent", parentId: null, properties: {} },
        createMeshComponent("mesh-1", "box"),
      ];
      harness.graph = { nodes, edges: [], components: harness.components };
      harness.selectedId = "col-1";
      harness.selectedIds = ["col-1"];
    };
    const openEvents = async (rowId: string) => {
      fireEvent.click(screen.getByTestId(`prefab-row-menu-${rowId}`));
      fireEvent.click(await screen.findByTestId("prefab-row-events"));
    };

    it("implements a component's event and shows its node in the Event Graph", async () => {
      useHero();
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      await openEvents("col-1");
      const item = await screen.findByTestId("prefab-row-event-flow.event.beginOverlap");
      expect(item.hasAttribute("data-muted")).toBe(false);
      fireEvent.click(item);
      expect(applyGraphChange).toHaveBeenCalledOnce();
      const graph = (applyGraphChange.mock.calls[0] as unknown as [string, { nodes: Array<{ id: string; type: string; data: Record<string, unknown> }> }])[1];
      const node = graph.nodes.find((entry) => entry.type === "flow.event.beginOverlap");
      expect(node?.data.componentId).toBe("col-1");
      expect(setActiveFunctionId).toHaveBeenCalledWith(null);
      expect(setSelectedNodeIds).toHaveBeenLastCalledWith([node?.id]);
      expect(setFocusDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ nodeId: node?.id }));
    });

    it("greys an implemented event and goes to its node without changing the graph", async () => {
      useHero([{ id: "overlap-1", type: "flow.event.beginOverlap", position: { x: 0, y: 0 }, data: { componentId: "col-1" } }]);
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      await openEvents("col-1");
      const item = await screen.findByTestId("prefab-row-event-flow.event.beginOverlap");
      expect(item.hasAttribute("data-muted")).toBe(true);
      expect(item.getAttribute("aria-disabled")).not.toBe("true");
      fireEvent.click(item);
      expect(applyGraphChange).not.toHaveBeenCalled();
      expect(setSelectedNodeIds).toHaveBeenLastCalledWith(["overlap-1"]);
      expect(setFocusDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "overlap-1" }));
    });

    it("still goes to an implemented event's node in a read-only Class, and implements none", async () => {
      useHero([{ id: "overlap-1", type: "flow.event.beginOverlap", position: { x: 0, y: 0 }, data: { componentId: "col-1" } }]);
      const view = render(<ReadOnlyEditor><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></ReadOnlyEditor>);
      await openEvents("col-1");
      const off = (element: HTMLElement) => element.hasAttribute("disabled") || element.hasAttribute("data-disabled") || element.getAttribute("aria-disabled") === "true";
      const missing = await screen.findByTestId("prefab-row-event-flow.event.endOverlap");
      expect(off(missing)).toBe(true);
      fireEvent.click(missing);
      expect(setSelectedNodeIds).not.toHaveBeenCalled();
      const implemented = screen.getByTestId("prefab-row-event-flow.event.beginOverlap");
      expect(off(implemented)).toBe(false);
      fireEvent.click(implemented);
      expect(setSelectedNodeIds).toHaveBeenLastCalledWith(["overlap-1"]);
      expect(applyGraphChange).not.toHaveBeenCalled();
      view.unmount();
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      await openEvents("col-1");
      expect(off(await screen.findByTestId("prefab-row-event-flow.event.endOverlap"))).toBe(false);
    });

    const drag = (rowId: string, to: { x: number; y: number }) => {
      const tree = screen.getByTestId("prefab-tree");
      tree.getBoundingClientRect = () => ({ top: 0, left: 0, right: 200, bottom: 300, width: 200, height: 300 }) as DOMRect;
      const row = screen.getByTestId(`tree-row-${rowId}`);
      const fire = (type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
        Object.defineProperty(event, "pointerId", { value: 1 });
        Object.defineProperty(event, "pointerType", { value: "mouse" });
        row.dispatchEvent(event);
      };
      fire("pointerdown", 10, 40);
      fire("pointermove", to.x, to.y);
      fire("pointerup", to.x, to.y);
    };

    it("adds a component's Get node where it is dropped on the graph, without moving it in the hierarchy", async () => {
      useHero();
      harness.canvas = { containsClientPoint: (x) => x > 200, clientToFlow: (x, y) => ({ x: x - 200, y }) };
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      drag("col-1", { x: 500, y: 120 });
      expect(reparentComponent).not.toHaveBeenCalled();
      fireEvent.click(await screen.findByTestId("member-access-get"));
      expect(applyGraphChange).toHaveBeenCalledOnce();
      const graph = (applyGraphChange.mock.calls[0] as unknown as [string, { nodes: Array<{ type: string; position: { x: number; y: number }; data: Record<string, unknown> }> }])[1];
      expect(graph.nodes).toHaveLength(1);
      expect(graph.nodes[0]).toMatchObject({ type: "variables.get", position: { x: 300, y: 120 }, data: { componentId: "col-1" } });
    });

    it("ignores a drop outside both the tree and the graph", () => {
      useHero();
      harness.canvas = { containsClientPoint: () => false, clientToFlow: (x, y) => ({ x, y }) };
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      drag("col-1", { x: 500, y: 120 });
      expect(screen.queryByTestId("member-access-chooser")).toBeNull();
      expect(applyGraphChange).not.toHaveBeenCalled();
      expect(reparentComponent).not.toHaveBeenCalled();
    });

    it("still reorders a component dragged within the tree", () => {
      useHero();
      harness.canvas = { containsClientPoint: (x) => x > 200, clientToFlow: (x, y) => ({ x, y }) };
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      drag("col-1", { x: 20, y: 250 });
      expect(reparentComponent).toHaveBeenCalledOnce();
      expect(applyGraphChange).not.toHaveBeenCalled();
    });

    it("offers no Events for a component without events, or in a Prefab asset", async () => {
      useHero();
      const { unmount } = render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("prefab-row-menu-mesh-1"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.queryByTestId("prefab-row-events")).toBeNull();
      unmount();
      harness.assets = [];
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("prefab-row-menu-col-1"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.queryByTestId("prefab-row-events")).toBeNull();
    });
  });

  describe("Wrap With and Replace With in a SceneLayerActor Class", () => {
    const useCard = (extra: Array<(typeof harness.components)[number]> = []) => {
      harness.assets = [{ path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", guid: "hero", parentClass: "SceneLayerActor" } }] as unknown as ProjectAddComponentAsset[];
      harness.components = [
        { id: "frame", classId: "2DVerticalBoxComponent", parentId: null, properties: {} },
        { id: "title", classId: "2DTextComponent", parentId: "frame", properties: {} },
        { id: "body", classId: "2DTextComponent", parentId: "frame", properties: {} },
        { id: "loose", classId: "2DTextComponent", parentId: null, properties: {} },
        ...extra,
      ];
      harness.graph = { nodes: [], edges: [], components: harness.components };
    };
    const openSubmenu = async (rowId: string, submenu: "wrap-with" | "replace-with") => {
      fireEvent.click(screen.getByTestId(`prefab-row-menu-${rowId}`));
      fireEvent.click(await screen.findByTestId(`prefab-row-${submenu}`));
      return screen.findByTestId(`prefab-row-${submenu}-menu`);
    };

    it("wraps the selected sibling components with the picked container", async () => {
      useCard();
      harness.selectedId = "body";
      harness.selectedIds = ["title", "body"];
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      const menu = await openSubmenu("body", "wrap-with");
      expect(menu.textContent).toContain("2D Safe Area");
      fireEvent.click(screen.getByTestId("prefab-row-wrap-2DHorizontalBoxComponent"));
      expect(wrapComponents).toHaveBeenCalledWith(["title", "body"], "2DHorizontalBoxComponent");
    });

    it("says why components under different parents cannot be wrapped, and greys the containers", async () => {
      useCard();
      harness.selectedId = "loose";
      harness.selectedIds = ["title", "loose"];
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      await openSubmenu("loose", "wrap-with");
      expect(screen.getByTestId("prefab-row-wrap-reason").textContent).toBe("Select Components That Share One Parent");
      expect(screen.getByTestId("prefab-row-wrap-2DVerticalBoxComponent").getAttribute("aria-disabled")).toBe("true");
    });

    it("offers Replace With on a container holding children, without its own type, and not on a leaf", async () => {
      useCard();
      harness.selectedId = "frame";
      harness.selectedIds = ["frame"];
      const { unmount } = render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      await openSubmenu("frame", "replace-with");
      expect(screen.queryByTestId("prefab-row-replace-2DVerticalBoxComponent")).toBeNull();
      fireEvent.click(screen.getByTestId("prefab-row-replace-2DOverlayBoxComponent"));
      expect(replaceContainer).toHaveBeenCalledWith("frame", "2DOverlayBoxComponent");
      unmount();
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("prefab-row-menu-title"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.queryByTestId("prefab-row-replace-with")).toBeNull();
      expect(screen.getByTestId("prefab-row-wrap-with")).toBeTruthy();
    });

    it("offers neither outside a SceneLayerActor Class", async () => {
      useCard();
      harness.assets = [];
      render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("prefab-row-menu-frame"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.queryByTestId("prefab-row-wrap-with")).toBeNull();
      expect(screen.queryByTestId("prefab-row-replace-with")).toBeNull();
    });
  });

  it("names the selected component as the Add Component target", () => {
    harness.components = [{ ...createMeshComponent("mesh-1", "box"), name: "Body" }];
    harness.selectedId = "mesh-1";
    harness.selectedIds = ["mesh-1"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("prefab-add-component").getAttribute("aria-label")).toBe("Add Component to Body");
    // Of two with one name, by the number its row shows.
    cleanup();
    harness.components = ["mesh-1", "mesh-2"].map((id) => ({ ...createMeshComponent(id, "box"), name: "Body" }));
    harness.selectedId = "mesh-2";
    harness.selectedIds = ["mesh-2"];
    render(<ActorPrefabPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("prefab-add-component").getAttribute("aria-label")).toBe("Add Component to Body 2");
  });
});

it("takes no edit of a read-only Class's components", async () => {
  harness.components = [createMeshComponent("body", "box"), createMeshComponent("lamp", "sphere")];
  harness.selectedId = "body";
  harness.selectedIds = ["body"];
  render(<ReadOnlyEditor><ActorPrefabPanel {...({} as IDockviewPanelProps)} /></ReadOnlyEditor>);
  await tryEveryCommand();
  for (const edit of [addComponent, removeComponents, duplicateComponents, renameComponent, reparentComponent, wrapComponents, replaceContainer, applyGraphChange]) expect(edit).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
  expect(screen.queryByTestId("prefab-add-component-catalog")).toBeNull();
}, 15_000);
