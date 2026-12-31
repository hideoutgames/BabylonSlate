import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createMeshComponent, engineCommandBus } from "@haptic/core";
import {
  AssetLoadError,
  encodeAssetDocument,
  readAssetDocumentHeader,
} from "@haptic/assets";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { PrefabViewportPanel } from "./prefab-viewport-panel";
import { NumericDragField } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";
import { audioLibraryFromAssets } from "../lib/play-audio";

const {
  createEngineMock,
  play,
  dispose,
  handle,
  prefabState,
  collectEditorWaterContent,
  collectEditorRenderTargets,
  collectEditorMaterialLibrary,
  collectEditorSpritePayloads,
  collectEditorTilemapContent,
  collectEditorTextureBytes,
  collectEditorTexturePixelSizes,
  collectEditorFontFacetypeBytes,
  collectEditorAreaEmissions,
  collectEditorFontMsdfPair,
  collectEditorFontFaceEntries,
  collectEditorFontCssStacks,
  collectEditorModelBytes,
  collectEditorModelPayloads,
  collectEditorAudio,
  prefabDocs,
  commitComponentGizmo,
  commitComponentTransforms,
  commitComponentProperties,
  viewportState,
} = vi.hoisted(() => {
  const disposeFn = vi.fn();
  const handle = {
    engine: { id: "created" },
    editor: {
      setLayerPreviews: vi.fn(),
      selectedActorTransforms: vi.fn((): ReturnType<NonNullable<import("@haptic/render").EngineHandle["editor"]>["selectedActorTransforms"]> => []),
      camera: {
        importSessionState: vi.fn(),
        exportSessionState: vi.fn(() => ({})),
        setPivotAroundCenter: vi.fn(),
      },
      setPreviewCanvas: vi.fn(),
      zoomDrive: { start: vi.fn(), stop: vi.fn(), step: vi.fn(), dispose: vi.fn() },
      setViewportMode: vi.fn(),
      setViewportShadingMode: vi.fn(),
      setDrawMeshCollision: vi.fn(),
      setShowOutlines: vi.fn(),
      setOcclusionCulling: vi.fn(),
      setSelectedActors: vi.fn(),
      syncSelectionDebug: vi.fn(),
      setLinkedScaleActors: vi.fn(),
      setReadOnly: vi.fn(),
      gizmos: { setTool: vi.fn(), setSpace: vi.fn(), setSnap: vi.fn() },
      grid: { setVisible: vi.fn() },
      setGridSettings: vi.fn(),
    },
    scheduler: {
      setAlwaysRender: vi.fn(),
      setPaused: vi.fn(),
      invalidate: vi.fn(),
    },
    scaling: {},
    setPaused: vi.fn(),
    setPostProcessingEnabled: vi.fn(),
    loadScene: vi.fn(),
    whenEditorModelsReady: vi.fn(async () => {}),
    setMaterialDocuments: vi.fn(),
    setEditingMaterialGuids: vi.fn(),
    setMeshAssets: vi.fn(),
    setRenderSettings: vi.fn(),
    registerFonts: vi.fn(async () => {}),
    resize: vi.fn(),
    dispose: disposeFn,
    resourceCache: {},
  };
  const createEngineMock =
    vi.fn<
      (
        canvas?: unknown,
        options?: { sharedEngine?: unknown; present?: string },
      ) => typeof handle
    >();
  createEngineMock.mockReturnValue(handle);
  return {
    dispose: disposeFn,
    handle,
    createEngineMock,
    commitComponentGizmo: vi.fn(),
    commitComponentTransforms: vi.fn(),
    commitComponentProperties: vi.fn(),
    viewportState: {
      mode: "3d" as "3d" | "2d",
      tool: "translate" as "translate" | "rotate" | "scale",
      space: "world" as "world" | "local",
      shading: "pbr" as "pbr" | "unlit",
      pivotAroundCenter: false,
    },
    collectEditorWaterContent: vi.fn(async () => new Map()),
    collectEditorRenderTargets: vi.fn(async () => ({ renderTargets: new Map(), renderTargetTextures: new Map() })),
    collectEditorMaterialLibrary: vi.fn(async () => ({
      documents: new Map(),
      functions: new Map(),
      textureGuids: [] as string[],
    })),
    collectEditorSpritePayloads: vi.fn(async () => []),
    collectEditorTilemapContent: vi.fn(async () => ({
      tilesets: [],
      tilemaps: [],
    })),
    collectEditorTextureBytes: vi.fn(async () => new Map()),
    collectEditorTexturePixelSizes: vi.fn(() => new Map()),
    collectEditorFontFacetypeBytes: vi.fn(async () => new Map()),
    collectEditorAreaEmissions: vi.fn(async () => new Map()),
    collectEditorFontMsdfPair: vi.fn(async () => new Map()),
    collectEditorFontFaceEntries: vi.fn(async () => []),
    collectEditorFontCssStacks: vi.fn(() => ({
      fontCssStack: "sans-serif",
      fontCssStackByGuid: new Map(),
    })),
    collectEditorModelBytes: vi.fn(async () => new Map()),
    collectEditorModelPayloads: vi.fn(async () => new Map()),
    collectEditorAudio: vi.fn<() => Promise<{
      library: import("../lib/play-audio").PlayAudioLibrary;
      loadSourceBytes: import("../lib/play-audio").PlayAudioSourceLoader;
    }>>(),
    prefabState: {
      physicsWorld: "3d" as "2d" | "3d",
      selectedIds: [] as string[],
      components: [
        {
          id: "prefab-mesh",
          classId: "MeshComponent",
          properties: { meshKind: "box", assetGuid: null, materialGuid: null },
          parentId: null,
          transform: {
            position: [0, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        },
      ],
    } as {
      physicsWorld: "2d" | "3d";
      components: import("@haptic/core").SerializedComponent[];
      selectedIds: string[];
    },
    prefabDocs: {
      registryEpoch: 0,
      openDocuments: [] as Array<{
        id: string;
        ref: { kind: string; path: string; label: string };
        content?: unknown;
      }>,
      assetRegistry: null as {
        list: () => Array<{
          path: string;
          header: { type: string; name: string; parentClass?: string | null };
        }>;
      } | null,
    },
    play: {
      ensureSharedEngine: vi.fn(() => ({ id: "shared-engine" })),
      sharedEngineGeneration: 1,
      registerScheduler: vi.fn(() => () => {}),
      playing: false,
      preparing: false,
      editorViewsPaused: false,
    },
  };
});

vi.mock("@haptic/render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/render")>();
  return {
    ...actual,
    createEngine: (
      canvas: HTMLCanvasElement,
      options?: { sharedEngine?: unknown; present?: string },
    ) => createEngineMock(canvas, options),
  };
});

vi.mock("../context/play-context", () => ({
  usePlay: () => play,
}));

const pickSelection = vi.hoisted(() => ({
  setSelectedId: vi.fn(),
  // Stable like the provider's state setter, so the asset load effect does not rerun every render.
  setOverlayLayoutOptions: vi.fn(),
  setSelectedMemberId: vi.fn(),
  setSelectedNodeIds: vi.fn(),
}));

vi.mock("../context/graph-editing-context", () => ({
  useGraphEditing: () => ({
    setSelectedMemberId: pickSelection.setSelectedMemberId,
    setSelectedNodeIds: pickSelection.setSelectedNodeIds,
  }),
}));

vi.mock("../context/prefab-editing-context", () => ({
  usePrefabEditing: () => ({
    physicsWorld: prefabState.physicsWorld,
    components: prefabState.components,
    selectedId: prefabState.selectedIds.at(-1) ?? null,
    selectedIds: prefabState.selectedIds,
    setSelectedId: pickSelection.setSelectedId,
    updateComponentTransform: vi.fn(),
    commitComponentGizmo,
    commitComponentTransforms,
    commitComponentProperties,
    applyPivotTransform: vi.fn(),
  }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  collectEditorSpritePayloads,
  collectEditorTilemapContent,
  collectEditorTextureBytes,
  collectEditorTexturePixelSizes,
  collectEditorFontFacetypeBytes,
collectEditorAreaEmissions,
  collectEditorFontMsdfPair,
  collectEditorFontFaceEntries,
  collectEditorFontCssStacks,
  collectEditorModelBytes,
  collectEditorModelPayloads,
  collectEditorAudio,
  collectEditorWaterContent,
collectEditorRenderTargets,
  collectEditorMaterialLibrary,
  projectDocument: null,
  openDocuments: prefabDocs.openDocuments,
  assetRegistry: prefabDocs.assetRegistry,
  registryEpoch: prefabDocs.registryEpoch,
})));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: "graph:assets/Hero.class.hasset",
  }),
}));

vi.mock("../context/scene-editing-context", () => ({
  useSceneEditing: () => ({
    gizmoTool: viewportState.tool,
    gizmoSpace: viewportState.space,
    snapEnabled: false,
    viewportMode: viewportState.mode,
    gridVisible: true,
    saveEditorCameraPose: vi.fn(),
    loadEditorCameraPose: vi.fn(() => null),
    registerLiveEditorCamera: vi.fn(() => () => {}),
    pivotAroundCenter: viewportState.pivotAroundCenter,
    viewportShadingMode: viewportState.shading,
    collisionsVisible: false,
    outlinesVisible: true,
    setOverlayLayoutOptions: pickSelection.setOverlayLayoutOptions,
    setFrameActorHandler: vi.fn(),
  }),
}));

vi.mock("../components/viewport-toolbar", () => ({
  ViewportToolbar: ({
    onDrop,
    dropDisabled,
  }: {
    onDrop?: () => void;
    dropDisabled?: boolean;
  }) => (
    <button type="button" onClick={onDrop} disabled={dropDisabled}>
      Drop
    </button>
  ),
}));

vi.mock("../components/viewport-joystick", () => ({
  ViewportJoystickOverlay: () => null,
}));

vi.mock("../lib/viewport-render-gate", () => ({
  attachViewportRenderGate: () => () => {},
}));

describe("PrefabViewportPanel engine", () => {
  it("updates live gizmo snap steps from editor preferences", async () => {
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    act(() =>
      receiveActiveAppSettingsUpdate({
        viewportGridSize: 3,
        viewportSnapTranslate: 0.5,
        viewportSnapRotateDeg: 45,
        viewportSnapScale: 0.5,
      }),
    );
    await waitFor(() =>
      expect(handle.editor.gizmos.setSnap).toHaveBeenLastCalledWith({
        enabled: false,
        translate: 0.5,
        rotateDeg: 45,
        scale: 0.5,
      }),
    );
    expect(handle.editor.setGridSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ tileSize: 3 }),
    );
  });

  afterEach(() => {
    cleanup();
    receiveActiveAppSettingsUpdate({
      viewportDropDistance: 10_000,
      viewportGridSize: 100,
      viewportSnapTranslate: 100,
      viewportSnapRotateDeg: 15,
      viewportSnapScale: 0.25,
      linkedScaleKeys: [],
      viewportZoomButtons: false,
    });
    handle.editor.zoomDrive.start.mockClear();
    createEngineMock.mockClear();
    dispose.mockClear();
    handle.editor.setLinkedScaleActors.mockClear();
    handle.loadScene.mockClear();
    handle.editor.setGridSettings.mockClear();
    handle.setMaterialDocuments.mockClear();
    handle.setMeshAssets.mockClear();
    handle.whenEditorModelsReady.mockReset().mockResolvedValue();
    commitComponentGizmo.mockClear();
    commitComponentTransforms.mockClear();
    commitComponentProperties.mockClear();
    collectEditorMaterialLibrary.mockClear();
    collectEditorAudio.mockReset();
    prefabState.components = [createMeshComponent("prefab-mesh", "box")];
    prefabState.selectedIds = [];
    prefabState.physicsWorld = "3d";
    handle.editor.syncSelectionDebug.mockClear();
    viewportState.mode = "3d";
    viewportState.tool = "translate";
    viewportState.space = "world";
    viewportState.shading = "pbr";
    viewportState.pivotAroundCenter = false;
    prefabDocs.openDocuments = [];
    prefabDocs.assetRegistry = null;
    prefabDocs.registryEpoch = 0;
    play.ensureSharedEngine.mockClear();
    play.sharedEngineGeneration = 1;
    play.ensureSharedEngine.mockReturnValue({ id: "shared-engine" });
    pickSelection.setSelectedId.mockClear();
    pickSelection.setSelectedMemberId.mockClear();
    pickSelection.setSelectedNodeIds.mockClear();
  });

  it("shows Viewport Zoom Buttons in its own island, driving the Engine's zoom", async () => {
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    const zoomOut = screen.getByRole("button", { name: "Zoom Out" });
    expect(screen.getByTestId("prefab-viewport-zoom-controls").contains(zoomOut)).toBe(true);
    dispatchPointerEvent(zoomOut, "pointerdown");
    expect(handle.editor.zoomDrive.start).toHaveBeenCalledExactlyOnceWith(-1);
    dispatchPointerEvent(zoomOut, "pointerup");
  });

  it("clears the graph node and member selection only when a pick selects a component or Prefab Root", async () => {
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    const options = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
    act(() => options.onPickActor?.(null));
    expect(pickSelection.setSelectedId).toHaveBeenLastCalledWith(null);
    expect(pickSelection.setSelectedNodeIds).not.toHaveBeenCalled();
    expect(pickSelection.setSelectedMemberId).not.toHaveBeenCalled();
    for (const picked of ["prefab-mesh", PREFAB_ROOT_ID]) {
      pickSelection.setSelectedNodeIds.mockClear();
      pickSelection.setSelectedMemberId.mockClear();
      act(() => options.onPickActor?.(picked));
      expect(pickSelection.setSelectedId).toHaveBeenLastCalledWith(picked);
      expect(pickSelection.setSelectedNodeIds).toHaveBeenCalledExactlyOnceWith([]);
      expect(pickSelection.setSelectedMemberId).toHaveBeenCalledExactlyOnceWith(null);
    }
  });

  it("ends a value being typed when a finger presses it, and takes the keyboard from its field when the finger lifts", async () => {
    const onChange = vi.fn();
    render(<><NumericDragField aria-label="Radius" value={2} commitOnEnd onChange={onChange} /><PrefabViewportPanel {...({} as IDockviewPanelProps)} /></>);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    const radius = screen.getByLabelText("Radius");
    act(() => radius.focus());
    fireEvent.change(radius, { target: { value: "5" } });
    expect(onChange).not.toHaveBeenCalled();
    const canvas = screen.getByTestId("prefab-preview-canvas");
    act(() => dispatchPointerEvent(canvas, "pointerdown"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(5);
    expect(document.activeElement).toBe(radius);
    act(() => dispatchPointerEvent(canvas, "pointerup"));
    expect(document.activeElement).toBe(canvas);
  });

  it("commits a viewport spline edit to its prefab component", async () => {
    prefabState.components = [{ id: "path", classId: "SplineComponent", properties: {} }];
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    const options = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
    const properties = { points: [[0, 2, 0], [4, 5, 6]], curvature: 0.5 };
    act(() => options.onComponentShapeEdit?.({ actorId: "path", componentId: "path", properties }));
    expect(commitComponentProperties).toHaveBeenCalledExactlyOnceWith("path", properties);
  });

  it("writes a viewport resize to a component's own Width and Height, and its scale where it has none", async () => {
    const transform = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] };
    prefabState.components = [
      { id: "slider", classId: "2DSliderComponent", properties: { width: 200, height: 20 }, transform },
      { id: "panel", classId: "2DPanelComponent", properties: {}, transform },
    ];
    prefabState.selectedIds = ["slider"];
    const { rerender } = render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalled());
    const options = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
    const resize = (actorId: string) => {
      handle.editor.selectedActorTransforms.mockReturnValueOnce([{ actorId, position: [30, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 1, 1] }]);
      act(() => options.onGizmoDragEnd?.());
    };
    resize("slider");
    expect(commitComponentGizmo).toHaveBeenLastCalledWith("slider", { ...transform, position: [30, 0, 0] }, { width: 300 });
    prefabState.selectedIds = ["panel"];
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    resize("panel");
    expect(commitComponentGizmo).toHaveBeenLastCalledWith("panel", { ...transform, position: [30, 0, 0], scale: [3, 1, 1] }, undefined);
  });

  it("resolves attenuation for selected prefab Audio Components", async () => {
    prefabState.components = [{
      id: "audio", classId: "AudioComponent", properties: { audioAssetGuid: "sound" },
    }];
    prefabState.selectedIds = ["audio"];
    const library = audioLibraryFromAssets({ mixerGuid: null, assets: [
      { guid: "sound", type: "Audio", payload: { soundAttenuationGuid: "near" } },
      { guid: "near", type: "SoundAttenuation", payload: { innerRadius: 3, maxRadius: 12 } },
    ] });
    const loadSourceBytes = vi.fn(async () => null);
    collectEditorAudio.mockResolvedValue({ library, loadSourceBytes });
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedActorIds: ["audio"], selectedComponentIds: ["audio"], audioLibrary: library }),
    ));
    expect(loadSourceBytes).not.toHaveBeenCalled();
  });

  it("drops every selected component through its viewport and commits the returned transforms once", async () => {
    prefabState.components.push(createMeshComponent("second-mesh", "box"));
    prefabState.selectedIds = ["prefab-mesh", PREFAB_ROOT_ID, "second-mesh"];
    const requests: string[][] = [];
    const unsubscribe = engineCommandBus.subscribe((command) => {
      if (command.type !== "editor.drop") return;
      expect(command.maxDistance).toBe(25_000.5);
      const viewportId = (
        createEngineMock.mock.calls.at(-1)?.[1] as { editorViewportId?: string }
      ).editorViewportId;
      if (command.viewportId !== viewportId) return;
      requests.push([...command.actorIds]);
      engineCommandBus.dispatch({
        type: "editor.drop.result",
        viewportId: command.viewportId,
        requestId: command.requestId,
        transforms: [
          {
            actorId: "prefab-mesh",
            position: [0, -2, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          {
            actorId: "second-mesh",
            position: [3, -5, 4],
            rotation: [0, 1, 0, 0],
            scale: [2, 3, 4],
          },
        ],
      });
    });
    try {
      render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
      act(() =>
        receiveActiveAppSettingsUpdate({ viewportDropDistance: 25_000.5 }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Drop" }));
      expect(requests).toEqual([["prefab-mesh", "second-mesh"]]);
      expect(commitComponentTransforms).toHaveBeenCalledExactlyOnceWith([
        {
          componentId: "prefab-mesh",
          transform: {
            position: [0, -2, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        },
        {
          componentId: "second-mesh",
          transform: {
            position: [3, -5, 4],
            rotation: [0, 1, 0, 0],
            scale: [2, 3, 4],
          },
        },
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("does not create a graph edit when the collision query returns no drops", async () => {
    prefabState.components.push(createMeshComponent("second-mesh", "box"));
    prefabState.selectedIds = ["prefab-mesh", "second-mesh"];
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
    expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectedActorIds: ["prefab-mesh", "second-mesh"],
        selectedComponentIds: ["prefab-mesh", "second-mesh"],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(commitComponentTransforms).not.toHaveBeenCalled();
  });

  it("disables Drop until models are ready and for root-only or empty selections", async () => {
    let finishModels!: () => void;
    handle.whenEditorModelsReady.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishModels = resolve;
      }),
    );
    prefabState.selectedIds = ["prefab-mesh"];
    const { rerender } = render(
      <PrefabViewportPanel {...({} as IDockviewPanelProps)} />,
    );
    await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
    expect(
      (screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    finishModels();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    prefabState.selectedIds = [PREFAB_ROOT_ID];
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    expect(
      (screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    prefabState.selectedIds = [];
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    expect(
      (screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("pushes 2D camera bounds after the prefab engine is created", async () => {
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => {
      expect(handle.editor.setGridSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          cameraBounds2D: { width: 16, height: 9 },
        }),
      );
    });
  });

  it("creates Prefab on the app-lifetime Engine with rtt present", () => {
    const engine = { id: "shared-engine" };
    play.ensureSharedEngine.mockReturnValue(engine);
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    expect(createEngineMock).toHaveBeenCalled();
    const options = createEngineMock.mock.calls[0]?.[1] as {
      sharedEngine: unknown;
      present?: string;
    };
    expect(options.sharedEngine).toBe(engine);
    expect(options.present).toBe("rtt");
    expect(handle.editor.setDrawMeshCollision).toHaveBeenCalledWith(false);
    expect(handle.editor.setShowOutlines).toHaveBeenCalledWith(true);
  });

  it("links the scale gizmo as the selected component's Inspector Scale", async () => {
    prefabDocs.openDocuments = [{
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" },
    }];
    prefabState.selectedIds = ["prefab-mesh"];
    act(() => receiveActiveAppSettingsUpdate({ linkedScaleKeys: ["class:Hero/component:prefab-mesh"] }));
    const { rerender } = render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(handle.editor.setLinkedScaleActors).toHaveBeenLastCalledWith(["prefab-mesh"]));

    prefabState.selectedIds = [PREFAB_ROOT_ID];
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(handle.editor.setLinkedScaleActors).toHaveBeenLastCalledWith([]));
  });

  it("requests the overlay transform box for SceneLayerActor prefabs", () => {
    prefabState.physicsWorld = "2d";
    prefabDocs.openDocuments = [
      {
        id: "graph:assets/Hero.class.hasset",
        ref: {
          kind: "class",
          path: "assets/Hero.class.hasset",
          label: "Hero",
        },
      },
    ];
    prefabDocs.assetRegistry = {
      list: () => [
        {
          path: "assets/Hero.class.hasset",
          header: {
            type: "Class",
            name: "Hero",
            parentClass: "SceneLayerActor",
          },
        },
      ],
    };
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    expect(createEngineMock).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ overlayTransformBox: true }),
    );
    expect(handle.loadScene).toHaveBeenLastCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ physicsWorld: "2d" }),
      }),
    );
  });

  it.each([
    { physicsWorld: "2d", cameraMode: "3d" },
    { physicsWorld: "3d", cameraMode: "2d" },
  ] as const)(
    "uses the Class's $physicsWorld physics in a $cameraMode Prefab camera",
    ({ physicsWorld, cameraMode }) => {
      viewportState.mode = cameraMode;
      prefabState.physicsWorld = physicsWorld;
      render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      expect(handle.loadScene).toHaveBeenLastCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({ physicsWorld }),
        }),
      );
    },
  );

  it("rebinds Prefab when the shared Engine generation changes", () => {
    viewportState.tool = "rotate";
    viewportState.space = "local";
    viewportState.shading = "unlit";
    viewportState.pivotAroundCenter = true;
    const first = { id: "engine-1" };
    const second = { id: "engine-2" };
    play.ensureSharedEngine.mockReturnValue(first);
    prefabState.selectedIds = ["prefab-root"];
    play.sharedEngineGeneration = 1;
    const { rerender } = render(
      <PrefabViewportPanel {...({} as IDockviewPanelProps)} />,
    );
    expect(createEngineMock.mock.calls[0]?.[1]).toMatchObject({
      sharedEngine: first,
      present: "rtt",
    });
    expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectedActorIds: ["prefab-root"],
        selectedComponentIds: ["prefab-mesh"],
      }),
    );
    handle.editor.syncSelectionDebug.mockClear();
    expect(handle.editor.setViewportShadingMode).toHaveBeenLastCalledWith("unlit");
    expect(handle.editor.camera.setPivotAroundCenter).toHaveBeenLastCalledWith(true);
    handle.editor.gizmos.setTool.mockClear();
    handle.editor.gizmos.setSpace.mockClear();
    handle.editor.setViewportShadingMode.mockClear();
    handle.editor.camera.setPivotAroundCenter.mockClear();
    play.ensureSharedEngine.mockReturnValue(second);
    play.sharedEngineGeneration = 2;
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    expect(dispose).toHaveBeenCalled();
    expect(handle.editor.gizmos.setTool).toHaveBeenCalledWith("rotate");
    expect(handle.editor.gizmos.setSpace).toHaveBeenCalledWith("local");
    // A recreated Engine starts PBR with a fixed pivot; the viewport reapplies its own.
    expect(handle.editor.setViewportShadingMode).toHaveBeenCalledWith("unlit");
    expect(handle.editor.camera.setPivotAroundCenter).toHaveBeenCalledWith(true);
    expect(createEngineMock.mock.calls.at(-1)?.[1]).toMatchObject({
      sharedEngine: second,
      present: "rtt",
    });
    expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectedActorIds: ["prefab-root"],
        selectedComponentIds: ["prefab-mesh"],
      }),
    );
  });

  it("loads the preview after the shared Engine is ready with a stable component list", async () => {
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => {
      expect(handle.loadScene).toHaveBeenCalled();
      expect(collectEditorMaterialLibrary).toHaveBeenCalled();
    });
  });

  it("registers only the Fonts its texts draw with, not every Font in the project", async () => {
    const font = (guid: string, name: string) => ({ path: `assets/Fonts/${name}.hasset`, header: { guid, type: "Font", name, payload: { family: name }, requiredDependencies: [], dependencies: [] } });
    prefabDocs.assetRegistry = { list: () => [font("font-used", "Used"), font("font-unused", "Unused")] } as never;
    prefabState.components = [
      { id: "label", classId: "2DTextComponent", properties: { text: "Hi", fontAssetGuid: "font-used" } },
    ] as never;
    render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() => expect(collectEditorFontFaceEntries).toHaveBeenCalled());
    expect(collectEditorFontFaceEntries).toHaveBeenLastCalledWith(new Set(["font-used"]));
  });

  it("reads no Water or Render Target of the project that its components do not use", async () => {
    const asset = (type: string, guid: string) => ({ path: `assets/${guid}.hasset`, header: { guid, type, name: guid, payload: {}, chunks: [], requiredDependencies: [], dependencies: [] } });
    const assets = [asset("Water", "lake"), asset("Water", "sea"), asset("RenderTarget", "monitor"), asset("RenderTarget", "mirror")];
    prefabDocs.assetRegistry = { list: () => assets } as never;
    // The collectors as the project answers them: without a list they read every asset of their type.
    const read: string[] = [];
    const collect = (type: string) => (async (required?: ReadonlySet<string>) => {
      const guids = assets.filter(({ header }) => header.type === type && (!required || required.has(header.guid))).map(({ header }) => header.guid);
      read.push(...guids);
      return new Map(guids.map((guid) => [guid, { materialGuid: `${guid}-material` }]));
    }) as never;
    collectEditorWaterContent.mockImplementation(collect("Water"));
    collectEditorRenderTargets.mockImplementation((async (required?: ReadonlySet<string>) =>
      ({ renderTargets: await (collect("RenderTarget") as (required?: ReadonlySet<string>) => Promise<unknown>)(required), renderTargetTextures: new Map() })) as never);
    try {
      const { unmount } = render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
      expect(read).toEqual([]);
      unmount();

      handle.setMeshAssets.mockClear();
      prefabState.components = [
        { id: "water", classId: "WaterLakeComponent", properties: { assetGuid: "lake" } },
        { id: "capture", classId: "RenderTargetCaptureComponent", properties: { renderTargetGuid: "monitor" } },
      ] as never;
      render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
      expect(read).toEqual(["lake", "monitor"]);
    } finally {
      collectEditorWaterContent.mockImplementation(async () => new Map());
      collectEditorRenderTargets.mockImplementation(async () => ({ renderTargets: new Map(), renderTargetTextures: new Map() }));
    }
  });

  it("does not log a cancelled asset load as a failure but still reports real ones", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      collectEditorMaterialLibrary.mockRejectedValueOnce(
        new AssetLoadError("cancelled", "surface", "prefab", "scope is disposed"),
      );
      const { unmount } = render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      await waitFor(() => expect(collectEditorMaterialLibrary).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(errorLog).not.toHaveBeenCalledWith("[prefab] failed to load mesh assets", expect.anything());
      unmount();

      const failure = new Error("Disk unavailable");
      collectEditorMaterialLibrary.mockRejectedValueOnce(failure);
      render(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
      await waitFor(() =>
        expect(errorLog).toHaveBeenCalledWith("[prefab] failed to load mesh assets", failure),
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("does not restart material collection when components is a new array of the same payload", async () => {
    const { rerender } = render(
      <PrefabViewportPanel {...({} as IDockviewPanelProps)} />,
    );
    await waitFor(() => expect(collectEditorMaterialLibrary).toHaveBeenCalled());
    const loads = collectEditorMaterialLibrary.mock.calls.length;
    prefabState.components = prefabState.components.map((component) => ({
      ...component,
      properties: { ...component.properties },
    }));
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await Promise.resolve();
    await Promise.resolve();
    expect(collectEditorMaterialLibrary.mock.calls.length).toBe(loads);
  });

  it("reloads the preview scene for a moved component without restarting asset collection", async () => {
    const { rerender } = render(
      <PrefabViewportPanel {...({} as IDockviewPanelProps)} />,
    );
    await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
    const collections = collectEditorMaterialLibrary.mock.calls.length;
    const sceneLoads = handle.loadScene.mock.calls.length;
    prefabState.components = prefabState.components.map((component) => ({
      ...component,
      transform: { position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    }));
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await Promise.resolve();
    await Promise.resolve();
    expect(handle.loadScene).toHaveBeenCalledTimes(sceneLoads + 1);
    expect(handle.loadScene.mock.lastCall?.[0].actors).toContainEqual(
      expect.objectContaining({
        id: "prefab-mesh",
        transform: expect.objectContaining({ position: [2, 0, 0] }),
      }),
    );
    expect(collectEditorMaterialLibrary.mock.calls.length).toBe(collections);
  });

  it("refreshes a saved Material while its prefab stays mounted", async () => {
    const savedAsset = async (value: number) => ({
      path: "assets/Surface.material.hasset",
      header: readAssetDocumentHeader(
        await encodeAssetDocument({
          type: "Material",
          guid: "surface",
          name: "Surface",
          version: 1,
          payload: { value },
        }),
      ),
    });
    let asset = await savedAsset(1);
    prefabDocs.assetRegistry = { list: () => [asset] };
    const { rerender } = render(
      <PrefabViewportPanel {...({} as IDockviewPanelProps)} />,
    );
    await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
    const initialLoads = handle.loadScene.mock.calls.length;
    const updatedDocuments = new Map([
      ["surface", createDefaultMaterialDocument("Saved Surface")],
    ]);
    collectEditorMaterialLibrary.mockResolvedValueOnce({
      documents: updatedDocuments,
      functions: new Map(),
      textureGuids: [],
    });
    asset = await savedAsset(2);
    prefabDocs.registryEpoch += 1;
    rerender(<PrefabViewportPanel {...({} as IDockviewPanelProps)} />);
    await waitFor(() =>
      expect(handle.setMaterialDocuments).toHaveBeenLastCalledWith(
        updatedDocuments,
        new Map(),
      ),
    );
    expect(handle.loadScene).toHaveBeenCalledTimes(initialLoads);
  });
});
