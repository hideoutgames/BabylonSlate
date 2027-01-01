import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  WINDOWED_LIST_TOUCH_ROW_HEIGHT,
  WINDOWED_SLICE_OVERSCAN,
} from "@haptic/editor-kit";
import type { Diagnostic } from "@haptic/scripting";
import { animStateGraphPanelId } from "../shell/function-graph-panels";
import { CompilerResultsPanel } from "./compiler-results-panel";

const selectActor = vi.hoisted(() => vi.fn());
const setDiagnostics = vi.hoisted(() => vi.fn());
const setFocusDiagnostic = vi.hoisted(() => vi.fn());
const setActiveDocument = vi.hoisted(() => vi.fn());
const clearFocusedNode = vi.hoisted(() => vi.fn());
const frameActor = vi.hoisted(() => vi.fn());
const openSessionSource = vi.hoisted(() => vi.fn(async () => ({ opened: true })));
const setSceneMode = vi.hoisted(() => vi.fn());
const workspace = vi.hoisted(() => ({ documentId: "scene:assets/Main.scene.hasset", active: "scene:assets/Main.scene.hasset" }));
const pairingWarning: Diagnostic = {
  severity: "warning",
  code: "physics.body_without_collider",
  message: "Rigid Body needs a Collider on the same actor.",
  assetGuid: "assets/Main.scene.hasset",
  graphId: "scene:assets/Main.scene.hasset",
  actorId: "hero",
  componentId: "rb",
  source: "content",
};
const diagnostics = vi.hoisted(() => ({
  current: [] as Diagnostic[],
}));
const scene = vi.hoisted(() => ({ physicsWorld: "3d" as "2d" | "3d" }));
const sceneSelection = vi.hoisted(() => ({ current: [] as string[] }));
// A Model with no simple collision shapes, and one with a shape.
const registry = vi.hoisted(() => ({
  getByGuid: (guid: string) => guid === "hollow" || guid === "solid"
    ? { path: `assets/${guid}.model.hasset`, header: { type: "Model", payload: { simpleColliders: guid === "solid" ? [{ id: "box" }] : [] } } }
    : undefined,
  // A Class that is not open, which Play reported.
  getByPath: (path: string) => path === "assets/Arena.class.hasset"
    ? { guid: "arena", path, header: { type: "Class", name: "Arena" } }
    : /^assets\/(Closed|Restored)\.anim3d\.hasset$/.test(path) ? { path, header: { guid: "closed", type: "AnimationGraph3D", name: path.slice(7, path.indexOf(".")) } } : undefined,
  // Timeline Asset clip names are checked across the project's Scenes.
  list: () => [],
  // No project content root: no project file paths to check.
  listRoots: () => [],
}));
diagnostics.current = [pairingWarning];

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: workspace.documentId }),
  useOptionalDocumentWorkspace: () => ({ documentId: workspace.documentId }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "scene:assets/Main.scene.hasset",
      ref: {
        kind: "scene",
        path: "assets/Main.scene.hasset",
        label: "Main",
      },
      content: {
        name: "Main",
        settings: {
          get physicsWorld() {
            return scene.physicsWorld;
          },
        },
        // The Scene's own script, shown in Script mode.
        script: { nodes: [{ id: "say", type: "debug.log", position: { x: 0, y: 0 }, data: {} }], edges: [], members: [{ id: "stats", name: "Stats", kind: "variable" }] },
        actors: [
          {
            id: "hero",
            components: [{ id: "rb", classId: "RigidBodyComponent" }],
          },
          { id: "statue", components: [{ id: "mesh", classId: "MeshComponent", properties: { collisionMode: "simple", assetGuid: "hollow" } }] },
          { id: "crate", components: [{ id: "mesh", classId: "MeshComponent", properties: { collisionMode: "simple", assetGuid: "solid" } }] },
          // Nonuniform parent scale: a quarter-turned child stays shear-free,
          // a 45 degree child is sheared.
          { id: "arm", parentId: null, components: [], transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] } },
          { id: "wrist", parentId: "arm", components: [], transform: { position: [0, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [1, 1, 1] } },
          { id: "hand", parentId: "arm", components: [], transform: { position: [1, 0, 0], rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], scale: [1, 1, 1] } },
        ],
      },
    },
    {
      id: "scene-layer:assets/Hud.scenelayer.hasset",
      ref: { kind: "scene-layer", path: "assets/Hud.scenelayer.hasset", label: "Hud" },
      content: { name: "Hud", settings: {}, actors: [
        { id: "coin", components: [{ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 20 } } }] },
        { id: "badge", components: [{ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "circle", radius: 20 } } }] },
      ] },
    },
    {
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" },
      // `tick` is on the Event Graph, `inner` in the Jump function's graph.
      content: {
        nodes: [{ id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} }],
        edges: [],
        functionGraphs: { jump: { nodes: [{ id: "inner", type: "debug.log", position: { x: 0, y: 0 }, data: {} }], edges: [] } },
        members: [{ id: "jump", name: "Jump", kind: "function" }],
      },
    },
    {
      id: "anim-graph-3d:assets/Restored.anim3d.hasset",
      ref: { kind: "anim-graph-3d", path: "assets/Restored.anim3d.hasset", label: "Restored" },
      content: null,
    },
    {
      id: "anim-graph-3d:assets/Move.anim3d.hasset",
      ref: { kind: "anim-graph-3d", path: "assets/Move.anim3d.hasset", label: "Move" },
      content: {
        stateMachine: {
          entryStateId: "idle",
          states: [{ id: "idle", name: "Idle" }, { id: "state-1", name: "Run" }],
          transitions: [{ id: "start", fromStateId: "idle", toStateId: "state-1" }],
        },
      },
    },
  ],
  setActiveDocument,
  setSceneMode,
  assetRegistry: registry,
  activeDocumentId: workspace.active,
})));

// The focus is state, as in ValidationProvider; the spy records each request.
vi.mock("../context/validation-context", async () => {
  const { useState } = await import("react");
  return {
    useOptionalValidation: () => ({ problemArrivalsOf: () => 0 }),
    useValidation: () => {
      const [focusDiagnostic, setFocus] = useState<Diagnostic | null>(null);
      return {
        diagnostics: diagnostics.current,
        setDiagnostics,
        focusDiagnostic,
        setFocusDiagnostic: (next: Diagnostic | null, destination?: string) => {
          setFocusDiagnostic(...(destination === undefined ? [next] : [next, destination]));
          setFocus(next);
        },
      };
    },
  };
});

// The Arena Class is not open: its document is read to name its nodes.
const reportLocationSources = vi.hoisted(() => ({
  findAsset: (ref: string) => ref === "assets/Arena.class.hasset" ? { guid: "arena", path: ref, name: "Arena", type: "Class" }
    : /^assets\/(Closed|Restored)\.anim3d\.hasset$/.test(ref) ? { guid: "closed", path: ref, name: ref.slice(7, ref.indexOf(".")), type: "AnimationGraph3D" } : undefined,
  openContent: () => undefined,
  readContent: async (asset: { guid: string }): Promise<Record<string, unknown>> => asset.guid === "closed" ? { stateMachine: {
    entryStateId: "idle",
    states: [{ id: "idle", name: "Idle" }, { id: "run", name: "Run" }],
    transitions: [{ id: "start", fromStateId: "idle", toStateId: "run" }],
  } } : ({ nodes: [{ id: "far", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} }], edges: [] }),
}));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({ clearFocusedNode, openSessionSource, reportLocationSources }),
}));

vi.mock("../context/scene-editing-context", () => ({
  useOptionalSceneEditing: () => ({ selectActor, frameActor, selectedActorIds: sceneSelection.current }),
}));

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

function stubScrollViewportHeight(height: number): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if ((this as HTMLElement).matches?.(VIEWPORT)) {
        return height;
      }
      return descriptor?.get?.call(this) ?? 0;
    },
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, "clientHeight", descriptor);
    }
  };
}

afterEach(() => {
  cleanup();
  selectActor.mockClear();
  setDiagnostics.mockClear();
  setFocusDiagnostic.mockClear();
  setActiveDocument.mockClear();
  clearFocusedNode.mockClear();
  frameActor.mockClear();
  openSessionSource.mockClear();
  setSceneMode.mockClear();
  workspace.documentId = workspace.active = "scene:assets/Main.scene.hasset";
  diagnostics.current = [pairingWarning];
  scene.physicsWorld = "3d";
  sceneSelection.current = [];
});

describe("CompilerResultsPanel", () => {
  it("reveals and copies the complete selected diagnostic while retaining navigation", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.click(screen.getByTestId("compiler-result-row"));
      const details = within(screen.getByRole("region", { name: "Diagnostic Details" }));
      expect(details.getByText(/Rigid Body needs a Collider on the same actor/)).toBeTruthy();
      fireEvent.click(details.getByRole("button", { name: "Copy" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining(pairingWarning.message)));
      expect(selectActor).toHaveBeenCalledWith("hero");
    } finally {
      if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  it("publishes the active scene's pairing and sheared transform warnings", () => {
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const published = setDiagnostics.mock.lastCall![0] as Diagnostic[];
    expect(published.map(({ code, actorId, severity }) => ({ code, actorId, severity }))).toEqual([
      { code: "physics.body_without_collider", actorId: "hero", severity: "warning" },
      { code: "physics.mesh_collision_empty", actorId: "statue", severity: "warning" },
      { code: "scene.sheared_actor_transform", actorId: "hand", severity: "warning" },
    ]);
  });

  it("reports Mesh collision a 2D scene ignores instead of the Model's missing shapes", () => {
    scene.physicsWorld = "2d";
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const published = setDiagnostics.mock.lastCall![0] as Diagnostic[];
    expect(published.filter((entry) => entry.code.startsWith("physics.mesh_")).map(({ code, actorId }) => ({ code, actorId }))).toEqual([
      { code: "physics.mesh_collision_2d", actorId: "statue" },
      { code: "physics.mesh_collision_2d", actorId: "crate" },
    ]);
  });

  it("warns for a 3D shape on a Scene Layer, whose physics is 2D, and for nothing else that pairs there", () => {
    workspace.documentId = workspace.active = "scene-layer:assets/Hud.scenelayer.hasset";
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const published = setDiagnostics.mock.lastCall![0] as Diagnostic[];
    expect(published.map(({ code, actorId }) => ({ code, actorId }))).toEqual([{ code: "physics.collider_other_world", actorId: "coin" }]);
  });

  it("selects the actor when a physics pairing warning is tapped", () => {
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("compiler-result-row"));
    expect(selectActor).toHaveBeenCalledWith("hero");
    expect(setFocusDiagnostic).toHaveBeenCalled();
  });

  const graphDiagnostic: Diagnostic = {
    severity: "error",
    code: "graph.missing_exec",
    message: "Exec pin is not connected.",
    assetGuid: "assets/Hero.class.hasset",
    graphId: "graph:assets/Hero.class.hasset",
    nodeId: "tick",
  };

  it("shows another asset's row on a tap, and opens that asset at its node on Open", async () => {
    // Play reported the Hero Class's error in the Scene's results.
    diagnostics.current = [graphDiagnostic];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("region", { name: "Diagnostic Details" })).toBeTruthy();
    expect(openSessionSource).not.toHaveBeenCalled();
    expect(setActiveDocument).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(openSessionSource).toHaveBeenCalledWith({
      severity: "error",
      code: "graph.missing_exec",
      message: "Exec pin is not connected.",
      assetGuid: "assets/Hero.class.hasset",
      graphId: "graph:assets/Hero.class.hasset",
      nodeId: "tick",
      bodyLine: undefined,
    });
  });

  it("opens a missing-asset row Play reported at the Actor and component that use the asset", () => {
    diagnostics.current = [{
      severity: "error", code: "play.missing_asset",
      message: "2D Rich Text on \"Dialogue\" in Scene Layer \"HUD\" uses an asset that does not exist: X (Text).",
      assetGuid: "hud", graphId: "scene-layer:assets/HUD.hasset", actorId: "dialogue", componentId: "rich",
    }];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("compiler-result-row"), { detail: 2 });
    expect(openSessionSource).toHaveBeenCalledWith(expect.objectContaining({
      code: "play.missing_asset", assetGuid: "hud", graphId: "scene-layer:assets/HUD.hasset", actorId: "dialogue", componentId: "rich",
    }));
    // The Scene open here does not hold that Actor.
    expect(selectActor).not.toHaveBeenCalled();
  });

  it("opens a row that names its asset only in its graph id", () => {
    diagnostics.current = [{ ...graphDiagnostic, assetGuid: "", graphId: "graph:assets/Arena.class.hasset" }];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("compiler-result-row"), { detail: 2 });
    expect(openSessionSource).toHaveBeenCalledWith(expect.objectContaining({ assetGuid: "assets/Arena.class.hasset" }));
  });

  it("names each group by its asset, and a function's by its Class", () => {
    diagnostics.current = [
      { ...graphDiagnostic, graphId: "graph:assets/Arena.class.hasset", assetGuid: "assets/Arena.class.hasset" },
      { ...graphDiagnostic, graphId: "jump", nodeId: "inner" },
      graphDiagnostic,
      { ...graphDiagnostic, graphId: "graph:assets/Gone.class.hasset", assetGuid: "assets/Gone.class.hasset" },
    ];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const panel = within(screen.getByTestId("compiler-results"));
    expect(panel.getByText("Arena Class")).toBeTruthy();
    expect(panel.getByText("Hero › Jump")).toBeTruthy();
    expect(panel.getByText("Hero Class")).toBeTruthy();
    // An asset the project no longer has keeps its id.
    expect(panel.getByText("graph:assets/Gone.class.hasset")).toBeTruthy();
  });

  it("names an Animation Graph's groups by its State Machine, state and transition", () => {
    const move = "anim-graph-3d:assets/Move.anim3d.hasset";
    diagnostics.current = [`${move}:anim`, `${move}:pose-state:state-1`, `${move}:start`].map((graphId) => ({ ...graphDiagnostic, assetGuid: move, graphId }));
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const panel = within(screen.getByTestId("compiler-results"));
    for (const name of ["State Machine", "Run", "Idle to Run"]) expect(panel.getByText(`Move › ${name}`)).toBeTruthy();
  });

  it.each([
    ["a closed Animation Graph's", "Closed"],
    ["the groups of an Animation Graph in a restored tab not shown yet, its", "Restored"],
  ])("names %s groups by the asset, then by its rule once it is read", async (_case, name) => {
    const closed = `assets/${name}.anim3d.hasset`;
    diagnostics.current = [{ ...graphDiagnostic, assetGuid: closed, graphId: `anim-graph-3d:${closed}:start` }];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const panel = within(screen.getByTestId("compiler-results"));
    expect(panel.getByText(`${name} 3D Animation Graph`)).toBeTruthy();
    expect(await panel.findByText(`${name} › Idle to Run`)).toBeTruthy();
  });

  it("names a row's location by its document, node and pin display names, and copies it in that form", async () => {
    diagnostics.current = [
      { ...graphDiagnostic, code: "type.mismatch", pinId: "deltaSeconds" },
      { ...graphDiagnostic, graphId: "jump", nodeId: "inner" },
      { ...pairingWarning, actorId: undefined, componentId: undefined, code: "pin.missing_input", nodeId: "say" },
      // A node its graph no longer has: the asset's name alone. A closed asset's node, once it is read.
      { ...graphDiagnostic, nodeId: "deleted" },
      { ...graphDiagnostic, graphId: "graph:assets/Arena.class.hasset", assetGuid: "assets/Arena.class.hasset", nodeId: "far" },
    ];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(screen.getAllByTestId("compiler-result-row")[4]!.textContent).toMatch(/Arena › Event Tick$/));
    const locations = screen.getAllByTestId("compiler-result-row").map((row) => row.textContent);
    // Rows are grouped by graph: the Event Graph's, the Jump function's, the Scene's script, then Arena's.
    expect(locations).toEqual([
      expect.stringMatching(/type\.mismatch Hero › Event Tick › Delta Seconds$/),
      expect.stringMatching(/graph\.missing_exec Hero$/),
      expect.stringMatching(/graph\.missing_exec Hero › Log$/),
      expect.stringMatching(/pin\.missing_input Main › Log$/),
      expect.stringMatching(/graph\.missing_exec Arena › Event Tick$/),
    ]);
    expect(locations.join("\n")).not.toMatch(/tick|inner|deleted|far|undefined/);
    fireEvent.click(screen.getAllByTestId("compiler-result-row")[0]!);
    const details = within(screen.getByRole("region", { name: "Diagnostic Details" }));
    expect(details.getByText(/Hero › Event Tick › Delta Seconds/)).toBeTruthy();
    expect(details.queryByText(/Node: |Pin: /)).toBeNull();
  });

  it("stops looking a row's missing asset up when a read adds nothing", async () => {
    const findAsset = vi.spyOn(reportLocationSources, "findAsset");
    try {
      diagnostics.current = [
        { severity: "error", code: "x", message: "Gone", assetGuid: "assets/Gone.class.hasset", graphId: "graph:assets/Gone.class.hasset", nodeId: "tick" },
        { severity: "error", code: "x", message: "Far", assetGuid: "assets/Arena.class.hasset", graphId: "graph:assets/Arena.class.hasset", nodeId: "far" },
      ];
      render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
      // The asset that is still there gets its node's name.
      await waitFor(() => expect(screen.getByText(/Tick/)).toBeTruthy());
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Both assets once, then the missing one again when the other's content arrives: a miss is not stored.
      expect(findAsset.mock.calls.map(([ref]) => ref)).toEqual(["assets/Gone.class.hasset", "assets/Arena.class.hasset", "assets/Gone.class.hasset"]);
    } finally {
      findAsset.mockRestore();
    }
  });

  it("keeps the rows Play reported for other assets and the Scene's script when its checks run again", () => {
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const update = setDiagnostics.mock.lastCall![1] as { replaces: (d: Diagnostic) => boolean };
    expect(update.replaces(pairingWarning)).toBe(true);
    expect(update.replaces(graphDiagnostic)).toBe(false);
    // The Scene's own rows of another check: a node of its script, a variable of it, and an asset only Play misses.
    const row = { ...pairingWarning, source: undefined, actorId: undefined, componentId: undefined };
    expect(update.replaces({ ...row, nodeId: "say" })).toBe(false);
    expect(update.replaces(row)).toBe(false);
    expect(update.replaces({ ...pairingWarning, source: "play" })).toBe(false);
  });

  it("switches the Scene to Script mode to open a variable its script declares", () => {
    diagnostics.current = [{ ...pairingWarning, actorId: undefined, componentId: undefined, code: "struct.missing", memberId: "stats" }];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    expect(setSceneMode).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(setSceneMode).toHaveBeenCalledWith("scene:assets/Main.scene.hasset", "script");
  });

  it("switches the Scene to Script mode to open a node of its script", async () => {
    diagnostics.current = [{ ...pairingWarning, actorId: undefined, componentId: undefined, code: "pin.missing_input", nodeId: "say" }];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    expect(setSceneMode).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(setSceneMode).toHaveBeenCalledWith("scene:assets/Main.scene.hasset", "script");
    // Its script graph frames the node once it shows: the focus is set again.
    await waitFor(() => expect(setFocusDiagnostic).toHaveBeenLastCalledWith(expect.objectContaining({ nodeId: "say" })));
  });

  it("frames the node again when the focused row is chosen again", async () => {
    workspace.documentId = graphDiagnostic.graphId;
    diagnostics.current = [graphDiagnostic];
    render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row);
    expect(row.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(row);
    // The graph frames when its focus changes: cleared, then focused again.
    await waitFor(() => expect(setFocusDiagnostic.mock.calls).toEqual([
      [graphDiagnostic],
      [null],
      [graphDiagnostic],
    ]));
    expect(screen.getByTestId("compiler-result-row").getAttribute("aria-pressed")).toBe("true");
  });

  /** The Compiler Results panel in `results`, beside the windows `panels` holds by id. */
  function dockProps(panels: Record<string, { group: string; visible: boolean }>, maximized = false) {
    const setActive = vi.fn();
    const containerApi = {
      getPanel: (id: string) => {
        const panel = panels[id];
        return panel
          ? { id, group: { id: panel.group }, api: { isVisible: panel.visible, title: "Jump", setActive: () => setActive(id), setTitle: vi.fn() } }
          : undefined;
      },
      hasMaximizedGroup: () => maximized,
      panels: [],
      addPanel: vi.fn(),
    };
    const props = { api: { group: { id: "results" } }, containerApi } as unknown as IDockviewPanelProps;
    return { props, setActive };
  }

  it("leaves a graph tabbed with the results behind on a choice, and brings it forward on Open", async () => {
    workspace.documentId = graphDiagnostic.graphId;
    diagnostics.current = [graphDiagnostic];
    const { props, setActive } = dockProps({ graph: { group: "results", visible: false } });
    render(<CompilerResultsPanel {...props} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    expect(setActive).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(setActive.mock.calls).toEqual([["graph"]]);
    await waitFor(() => expect(setFocusDiagnostic).toHaveBeenLastCalledWith(graphDiagnostic));
  });

  it("brings a function's graph tab forward each time its row is chosen", () => {
    workspace.documentId = graphDiagnostic.graphId;
    const inFunction: Diagnostic = { ...graphDiagnostic, nodeId: "inner" };
    diagnostics.current = [inFunction];
    // The user went back to the Event Graph after the first choice.
    const { props, setActive } = dockProps({
      graph: { group: "main", visible: true },
      "function-graph:jump": { group: "main", visible: false },
    });
    render(<CompilerResultsPanel {...props} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    fireEvent.click(row, { detail: 0 });
    expect(setActive.mock.calls).toEqual([["function-graph:jump"], ["function-graph:jump"]]);
  });

  it("brings the state graph or the State Machine that holds an Animation Graph's row forward", () => {
    const move = workspace.documentId = "anim-graph-3d:assets/Move.anim3d.hasset";
    const row = (graphId: string) => ({ ...graphDiagnostic, assetGuid: move, graphId, nodeId: "player" });
    const shown = (graphId: string) => {
      diagnostics.current = [row(graphId)];
      const { props, setActive } = dockProps({
        "anim-graph-graph": { group: "main", visible: false }, [animStateGraphPanelId("state-1")]: { group: "main", visible: false },
      });
      render(<CompilerResultsPanel {...props} />);
      fireEvent.click(screen.getByTestId("compiler-result-row"), { detail: 0 });
      cleanup();
      return setActive.mock.calls;
    };
    expect(shown(`${move}:pose-state:state-1`)).toEqual([[animStateGraphPanelId("state-1")]]);
    // A rule opens in the State Machine's window.
    expect(shown(`${move}:start`)).toEqual([["anim-graph-graph"]]);
  });

  it("frames an Actor's row in the viewport only on Open", async () => {
    const { props, setActive } = dockProps({ viewport: { group: "main", visible: true } });
    render(<CompilerResultsPanel {...props} />);
    const row = screen.getByTestId("compiler-result-row");
    fireEvent.click(row, { detail: 0 });
    await waitFor(() => expect(setFocusDiagnostic).toHaveBeenCalled());
    expect(frameActor).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    await waitFor(() => expect(frameActor).toHaveBeenCalledWith("hero"));
    expect(setActive.mock.calls).toEqual([["viewport"]]);
  });

  it("unselects an Actor row once the user selects another Actor", () => {
    const view = render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("compiler-result-row"));
    sceneSelection.current = ["hero"];
    view.rerender(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("compiler-result-row").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("region", { name: "Diagnostic Details" })).not.toBeNull();

    sceneSelection.current = ["statue"];
    view.rerender(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
    expect(setFocusDiagnostic).toHaveBeenLastCalledWith(null);
    expect(screen.getByTestId("compiler-result-row").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("region", { name: "Diagnostic Details" })).toBeNull();
  });

  it("windows a large diagnostic set to the viewport plus overscan", () => {
    diagnostics.current = Array.from({ length: 200 }, (_, i) => ({
      severity: "error" as const,
      code: `graph.error.${i}`,
      message: `Diagnostic ${i}`,
      assetGuid: "assets/Mannequin.class.hasset",
      graphId: "class:assets/Mannequin.class.hasset",
      nodeId: `n${i}`,
    }));
    const restore = stubScrollViewportHeight(440);
    try {
      render(<CompilerResultsPanel {...({} as IDockviewPanelProps)} />);
      const mounted = screen.getAllByTestId("compiler-result-row");
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThan(40);
      expect(mounted.length).toBeLessThanOrEqual(
        Math.ceil(440 / WINDOWED_LIST_TOUCH_ROW_HEIGHT) +
          WINDOWED_SLICE_OVERSCAN * 2,
      );
      expect(screen.queryByText(/Diagnostic 0/)).toBeTruthy();
      expect(screen.queryByText(/Diagnostic 199/)).toBeNull();
    } finally {
      restore();
    }
  });
});
