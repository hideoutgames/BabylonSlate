import { useEffect, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createDefaultScene, documentId } from "@haptic/core";
import type { EditorCameraSessionState } from "@haptic/render";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { useValidation, ValidationProvider } from "../context/validation-context";
import type { Diagnostic } from "@haptic/scripting";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { useSceneEditing } from "../context/scene-editing-context";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import {
  DocumentService,
  type DocumentIdentityListener,
} from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import { DocumentWorkspace } from "./document-workspace";

const state = vi.hoisted(() => ({
  service: null as unknown as import("../services/document-service").DocumentService,
  /** Workspaces the P18 working set keeps mounted; null mounts every open tab. */
  mounted: null as Set<string> | null,
  passthrough: ({ children }: { children: ReactNode }) => children,
  selectComponent: vi.fn(),
  setSceneMode: vi.fn(),
  /** What a project search result still has to show. */
  search: { pendingTarget: null as import("@haptic/assets").SearchOpenTarget | null, clearPendingTarget: vi.fn() },
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => {
  const { tabOrder, activeDocumentId } = state.service.getState();
  return {
    tabOrder: [...tabOrder],
    activeDocumentId,
    openDocuments: state.service.getOpenDocumentsOrdered(),
    projectDocument: { metadata: { name: "Test" }, settings: { editorUtilityObjects: [] } },
    assetRegistry: null,
    sourceControl: { enabled: false, lockPrompt: [], isDocumentReadOnly: () => false },
    registerDockviewApi: () => {},
    captureLayoutForId: () => {},
    unregisterDockviewApi: () => {},
    setSceneMode: state.setSceneMode,
  };
}));
vi.mock("../lib/document-working-set", () => ({
  useDocumentWorkingSet: (tabIds: readonly string[]) =>
    state.mounted ?? new Set(tabIds),
}));
// Isolate the workspace from engine sessions and DockView mounting.
vi.mock("../context/audio-reverb-bake-context", () => ({
  AudioReverbBakeProvider: state.passthrough,
}));
vi.mock("../context/scene-tools-context", () => ({
  SceneToolsProvider: state.passthrough,
}));
vi.mock("../context/nav-bake-context", () => ({
  NavBakeProvider: state.passthrough,
}));
vi.mock("../context/prefab-editing-context", () => ({
  PrefabEditingProvider: state.passthrough,
  usePrefabEditing: () => ({ setSelectedId: state.selectComponent }),
  useOptionalPrefabEditing: () => null,
}));
vi.mock("../context/project-search-context", () => ({
  useProjectSearch: () => state.search,
}));
vi.mock("../shell/dockview-shell", () => ({
  DockviewShell: () => <ViewProbe />,
}));
vi.mock("./document-lock-banner", () => ({ DocumentLockBanner: () => null }));

const orbit: EditorCameraSessionState = {
  pose3d: { target: { x: 3, y: 4, z: 5 }, alpha: 1.2, beta: 0.8, radius: 10 },
  pose2d: null,
};
const topDown: EditorCameraSessionState = {
  pose3d: { target: { x: 0, y: 0, z: 0 }, alpha: 0, beta: 0.1, radius: 30 },
  pose2d: null,
};

/**
 * Stands in for a document's viewport and graph canvas: the editor camera is
 * imported when the engine starts after mount and exported when the engine is
 * released on unmount; graph pan/zoom is read at render and saved on move end.
 */
function ViewProbe() {
  const { documentId: id } = useDocumentWorkspace();
  const { saveEditorCameraPose, loadEditorCameraPose, selectedActorIds } = useSceneEditing();
  const { sessionViewport, onSessionViewportChange } = useGraphSessionViewport(id);
  const { setSelectedMemberId } = useGraphEditing();
  const { selectedMemberId } = useGraphSelection();
  const liveCamera = useRef<EditorCameraSessionState | null>(null);
  const [restored, setRestored] = useState<EditorCameraSessionState | null>(null);
  useEffect(() => {
    liveCamera.current = loadEditorCameraPose();
    setRestored(liveCamera.current);
    return () => {
      if (liveCamera.current) saveEditorCameraPose(liveCamera.current);
    };
  }, [loadEditorCameraPose, saveEditorCameraPose]);
  return (
    <div data-testid={`view:${id}`}>
      <span data-testid="selected">{selectedActorIds.join(",")}</span>
      <button type="button" data-testid="member" onClick={() => setSelectedMemberId("health")}>{selectedMemberId}</button>
      <span data-testid="camera">
        {restored ? `radius ${restored.pose3d?.radius}` : "default"}
      </span>
      <span data-testid="graph">
        {sessionViewport
          ? `${sessionViewport.x},${sessionViewport.y} @ ${sessionViewport.zoom}`
          : "fit"}
      </span>
      <button type="button" onClick={() => { liveCamera.current = orbit; }}>
        Orbit
      </button>
      <button type="button" onClick={() => { liveCamera.current = topDown; }}>
        Top Down
      </button>
      <button
        type="button"
        onClick={() => onSessionViewportChange({ x: 12, y: 34, zoom: 0.75 })}
      >
        Pan
      </button>
    </div>
  );
}

const project = {
  loadDocument: async (kind: string) =>
    kind === "scene" ? createDefaultScene() : { nodes: [], edges: [] },
} as unknown as ProjectService;

const subscribeDocumentIdentity = (listener: DocumentIdentityListener) =>
  state.service.onIdentityChange(listener);

/** One project session: EditorRoute's provider around the document workspace. */
function editor() {
  return (
    <EditorSessionStateProvider subscribeDocumentIdentity={subscribeDocumentIdentity}>
      <DocumentWorkspace />
    </EditorSessionStateProvider>
  );
}

function open(kind: "graph" | "scene", path: string) {
  return state.service.openDocument(project, { kind, path, label: path });
}

function view(id: string) {
  return within(screen.getByTestId(`view:${id}`));
}

const HERO = "assets/Hero.class.hasset";
const heroId = documentId({ kind: "graph", path: HERO });

beforeEach(() => {
  state.service = new DocumentService();
  state.mounted = null;
  state.search.pendingTarget = null;
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("document view state across workspace remounts", () => {
  it("restores a Class tab's camera and graph pan/zoom after its idle-unmounted workspace remounts", async () => {
    await open("graph", HERO);
    const { rerender } = render(editor());
    fireEvent.click(view(heroId).getByText("Orbit"));
    fireEvent.click(view(heroId).getByText("Pan"));

    state.mounted = new Set();
    rerender(editor());
    expect(screen.queryByTestId(`view:${heroId}`)).toBeNull();

    state.mounted = null;
    rerender(editor());
    expect(view(heroId).getByTestId("camera").textContent).toBe("radius 10");
    expect(view(heroId).getByTestId("graph").textContent).toBe("12,34 @ 0.75");
  });

  it("restores a Scene's camera after opening another Scene closed it", async () => {
    const levelA = "assets/LevelA.scene.hasset";
    const levelB = "assets/LevelB.scene.hasset";
    const levelAId = documentId({ kind: "scene", path: levelA });
    await open("scene", levelA);
    const { rerender } = render(editor());
    fireEvent.click(view(levelAId).getByText("Orbit"));

    await open("scene", levelB);
    rerender(editor());
    expect(screen.queryByTestId(`view:${levelAId}`)).toBeNull();
    expect(
      view(documentId({ kind: "scene", path: levelB })).getByTestId("camera").textContent,
    ).toBe("default");

    await open("scene", levelA);
    rerender(editor());
    expect(view(levelAId).getByTestId("camera").textContent).toBe("radius 10");
  });

  it("starts the next project session at defaults for the same document path", async () => {
    await open("graph", HERO);
    const { unmount } = render(editor());
    fireEvent.click(view(heroId).getByText("Orbit"));
    fireEvent.click(view(heroId).getByText("Pan"));
    unmount();

    state.service = new DocumentService();
    await open("graph", HERO);
    render(editor());
    expect(view(heroId).getByTestId("camera").textContent).toBe("default");
    expect(view(heroId).getByTestId("graph").textContent).toBe("fit");
  });

  it("moves view state with a renamed Class, including the old workspace's camera save as it unmounts", async () => {
    const renamed = "assets/Characters/Hero.class.hasset";
    const renamedId = documentId({ kind: "graph", path: renamed });
    await open("graph", HERO);
    const { rerender } = render(editor());
    fireEvent.click(view(heroId).getByText("Orbit"));
    fireEvent.click(view(heroId).getByText("Pan"));

    state.service.repathDocument("graph", HERO, renamed);
    rerender(editor());
    expect(screen.queryByTestId(`view:${heroId}`)).toBeNull();
    expect(view(renamedId).getByTestId("camera").textContent).toBe("radius 10");
    expect(view(renamedId).getByTestId("graph").textContent).toBe("12,34 @ 0.75");

    // A new Class at the old path starts clean and keeps its own view.
    await open("graph", HERO);
    rerender(editor());
    expect(view(heroId).getByTestId("camera").textContent).toBe("default");
    expect(view(heroId).getByTestId("graph").textContent).toBe("fit");
    fireEvent.click(view(heroId).getByText("Top Down"));
    state.service.closeDocument(heroId);
    rerender(editor());
    await open("graph", HERO);
    rerender(editor());
    expect(view(heroId).getByTestId("camera").textContent).toBe("radius 30");
  });
});

describe("selection from a focused diagnostic", () => {
  /** Focuses a Play preparation row on the active document, as its navigation does. */
  function Focus({ diagnostic }: { diagnostic: Diagnostic }) {
    const { setFocusDiagnostic } = useValidation();
    return <button type="button" onClick={() => setFocusDiagnostic(diagnostic)}>Focus</button>;
  }
  const problem = (graphId: string, ids: Partial<Diagnostic>): Diagnostic => ({
    severity: "error", code: "play.missing_asset", message: "Missing", assetGuid: "", graphId, ...ids,
  });

  it("selects the Actor a focused row names in its Scene, and the component in its Class", async () => {
    const level = "assets/Level.scene.hasset";
    const levelId = documentId({ kind: "scene", path: level });
    await open("scene", level);
    const scene = (diagnostic: Diagnostic) => (
      <ValidationProvider scopeKey={levelId}>{editor()}<Focus diagnostic={diagnostic} /></ValidationProvider>
    );
    const { rerender, unmount } = render(scene(problem(levelId, { actorId: "guard", nodeId: "spawn" })));
    // A row on a script node goes to the node, not to an Actor.
    fireEvent.click(screen.getByText("Focus"));
    expect(view(levelId).getByTestId("selected").textContent).toBe("");
    rerender(scene(problem("scene:assets/Other.scene.hasset", { actorId: "guard" })));
    fireEvent.click(screen.getByText("Focus"));
    expect(view(levelId).getByTestId("selected").textContent).toBe("");
    rerender(scene(problem(levelId, { actorId: "guard", componentId: "rich" })));
    fireEvent.click(screen.getByText("Focus"));
    expect(view(levelId).getByTestId("selected").textContent).toBe("guard");
    expect(state.selectComponent).not.toHaveBeenCalled();
    unmount();

    await open("graph", HERO);
    render(<ValidationProvider scopeKey={heroId}>{editor()}<Focus diagnostic={problem(heroId, { componentId: "label" })} /></ValidationProvider>);
    fireEvent.click(screen.getByText("Focus"));
    expect(state.selectComponent).toHaveBeenCalledWith("label");
  });

  it("selects the Class member a focused row is about, and again once something else was selected", async () => {
    await open("graph", HERO);
    const row = problem("event", { assetGuid: HERO, memberId: "stats" });
    render(<ValidationProvider scopeKey={heroId}>{editor()}<Focus diagnostic={row} /></ValidationProvider>);
    const member = () => view(heroId).getByTestId("member");
    fireEvent.click(screen.getByText("Focus"));
    expect(member().textContent).toBe("stats");
    fireEvent.click(member());
    expect(member().textContent).toBe("health");
    fireEvent.click(screen.getByText("Focus"));
    expect(member().textContent).toBe("stats");
  });
});

describe("a project search result", () => {
  const level = "assets/Level.scene.hasset";
  const levelId = documentId({ kind: "scene", path: level });
  const selectedMembers = () => screen.getAllByTestId("member").map((element) => element.textContent);

  it("waits for its Scene's tab, then shows a script's variable in Script mode and an actor in Design", async () => {
    // The open Scene asks about its unsaved changes before this one opens.
    state.search.pendingTarget = { kind: "script-member", graphPath: level, host: "Scene", memberId: "speed" };
    const { rerender } = render(editor());
    expect(state.setSceneMode).not.toHaveBeenCalled();
    await open("scene", level);
    rerender(editor());
    expect(state.setSceneMode.mock.calls).toEqual([[levelId, "script"]]);
    expect(selectedMembers()).toEqual(["speed"]);
    expect(state.search.clearPendingTarget).toHaveBeenCalledTimes(1);

    state.setSceneMode.mockClear();
    state.service.setLayout(levelId, { sceneMode: "script" });
    state.search.pendingTarget = { kind: "scene-actor", scenePath: level, sceneType: "Scene", actorId: "guard" };
    rerender(editor());
    expect(state.setSceneMode.mock.calls).toEqual([[levelId, "design"]]);
    // Script mode keeps the viewport's docks mounted behind its own.
    expect(screen.getAllByTestId("selected").map((element) => element.textContent)).toEqual(["guard", "guard"]);
  });

  it("opens a function at its node, selecting no member, and leaves another Scene mode alone for an actor", async () => {
    await open("scene", level);
    state.service.setLayout(levelId, { sceneMode: "landscape" });
    state.search.pendingTarget = { kind: "scene-actor", scenePath: level, sceneType: "Scene", actorId: "guard" };
    const { rerender } = render(editor());
    expect(state.setSceneMode).not.toHaveBeenCalled();
    state.search.pendingTarget = { kind: "script-member", graphPath: level, host: "Scene", memberId: "open", nodeId: "open-input" };
    rerender(editor());
    expect(state.setSceneMode.mock.calls).toEqual([[levelId, "script"]]);
    expect(selectedMembers()).toEqual([""]);
  });

  it("selects a Class's variable without changing a Scene mode", async () => {
    await open("graph", HERO);
    state.search.pendingTarget = { kind: "script-member", graphPath: HERO, host: "Class", memberId: "lives" };
    render(editor());
    expect(selectedMembers()).toEqual(["lives"]);
    expect(state.setSceneMode).not.toHaveBeenCalled();
  });
});
