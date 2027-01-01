import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  addDecorator,
  createDefaultBehaviourTree,
  validateBehaviourTree,
  type BehaviourTreeDocument,
} from "@haptic/behaviour-tree";
import { BT_DEBUG_GRAPH_ID } from "@haptic/bridge";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { BehaviourTreeDocumentProvider } from "../context/behaviour-tree-document-context";
import { BehaviourTreeEditingProvider } from "../context/behaviour-tree-editing-context";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { compileOpenGraphs } from "../testing/compile-open-graphs";
import { GraphDebugProvider, useGraphDebugStore } from "../context/graph-debug-context";
import { BreakpointStoreProvider } from "../context/breakpoints-context";
import { BreakpointStore } from "../services/breakpoint-store";
import type { GraphDebugStore } from "../services/graph-debug-store";
import {
  BehaviourTreeBlackboardPanel,
  BehaviourTreeCompilerResultsPanel,
  BehaviourTreeDetailsPanel,
  BehaviourTreeGraphPanel,
} from "./behaviour-tree-editor";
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

/** The graph context values the tree nodes have seen, and the last one. */
const graphContext = vi.hoisted(() => ({
  seen: new Set<unknown>(),
  last: undefined as unknown,
}));

vi.mock("@haptic/graph-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/graph-ui")>();
  const { createElement } = await import("react");
  const ProbedTreeNode = (props: ComponentProps<typeof actual.TreeNode>) => {
    const value = actual.useGraphEditorContext();
    graphContext.seen.add(value);
    graphContext.last = value;
    return createElement(actual.TreeNode, props);
  };
  return { ...actual, treeNodeTypes: { ...actual.treeNodeTypes, "bt.node": ProbedTreeNode } };
});

vi.mock("@haptic/behaviour-tree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/behaviour-tree")>();
  return { ...actual, validateBehaviourTree: vi.fn(actual.validateBehaviourTree) };
});

const DOC_ID = "behaviour-tree:assets/Patrol.bt.hasset";
const BB_ID = "blackboard:assets/Guard.blackboard.hasset";
const BB_PATH = "assets/Guard.blackboard.hasset";
const openDocument = vi.hoisted(() => vi.fn());
const loadAssetDocument = vi.hoisted(() => vi.fn());

/** Classes of the project beside the ones every test has. */
const moreClasses = vi.hoisted(() => ({ list: [] as Array<{ path: string; header: { guid: string; name: string; type: string; parentClass: string; payload: object } }> }));

/** The document tab the host reports as active; a panel is on screen only for its own document. */
const tabs = vi.hoisted(() => ({ active: null as string | null }));

const defaultBlackboard = vi.hoisted(() => ({
  name: "Guard",
  keys: [
    { name: "alert", type: { kind: "bool" } },
    { name: "hp", type: { kind: "float" } },
    { name: "team", type: { kind: "enumRef", guid: "team-1" } },
  ],
}));

const store = vi.hoisted(() => {
  let content: Record<string, unknown> = {};
  let blackboard: Record<string, unknown> = { ...defaultBlackboard };
  const listeners = new Set<() => void>();
  return {
    applyAssetDocumentChange: vi.fn(
      async (id: string, next: Record<string, unknown>) => {
        if (id === DOC_ID) content = next;
        else if (id === BB_ID) blackboard = next;
        listeners.forEach((listener) => listener());
        return true;
      },
    ),
    getSnapshot: () => content,
    getBlackboard: () => blackboard,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: (next: Record<string, unknown>) => {
      content = next;
      blackboard = { ...defaultBlackboard };
      listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("../context/document-context", async () => {
  const { useSyncExternalStore } = await import("react");
  return (await import("../testing/document-context-mock")).documentContextMock(() => {
    const content = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const blackboard = useSyncExternalStore(store.subscribe, store.getBlackboard);
    return {
      activeDocumentId: tabs.active,
      openDocuments: [
        {
          id: DOC_ID,
          ref: { kind: "behaviour-tree", path: "assets/Patrol.bt.hasset" },
          content,
        },
        {
          id: BB_ID,
          ref: { kind: "blackboard", path: BB_PATH },
          content: blackboard,
        },
      ],
      applyAssetDocumentChange: store.applyAssetDocumentChange,
      openDocument,
      loadAssetDocument,
      assetRegistry: {
        list: () => [
          ...moreClasses.list,
          {
            header: {
              guid: "class-1",
              name: "BTTask_Custom",
              type: "Class",
              payload: {},
              parentClass: "BTTask",
            },
            path: "assets/BTTask_Custom.class.hasset",
          },
          {
            header: {
              guid: "class-2",
              name: "BTDecorator_Alert",
              type: "Class",
              payload: {},
              parentClass: "BTDecorator",
            },
            path: "assets/BTDecorator_Alert.class.hasset",
          },
          {
            header: {
              guid: "class-3",
              name: "MyBrain",
              type: "Class",
              payload: {},
              parentClass: "BTComposite",
            },
            path: "assets/MyBrain.class.hasset",
          },
          {
            header: {
              guid: "bb-1",
              name: "Guard",
              type: "Blackboard",
              parentClass: null,
            },
            path: BB_PATH,
          },
          {
            header: {
              guid: "audio-1",
              name: "Jump",
              type: "Audio",
              parentClass: null,
            },
            path: "assets/jump.hasset",
          },
          {
            header: {
              guid: "anim-walk",
              name: "Walk",
              type: "Animation",
              parentClass: null,
              payload: { clipName: "Walk", durationMs: 200 },
            },
            path: "assets/walk.anim3d.hasset",
          },
          {
            header: {
              guid: "mood",
              name: "Mood",
              type: "Enum",
              parentClass: null,
              payload: { members: [{ id: "calm", name: "Calm", value: 0 }, { id: "angry", name: "Angry", value: 1 }] },
            },
            path: "assets/Mood.enum.hasset",
          },
          {
            header: {
              guid: "stats",
              name: "Stats",
              type: "Structure",
              parentClass: null,
              payload: { fields: [{ id: "f-speed", name: "Speed", typeId: "float", defaultValue: 4 }] },
            },
            path: "assets/Stats.structure.hasset",
          },
          {
            header: {
              guid: "sprite-run",
              name: "Run",
              type: "SpriteAnimation",
              parentClass: null,
            },
            path: "assets/run.spriteanim.hasset",
          },
        ],
        getByPath: (path: string) =>
          path === "assets/Patrol.bt.hasset"
            ? { header: { guid: "tree-1", name: "Patrol", type: "BehaviourTree" }, path }
            : undefined,
        getByGuid: (guid: string) =>
          guid === "bb-1"
            ? {
                header: { guid: "bb-1", name: "Guard", type: "Blackboard" },
                path: BB_PATH,
              }
            : guid === "bb-scout" || guid === "bb-missing"
              ? {
                  header: { guid, name: guid, type: "Blackboard" },
                  path: `assets/${guid}.blackboard.hasset`,
                }
            : guid === "audio-1"
              ? {
                  header: { guid: "audio-1", name: "Jump", type: "Audio" },
                  path: "assets/jump.hasset",
                }
              : guid === "anim-walk"
                ? {
                    header: {
                      guid: "anim-walk",
                      name: "Walk",
                      type: "Animation",
                      payload: { clipName: "Walk", durationMs: 200 },
                    },
                    path: "assets/walk.anim3d.hasset",
                  }
                : guid === "sprite-run"
                  ? {
                      header: {
                        guid: "sprite-run",
                        name: "Run",
                        type: "SpriteAnimation",
                      },
                      path: "assets/run.spriteanim.hasset",
                    }
              : guid === "class-1"
              ? {
                  header: {
                    guid: "class-1",
                    name: "BTTask_Custom",
                    type: "Class",
                    payload: {},
                    parentClass: "BTTask",
                  },
                  path: "assets/BTTask_Custom.class.hasset",
                }
              : undefined,
      },
    };
  });
});

const livePlay = vi.hoisted(() => ({ playing: false }));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({
    playing: livePlay.playing,
    focusedNodeId: null,
  }),
}));

afterEach(() => {
  cleanup();
  openDocument.mockClear();
  loadAssetDocument.mockClear();
});

beforeEach(() => {
  graphContext.seen.clear();
  graphContext.last = undefined;
  tabs.active = DOC_ID;
  livePlay.playing = false;
  moreClasses.list = [];
  debug.store = null;
  store.applyAssetDocumentChange.mockClear();
  loadAssetDocument.mockResolvedValue(defaultBlackboard);
  store.reset(
    createDefaultBehaviourTree() as unknown as Record<string, unknown>,
  );
});

const panelProps = {} as IDockviewPanelProps;

/** The graph debugger store the panels read, as the Simulation's overlay feeds it. */
const debug = { store: null as GraphDebugStore | null };
function DebugProbe() {
  debug.store = useGraphDebugStore();
  return null;
}

function renderTree(payload: BehaviourTreeDocument = createDefaultBehaviourTree()) {
  store.reset(payload as unknown as Record<string, unknown>);
  return render(<TreePanels />);
}

function TreePanels() {
  return (
    <GraphDebugProvider>
      <DebugProbe />
      <ValidationProvider scopeKey={DOC_ID}>
        <ValidationProbe />
        <DocumentWorkspaceProvider documentId={DOC_ID}>
          <BehaviourTreeEditingProvider>
            <BehaviourTreeDocumentProvider>
              <BehaviourTreeGraphPanel {...panelProps} />
              <BehaviourTreeDetailsPanel {...panelProps} />
              <BehaviourTreeBlackboardPanel {...panelProps} />
              <BehaviourTreeCompilerResultsPanel {...panelProps} />
            </BehaviourTreeDocumentProvider>
          </BehaviourTreeEditingProvider>
        </DocumentWorkspaceProvider>
      </ValidationProvider>
    </GraphDebugProvider>
  );
}

let validation!: ReturnType<typeof useValidation>;
function ValidationProbe() {
  validation = useValidation();
  return null;
}

/** Compiles the open tree as the toolbar does. */
const compileTree = () => {
  const assets = [{ path: "assets/Patrol.bt.hasset", header: { guid: "tree-1", name: "Patrol", type: "BehaviourTree" } }];
  return compileOpenGraphs(validation, [{ id: DOC_ID, ref: { kind: "behaviour-tree", path: "assets/Patrol.bt.hasset" }, content: store.getSnapshot() }],
    { registry: { list: () => assets, getByPath: () => assets[0] } });
};

function lastCommit(): BehaviourTreeDocument {
  const calls = store.applyAssetDocumentChange.mock.calls.filter(
    (call) => call[0] === DOC_ID,
  );
  return calls[calls.length - 1]![1] as unknown as BehaviourTreeDocument;
}

function treeWithWait(): BehaviourTreeDocument {
  const doc = createDefaultBehaviourTree();
  doc.blackboardGuid = "bb-1";
  const task = doc.nodes.find((node) => node.id === "task")!;
  task.classId = "bt.task.wait";
  task.properties = { durationMs: 500 };
  return doc;
}

function treeWithSetBlackboard(
  key: string,
  value: unknown = true,
): BehaviourTreeDocument {
  const doc = createDefaultBehaviourTree();
  doc.blackboardGuid = "bb-1";
  const task = doc.nodes.find((node) => node.id === "task")!;
  task.classId = "bt.task.setBlackboard";
  task.properties = { key, value };
  return doc;
}

describe("a Behaviour Tree's errors beside Play's", () => {
  it("clears a key error from Play's results only once its closed Blackboard has loaded", async () => {
    let load!: (blackboard: unknown) => void;
    loadAssetDocument.mockReturnValue(new Promise((resolve) => { load = resolve; }));
    const doc = treeWithSetBlackboard("gone");
    doc.blackboardGuid = "bb-scout";
    store.reset(doc as unknown as Record<string, unknown>);
    let shown!: ReturnType<typeof useValidation>;
    function Probe() { shown = useValidation(); return null; }
    const view = (scopeKey: string) => {
      tabs.active = scopeKey;
      return (
        <ValidationProvider scopeKey={scopeKey} retainScopeKeys={["scene", DOC_ID]}>
          <Probe />
          <DocumentWorkspaceProvider documentId={DOC_ID}>
            <BehaviourTreeEditingProvider><BehaviourTreeDocumentProvider>{null}</BehaviourTreeDocumentProvider></BehaviourTreeEditingProvider>
          </DocumentWorkspaceProvider>
        </ValidationProvider>
      );
    };
    const played = validateBehaviourTree(doc, { assetGuid: "assets/Patrol.bt.hasset", graphId: DOC_ID, blackboardKeyEntries: [{ name: "hp", type: { kind: "float" } }] })
      .filter((row) => row.severity === "error");
    expect(played).toHaveLength(1);
    const { rerender } = render(view("scene"));
    act(() => shown.setDiagnostics(played));
    rerender(view(DOC_ID));
    expect(shown.openErrors.map(({ scopeKey }) => scopeKey)).toEqual(["scene"]);
    await act(async () => load({ name: "Scout", keys: [{ name: "gone", type: { kind: "bool" } }] }));
    expect(shown.openErrors).toEqual([]);
  });
});

function treeWithMisorderedSiblings(): BehaviourTreeDocument {
  const doc = createDefaultBehaviourTree();
  doc.nodes.push({
    id: "wait",
    kind: "task",
    classId: "bt.task.wait",
    children: [],
    decorators: [],
    services: [],
    properties: { durationMs: 100 },
  });
  const sequence = doc.nodes.find((node) => node.id === "sequence")!;
  sequence.children = ["task", "wait"];
  doc.editorPositions = {
    root: { x: 0, y: 0 },
    sequence: { x: 0, y: 180 },
    task: { x: 400, y: 360 },
    wait: { x: 0, y: 360 },
  };
  return doc;
}

// jsdom measures nothing: nodes get a size, so React Flow finds the pins and draws the wires.
class SizedObserver implements ResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element): void {
    this.callback([{ target, contentRect: { width: 180, height: 80 } } as ResizeObserverEntry], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

describe("BehaviourTreeEditor", () => {
  it("leaves the graph context and validation alone when only the selection changes", async () => {
    renderTree(treeWithWait());
    await waitFor(() => expect(graphContext.last).toBeDefined());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const context = graphContext.last;
    const validations = vi.mocked(validateBehaviourTree).mock.calls.length;
    graphContext.seen.clear();

    fireEvent.click(screen.getByTestId("bt-node-task"));
    await waitFor(() => expect(screen.getByTestId("property-durationMs")).toBeTruthy());

    // A new context value re-renders every node, so selecting one node must not make one.
    expect([...graphContext.seen].every((seen) => seen === context)).toBe(true);
    expect(vi.mocked(validateBehaviourTree).mock.calls.length).toBe(validations);

    // The menu and canvas callbacks still act on the tree as it is now.
    fireEvent.contextMenu(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByTestId("bt-menu-wrap"));
    expect(lastCommit().nodes.find((node) => node.id === "sequence")?.children[0]).not.toBe("task");
  });

  describe("while a Simulation follows an instance of the tree", () => {
    const target = { kind: "behaviourTree", assetGuid: "tree-1" } as const;
    const btState = (instanceId: string, patch: Record<string, unknown>) => ({
      instanceId, btNodeId: null, lastResults: {}, stack: [], blackboard: {}, ...patch,
    });
    function follow(...instances: string[]) {
      act(() => {
        debug.store!.setTarget(target);
        debug.store!.receiveRoster({
          target, reset: true, removed: [],
          added: instances.map((id) => ({ id, kind: "component" as const, label: id })),
        });
      });
    }

    it("shows the followed instance's node status and Blackboard, and clears them when the follow ends", async () => {
      livePlay.playing = true;
      const view = renderTree(treeWithWait());
      const task = () => view.container.querySelector('[data-id="task"] [data-bt-state]');
      expect(task()?.getAttribute("data-bt-state")).toBe("idle");
      follow("guard");

      act(() => debug.store!.receiveBtState(btState("guard", {
        btNodeId: "task", blackboard: { hp: 3, goal: { x: 1.5, y: 0, z: -20 }, target: { guid: "a1", classId: "Hero" } }, stack: [{ nodeId: "sequence" }],
      })));
      await waitFor(() => expect(task()?.getAttribute("data-bt-state")).toBe("running"));
      expect(screen.getByTestId("bt-blackboard-watch").textContent).toContain("hp: 3");
      // A vector shows its numbers and an object its class.
      expect(screen.getByTestId("bt-blackboard-watch").textContent).toMatch(/goal: \{x: 1\.5\d*, y: 0\.?0*, z: -20\.?0*\}target: Hero\(a1\)/);

      act(() => debug.store!.receiveBtState(btState("guard", { lastResults: { task: "success" }, blackboard: { hp: 2 } })));
      await waitFor(() => expect(task()?.getAttribute("data-bt-state")).toBe("success"));
      expect(screen.getByTestId("bt-blackboard-watch").textContent).toContain("hp: 2");

      act(() => debug.store!.setTarget(null));
      await waitFor(() => expect(task()?.getAttribute("data-bt-state")).toBe("idle"));
      expect(screen.queryByTestId("bt-blackboard-watch")).toBeNull();
    });

    it("explains a node's status in a tip only while a Simulation debugs the tree", async () => {
      livePlay.playing = true;
      renderTree(treeWithWait());
      const hover = () => fireEvent.pointerOver(screen.getByTestId("bt-node-task"));
      hover();
      expect(screen.queryByTestId("graph-node-status-tip")).toBeNull();

      follow("guard");
      hover();
      expect(screen.getByTestId("graph-node-status-tip").textContent).toBe("No status yet");
      act(() => debug.store!.receiveBtState(btState("guard", { btNodeId: "task", stack: [{ nodeId: "task" }] })));
      await waitFor(() => expect(screen.getByTestId("graph-node-status-tip").textContent).toBe("Running"));
    });

    it("shows nothing of another instance than the followed one", async () => {
      livePlay.playing = true;
      const view = renderTree(treeWithWait());
      follow("guard", "scout");
      act(() => debug.store!.receiveBtState(btState("scout", { btNodeId: "task", blackboard: { hp: 9 } })));
      expect(view.container.querySelector('[data-id="task"] [data-bt-state]')?.getAttribute("data-bt-state")).toBe("idle");
      expect(screen.queryByTestId("bt-blackboard-watch")).toBeNull();

      act(() => debug.store!.select("scout"));
      act(() => debug.store!.receiveBtState(btState("scout", { btNodeId: "task", blackboard: { hp: 9 } })));
      await waitFor(() => expect(view.container.querySelector('[data-id="task"] [data-bt-state]')?.getAttribute("data-bt-state")).toBe("running"));
      expect(screen.getByTestId("bt-blackboard-watch").textContent).toContain("hp: 9");
    });

    it("leaves the graph context alone as the tree runs, so no node renders for a status change it does not show", async () => {
      livePlay.playing = true;
      renderTree(treeWithWait());
      await waitFor(() => expect(graphContext.last).toBeDefined());
      follow("guard");
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      const context = graphContext.last;
      graphContext.seen.clear();
      for (let tick = 0; tick < 5; tick++) {
        act(() => debug.store!.receiveBtState(btState("guard", {
          btNodeId: "task", lastResults: { task: tick % 2 ? "running" : "success" }, stack: [{ nodeId: "task" }],
        })));
      }
      expect([...graphContext.seen].every((seen) => seen === context)).toBe(true);
    });
  });

  it("adds Move to Blackboard Key and offers only spatial linked keys", async () => {
    const doc = treeWithWait();
    renderTree(doc);
    await act(() => store.applyAssetDocumentChange(BB_ID, {
      name: "Guard",
      keys: [
        ...defaultBlackboard.keys,
        { name: "position", type: { kind: "vec3" } },
        { name: "position2d", type: { kind: "vec2" } },
        { name: "target", type: { kind: "objectRef", classId: "Object" } },
        { name: "actor", type: { kind: "objectRef", classId: "Actor" } },
      ],
    }));
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Move to" } });
    fireEvent.click(await screen.findByTestId("node-palette-item-bt.task.moveToBlackboardKey"));
    await waitFor(() => expect(screen.queryByTestId("node-palette")).toBeNull());
    const added = lastCommit().nodes.find((node) => node.classId === "bt.task.moveToBlackboardKey")!;
    expect(added).toBeDefined();
    fireEvent.click(screen.getByTestId(`bt-node-${added.id}`));
    fireEvent.click(screen.getByTestId("property-key"));
    expect(await screen.findByRole("option", { name: "position2d" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "alert" })).toBeNull();
    expect(screen.queryByRole("option", { name: "hp" })).toBeNull();
    expect(screen.getByRole("option", { name: "actor" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "target" })).toBeTruthy();
    const option = screen.getByRole("option", { name: "position" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await waitFor(() => {
      expect(lastCommit().nodes.find((node) => node.id === added.id)?.properties).toEqual({
        key: "position",
        acceptRadius: 50,
      });
    });
  });

  it("gives a node the new Class's settings, keeping those both Classes have, as one change", async () => {
    const doc = treeWithWait();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.moveTo";
    task.properties = { destination: { x: 1, y: 2, z: 3 }, acceptRadius: 120 };
    task.decorators = [{ id: "gate", classId: "bt.decorator.compareBlackboardValue", abortMode: "self", properties: { key: "hp", op: "gt", value: 3 } }];
    renderTree(doc);
    const pick = async (testId: string, name: string) => {
      fireEvent.click(screen.getByTestId(testId));
      const option = await screen.findByRole("option", { name });
      fireEvent.pointerDown(option);
      fireEvent.click(option);
    };
    const current = () => lastCommit().nodes.find((node) => node.id === "task")!;
    fireEvent.click(screen.getByTestId("bt-node-task"));
    store.applyAssetDocumentChange.mockClear();
    await pick("property-classId", "Move to Blackboard Key");
    await waitFor(() => expect(current().properties).toEqual({ key: "", acceptRadius: 120 }));
    expect(store.applyAssetDocumentChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("bt-decorator-gate"));
    await pick("property-attachmentClass", "Blackboard Is Set");
    await waitFor(() => expect(current().decorators[0]).toMatchObject({ classId: "bt.decorator.blackboardIsSet", abortMode: "self", properties: { key: "hp" } }));
    expect(current().decorators[0]!.properties).toEqual({ key: "hp" });
  });

  it("keeps Move to Blackboard Key as a None-only selector when no compatible keys exist", () => {
    const doc = treeWithWait();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.moveToBlackboardKey";
    task.properties = { key: "", acceptRadius: 0.5 };
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    const picker = screen.getByTestId("property-key");
    expect(picker.tagName).not.toBe("INPUT");
    fireEvent.click(picker);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["None"]);
  });

  it("renders the default selector/sequence/succeed tree with Format in the toolbar", () => {
    renderTree(createDefaultBehaviourTree("Patrol"));
    expect(screen.getByTestId("behaviour-tree-editor")).toBeTruthy();
    expect(screen.getByTestId("bt-node-root")).toBeTruthy();
    expect(screen.getByTestId("graph-format")).toHaveProperty("disabled", false);
    expect(screen.queryByTestId("graph-break-links")).toBeNull();
    expect(screen.queryByTestId("graph-copy")).toBeNull();
    expect(screen.queryByTestId("graph-paste")).toBeNull();
  });

  it("formats the tree top-down in one change without changing the order it runs in", async () => {
    const doc = treeWithMisorderedSiblings();
    renderTree(doc);
    const commits = () => store.applyAssetDocumentChange.mock.calls.filter((call) => call[0] === DOC_ID).length;
    const before = commits();
    fireEvent.click(screen.getByTestId("graph-format"));
    await waitFor(() => expect(commits()).toBe(before + 1));
    const next = lastCommit();
    expect(next.nodes.map((node) => [node.id, node.children])).toEqual(doc.nodes.map((node) => [node.id, node.children]));
    const positions = next.editorPositions!;
    // The root stays; Wait runs second, so it lands right of Succeed, both one level below their Sequence.
    expect(positions.root).toEqual({ x: 0, y: 0 });
    expect(positions.wait!.x).toBeGreaterThan(positions.task!.x);
    expect(positions.wait!.y).toBe(positions.task!.y);
    expect(positions.task!.y).toBeGreaterThan(positions.sequence!.y);
    expect(positions.sequence!.y).toBeGreaterThan(positions.root!.y);

    // A second Format finds everything in place and commits nothing.
    fireEvent.click(screen.getByTestId("graph-format"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(commits()).toBe(before + 1);
  });

  it("links a Blackboard asset from the Blackboard dock", async () => {
    renderTree();
    fireEvent.click(
      within(screen.getByTestId("behaviour-tree-blackboard")).getByTestId(
        "property-blackboard",
      ),
    );
    fireEvent.click(await screen.findByTestId("search-item-bb-1"));
    expect(lastCommit().blackboardGuid).toBe("bb-1");
  });

  it("lists linked blackboard keys and types without the full editor", () => {
    renderTree(treeWithWait());
    expect(screen.queryByTestId("blackboard-editor")).toBeNull();
    expect(screen.queryByTestId("blackboard-add-key")).toBeNull();
    const alert = screen.getByTestId("bt-blackboard-key-alert");
    expect(alert.textContent).toMatch(/Alert/i);
    expect(alert.textContent).toMatch(/Bool/);
    expect(screen.getByTestId("bt-blackboard-key-hp").textContent).toMatch(/Float/);
    expect(screen.getByTestId("bt-blackboard-key-team").textContent).toBe("teamEnum");
  });

  it("drops the previous closed Blackboard's keys when the relinked one cannot load", async () => {
    loadAssetDocument.mockImplementation(async (_kind: string, path: string) =>
      path === "assets/bb-scout.blackboard.hasset"
        ? { name: "Scout", keys: [{ name: "target", type: { kind: "vector3" } }] }
        : null,
    );
    const doc = treeWithWait();
    doc.blackboardGuid = "bb-scout";
    renderTree(doc);
    expect(await screen.findByTestId("bt-blackboard-key-target")).toBeTruthy();
    act(() => store.reset({ ...doc, blackboardGuid: "bb-missing" } as unknown as Record<string, unknown>));
    await waitFor(() => expect(loadAssetDocument).toHaveBeenCalledWith("blackboard", "assets/bb-missing.blackboard.hasset"));
    await waitFor(() => expect(screen.queryByTestId("bt-blackboard-key-target")).toBeNull());
  });

  it("shows a broken node after a compile, clears it once fixed, and holds it back when it breaks again", async () => {
    const broken = createDefaultBehaviourTree();
    broken.nodes.find((node) => node.id === "sequence")!.children = [];
    broken.nodes = broken.nodes.filter((node) => node.id !== "task");
    renderTree(broken);
    const shown = () => [screen.queryByTestId("behaviour-tree-diagnostic-bt.composite_empty") !== null, screen.queryByLabelText("1 Error") !== null];
    expect(shown()).toEqual([false, false]);
    await compileTree();
    expect(shown()).toEqual([true, true]);
    act(() => store.reset(createDefaultBehaviourTree() as unknown as Record<string, unknown>));
    expect(shown()).toEqual([false, false]);
    act(() => store.reset(broken as unknown as Record<string, unknown>));
    expect(shown()).toEqual([false, false]);
    await compileTree();
    expect(shown()).toEqual([true, true]);
  });

  it("lists compiler diagnostics and focuses the node when tapped", async () => {
    const doc = createDefaultBehaviourTree();
    const sequence = doc.nodes.find((node) => node.id === "sequence")!;
    sequence.children = [];
    doc.nodes = doc.nodes.filter((node) => node.id !== "task");
    renderTree(doc);
    expect(screen.getByTestId("behaviour-tree-compiler-results")).toBeTruthy();
    await compileTree();
    fireEvent.click(
      screen.getByTestId("behaviour-tree-diagnostic-bt.composite_empty"),
    );
    expect(
      screen.getByTestId("behaviour-tree-diagnostic-bt.composite_empty").textContent,
    ).toContain("Error");
    // The location names the tree and the node as the canvas titles it, never the node's id.
    expect(screen.getByTestId("behaviour-tree-diagnostic-bt.composite_empty").textContent).toMatch(/bt\.composite_empty \S.* › Sequence$/);
    await waitFor(() => {
      expect(screen.getByTestId("property-classId").textContent).toContain(
        "Sequence",
      );
    });
  });

  it("names a custom task in its errors as the canvas does, not by its ID", async () => {
    moreClasses.list = [{ path: "assets/Gate_c477a4.class.hasset", header: { guid: "gate", name: "日本 Gate", type: "Class", parentClass: "BTTask", payload: {} } }];
    const doc = createDefaultBehaviourTree();
    Object.assign(doc.nodes.find((node) => node.id === "task")!, { classId: "Gate_c477a4", children: ["gone"] });
    renderTree(doc);
    expect(screen.getByTestId("bt-node-task").textContent).toContain("日本 Gate");
    await compileTree();
    const row = screen.getByTestId("behaviour-tree-diagnostic-bt.task_has_children").textContent;
    expect(row).toContain("日本 Gate is a task");
    expect(row).toMatch(/› 日本 Gate$/);
  });

  it("adds a decorator from the attachment catalog", () => {
    renderTree();
    fireEvent.click(screen.getByTestId("bt-add-decorator"));
    fireEvent.click(screen.getByTestId("bt-attachment-item-bt.decorator.loop"));
    const root = lastCommit().nodes.find((node) => node.id === "root");
    expect(root?.decorators.some((row) => row.classId === "bt.decorator.loop")).toBe(
      true,
    );
  });

  it("finds a decorator by its words in another order", () => {
    renderTree();
    fireEvent.click(screen.getByTestId("bt-add-decorator"));
    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "value compare" } });
    expect(screen.getByTestId("bt-attachment-item-bt.decorator.compareBlackboardValue")).toBeTruthy();
    expect(screen.queryByTestId("bt-attachment-item-bt.decorator.loop")).toBeNull();
  });

  it("offers Abort Mode on a decorator whose condition can change, not on a Loop or a Time Limit", () => {
    const doc = treeWithWait();
    doc.nodes.find((node) => node.id === "task")!.decorators = ["loop", "timeLimit", "cooldown"].map((kind) => ({
      id: kind, classId: `bt.decorator.${kind}`, abortMode: "none", properties: {},
    }));
    renderTree(doc);
    const offered = ["loop", "timeLimit", "cooldown"].filter((id) => {
      fireEvent.click(screen.getByTestId(`bt-decorator-${id}`));
      return screen.queryByTestId("property-abortMode") !== null;
    });
    expect(offered).toEqual(["cooldown"]);
  });

  it("edits Wait duration in Details", () => {
    renderTree(treeWithWait());
    fireEvent.click(screen.getByTestId("bt-node-task"));
    const duration = screen.getByTestId("property-durationMs");
    fireEvent.change(duration, { target: { value: "250" } });
    fireEvent.blur(duration);
    const task = lastCommit().nodes.find((node) => node.id === "task");
    expect(task?.properties.durationMs).toBe(250);
  });

  it("shows the Accept Radius a Move to and a Move to Blackboard Key share and adds typed math to each in one change", async () => {
    const doc = createDefaultBehaviourTree();
    doc.nodes.find((node) => node.id === "sequence")!.children = ["task", "follow"];
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.moveTo";
    task.properties = { destination: { x: 0, y: 0, z: 0 }, acceptRadius: 0.5 };
    doc.nodes.push({
      id: "follow", kind: "task", classId: "bt.task.moveToBlackboardKey",
      children: [], decorators: [], services: [], properties: { key: "", acceptRadius: 2 },
    });
    renderTree(doc);
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByTestId("bt-node-follow"));
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    await waitFor(() => expect(screen.getByTestId("bt-details").textContent).toContain("2 Nodes"));
    expect(screen.getByTestId("property-classId").textContent).toContain("Mixed Values");
    // Destination and Blackboard Key belong to one task each; attachments stay per node.
    expect(screen.queryByTestId("property-destination-x")).toBeNull();
    expect(screen.queryByTestId("property-key")).toBeNull();
    expect(screen.queryByTestId("bt-add-decorator")).toBeNull();
    const radius = screen.getByTestId<HTMLInputElement>("property-acceptRadius");
    expect(radius.value).toBe("Mixed Values");
    store.applyAssetDocumentChange.mockClear();
    fireEvent.focus(radius);
    fireEvent.change(radius, { target: { value: "Mixed Values+4" } });
    expect(store.applyAssetDocumentChange.mock.calls.filter((call) => call[0] === DOC_ID)).toHaveLength(1);
    const radii = Object.fromEntries(lastCommit().nodes.map((node) => [node.id, node.properties.acceptRadius]));
    expect(radii).toMatchObject({ task: 4.5, follow: 6 });
  });

  it("clears Details when the selected node is deselected on the canvas", async () => {
    const { container } = renderTree(treeWithWait());
    fireEvent.click(screen.getByTestId("bt-node-task"));
    expect(screen.getByTestId("property-durationMs")).toBeTruthy();
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    await waitFor(() => expect(screen.queryByTestId("property-durationMs")).toBeNull());
    expect(screen.queryByTestId("bt-add-decorator")).toBeNull();
  });

  it("picks an Audio asset on Play Sound in Details", async () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.playSound";
    task.properties = { audioAssetGuid: "", volume: 1 };
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    expect(screen.getByTestId("property-audioAssetGuid")).toBeTruthy();
    expect(screen.getByTestId("property-volume")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-audioAssetGuid"));
    fireEvent.click(await screen.findByTestId("search-item-audio-1"));
    const next = lastCommit().nodes.find((node) => node.id === "task");
    expect(next?.properties.audioAssetGuid).toBe("audio-1");
  });

  it("picks an Animation asset on Play Animation in Details", async () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.playAnimation";
    task.properties = { clipKind: "animation", clipAssetGuid: "" };
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    expect(screen.getByTestId("property-clipKind")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-clipAssetGuid"));
    fireEvent.click(await screen.findByTestId("search-item-anim-walk"));
    const next = lastCommit().nodes.find((node) => node.id === "task");
    expect(next?.properties).toMatchObject({
      clipAssetGuid: "anim-walk",
      clipName: "Walk",
    });
  });

  it("picks a Sprite Animation asset when Play Animation clip kind is sprite", async () => {
    const doc = createDefaultBehaviourTree();
    const task = doc.nodes.find((node) => node.id === "task")!;
    task.classId = "bt.task.playAnimation";
    task.properties = { clipKind: "sprite", clipAssetGuid: "" };
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByTestId("property-clipAssetGuid"));
    fireEvent.click(await screen.findByTestId("search-item-sprite-run"));
    const next = lastCommit().nodes.find((node) => node.id === "task");
    expect(next?.properties.clipAssetGuid).toBe("sprite-run");
  });

  it("selects a Wait node added from the palette so Details show duration", async () => {
    const { container } = renderTree();
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.click(pane!);
    fireEvent.click(screen.getByRole("button", { name: "Add Node" }));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Wait" } });
    fireEvent.click(screen.getByTestId("node-palette-item-bt.task.wait"));
    await waitFor(() => {
      expect(screen.getByTestId("property-durationMs")).toBeTruthy();
    });
  });

  describe("a composite added from an existing node's parent pin", () => {
    let elementFromPoint: PropertyDescriptor | undefined;
    beforeEach(() => {
      vi.stubGlobal("ResizeObserver", SizedObserver);
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
      elementFromPoint = Object.getOwnPropertyDescriptor(Document.prototype, "elementFromPoint");
      Object.defineProperty(Document.prototype, "elementFromPoint", { configurable: true, value: () => null });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      if (elementFromPoint) Object.defineProperty(Document.prototype, "elementFromPoint", elementFromPoint);
      else Reflect.deleteProperty(Document.prototype, "elementFromPoint");
    });

    /** Drags from the parent pin of `childId` to empty canvas and picks Selector; returns each node's children, the new one's id as `new`. */
    async function addSelectorAbove(doc: BehaviourTreeDocument, childId: string, selectedId: string | null) {
      const { container } = renderTree(doc);
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      if (selectedId) fireEvent.click(screen.getByTestId(`bt-node-${selectedId}`));
      const commits = store.applyAssetDocumentChange.mock.calls.length;
      const handle = container.querySelector(`.react-flow__node[data-id="${childId}"] .react-flow__handle.target`)!;
      handle.getBoundingClientRect = () => new DOMRect(16, 16, 12, 12);
      const to = { clientX: 500, clientY: 22 };
      act(() => {
        fireEvent.mouseDown(handle, { clientX: 22, clientY: 22, button: 0 });
        fireEvent.mouseMove(document, to);
        fireEvent(document.body, new PointerEvent("pointermove", { bubbles: true, ...to, pointerId: 1, pointerType: "touch" }));
        fireEvent.mouseUp(document, to);
      });
      fireEvent.change(await screen.findByTestId("node-palette-search"), { target: { value: "Selector" } });
      fireEvent.click(await screen.findByTestId("node-palette-item-bt.composite.selector"));
      // One change, so one Undo takes the node back out.
      expect(store.applyAssetDocumentChange.mock.calls.length - commits).toBe(1);
      const known = new Set(doc.nodes.map((node) => node.id));
      const label = (id: string) => (known.has(id) ? id : "new");
      return Object.fromEntries(lastCommit().nodes.map((node) => [label(node.id), node.children.map(label)]));
    }

    it.each([["the claimed node", "sequence"], ["nothing", null], ["its child", "task"]])(
      "goes between the root and its child with %s selected",
      async (_label, selectedId) => {
        expect(await addSelectorAbove(createDefaultBehaviourTree(), "sequence", selectedId)).toEqual({
          root: ["new"], new: ["sequence"], sequence: ["task"], task: [],
        });
      },
    );

    it("takes the claimed node's old parent, not the selected composite", async () => {
      expect(await addSelectorAbove(createDefaultBehaviourTree(), "task", "root")).toEqual({
        root: ["sequence"], sequence: ["new"], new: ["task"], task: [],
      });
    });

    it("runs among its new siblings from left to right", async () => {
      // Released right of the sibling Wait at x 0.
      expect(await addSelectorAbove(treeWithMisorderedSiblings(), "task", null)).toEqual({
        root: ["sequence"], sequence: ["wait", "new"], new: ["task"], task: [], wait: [],
      });
    });

    it("joins a loose branch to the root when the selection is inside that branch", async () => {
      const doc = createDefaultBehaviourTree();
      doc.nodes[0]!.children = [];
      expect(await addSelectorAbove(doc, "sequence", "sequence")).toEqual({
        root: ["new"], new: ["sequence"], sequence: ["task"], task: [],
      });
    });
  });

  it("lists a project BTTask in the add-node palette", () => {
    const { container } = renderTree();
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.click(pane!);
    fireEvent.click(screen.getByRole("button", { name: "Add Node" }));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "custom" } });
    expect(screen.getByTestId("node-palette-item-BTTask_Custom")).toBeTruthy();
  });

  it("stores the ID of a custom Class and shows its name, with the folder in a list where two share it", async () => {
    const ofClass = (guid: string, name: string, parentClass: string, path: string) => ({ path, header: { guid, name, type: "Class", parentClass, payload: {} } });
    moreClasses.list = [
      ofClass("chase", "Chase Player", "BTTask", "assets/Chase_Player.class.hasset"),
      ofClass("chase-2", "Chase Player", "BTTask", "assets/boss/Chase_Player_2.class.hasset"),
      ofClass("gate", "日本 Gate", "BTDecorator", "assets/Gate_c477a4.class.hasset"),
      ofClass("look", "Look Around", "BTService", "assets/Look_Around.class.hasset"),
    ];
    const { container } = renderTree();
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    fireEvent.click(screen.getByRole("button", { name: "Add Node" }));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "chase" } });
    const offered = screen.getAllByTestId(/^node-palette-item-/);
    expect(offered.map((row) => row.textContent)).toEqual([expect.stringContaining("Chase Player (Content)"), expect.stringContaining("Chase Player (Content/boss)")]);
    fireEvent.click(offered[1]!);
    const added = () => lastCommit().nodes.find((node) => !["root", "sequence", "task"].includes(node.id))!;
    await waitFor(() => expect(added().classId).toBe("Chase_Player_2"));
    const canvasNode = () => screen.getByTestId(`bt-node-${added().id}`);
    expect(canvasNode().textContent).toContain("Chase Player");
    expect(canvasNode().textContent).not.toContain("2");

    for (const [button, id, name] of [["bt-add-decorator", "Gate_c477a4", "日本 Gate"], ["bt-add-service", "Look_Around", "Look Around"]] as const) {
      fireEvent.click(canvasNode());
      fireEvent.click(screen.getByTestId(button));
      const row = screen.getByTestId(`bt-attachment-item-${id}`);
      expect(row.textContent).toBe(name);
      fireEvent.click(row);
      await waitFor(() => expect(container.querySelector(`.react-flow__node[data-id="${added().id}"]`)!.textContent).toContain(name));
      expect(screen.getByTestId("property-attachmentClass").textContent).toContain(name);
    }
    expect([added().decorators[0]!.classId, added().services[0]!.classId]).toEqual(["Gate_c477a4", "Look_Around"]);
    // The game finds each of them: a class it does not know fails its task, lets its decorator through and never runs its service.
    expect(vi.mocked(validateBehaviourTree).mock.results.at(-1)!.value.filter((row: { code: string }) => row.code === "bt.missing_class")).toEqual([]);
  });

  it("offers no Class for a composite, as composites are built in", async () => {
    const { container } = renderTree();
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).not.toBeNull();
    fireEvent.click(pane!);
    fireEvent.click(screen.getByRole("button", { name: "Add Node" }));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "brain" } });
    expect(screen.queryByTestId("node-palette-item-MyBrain")).toBeNull();
  });

  it("lists a project BTDecorator in the attachment catalog", () => {
    renderTree();
    fireEvent.click(screen.getByTestId("bt-add-decorator"));
    expect(screen.getByTestId("bt-attachment-item-BTDecorator_Alert")).toBeTruthy();
  });

  it("sets a breakpoint on any tree node, the root included, from its menu and marks the node", () => {
    const breakpoints = new BreakpointStore();
    store.reset(createDefaultBehaviourTree() as unknown as Record<string, unknown>);
    const { container } = render(
      <BreakpointStoreProvider store={breakpoints}>
        <TreePanels />
      </BreakpointStoreProvider>,
    );
    fireEvent.contextMenu(screen.getByTestId("bt-node-root"));
    fireEvent.click(screen.getByText("Add Breakpoint"));
    expect(breakpoints.list()).toEqual([{
      assetGuid: "tree-1",
      graphId: BT_DEBUG_GRAPH_ID,
      nodeId: "root",
      enabled: true,
      label: { className: "Patrol", graphName: "Behaviour Tree", nodeTitle: "Selector" },
    }]);
    const root = container.querySelector('.react-flow__node[data-id="root"]')!;
    expect(root.querySelector("[data-breakpoint]")?.getAttribute("data-breakpoint")).toBe("enabled");

    // The menu reads the breakpoint when it opens.
    fireEvent.contextMenu(screen.getByTestId("bt-node-root"));
    fireEvent.click(screen.getByText("Disable Breakpoint"));
    expect(breakpoints.list()[0]?.enabled).toBe(false);
    expect(root.querySelector("[data-breakpoint]")?.getAttribute("data-breakpoint")).toBe("disabled");
  });

  it("sets breakpoints on every selected tree node from one node's menu", async () => {
    const breakpoints = new BreakpointStore();
    store.reset(createDefaultBehaviourTree() as unknown as Record<string, unknown>);
    const { container } = render(
      <BreakpointStoreProvider store={breakpoints}>
        <TreePanels />
      </BreakpointStoreProvider>,
    );
    breakpoints.toggle({ assetGuid: "tree-1", graphId: BT_DEBUG_GRAPH_ID, nodeId: "root" }, { className: "Patrol", graphName: "Behaviour Tree", nodeTitle: "Selector" });
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="root"]')!);
    fireEvent.click(container.querySelector('.react-flow__node[data-id="task"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    // The canvas reports its selection a microtask later, as it does between real clicks.
    await act(async () => {});
    fireEvent.contextMenu(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByText("Add Breakpoint"));
    expect(breakpoints.list().map((entry) => [entry.nodeId, entry.enabled])).toEqual([["root", true], ["task", true]]);

    fireEvent.contextMenu(screen.getByTestId("bt-node-root"));
    fireEvent.click(screen.getByText("Disable Breakpoint"));
    expect(breakpoints.list().map((entry) => [entry.nodeId, entry.enabled])).toEqual([["root", false], ["task", false]]);
  });

  it("ends a tree node's menu with Refresh Node, which redraws the node from the tree without a change", () => {
    const { container } = renderTree();
    const commits = () => store.applyAssetDocumentChange.mock.calls.filter((call) => call[0] === DOC_ID).length;
    const before = commits();
    fireEvent.contextMenu(screen.getByTestId("bt-node-task"));
    const rows = [...screen.getByTestId("context-menu-panel").querySelectorAll('[data-testid], .context-menu-separator')];
    expect(rows.at(-2)?.classList.contains("context-menu-separator")).toBe(true);
    // Its label, then its key, as the breakpoint items show theirs.
    expect(rows.at(-1)?.textContent).toMatch(/^Refresh Node/);
    expect(rows.at(-1)?.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+R");
    fireEvent.click(screen.getByRole("menuitem", { name: "Refresh Node" }));
    expect(screen.queryByTestId("context-menu-panel")).toBeNull();
    expect(container.querySelector('.react-flow__node[data-id="task"]')).not.toBeNull();
    // The tree's canvas is drawn from the tree itself, so there is nothing to rewrite.
    expect(commits()).toBe(before);
  });

  it("wraps the selected node from the long-press menu", () => {
    renderTree();
    fireEvent.contextMenu(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByTestId("bt-menu-wrap"));
    const sequence = lastCommit().nodes.find((node) => node.id === "sequence");
    expect(sequence?.children).toHaveLength(1);
    expect(sequence?.children[0]).not.toBe("task");
  });

  it("removes a selected decorator attachment", () => {
    const doc = addDecorator(
      createDefaultBehaviourTree(),
      "root",
      "bt.decorator.blackboardIsSet",
    );
    const decoratorId = doc.nodes.find((node) => node.id === "root")!.decorators[0]!.id;
    renderTree(doc);
    fireEvent.click(screen.getByTestId(`bt-decorator-${decoratorId}`));
    fireEvent.click(screen.getByTestId("bt-remove-attachment"));
    expect(lastCommit().nodes.find((node) => node.id === "root")?.decorators).toEqual(
      [],
    );
  });

  it("duplicates a decorator after it from the Inspector and from its menu", () => {
    const doc = addDecorator(createDefaultBehaviourTree(), "root", "bt.decorator.blackboardIsSet");
    const decoratorId = doc.nodes.find((node) => node.id === "root")!.decorators[0]!.id;
    renderTree(doc);
    fireEvent.click(screen.getByTestId(`bt-decorator-${decoratorId}`));
    fireEvent.click(screen.getByTestId("bt-duplicate-attachment"));
    const fromInspector = lastCommit().nodes.find((node) => node.id === "root")!.decorators;
    expect(fromInspector.map((row) => row.classId)).toEqual(["bt.decorator.blackboardIsSet", "bt.decorator.blackboardIsSet"]);
    expect(fromInspector[1]!.id).not.toBe(decoratorId);

    fireEvent.contextMenu(screen.getByTestId(`bt-decorator-${decoratorId}`));
    fireEvent.click(screen.getByTestId("bt-menu-duplicate-attachment"));
    const fromMenu = lastCommit().nodes.find((node) => node.id === "root")!.decorators;
    expect(fromMenu.map((row) => row.id)).toEqual([decoratorId, fromMenu[1]!.id, fromInspector[1]!.id]);
    expect(new Set(fromMenu.map((row) => row.id)).size).toBe(3);
  });

  it("moves a decorator up or down only where one stands above or below it", () => {
    const doc = ["blackboardIsSet", "loop", "cooldown"].reduce((tree, kind) => addDecorator(tree, "root", `bt.decorator.${kind}`), createDefaultBehaviourTree());
    renderTree(doc);
    const ids = doc.nodes.find((node) => node.id === "root")!.decorators.map((row) => row.id);
    const moves = ids.map((id) => {
      fireEvent.click(screen.getByTestId(`bt-decorator-${id}`));
      return ["bt-attachment-up", "bt-attachment-down"].map((button) => !screen.getByTestId<HTMLButtonElement>(button).disabled);
    });
    expect(moves).toEqual([[false, true], [true, true], [true, false]]);
    fireEvent.click(screen.getByTestId("bt-attachment-up"));
    expect(lastCommit().nodes.find((node) => node.id === "root")!.decorators.map((row) => row.id)).toEqual([ids[0], ids[2], ids[1]]);
  });

  describe("Duplicate and Delete keys", () => {
    const press = (key: string, code: string, ctrlKey = false) => fireEvent.keyDown(document.body, { key, code, ctrlKey });
    const nodes = () => (store.getSnapshot() as unknown as BehaviourTreeDocument).nodes;
    const select = (testId: string) => {
      fireEvent.pointerDown(screen.getByTestId(testId));
      fireEvent.click(screen.getByTestId(testId));
    };

    it("duplicates and deletes the selected node, and leaves the root", () => {
      renderTree(treeWithWait());
      select("bt-node-task");
      press("d", "KeyD", true);
      const children = () => nodes().find((node) => node.id === "sequence")!.children;
      expect(children()).toEqual(["task", expect.any(String)]);
      expect(nodes().find((node) => node.id === children()[1])).toMatchObject({ classId: "bt.task.wait", properties: { durationMs: 500 } });

      // The copy is selected on the canvas too, so Delete takes it and never the original.
      press("Delete", "Delete");
      expect(children()).toEqual(["task"]);
      // A parent leaves its children in the graph, as the toolbar's Delete does.
      select("bt-node-sequence");
      press("Backspace", "Backspace");
      expect(nodes().map((node) => [node.id, node.children])).toEqual([["root", []], ["task", []]]);

      const before = nodes();
      select("bt-node-root");
      press("d", "KeyD", true);
      press("Delete", "Delete");
      expect(nodes()).toBe(before);
    });

    it("act on the selected decorator, never on its node", () => {
      const doc = addDecorator(createDefaultBehaviourTree(), "task", "bt.decorator.blackboardIsSet");
      const decoratorId = doc.nodes.find((node) => node.id === "task")!.decorators[0]!.id;
      renderTree(doc);
      const rows = () => nodes().find((node) => node.id === "task")!.decorators.map((row) => row.id);
      select(`bt-decorator-${decoratorId}`);
      press("d", "KeyD", true);
      expect(rows()).toEqual([decoratorId, expect.any(String)]);
      expect(nodes()).toHaveLength(3);
      // The copy is selected, so Delete removes it.
      press("Delete", "Delete");
      expect(rows()).toEqual([decoratorId]);
      expect(nodes()).toHaveLength(3);
    });

    it("removes the wire chosen after a decorator, never the decorator", async () => {
      vi.stubGlobal("ResizeObserver", SizedObserver);
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
      try {
        const doc = addDecorator(createDefaultBehaviourTree(), "task", "bt.decorator.blackboardIsSet");
        const { container } = renderTree(doc);
        select(`bt-decorator-${doc.nodes.find((node) => node.id === "task")!.decorators[0]!.id}`);
        fireEvent.click(await waitFor(() => {
          const wire = container.querySelector('.react-flow__edge[data-id*="task"]');
          expect(wire).not.toBeNull();
          return wire!;
        }));
        press("Delete", "Delete");
        expect(nodes().find((node) => node.id === "task")!.decorators).toHaveLength(1);
        expect(nodes().find((node) => node.id === "sequence")!.children).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      }
    });

    it("act on the node once it or the empty canvas is clicked after its decorator", () => {
      const doc = addDecorator(createDefaultBehaviourTree(), "task", "bt.decorator.blackboardIsSet");
      const decoratorId = doc.nodes.find((node) => node.id === "task")!.decorators[0]!.id;
      const { container } = renderTree(doc);
      const rows = () => nodes().find((node) => node.id === "task")?.decorators.map((row) => row.id);
      select(`bt-decorator-${decoratorId}`);
      fireEvent.click(container.querySelector(".react-flow__pane")!);
      press("Delete", "Delete");
      expect(rows()).toEqual([decoratorId]);
      select(`bt-decorator-${decoratorId}`);
      select("bt-node-task");
      press("Delete", "Delete");
      expect(rows()).toBeUndefined();
    });
  });

  it("uses blackboard keys for Blackboard Is Set", () => {
    const doc = addDecorator(
      createDefaultBehaviourTree(),
      "task",
      "bt.decorator.blackboardIsSet",
    );
    doc.blackboardGuid = "bb-1";
    const decoratorId = doc.nodes.find((node) => node.id === "task")!.decorators[0]!.id;
    renderTree(doc);
    fireEvent.click(screen.getByTestId(`bt-decorator-${decoratorId}`));
    expect(screen.getByTestId("property-key").tagName).not.toBe("INPUT");
  });

  it("hides Set Blackboard value until a key is chosen", () => {
    const doc = treeWithSetBlackboard("");
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    expect(screen.getByTestId("property-key")).toBeTruthy();
    expect(screen.queryByTestId("property-value")).toBeNull();
  });

  it("shows a bool checkbox for a Set Blackboard bool key", () => {
    const doc = treeWithSetBlackboard("alert", true);
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    const value = screen.getByTestId("property-value");
    expect(value.getAttribute("role")).toBe("checkbox");
    expect(value.tagName).not.toBe("INPUT");
  });

  it("shows a number field for a Set Blackboard float key", () => {
    const doc = treeWithSetBlackboard("hp", 12);
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    const value = screen.getByTestId("property-value");
    expect(value.tagName).toBe("INPUT");
    fireEvent.change(value, { target: { value: "13" } });
    fireEvent.blur(value);
    const task = lastCommit().nodes.find((node) => node.id === "task");
    expect(task?.properties.value).toBe(13);
  });

  it("resets Set Blackboard value when the key type changes", async () => {
    const doc = treeWithSetBlackboard("alert", true);
    renderTree(doc);
    fireEvent.click(screen.getByTestId("bt-node-task"));
    fireEvent.click(screen.getByTestId("property-key"));
    const option = await screen.findByRole("option", { name: "hp" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    const task = lastCommit().nodes.find((node) => node.id === "task");
    expect(task?.properties.key).toBe("hp");
    expect(task?.properties.value).toBe(0);
  });

  it("types Compare Blackboard Value from the selected key", () => {
    const doc = addDecorator(
      createDefaultBehaviourTree(),
      "task",
      "bt.decorator.compareBlackboardValue",
    );
    doc.blackboardGuid = "bb-1";
    const decorator = doc.nodes.find((node) => node.id === "task")!.decorators[0]!;
    decorator.properties = { key: "alert", op: "eq", value: true };
    renderTree(doc);
    fireEvent.click(screen.getByTestId(`bt-decorator-${decorator.id}`));
    expect(screen.getByTestId("property-value").getAttribute("role")).toBe(
      "checkbox",
    );
  });

  describe("a Set Blackboard value typed by a project type", () => {
    const typed = (value: unknown, ...keys: string[]) => {
      const doc = treeWithSetBlackboard(keys[0]!, value);
      for (const [index, key] of keys.slice(1).entries()) {
        doc.nodes.push({ id: `task-${index + 2}`, kind: "task", classId: "bt.task.setBlackboard", children: [], decorators: [], services: [], properties: { key, value } });
        doc.nodes.find((node) => node.id === "sequence")!.children.push(`task-${index + 2}`);
      }
      const view = renderTree(doc);
      act(() => void store.applyAssetDocumentChange(BB_ID, {
        name: "Guard",
        keys: [
          { name: "mood", type: { kind: "enumRef", guid: "mood" } },
          { name: "stats", type: { kind: "structRef", guid: "stats" } },
          { name: "weapon", type: { kind: "classRef", classId: "BTTask" } },
          { name: "sound", type: { kind: "assetRef", assetType: "Audio" } },
          { name: "prey", type: { kind: "objectRef", classId: "Actor" } },
        ],
      }));
      return view;
    };
    const valueOf = (id = "task") => lastCommit().nodes.find((node) => node.id === id)?.properties.value;

    it("lists an Enum key's members", async () => {
      typed("calm", "mood");
      fireEvent.click(screen.getByTestId("bt-node-task"));
      fireEvent.click(screen.getByTestId("property-value"));
      const angry = await screen.findByRole("option", { name: "Angry" });
      fireEvent.pointerDown(angry);
      fireEvent.click(angry);
      expect(valueOf()).toBe("angry");
    });

    it("edits a Structure key's fields, never as text", () => {
      typed({ "f-speed": 7 }, "stats");
      fireEvent.click(screen.getByTestId("bt-node-task"));
      expect(screen.queryByDisplayValue("[object Object]")).toBeNull();
      const speed = screen.getByRole("textbox", { name: "Value Speed" });
      fireEvent.change(speed, { target: { value: "9" } });
      fireEvent.blur(speed);
      expect(valueOf()).toEqual({ "f-speed": 9 });
    });

    it("picks a Class key's Class", async () => {
      typed("", "weapon");
      fireEvent.click(screen.getByTestId("bt-node-task"));
      fireEvent.click(screen.getByTestId("property-value"));
      fireEvent.click(await screen.findByTestId("search-item-BTTask_Custom"));
      expect(valueOf()).toBe("BTTask_Custom");
    });

    it("shows no Value for an Object key, which has no literal", () => {
      typed(null, "prey");
      fireEvent.click(screen.getByTestId("bt-node-task"));
      expect(screen.getByTestId("property-key")).toBeTruthy();
      expect(screen.queryByTestId("property-value")).toBeNull();
    });

    it("gives one Asset pick to every selected node with that key type, and none to nodes of different types", async () => {
      const select = (container: HTMLElement) => {
        fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
        for (const id of ["task", "task-2"]) fireEvent.click(container.querySelector(`.react-flow__node[data-id="${id}"]`)!);
        fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
        return act(async () => {});
      };
      const same = typed("", "sound", "sound");
      await select(same.container);
      fireEvent.click(screen.getByTestId("property-value"));
      fireEvent.click(await screen.findByTestId("search-item-audio-1"));
      expect([valueOf(), valueOf("task-2")]).toEqual(["audio-1", "audio-1"]);
      cleanup();
      const mixed = typed("", "sound", "weapon");
      await select(mixed.container);
      expect(screen.getByTestId("property-key")).toBeTruthy();
      expect(screen.queryByTestId("property-value")).toBeNull();
    });
  });

  it("shares one validation pass and document across all panels inside BehaviourTreeDocumentProvider", () => {
    const doc = createDefaultBehaviourTree();
    doc.blackboardGuid = "bb-1";
    store.reset(doc as unknown as Record<string, unknown>);
    vi.mocked(validateBehaviourTree).mockClear();
    render(
      <DocumentWorkspaceProvider documentId={DOC_ID}>
        <BehaviourTreeEditingProvider>
          <BehaviourTreeDocumentProvider>
            <BehaviourTreeGraphPanel {...panelProps} />
            <BehaviourTreeBlackboardPanel {...panelProps} />
            <BehaviourTreeCompilerResultsPanel {...panelProps} />
            <BehaviourTreeDetailsPanel {...panelProps} />
          </BehaviourTreeDocumentProvider>
        </BehaviourTreeEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    // One shared validation pass across all four panels instead of one per panel.
    expect(vi.mocked(validateBehaviourTree)).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("behaviour-tree-editor")).toBeTruthy();
    expect(screen.getByTestId("behaviour-tree-blackboard")).toBeTruthy();
    expect(screen.getByTestId("behaviour-tree-compiler-results")).toBeTruthy();
    expect(screen.getByTestId("bt-details")).toBeTruthy();
  });
});

it("takes no edit of a read-only Behaviour Tree, whose nodes still take a breakpoint", async () => {
  store.reset(treeWithWait() as unknown as Record<string, unknown>);
  render(<ReadOnlyEditor><TreePanels /></ReadOnlyEditor>);
  store.applyAssetDocumentChange.mockClear();
  await tryEveryCommand(screen.getByTestId("bt-details"));
  fireEvent.contextMenu(screen.getByTestId("bt-node-task"));
  // A node's own menu keeps only what changes no tree.
  expect(["bt-menu-add-decorator", "bt-menu-wrap", "bt-menu-duplicate", "bt-menu-delete"].filter((id) => !screen.getByTestId(id).matches(":disabled, [aria-disabled=true], [data-disabled]"))).toEqual([]);
  expect((screen.getByTestId("bt-add-decorator") as HTMLButtonElement).disabled).toBe(true);
  expect(store.applyAssetDocumentChange).not.toHaveBeenCalled();
}, 15_000);
