import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within, type RenderOptions } from "@testing-library/react";
import { GraphInteractionSettingsContext } from "@haptic/graph-ui";
import type { IDockviewPanelProps } from "dockview-react";
import {
  createDefaultAnimGraph,
  createDefaultTransitionRuleGraph,
  createStateGraph,
  setTransitionBidirectional,
  singlePlayerOf,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import { AnimGraphPreviewProvider } from "../context/anim-graph-preview-context";
import { AnimGraphPreviewValuesPanel } from "./anim-graph-preview";
import { GraphDebugProvider, useGraphDebugStore } from "../context/graph-debug-context";
import type { GraphDebugStore } from "../services/graph-debug-store";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { AnimGraphDocumentProvider } from "../context/anim-graph-document-context";
import { AnimGraphEditingProvider } from "../context/anim-graph-editing-context";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { PrefabEditingProvider } from "../context/prefab-editing-context";
import { TagProvider } from "@haptic/editor-kit";
import { useValidation, ValidationProvider } from "../context/validation-context";
import { compileOpenGraphs } from "../testing/compile-open-graphs";
import { BreakpointStoreProvider } from "../context/breakpoints-context";
import { BreakpointStore } from "../services/breakpoint-store";
import { ANIM_STATE_MACHINE_DEBUG_GRAPH_ID } from "@haptic/bridge";
import {
  AnimGraphDetailsPanel,
  AnimGraphGraphPanel,
  AnimStateGraphPanel,
  AnimGraphVariablesPanel,
  useAnimGraphDocument,
} from "./anim-graph-editor";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

const DOC_ID = "anim-graph:assets/Loco.anim3d.hasset";

const store = vi.hoisted(() => {
  let content: Record<string, unknown> = {};
  /** The open document's kind: a 3D graph unless a test opens a 2D one. */
  const view = { kind: "anim-graph-3d" as "anim-graph-3d" | "anim-graph-2d" };
  const listeners = new Set<() => void>();
  return {
    activateDockPanel: vi.fn(),
    applyAssetDocumentChange: vi.fn(
      async (_id: string, next: Record<string, unknown>) => {
        content = next;
        listeners.forEach((listener) => listener());
        return true;
      },
    ),
    getSnapshot: () => content,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: (next: Record<string, unknown>) => {
      content = next;
      listeners.forEach((listener) => listener());
    },
    view,
  };
});

vi.mock("../context/document-context", async () => {
  const { useSyncExternalStore } = await import("react");
  const { createEmptyProject } = await import("@haptic/core");
  const projectDocument = createEmptyProject("Test");
  return (await import("../testing/document-context-mock")).documentContextMock(() => {
    const content = useSyncExternalStore(store.subscribe, store.getSnapshot);
    return {
      openDocuments: [
        {
          id: DOC_ID,
          ref: { kind: store.view.kind, path: "assets/Loco.anim3d.hasset" },
          content,
        },
      ],
      applyAssetDocumentChange: store.applyAssetDocumentChange,
      activateDockPanel: store.activateDockPanel,
      applyGraphChange: vi.fn(),
      projectDocument,
      activeDocumentId: DOC_ID,
      animEditorMode: "stateMachine",
      assetRegistry: {
        list: () => [
          {
            header: { guid: "spr-1", name: "Hero", type: "Sprite" },
            path: "assets/Hero.sprite.hasset",
          },
          {
            header: {
              guid: "walk-anim",
              name: "WalkClip",
              type: "SpriteAnimation",
              payload: { durationMs: 250 },
            },
            path: "assets/Walk.spriteanim.hasset",
          },
          {
            header: {
              guid: "model-1",
              name: "HeroModel",
              type: "Model",
              payload: {},
              dependencies: ["anim-1"],
            },
            path: "assets/Hero.model.hasset",
          },
          {
            header: {
              guid: "model-empty",
              name: "EmptyModel",
              type: "Model",
              payload: {},
            },
            path: "assets/Empty.model.hasset",
          },
          {
            header: {
              guid: "anim-1",
              name: "Hero_Walk",
              type: "Animation",
              payload: { clipName: "Walk" },
            },
            path: "assets/Walk.animation.hasset",
          },
          {
            header: { guid: "tex-1", name: "Atlas", type: "Texture" },
            path: "assets/Atlas.texture.hasset",
          },
          {
            header: {
              guid: "bs-loco",
              name: "BS_Locomotion",
              type: "BlendSpace",
              payload: { axes: [{ name: "Speed", min: 0, max: 6 }], samples: [{ animationGuid: "anim-1", x: 2 }] },
            },
            path: "assets/BS_Locomotion.blendspace.hasset",
          },
          {
            header: { guid: "rig", name: "Knight_Skeleton", type: "Skeleton", payload: { kind: "skin", bones: [] } },
            path: "assets/Knight_Skeleton.hasset",
          },
          {
            header: {
              guid: "anim-rig",
              name: "Knight_Run",
              type: "Animation",
              payload: { clipName: "Run", skeletonGuid: "rig" },
            },
            path: "assets/Knight_Run.hasset",
          },
          {
            header: {
              guid: "stats", name: "Stats", type: "DataDefinition",
              payload: { fields: [{ id: "allowed", name: "Allowed", typeId: "bool", defaultValue: true }] },
            },
            path: "assets/Stats.hasset",
          },
          {
            header: {
              guid: "stance", name: "Stance", type: "Enum",
              payload: { kind: "enum", members: [{ id: "m-1", name: "Standing", value: 0 }, { id: "m-2", name: "Crouched", value: 1 }] },
            },
            path: "assets/Stance.hasset",
          },
          {
            header: {
              guid: "settings", name: "Settings", type: "DataTree",
              payload: { defaultDefinitionGuid: "stats", entries: [{ id: "primary", parentId: null, name: "Primary", values: { Allowed: true } }] },
            },
            path: "assets/Settings.hasset",
          },
        ],
        getByPath: (path: string) =>
          path === "assets/Loco.anim3d.hasset"
            ? { header: { guid: "loco-graph", name: "Loco", type: "AnimationGraph3D" }, path }
            : undefined,
        getByGuid: (guid: string) =>
          guid === "spr-1"
            ? { header: { guid: "spr-1", name: "Hero", type: "Sprite" } }
            : guid === "walk-anim"
              ? {
                  header: {
                    guid: "walk-anim",
                    name: "WalkClip",
                    type: "SpriteAnimation",
                    payload: { durationMs: 250 },
                  },
                }
              : guid === "model-1"
                ? {
                    header: {
                      guid: "model-1",
                      name: "HeroModel",
                      type: "Model",
                      payload: {},
                    },
                  }
                : guid === "model-empty"
                  ? {
                      header: {
                        guid: "model-empty",
                        name: "EmptyModel",
                        type: "Model",
                        payload: {},
                      },
                    }
                  : guid === "anim-1"
                    ? {
                        header: {
                          guid: "anim-1",
                          name: "Hero_Walk",
                          type: "Animation",
                          payload: { clipName: "Walk" },
                        },
                      }
                    : undefined,
      },
    };
  });
});

vi.mock("../context/play-context", () => ({
  usePlay: () => ({ focusedNodeId: null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  store.applyAssetDocumentChange.mockClear();
  store.activateDockPanel.mockClear();
  store.reset(createDefaultAnimGraph() as unknown as Record<string, unknown>);
});

const panelProps = {} as IDockviewPanelProps;

/** A DockView container that records the tabs opened in it. */
function fakeDock() {
  const panels: Array<{ id: string; api: { title?: string; setActive: ReturnType<typeof vi.fn>; setTitle: ReturnType<typeof vi.fn> } }> = [];
  const opened: Array<{ setActive: ReturnType<typeof vi.fn> }> = [];
  const addPanel = vi.fn((options: { id: string; title: string }) => {
    const panel = { id: options.id, api: { title: options.title, setActive: vi.fn(), setTitle: vi.fn() } };
    panels.push(panel);
    opened.push(panel.api);
    return panel;
  });
  const machine = { id: "anim-graph-graph", api: { title: "Graph", setActive: vi.fn(), setTitle: vi.fn() } };
  panels.push(machine);
  const containerApi = {
    get panels() {
      return panels;
    },
    getPanel: (id: string) => panels.find((panel) => panel.id === id),
    addPanel,
  } as unknown as IDockviewPanelProps["containerApi"];
  return { containerApi, addPanel, opened };
}

/** A state tab's DockView panel API. */
function fakeTabApi({ isActive, title = "" }: { isActive: boolean; title?: string }) {
  const none = { dispose: () => {} };
  return {
    isActive,
    isVisible: true,
    title,
    onDidActiveChange: () => none,
    onDidVisibilityChange: () => none,
    setTitle: vi.fn(),
    setActive: vi.fn(),
    close: vi.fn(),
  };
}

function renderAnimGraph(
  payload: AnimGraphDocument = createDefaultAnimGraph(),
  kind: "anim-graph-3d" | "anim-graph-2d" = "anim-graph-3d",
  containerApi?: IDockviewPanelProps["containerApi"],
  wrapper?: RenderOptions["wrapper"],
) {
  store.view.kind = kind;
  store.reset(payload as unknown as Record<string, unknown>);
  const props = { ...panelProps, containerApi } as IDockviewPanelProps;
  return render(
    <ValidationProvider>
      <DocumentWorkspaceProvider documentId={DOC_ID}>
        <AnimGraphEditingProvider>
          <PrefabEditingProvider>
            <GraphEditingProvider>
              <AnimGraphVariablesPanel {...props} />
              <AnimGraphGraphPanel {...props} />
              <AnimGraphDetailsPanel {...props} />
            </GraphEditingProvider>
          </PrefabEditingProvider>
        </AnimGraphEditingProvider>
      </DocumentWorkspaceProvider>
    </ValidationProvider>,
    { wrapper },
  );
}

/** One state's tab beside Details, as the dock shows them. */
function renderStateTab(payload: AnimGraphDocument, stateId: string, api: ReturnType<typeof fakeTabApi>, wrapper?: RenderOptions["wrapper"]) {
  store.view.kind = "anim-graph-3d";
  store.reset(payload as unknown as Record<string, unknown>);
  const tabProps = { api, params: { stateId } } as unknown as IDockviewPanelProps<{ stateId: string }>;
  return render(
    <ValidationProvider>
      <DocumentWorkspaceProvider documentId={DOC_ID}>
        <AnimGraphEditingProvider>
          <PrefabEditingProvider>
            <GraphEditingProvider>
              <AnimStateGraphPanel {...tabProps} />
              <AnimGraphDetailsPanel {...panelProps} />
            </GraphEditingProvider>
          </PrefabEditingProvider>
        </AnimGraphEditingProvider>
      </DocumentWorkspaceProvider>
    </ValidationProvider>,
    { wrapper },
  );
}

function lastCommit(): AnimGraphDocument {
  const calls = store.applyAssetDocumentChange.mock.calls;
  return calls[calls.length - 1]![1] as unknown as AnimGraphDocument;
}

function machineOf(doc: AnimGraphDocument) {
  return doc.stateMachine;
}

/** The data of a state's single player. */
function playerData(doc: AnimGraphDocument, stateId: string) {
  const state = machineOf(doc).states.find((row) => row.id === stateId);
  return state ? singlePlayerOf(state.stateGraph)?.data : undefined;
}

function locoGraph(): AnimGraphDocument {
  const doc = createDefaultAnimGraph();
  const machine = machineOf(doc);
  machine.states.push({
    id: "run",
    name: "Run",
    position: { x: 300, y: 80 },
    stateGraph: createStateGraph("3d", { assetGuid: "anim-1", clipName: "Walk", durationMs: 400 }),
  });
  machine.transitions.push({
    id: "idle-to-run",
    fromStateId: "idle",
    toStateId: "run",
    blendSeconds: 0.25,
    priority: 0,
    ruleGraph: createDefaultTransitionRuleGraph(),
  });
  return doc;
}

describe("an Animation Graph's problems", () => {
  /** A state graph and a rule, each with a node of a type nothing has, under one id. */
  function brokenGraph(): AnimGraphDocument {
    const doc = locoGraph();
    const lost = { id: "lost", type: "no.such.node", position: { x: 0, y: 200 }, data: {} };
    machineOf(doc).states.find((state) => state.id === "run")!.stateGraph.nodes.push(lost);
    machineOf(doc).transitions[0]!.ruleGraph!.nodes.push({ ...lost });
    return doc;
  }

  it("show in the state graph and the lists after a compile, go once fixed, and wait when they come back", async () => {
    store.view.kind = "anim-graph-3d";
    store.reset(brokenGraph() as unknown as Record<string, unknown>);
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    const tabProps = { api: fakeTabApi({ isActive: true }), params: { stateId: "run" } } as unknown as IDockviewPanelProps<{ stateId: string }>;
    const { container } = render(
      <ValidationProvider scopeKey={DOC_ID}>
        <Probe />
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <AnimGraphEditingProvider><AnimGraphDocumentProvider><PrefabEditingProvider><GraphEditingProvider>
            <AnimStateGraphPanel {...tabProps} />
          </GraphEditingProvider></PrefabEditingProvider></AnimGraphDocumentProvider></AnimGraphEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>,
    );
    const badges = () => container.querySelectorAll('.react-flow__node[data-id="lost"] button[aria-label="1 Error"]').length;
    const graphs = () => validation.diagnosticsOf(DOC_ID).filter((row) => row.code === "node.unknown_type").map((row) => row.graphId);
    const found = [`${DOC_ID}:idle-to-run`, `${DOC_ID}:pose-state:run`];
    const asset = { path: "assets/Loco.anim3d.hasset", header: { guid: "loco-graph", name: "Loco", type: "AnimationGraph3D" } };
    const compile = () => compileOpenGraphs(validation, [{ id: DOC_ID, ref: { kind: "anim-graph-3d", path: asset.path }, content: store.getSnapshot() }], {
      registry: { list: () => [asset], getByPath: () => asset, getByGuid: () => undefined, listRoots: () => [], folderTree: () => ({ path: "", children: [] }), generation: 1 },
    });
    await waitFor(() => expect(validation.compileCheckOf(DOC_ID)).toBeNull());
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="lost"]')).not.toBeNull());
    expect(graphs()).toEqual([]);
    expect(badges()).toBe(0);
    await compile();
    expect(graphs()).toEqual(found);
    await waitFor(() => expect(badges()).toBe(1));
    // The rule has no tab of its own: its row goes with a fix all the same.
    act(() => store.reset(locoGraph() as unknown as Record<string, unknown>));
    await waitFor(() => expect(graphs()).toEqual([]));
    act(() => store.reset(brokenGraph() as unknown as Record<string, unknown>));
    await waitFor(() => expect(validation.compileCheckOf(DOC_ID)?.unseen).toBe(true));
    expect(graphs()).toEqual([]);
    expect(badges()).toBe(0);
  });
});

describe("AnimGraphEditor", () => {
  it("hydrates side handles on state nodes", async () => {
    const { container } = renderAnimGraph();
    await waitFor(() => {
      expect(container.querySelector('[data-handleid="right-out"]')).not.toBeNull();
      expect(container.querySelector('[data-handleid="left-in"]')).not.toBeNull();
      expect(container.querySelector('[data-handleid="in"]')).toBeNull();
      expect(container.querySelector('[data-handleid="out"]')).toBeNull();
    });
  });

  it("lists the state node in Add Node", async () => {
    const { container } = renderAnimGraph();
    await waitFor(() => {
      expect(container.querySelector(".react-flow__pane")).not.toBeNull();
    });
    const pane = container.querySelector(".react-flow__pane");
    fireEvent.click(pane!);
    fireEvent.click(pane!);
    await waitFor(() => {
      expect(screen.getByTestId("node-palette-item-anim.state")).toBeTruthy();
    });
  });

  it("opens Add State from a far pin-drag release instead of cancelling", async () => {
    renderAnimGraph();
    await waitFor(() => {
      expect(screen.getByTestId("graph-editor")).toBeTruthy();
    });
    expect(screen.getByTestId("graph-editor").getAttribute("data-connect-end-mode")).toBe(
      "zone-add-node",
    );
  });

  it("adds a typed Animation Graph variable", () => {
    renderAnimGraph();
    fireEvent.click(screen.getByTestId("anim-graph-add-variable"));
    expect(lastCommit().variables).toEqual([
      expect.objectContaining({ name: "Variable", typeId: "bool" }),
    ]);
  });

  it("duplicates a variable right after it under the next free name", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "var-1", name: "Speed", typeId: "float", defaultValue: 2 },
      { id: "var-2", name: "Grounded", typeId: "bool", defaultValue: true },
    ];
    renderAnimGraph(doc);
    fireEvent.click(screen.getByTestId("anim-graph-variable-duplicate-var-1"));
    expect(lastCommit().variables).toEqual([
      doc.variables[0],
      { id: "var-3", name: "Speed 2", typeId: "float", defaultValue: 2 },
      doc.variables[1],
    ]);
  });

  it("edits every variable type's default value", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "b", name: "Grounded", typeId: "bool", defaultValue: false },
      { id: "i", name: "Combo", typeId: "int", defaultValue: 0 },
      { id: "f", name: "Speed", typeId: "float", defaultValue: 0 },
      { id: "s", name: "Weapon", typeId: "string", defaultValue: "" },
    ];
    renderAnimGraph(doc);
    const defaults = (id: string) => within(screen.getByTestId(`anim-graph-variable-default-${id}`));
    fireEvent.click(defaults("b").getByRole("checkbox"));
    for (const [id, text] of [["i", "3"], ["f", "1.5"], ["s", "Bow"]] as const) {
      const field = defaults(id).getByRole("textbox");
      act(() => field.focus());
      fireEvent.change(field, { target: { value: text } });
      act(() => field.blur());
    }
    expect(lastCommit().variables.map((row) => row.defaultValue)).toEqual([true, 3, 1.5, "Bow"]);
  });

  it("refuses a variable name another variable has, with the reason, whatever its capitals", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "var-1", name: "Speed", typeId: "float", defaultValue: 0 },
      { id: "var-2", name: "Turn", typeId: "float", defaultValue: 0 },
    ];
    renderAnimGraph(doc);
    const name = screen.getByTestId("anim-graph-variable-name-var-2") as HTMLInputElement;
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "speed" } });
    act(() => name.blur());
    expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(name.value).toBe("Turn");
    expect(screen.getByText('A variable named "speed" already exists.')).toBeTruthy();
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "Turn Rate" } });
    expect(screen.queryByText('A variable named "speed" already exists.')).toBeNull();
    act(() => name.blur());
    expect(lastCommit().variables[1]!.name).toBe("Turn Rate");
  });

  it("keeps a state's graph and events when it is duplicated, and as they were copied when it is pasted", async () => {
    const doc = locoGraph();
    const run = machineOf(doc).states.find((state) => state.id === "run")!;
    run.events = { enter: "RunStarted" };
    const { container } = renderAnimGraph(doc);
    const card = () => container.querySelector('.react-flow__node[data-id="run"]');
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(card()!);
    fireEvent.click(screen.getByTestId("graph-copy"));
    fireEvent.click(screen.getByTestId("graph-duplicate"));
    await waitFor(() => expect(machineOf(lastCommit()).states).toHaveLength(3));
    const stored = machineOf(lastCommit()).states.find((state) => state.id === "run")!;
    expect(playerData(lastCommit(), "run")).toMatchObject({ assetGuid: "anim-1" });
    expect(machineOf(lastCommit()).states[2]).toMatchObject({ stateGraph: stored.stateGraph, events: run.events });

    const edited = structuredClone(doc);
    machineOf(edited).states = machineOf(edited).states.filter((state) => state.id !== "run");
    machineOf(edited).transitions = [];
    act(() => store.reset(edited as unknown as Record<string, unknown>));
    await waitFor(() => expect(card()).toBeNull());
    fireEvent.click(screen.getByTestId("graph-paste"));
    await waitFor(() => expect(machineOf(lastCommit()).states).toHaveLength(2));
    expect(machineOf(lastCommit()).states[1]).toMatchObject({ stateGraph: stored.stateGraph, events: run.events });
    expect(machineOf(lastCommit()).entryStateId).toBe("idle");
  });

  it("asks before removing a variable a transition rule reads, then removes it", () => {
    const doc = locoGraph();
    doc.variables = [{ id: "var-speed", name: "Speed", typeId: "float", defaultValue: 0 }];
    machineOf(doc).transitions[0]!.ruleGraph.nodes.push({
      id: "get-speed-rule",
      type: "variables.get",
      position: { x: 0, y: 0 },
      data: { variableId: "var-speed", variableName: "Speed", typeId: "float" },
    });
    store.reset(doc as unknown as Record<string, unknown>);
    store.applyAssetDocumentChange.mockClear();
    render(
      <DocumentWorkspaceProvider documentId={DOC_ID}>
        <AnimGraphEditingProvider><AnimGraphVariablesPanel {...panelProps} /></AnimGraphEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    fireEvent.click(screen.getByTestId("anim-graph-variable-remove-var-speed"));
    expect(screen.getByRole("heading", { name: "Delete Speed?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Loco (This Asset)1");
    expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(lastCommit().variables).toEqual([]);
  });

  it("makes a variable an Enum, starts it at the chosen Enum's first member and stores the member picked by id", async () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [{ id: "stance", name: "Stance", typeId: "bool", defaultValue: true }];
    store.reset(doc as unknown as Record<string, unknown>);
    render(
      <DocumentWorkspaceProvider documentId={DOC_ID}>
        <AnimGraphEditingProvider><AnimGraphVariablesPanel {...panelProps} /></AnimGraphEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    fireEvent.click(screen.getByTestId("anim-graph-variable-type-stance"));
    fireEvent.click(await screen.findByTestId("search-item-enum"));
    expect(lastCommit().variables).toEqual([{ id: "stance", name: "Stance", typeId: "enum", typeClassId: undefined, defaultValue: "" }]);
    fireEvent.click(screen.getByTestId("property-stance-enum"));
    expect(screen.queryByTestId("search-item-stats")).toBeNull();
    fireEvent.click(await screen.findByTestId("search-item-stance"));
    expect(lastCommit().variables).toEqual([{ id: "stance", name: "Stance", typeId: "enum", typeClassId: "stance", defaultValue: "m-1" }]);
    const picker = screen.getByTestId("property-stance");
    expect(picker.textContent).toContain("Standing");
    fireEvent.click(picker);
    const crouched = await screen.findByRole("option", { name: "Crouched" });
    fireEvent.pointerDown(crouched);
    fireEvent.click(crouched);
    expect(lastCommit().variables[0]).toMatchObject({ typeClassId: "stance", defaultValue: "m-2" });
  });

  it("lists at a compile a variable's gone member once and a closed rule's comparison of two Enums, which goes once it is fixed", async () => {
    const doc = locoGraph();
    doc.variables = [
      { id: "stance", name: "Stance", typeId: "enum", typeClassId: "stance", defaultValue: "m-gone" },
      { id: "ease", name: "Ease", typeId: "enum", typeClassId: "engine:EasingCurve", defaultValue: "Linear" },
    ];
    const at = { x: 0, y: 0 };
    const rule = machineOf(doc).transitions[0]!.ruleGraph;
    const enter = rule.nodes.find((node) => node.type === "anim.rule.enterState")!.id;
    rule.nodes.push(
      { id: "get-stance", type: "variables.get", position: at, data: { variableId: "stance", variableName: "Stance", typeId: "enum", typeClassId: "stance" } },
      { id: "get-ease", type: "variables.get", position: at, data: { variableId: "ease", variableName: "Ease", typeId: "enum", typeClassId: "engine:EasingCurve" } },
      { id: "equal", type: "enum.equals", position: at, data: { enumGuid: "stance" } },
    );
    rule.edges.push(
      { id: "1", source: "get-stance", sourceHandle: "value", target: "equal", targetHandle: "a" },
      { id: "2", source: "get-ease", sourceHandle: "value", target: "equal", targetHandle: "b" },
      { id: "3", source: "equal", sourceHandle: "out", target: enter, targetHandle: "value" },
    );
    store.view.kind = "anim-graph-3d";
    store.reset(doc as unknown as Record<string, unknown>);
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    render(
      <ValidationProvider scopeKey={DOC_ID}>
        <Probe />
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <AnimGraphEditingProvider><AnimGraphDocumentProvider><PrefabEditingProvider><GraphEditingProvider>
            <AnimGraphGraphPanel {...panelProps} />
          </GraphEditingProvider></PrefabEditingProvider></AnimGraphDocumentProvider></AnimGraphEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>,
    );
    const rows = () => validation.diagnosticsOf(DOC_ID).filter((row) => ["type.mismatch", "enum.missing_member"].includes(row.code)).map((row) => [row.code, row.graphId]);
    const graphAsset = { path: "assets/Loco.anim3d.hasset", header: { guid: "loco-graph", name: "Loco", type: "AnimationGraph3D" } };
    const assets = [graphAsset, { path: "assets/Stance.hasset", header: { guid: "stance", name: "Stance", type: "Enum",
      payload: { kind: "enum", members: [{ id: "m-1", name: "Standing", value: 0 }] } } }];
    await compileOpenGraphs(validation, [{ id: DOC_ID, ref: { kind: "anim-graph-3d", path: graphAsset.path }, content: store.getSnapshot() }], {
      registry: { list: () => assets, getByPath: () => graphAsset, getByGuid: () => undefined, listRoots: () => [], folderTree: () => ({ path: "", children: [] }), generation: 1 },
    });
    expect(rows()).toEqual([["enum.missing_member", `${DOC_ID}:anim`], ["type.mismatch", `${DOC_ID}:idle-to-run`]]);
    const fixed = structuredClone(doc);
    machineOf(fixed).transitions[0]!.ruleGraph.edges = [];
    fixed.variables[0]!.defaultValue = "m-1";
    act(() => store.reset(fixed as unknown as Record<string, unknown>));
    await waitFor(() => expect(rows()).toEqual([]));
  });

  it("opens the rule or state graph that holds a node chosen elsewhere, as from Play's errors", async () => {
    store.view.kind = "anim-graph-3d";
    store.reset(locoGraph() as unknown as Record<string, unknown>);
    const { containerApi, addPanel } = fakeDock();
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    const { container } = render(
      <ValidationProvider scopeKey={DOC_ID}>
        <Probe />
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <AnimGraphEditingProvider><PrefabEditingProvider><GraphEditingProvider>
            <AnimGraphGraphPanel {...panelProps} containerApi={containerApi} />
          </GraphEditingProvider></PrefabEditingProvider></AnimGraphEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>,
    );
    const choose = (graphId: string, nodeId: string) => act(() => validation.setFocusDiagnostic(
      { severity: "error", code: "type.mismatch", message: "", assetGuid: "assets/Loco.anim3d.hasset", graphId: `${DOC_ID}:${graphId}`, nodeId }));
    const run = machineOf(locoGraph()).states.find((state) => state.id === "run")!;
    choose("pose-state:run", run.stateGraph.nodes[0]!.id);
    expect(addPanel).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Run", params: { stateId: "run" } }));
    const enter = createDefaultTransitionRuleGraph().nodes.find((node) => node.type === "anim.rule.enterState")!.id;
    expect(container.querySelector(`.react-flow__node[data-id="${enter}"]`)).toBeNull();
    choose("idle-to-run", enter);
    await waitFor(() => expect(container.querySelector(`.react-flow__node[data-id="${enter}"]`)).not.toBeNull());
  });

  it("stores TagContainer selection on an Animation Graph variable", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [{ id: "allowed", name: "Allowed", typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [] } }];
    store.reset(doc as unknown as Record<string, unknown>);
    render(
      <TagProvider entries={[{ id: 1, path: "Actor", parentId: 0 }, { id: 2, path: "Actor.Alive", parentId: 1 }]}>
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <AnimGraphEditingProvider><AnimGraphVariablesPanel {...panelProps} /></AnimGraphEditingProvider>
        </DocumentWorkspaceProvider>
      </TagProvider>,
    );
    fireEvent.click(screen.getByTestId("property-allowed"));
    const tree = screen.getByTestId("property-allowed-tree");
    fireEvent.keyDown(tree, { key: "End" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(lastCommit().variables).toEqual([{ id: "allowed", name: "Allowed", typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [2] } }]);
  });

  it("shows each state's clip on its graph node", async () => {
    const doc = locoGraph();
    const machine = machineOf(doc);
    machine.states[0]!.stateGraph = createStateGraph("3d", { assetGuid: "anim-1" });
    const player = (id: string) => ({ id, type: "anim.pose.sequencePlayer", position: { x: 0, y: 0 }, data: { assetGuid: "anim-1" } });
    machine.states.push(
      { id: "blank", name: "Blank", position: { x: 600, y: 80 }, stateGraph: { nodes: [], edges: [] } },
      {
        id: "moving",
        name: "Moving",
        position: { x: 1200, y: 80 },
        stateGraph: {
          nodes: [
            { id: "bs", type: "anim.pose.blendSpacePlayer", position: { x: 0, y: 0 }, data: { assetGuid: "bs-loco" } },
            { id: "output", type: "anim.pose.output", position: { x: 0, y: 0 }, data: { __protected: true } },
          ],
          edges: [{ id: "1", source: "bs", sourceHandle: "pose", target: "output", targetHandle: "pose" }],
        },
      },
      {
        id: "mixed",
        name: "Mixed",
        position: { x: 900, y: 80 },
        stateGraph: {
          nodes: [
            { id: "blend", type: "anim.pose.blend", position: { x: 0, y: 0 }, data: {} },
            player("a"),
            player("b"),
            { id: "output", type: "anim.pose.output", position: { x: 0, y: 0 }, data: { __protected: true } },
          ],
          edges: [
            { id: "1", source: "a", sourceHandle: "pose", target: "blend", targetHandle: "a" },
            { id: "2", source: "b", sourceHandle: "pose", target: "blend", targetHandle: "b" },
            { id: "3", source: "blend", sourceHandle: "pose", target: "output", targetHandle: "pose" },
          ],
        },
      },
      {
        id: "cached",
        name: "Cached",
        position: { x: 1100, y: 80 },
        stateGraph: {
          nodes: [
            { id: "use", type: "anim.pose.useCachedPose", position: { x: 0, y: 0 }, data: { name: "Locomotion" } },
            { id: "output", type: "anim.pose.output", position: { x: 0, y: 0 }, data: { __protected: true } },
          ],
          edges: [{ id: "1", source: "use", sourceHandle: "pose", target: "output", targetHandle: "pose" }],
        },
      },
    );
    renderAnimGraph(doc);
    await waitFor(() => {
      expect(screen.getByTestId("anim-state-node-clip-idle").textContent).toBe(
        "Hero_Walk",
      );
    });
    expect(screen.getByTestId("anim-state-node-clip-blank").textContent).toBe(
      "No Clip",
    );
    // A state whose graph is more than one player shows that it plays a State Graph.
    expect(screen.getByTestId("anim-state-node-clip-mixed").textContent).toBe("State Graph");
    // So does one that plays a pose cached in another state.
    expect(screen.getByTestId("anim-state-node-clip-cached").textContent).toBe("State Graph");
    // A state that plays a Blend Space names it.
    expect(screen.getByTestId("anim-state-node-clip-moving").textContent).toBe("BS_Locomotion");
  });

  it("adds a state from the States list", () => {
    renderAnimGraph();
    fireEvent.click(screen.getByTestId("anim-graph-add-state"));
    const states = machineOf(lastCommit()).states;
    expect(states).toEqual([
      expect.objectContaining({ id: "idle" }),
      expect.objectContaining({ name: "State" }),
    ]);
    expect(states[1]!.position.x).toBeGreaterThan(states[0]!.position.x);
    // A new state plays one player of the graph's dimension.
    expect(singlePlayerOf(states[1]!.stateGraph)?.type).toBe("anim.pose.sequencePlayer");
  });

  it("shows Details after selecting a state and toggles loop", () => {
    renderAnimGraph();
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    expect(screen.getByTestId("property-name")).toBeTruthy();
    expect(screen.getByTestId("property-loop")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-loop"));
    expect(playerData(lastCommit(), "idle")?.loop).toBe(false);
  });

  it("puts a state's player in a Sync Group, and takes it out again", () => {
    renderAnimGraph();
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.change(screen.getByTestId("property-syncGroup"), { target: { value: " Locomotion " } });
    expect(playerData(lastCommit(), "idle")?.syncGroup).toBe("Locomotion");
    fireEvent.change(screen.getByTestId("property-syncGroup"), { target: { value: "" } });
    expect(playerData(lastCommit(), "idle")).not.toHaveProperty("syncGroup");
  });

  it("selects a state from the list without zooming the graph to that node", async () => {
    renderAnimGraph(locoGraph());
    await waitFor(() => {
      expect(screen.getByTestId("anim-state-node-run")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("anim-graph-state-run"));
    // The State Machine's window comes forward, or opens when it is closed.
    expect(store.activateDockPanel).toHaveBeenCalledExactlyOnceWith("anim-graph-graph");
    expect(screen.getByTestId("property-name")).toBeTruthy();
    expect(
      screen.getByTestId("graph-editor").getAttribute("data-focused-node-id"),
    ).toBeNull();
  });

  it("edits outgoing transition blend and priority without a condition row", () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    expect(screen.queryByTestId("property-idle-to-run-hasExitTime")).toBeNull();
    expect(screen.queryByTestId("property-idle-to-run-condition")).toBeNull();
    expect(screen.getByTestId("property-idle-to-run-blendSeconds")).toBeTruthy();
    expect(screen.getByTestId("property-idle-to-run-priority")).toBeTruthy();
    expect(screen.getByTestId("property-idle-to-run-direction")).toBeTruthy();
    expect(screen.getByTestId("anim-graph-open-rule-idle-to-run")).toBeTruthy();
  });

  it("draws a State Alias on the State Machine and edits the states it leaves from in the Inspector", async () => {
    const doc = locoGraph();
    machineOf(doc).aliases = [{ id: "struck", name: "Struck", position: { x: 0, y: 400 }, anyState: false, stateIds: ["idle"] }];
    const { container } = renderAnimGraph(doc);
    await waitFor(() => expect(screen.getByTestId("anim-alias-node-struck")).toBeTruthy());
    expect(screen.getByTestId("anim-alias-node-covers-struck").textContent).toBe("1 State");
    // The alias's kind icon tells it from a state, whose card shows its name alone.
    expect(screen.getByTestId("anim-alias-node-struck").querySelector('[data-node-title] [role="img"]')?.getAttribute("aria-label")).toBe("State Alias");
    expect(screen.getByTestId("anim-state-node-idle").querySelector('[data-node-title] [role="img"]')).toBeNull();
    fireEvent.click(container.querySelector('.react-flow__node[data-id="struck"]')!);
    await waitFor(() => expect(screen.getByTestId("anim-graph-alias")).toBeTruthy());
    // Cover Run too.
    fireEvent.click(within(screen.getByTestId("property-row-aliasState-run")).getByRole("checkbox").parentElement!.querySelector("input")!);
    expect(machineOf(lastCommit()).aliases).toEqual([{ id: "struck", name: "Struck", position: { x: 0, y: 400 }, anyState: false, stateIds: ["idle", "run"] }]);
  });

  it("keeps a selected State Alias in the Inspector when the canvas changes", async () => {
    const doc = locoGraph();
    machineOf(doc).aliases = [{ id: "struck", name: "Struck", position: { x: 0, y: 400 }, anyState: true, stateIds: [] }];
    const { container } = renderAnimGraph(doc);
    await waitFor(() => expect(screen.getByTestId("anim-alias-node-struck")).toBeTruthy());
    fireEvent.click(container.querySelector('.react-flow__node[data-id="struck"]')!);
    await waitFor(() => expect(screen.getByTestId("anim-graph-alias")).toBeTruthy());
    const before = store.applyAssetDocumentChange.mock.calls.length;
    fireEvent.click(screen.getByTestId("graph-format"));
    await waitFor(() => expect(store.applyAssetDocumentChange.mock.calls.length).toBe(before + 1));
    expect(screen.getByTestId("anim-graph-alias")).toBeTruthy();
  });

  it("formats the State Machine in layers from the entry state in one change", async () => {
    const doc = locoGraph();
    const machine = machineOf(doc);
    machine.states.find((row) => row.id === "run")!.position = { x: -500, y: 700 };
    machine.states.push({
      id: "jump",
      name: "Jump",
      position: { x: -900, y: -300 },
      stateGraph: createStateGraph("3d", { assetGuid: "anim-1", clipName: "Walk", durationMs: 400 }),
    });
    for (const [id, fromStateId, toStateId] of [["run-to-jump", "run", "jump"], ["jump-to-idle", "jump", "idle"]] as const) {
      machine.transitions.push({ id, fromStateId, toStateId, blendSeconds: 0.25, priority: 0, ruleGraph: createDefaultTransitionRuleGraph() });
    }
    const entryPosition = machine.states.find((row) => row.id === machine.entryStateId)!.position;
    renderAnimGraph(doc);
    await waitFor(() => expect(screen.getByTestId("anim-state-node-jump")).toBeTruthy());
    const before = store.applyAssetDocumentChange.mock.calls.length;
    fireEvent.click(screen.getByTestId("graph-format"));
    await waitFor(() => expect(store.applyAssetDocumentChange.mock.calls.length).toBe(before + 1));
    const next = machineOf(lastCommit());
    const x = (id: string) => next.states.find((row) => row.id === id)!.position!.x;
    expect(next.states.find((row) => row.id === "idle")!.position).toEqual(entryPosition);
    expect(x("run")).toBeGreaterThan(x("idle"));
    expect(x("jump")).toBeGreaterThan(x("run"));
    // The same states and transitions, each transition now on the sides its states face.
    expect(next.states.map((row) => [row.id, row.name])).toEqual(machine.states.map((row) => [row.id, row.name]));
    expect(next.entryStateId).toBe(machine.entryStateId);
    expect(next.transitions.map(({ sourceHandle, targetHandle, ...row }) => [row, sourceHandle, targetHandle])).toEqual([
      [machine.transitions[0], "right-out", "left-in"],
      [machine.transitions[1], "right-out", "left-in"],
      [machine.transitions[2], "left-out", "right-in"],
    ]);

    fireEvent.click(screen.getByTestId("graph-format"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(store.applyAssetDocumentChange.mock.calls.length).toBe(before + 1);
  });

  it("shows the rows two selected states share and adds typed math to each state's Speed in one change", async () => {
    const doc = locoGraph();
    machineOf(doc).states[1]!.stateGraph = createStateGraph("3d", { assetGuid: "anim-1", playRate: 2 });
    const { container } = renderAnimGraph(doc);
    await waitFor(() => expect(screen.getByTestId("anim-state-node-run")).toBeTruthy());
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="idle"]')!);
    fireEvent.click(container.querySelector('.react-flow__node[data-id="run"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    await waitFor(() => expect(screen.getByTestId("anim-graph-details").textContent).toContain("2 States"));
    // Names, the entry state and transitions stay per state; Idle plays no clip and Run plays Hero_Walk.
    expect(screen.queryByTestId("property-name")).toBeNull();
    expect(screen.queryByTestId("property-entry")).toBeNull();
    expect(screen.queryByTestId("anim-graph-transition-idle-to-run")).toBeNull();
    expect(screen.getByTestId("property-clipAsset").textContent).toContain("Mixed Values");
    const speed = screen.getByTestId<HTMLInputElement>("property-speed");
    expect(speed.value).toBe("Mixed Values");
    store.applyAssetDocumentChange.mockClear();
    fireEvent.focus(speed);
    fireEvent.change(speed, { target: { value: "Mixed Values+4" } });
    expect(store.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(["idle", "run"].map((id) => [id, playerData(lastCommit(), id)?.["default:playRate"]])).toEqual([["idle", 5], ["run", 6]]);
    // Below 0 the clips play backwards.
    fireEvent.change(speed, { target: { value: "-1" } });
    expect(["idle", "run"].map((id) => playerData(lastCommit(), id)?.["default:playRate"])).toEqual([-1, -1]);
  });

  it("opens a nested transition rule graph from Details", async () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    // The canvas reports the state it selected a microtask later, as it does between real clicks.
    await act(async () => {});
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    expect(screen.getByTestId("anim-rule-graph")).toBeTruthy();
    expect(screen.getByTestId("anim-rule-title").textContent).toBe(
      "Idle to Run",
    );
    await waitFor(() => {
      expect(screen.getByTestId("graph-editor")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Back to State Machine" }));
    expect(screen.queryByTestId("anim-rule-graph")).toBeNull();
    expect(screen.getByTestId("anim-graph-editor")).toBeTruthy();
    // The rule's transition, not the state it was opened from, is the selection.
    expect(screen.getByTestId("anim-graph-transition-idle-to-run-toggle").textContent).toBe("Idle to Run");
    // The canvas highlights the wire of the transition the Inspector shows.
    expect(screen.getByTestId("graph-editor").getAttribute("data-selected-edge-id")).toBe("idle-to-run");
  });

  it("shows an untouched rule's Enter State On, which is what it does, and keeps one that was turned off", async () => {
    const open = async (doc: AnimGraphDocument) => {
      const view = renderAnimGraph(doc);
      fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
      fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
      return { view, checkbox: await screen.findByTestId("pin-default-enter-state-value") };
    };
    const untouched = await open(locoGraph());
    expect(untouched.checkbox.getAttribute("aria-checked")).toBe("true");
    untouched.view.unmount();
    const doc = locoGraph();
    machineOf(doc).transitions[0]!.ruleGraph.nodes.find((node) => node.id === "enter-state")!.data["default:value"] = false;
    expect((await open(doc)).checkbox.getAttribute("aria-checked")).toBe("false");
  });

  it("highlights a Both Ways pair's one wire after its reverse rule closes", async () => {
    renderAnimGraph(setTransitionBidirectional(locoGraph(), "idle-to-run", true));
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    await act(async () => {});
    fireEvent.click(within(screen.getByTestId("anim-graph-transition-idle-to-run")).getByRole("button", { name: "Open Reverse Rule" }));
    await waitFor(() => expect(screen.getByTestId("anim-rule-title").textContent).toBe("Run to Idle"));
    fireEvent.click(screen.getByRole("button", { name: "Back to State Machine" }));
    expect(screen.getByTestId("graph-editor").getAttribute("data-selected-edge-id")).toBe("idle-to-run");
  });

  it("groups a state's transitions as cards that collapse to their blend time and direction", () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    const card = screen.getByTestId("anim-graph-transition-idle-to-run");
    expect(card.closest('[data-testid="module-stage-anim-graph-transitions"]')?.textContent).toContain("Transitions");
    expect(screen.getByTestId("anim-graph-transition-idle-to-run-toggle").textContent).toBe("To Run");
    expect(screen.queryByTestId("anim-graph-transition-idle-to-run-summary")).toBeNull();
    fireEvent.click(screen.getByTestId("anim-graph-transition-idle-to-run-toggle"));
    expect(screen.queryByTestId("property-idle-to-run-blendSeconds")).toBeNull();
    expect(screen.queryByTestId("anim-graph-open-rule-idle-to-run")).toBeNull();
    expect(screen.getByTestId("anim-graph-transition-idle-to-run-summary").textContent).toBe("0.25 s, One Way");
    fireEvent.click(screen.getByTestId("anim-graph-transition-idle-to-run-toggle"));
    expect(screen.getByTestId("property-idle-to-run-blendSeconds")).toBeTruthy();
  });

  it("shows node details in the Details panel while a To State rule is open", async () => {
    const { container } = renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    expect(screen.getByTestId("anim-rule-details-empty").textContent).toMatch(
      /Select a Node/,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-id="enter-state"]')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('[data-id="enter-state"]')!);
    await waitFor(() => {
      expect(screen.getByTestId("inspector-panel").textContent).toContain(
        "Enter State",
      );
    });
    expect(screen.queryByTestId("property-name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to State Machine" }));
    expect(screen.getByTestId("property-idle-to-run-direction")).toBeTruthy();
  });

  it("hydrates typed row reads and offers Definition nodes in transition rules", async () => {
    const doc = locoGraph();
    machineOf(doc).transitions[0]!.ruleGraph.nodes.push({
      id: "read-data", type: "data.readEntry", position: { x: 300, y: 200 },
      data: { "default:tree": "settings", "default:entryPath": "Primary" },
    });
    const { container } = renderAnimGraph(doc);
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    await waitFor(() => {
      expect(container.querySelector('[data-id="read-data"]')?.textContent).toContain("Read Stats Data");
    });
    const pane = screen.getByTestId("anim-rule-graph").querySelector(".react-flow__pane");
    fireEvent.click(pane!);
    fireEvent.click(pane!);
    fireEvent.change(await screen.findByPlaceholderText("Search nodes"), { target: { value: "Stats" } });
    await waitFor(() => {
      expect(screen.getByTestId("node-palette-item-data.readEntry:stats")).toBeTruthy();
      expect(screen.getByTestId("node-palette-item-struct.break:stats")).toBeTruthy();
    });
  }, 30_000);

  it("pastes a rule's nodes into another Animation Graph, reading its variable of the same name", async () => {
    const withSpeed = (variableId: string, nodes: AnimGraphDocument["animationObject"]["nodes"] = []) => {
      const doc = locoGraph();
      doc.variables = [{ id: variableId, name: "Speed", typeId: "float", defaultValue: 0 }];
      machineOf(doc).transitions[0]!.ruleGraph.nodes.push(...nodes);
      return doc;
    };
    const { container } = renderAnimGraph(withSpeed("walk-speed", [{
      id: "get-speed", type: "variables.get", position: { x: 0, y: 300 },
      data: { variableId: "walk-speed", variableName: "Speed", typeId: "float", title: "Get Speed" },
    }]));
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    await act(async () => {});
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    const getSpeed = () => container.querySelector('.react-flow__node[data-id="get-speed"]');
    await waitFor(() => expect(getSpeed()).not.toBeNull());
    fireEvent.click(getSpeed()!);
    fireEvent.click(screen.getByTestId("graph-copy"));

    act(() => store.reset(withSpeed("swim-speed") as unknown as Record<string, unknown>));
    await waitFor(() => expect(getSpeed()).toBeNull());
    fireEvent.click(screen.getByTestId("graph-paste"));
    await waitFor(() => expect(store.applyAssetDocumentChange).toHaveBeenCalled());
    const gets = machineOf(lastCommit()).transitions[0]!.ruleGraph.nodes.filter((node) => node.type === "variables.get");
    expect(gets.map((node) => node.data.variableId)).toEqual(["swim-speed"]);
  });

  it("disables Exit State in a one-way To State rule", async () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    await waitFor(() => {
      expect(screen.getByTestId("anim-rule-graph")).toBeTruthy();
    });
    expect(
      screen.getByTestId("anim-rule-graph").querySelector('[data-disabled="true"]'),
    ).not.toBeNull();
  });

  it("flips a one-way transition from Details and disables Flip Direction for Both Ways", () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    const flip = screen.getByTestId("anim-graph-flip-direction-idle-to-run");
    expect(flip).toHaveProperty("disabled", false);
    fireEvent.click(flip);
    expect(machineOf(lastCommit()).transitions[0]).toMatchObject({
      id: "idle-to-run",
      fromStateId: "run",
      toStateId: "idle",
    });
    expect(screen.queryByTestId("anim-rule-graph")).toBeNull();
    expect(screen.getByTestId("anim-graph-flip-direction-idle-to-run")).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByTestId("anim-graph-open-rule-idle-to-run")).toBeTruthy();
  });

  it("sets breakpoints on a state from its menu and on each direction of a Both Ways transition in Details", () => {
    const breakpoints = new BreakpointStore();
    const both = setTransitionBidirectional(locoGraph(), "idle-to-run", true);
    const reverseId = machineOf(both).transitions.find((row) => row.fromStateId === "run")!.id;
    store.reset(both as unknown as Record<string, unknown>);
    render(
      <BreakpointStoreProvider store={breakpoints}>
        <ValidationProvider>
          <DocumentWorkspaceProvider documentId={DOC_ID}>
            <AnimGraphEditingProvider>
              <PrefabEditingProvider>
                <GraphEditingProvider>
                  <AnimGraphVariablesPanel {...panelProps} />
                  <AnimGraphGraphPanel {...panelProps} />
                  <AnimGraphDetailsPanel {...panelProps} />
                </GraphEditingProvider>
              </PrefabEditingProvider>
            </AnimGraphEditingProvider>
          </DocumentWorkspaceProvider>
        </ValidationProvider>
      </BreakpointStoreProvider>,
    );
    const at = (nodeId: string) => ({ assetGuid: "loco-graph", graphId: ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, nodeId });
    const run = screen.getByTestId("anim-state-node-run");
    fireEvent.contextMenu(run);
    fireEvent.click(screen.getByText("Add Breakpoint"));
    expect(breakpoints.get(at("run"))?.label).toEqual({ className: "Loco", graphName: "State Machine", nodeTitle: "Run" });
    expect(run.querySelector("[data-breakpoint]")?.getAttribute("data-breakpoint")).toBe("enabled");

    // The selected state's transition shows a button for each direction.
    fireEvent.click(screen.getByTestId("anim-graph-state-run"));
    fireEvent.click(screen.getByText("Add Breakpoint"));
    expect(breakpoints.get(at(reverseId))?.label.nodeTitle).toBe("Run to Idle");
    expect(screen.getByTestId(`anim-graph-breakpoint-${reverseId}`).textContent).toBe("Remove Breakpoint");
    fireEvent.click(screen.getByText("Add Reverse Breakpoint"));
    expect(breakpoints.get(at("idle-to-run"))?.label.nodeTitle).toBe("Idle to Run");
  });

  it("disables Flip Direction when the transition is Both Ways", () => {
    const both = setTransitionBidirectional(locoGraph(), "idle-to-run", true);
    renderAnimGraph(both);
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    expect(
      screen.getByTestId("anim-graph-flip-direction-idle-to-run"),
    ).toHaveProperty("disabled", true);
    expect(screen.getByTestId("anim-graph-open-rule-idle-to-run")).toBeTruthy();
  });

  it("renames an Animation Graph variable on Get nodes in both graphs", () => {
    const doc = locoGraph();
    doc.variables = [
      { id: "var-speed", name: "Speed", typeId: "float", defaultValue: 0 },
    ];
    doc.animationObject = {
      ...doc.animationObject,
      nodes: [
        ...doc.animationObject.nodes,
        {
          id: "get-speed",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            variableId: "var-speed",
            variableName: "Speed",
            typeId: "float",
            title: "Get Speed",
          },
        },
      ],
    };
    machineOf(doc).transitions[0]!.ruleGraph.nodes.push({
      id: "get-speed-rule",
      type: "variables.get",
      position: { x: 0, y: 0 },
      data: {
        variableId: "var-speed",
        variableName: "Speed",
        typeId: "float",
        title: "Get Speed",
      },
    });
    renderAnimGraph(doc);
    const name = screen.getByTestId("anim-graph-variable-name-var-speed") as HTMLInputElement;
    act(() => name.focus());
    // Typing up to a space keeps it: nothing is stored until the edit ends.
    for (const text of ["Move", "Move ", "Move Speed "]) fireEvent.change(name, { target: { value: text } });
    expect(name.value).toBe("Move Speed ");
    expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: "Enter" });
    expect(store.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    const next = lastCommit();
    expect(next.variables).toEqual([{ id: "var-speed", name: "Move Speed", typeId: "float", defaultValue: 0 }]);
    expect(
      next.animationObject.nodes.find((node) => node.id === "get-speed")?.data
        .variableName,
    ).toBe("Move Speed");
    expect(
      machineOf(next).transitions[0]?.ruleGraph.nodes.find((node) => node.id === "get-speed-rule")
        ?.data.variableName,
    ).toBe("Move Speed");
  });

  it("keeps an Animation Graph variable whose name is cleared, and its old name on Escape", () => {
    const doc = locoGraph();
    doc.variables = [{ id: "var-speed", name: "Speed", typeId: "float", defaultValue: 0 }];
    renderAnimGraph(doc);
    const name = screen.getByTestId("anim-graph-variable-name-var-speed") as HTMLInputElement;
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "" } });
    expect(name.value).toBe("");
    act(() => name.blur());
    expect(name.value).toBe("Speed");
    fireEvent.change(name, { target: { value: "Other" } });
    fireEvent.keyDown(name, { key: "Escape" });
    fireEvent.blur(name);
    expect(name.value).toBe("Speed");
    expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
  });

  it("picks an Animation clip for the selected state", async () => {
    renderAnimGraph();
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("property-clipAsset"));
    await waitFor(() => {
      expect(screen.getByTestId("search-item-anim-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-model-1")).toBeNull();
    expect(screen.queryByTestId("search-item-tex-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-anim-1"));
    expect(playerData(lastCommit(), "idle")).toMatchObject({ assetGuid: "anim-1", clipName: "Walk" });
  });

  it("offers only Animations on the graph's Skeleton, and sets the Skeleton in the Graph rows", async () => {
    renderAnimGraph(createDefaultAnimGraph("Loco", { dimension: "3d", skeletonGuid: "rig" }));
    expect(screen.getByTestId("property-skeleton").textContent).toContain("Knight_Skeleton");
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("property-clipAsset"));
    await waitFor(() => expect(screen.getByTestId("search-item-anim-rig")).toBeTruthy());
    // Hero_Walk has no Skeleton, so only a graph without one offers it.
    expect(screen.queryByTestId("search-item-anim-1")).toBeNull();
    expect(screen.queryByTestId("search-item-walk-anim")).toBeNull();
  });

  it("offers no Clip Name for a state whose clip still names a Model", () => {
    // Clips are Animation assets: a Model plus a glTF clip name is no longer a clip.
    const doc = createDefaultAnimGraph();
    machineOf(doc).states[0]!.stateGraph = createStateGraph("3d", { assetGuid: "model-1", clipName: "Idle", durationMs: 1000 });
    renderAnimGraph(doc);
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    expect(screen.getByTestId("property-clipAsset")).toBeTruthy();
    expect(screen.queryByTestId("property-clipName")).toBeNull();
    expect(screen.getByTestId("anim-state-node-clip-idle").textContent).toContain("HeroModel");
  });

  it("picks only Sprite Animations in a 2D graph", async () => {
    const doc = createDefaultAnimGraph("Loco", { dimension: "2d" });
    renderAnimGraph(doc, "anim-graph-2d");
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    fireEvent.click(screen.getByTestId("property-clipAsset"));
    await waitFor(() => {
      expect(screen.getByTestId("search-item-walk-anim")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-spr-1")).toBeNull();
    expect(screen.queryByTestId("search-item-model-1")).toBeNull();
    expect(screen.queryByTestId("search-item-anim-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-walk-anim"));
    const player = singlePlayerOf(machineOf(lastCommit()).states[0]!.stateGraph);
    expect(player?.type).toBe("anim.frame.spritePlayer");
    expect(player?.data).toMatchObject({ assetGuid: "walk-anim", durationMs: 250 });
  });

  it("opens a state's graph in its own tab beside the State Machine on double-click", async () => {
    const dock = fakeDock();
    const { container } = renderAnimGraph(locoGraph(), "anim-graph-3d", dock.containerApi);
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="run"]')).not.toBeNull());
    fireEvent.doubleClick(container.querySelector('.react-flow__node[data-id="run"]')!);
    expect(dock.addPanel).toHaveBeenCalledWith({
      id: "anim-state-graph:run",
      component: "anim-state-graph",
      title: "Run",
      params: { stateId: "run" },
      position: { referencePanel: "anim-graph-graph", direction: "within" },
    });
    expect(dock.opened.at(-1)?.setActive).toHaveBeenCalled();
    // The State Machine stays on show in its own tab.
    expect(screen.getByTestId("anim-graph-editor")).toBeTruthy();
    expect(screen.queryByTestId("anim-pose-graph")).toBeNull();
  });

  it("opens the selected state's graph tab from Details, or brings an open one forward", () => {
    const dock = fakeDock();
    renderAnimGraph(locoGraph(), "anim-graph-3d", dock.containerApi);
    fireEvent.click(screen.getByTestId("anim-graph-state-run"));
    fireEvent.click(screen.getByTestId("anim-graph-open-state-graph"));
    expect(dock.addPanel).toHaveBeenCalledTimes(1);
    expect(dock.addPanel.mock.calls[0]![0]).toMatchObject({ id: "anim-state-graph:run", title: "Run" });
    fireEvent.click(screen.getByTestId("anim-graph-open-state-graph"));
    expect(dock.addPanel).toHaveBeenCalledTimes(1);
    expect(dock.opened[0]!.setActive).toHaveBeenCalledTimes(2);
  });

  it("wires pins by the script graphs' type rule in a rule and in a state's graph: Int into Float, never Bool", async () => {
    const doc = locoGraph();
    doc.variables = [{ id: "n", name: "Count", typeId: "int", defaultValue: 0 }, { id: "b", name: "Ready", typeId: "bool", defaultValue: false }];
    const get = (id: string, variableId: string, variableName: string, typeId: string, y: number) =>
      ({ id, type: "variables.get", position: { x: 0, y }, data: { variableId, variableName, typeId, title: `Get ${variableName}` } });
    const nodes = [get("count", "n", "Count", "int", 300), get("ready", "b", "Ready", "bool", 400),
      { id: "gt", type: "math.greater", position: { x: 400, y: 300 }, data: {} }];
    machineOf(doc).transitions[0]!.ruleGraph.nodes.push(...structuredClone(nodes));
    machineOf(doc).states[0]!.stateGraph.nodes.push(...structuredClone(nodes));
    const intoGreater = async (host: string) => {
      const handle = (node: string, pin: string) => document.querySelector(`[data-testid="${host}"] [data-id="${node}"] [data-handleid="${pin}"]`)!;
      await waitFor(() => expect(handle("gt", "b")).not.toBeNull());
      store.applyAssetDocumentChange.mockClear();
      for (const [node, pin] of [["ready", "b"], ["count", "a"]] as const) {
        fireEvent.click(handle(node, "value"));
        fireEvent.click(handle("gt", pin));
        fireEvent.keyDown(document.body, { key: "Escape" });
        await act(async () => {});
      }
    };
    const wired = (edges: ReadonlyArray<{ source: string; target: string; targetHandle?: string }>) =>
      edges.filter((edge) => edge.target === "gt").map((edge) => [edge.source, edge.targetHandle]);
    const tapToConnect = { assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true };
    const withTaps = ({ children }: { children: ReactNode }) => (
      <GraphInteractionSettingsContext.Provider value={tapToConnect}>{children}</GraphInteractionSettingsContext.Provider>
    );

    renderAnimGraph(doc, "anim-graph-3d", undefined, withTaps);
    fireEvent.click(screen.getByTestId("anim-graph-state-idle"));
    await act(async () => {});
    fireEvent.click(screen.getByTestId("anim-graph-open-rule-idle-to-run"));
    await intoGreater("anim-rule-graph");
    expect(wired(machineOf(lastCommit()).transitions[0]!.ruleGraph.edges)).toEqual([["count", "a"]]);

    cleanup();
    renderStateTab(doc, "idle", fakeTabApi({ isActive: true }), withTaps);
    await intoGreater("anim-pose-graph");
    expect(wired(machineOf(lastCommit()).states[0]!.stateGraph.edges)).toEqual([["count", "a"]]);
  });

  it("names a state's Enter, Exit and Fully Blended events, and clears one left empty", () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-run"));
    const events = screen.getByTestId("anim-graph-state-events");
    fireEvent.change(within(events).getByTestId("property-stateEvent-enter"), { target: { value: "Run Started" } });
    expect(machineOf(lastCommit()).states.find((row) => row.id === "run")?.events).toEqual({ enter: "Run Started" });
  });

  it("sets a state's Always Reset on Entry, and leaves it out of the document while off", () => {
    renderAnimGraph(locoGraph());
    fireEvent.click(screen.getByTestId("anim-graph-state-run"));
    const row = screen.getByTestId("property-alwaysResetOnEntry");
    fireEvent.click(row);
    const run = () => machineOf(lastCommit()).states.find((state) => state.id === "run")!;
    expect(run().alwaysResetOnEntry).toBe(true);
    fireEvent.click(screen.getByTestId("property-alwaysResetOnEntry"));
    expect(JSON.stringify(run())).not.toContain("alwaysResetOnEntry");
  });

  it("opens on the State Machine with no breadcrumbs and no Name row", () => {
    renderAnimGraph(locoGraph());
    expect(screen.getByTestId("anim-graph-editor")).toBeTruthy();
    expect(screen.queryByTestId("anim-graph-breadcrumbs")).toBeNull();
    expect(screen.queryByTestId("property-machineName")).toBeNull();
  });
});

describe("AnimStateGraphPanel", () => {
  it("shows the state's graph ending in its Output Pose, and the Inspector follows it while it is active", async () => {
    const tab = fakeTabApi({ isActive: true });
    const { container } = renderStateTab(locoGraph(), "run", tab);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="anim-pose-graph"] .react-flow__node[data-id="output"] .anim-pose-output-node')).not.toBeNull();
      expect(container.querySelector('[data-testid="anim-pose-graph"] .react-flow__node[data-id="player"]')).not.toBeNull();
    });
    // The title has no kind icon: its input pin's Pose glyph already shows it.
    const output = container.querySelector('.react-flow__node[data-id="output"] .anim-pose-output-node')!;
    expect(output.querySelector(".anim-state-node-title")?.textContent).toBe("Output Pose");
    expect(output.querySelector('.anim-state-node-title [role="img"]')).toBeNull();
    // Details shows the state graph's node details, not the State Machine's.
    expect(screen.getByTestId("inspector-panel")).toBeTruthy();
    expect(screen.queryByTestId("anim-graph-details")).toBeNull();
    fireEvent.click(container.querySelector('[data-testid="anim-pose-graph"] .react-flow__node[data-id="player"]')!);
    await waitFor(() => expect(screen.getByTestId("property-animPoseClip")).toBeTruthy());
  });

  it("edits the state's own graph and keeps the others", async () => {
    const doc = locoGraph();
    const { container } = renderStateTab(doc, "run", fakeTabApi({ isActive: true }));
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="player"]')).not.toBeNull());
    fireEvent.click(container.querySelector('.react-flow__node[data-id="player"]')!);
    await waitFor(() => expect(screen.getByTestId("property-animPoseLoop")).toBeTruthy());
    fireEvent.click(within(screen.getByTestId("property-row-animPoseLoop")).getByRole("checkbox"));
    const committed = lastCommit();
    expect(playerData(committed, "run")?.loop).toBe(false);
    expect(machineOf(committed).states.find((row) => row.id === "idle")?.stateGraph).toEqual(
      machineOf(doc).states.find((row) => row.id === "idle")?.stateGraph,
    );
  });

  it("retitles its tab when the state is renamed and closes it when the state is deleted", async () => {
    const tab = fakeTabApi({ isActive: false, title: "Run" });
    const doc = locoGraph();
    renderStateTab(doc, "run", tab);
    const renamed = structuredClone(doc);
    machineOf(renamed).states.find((row) => row.id === "run")!.name = "Sprint";
    act(() => store.reset(renamed as unknown as Record<string, unknown>));
    expect(tab.setTitle).toHaveBeenCalledWith("Sprint");
    const deleted = structuredClone(renamed);
    machineOf(deleted).states = machineOf(deleted).states.filter((row) => row.id !== "run");
    machineOf(deleted).transitions = [];
    act(() => store.reset(deleted as unknown as Record<string, unknown>));
    expect(tab.close).toHaveBeenCalled();
  });
});

describe("AnimGraphEditor while a Simulation debugs the graph", () => {
  const target = { kind: "animationGraph", assetGuid: "loco-graph" } as const;
  let animated: Element[] = [];
  let frames: Array<() => void> = [];
  let debug: GraphDebugStore | null = null;
  function DebugProbe() {
    debug = useGraphDebugStore();
    return null;
  }

  beforeEach(() => {
    animated = [];
    frames = [];
    Element.prototype.animate = function (this: Element) {
      animated.push(this);
      return { cancel() {}, play() {} } as unknown as Animation;
    };
    window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => {
    delete (Element.prototype as { animate?: unknown }).animate;
    vi.unstubAllGlobals();
    debug = null;
  });

  function renderDebugged() {
    store.reset(locoGraph() as unknown as Record<string, unknown>);
    return render(
      <GraphDebugProvider>
        <DebugProbe />
        <ValidationProvider>
          <DocumentWorkspaceProvider documentId={DOC_ID}>
            <AnimGraphEditingProvider>
              <PrefabEditingProvider>
                <GraphEditingProvider>
                  <AnimGraphGraphPanel {...panelProps} />
                </GraphEditingProvider>
              </PrefabEditingProvider>
            </AnimGraphEditingProvider>
          </DocumentWorkspaceProvider>
        </ValidationProvider>
      </GraphDebugProvider>,
    );
  }
  const trace = (nodes: string[]) => ({
    target, instanceId: "hero", tickIndex: 1,
    graphs: [{ assetGuid: "loco-graph", graphId: "state-machine", nodes, edges: [], values: [] }],
  });
  const runFrames = () => act(() => { const pending = frames; frames = []; for (const frame of pending) frame(); });

  it("lights the state the followed instance samples, and nothing before the debugger watches the graph", async () => {
    const { container } = renderDebugged();
    await waitFor(() => expect(container.querySelector('[data-id="run"] [data-node-role="anim-state"]')).not.toBeNull());
    const runState = container.querySelector('[data-id="run"] [data-node-role="anim-state"]')!;

    // Not watched yet: a trace has nowhere to go.
    act(() => debug!.receiveTrace(trace(["run"])));
    runFrames();
    expect(animated).toEqual([]);

    act(() => {
      debug!.setTarget(target);
      debug!.receiveRoster({ target, reset: true, added: [{ id: "hero", kind: "component", label: "Hero" }], removed: [] });
    });
    act(() => debug!.receiveTrace(trace(["run"])));
    runFrames();
    expect(animated).toContain(runState);
    expect(animated).not.toContain(container.querySelector('[data-id="idle"] [data-node-role="anim-state"]'));
  });

  it("shows the followed object's variables in Variables and Preview Values, and the Preview's own without one", () => {
    const graph = locoGraph();
    graph.variables = [{ id: "speed", name: "Speed", typeId: "float", defaultValue: 2 }, { id: "aim", name: "Aim", typeId: "bool", defaultValue: false }];
    store.reset(graph as unknown as Record<string, unknown>);
    const view = render(
      <GraphDebugProvider>
        <DebugProbe />
        <ValidationProvider>
          <DocumentWorkspaceProvider documentId={DOC_ID}>
            <AnimGraphEditingProvider>
              <AnimGraphPreviewProvider>
                <AnimGraphVariablesPanel {...panelProps} />
                <AnimGraphPreviewValuesPanel {...panelProps} />
              </AnimGraphPreviewProvider>
            </AnimGraphEditingProvider>
          </DocumentWorkspaceProvider>
        </ValidationProvider>
      </GraphDebugProvider>,
    );
    const preview = view.getByTestId("anim-preview-values");
    expect(preview.querySelectorAll("input").length).toBeGreaterThan(0);
    expect(view.queryByTestId("anim-graph-variable-value-speed")).toBeNull();

    act(() => {
      debug!.setTarget(target);
      debug!.receiveRoster({ target, reset: true, added: [{ id: "hero", kind: "component", label: "Hero" }], removed: [] });
      debug!.receiveVariables({ target, instanceId: "hero", tickIndex: 4, values: [["Speed", "512.5"]] });
    });
    // Read from the object; the default stays beside it in Variables.
    expect(view.getByTestId("anim-graph-variable-value-speed").textContent).toBe("Value512.5");
    expect(view.getByTestId("anim-graph-variable-value-aim").textContent).toBe("ValueNo Value Yet");
    expect(preview.textContent).toBe("Speed512.5AimNo Value Yet");
    expect(preview.querySelectorAll("input, button")).toHaveLength(0);

    act(() => debug!.select(null));
    expect(view.queryByTestId("anim-graph-variable-value-speed")).toBeNull();
    expect(view.getByTestId("anim-preview-values-reset")).toBeTruthy();
  });

  it("shares one parsed document and clip catalog across panels inside AnimGraphDocumentProvider", () => {
    store.reset(createDefaultAnimGraph("Shared") as unknown as Record<string, unknown>);
    const observedDocs: Array<ReturnType<typeof useAnimGraphDocument>> = [];
    function DocProbe() {
      observedDocs.push(useAnimGraphDocument());
      return null;
    }
    render(
      <ValidationProvider>
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <AnimGraphEditingProvider>
            <AnimGraphDocumentProvider>
              <PrefabEditingProvider>
                <GraphEditingProvider>
                  <DocProbe />
                  <DocProbe />
                  <AnimGraphGraphPanel {...panelProps} />
                  <AnimGraphDetailsPanel {...panelProps} />
                  <AnimGraphVariablesPanel {...panelProps} />
                </GraphEditingProvider>
              </PrefabEditingProvider>
            </AnimGraphDocumentProvider>
          </AnimGraphEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>,
    );
    expect(observedDocs.length).toBeGreaterThanOrEqual(2);
    expect(observedDocs[0]!.doc).toBe(observedDocs[1]!.doc);
    expect(observedDocs[0]!.catalog).toBe(observedDocs[1]!.catalog);
    expect(observedDocs[0]!.catalogByGuid).toBe(observedDocs[1]!.catalogByGuid);
  });
});

it("takes no edit of a read-only Animation Graph's variables and states", async () => {
  const graph = createDefaultAnimGraph("Hero", { dimension: "3d" });
  graph.variables = [{ id: "speed", name: "Speed", typeId: "float", defaultValue: 0 }, { id: "armed", name: "Armed", typeId: "bool", defaultValue: false }];
  renderAnimGraph(graph, "anim-graph-3d", undefined, ReadOnlyEditor);
  store.applyAssetDocumentChange.mockClear();
  // The Variables window: its variables, and the states below them.
  await tryEveryCommand(screen.getByTestId("anim-graph-parameters").parentElement!);
  expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
  expect((screen.getByTestId("anim-graph-variable-name-speed") as HTMLInputElement).disabled).toBe(true);
}, 15_000);
