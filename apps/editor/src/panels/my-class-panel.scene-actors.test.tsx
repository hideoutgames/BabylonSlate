import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createActor, createDefaultScene, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { OWNED_ACTOR_GET_NODE_ID } from "@haptic/scripting-nodes";
import { useEffect } from "react";
import { MyClassPanel } from "./my-class-panel";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { GraphEditingProvider, useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { KeybindProvider } from "../context/keybind-context";
import { addClassMember } from "../lib/class-members";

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
      }, { path: "assets/Planet.class.hasset", header: { type: "Class", name: "Planet", guid: "planet", parentClass: "Actor" } }],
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

const canvas = {
  containsClientPoint: (clientX: number) => clientX >= 200,
  clientToFlow: (clientX: number, clientY: number) => ({ x: clientX - 200, y: clientY }),
  freeViewPosition: () => null,
};
function Canvas() {
  const { setCanvasDropApi } = useGraphEditing();
  useEffect(() => {
    setCanvasDropApi(canvas);
    return () => setCanvasDropApi(null);
  }, [setCanvasDropApi]);
  return null;
}
function Probe() {
  const { selectedMemberId, selectedNodeIds } = useGraphSelection();
  return <output data-testid="probe">{JSON.stringify({ member: selectedMemberId, nodes: selectedNodeIds })}</output>;
}

const panel = () => (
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

/** A Scene placing a Hero (a project Class) and a Lamp, whose script declares a variable named like the Lamp. */
function level(): SerializedScene {
  let script: SerializedGraph = { nodes: [], edges: [] };
  script = addClassMember(script, "variable", "Lamp", () => "var-lamp", { typeId: "float", defaultValue: 1 });
  return {
    ...createDefaultScene(),
    actors: [
      createActor("hero", "Hero", { classId: "HeroClass" }),
      createActor("lamp", "Lamp", {}),
    ],
    script,
  };
}

function renderPanel(content: unknown = level()) {
  harness.content = content;
  const view = render(panel());
  const tree = screen.getByTestId("my-blueprint-tree");
  tree.getBoundingClientRect = () => ({ top: 0, left: 0, right: 180, bottom: 400, width: 180, height: 400 }) as DOMRect;
  return view;
}

const rowLabels = () => screen.getAllByRole("treeitem").map((row) => row.getAttribute("data-testid")!.replace("tree-row-", ""));
const expandSceneActors = () => fireEvent.click(screen.getByTestId("tree-disclosure-section-scene-actors"));
const menuLabels = () =>
  screen.getAllByRole("menuitem").map((item) => item.querySelector(".context-menu-item-label")!.textContent);
const probe = () => JSON.parse(screen.getByTestId("probe").textContent!) as { member: string | null; nodes: string[] };
const lastScript = () => applySceneChange.mock.calls.at(-1)![1].script!;

beforeEach(() => {
  harness.kind = "scene";
  harness.path = "assets/Level.scene.hasset";
});

afterEach(() => {
  cleanup();
  applySceneChange.mockClear();
});

describe("Scene Actors in a Scene Script's Variables", () => {
  it("is collapsed by default after the script's own variables, and expanding it lists the actors in order", () => {
    renderPanel();
    const rows = rowLabels();
    expect(rows.indexOf("section-scene-actors")).toBeGreaterThan(rows.indexOf("var-lamp"));
    expect(rows).not.toContain("scene-actor:hero");
    expect(screen.getByTestId("tree-row-section-scene-actors").textContent).toContain("Scene Actors");
    expandSceneActors();
    const expanded = rowLabels();
    expect(expanded.slice(expanded.indexOf("section-scene-actors") + 1, expanded.indexOf("section-events")))
      .toEqual(["scene-actor:hero", "scene-actor:lamp"]);
    // The user's own Lamp variable and the Lamp actor are both listed.
    expect(expanded).toContain("var-lamp");
    expect(screen.getByTestId("class-var-type-scene-actor:hero")).toBeTruthy();
    expandSceneActors();
    expect(rowLabels()).not.toContain("scene-actor:hero");
  });

  it("offers only Get on an actor row, and Get adds Get <Actor> without declaring a variable", () => {
    renderPanel();
    expandSceneActors();
    fireEvent.contextMenu(screen.getByTestId("tree-row-scene-actor:hero"), { clientX: 20, clientY: 30 });
    expect(menuLabels()).toEqual(["Get", "Paste"]);
    act(() => {
      (screen.getAllByRole("menuitem").find((item) => item.textContent?.startsWith("Get")) as HTMLButtonElement).click();
    });
    const script = lastScript();
    expect(script.nodes.map((node) => [node.type, node.data.sceneActorId, node.data.sceneActorName, node.data.sceneActorClassId, node.data.title]))
      .toEqual([[OWNED_ACTOR_GET_NODE_ID, "hero", "Hero", "HeroClass", "Get Hero"]]);
    expect(script.members?.map((member) => member.id)).toEqual(["var-lamp"]);
  });

  it("drops an actor row on the graph as Get <Actor> at once, with no Get or Set choice", () => {
    renderPanel();
    expandSceneActors();
    const row = screen.getByTestId("tree-row-scene-actor:lamp");
    dispatchPointer(row, "pointerdown");
    dispatchPointer(row, "pointermove", 300, 120);
    dispatchPointer(row, "pointerup", 300, 120);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(applySceneChange).toHaveBeenCalledTimes(1);
    const [node] = lastScript().nodes;
    expect(node).toMatchObject({ type: OWNED_ACTOR_GET_NODE_ID, position: { x: 100, y: 120 },
      data: { sceneActorId: "lamp", sceneActorName: "Lamp", sceneActorClassId: "Actor" } });
  });

  it("selects an actor row with nothing to edit and never renames it", () => {
    renderPanel();
    expandSceneActors();
    const row = screen.getByTestId("tree-row-scene-actor:hero");
    dispatchPointer(row, "pointerdown");
    dispatchPointer(row, "pointerup");
    expect(probe()).toEqual({ member: "scene-actor:hero", nodes: [] });
    fireEvent.keyDown(screen.getByRole("tree"), { key: "F2" });
    expect(screen.queryByTestId("tree-rename-scene-actor:hero")).toBeNull();
    expect(applySceneChange).not.toHaveBeenCalled();
  });

  it("follows the open Scene: a renamed actor renames its row", () => {
    const view = renderPanel();
    expandSceneActors();
    const renamed = level();
    renamed.actors[0] = { ...renamed.actors[0]!, name: "Knight" };
    harness.content = renamed;
    view.rerender(panel());
    expect(screen.getByTestId("tree-row-scene-actor:hero").textContent).toContain("Knight");
  });

  it("is omitted when the Scene places no actors, and in a Class", () => {
    renderPanel({ ...level(), actors: [] });
    expect(rowLabels()).not.toContain("section-scene-actors");
    cleanup();
    harness.kind = "graph";
    harness.path = "assets/Level.class.hasset";
    renderPanel({ nodes: [], edges: [], actors: level().actors });
    expect(rowLabels()).not.toContain("section-scene-actors");
  });

  // A never-edited script has no saved graph; the Event Graph shows its seeded events, auto-disabled. A Class panel
  // write must start from that graph, or the events vanish once the script is saved.
  describe("on a Scene Layer whose script was never edited", () => {
    const unscripted = () => {
      const { script: _script, ...rest } = level();
      void _script;
      return rest;
    };
    const seededEvents = (script: SerializedGraph) =>
      script.nodes
        .filter((node) => node.type.startsWith("flow.event."))
        .map((node) => [node.id, node.type, node.data.autoDisabled]);

    beforeEach(() => {
      harness.kind = "scene-layer";
      harness.path = "assets/Hud.scenelayer.hasset";
    });

    it("keeps the default events when an actor row is dropped on the graph", () => {
      renderPanel(unscripted());
      expandSceneActors();
      const row = screen.getByTestId("tree-row-scene-actor:lamp");
      dispatchPointer(row, "pointerdown");
      dispatchPointer(row, "pointermove", 300, 120);
      dispatchPointer(row, "pointerup", 300, 120);
      const script = lastScript();
      expect(seededEvents(script)).toEqual([
        ["event-begin-play", "flow.event.beginPlay", true],
        ["event-tick", "flow.event.tick", true],
      ]);
      expect(script.nodes.filter((node) => node.type === OWNED_ACTOR_GET_NODE_ID).map((node) => node.data.sceneActorId))
        .toEqual(["lamp"]);
    });

    it("keeps the default events when a variable is added", async () => {
      renderPanel(unscripted());
      fireEvent.click(screen.getByTestId("class-add-variables"));
      fireEvent.click(await screen.findByTestId("search-item-int"));
      const script = lastScript();
      expect(seededEvents(script)).toEqual([
        ["event-begin-play", "flow.event.beginPlay", true],
        ["event-tick", "flow.event.tick", true],
      ]);
      expect(script.members?.filter((member) => member.kind === "variable").map((member) => member.name))
        .toEqual(["NewVariable"]);
    });

    it("adds an Object variable of the Class its type search finds", async () => {
      renderPanel(unscripted());
      fireEvent.click(screen.getByTestId("class-add-variables"));
      const query = await screen.findByTestId("class-add-variables-menu-query");
      expect(screen.queryByTestId("search-item-class:Planet")).toBeNull();
      // The Object type adds the base Class itself.
      fireEvent.change(query, { target: { value: "Object" } });
      expect(screen.queryByTestId("search-item-class:Object")).toBeNull();
      fireEvent.change(query, { target: { value: "planet" } });
      fireEvent.click(screen.getByTestId("search-item-class:Planet"));
      expect(lastScript().members?.filter((member) => member.kind === "variable"))
        .toEqual([expect.objectContaining({ typeId: "object", typeClassId: "Planet" })]);
      expect(lastScript().members?.at(-1)).not.toHaveProperty("defaultValue");
    });
  });

  it("lists a Scene Layer's actors in its Scene Layer Script", () => {
    harness.kind = "scene-layer";
    harness.path = "assets/Hud.scenelayer.hasset";
    renderPanel();
    expandSceneActors();
    expect(rowLabels()).toContain("scene-actor:lamp");
  });
});
