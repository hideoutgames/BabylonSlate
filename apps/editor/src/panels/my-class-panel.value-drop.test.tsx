import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createActor, createDefaultScene, type SerializedGraph, type SerializedScene } from "@haptic/core";
import type { GraphValueDrag, GraphValueDropTarget, SerializedPin } from "@haptic/graph-ui";
import { OWNED_ACTOR_GET_NODE_ID } from "@haptic/scripting-nodes";
import { useEffect } from "react";
import { MyClassPanel } from "./my-class-panel";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { GraphEditingProvider, useGraphEditing } from "../context/graph-editing-context";
import { KeybindProvider } from "../context/keybind-context";
import { addClassMember } from "../lib/class-members";
import { hydrateSerializedGraphForEditor } from "../services/graph-hydration";

const applySceneChange = vi.hoisted(() =>
  vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(async () => true),
);
const harness = vi.hoisted(() => ({
  kind: "scene" as "scene" | "scene-layer" | "graph",
  path: "assets/Level.scene.hasset",
  content: null as unknown,
}));

vi.mock("../shell/use-platform-layout", () => ({ usePhoneLayout: () => false, usePhoneTouchSizing: () => false }));
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: `doc:${harness.path}` }),
}));
vi.mock("../context/validation-context", () => ({
  useValidation: () => ({ setFocusDiagnostic: vi.fn() }),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: [
      {
        id: `doc:${harness.path}`,
        ref: { kind: harness.kind, path: harness.path, label: harness.path },
        content: harness.content,
        layout: null,
        dirty: false,
      },
    ],
    applySceneChange,
    applyGraphChange: async () => true,
    assetRegistry: {
      list: () => [{
        path: harness.path,
        header: { type: harness.kind === "scene" ? "Scene" : harness.kind === "scene-layer" ? "SceneLayer" : "Class", name: "Level", guid: "level" },
      }],
    },
  })),
);

/** jsdom has no PointerEvent; a MouseEvent with pointer fields drives TreeView. */
function dispatchPointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup", clientX = 10, clientY = 20): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  Object.defineProperty(event, "isPrimary", { value: true });
  act(() => {
    target.dispatchEvent(event);
  });
}

/** The canvas's value drag: it snaps where the test says and reports what it was given. */
const snap = vi.hoisted(() => ({ target: null as GraphValueDropTarget | null }));
const valueDrag = {
  move: vi.fn<GraphValueDrag["move"]>(() => snap.target),
  drop: vi.fn<GraphValueDrag["drop"]>(() => snap.target !== null),
  end: vi.fn<GraphValueDrag["end"]>(),
};
const canvas = {
  containsClientPoint: (clientX: number) => clientX >= 200,
  clientToFlow: (clientX: number, clientY: number) => ({ x: clientX - 200, y: clientY }),
  freeViewPosition: () => null,
  valueDrag,
  // The canvas's own hydration: the node's pins and title as the canvas would show them.
  hydrateNode: (node: SerializedGraph["nodes"][number]) =>
    hydrateSerializedGraphForEditor({ nodes: [node], edges: [] }).nodes[0]!,
};
function Canvas() {
  const { setCanvasDropApi } = useGraphEditing();
  useEffect(() => {
    setCanvasDropApi(canvas);
    return () => setCanvasDropApi(null);
  }, [setCanvasDropApi]);
  return null;
}

const panel = () => (
  <KeybindProvider>
    <EditorSessionStateProvider>
      <GraphEditingProvider>
        <Canvas />
        <MyClassPanel {...({} as IDockviewPanelProps)} />
      </GraphEditingProvider>
    </EditorSessionStateProvider>
  </KeybindProvider>
);

/** A Scene placing a Hero, whose script declares a Float Speed and a Function. */
function level(): SerializedScene {
  let script: SerializedGraph = { nodes: [], edges: [] };
  script = addClassMember(script, "variable", "Speed", () => "var-speed", { typeId: "float", defaultValue: 1 });
  script = addClassMember(script, "function", "Jump", () => "fn-jump");
  return { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "HeroClass" })], script };
}

function renderPanel() {
  harness.content = level();
  render(panel());
  const tree = screen.getByTestId("my-blueprint-tree");
  tree.getBoundingClientRect = () => ({ top: 0, left: 0, right: 180, bottom: 400, width: 180, height: 400 }) as DOMRect;
}

/** Drag `row` from the tree to (300, 120) and release it there. */
function dragToGraph(rowId: string) {
  const row = screen.getByTestId(`tree-row-${rowId}`);
  dispatchPointer(row, "pointerdown");
  dispatchPointer(row, "pointermove", 300, 120);
  const hint = screen.getByTestId("graph-member-drop-hint").textContent;
  dispatchPointer(row, "pointerup", 300, 120);
  return hint;
}

const pinOf = (pins: unknown, id: string) => (pins as SerializedPin[]).find((pin) => pin.id === id);

beforeEach(() => {
  harness.kind = "scene";
  harness.path = "assets/Level.scene.hasset";
  snap.target = null;
});

afterEach(() => {
  cleanup();
  applySceneChange.mockClear();
  valueDrag.move.mockClear();
  valueDrag.drop.mockClear();
  valueDrag.end.mockClear();
});

describe("Dragging a value onto an input", () => {
  it("names the Get while snapped and hands the canvas the Get to wire, with no Get or Set choice", () => {
    snap.target = { nodeId: "mul", pinId: "a" };
    renderPanel();
    expect(dragToGraph("var-speed")).toBe("+Get Speed");
    expect(valueDrag.move).toHaveBeenLastCalledWith(300, 120, expect.objectContaining({ id: "value", direction: "out", type: { kind: "float" } }));
    expect(valueDrag.drop).toHaveBeenCalledTimes(1);
    const [x, y, node, pinId] = valueDrag.drop.mock.calls[0]!;
    expect([x, y, pinId]).toEqual([300, 120, "value"]);
    expect(node).toMatchObject({ type: "variables.get", data: { title: "Get Speed", variableId: "var-speed" } });
    expect(pinOf(node.data.__pins, "value")?.type).toEqual({ kind: "float" });
    expect(screen.queryByTestId("member-access-chooser")).toBeNull();
    // The canvas commits the node and its wire; the panel adds nothing of its own.
    expect(applySceneChange).not.toHaveBeenCalled();
    expect(valueDrag.end).toHaveBeenCalled();
  });

  it("drops a Scene Actors row snapped to an input as its Get <Actor>", () => {
    snap.target = { nodeId: "mul", pinId: "target" };
    renderPanel();
    fireEvent.click(screen.getByTestId("tree-disclosure-section-scene-actors"));
    expect(dragToGraph("scene-actor:hero")).toBe("+Get Hero");
    const node = valueDrag.drop.mock.calls[0]![2];
    expect(node).toMatchObject({ type: OWNED_ACTOR_GET_NODE_ID, data: { sceneActorId: "hero", title: "Get Hero" } });
    expect(applySceneChange).not.toHaveBeenCalled();
  });

  it("keeps the usual drop away from an input: the Get or Set choice at the pointer", () => {
    renderPanel();
    expect(dragToGraph("var-speed")).toBe("+Add Node");
    expect(valueDrag.drop).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("member-access-get"));
    expect(applySceneChange).toHaveBeenCalledTimes(1);
    const [node] = applySceneChange.mock.calls[0]![1].script!.nodes;
    expect(node).toMatchObject({ type: "variables.get", position: { x: 100, y: 120 } });
  });

  it("never snaps a function", () => {
    snap.target = { nodeId: "mul", pinId: "a" };
    renderPanel();
    expect(dragToGraph("fn-jump")).toBe("+Add Node");
    expect(valueDrag.move).not.toHaveBeenCalled();
    expect(valueDrag.drop).not.toHaveBeenCalled();
    expect(applySceneChange).toHaveBeenCalledTimes(1);
  });
});
