import { Profiler, useSyncExternalStore } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import {
  createText3DComponent,
  documentId,
  type SerializedGraph,
} from "@haptic/core";
import {
  DocumentProvider,
  useDocumentActions,
  type DocumentActions,
} from "../context/document-context";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { GraphDebugProvider, useGraphDebugStore } from "../context/graph-debug-context";
import { GraphEditingProvider, useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import type { GraphDebugStore } from "../services/graph-debug-store";
import { classIdForGraphPath } from "../services/script-compiler";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { createProjectAsset } from "../lib/create-project-asset";
import {
  addClassMember,
  addVariableAccessNode,
  patchClassMember,
  removeClassMember,
} from "../lib/class-members";
import {
  installMemoryOpfs,
  unmountDocumentProvider,
} from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { stubNodePaletteBodyHeight } from "../testing/node-palette-height";
import { WatchStoreContext } from "../context/watch-store-context";
import { WatchStore } from "../services/watch-store";
import { EditorReadOnlyContext } from "@haptic/editor-kit";
import { GraphInteractionSettingsContext } from "@haptic/graph-ui";
import { KeybindProvider } from "../context/keybind-context";
import { GraphPanel } from "./graph-panel";
import { InspectorPanel } from "./inspector-panel";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { navigateToSessionReportEntry, type SessionReportNavigationHost } from "../services/diagnostic-navigation";
import { PrefabEditingProvider } from "../context/prefab-editing-context";
import { applyLogicGraphCommit, commitLogicGraph } from "../lib/logic-graph-document";
import { BASIC_2D_CLASS_FILE } from "../services/project-scaffold";

// jsdom has no PointerEvent; the palette's Base UI checkbox dispatches one on click.
if (typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

// Every test mounts the real DocumentProvider and creates a project (about 2 s on a quiet machine for the
// first, which also loads the provider's lazy modules); the default 5 s left no room on a loaded CI runner.
vi.setConfig({ testTimeout: 20_000 });

// Stand-ins shared by real-provider tests: see ../testing/real-document-provider.
const provider = vi.hoisted(() => () => import("../testing/real-document-provider"));
vi.mock("../lib/engine-plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugins")>()),
  ensureEnginePluginStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-plugin-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugin-library")>()),
  ensureEnginePluginLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("../lib/engine-extensions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extensions")>()),
  ensureEngineExtensionStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-extension-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extension-library")>()),
  ensureEngineExtensionLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("@haptic/render/scene-load-readiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render/scene-load-readiness")>()),
  waitForSceneLoadingPaint: async () => {},
}));
/** The node Play holds as focused, as its provider keeps it. */
const playFocus = vi.hoisted(() => {
  let nodeId: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => nodeId,
    set: (next: string | null) => {
      nodeId = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
});
// Play is not running; the panel and the Inspector share the focused debugger node.
vi.mock("../context/play-context", () => ({
  usePlay: () => ({
    focusedNodeId: useSyncExternalStore(playFocus.subscribe, playFocus.get),
    clearFocusedNode: () => playFocus.set(null),
  }),
  usePlayFocusedNodeId: () => useSyncExternalStore(playFocus.subscribe, playFocus.get),
  usePlaySimulationDocumentId: () => null,
}));

const MAIN_CLASS_ID = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });

const seen: {
  actions: DocumentActions | null;
  documents: DocumentStateProbe | null;
  panelProps: IDockviewPanelProps;
  graphId: string;
  selection: { nodeIds: string[]; memberId: string | null } | null;
  selectMember: ((id: string) => void) | null;
  validation: ReturnType<typeof useValidation> | null;
} = { actions: null, documents: null, panelProps: {} as IDockviewPanelProps, graphId: MAIN_CLASS_ID, selection: null, selectMember: null, validation: null };

/** Records the shared graph selection the Inspector and Class window read. */
function GraphSelectionProbe() {
  const { setSelectedMemberId } = useGraphEditing();
  const { selectedNodeIds, selectedMemberId } = useGraphSelection();
  seen.selectMember = setSelectedMemberId;
  seen.selection = { nodeIds: selectedNodeIds, memberId: selectedMemberId };
  return null;
}

/** Records the Compiler Results focus the graph frames. */
function ValidationProbe() {
  seen.validation = useValidation();
  return null;
}

/** The Class graph panel for `seen.graphId` (Main by default), mounted once its tab is open. */
function MainClassGraph() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  const graphId = seen.graphId;
  if (!seen.documents.openDocuments.some((doc) => doc.id === graphId)) {
    return null;
  }
  return (
    <KeybindProvider>
    <ValidationProvider>
      <GraphEditingProvider>
        <GraphSelectionProbe />
        <ValidationProbe />
        <DocumentWorkspaceProvider documentId={graphId}>
          <GraphPanel {...seen.panelProps} />
        </DocumentWorkspaceProvider>
      </GraphEditingProvider>
    </ValidationProvider>
    </KeybindProvider>
  );
}

/** Compiles as the toolbar does: the open graphs are checked and each one's problems show. */
async function compileGraphs(): Promise<void> {
  const checks = await act(() => seen.actions!.checkOpenGraphs());
  act(() => seen.validation!.revealDiagnostics(checks));
}

/** Longer than the graph checks' debounce, so their rows are in. */
const VALIDATION_SETTLE_MS = 400;

function GraphTabs({ functions, renders }: { functions: readonly string[]; renders: Record<string, number> }) {
  const tab = (id: string, params: object) => (
    <Profiler key={id} id={id} onRender={() => { renders[id] = (renders[id] ?? 0) + 1; }}>
      <GraphPanel {...({ params } as IDockviewPanelProps)} />
    </Profiler>
  );
  return (
    <KeybindProvider>
      <ValidationProvider>
        <GraphEditingProvider>
          <GraphSelectionProbe />
          <DocumentWorkspaceProvider documentId={MAIN_CLASS_ID}>
            {tab("event", {})}
            {functions.map((functionId) => tab(functionId, { functionId }))}
          </DocumentWorkspaceProvider>
        </GraphEditingProvider>
      </ValidationProvider>
    </KeybindProvider>
  );
}

function openContent<T>(id: string): T {
  const doc = seen.documents!.openDocuments.find((entry) => entry.id === id);
  if (!doc?.content) throw new Error(`${id} is not open.`);
  return doc.content as T;
}

beforeEach(installMemoryOpfs);

let restorePaletteHeight: (() => void) | undefined;

afterEach(async () => {
  restorePaletteHeight?.();
  restorePaletteHeight = undefined;
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
  seen.panelProps = {} as IDockviewPanelProps;
  seen.graphId = MAIN_CLASS_ID;
  seen.selection = null;
  seen.selectMember = null;
  seen.validation = null;
  playFocus.set(null);
});

describe("Graph panel", () => {
  it("renders no other open function graph for a selection in the focused one", async () => {
    const functions = ["fn-a", "fn-b", "fn-c"];
    const renders: Record<string, number> = {};
    /** The Class's Event Graph and three function tabs, all open, as DockView keeps them mounted. */
    function Tabs() {
      seen.actions = useDocumentActions();
      seen.documents = useDocumentStateProbe();
      const open = seen.documents.openDocuments.some((doc) => doc.id === MAIN_CLASS_ID && (doc.content as SerializedGraph | null)?.functionGraphs?.["fn-c"]);
      return open ? <GraphTabs functions={functions} renders={renders} /> : null;
    }
    render(<DocumentProvider><Tabs /></DocumentProvider>);
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Tabs", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const log = (id: string) => ({ id, type: "debug.printString", position: { x: 80, y: 80 }, data: { title: "Print String" } });
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [log("event-log")],
      edges: [],
      members: functions.map((id) => ({ id, kind: "function" as const, name: id, pins: [] })),
      functionGraphs: Object.fromEntries(functions.map((id) => [id, { nodes: [log(`${id}-log`)], edges: [] }])),
    }));
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="event-log"]')).toBeTruthy());
    await act(() => new Promise((resolve) => setTimeout(resolve, VALIDATION_SETTLE_MS)));

    for (const id of Object.keys(renders)) renders[id] = 0;
    fireEvent.click(document.querySelector('.react-flow__node[data-id="event-log"]')!);
    await waitFor(() => expect(seen.selection?.nodeIds).toEqual(["event-log"]));
    expect(renders.event).toBeGreaterThan(0);
    expect(functions.map((id) => renders[id])).toEqual([0, 0, 0]);
  }, 30_000);

  it("converts a Get of an object variable to a Validated Get and back from the node menu", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Gets", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const withVariable = addClassMember(
      { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: [], edges: [] },
      "variable", "Enemy", () => "var-enemy", { typeId: "object", typeClassId: "Actor" },
    );
    await act(() => actions.applyGraphChange(
      MAIN_CLASS_ID,
      addVariableAccessNode(withVariable, withVariable.members!.find((member) => member.id === "var-enemy")!, "get", {
        idFactory: () => "get-enemy",
      }),
    ));
    const typeOf = () => openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((node) => node.id === "get-enemy")?.type;
    const convert = async (label: string) => {
      await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="get-enemy"]')).toBeTruthy());
      fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="get-enemy"]')!.firstElementChild!);
      fireEvent.click(await screen.findByRole("menuitem", { name: label }));
    };
    await convert("Convert to Validated Get");
    await waitFor(() => expect(typeOf()).toBe("variables.getValidated"));
    await convert("Convert to Get");
    await waitFor(() => expect(typeOf()).toBe("variables.get"));
  });

  it("adds an event's Call Parent from Add Super Node as one graph change, selects it, then shows the item disabled", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Super", { kind: "2d" }));
    const create = (name: string, parentClass: string) =>
      createProjectAsset({
        registry: seen.documents!.assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name,
        parentClass,
      });
    await act(() => create("Base", "Actor"));
    const child = await act(() => create("Child", "Base"));
    act(() => actions.noteAssetsCreated());
    const childId = documentId({ kind: "graph", path: child.path });
    seen.graphId = childId;
    await act(() => actions.openDocument({ kind: "graph", path: child.path, label: "Child" }));
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: { title: "Event Begin Play" } };
    const own = { id: "ping", type: "flow.event.custom", position: { x: 80, y: 400 }, data: { title: "Event Ping", name: "Ping" } };
    await act(() =>
      actions.applyGraphChange(childId, { ...openContent<SerializedGraph>(childId), nodes: [begin, own], edges: [] }),
    );
    const openMenu = async (id: string) => {
      await waitFor(() => expect(document.querySelector(`.react-flow__node[data-id="${id}"]`)).toBeTruthy());
      fireEvent.contextMenu(document.querySelector(`.react-flow__node[data-id="${id}"]`)!.firstElementChild!);
      return screen.findByRole("menu");
    };

    // The Class's own custom event has no parent version to call.
    const ownMenu = await openMenu("ping");
    expect(within(ownMenu).queryByRole("menuitem", { name: "Add Super Node" })).toBeNull();
    fireEvent.keyDown(ownMenu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const change = vi.spyOn(actions, "applyGraphChange");
    const offered = within(await openMenu("begin")).getByRole("menuitem", { name: "Add Super Node" });
    // The item shows its keybind.
    expect(offered.getAttribute("aria-keyshortcuts")).toBe("Alt+S");
    fireEvent.click(offered);
    await waitFor(() =>
      expect(openContent<SerializedGraph>(childId).nodes.find((node) => node.type === "flow.event.callParent")?.data)
        .toMatchObject({ eventType: "flow.event.beginPlay" }),
    );
    expect(change).toHaveBeenCalledTimes(1);
    const callId = openContent<SerializedGraph>(childId).nodes.find((node) => node.type === "flow.event.callParent")!.id;
    expect(openContent<SerializedGraph>(childId).edges).toContainEqual(
      expect.objectContaining({ source: "begin", sourceHandle: "execOut", target: callId, targetHandle: "execIn" }),
    );
    await waitFor(() => expect(seen.selection?.nodeIds).toEqual([callId]));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const item = within(await openMenu("begin")).getByRole<HTMLButtonElement>("menuitem", { name: "Add Super Node" });
    expect(item.disabled).toBe(true);
  });

  it("adds the one selected event's Call Parent from Alt+S, and lets the key pass when it cannot", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Super Key", { kind: "2d" }));
    const create = (name: string, parentClass: string) =>
      createProjectAsset({
        registry: seen.documents!.assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name,
        parentClass,
      });
    await act(() => create("Base", "Actor"));
    const child = await act(() => create("Child", "Base"));
    act(() => actions.noteAssetsCreated());
    const childId = documentId({ kind: "graph", path: child.path });
    seen.graphId = childId;
    await act(() => actions.openDocument({ kind: "graph", path: child.path, label: "Child" }));
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: { title: "Event Begin Play" } };
    const tick = { id: "tick", type: "flow.event.tick", position: { x: 80, y: 400 }, data: { title: "Event Tick" } };
    const own = { id: "ping", type: "flow.event.custom", position: { x: 80, y: 700 }, data: { title: "Event Ping", name: "Ping" } };
    await act(() =>
      actions.applyGraphChange(childId, { ...openContent<SerializedGraph>(childId), nodes: [begin, tick, own], edges: [] }),
    );
    const nodeEl = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
    await waitFor(() => expect(nodeEl("ping")).toBeTruthy());
    const select = async (...ids: string[]) => {
      fireEvent.pointerDown(screen.getByTestId("graph-editor"));
      if (ids.length > 1) fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
      for (const id of ids) fireEvent.click(nodeEl(id));
      if (ids.length > 1) fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
      await waitFor(() => expect(seen.selection?.nodeIds).toEqual(ids));
      nodeEl(ids[0]!).focus();
    };
    /** Alt+S on the canvas, pressed and released (React Flow tracks held keys); true when nothing took the key. */
    const press = () => {
      const init = { key: "s", code: "KeyS", altKey: true };
      const passed = fireEvent.keyDown(document.activeElement!, init);
      fireEvent.keyUp(document.activeElement!, init);
      return passed;
    };
    const change = vi.spyOn(actions, "applyGraphChange");

    // Two selected events are not one; the Class's own custom event has no parent version. (A plain click on a node
    // outside the group replaces the selection.)
    await select("begin", "tick");
    expect(press()).toBe(true);
    await select("ping");
    expect(press()).toBe(true);
    expect(change).not.toHaveBeenCalled();

    await select("begin");
    expect(press()).toBe(false);
    await waitFor(() =>
      expect(openContent<SerializedGraph>(childId).nodes.find((node) => node.type === "flow.event.callParent")?.data)
        .toMatchObject({ eventType: "flow.event.beginPlay" }),
    );
    expect(change).toHaveBeenCalledTimes(1);
    const callId = openContent<SerializedGraph>(childId).nodes.find((node) => node.type === "flow.event.callParent")!.id;
    await waitFor(() => expect(seen.selection?.nodeIds).toEqual([callId]));

    // Once the event has its Call Parent, the key passes again.
    await select("begin");
    expect(press()).toBe(true);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("offers a function added in another open Class tab before it is saved", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Palette", { kind: "2d" }));
    const helper = await act(() =>
      createProjectAsset({
        registry: seen.documents!.assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name: "Helper",
      }),
    );
    act(() => actions.noteAssetsCreated());
    const helperId = documentId({ kind: "graph", path: helper.path });
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    expect(screen.getByTestId("graph-panel")).toBeTruthy();
    await act(() =>
      actions.openDocument({ kind: "graph", path: helper.path, label: "Helper" }),
    );

    const graph = openContent<SerializedGraph>(helperId);
    await act(() =>
      actions.applyGraphChange(helperId, {
        ...graph,
        members: [
          ...(graph.members ?? []),
          { id: "launch", kind: "function", name: "Launch" },
        ],
      }),
    );
    // Unsaved: only the Helper tab is dirty.
    expect(seen.documents!.dirtyDocuments.map((doc) => doc.id)).toEqual([helperId]);

    // The Main graph has stayed mounted since before the edit. Calls on
    // another class need a Target, so Context Sensitive hides them.
    restorePaletteHeight = stubNodePaletteBodyHeight();
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.click(screen.getByTestId("node-palette-context-sensitive"));
    fireEvent.change(screen.getByTestId("node-palette-search"), {
      target: { value: "Launch" },
    });
    expect(
      await within(screen.getByTestId("node-palette")).findByText("Launch"),
    ).toBeTruthy();
  });

  it("offers a Get row for a component its parent Class adds, and counts its parent's Rigid Body for its own Collider", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Inherited", { kind: "2d" }));
    const create = (name: string, parentClass: string) =>
      createProjectAsset({
        registry: seen.documents!.assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name,
        parentClass,
      });
    const base = await act(() => create("Base", "Actor"));
    const child = await act(() => create("Child", "Base"));
    act(() => actions.noteAssetsCreated());
    const baseId = documentId({ kind: "graph", path: base.path });
    await act(() => actions.openDocument({ kind: "graph", path: base.path, label: "Base" }));
    const baseGraph = openContent<SerializedGraph>(baseId);
    await act(() =>
      actions.applyGraphChange(baseId, {
        ...baseGraph,
        components: [
          ...(baseGraph.components ?? []), createText3DComponent("label"),
          { id: "body", classId: "RigidBodyComponent", name: "Rigid Body", properties: {} },
        ],
      }),
    );
    seen.graphId = documentId({ kind: "graph", path: child.path });
    await act(() => actions.openDocument({ kind: "graph", path: child.path, label: "Child" }));

    restorePaletteHeight = stubNodePaletteBodyHeight();
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), {
      target: { value: "Get 3D Text" },
    });
    expect(
      await within(screen.getByTestId("node-palette")).findByText("Get 3D Text"),
    ).toBeTruthy();

    const childGraph = openContent<SerializedGraph>(seen.graphId);
    await act(() =>
      actions.applyGraphChange(seen.graphId, {
        ...childGraph,
        components: [{ id: "shape", classId: "ColliderComponent", name: "Collider", properties: {} }],
      }),
    );
    // Longer than the validation debounce.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
    expect(seen.validation!.diagnostics.filter((row) => row.code.startsWith("physics."))).toEqual([]);
  }, 30_000);

  it("duplicates a custom event under a free name and leaves a second Event Tick out", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Events", { kind: "2d" }));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const tick = {
      id: "tick",
      type: "flow.event.tick",
      position: { x: 80, y: 400 },
      data: { title: "Event Tick", __nodeType: "flow.event.tick" },
    };
    await act(() =>
      actions.applyGraphChange(
        MAIN_CLASS_ID,
        addClassMember(
          { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: [tick], edges: [] },
          "event",
          "Open Door",
          () => "open-door",
        ),
      ),
    );
    await waitFor(() => expect(document.querySelector('[data-id="open-door"]')).toBeTruthy());

    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    for (const id of ["open-door", "tick"]) {
      fireEvent.click(document.querySelector(`.react-flow__node[data-id="${id}"]`)!);
    }
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.keyDown(document.body, { key: "d", code: "KeyD", ctrlKey: true });
    fireEvent.keyUp(document.body, { key: "d", code: "KeyD", ctrlKey: true });

    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes).toHaveLength(3));
    const nodes = openContent<SerializedGraph>(MAIN_CLASS_ID).nodes;
    expect(
      nodes.filter((node) => node.type === "flow.event.custom").map((node) => node.data.name),
    ).toEqual(["Open Door", "Open Door_1"]);
    expect(nodes.filter((node) => node.type === "flow.event.tick")).toHaveLength(1);
    expect(screen.getByTestId("graph-notice").textContent).toBe("Event Tick is already in this graph.");
  });

  it("pastes nodes copied in the Event Graph into a function tab, without the events", async () => {
    const ui = () => (
      <DocumentProvider>
        <EditorSessionStateProvider>
          <MainClassGraph />
        </EditorSessionStateProvider>
      </DocumentProvider>
    );
    const view = render(ui());
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Clipboard", { kind: "2d" }));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const node = (id: string, type: string, title: string, y: number) => ({
      id, type, position: { x: 80, y }, data: { title, __nodeType: type },
    });
    await act(() =>
      actions.applyGraphChange(MAIN_CLASS_ID, {
        ...addClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "function", "Jump", () => "fn-jump"),
        nodes: [node("tick", "flow.event.tick", "Event Tick", 0), node("log", "debug.log", "Print String", 200)],
        edges: [],
      }),
    );
    await waitFor(() => expect(document.querySelector('[data-id="log"]')).toBeTruthy());
    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    for (const id of ["tick", "log"]) fireEvent.click(document.querySelector(`.react-flow__node[data-id="${id}"]`)!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(screen.getByTestId("graph-copy"));

    // The function's tab has a canvas of its own.
    seen.panelProps = {
      params: { functionId: "fn-jump" },
      api: {
        isActive: true,
        isVisible: true,
        title: "Jump",
        onDidActiveChange: () => ({ dispose: () => {} }),
        onDidVisibilityChange: () => ({ dispose: () => {} }),
        setTitle: vi.fn(),
        close: vi.fn(),
      },
    } as unknown as IDockviewPanelProps;
    view.rerender(ui());
    await waitFor(() => expect(document.querySelector('[data-id="fn-jump-input"]')).toBeTruthy());
    const jumpTypes = () => openContent<SerializedGraph>(MAIN_CLASS_ID).functionGraphs!["fn-jump"]!.nodes.map((entry) => entry.type);
    const before = jumpTypes();
    fireEvent.click(screen.getByTestId("graph-paste"));
    await waitFor(() => expect(jumpTypes()).toEqual([...before, "debug.log"]));
    expect(screen.getByTestId("graph-notice").textContent).toBe("Event Tick is an event, which only the Event Graph holds.");
  });

  it("shows its function in a function tab, retitles on rename, and closes on delete", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Tabs", { kind: "2d" }));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const panelApi = {
      isActive: true,
      isVisible: true,
      title: "Jump",
      onDidActiveChange: () => ({ dispose: () => {} }),
      onDidVisibilityChange: () => ({ dispose: () => {} }),
      setTitle: vi.fn((title: string) => {
        panelApi.title = title;
      }),
      close: vi.fn(),
    };
    // The Class panel opens the tab once the function exists.
    seen.panelProps = {
      params: { functionId: "fn-jump" },
      api: panelApi,
    } as unknown as IDockviewPanelProps;
    await act(() =>
      actions.applyGraphChange(
        MAIN_CLASS_ID,
        addClassMember(
          openContent<SerializedGraph>(MAIN_CLASS_ID),
          "function",
          "Jump",
          () => "fn-jump",
        ),
      ),
    );
    expect(document.querySelector('[data-id="fn-jump-input"]')).toBeTruthy();

    await act(() =>
      actions.applyGraphChange(
        MAIN_CLASS_ID,
        patchClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "fn-jump", {
          name: "Leap",
        }),
      ),
    );
    expect(panelApi.title).toBe("Leap");
    expect(panelApi.close).not.toHaveBeenCalled();

    await act(() =>
      actions.applyGraphChange(
        MAIN_CLASS_ID,
        removeClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "fn-jump"),
      ),
    );
    expect(panelApi.close).toHaveBeenCalled();
  });

  it("selects a focused diagnostic's node and ends the focus once the user clicks away", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Focus", { kind: "2d" }));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const tick = { id: "tick", type: "flow.event.tick", position: { x: 80, y: 80 }, data: { title: "Event Tick", __nodeType: "flow.event.tick" } };
    await act(() =>
      actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: [tick], edges: [] }),
    );
    await waitFor(() => expect(document.querySelector('[data-id="tick"]')).toBeTruthy());

    const diagnostic = {
      severity: "warning" as const,
      code: "graph.unused_event",
      message: "Event Tick does nothing.",
      assetGuid: BASIC_2D_CLASS_FILE,
      graphId: MAIN_CLASS_ID,
      nodeId: "tick",
    };
    act(() => seen.validation!.setFocusDiagnostic(diagnostic));
    await waitFor(() => expect(seen.selection?.nodeIds).toEqual(["tick"]));
    expect(seen.validation!.focusDiagnostic).toBe(diagnostic);

    fireEvent.click(document.querySelector(".react-flow__pane")!);
    await waitFor(() => expect(seen.validation!.focusDiagnostic).toBeNull());
    expect(seen.selection?.nodeIds).toEqual([]);
  });

  it("returns the selection to the still-selected node when it is tapped after a Class member was chosen", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Retap", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const graph = addClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "variable", "Score", () => "var-score", { typeId: "int" });
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...graph,
      nodes: [{ id: "print", type: "debug.print", position: { x: 80, y: 80 }, data: {} }],
      edges: [],
    }));
    const tap = () => {
      fireEvent.pointerDown(screen.getByTestId("graph-editor"));
      fireEvent.click(document.querySelector('.react-flow__node[data-id="print"]')!);
    };
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="print"]')).toBeTruthy());
    tap();
    await waitFor(() => expect(seen.selection).toEqual({ nodeIds: ["print"], memberId: null }));
    act(() => seen.selectMember!("var-score"));
    expect(seen.selection).toEqual({ nodeIds: [], memberId: "var-score" });
    tap();
    await waitFor(() => expect(seen.selection).toEqual({ nodeIds: ["print"], memberId: null }));
  });

  it("selects a breakpoint's node on each visit, after a click away or beside another selected node", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Visits", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "stop", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: {} },
        { id: "other", type: "flow.event.custom", position: { x: 80, y: 400 }, data: { name: "Ping" } },
      ],
      edges: [],
    }));
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="stop"]')).toBeTruthy());
    // Each step is its own act, so React commits between them as it does in the editor.
    const host: SessionReportNavigationHost = {
      openCount: { current: 0 },
      findAsset: () => ({ type: "Class", path: BASIC_2D_CLASS_FILE, name: "Main" }) as never,
      currentFocus: () => seen.validation!.focusDiagnostic,
      setFocusDiagnostic: (next) => act(() => seen.validation!.setFocusDiagnostic(next)),
      setFocusedNodeId: (id) => act(() => playFocus.set(id)),
      openDocument: async (ref) => { await act(() => actions.openDocument(ref)); },
      isDocumentOpen: () => true,
      setActiveDocument: (id) => act(() => actions.setActiveDocument(id)),
      setSceneMode: () => {},
      requestDocumentFocus: () => {},
      log: () => {},
    };
    const visit = () =>
      navigateToSessionReportEntry({ severity: "info", code: "debug.breakpoint", message: "Paused", assetGuid: "main", nodeId: "stop" }, host);
    const selected = () => [...document.querySelectorAll(".react-flow__node.selected")].map((node) => node.getAttribute("data-id"));

    await visit();
    await waitFor(() => expect(selected()).toEqual(["stop"]));
    fireEvent.click(document.querySelector(".react-flow__pane")!);
    await waitFor(() => expect(selected()).toEqual([]));
    // Nor does the Inspector, which reads Play's focused node, hold on to it.
    expect(playFocus.get()).toBeNull();
    await visit();
    await waitFor(() => expect(selected()).toEqual(["stop"]));

    // With the node still selected in a group, the next visit goes to it alone.
    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(document.querySelector('.react-flow__node[data-id="other"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    await waitFor(() => expect(selected()).toEqual(["stop", "other"]));
    await visit();
    await waitFor(() => expect(selected()).toEqual(["stop"]));
  });

  it.each([
    { type: "array.make", data: {}, count: 2, pins: ["item0", "item1"] },
    { type: "map.make", data: {}, count: 2, pins: ["key1", "value1"] },
    { type: "flow.sequence", data: {}, count: 3, pins: ["then2"] },
    { type: "array.make", data: { count: 31 }, count: 32, pins: ["item31"] },
  ])("adds one pin to a $type from its Add Pin control as one graph change", async ({ type, data, count, pins }) => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Add Pin", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [{ id: "grow", type, position: { x: 0, y: 0 }, data }],
      edges: [],
    }));
    const node = () => document.querySelector<HTMLElement>('.react-flow__node[data-id="grow"]');
    const button = () => node()?.querySelector<HTMLElement>('[data-testid="graph-node-add-pin"]') ?? null;
    await waitFor(() => expect(button()).toBeTruthy());

    const change = vi.spyOn(actions, "applyGraphChange");
    fireEvent.click(button()!);
    await waitFor(() => {
      const stored = openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((entry) => entry.id === "grow");
      expect(stored?.data.count).toBe(count);
    });
    expect(change).toHaveBeenCalledTimes(1);
    for (const pin of pins) {
      await waitFor(() => expect(node()!.querySelector(`[data-pin-id="${pin}"]`)).toBeTruthy());
    }
    // At its maximum the node offers no more.
    if (count === 32) await waitFor(() => expect(button()).toBeNull());
    else expect(button()).toBeTruthy();
  });

  it("removes a Make Array item from its pin menu as one graph change, moving the later item's wire down", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Remove Pin", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const ints = { aType: "int", bType: "int" };
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "first", type: "math.add", position: { x: 0, y: 0 }, data: ints },
        { id: "second", type: "math.add", position: { x: 0, y: 200 }, data: ints },
        { id: "make", type: "array.make", position: { x: 400, y: 0 }, data: { count: 2 } },
      ],
      edges: [
        { id: "w0", source: "first", sourceHandle: "out", target: "make", targetHandle: "item0" },
        { id: "w1", source: "second", sourceHandle: "out", target: "make", targetHandle: "item1" },
      ],
    }));
    const handle = () => document.querySelector('.react-flow__handle[data-nodeid="make"][data-handleid="item0"]');
    await waitFor(() => expect(handle()).toBeTruthy());

    const change = vi.spyOn(actions, "applyGraphChange");
    fireEvent.contextMenu(handle()!);
    fireEvent.click(await screen.findByTestId("graph-pin-remove"));
    await waitFor(() => {
      const stored = openContent<SerializedGraph>(MAIN_CLASS_ID);
      expect(stored.nodes.find((entry) => entry.id === "make")?.data.count).toBe(1);
      expect(stored.edges.map((edge) => [edge.source, edge.targetHandle])).toEqual([["second", "item0"]]);
    });
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("retitles a Set Save node when its field is renamed in the open Save Game tab", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Save Fields", { kind: "2d" }));
    const progress = await act(() => createProjectAsset({
      registry: seen.documents!.assetRegistry!, rootId: "project", folderRelative: "", type: "SaveGame", name: "Progress",
    }));
    act(() => actions.noteAssetsCreated());
    act(() => actions.updateProjectSettings({ saveGame: { definitionGuid: progress.header.guid, defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false } }));
    const progressId = documentId({ kind: "save-game", path: progress.path });
    await act(() => actions.openDocument({ kind: "save-game", path: progress.path, label: "Progress" }));
    const field = (name: string) => ({ id: "coins", name, type: "int", defaultValue: 0 });
    await act(() => actions.applyAssetDocumentChange(progressId, { ...openContent<Record<string, unknown>>(progressId), fields: [field("Coins")] }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [{ id: "set-coins", type: "saveGame.setField", position: { x: 0, y: 0 },
        data: { fieldId: "coins", fieldName: "Coins", typeId: "int", title: "Set Save Coins", "default:value": 0 } }],
      edges: [],
    }));
    const node = () => document.querySelector<HTMLElement>('.react-flow__node[data-id="set-coins"]');
    await waitFor(() => expect(node()?.textContent).toContain("Set Save Coins"));

    // Renamed in the Save Game tab, unsaved: the open graph follows at once.
    await act(() => actions.applyAssetDocumentChange(progressId, { ...openContent<Record<string, unknown>>(progressId), fields: [field("Gold")] }));
    await waitFor(() => expect(node()?.textContent).toContain("Set Save Gold"));
    expect(node()!.textContent).not.toContain("Coins");
    await compileGraphs();
    expect(seen.validation!.diagnosticsOf(MAIN_CLASS_ID).filter((entry) => entry.code === "saveGame.missing_field")).toEqual([]);

    // Deleted: the graph reports the node by the name it was saved with, which the canvas shows again.
    await act(() => actions.applyAssetDocumentChange(progressId, { ...openContent<Record<string, unknown>>(progressId), fields: [] }));
    await waitFor(() => expect(node()!.textContent).toContain("Set Save Coins"));
    await compileGraphs();
    await waitFor(() => expect(seen.validation!.diagnosticsOf(MAIN_CLASS_ID).filter((entry) => entry.code === "saveGame.missing_field").map((entry) => [entry.nodeId, entry.message])).toEqual([
      ["set-coins", "The Save Game field 'Coins' no longer exists. Delete the node or replace it with another field's"],
    ]));
    expect(node()!.textContent).toContain("Set Save Coins");
  });

  it("rebuilds a node's stale saved pins from Refresh Node as one graph change, and commits nothing for a healthy one", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Refresh Node", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const stringPin = (id: string, direction: "in" | "out") => ({ id, name: id, kind: "data", direction, type: { kind: "string" } });
    // Concat keeps its saved pins on every hydration; these lack its `b` input.
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [{
        id: "concat",
        type: "string.concat",
        position: { x: 0, y: 0 },
        data: { "default:a": "Hello", __pins: [stringPin("a", "in"), stringPin("out", "out")] },
      }],
      edges: [],
    }));
    const node = () => document.querySelector<HTMLElement>('.react-flow__node[data-id="concat"]');
    await waitFor(() => expect(node()?.querySelector('[data-pin-id="a"]')).toBeTruthy());
    expect(node()!.querySelector('[data-pin-id="b"]')).toBeNull();

    const change = vi.spyOn(actions, "applyGraphChange");
    const refresh = async () => {
      fireEvent.contextMenu(node()!.firstElementChild!);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Refresh Node" }));
    };
    await refresh();
    await waitFor(() => {
      const stored = openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((entry) => entry.id === "concat");
      expect((stored?.data.__pins as Array<{ id: string }>).map((entry) => entry.id)).toEqual(["a", "b", "out"]);
      expect(stored?.data["default:a"]).toBe("Hello");
    });
    expect(change).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(node()!.querySelector('[data-pin-id="b"]')).toBeTruthy());

    await refresh();
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("removes a wire to a pin its node no longer has, which the canvas cannot show, with Refresh Node on that node", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Refresh Wires", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id, source, sourceHandle, target, targetHandle });
    const live = wire("live", "begin", "execOut", "log", "execIn");
    // The Switch's case for an Enum member that was deleted in another copy of the project.
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "log", type: "debug.log", position: { x: 300, y: 0 }, data: {} },
        { id: "switch", type: "enum.switch", position: { x: 0, y: 300 }, data: { enumGuid: "mode", members: [{ id: "a", name: "A" }] } },
      ],
      edges: [live, wire("gone", "switch", "case:b", "log", "execIn")],
    }));
    const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
    await waitFor(() => expect(node("switch")).toBeTruthy());
    const refresh = async (id: string) => {
      fireEvent.contextMenu(node(id)!.firstElementChild!);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Refresh Node" }));
    };
    const wires = () => openContent<SerializedGraph>(MAIN_CLASS_ID).edges.map((edge) => edge.id);
    // Another node's refresh is not about that wire.
    await refresh("begin");
    expect(wires()).toEqual(["live", "gone"]);
    await refresh("switch");
    await waitFor(() => expect(wires()).toEqual(["live"]));
  });

  it("promotes an output pin to a Class variable from its pin menu as one change, selects it and shows its wired Set", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Promote", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [{ id: "concat", type: "string.concat", position: { x: 0, y: 0 }, data: {} }],
      edges: [],
    }));
    const handle = (nodeId: string, pinId: string) =>
      document.querySelector(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"]`);
    await waitFor(() => expect(handle("concat", "out")).toBeTruthy());

    const change = vi.spyOn(actions, "applyGraphChange");
    fireEvent.contextMenu(handle("concat", "out")!);
    // An Event Graph has no Local Variables.
    expect(screen.queryByTestId("graph-pin-promote-local-variable")).toBeNull();
    fireEvent.click(await screen.findByTestId("graph-pin-promote-variable"));
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    const stored = openContent<SerializedGraph>(MAIN_CLASS_ID);
    const variable = stored.members?.find((member) => member.kind === "variable");
    expect(variable).toMatchObject({ name: "Out", typeId: "string", defaultValue: "" });
    const set = stored.nodes.find((entry) => entry.type === "variables.set");
    expect(set?.data).toMatchObject({ variableId: variable?.id, title: "Set Out" });
    expect(stored.edges.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle]))
      .toEqual([["concat", "out", set?.id, "value"]]);
    expect(seen.selection?.memberId).toBe(variable?.id);
    // The canvas hydrates the new node at once: its value input is there, wired.
    await waitFor(() => expect(handle(set!.id, "value")).toBeTruthy());
  });

  it.each([false, true])("offers Watch Pin in the menu of a pin the node menu can watch, in step with it (read-only: %s)", async (readOnly) => {
    const watches = new WatchStore();
    render(
      <DocumentProvider>
        <WatchStoreContext.Provider value={watches}>
          <EditorReadOnlyContext.Provider value={readOnly}>
            <MainClassGraph />
          </EditorReadOnlyContext.Provider>
        </WatchStoreContext.Provider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Watch Pin", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "concat", type: "string.concat", position: { x: 0, y: 0 }, data: {} },
        { id: "log", type: "debug.log", position: { x: 400, y: 0 }, data: {} },
        { id: "quiet", type: "debug.log", position: { x: 400, y: 300 }, data: {} },
      ],
      edges: [{ id: "w", source: "concat", sourceHandle: "out", target: "log", targetHandle: "message" }],
    }));
    const handle = (nodeId: string, pinId: string) =>
      document.querySelector(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"]`);
    await waitFor(() => expect(handle("quiet", "message")).toBeTruthy());
    const rows = () => [...screen.getByTestId("context-menu-panel").querySelectorAll("[data-testid], .context-menu-separator")]
      .map((row) => row.classList.contains("context-menu-separator") ? "|" : row.getAttribute("data-testid"));
    const close = () => fireEvent.keyDown(screen.getByTestId("context-menu-panel"), { key: "Escape" });
    const pinWatchItem = (nodeId: string, pinId: string) => {
      fireEvent.contextMenu(handle(nodeId, pinId)!);
      return screen.queryByTestId("graph-pin-watch");
    };

    // A wired output: last, after the pin's other items (Promote to Variable only where the graph is editable).
    expect(pinWatchItem("concat", "out")?.getAttribute("aria-checked")).toBe("false");
    expect(rows()).toEqual(readOnly
      ? ["context-menu-item-pin-type", "|", "graph-pin-watch"]
      : ["context-menu-item-pin-type", "|", "context-menu-item-break-pin-links", "|", "graph-pin-promote-variable", "|", "graph-pin-watch"]);
    fireEvent.click(screen.getByTestId("graph-pin-watch"));
    expect(watches.list().map((entry) => entry.kind === "pin" && [entry.nodeId, entry.pinId, entry.direction])).toEqual([["concat", "out", "out"]]);

    // The node menu's submenu shows it watched, and a watch added there shows on the pin.
    if (screen.queryByTestId("context-menu-panel")) close();
    fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="log"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("context-menu-item-watch-pin"));
    fireEvent.click(await screen.findByTestId("context-menu-item-watch-in-message"));
    if (screen.queryByTestId("context-menu-panel")) close();
    expect(pinWatchItem("log", "message")?.getAttribute("aria-checked")).toBe("true");
    close();
    fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="concat"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("context-menu-item-watch-pin"));
    expect((await screen.findByTestId("context-menu-item-watch-out-out")).getAttribute("aria-checked")).toBe("true");
    close();

    // Not watchable: an exec pin, an unwired input, an input of a pure node.
    for (const [nodeId, pinId] of [["log", "execIn"], ["quiet", "message"], ["concat", "a"]] as const) {
      expect(pinWatchItem(nodeId, pinId)).toBeNull();
      close();
    }
  });

  it("shows a Watch Pin toggle at once in the open pin menu and the node menu's submenu, and toggles it back", async () => {
    const watches = new WatchStore();
    render(
      <DocumentProvider>
        <WatchStoreContext.Provider value={watches}>
          <MainClassGraph />
        </WatchStoreContext.Provider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Watch Toggle", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [{ id: "concat", type: "string.concat", position: { x: 0, y: 0 }, data: {} }],
      edges: [],
    }));
    const handle = () => document.querySelector('.react-flow__handle[data-nodeid="concat"][data-handleid="out"]');
    await waitFor(() => expect(handle()).toBeTruthy());

    // The pin menu stays open on a toggle, so it shows the new state, and the next click undoes it.
    fireEvent.contextMenu(handle()!);
    const toggle = () => screen.getByTestId("graph-pin-watch");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle());
    expect(watches.list()).toHaveLength(1);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle());
    expect(watches.list()).toHaveLength(0);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    fireEvent.keyDown(screen.getByTestId("context-menu-panel"), { key: "Escape" });

    // The same in the node menu's submenu.
    fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="concat"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("context-menu-item-watch-pin"));
    const row = () => screen.getByTestId("context-menu-item-watch-out-out");
    fireEvent.click(row());
    expect(watches.list()).toHaveLength(1);
    expect(row().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(row());
    expect(watches.list()).toHaveLength(0);
    expect(row().getAttribute("aria-checked")).toBe("false");
  });

  it("selects its function when the empty canvas of a function tab is clicked", async () => {
    render(
      <DocumentProvider>
        <MainClassGraph />
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Empty Click", { kind: "2d" }));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    seen.panelProps = {
      params: { functionId: "fn-jump" },
      api: {
        isActive: true,
        isVisible: true,
        title: "Jump",
        onDidActiveChange: () => ({ dispose: () => {} }),
        onDidVisibilityChange: () => ({ dispose: () => {} }),
        setTitle: () => {},
        close: () => {},
      },
    } as unknown as IDockviewPanelProps;
    await act(() =>
      actions.applyGraphChange(
        MAIN_CLASS_ID,
        addClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "function", "Jump", () => "fn-jump"),
      ),
    );
    fireEvent.click(document.querySelector('[data-id="fn-jump-input"]')!);
    await waitFor(() => expect(seen.selection).toEqual({ nodeIds: ["fn-jump-input"], memberId: null }));

    fireEvent.click(document.querySelector(".react-flow__pane")!);
    await waitFor(() => expect(seen.selection).toEqual({ nodeIds: [], memberId: "fn-jump" }));
  });
});

describe("Graph panel node states", () => {
  const nodeEl = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
  /** Clears the selection, then clicks the nodes (Control-clicks for a group). */
  const select = async (...ids: string[]) => {
    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    if (seen.selection?.nodeIds.length) {
      fireEvent.click(document.querySelector(".react-flow__pane")!);
      await waitFor(() => expect(seen.selection?.nodeIds).toEqual([]));
    }
    if (ids.length > 1) fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    for (const id of ids) fireEvent.click(nodeEl(id));
    if (ids.length > 1) fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    await waitFor(() => expect(seen.selection?.nodeIds).toEqual(ids));
    nodeEl(ids[0]!).focus();
  };
  /** A chord on the canvas, pressed and released; true when nothing took the key. */
  const press = (shift = false) => {
    const init = { key: shift ? "D" : "d", code: "KeyD", altKey: true, shiftKey: shift };
    const passed = fireEvent.keyDown(document.activeElement!, init);
    fireEvent.keyUp(document.activeElement!, init);
    return passed;
  };
  const stored = (id: string, functionId?: string) => {
    const graph = openContent<SerializedGraph>(MAIN_CLASS_ID);
    const nodes = functionId ? graph.functionGraphs![functionId]!.nodes : graph.nodes;
    return nodes.find((node) => node.id === id)!.data;
  };
  const nodes: SerializedGraph["nodes"] = [
    { id: "print", type: "debug.printString", position: { x: 0, y: 0 }, data: {} },
    { id: "log", type: "debug.log", position: { x: 0, y: 300 }, data: {} },
    { id: "knot", type: "flow.reroute", position: { x: 500, y: 0 }, data: {} },
  ];
  const mount = async (name: string, readOnly = false) => {
    render(
      <DocumentProvider>
        <EditorReadOnlyContext.Provider value={readOnly}>
          <MainClassGraph />
        </EditorReadOnlyContext.Provider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject(name, { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    return actions;
  };

  it("toggles Disable Node and Development Only on the selection from Alt+D and Alt+Shift+D, one undo step each", async () => {
    const actions = await mount("States");
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes, edges: [] }));
    await waitFor(() => expect(nodeEl("knot")).toBeTruthy());
    const change = vi.spyOn(actions, "applyGraphChange");

    // A knot has no state: the key passes.
    await select("knot");
    expect(press()).toBe(true);
    expect(press(true)).toBe(true);
    expect(change).not.toHaveBeenCalled();

    // Print (Development Only by default) and Log, with the knot ignored.
    await select("print", "log", "knot");
    expect(press()).toBe(false);
    await waitFor(() => expect(stored("log").enabledState).toBe("disabled"));
    expect(stored("print").enabledState).toBe("disabled");
    expect(stored("knot")).not.toHaveProperty("enabledState");
    expect(change).toHaveBeenCalledTimes(1);

    // Pressed again, each returns to its type's default, which stores nothing.
    expect(press()).toBe(false);
    await waitFor(() => expect(stored("log")).not.toHaveProperty("enabledState"));
    expect(stored("print")).not.toHaveProperty("enabledState");

    // Mixed states all become Development Only: Print by its default, Log stored.
    expect(press(true)).toBe(false);
    await waitFor(() => expect(stored("log").enabledState).toBe("developmentOnly"));
    expect(stored("print")).not.toHaveProperty("enabledState");
    expect(change).toHaveBeenCalledTimes(3);

    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(stored("log")).not.toHaveProperty("enabledState"));
    expect(stored("print")).not.toHaveProperty("enabledState");
    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(stored("log").enabledState).toBe("disabled"));
    expect(stored("print").enabledState).toBe("disabled");
  });

  it("offers Disable Node and Development Only with their keys for the right-clicked node's selection", async () => {
    const actions = await mount("State Menu");
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes, edges: [] }));
    await waitFor(() => expect(nodeEl("knot")).toBeTruthy());
    const openMenu = async (id: string) => {
      fireEvent.contextMenu(nodeEl(id).firstElementChild!);
      return screen.findByRole("menu");
    };
    const close = async () => {
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    };

    const knotMenu = await openMenu("knot");
    expect(within(knotMenu).queryByTestId("graph-toggle-node-disabled")).toBeNull();
    expect(within(knotMenu).queryByTestId("graph-toggle-development-only")).toBeNull();
    await close();

    await select("print", "log");
    const menu = await openMenu("log");
    const disable = within(menu).getByRole("menuitem", { name: "Disable Node" });
    expect(disable.getAttribute("aria-keyshortcuts")).toBe("Alt+D");
    const developmentOnly = within(menu).getByRole("menuitemcheckbox", { name: "Development Only" });
    expect(developmentOnly.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+D");
    // Log is not Development Only, so the group is not.
    expect(developmentOnly.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(disable);
    await waitFor(() => expect(stored("print").enabledState).toBe("disabled"));
    expect(stored("log").enabledState).toBe("disabled");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const again = await openMenu("print");
    fireEvent.click(within(again).getByRole("menuitem", { name: "Enable Node" }));
    await waitFor(() => expect(stored("print")).not.toHaveProperty("enabledState"));
    expect(stored("log")).not.toHaveProperty("enabledState");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // A menu on a node outside the selection acts on that node alone.
    await select("log");
    fireEvent.click(within(await openMenu("print")).getByRole("menuitemcheckbox", { name: "Development Only" }));
    await waitFor(() => expect(stored("print").enabledState).toBe("enabled"));
    expect(stored("log")).not.toHaveProperty("enabledState");
  });

  it("offers no state items and lets the keys pass on a read-only graph", async () => {
    const actions = await mount("Locked States", true);
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes, edges: [] }));
    await waitFor(() => expect(nodeEl("log")).toBeTruthy());
    const change = vi.spyOn(actions, "applyGraphChange");
    fireEvent.contextMenu(nodeEl("log").firstElementChild!);
    await waitFor(() => expect(screen.queryByTestId("graph-toggle-development-only")).toBeNull());
    expect(screen.queryByTestId("graph-toggle-node-disabled")).toBeNull();
    if (screen.queryByRole("menu")) fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await select("log");
    expect(press()).toBe(true);
    expect(change).not.toHaveBeenCalled();
  });

  it("disables a node of a function tab from Alt+D", async () => {
    const actions = await mount("Function States");
    seen.panelProps = {
      params: { functionId: "fn-jump" },
      api: {
        isActive: true,
        isVisible: true,
        title: "Jump",
        onDidActiveChange: () => ({ dispose: () => {} }),
        onDidVisibilityChange: () => ({ dispose: () => {} }),
        setTitle: () => {},
        close: () => {},
      },
    } as unknown as IDockviewPanelProps;
    const withFunction = addClassMember(openContent<SerializedGraph>(MAIN_CLASS_ID), "function", "Jump", () => "fn-jump");
    const slice = withFunction.functionGraphs!["fn-jump"]!;
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...withFunction,
      functionGraphs: { "fn-jump": { ...slice, nodes: [...slice.nodes, { id: "jump-log", type: "debug.log", position: { x: 300, y: 300 }, data: {} }] } },
    }));
    await waitFor(() => expect(nodeEl("jump-log")).toBeTruthy());
    // The function's Input node has no state.
    await select("fn-jump-input");
    expect(press()).toBe(true);
    await select("jump-log");
    expect(press()).toBe(false);
    await waitFor(() => expect(stored("jump-log", "fn-jump").enabledState).toBe("disabled"));
  });

  it("enables a fresh Actor Class's default event on its first wire, keeps it enabled without one, and Undo greys it again", async () => {
    const actions = await mount("Fresh");
    const created = await act(() =>
      createProjectAsset({
        registry: seen.documents!.assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "Class",
        name: "Walker",
        parentClass: "Actor",
      }),
    );
    act(() => actions.noteAssetsCreated());
    const walkerId = documentId({ kind: "graph", path: created.path });
    seen.graphId = walkerId;
    await act(() => actions.openDocument({ kind: "graph", path: created.path, label: "Walker" }));
    const walker = () => openContent<SerializedGraph>(walkerId);
    const event = (id: string) => walker().nodes.find((node) => node.id === id)!;
    expect(walker().nodes.map((node) => [node.type, node.data.autoDisabled])).toEqual([
      ["flow.event.beginPlay", true],
      ["flow.event.tick", true],
    ]);
    await waitFor(() => expect(nodeEl("event-tick")?.querySelector("[data-node-state]")?.getAttribute("data-node-state")).toBe("auto-disabled"));
    // The edit every canvas, menu and Inspector change makes: through commitLogicGraph.
    const commit = (next: SerializedGraph) => {
      const doc = seen.documents!.openDocuments.find((entry) => entry.id === walkerId)!;
      applyLogicGraphCommit(actions, walkerId, commitLogicGraph(doc.ref.kind, doc.content, next));
    };
    const log = { id: "log", type: "debug.log", position: { x: 500, y: 80 }, data: {} };
    const wire = { id: "w", source: "event-begin-play", sourceHandle: "execOut", target: "log", targetHandle: "execIn" };
    const change = vi.spyOn(actions, "applyGraphChange");
    await act(async () => commit({ ...walker(), nodes: [...walker().nodes, log], edges: [wire] }));
    await waitFor(() => expect(event("event-begin-play").data).not.toHaveProperty("autoDisabled"));
    expect(change).toHaveBeenCalledTimes(1);
    expect(event("event-tick").data.autoDisabled).toBe(true);
    await waitFor(() => expect(nodeEl("event-begin-play")?.querySelector("[data-node-state]")).toBeNull());

    await act(async () => commit({ ...walker(), edges: [] }));
    await waitFor(() => expect(walker().edges).toEqual([]));
    expect(event("event-begin-play").data).not.toHaveProperty("autoDisabled");

    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(walker().edges).toHaveLength(1));
    expect(event("event-begin-play").data).not.toHaveProperty("autoDisabled");
    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(walker().edges).toEqual([]));
    expect(event("event-begin-play").data.autoDisabled).toBe(true);
  });
});

describe("Graph panel run tips", () => {
  it("shows a pin's last value only while a Simulation debugs the Class", async () => {
    let debug: GraphDebugStore | null = null;
    function DebugProbe() {
      debug = useGraphDebugStore();
      return null;
    }
    const { container } = render(
      <DocumentProvider>
        <GraphDebugProvider>
          <DebugProbe />
          <MainClassGraph />
        </GraphDebugProvider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Debugged", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const graph = openContent<SerializedGraph>(MAIN_CLASS_ID);
    await act(() =>
      actions.applyGraphChange(MAIN_CLASS_ID, {
        ...graph,
        nodes: [{ id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} }],
        edges: [],
      }),
    );
    const pin = await waitFor(() => {
      const found = container.querySelector('[data-id="tick"] [data-pin-side="out"][data-pin-id="deltaSeconds"]');
      expect(found).not.toBeNull();
      return found!;
    });

    // Editing a Class shows no run tips.
    fireEvent.pointerOver(pin);
    expect(screen.queryByTestId("graph-pin-value-tip")).toBeNull();

    act(() => debug!.setTarget({ kind: "class", classId: classIdForGraphPath(BASIC_2D_CLASS_FILE) }));
    fireEvent.pointerOver(pin);
    expect(screen.getByTestId("graph-pin-value-tip").textContent).toBe("No value yet");
  });
});

describe("Graph panel Make Array retype", () => {
  /** The Class graph with Tap to Connect on, as the Accessibility setting turns it on. */
  const mount = async (name: string) => {
    render(
      <DocumentProvider>
        <GraphInteractionSettingsContext.Provider
          value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
        >
          <MainClassGraph />
        </GraphInteractionSettingsContext.Provider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject(name, { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    return actions;
  };
  const handle = (nodeId: string, pinId: string, side: "left" | "right") =>
    document.querySelector(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"][data-handlepos="${side}"]`);
  const make = () => openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((node) => node.id === "make")!.data;
  const edges = () => openContent<SerializedGraph>(MAIN_CLASS_ID).edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`);
  const connectText = async () => {
    await waitFor(() => expect(handle("make", "item1", "left")).toBeTruthy());
    fireEvent.click(handle("text", "out", "right")!);
    fireEvent.click(handle("make", "item1", "left")!);
    return screen.findByTestId("make-container-retype-dialog");
  };

  it("asks before a String wire retypes an Int Make Array: Cancel keeps it, Change Type is one undoable change", async () => {
    const actions = await mount("Retype");
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "text", type: "literal.makeString", position: { x: 0, y: 0 }, data: { "default:in": "hello" } },
        { id: "make", type: "array.make", position: { x: 400, y: 0 }, data: { count: 2, itemType: { kind: "int" }, "default:item0": 1, "default:item1": 2 } },
      ],
      edges: [],
    }));
    const change = vi.spyOn(actions, "applyGraphChange");

    const dialog = await connectText();
    expect(within(dialog).getByText("Change Item Type?")).toBeTruthy();
    expect(within(dialog).getByText(
      "Make Array holds Int values. Changing it to String removes 2 values that cannot be converted.",
    )).toBeTruthy();
    fireEvent.click(within(dialog).getByTestId("make-container-retype-cancel"));
    await waitFor(() => expect(screen.queryByTestId("make-container-retype-dialog")).toBeNull());
    expect(change).not.toHaveBeenCalled();
    expect(make()).toMatchObject({ itemType: { kind: "int" }, "default:item0": 1, "default:item1": 2 });
    expect(edges()).toEqual([]);

    fireEvent.click(within(await connectText()).getByTestId("make-container-retype-confirm"));
    await waitFor(() => expect(make().itemType).toEqual({ kind: "string" }));
    expect(make()).not.toHaveProperty("default:item0");
    expect(make()).not.toHaveProperty("default:item1");
    expect(edges()).toEqual(["text.out->make.item1"]);
    expect(change).toHaveBeenCalledTimes(1);

    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(make().itemType).toEqual({ kind: "int" }));
    expect(make()).toMatchObject({ "default:item0": 1, "default:item1": 2 });
    expect(edges()).toEqual([]);
  });
});

describe("Graph panel automatic conversions", () => {
  /** The Class graph with Tap to Connect on, as the Accessibility setting turns it on. */
  const mount = async (name: string, graph: Pick<SerializedGraph, "nodes" | "edges">) => {
    render(
      <DocumentProvider>
        <GraphInteractionSettingsContext.Provider
          value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
        >
          <MainClassGraph />
        </GraphInteractionSettingsContext.Provider>
      </DocumentProvider>,
    );
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject(name, { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), ...graph }));
    return actions;
  };
  const tap = async (nodeId: string, pinId: string, side: "left" | "right") => {
    const selector = `.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"][data-handlepos="${side}"]`;
    await waitFor(() => expect(document.querySelector(selector)).toBeTruthy());
    fireEvent.click(document.querySelector(selector)!);
  };
  /** The graph's wires, with the one node of `converterType` named "converter". */
  const wires = (converterType: string) => {
    const graph = openContent<SerializedGraph>(MAIN_CLASS_ID);
    const converter = graph.nodes.filter((node) => node.type === converterType);
    expect(converter).toHaveLength(1);
    const name = (id: string) => (id === converter[0]!.id ? "converter" : id);
    return graph.edges.map((edge) => `${name(edge.source)}.${edge.sourceHandle}->${name(edge.target)}.${edge.targetHandle}`).sort();
  };

  it("inserts To String (Float) between a Float output and a String input as one undoable change", async () => {
    const actions = await mount("Float Text", {
      nodes: [
        { id: "number", type: "literal.makeFloat", position: { x: 0, y: 0 }, data: { "default:in": 1.5 } },
        { id: "log", type: "debug.log", position: { x: 600, y: 0 }, data: {} },
      ],
      edges: [],
    });
    const change = vi.spyOn(actions, "applyGraphChange");

    await tap("number", "out", "right");
    await tap("log", "message", "left");

    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes).toHaveLength(3));
    expect(wires("literal.toStringFloat")).toEqual(["converter.out->log.message", "number.out->converter.in"]);
    expect(change).toHaveBeenCalledTimes(1);

    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes).toHaveLength(2));
    expect(openContent<SerializedGraph>(MAIN_CLASS_ID).edges).toEqual([]);
  });

  it("keeps every other field of the Class document when a wire is connected in the Event Graph", async () => {
    const actions = await mount("Kept", { nodes: [], edges: [] });
    // Required: a field added to SerializedGraph later must be given a value here, so this test covers it too.
    const authored: Required<SerializedGraph> = {
      nodes: [
        { id: "text", type: "literal.makeString", position: { x: 0, y: 0 }, data: {} },
        { id: "log", type: "debug.log", position: { x: 600, y: 0 }, data: {} },
      ],
      edges: [],
      members: [{ id: "helper", kind: "function", name: "Helper" }],
      components: [createText3DComponent("label")],
      functionGraphs: {
        helper: { nodes: [{ id: "inner", type: "debug.log", position: { x: 0, y: 0 }, data: {} }], edges: [] },
      },
      actorDefaults: { tickInterval: 0.5, rootScale: [2, 2, 2] },
      classDefaults: { inherited: 7 },
      gameInstanceDefaults: { tickOnPause: true },
      overlayDesign: { sizeMode: "custom", customSizePx: { width: 320, height: 200 }, rootAnchor: "topLeft" },
    };
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, authored));
    const before = openContent<SerializedGraph>(MAIN_CLASS_ID);
    // The provider stored every field, so none of the comparisons below is of two missing values.
    expect(Object.keys(authored).filter((key) => before[key as keyof SerializedGraph] === undefined)).toEqual([]);

    await tap("text", "out", "right");
    await tap("log", "message", "left");

    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).edges).toHaveLength(1));
    // Everything but the canvas's own nodes and wires is as it was.
    expect({ ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: before.nodes, edges: before.edges }).toEqual(before);
  });

  it("inserts Vector2 to Vector3 when the wire starts from the Vector3 input", async () => {
    await mount("Lift", {
      nodes: [
        { id: "flat", type: "vector.make2", position: { x: 0, y: 0 }, data: {} },
        { id: "length", type: "vector.length3", position: { x: 600, y: 0 }, data: {} },
      ],
      edges: [],
    });

    await tap("length", "v", "left");
    await tap("flat", "out", "right");

    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes).toHaveLength(3));
    expect(wires("vector.vec2ToVec3")).toEqual(["converter.out->length.v", "flat.out->converter.in"]);
  });
});

describe("Graph panel Make Array value from the Inspector", () => {
  /** The Class graph and the Inspector side by side, as the Class window shows them. */
  function InspectedClassGraph() {
    seen.actions = useDocumentActions();
    seen.documents = useDocumentStateProbe();
    if (!seen.documents.openDocuments.some((doc) => doc.id === MAIN_CLASS_ID)) return null;
    return (
      <KeybindProvider>
      <ValidationProvider>
        <DocumentWorkspaceProvider documentId={MAIN_CLASS_ID}>
          <PrefabEditingProvider initialSelectedId={null}>
            <GraphEditingProvider>
              <GraphPanel {...seen.panelProps} />
              <InspectorPanel {...seen.panelProps} />
            </GraphEditingProvider>
          </PrefabEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>
      </KeybindProvider>
    );
  }
  const make = () => openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((node) => node.id === "make")!.data;
  const edges = () => openContent<SerializedGraph>(MAIN_CLASS_ID).edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`);
  const registry = createDefaultNodeRegistry();
  const catalogPins = (type: string, data: Record<string, unknown>) => registry.get(type)!.pins(data);

  it.each([false, true])("keeps the type and value when Out is unhooked right after an Inspector edit (saved and reopened between: %s)", async (reopen) => {
    render(<DocumentProvider><InspectedClassGraph /></DocumentProvider>);
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    let actions = seen.actions!;
    const project = reopen ? "Inspector Reopen" : "Inspector Edit";
    await act(() => actions.createEmptyProject(project, { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        // Saved with their pins, as every canvas change saves them.
        { id: "make", type: "array.make", position: { x: 0, y: 0 }, data: { count: 1, __pins: catalogPins("array.make", { count: 1 }) } },
        { id: "join", type: "string.join", position: { x: 400, y: 0 }, data: { __pins: catalogPins("string.join", {}) } },
      ],
      edges: [{ id: "w", source: "make", sourceHandle: "out", target: "join", targetHandle: "array" }],
    }));

    // The item takes a String typed into its Inspector row, a String array from the wire.
    const makeNode = () => document.querySelector('.react-flow__node[data-id="make"]')!;
    await waitFor(() => expect(makeNode()).toBeTruthy());
    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    fireEvent.click(makeNode());
    const input = await screen.findByTestId("property-item0");
    expect(input.tagName).toBe("INPUT");
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.blur(input);
    await waitFor(() => expect(make()["default:item0"]).toBe("hello"));
    // The stamp is in the Inspector edit's own change, so the saved document already holds it.
    expect(make().itemType).toEqual({ kind: "string" });

    if (reopen) {
      expect(await act(() => actions.saveAll())).toBe("saved");
      const listed = seen.documents!.listedProjects.find((entry) => entry.label === project)!;
      await act(() => actions.forceCloseProject());
      await act(() => seen.actions!.openListedProject(listed));
      actions = seen.actions!;
      await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
      expect(make()).toMatchObject({ itemType: { kind: "string" }, "default:item0": "hello" });
    }

    // Unhook Out on the canvas as the very next action.
    const join = () => document.querySelector('.react-flow__node[data-id="join"]');
    await waitFor(() => expect(join()).toBeTruthy());
    fireEvent.contextMenu(join()!.firstElementChild!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Break Links" }));
    await waitFor(() => expect(edges()).toEqual([]));
    expect(make()).toMatchObject({ itemType: { kind: "string" }, "default:item0": "hello" });
    expect((make().__pins as Array<{ id: string; type: unknown }>).map((entry) => [entry.id, entry.type])).toEqual([
      ["item0", { kind: "string" }],
      ["out", { kind: "array", element: { kind: "string" } }],
    ]);

    act(() => actions.undoActiveDocument());
    await waitFor(() => expect(edges()).toEqual(["make.out->join.array"]));
    expect(make()).toMatchObject({ itemType: { kind: "string" }, "default:item0": "hello" });
  }, 30_000);
});

describe("Graph panel Add Node from a dragged Int input", () => {
  /** jsdom lays nothing out: nodes measure 180 × 80 at once, and nothing is under any point. */
  function stubLayout(): () => void {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 180 });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 80 });
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      readonly callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback([{ target, contentRect: { width: 180, height: 80 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const fromPoint = Document.prototype.elementFromPoint;
    Document.prototype.elementFromPoint = () => null;
    return () => {
      if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width);
      if (height) Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
      globalThis.ResizeObserver = observer;
      Document.prototype.elementFromPoint = fromPoint;
    };
  }
  const rect = (element: Element, left: number, top: number, width: number, height: number) =>
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }),
    });

  it("offers Add under Context Sensitive and adds an Int Add wired into the pin", async () => {
    const restore = stubLayout();
    try {
      render(<DocumentProvider><MainClassGraph /></DocumentProvider>);
      await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
      const actions = seen.actions!;
      await act(() => actions.createEmptyProject("Int Drag", { kind: "2d" }));
      await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
      await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
        ...openContent<SerializedGraph>(MAIN_CLASS_ID),
        nodes: [{ id: "get", type: "array.get", position: { x: 0, y: 0 }, data: {} }],
        edges: [],
      }));
      const handle = () => document.querySelector('.react-flow__node[data-id="get"] .react-flow__handle[data-handleid="index"]');
      await waitFor(() => expect(handle()).toBeTruthy());
      rect(document.querySelector(".react-flow")!, 0, 0, 800, 600);
      rect(document.querySelector('.react-flow__node[data-id="get"]')!, 0, 0, 180, 80);
      for (const entry of document.querySelectorAll(".react-flow__handle")) rect(entry, 2000, 2000, 44, 44);
      rect(handle()!, 0, 0, 44, 44);

      // Drag the Int Index input out into empty canvas and release.
      fireEvent.mouseDown(handle()!, { clientX: 22, clientY: 22, button: 0 });
      fireEvent.mouseMove(document, { clientX: 500, clientY: 22 });
      fireEvent.mouseUp(document, { clientX: 500, clientY: 22 });
      const palette = await screen.findByTestId("node-palette");
      fireEvent.change(within(palette).getByTestId("node-palette-search"), { target: { value: "add" } });
      fireEvent.click(await within(palette).findByTestId("node-palette-item-math.add"));

      await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes).toHaveLength(2));
      const graph = openContent<SerializedGraph>(MAIN_CLASS_ID);
      const add = graph.nodes.find((node) => node.type === "math.add")!;
      expect(graph.edges.map((edge) => `${edge.source === add.id ? "add" : edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`))
        .toEqual(["add.out->get.index"]);
      // The canvas shows it on two Ints.
      const pinType = (pinId: string) =>
        document.querySelector(`.react-flow__node[data-id="${add.id}"] .react-flow__handle[data-handleid="${pinId}"]`)?.getAttribute("data-pin-type");
      await waitFor(() => expect([pinType("a"), pinType("b"), pinType("out")]).toEqual(["int", "int", "int"]));
    } finally {
      restore();
    }
  });

  it("shows the event a graph already has instead of adding a second, and puts a dragged wire on it", async () => {
    const restore = stubLayout();
    try {
      render(<DocumentProvider><MainClassGraph /></DocumentProvider>);
      await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
      const actions = seen.actions!;
      await act(() => actions.createEmptyProject("Events Twice", { kind: "2d" }));
      await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
      const print = (id: string, y: number) => ({ id, type: "debug.log", position: { x: 0, y }, data: {} });
      await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
        ...openContent<SerializedGraph>(MAIN_CLASS_ID),
        nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 200 }, data: { title: "Event Begin Play" } }, print("first", 0), print("second", 400),
          { id: "tick", type: "flow.event.tick", position: { x: 0, y: 600 }, data: { title: "Event Tick" } },
          { id: "abs", type: "math.abs", position: { x: 0, y: 800 }, data: {} }, { id: "add", type: "math.add", position: { x: 0, y: 1000 }, data: {} }],
        edges: [{ id: "old", source: "add", sourceHandle: "out", target: "abs", targetHandle: "in" }],
      }));
      const handle = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"] .react-flow__handle[data-handleid="${id === "abs" ? "in" : "execIn"}"]`);
      await waitFor(() => expect(handle("first") && handle("second")).toBeTruthy());
      rect(document.querySelector(".react-flow")!, 0, 0, 800, 600);
      const pick = async (from: string, query = "begin play", type = "flow.event.beginPlay") => {
        for (const entry of document.querySelectorAll(".react-flow__handle")) rect(entry, 2000, 2000, 44, 44);
        rect(handle(from)!, 0, 0, 44, 44);
        fireEvent.mouseDown(handle(from)!, { clientX: 22, clientY: 22, button: 0 });
        fireEvent.mouseMove(document, { clientX: 500, clientY: 22 });
        fireEvent.mouseUp(document, { clientX: 500, clientY: 22 });
        const palette = await screen.findByTestId("node-palette");
        fireEvent.change(within(palette).getByTestId("node-palette-search"), { target: { value: query } });
        fireEvent.click(await within(palette).findByTestId(`node-palette-item-${type}`));
      };
      const graph = () => openContent<SerializedGraph>(MAIN_CLASS_ID);
      const wires = () => graph().edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`);

      await pick("first");
      await waitFor(() => expect(wires()).toEqual(["add.out->abs.in", "begin.execOut->first.execIn"]));
      expect(graph().nodes.map((node) => node.id)).toEqual(["begin", "first", "second", "tick", "abs", "add"]);
      expect(seen.validation!.focusDiagnostic?.nodeId).toBe("begin");

      // A data input takes the wire in place of the one it had, as with a node Add Node adds.
      await pick("abs", "event tick", "flow.event.tick");
      await waitFor(() => expect(wires()).toEqual(["begin.execOut->first.execIn", "tick.deltaSeconds->abs.in"]));

      // Its one exec wire is taken: the event is shown and keeps it.
      act(() => seen.validation!.setFocusDiagnostic(null));
      await pick("second");
      await waitFor(() => expect(seen.validation!.focusDiagnostic?.nodeId).toBe("begin"));
      expect(wires()).toEqual(["begin.execOut->first.execIn", "tick.deltaSeconds->abs.in"]);
      expect(graph().nodes).toHaveLength(6);
    } finally {
      restore();
    }
  }, 30_000);
});

describe("Graph panel live checks settle other documents' Play results", () => {
  /** The Main graph and its Inspector, under Compiler Results kept per active document as the editor keeps them. */
  function ScopedClassGraph() {
    seen.actions = useDocumentActions();
    seen.documents = useDocumentStateProbe();
    if (!seen.documents.openDocuments.some((doc) => doc.id === MAIN_CLASS_ID)) return null;
    return (
      <KeybindProvider>
      <ValidationProvider
        scopeKey={seen.documents.activeDocumentId ?? undefined}
        retainScopeKeys={seen.documents.openDocuments.map((doc) => doc.id)}
      >
        <ValidationProbe />
        <DocumentWorkspaceProvider documentId={MAIN_CLASS_ID}>
          <PrefabEditingProvider initialSelectedId={null}>
            <GraphEditingProvider>
              <GraphPanel {...seen.panelProps} />
              <InspectorPanel {...seen.panelProps} />
            </GraphEditingProvider>
          </PrefabEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>
      </KeybindProvider>
    );
  }
  const rows = () => seen.validation!.diagnostics.map((entry) => `${entry.assetGuid} ${entry.code} ${entry.nodeId}.${entry.pinId}`);

  it("keeps the rows its checks do not make, and marks no node with another asset's row", async () => {
    render(<DocumentProvider><ScopedClassGraph /></DocumentProvider>);
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Copies", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const layer = (id: string, x: number) => ({ id, type: "scene-layer.create", position: { x, y: 0 }, data: {} });
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} };
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: [begin, layer("create", 300)],
      edges: [{ id: "w1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" }],
    }));
    await compileGraphs();
    expect(rows()).toEqual([`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`]);
    const badge = (id: string) => document.querySelector(`.react-flow__node[data-id="${id}"] button[aria-label*="Error"]`)?.getAttribute("aria-label");
    await waitFor(() => expect(badge("create")).toBe("1 Error"));

    // Play finds what the graph's checks cannot, and a duplicate of this Class has the same node ids.
    const row = (code: string, assetGuid: string, rest: object) => ({ severity: "error" as const, code, message: code, assetGuid, graphId: `graph:${assetGuid}`, ...rest });
    const copy = "assets/Main Copy.class.hasset";
    act(() => seen.validation!.setDiagnostics([
      row("compile.codegen_failed", BASIC_2D_CLASS_FILE, { source: "play" }), row("pin.missing_input", BASIC_2D_CLASS_FILE, { nodeId: "create", pinId: "asset" }),
      row("node.unknown_type", copy, { nodeId: "begin" }), row("node.unknown_type", copy, { nodeId: "create" }),
    ]));
    expect(badge("create")).toBe("1 Error");
    expect(badge("begin")).toBeUndefined();

    // The live checks run again after an edit: only the rows they make follow it.
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes: [begin], edges: [] }));
    await waitFor(() => expect(rows()).not.toContain(`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`));
    expect(rows()).toEqual([
      `${BASIC_2D_CLASS_FILE} compile.codegen_failed undefined.undefined`,
      `${copy} node.unknown_type begin.undefined`, `${copy} node.unknown_type create.undefined`,
    ]);
  });

  it("shows a broken node after a compile, clears it once fixed, and holds it back when it breaks again", async () => {
    render(<DocumentProvider><ScopedClassGraph /></DocumentProvider>);
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Held Back", { kind: "2d" }));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const begin = { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} };
    const create = { id: "create", type: "scene-layer.create", position: { x: 300, y: 0 }, data: {} };
    const edges = [{ id: "w1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" }];
    const edit = (nodes: SerializedGraph["nodes"], wires: SerializedGraph["edges"]) =>
      act(() => actions.applyGraphChange(MAIN_CLASS_ID, { ...openContent<SerializedGraph>(MAIN_CLASS_ID), nodes, edges: wires }));
    const checked = () => act(() => new Promise((resolve) => { setTimeout(resolve, VALIDATION_SETTLE_MS); }));
    const badge = () => document.querySelector('.react-flow__node[data-id="create"] button[aria-label="1 Error"]');
    await edit([begin, create], edges);
    await checked();
    expect(rows()).toEqual([]);
    expect(badge()).toBeNull();
    await compileGraphs();
    expect(rows()).toEqual([`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`]);
    await waitFor(() => expect(badge()).not.toBeNull());
    // Unreachable, it needs no Asset.
    await edit([begin], []);
    await waitFor(() => expect(rows()).toEqual([]));
    await edit([begin, create], edges);
    await checked();
    expect(rows()).toEqual([]);
    expect(badge()).toBeNull();
    await compileGraphs();
    expect(rows()).toEqual([`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`]);
  }, 30_000);

  it("clears a fixed Required input row from the Scene Layer's Play results, keeping its other rows", async () => {
    render(<DocumentProvider><ScopedClassGraph /></DocumentProvider>);
    await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
    const actions = seen.actions!;
    await act(() => actions.createEmptyProject("Settle", { kind: "2d" }));
    const hud = await act(() => createProjectAsset({
      registry: seen.documents!.assetRegistry!, rootId: "project", folderRelative: "", type: "SceneLayer", name: "Hud",
    }));
    act(() => actions.noteAssetsCreated());
    const hudGuid = seen.documents!.assetRegistry!.getByPath(hud.path)!.header.guid;
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    await act(() => actions.applyGraphChange(MAIN_CLASS_ID, {
      ...openContent<SerializedGraph>(MAIN_CLASS_ID),
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "create", type: "scene-layer.create", position: { x: 300, y: 0 }, data: {} },
        { id: "again", type: "scene-layer.create", position: { x: 700, y: 0 }, data: {} },
      ],
      edges: [
        { id: "w1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" },
        { id: "w2", source: "create", sourceHandle: "execOut", target: "again", targetHandle: "execIn" },
      ],
    }));

    // Play from the Scene Layer reports the Class's rows into the Scene Layer's list, beside another asset's.
    await act(() => actions.openDocument({ kind: "scene-layer", path: hud.path, label: "Hud" }));
    const play = await act(() => actions.compileGameScripts());
    const unrelated = { severity: "warning" as const, code: "pin.missing_input", message: "Required input \"Asset\" is not connected", assetGuid: "assets/other.class.hasset", graphId: "graph:assets/other.class.hasset", nodeId: "create", pinId: "asset" };
    act(() => seen.validation!.setDiagnostics([...play.diagnostics, unrelated]));
    expect(rows()).toEqual(expect.arrayContaining([
      `${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`,
      `${BASIC_2D_CLASS_FILE} pin.missing_input again.asset`,
    ]));

    // Open the Class and set Create Scene Layer's Asset from the Inspector.
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const createNode = () => document.querySelector<HTMLElement>('.react-flow__node[data-id="create"]')!;
    await waitFor(() => expect(createNode()).toBeTruthy());
    // The Class lists its own problems once it is compiled.
    expect(rows()).toEqual([]);
    await compileGraphs();
    await waitFor(() => expect(rows()).toEqual(expect.arrayContaining([
      `${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`,
      `${BASIC_2D_CLASS_FILE} pin.missing_input again.asset`,
    ])));
    fireEvent.pointerDown(screen.getByTestId("graph-editor"));
    fireEvent.click(createNode());
    fireEvent.click(await screen.findByTestId("property-asset"));
    fireEvent.click(await screen.findByTestId(`search-item-${hudGuid}`));
    await waitFor(() => expect(openContent<SerializedGraph>(MAIN_CLASS_ID).nodes.find((node) => node.id === "create")!.data["default:asset"]).toBe(hudGuid));
    await waitFor(() => expect(rows()).not.toContain(`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`));
    expect(rows()).toContain(`${BASIC_2D_CLASS_FILE} pin.missing_input again.asset`);

    // Back in the Scene Layer: the fixed row is gone, the unfixed one and the other asset's stay.
    await act(() => actions.openDocument({ kind: "scene-layer", path: hud.path, label: "Hud" }));
    await waitFor(() => expect(rows()).toContain(`${BASIC_2D_CLASS_FILE} pin.missing_input again.asset`));
    expect(rows()).not.toContain(`${BASIC_2D_CLASS_FILE} pin.missing_input create.asset`);
    expect(rows()).toContain("assets/other.class.hasset pin.missing_input create.asset");
  });
});
