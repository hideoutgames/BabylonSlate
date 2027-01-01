import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createDefaultScene, identitySerializedTransform, type SerializedScene } from "@haptic/core";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { ViewportToolbar } from "./viewport-toolbar";
import { SceneToolsProvider, useSceneTools } from "../context/scene-tools-context";
import type { ViewportBrush } from "./viewport-brush-controls";
import { KeybindProvider } from "../context/keybind-context";
import { AppSettingsProvider } from "../context/app-settings-context";
import { defaultEngineSettings } from "@haptic/vfs";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const harness = vi.hoisted(() => ({
  gizmoTool: "translate" as "none" | "translate" | "rotate" | "scale",
  setGizmoTool: vi.fn(),
  gizmoSpace: "world" as "world" | "local",
  setGizmoSpace: vi.fn(),
  snapEnabled: false,
  setSnapEnabled: vi.fn(),
  joystickEnabled: false,
  gridVisible: true,
  setGridVisible: vi.fn(),
  navmeshVisible: false,
  setNavmeshVisible: vi.fn(),
  collisionsVisible: false,
  setCollisionsVisible: vi.fn(),
  outlinesVisible: true,
  setOutlinesVisible: vi.fn(),
  pixelArtVisible: true,
  setPixelArtVisible: vi.fn(),
  dragSelectActive: false,
  setDragSelectActive: vi.fn(),
  viewportMode: "3d" as "2d" | "3d",
  setViewportMode: vi.fn(),
  previewGameCamera: false,
  setPreviewGameCamera: vi.fn(),
  pivotAroundCenter: false,
  setPivotAroundCenter: vi.fn(),
  viewportShadingMode: "pbr" as "pbr" | "unlit" | "wireframe",
  setViewportShadingMode: vi.fn(),
  selectActor: vi.fn(),
  scene: null as SerializedScene | null,
  documentKind: "scene" as "scene" | "scene-layer" | "graph",
  gridSize: 1,
  snapTranslate: 1,
  snapRotateDeg: 15,
  snapScale: 0.25,
  patchPrefs: vi.fn(async () => {}),
  applySceneChange: vi.fn(async () => true),
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: "scene:assets/Main.scene.hasset",
  }),
}));

vi.mock("../lib/viewport-engine-prefs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/viewport-engine-prefs")>()),
  patchEngineViewportPrefs: harness.patchPrefs,
  useEditorViewportPrefs: () => ({
    gridSize: harness.gridSize,
    snapTranslate: harness.snapTranslate,
    snapRotateDeg: harness.snapRotateDeg,
    snapScale: harness.snapScale,
    flySpeed: 8,
    editorTextureLodEnabled: true,
    editorTextureLodQuality: 1,
    showFps: false,
    joystickEnabled: harness.joystickEnabled,
  }),
}));

vi.mock("../context/scene-editing-context", () => ({
  useOptionalSceneEditing: () => null,
  useSceneEditing: () => ({
    gizmoTool: harness.gizmoTool,
    setGizmoTool: harness.setGizmoTool,
    gizmoSpace: harness.gizmoSpace,
    setGizmoSpace: harness.setGizmoSpace,
    snapEnabled: harness.snapEnabled,
    setSnapEnabled: harness.setSnapEnabled,
    gridVisible: harness.gridVisible,
    setGridVisible: harness.setGridVisible,
    navmeshVisible: harness.navmeshVisible,
    setNavmeshVisible: harness.setNavmeshVisible,
    collisionsVisible: harness.collisionsVisible,
    setCollisionsVisible: harness.setCollisionsVisible,
    outlinesVisible: harness.outlinesVisible,
    setOutlinesVisible: harness.setOutlinesVisible,
    pixelArtVisible: harness.pixelArtVisible,
    setPixelArtVisible: harness.setPixelArtVisible,
    dragSelectActive: harness.dragSelectActive,
    setDragSelectActive: harness.setDragSelectActive,
    viewportMode: harness.viewportMode,
    setViewportMode: harness.setViewportMode,
    previewGameCamera: harness.previewGameCamera,
    setPreviewGameCamera: harness.setPreviewGameCamera,
    pivotAroundCenter: harness.pivotAroundCenter,
    setPivotAroundCenter: harness.setPivotAroundCenter,
    viewportShadingMode: harness.viewportShadingMode,
    setViewportShadingMode: harness.setViewportShadingMode,
    selectActor: harness.selectActor,
  }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "scene:assets/Main.scene.hasset",
      ref: {
        kind: harness.documentKind,
        path: "assets/Main.scene.hasset",
        label: "Main Scene",
      },
      content: harness.scene,
      layout: null,
      dirty: false,
    },
  ],
  applySceneChange: harness.applySceneChange,
})));

beforeEach(() => {
  harness.gizmoTool = "translate";
  harness.gizmoSpace = "world";
  harness.snapEnabled = false;
  harness.joystickEnabled = false;
  harness.gridVisible = true;
  harness.navmeshVisible = false;
  harness.collisionsVisible = false;
  harness.outlinesVisible = true;
  harness.pixelArtVisible = true;
  harness.dragSelectActive = false;
  harness.viewportMode = "3d";
  harness.previewGameCamera = false;
  harness.pivotAroundCenter = false;
  harness.viewportShadingMode = "pbr";
  harness.scene = createDefaultScene();
  harness.documentKind = "scene";
  harness.gridSize = 1;
  harness.snapTranslate = 1;
  harness.snapRotateDeg = 15;
  harness.snapScale = 0.25;
  harness.patchPrefs.mockClear();
  harness.setGizmoTool.mockClear();
  harness.setSnapEnabled.mockClear();
  harness.setGridVisible.mockClear();
  harness.setNavmeshVisible.mockClear();
  harness.setCollisionsVisible.mockClear();
  harness.setOutlinesVisible.mockClear();
  harness.setDragSelectActive.mockClear();
  harness.setViewportMode.mockClear();
  harness.setPreviewGameCamera.mockClear();
  harness.setPivotAroundCenter.mockClear();
  harness.setViewportShadingMode.mockClear();
  harness.applySceneChange.mockClear();
  harness.selectActor.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderToolbar(
  props: {
    testIdPrefix?: string;
    showDragSelect?: boolean;
    showViewportModeToggle?: boolean;
    showGizmoTools?: boolean;
    showPixelArt?: boolean;
    onDrop?: () => void;
    dropDisabled?: boolean;
    onResetCamera?: () => void;
    resetCameraDisabled?: boolean;
  } = {},
) {
  return render(
    <TooltipProvider>
      <ViewportToolbar {...props} />
    </TooltipProvider>,
  );
}

const GIZMO_LABELS = [
  { id: "none", label: "Select" },
  { id: "translate", label: "Move" },
  { id: "rotate", label: "Rotate" },
  { id: "scale", label: "Scale" },
] as const;

describe("ViewportToolbar", () => {
  it("uses customized chords for both scene edits and shortcut hints", async () => {
    const store = new MemoryAppSettingsStore();
    await store.save({ ...defaultEngineSettings(), keybinds: {
      "viewport.toggleSnap": ["Shift+H"], "viewport.toggleGrid": ["Shift+J"],
    } });
    render(<AppSettingsProvider store={store}><KeybindProvider><TooltipProvider>
      <ViewportToolbar />
    </TooltipProvider></KeybindProvider></AppSettingsProvider>);
    await waitFor(() => expect(screen.getByTestId("gizmo-snap-toggle").getAttribute("aria-keyshortcuts")).toBe("Shift+H"));
    fireEvent.keyDown(document.body, { key: "g", code: "KeyG" });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "H", code: "KeyH", shiftKey: true });
    expect(harness.applySceneChange).toHaveBeenCalledWith("scene:assets/Main.scene.hasset", expect.objectContaining({
      settings: expect.objectContaining({ grid: expect.objectContaining({ snapEnabled: true }) }),
    }));
    fireEvent.keyDown(document.body, { key: "J", code: "KeyJ", shiftKey: true });
    expect(harness.applySceneChange).toHaveBeenLastCalledWith("scene:assets/Main.scene.hasset", expect.objectContaining({
      settings: expect.objectContaining({ grid: expect.objectContaining({ showGrid: false }) }),
    }));
    fireEvent.click(screen.getByTestId("viewport-view"));
    const grid = screen.getByTestId("viewport-show-grid-toggle");
    expect(grid.getAttribute("aria-keyshortcuts")).toBe("Shift+J");
    expect(grid.querySelector('[data-slot="shortcut-keys"]')?.textContent).toBe("J");
  });

  it("cycles Move, Rotate and Scale on Space, but leaves Space to a focused toolbar button", () => {
    const view = render(<KeybindProvider><TooltipProvider>
      <ViewportToolbar />
    </TooltipProvider></KeybindProvider>);
    const space = { key: " ", code: "Space" };
    for (const [current, next] of [["translate", "rotate"], ["rotate", "scale"], ["scale", "translate"]] as const) {
      harness.gizmoTool = current;
      view.rerender(<KeybindProvider><TooltipProvider><ViewportToolbar /></TooltipProvider></KeybindProvider>);
      harness.setGizmoTool.mockClear();
      fireEvent.keyDown(document.body, space);
      expect(harness.setGizmoTool).toHaveBeenCalledExactlyOnceWith(next);
    }
    // Move is current, so a cycle would pick Rotate; Space on the focused Scale button presses Scale instead.
    harness.gizmoTool = "translate";
    view.rerender(<KeybindProvider><TooltipProvider><ViewportToolbar /></TooltipProvider></KeybindProvider>);
    harness.setGizmoTool.mockClear();
    const scale = screen.getByRole("button", { name: "Scale" });
    scale.focus();
    fireEvent.keyDown(scale, space);
    fireEvent.keyUp(scale, space);
    expect(harness.setGizmoTool).not.toHaveBeenCalledWith("rotate");
  });

  it("picks the Select tool on Q and toggles Drag Select on B, each without the other", () => {
    harness.gizmoTool = "translate";
    render(<KeybindProvider><TooltipProvider>
      <ViewportToolbar />
    </TooltipProvider></KeybindProvider>);
    expect(screen.getByRole("button", { name: "Select" }).getAttribute("aria-keyshortcuts")).toBe("Q");
    expect(screen.getByTestId("viewport-drag-select").getAttribute("aria-keyshortcuts")).toBe("B");
    fireEvent.keyDown(document.body, { key: "q", code: "KeyQ" });
    expect(harness.setGizmoTool).toHaveBeenCalledExactlyOnceWith("none");
    expect(harness.setDragSelectActive).not.toHaveBeenCalled();
    harness.setGizmoTool.mockClear();
    fireEvent.keyDown(document.body, { key: "b", code: "KeyB" });
    expect(harness.setDragSelectActive).toHaveBeenCalledExactlyOnceWith(true);
    expect(harness.setGizmoTool).not.toHaveBeenCalled();
  });

  it("keeps unavailable viewport actions disabled when their keys are pressed", () => {
    const drop = vi.fn();
    const view = render(<KeybindProvider><TooltipProvider>
      <ViewportToolbar showDragSelect={false} showViewportModeToggle={false} onDrop={drop} dropDisabled />
    </TooltipProvider></KeybindProvider>);
    fireEvent.keyDown(document.body, { key: "End", code: "End" });
    fireEvent.keyDown(document.body, { key: "b", code: "KeyB" });
    fireEvent.keyDown(document.body, { key: "v", code: "KeyV", altKey: true });
    expect(drop).not.toHaveBeenCalled();
    expect(harness.setDragSelectActive).not.toHaveBeenCalled();
    expect(harness.setViewportMode).not.toHaveBeenCalled();
    view.rerender(<KeybindProvider><TooltipProvider>
      <ViewportToolbar onDrop={drop} dropDisabled={false} />
    </TooltipProvider></KeybindProvider>);
    fireEvent.keyDown(document.body, { key: "End", code: "End" });
    expect(drop).toHaveBeenCalledOnce();
  });

  it("opens snap settings by right-click without toggling, and a press outside keeps valid edits", async () => {
    harness.scene!.settings.grid.tileSize = 4;
    harness.scene!.settings.grid.snapTranslate = 0.5;
    harness.scene!.settings.grid.snapRotateDeg = 45;
    harness.scene!.settings.grid.snapScale = 0.1;
    renderToolbar();
    const snap = screen.getByTestId("gizmo-snap-toggle");
    fireEvent.contextMenu(snap);
    expect(screen.getByLabelText("Rotation Snap")).toHaveProperty(
      "value",
      "45°",
    );
    expect(screen.getByLabelText("Scale Snap")).toHaveProperty("value", "0.1");
    // Unchanged values close without writing the scene.
    fireEvent.pointerDown(document.body);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.contextMenu(snap);
    fireEvent.change(screen.getByLabelText("Grid Size"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Grid Snap"), { target: { value: "2" } });
    fireEvent.pointerDown(document.body);
    expect(harness.setSnapEnabled).not.toHaveBeenCalled();
    expect(harness.applySceneChange).toHaveBeenCalledOnce();
    expect(harness.applySceneChange).toHaveBeenLastCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({
          grid: expect.objectContaining({ tileSize: 8, snapTranslate: 2, snapScale: 0.1 }),
        }),
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("viewport-grid-size-dialog")).toBeNull());
    fireEvent.click(snap, { detail: 0 });
    expect(harness.setSnapEnabled).toHaveBeenCalledWith(true);
  });

  it("edits Grid Settings in a flyout beside the Settings menu and applies them when the menu closes", async () => {
    harness.scene!.settings.grid.snapRotateDeg = 15;
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(await screen.findByTestId("viewport-grid-size"));
    const panel = await screen.findByTestId("viewport-grid-settings-panel");
    const rotation = within(panel).getByLabelText("Rotation Snap") as HTMLInputElement;
    expect(rotation.value).toBe("15°");
    expect(within(panel).queryByRole("button")).toBeNull();
    fireEvent.change(rotation, { target: { value: "30°" } });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.keyDown(rotation, { key: "Enter" });
    expect(harness.applySceneChange).toHaveBeenLastCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({ grid: expect.objectContaining({ snapRotateDeg: 30 }) }),
      }),
    );
  });

  it("edits Camera Speed in a flyout beside the Settings menu, with no dialog, and never saves an invalid draft", async () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(await screen.findByTestId("viewport-camera-speed"));
    const panel = await screen.findByTestId("viewport-camera-speed-panel");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Camera Speed" })).toBeNull();
    expect(within(panel).queryByRole("button")).toBeNull();
    const speed = within(panel).getByLabelText("Camera Speed") as HTMLInputElement;
    expect(speed.value).toBe("8");
    fireEvent.change(speed, { target: { value: "abc" } });
    fireEvent.keyDown(speed, { key: "Enter" });
    expect(harness.patchPrefs).not.toHaveBeenCalled();
    fireEvent.change(speed, { target: { value: "12.5" } });
    expect(harness.patchPrefs).not.toHaveBeenCalled();
    fireEvent.keyDown(speed, { key: "Enter" });
    expect(harness.patchPrefs).toHaveBeenCalledExactlyOnceWith({ viewportFlySpeed: 12.5 });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("opens Camera Speed under Game Camera on right-click without toggling it, and a press outside applies the edit", async () => {
    renderToolbar();
    const gameCamera = screen.getByTestId("viewport-game-camera-toggle");
    fireEvent.contextMenu(gameCamera);
    const popup = screen.getByRole("dialog", { name: "Camera Speed" });
    const speed = within(popup).getByLabelText("Camera Speed") as HTMLInputElement;
    expect(speed.value).toBe("8");
    // Unchanged, it closes without writing.
    fireEvent.pointerDown(document.body);
    expect(harness.patchPrefs).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Camera Speed" })).toBeNull());
    fireEvent.contextMenu(gameCamera);
    fireEvent.change(
      within(screen.getByRole("dialog", { name: "Camera Speed" })).getByLabelText("Camera Speed"),
      { target: { value: "20" } },
    );
    fireEvent.pointerDown(document.body);
    expect(harness.patchPrefs).toHaveBeenCalledExactlyOnceWith({ viewportFlySpeed: 20 });
    expect(harness.setPreviewGameCamera).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Camera Speed" })).toBeNull());
    expect(screen.queryByRole("dialog", { name: "Grid Settings" })).toBeNull();
  });

  it("opens Camera Speed on a stationary touch hold on Game Camera and consumes its release click", () => {
    vi.useFakeTimers();
    renderToolbar();
    const gameCamera = screen.getByTestId("viewport-game-camera-toggle");
    fireEvent.pointerDown(gameCamera, {
      pointerType: "touch",
      isPrimary: true,
      pointerId: 5,
      clientX: 20,
      clientY: 20,
    });
    act(() => vi.advanceTimersByTime(499));
    expect(screen.queryByRole("dialog", { name: "Camera Speed" })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("dialog", { name: "Camera Speed" })).toBeTruthy();
    fireEvent.pointerUp(gameCamera, { pointerType: "touch", pointerId: 5 });
    fireEvent.click(gameCamera, { detail: 1 });
    expect(harness.setPreviewGameCamera).not.toHaveBeenCalled();
  });

  it("disables Game Camera, and shows it off, while the Scene has no Default Camera", async () => {
    harness.scene!.settings.defaultCameraActorId = null;
    harness.previewGameCamera = true;
    renderToolbar();
    const gameCamera = screen.getByTestId("viewport-game-camera-toggle");
    expect([gameCamera.getAttribute("aria-disabled"), gameCamera.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
    fireEvent.click(gameCamera);
    expect(harness.setPreviewGameCamera).not.toHaveBeenCalled();
    // Camera Speed stays in reach.
    fireEvent.contextMenu(gameCamera);
    expect(screen.getByRole("dialog", { name: "Camera Speed" })).toBeTruthy();
  });

  it("toggles Game Camera on a quick tap and opens nothing", () => {
    vi.useFakeTimers();
    renderToolbar();
    const gameCamera = screen.getByTestId("viewport-game-camera-toggle");
    fireEvent.pointerDown(gameCamera, { pointerType: "touch", isPrimary: true, pointerId: 6, clientX: 20, clientY: 20 });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.pointerUp(gameCamera, { pointerType: "touch", pointerId: 6 });
    fireEvent.click(gameCamera, { detail: 1 });
    act(() => vi.advanceTimersByTime(600));
    expect(harness.setPreviewGameCamera).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on a stationary touch hold and consumes its release click", () => {
    vi.useFakeTimers();
    renderToolbar();
    const snap = screen.getByTestId("gizmo-snap-toggle");
    fireEvent.pointerDown(snap, {
      pointerType: "touch",
      isPrimary: true,
      pointerId: 4,
      clientX: 20,
      clientY: 20,
    });
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByRole("dialog", { name: "Grid Settings" })).toBeTruthy();
    fireEvent.pointerUp(snap, { pointerType: "touch", pointerId: 4 });
    fireEvent.click(snap, { detail: 1 });
    expect(harness.setSnapEnabled).not.toHaveBeenCalled();
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it.each(["move", "cancel", "release", "scroll", "unmount"])(
    "cancels a pending hold on %s",
    (reason) => {
      vi.useFakeTimers();
      const { unmount } = renderToolbar();
      const snap = screen.getByTestId("gizmo-snap-toggle");
      fireEvent.pointerDown(snap, {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 4,
        clientX: 20,
        clientY: 20,
      });
      if (reason === "move")
        fireEvent.pointerMove(document, {
          pointerId: 4,
          clientX: 40,
          clientY: 20,
        });
      if (reason === "cancel")
        fireEvent.pointerCancel(document, { pointerId: 4 });
      if (reason === "release") fireEvent.pointerUp(document, { pointerId: 4 });
      if (reason === "scroll") fireEvent.scroll(document);
      if (reason === "unmount") unmount();
      act(() => vi.advanceTimersByTime(600));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(harness.setSnapEnabled).not.toHaveBeenCalled();
    },
  );

  it("saves prefab snap steps to editor preferences without changing a scene", () => {
    harness.documentKind = "graph";
    harness.snapRotateDeg = 60;
    harness.snapScale = 0.2;
    renderToolbar({ testIdPrefix: "prefab-" });
    fireEvent.contextMenu(screen.getByTestId("prefab-gizmo-snap-toggle"));
    expect(screen.getByLabelText("Rotation Snap")).toHaveProperty(
      "value",
      "60°",
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Grid Size" }),
      { target: { value: "2" } },
    );
    fireEvent.change(screen.getByLabelText("Rotation Snap"), {
      target: { value: "45" },
    });
    fireEvent.change(screen.getByLabelText("Scale Snap"), {
      target: { value: "0.5" },
    });
    fireEvent.change(screen.getByLabelText("Grid Snap"), {
      target: { value: "0.25" },
    });
    fireEvent.pointerDown(document.body);
    expect(harness.patchPrefs).toHaveBeenCalledWith({
      viewportGridSize: 2,
      viewportSnapTranslate: 0.25,
      viewportSnapRotateDeg: 45,
      viewportSnapScale: 0.5,
    });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("exposes current snap increment and nondefault view state without opening settings", () => {
    harness.snapEnabled = true;
    harness.previewGameCamera = true;
    harness.viewportShadingMode = "wireframe";
    harness.scene!.settings.grid.snapTranslate = 2;
    harness.scene!.settings.grid.snapEnabled = true;
    renderToolbar();
    const snap = screen.getByRole("button", { name: "Snap Grid" });
    expect(snap.textContent).toBe("2");
    expect(snap.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("viewport-view").textContent).toContain("Wireframe");
    expect(screen.getByTestId("viewport-game-camera-toggle").getAttribute("aria-pressed")).toBe("true");
    for (const on of [snap, screen.getByTestId("viewport-game-camera-toggle")]) expect(on.classList).toContain("toolbar-island-tool");
    fireEvent.click(snap);
    expect(harness.setSnapEnabled).toHaveBeenCalledWith(false);
    expect(harness.applySceneChange).toHaveBeenCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({
          grid: expect.objectContaining({ snapEnabled: false }),
        }),
      }),
    );
  });

  it("shows the prefab translation increment independently of grid size", () => {
    harness.documentKind = "graph";
    harness.scene = null;
    harness.gridSize = 4;
    harness.snapTranslate = 0.5;
    renderToolbar();
    expect(screen.getByRole("button", { name: "Snap Grid" }).textContent).toBe(
      "0.5",
    );
  });

  it("shows the independent 2D movement snap and the selected tool increment", () => {
    harness.viewportMode = "2d";
    harness.scene!.settings.grid.tileSize = 3;
    harness.scene!.settings.grid.snapTranslate = 99;
    harness.scene!.settings.grid.snapRotateDeg = 30;
    harness.scene!.settings.grid.snapScale = 0.5;
    const { rerender } = renderToolbar();
    expect(screen.getByRole("button", { name: "Snap Grid" }).textContent).toBe(
      "99",
    );
    harness.gizmoTool = "rotate";
    rerender(
      <TooltipProvider>
        <ViewportToolbar />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Snap Grid" }).textContent).toBe(
      "30°",
    );
    harness.gizmoTool = "scale";
    rerender(
      <TooltipProvider>
        <ViewportToolbar />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Snap Grid" }).textContent).toBe(
      "0.5",
    );
  });

  it.each(GIZMO_LABELS)(
    "selects the $label gizmo from its named tool",
    ({ id, label }) => {
      harness.gizmoTool = id === "translate" ? "rotate" : "translate";
      renderToolbar();
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(harness.setGizmoTool).toHaveBeenCalledWith(id);
    },
  );

  it("toggles the gizmo between world and local space", () => {
    const { rerender } = renderToolbar();
    fireEvent.click(
      screen.getByRole("button", { name: "World Space; Switch to Local Space" }),
    );
    expect(harness.setGizmoSpace).toHaveBeenLastCalledWith("local");

    harness.gizmoSpace = "local";
    rerender(
      <TooltipProvider>
        <ViewportToolbar />
      </TooltipProvider>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Local Space; Switch to World Space" }),
    );
    expect(harness.setGizmoSpace).toHaveBeenLastCalledWith("world");
  });

  it("flips the viewport dimension from a press anywhere on the 2D / 3D switch", () => {
    const { rerender } = renderToolbar();
    expect(screen.getByTestId("viewport-mode-3d").getAttribute("data-active")).toBe("true");
    // The active segment is part of the same switch.
    fireEvent.click(screen.getByTestId("viewport-mode-3d"));
    expect(harness.setViewportMode).toHaveBeenCalledWith("2d");
    expect(harness.applySceneChange).toHaveBeenLastCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({ viewportMode: "2d" }),
    );

    harness.viewportMode = "2d";
    harness.scene!.viewportMode = "2d";
    rerender(
      <TooltipProvider>
        <ViewportToolbar />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("viewport-mode-2d").getAttribute("data-active")).toBe("true");
    fireEvent.click(screen.getByTestId("viewport-mode-3d"));
    expect(harness.setViewportMode).toHaveBeenLastCalledWith("3d");
    expect(harness.applySceneChange).toHaveBeenLastCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({ viewportMode: "3d" }),
    );
  });

  it.each(["scene", "scene-layer"] as const)(
    "toggles Snap Grid directly and persists it in a %s document",
    (documentKind) => {
      harness.documentKind = documentKind;
      renderToolbar();
      const snap = screen.getByRole("button", { name: "Snap Grid" });
      expect(snap.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(snap);
      expect(harness.setSnapEnabled).toHaveBeenCalledWith(true);
      expect(harness.applySceneChange).toHaveBeenCalledWith(
        "scene:assets/Main.scene.hasset",
        expect.objectContaining({
          settings: expect.objectContaining({
            grid: expect.objectContaining({ snapEnabled: true }),
          }),
        }),
      );
    },
  );

  it("shows prefab Snap Grid pressed and disables it without writing a scene", () => {
    harness.documentKind = "graph";
    harness.snapEnabled = true;
    renderToolbar({ testIdPrefix: "prefab-", showDragSelect: false });
    const snap = screen.getByTestId("prefab-gizmo-snap-toggle");
    expect(snap.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(snap);
    expect(harness.setSnapEnabled).toHaveBeenCalledWith(false);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Drop" })).toBeNull();
  });

  it.each([undefined, true])(
    "blocks Drop when dropDisabled is %s",
    (dropDisabled) => {
      const onDrop = vi.fn();
      renderToolbar({
        testIdPrefix: "prefab-",
        showDragSelect: false,
        onDrop,
        dropDisabled,
      });
      const drop = screen.getByRole("button", { name: "Drop" });
      expect(drop).toHaveProperty("disabled", true);
      fireEvent.click(drop);
      expect(onDrop).not.toHaveBeenCalled();
    },
  );

  it("opens Grid Settings from Settings with the saved scene tile size", () => {
    harness.scene = {
      ...createDefaultScene(),
      settings: {
        ...createDefaultScene().settings,
        grid: { ...createDefaultScene().settings.grid, tileSize: 2 },
      },
    };
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(screen.getByTestId("viewport-grid-size"));
    expect(screen.getByTestId("viewport-grid-settings-panel")).toBeTruthy();
    expect(screen.getByTestId("number-prompt-input")).toHaveProperty(
      "value",
      "2",
    );
  });

  it("saves independent grid and snap steps, including arithmetic on Enter", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(screen.getByTestId("viewport-grid-size"));
    fireEvent.change(screen.getByTestId("number-prompt-input"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Grid Snap"), {
      target: { value: "0.5" },
    });
    fireEvent.change(screen.getByTestId("scale-snap-input"), {
      target: { value: "0.5" },
    });
    fireEvent.change(screen.getByTestId("rotation-snap-input"), {
      target: { value: "30/2" },
    });
    fireEvent.keyDown(screen.getByTestId("rotation-snap-input"), {
      key: "Enter",
    });
    expect(harness.applySceneChange).toHaveBeenCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({
          grid: expect.objectContaining({
            tileSize: 4,
            snapTranslate: 0.5,
            snapRotateDeg: 15,
            snapScale: 0.5,
          }),
        }),
      }),
    );
  });

  it("never saves an invalid draft and saves an out-of-range one adjusted, on Enter", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(screen.getByTestId("viewport-grid-size"));
    fireEvent.change(screen.getByTestId("number-prompt-input"), {
      target: { value: "40/" },
    });
    fireEvent.keyDown(screen.getByTestId("number-prompt-input"), { key: "Enter" });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("number-prompt-input"), {
      target: { value: "0" },
    });
    fireEvent.keyDown(screen.getByTestId("number-prompt-input"), { key: "Enter" });
    expect(harness.applySceneChange).toHaveBeenCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({
          grid: expect.objectContaining({ tileSize: 0.0001 }),
        }),
      }),
    );
  });

  it("persists Show Navmesh onto the scene document", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-view"));
    fireEvent.click(screen.getByTestId("viewport-show-navmesh-toggle"));
    expect(harness.setNavmeshVisible).toHaveBeenCalledWith(true);
    expect(harness.applySceneChange).toHaveBeenCalledWith(
      "scene:assets/Main.scene.hasset",
      expect.objectContaining({
        settings: expect.objectContaining({ showNavmesh: true }),
      }),
    );
  });

  it("toggles Show Collisions without writing the scene document", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-view"));
    fireEvent.click(screen.getByTestId("viewport-show-collisions-toggle"));
    expect(harness.setCollisionsVisible).toHaveBeenCalledWith(true);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("shows Show Outlines on by default and toggles it by menu and Alt+O without writing the scene document", () => {
    render(<KeybindProvider><TooltipProvider><ViewportToolbar /></TooltipProvider></KeybindProvider>);
    fireEvent.click(screen.getByTestId("viewport-view"));
    const toggle = screen.getByTestId("viewport-show-outlines-toggle");
    expect(toggle.textContent).toContain("Show Outlines");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.getAttribute("aria-keyshortcuts")).toBe("Alt+O");
    fireEvent.click(toggle);
    expect(harness.setOutlinesVisible).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(document.body, { key: "o", code: "KeyO", altKey: true });
    expect(harness.setOutlinesVisible).toHaveBeenLastCalledWith(false);
    expect(harness.setOutlinesVisible).toHaveBeenCalledTimes(2);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("offers Show Pixel Art only in a Scene's own viewport whose Scene or project draws Pixel Art, and switches it for the view alone", () => {
    const view = renderToolbar({ showPixelArt: true });
    fireEvent.click(screen.getByTestId("viewport-view"));
    expect(screen.queryByTestId("viewport-show-pixel-art-toggle")).toBeNull();
    view.unmount();
    harness.scene = { ...createDefaultScene(), settings: { ...createDefaultScene().settings, pixelArt: { enabled: true } } };
    // A Prefab's or a Timeline Clip's preview, as a Scene Layer's tab: the mode is never drawn there.
    const preview = renderToolbar({ testIdPrefix: "prefab-" });
    fireEvent.click(screen.getByTestId("prefab-viewport-view"));
    expect(screen.queryByTestId("prefab-viewport-show-pixel-art-toggle")).toBeNull();
    preview.unmount();
    renderToolbar({ showPixelArt: true });
    fireEvent.click(screen.getByTestId("viewport-view"));
    const toggle = screen.getByTestId("viewport-show-pixel-art-toggle");
    expect(toggle.textContent).toContain("Show Pixel Art");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(harness.setPixelArtVisible).toHaveBeenLastCalledWith(false);
    // The view's own switch: the Scene's settings are untouched.
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("turns Show FPS on as an editor preference, off by default", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-view"));
    const toggle = screen.getByTestId("viewport-show-fps-toggle");
    expect(toggle.textContent).toBe("Show FPS");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(harness.patchPrefs).toHaveBeenCalledWith({ viewportShowFps: true });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("resets the editor camera from the View menu after the Show toggles, never writing the scene document", () => {
    const reset = vi.fn();
    renderToolbar({ onResetCamera: reset, resetCameraDisabled: false });
    fireEvent.click(screen.getByTestId("viewport-view"));
    const item = screen.getByTestId("viewport-reset-editor-camera");
    const items = [...screen.getByTestId("viewport-view-menu").querySelectorAll('[role^="menuitem"]')];
    expect(items.indexOf(item)).toBe(items.indexOf(screen.getByTestId("viewport-show-fps-toggle")) + 1);
    fireEvent.click(item);
    expect(reset).toHaveBeenCalledOnce();
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("disables Reset Editor Camera while the viewport has no camera, and leaves it out where the host offers none", async () => {
    const reset = vi.fn();
    const store = new MemoryAppSettingsStore();
    await store.save({ ...defaultEngineSettings(), keybinds: { "viewport.resetCamera": ["Shift+H"] } });
    const view = render(<AppSettingsProvider store={store}><KeybindProvider><TooltipProvider>
      <ViewportToolbar onResetCamera={reset} resetCameraDisabled />
    </TooltipProvider></KeybindProvider></AppSettingsProvider>);
    fireEvent.click(screen.getByTestId("viewport-view"));
    await waitFor(() => expect(screen.getByTestId("viewport-reset-editor-camera").getAttribute("aria-keyshortcuts")).toBe("Shift+H"));
    expect(screen.getByTestId("viewport-reset-editor-camera").hasAttribute("data-disabled")).toBe(true);
    fireEvent.keyDown(document.body, { key: "H", code: "KeyH", shiftKey: true });
    expect(reset).not.toHaveBeenCalled();
    view.rerender(<AppSettingsProvider store={store}><KeybindProvider><TooltipProvider>
      <ViewportToolbar onResetCamera={reset} resetCameraDisabled={false} />
    </TooltipProvider></KeybindProvider></AppSettingsProvider>);
    fireEvent.keyDown(document.body, { key: "H", code: "KeyH", shiftKey: true });
    expect(reset).toHaveBeenCalledOnce();
    view.rerender(<AppSettingsProvider store={store}><KeybindProvider><TooltipProvider>
      <ViewportToolbar />
    </TooltipProvider></KeybindProvider></AppSettingsProvider>);
    expect(screen.queryByTestId("viewport-reset-editor-camera")).toBeNull();
  });

  it("shows and writes the Joystick Engine Setting, never the scene document", () => {
    harness.joystickEnabled = true;
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    const toggle = screen.getByTestId("gizmo-joystick-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(harness.patchPrefs).toHaveBeenCalledWith({ viewportJoystickEnabled: false });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("toggles Pivot Around Center without writing the scene document", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-settings"));
    fireEvent.click(screen.getByTestId("viewport-pivot-around-center-toggle"));
    expect(harness.setPivotAroundCenter).toHaveBeenCalledWith(true);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("arms Drag Select without changing the gizmo tool", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-drag-select"));
    expect(harness.setDragSelectActive).toHaveBeenCalledWith(true);
    expect(harness.setGizmoTool).not.toHaveBeenCalled();
  });

  it("hides Drag Select when the prefab viewport asks it off", () => {
    renderToolbar({ showDragSelect: false });
    expect(screen.queryByTestId("viewport-drag-select")).toBeNull();
    expect(screen.getByTestId("viewport-settings")).toBeTruthy();
  });

  it("hides the 3D / 2D toggle and fixed Unlit badge and locks Unlit shading on SceneLayer viewports", () => {
    harness.documentKind = "scene-layer";
    harness.viewportMode = "2d";
    harness.viewportShadingMode = "unlit";
    renderToolbar({ showViewportModeToggle: false });
    expect(screen.queryByTestId("viewport-mode-toggle")).toBeNull();
    expect(screen.queryByText("Unlit")).toBeNull();
    fireEvent.click(screen.getByTestId("viewport-view"));
    expect(screen.getByTestId("viewport-show-grid-toggle")).toBeTruthy();
    expect(screen.queryByTestId("viewport-shading-pbr")).toBeNull();
  });

  it("hides Move / Rotate / Scale when showGizmoTools is false", () => {
    renderToolbar({ showGizmoTools: false });
    expect(screen.queryByTestId("gizmo-tool-translate")).toBeNull();
    expect(screen.queryByTestId("gizmo-tool-rotate")).toBeNull();
    expect(screen.queryByTestId("gizmo-tool-scale")).toBeNull();
    expect(screen.getByTestId("viewport-drag-select")).toBeTruthy();
    expect(screen.getByTestId("viewport-settings")).toBeTruthy();
  });

  it("opens the View menu's shading radios and keeps PBR selected by default", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-view"));
    expect(
      screen.getByTestId("viewport-shading-pbr").getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByTestId("viewport-shading-unlit")).toBeTruthy();
    expect(screen.getByTestId("viewport-shading-wireframe")).toBeTruthy();
    expect(screen.queryByTestId("viewport-shading-points-cloud")).toBeNull();
    expect(
      screen.getByTestId("viewport-mode-3d").getAttribute("data-active"),
    ).toBe("true");
  });

  it("sets Unlit shading without writing the scene document", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-view"));
    fireEvent.click(screen.getByTestId("viewport-shading-unlit"));
    expect(harness.setViewportShadingMode).toHaveBeenCalledWith("unlit");
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it.each(["unlit", "wireframe"] as const)(
    "names %s shading on the View button of world viewports",
    (mode) => {
      harness.viewportShadingMode = mode;
      renderToolbar();
      expect(screen.getByTestId("viewport-view").textContent).toContain(mode === "unlit" ? "Unlit" : "Wireframe");
    },
  );

  it("previews the Game Camera from its island toggle", () => {
    renderToolbar();
    fireEvent.click(screen.getByTestId("viewport-game-camera-toggle"));
    expect(harness.setPreviewGameCamera).toHaveBeenCalledWith(true);
  });

  it("cycles from Select to Move on Space", () => {
    harness.gizmoTool = "none";
    render(<KeybindProvider><TooltipProvider><ViewportToolbar /></TooltipProvider></KeybindProvider>);
    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(harness.setGizmoTool).toHaveBeenCalledExactlyOnceWith("translate");
  });

  it("stacks Select, Move, Rotate and Scale in the rail, with Select pressed while it is the tool", () => {
    harness.gizmoTool = "none";
    renderToolbar();
    const rail = screen.getByRole("toolbar", { name: "Gizmo Tools" });
    expect(within(rail).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Select", "Move", "Rotate", "Scale"]);
    expect(within(rail).getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(rail).getByRole("button", { name: "Move" }).getAttribute("aria-pressed")).toBe("false");
    // The shared selected-tool look (`toolbar-island-tool` in globals.css).
    expect(within(rail).getByRole("button", { name: "Select" }).classList).toContain("toolbar-island-tool");
    // Snapping and selection controls sit in the island beside the rail, not in it.
    expect(within(rail).queryByRole("button", { name: "Snap Grid" })).toBeNull();
    expect(within(screen.getByTestId("viewport-toolbar-start")).getByRole("button", { name: "Snap Grid" })).toBeTruthy();
  });

  it("gives Drag Select the shared selected look while it is on", () => {
    harness.dragSelectActive = true;
    renderToolbar();
    expect(screen.getByRole("button", { name: "Drag Select", pressed: true }).classList).toContain("toolbar-island-tool");
  });

  it("has no rail where gizmo tools are hidden, and keeps snapping at the edge", () => {
    renderToolbar({ showGizmoTools: false });
    expect(screen.queryByTestId("viewport-tool-rail")).toBeNull();
    expect(screen.queryByTestId("gizmo-space-toggle")).toBeNull();
    const start = screen.getByTestId("viewport-toolbar-start");
    expect(within(start).getByRole("button", { name: "Snap Grid" })).toBeTruthy();
    expect(within(start).getByRole("button", { name: "Drag Select" })).toBeTruthy();
  });

  it("opens Grid Settings from the caret after Snap without toggling snapping", () => {
    harness.scene!.settings.grid.snapRotateDeg = 45;
    renderToolbar();
    fireEvent.click(screen.getByRole("button", { name: "Grid Settings" }));
    expect(screen.getByRole("dialog", { name: "Grid Settings" })).toBeTruthy();
    expect(screen.getByLabelText("Rotation Snap")).toHaveProperty("value", "45°");
    expect(harness.setSnapEnabled).not.toHaveBeenCalled();
  });

  it("labels gizmo space, snap and shading at full width", () => {
    harness.gizmoSpace = "local";
    harness.scene!.settings.grid.snapTranslate = 0.5;
    renderToolbar();
    expect(screen.getByTestId("gizmo-space-toggle").textContent).toBe("Local");
    expect(screen.getByTestId("gizmo-snap-toggle").textContent).toBe("0.5");
    expect(screen.getByTestId("viewport-view").textContent).toBe("PBR");
  });

  it("renders the FPS readout under the view island", () => {
    render(<TooltipProvider><ViewportToolbar fps={<span data-testid="fps-probe">60 FPS</span>} /></TooltipProvider>);
    expect(screen.getByTestId("viewport-toolbar-view").nextElementSibling).toBe(screen.getByTestId("fps-probe"));
  });
});

describe("ViewportToolbar in a narrow panel", () => {
  let restore: () => void = () => {};
  /** Layout stand-in: the toolbar row reports `width`; jsdom lays nothing out. */
  function panelWidth(width: number) {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const rect = original.call(this);
      return this.dataset.testid?.endsWith("viewport-toolbar") ? new DOMRect(0, 0, width, 0) : rect;
    };
    restore = () => {
      HTMLElement.prototype.getBoundingClientRect = original;
    };
  }
  afterEach(() => restore());

  it("drops the labels first and keeps every control inline", () => {
    panelWidth(520);
    renderToolbar({ onDrop: vi.fn(), dropDisabled: false });
    expect(screen.getByTestId("viewport-toolbar").dataset.collapse).toBe("1");
    expect(screen.getByTestId("gizmo-space-toggle").textContent).toBe("");
    expect(screen.getByRole("button", { name: "World Space; Switch to Local Space" })).toBeTruthy();
    expect(screen.getByTestId("gizmo-snap-toggle").textContent).toBe("");
    expect(screen.getByTestId("viewport-view").textContent).toBe("");
    expect(screen.getByRole("button", { name: "View: PBR" })).toBeTruthy();
    expect(screen.getByTestId("viewport-drag-select")).toBeTruthy();
    expect(screen.getByTestId("viewport-game-camera-toggle")).toBeTruthy();
    expect(screen.queryByTestId("viewport-more")).toBeNull();
  });

  it("moves gizmo space, Drag Select and Drop into More, and 2D / 3D and Game Camera into View", () => {
    panelWidth(360);
    const drop = vi.fn();
    renderToolbar({ onDrop: drop, dropDisabled: false });
    expect(screen.getByTestId("viewport-toolbar").dataset.collapse).toBe("2");
    const start = screen.getByTestId("viewport-toolbar-start");
    expect(within(start).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(
      ["Snap Grid", "Grid Settings", "More: Local Space, Drag Select, Drop"],
    );
    expect(screen.queryByRole("switch", { name: "3D Viewport" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Game Camera" })).toBeNull();
    // The rail never collapses.
    expect(within(screen.getByTestId("viewport-tool-rail")).getAllByRole("button")).toHaveLength(4);

    fireEvent.click(screen.getByTestId("viewport-more"));
    fireEvent.click(screen.getByTestId("gizmo-space-toggle"));
    expect(harness.setGizmoSpace).toHaveBeenLastCalledWith("local");
    fireEvent.click(screen.getByTestId("viewport-drag-select"));
    expect(harness.setDragSelectActive).toHaveBeenLastCalledWith(true);
    if (!screen.queryByTestId("viewport-drop")) fireEvent.click(screen.getByTestId("viewport-more"));
    fireEvent.click(screen.getByTestId("viewport-drop"));
    expect(drop).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByTestId("viewport-view"));
    const mode = screen.getByTestId("viewport-mode-toggle");
    expect(mode.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(mode);
    expect(harness.setViewportMode).toHaveBeenLastCalledWith("2d");
    fireEvent.click(screen.getByTestId("viewport-game-camera-toggle"));
    expect(harness.setPreviewGameCamera).toHaveBeenLastCalledWith(true);
  });

  it("keeps only Radius inline in a narrow Landscape viewport, with the rest behind the caret", () => {
    panelWidth(360);
    renderBrush({ mode: "landscape", scene: harness.scene });
    expect(screen.getByTestId("scene-brush-radius")).toBeTruthy();
    expect(screen.queryByTestId("scene-brush-strength")).toBeNull();
    expect(screen.getByTestId("scene-brush-target").textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "More Brush Settings: Strength, Falloff" }));
    expect(within(screen.getByTestId("scene-brush-settings-popup")).getByText("Strength")).toBeTruthy();
  });
});

function landscapeScene(): SerializedScene {
  const scene = createDefaultScene();
  const base = scene.actors[0]!;
  return { ...scene, actors: [...scene.actors, {
    ...base, id: "land", name: "Terrain", parentId: null,
    components: [{ id: "ls", classId: "LandscapeComponent", transform: identitySerializedTransform(), properties: {} }],
  }] };
}

function BrushProbe() {
  const tools = useSceneTools();
  // Foliage density reads per square metre, as its row shows it (stored per square centimetre).
  return <output data-testid="brush-probe">{`${tools.landscapeTool} ${tools.landscapeBrush.radius} ${Number((tools.foliageBrush.density * 10_000).toFixed(6))} ${tools.landscapeSelection}`}</output>;
}

function renderBrush(brush: ViewportBrush) {
  return render(
    <SceneToolsProvider>
      <TooltipProvider>
        <ViewportToolbar onDrop={vi.fn()} brush={brush} />
        <BrushProbe />
      </TooltipProvider>
    </SceneToolsProvider>,
  );
}

describe("ViewportToolbar in brush modes", () => {
  it("puts the Landscape tools in the rail and keeps only View and Viewport Settings on the right", () => {
    renderBrush({ mode: "landscape", scene: harness.scene });
    const rail = screen.getByRole("toolbar", { name: "Landscape Tools" });
    expect(within(rail).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(
      ["Navigate", "Raise", "Lower", "Smooth", "Flatten", "Paint Layer"],
    );
    expect(within(rail).getByRole("button", { pressed: true }).classList).toContain("toolbar-island-tool");
    for (const gone of ["gizmo-tool-translate", "gizmo-space-toggle", "gizmo-snap-toggle", "gizmo-grid-settings", "viewport-drag-select", "viewport-drop", "viewport-mode-toggle", "viewport-game-camera-toggle"]) {
      expect(screen.queryByTestId(gone)).toBeNull();
    }
    const view = screen.getByTestId("viewport-toolbar-view");
    expect(within(view).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["View: PBR", "Viewport Settings"]);
  });

  it("ignores the Game Camera, 2D / 3D, Snap, Drag Select and gizmo keys while a brush is active", () => {
    render(<KeybindProvider><SceneToolsProvider><TooltipProvider>
      <ViewportToolbar brush={{ mode: "foliage", scene: harness.scene }} />
    </TooltipProvider></SceneToolsProvider></KeybindProvider>);
    fireEvent.keyDown(document.body, { key: "C", code: "KeyC", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "v", code: "KeyV", altKey: true });
    fireEvent.keyDown(document.body, { key: "g", code: "KeyG" });
    fireEvent.keyDown(document.body, { key: "b", code: "KeyB" });
    fireEvent.keyDown(document.body, { key: "1", code: "Digit1" });
    expect(harness.setPreviewGameCamera).not.toHaveBeenCalled();
    expect(harness.setViewportMode).not.toHaveBeenCalled();
    expect(harness.setSnapEnabled).not.toHaveBeenCalled();
    expect(harness.setDragSelectActive).not.toHaveBeenCalled();
    expect(harness.setGizmoTool).not.toHaveBeenCalled();
  });

  it("picks a Landscape tool and edits the shared brush from the inline fields", () => {
    renderBrush({ mode: "landscape", scene: harness.scene });
    fireEvent.click(screen.getByRole("button", { name: "Raise" }));
    const radius = screen.getByTestId("scene-brush-radius");
    fireEvent.change(radius, { target: { value: "12" } });
    fireEvent.blur(radius);
    expect(screen.getByTestId("brush-probe").textContent).toBe("raise 12 1 null");
    expect(screen.getByTestId("scene-brush-strength")).toBeTruthy();
    expect(screen.getByTestId("scene-brush-falloff")).toBeTruthy();
  });

  it("names the landscape target and switches it from the target menu", () => {
    harness.scene = landscapeScene();
    renderBrush({ mode: "landscape", scene: harness.scene });
    const target = screen.getByTestId("scene-brush-target");
    expect(target.getAttribute("aria-label")).toBe("Landscape: No Landscape");
    fireEvent.click(target);
    fireEvent.click(screen.getByTestId("scene-brush-target-land/ls"));
    expect(harness.selectActor).toHaveBeenCalledWith("land");
    expect(screen.getByTestId("brush-probe").textContent).toBe("navigate 400 1 land/ls");
    expect(screen.getByTestId("scene-brush-target").textContent).toBe("Terrain");
  });

  it("keeps Foliage Radius and Density inline and the placement settings behind the caret", () => {
    renderBrush({ mode: "foliage", scene: harness.scene });
    const rail = screen.getByRole("toolbar", { name: "Foliage Tools" });
    expect(within(rail).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Navigate", "Paint Foliage", "Erase Foliage"]);
    const density = screen.getByTestId("scene-brush-density");
    fireEvent.change(density, { target: { value: "2" } });
    fireEvent.blur(density);
    expect(screen.getByTestId("brush-probe").textContent).toBe("navigate 400 2 null");
    fireEvent.click(screen.getByRole("button", { name: "More Brush Settings: Minimum Spacing, Maximum Slope, Align to Surface, Random Rotation" }));
    const popup = screen.getByTestId("scene-brush-settings-popup");
    for (const label of ["Minimum Spacing", "Maximum Slope", "Align to Surface", "Random Rotation"]) expect(within(popup).getByText(label)).toBeTruthy();
    expect(screen.queryByTestId("viewport-game-camera-toggle")).toBeNull();
  });
});

it("switches a read-only Scene's view without editing the Scene, with no gizmo tool and no Grid Settings", async () => {
  render(<ReadOnlyEditor><TooltipProvider><ViewportToolbar onDrop={vi.fn()} dropDisabled /></TooltipProvider></ReadOnlyEditor>);
  for (const { label } of GIZMO_LABELS) expect(screen.getByRole<HTMLButtonElement>("button", { name: label }).disabled).toBe(true);
  await tryEveryCommand(screen.getByRole("toolbar", { name: "Snapping and Selection" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Grid Settings" }).disabled).toBe(true);
  expect(harness.applySceneChange).not.toHaveBeenCalled();
}, 15_000);
