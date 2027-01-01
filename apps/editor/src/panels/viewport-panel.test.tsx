import { AppSettingsProvider, getAppSettingsSnapshot, receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { SceneDetailsPanel } from "./scene-details-panel";
import { ViewportPanel } from "./viewport-panel";
import { KeybindProvider } from "../context/keybind-context";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { SceneToolsProvider, useSceneTools } from "../context/scene-tools-context";
import { syncEditorPlayState } from "@haptic/render";
import { createActor, createDefaultScene, createEmptyProject, createMeshComponent, createTimelineClip, DEFAULT_SHADOW_PROJECT_SETTINGS, engineCommandBus, normalizeScalabilitySettings, QUALITY_GROUPS, qualityGroupLabel, resolveRenderingQuality, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { createAppSettingsStore } from "@haptic/vfs";
import { useState } from "react";
import { SettingsModal } from "../components/settings-modal";
import { areaEmissionChunkId, encodeAssetDocument, readAssetDocumentHeader, textureSpriteId, type AssetRegistry, type AreaEmissionPixels } from "@haptic/assets";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { audioLibraryFromAssets } from "../lib/play-audio";
import { holdRenderingUpdates } from "../lib/rendering-update-holds";
import { materialGuidsFromScenes } from "../lib/play-content";
import type { SceneShapeEditTarget } from "../context/scene-editing-context";
import type { SimulationViewport } from "../services/simulation-viewport";
import { EditorReadOnlyContext } from "@haptic/editor-kit";

const navmeshOverlaySync = vi.hoisted(() => vi.fn(async () => {}));
const { createEngineMock, play, documents, handle, selection } = vi.hoisted(() => {
  const handle = {
    engine: {
      onContextRestoredObservable: { add: vi.fn((callback: () => void) => callback), remove: vi.fn() },
    },
    scene: {},
    editor: {
      setLayerPreviews: vi.fn(),
      camera: {
        importSessionState: vi.fn(),
        exportSessionState: vi.fn(() => ({})),
        setPivotAroundCenter: vi.fn(),
      },
      setPreviewCanvas: vi.fn(),
      zoomDrive: { start: vi.fn(), stop: vi.fn(), step: vi.fn(), dispose: vi.fn() },
      setSelectedActors: vi.fn(),
      syncSelectionDebug: vi.fn(),
      setViewportMode: vi.fn(),
      setViewportShadingMode: vi.fn(),
      setDrawMeshCollision: vi.fn(),
      setShowOutlines: vi.fn(),
      setOcclusionCulling: vi.fn(),
      setPixelArtShown: vi.fn(),
      setPreviewGameCamera: vi.fn(),
      setGridSettings: vi.fn(),
      setOverlayCanvas: vi.fn(),
      setCanvasGuides: vi.fn(),
      setSortingLayers: vi.fn(),
      setPixelPerfect: vi.fn(),
      worldPositionAtViewCenter: vi.fn((): [number, number, number] => [0, 0, -4]),
      surfacePlacementAtViewCenter: vi.fn((maxDistance: number) => ({
        position: [0, 0, -maxDistance] as [number, number, number],
        normal: null as [number, number, number] | null,
      })),
      restActorsOnSurface: vi.fn((): Array<{ actorId: string; position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] }> => []),
      setLinkedScaleActors: vi.fn(),
      setReadOnly: vi.fn(),
      gizmos: { setTool: vi.fn(), setSpace: vi.fn(), setSnap: vi.fn() },
      grid: { setVisible: vi.fn() },
    },
    scheduler: {
      setAlwaysRender: vi.fn(),
      setPaused: vi.fn(),
      setResizing: vi.fn(),
    },
    scaling: { getLevel: vi.fn(() => 1) },
    setPaused: vi.fn(),
    setPostProcessingEnabled: vi.fn(),
    setEditingMaterialGuids: vi.fn(),
    postProcessPassCount: vi.fn(() => 0),
    loadScene: vi.fn(),
    loadSceneAsync: vi.fn(async () => {}),
    resize: vi.fn(),
    dispose: vi.fn(),
    whenReleased: vi.fn(async () => {}),
    handOverTextures: vi.fn(),
    resourceCache: {},
    registerFonts: vi.fn(async () => {}),
    setMeshAssets: vi.fn(),
    // The engine reports the guids whose installed bytes now match; by default that is every Texture it is given.
    replaceTextureBytes: vi.fn((textureBytes: ReadonlyMap<string, unknown>) => [...textureBytes.keys()]),
    setRenderSettings: vi.fn(),
    setPixelMatchedCameras: vi.fn(),
    setMaterialDocuments: vi.fn(),
    whenEditorModelsReady: vi.fn(async () => {}),
    whenMaterialTexturesReady: vi.fn(async () => {}),
    prewarmSceneMaterials: vi.fn(async () => {}),
    presentFirstFrame: vi.fn(async () => {}),
  };
  const createEngineMock = vi.fn<
    (
      canvas?: unknown,
      options?: { overlayTransformBox?: boolean; sharedEngine?: unknown; editorViewportId?: string },
    ) => typeof handle
  >();
  createEngineMock.mockReturnValue(handle);
  const sharedEngine = { isDisposed: false };
  return {
    createEngineMock,
    handle,
    selection: {
      actorIds: [] as string[],
      selectActor: vi.fn<(actorId: string | null, additive?: boolean) => void>(),
      mode: "3d" as "2d" | "3d",
      shapeEditTarget: null as SceneShapeEditTarget | null,
      setViewportDropApi: vi.fn<(api: import("../context/scene-editing-context").ViewportDropApi | null) => void>(),
      setOverlayLayoutOptions: vi.fn(),
    },
    documents: {
      projectDocument: null as ReturnType<typeof createEmptyProject> | null,
      registryEpoch: 0,
      assetRegistry: null as Pick<AssetRegistry, "list" | "getByGuid"> | null,
      applySceneChange: vi.fn<(id: string, scene: SerializedScene, options?: { mergeKey?: string }) => Promise<boolean>>(async () => true),
      openDocuments: [] as Array<{
        id: string;
        ref: { kind: string; path: string; label: string };
        content: unknown;
        layout?: Record<string, unknown> | null;
      }>,
      collectEditorWaterContent: vi.fn(async () => new Map()),
      collectEditorRenderTargets: vi.fn(async () => ({ renderTargets: new Map(), renderTargetTextures: new Map() })),
      collectEditorSpritePayloads: vi.fn(async () => []),
      collectEditorTilemapContent: vi.fn(async () => ({
        tilesets: [],
        tilemaps: [],
      })),
      collectEditorTextureBytes: vi.fn<(sprites?: unknown, tilesets?: unknown, guids?: readonly string[]) => Promise<Map<string, Uint8Array>>>(async () => new Map()),
      collectEditorTexturePixelSizes: vi.fn(() => new Map()),
      collectEditorFontFacetypeBytes: vi.fn(async () => new Map()),
      collectEditorAreaEmissions: vi.fn(async (): Promise<Map<string, AreaEmissionPixels>> => new Map()),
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
      collectEditorMaterialLibrary: vi.fn(async () => ({
        documents: new Map(),
        functions: new Map(),
        textureGuids: [] as string[],
      })),
      readAssetChunk: vi.fn(),
    },
    play: {
      registerSharedEngine: vi.fn(),
      registerScheduler: vi.fn(() => () => {}),
      ensureSharedEngine: vi.fn(() => sharedEngine),
      sharedEngineGeneration: 1,
      playing: false,
      preparing: false,
      editorViewsPaused: false,
      reportSceneViewportLoading: vi.fn(),
      registerSimulationViewport: undefined as ((viewport: SimulationViewport) => () => void) | undefined,
    },
  };
});

vi.mock("@haptic/render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/render")>();
  return {
    ...actual,
    createEngine: createEngineMock,
    NavMeshDebugOverlay: class {
      clear(): void {}
      dispose(): void {}
      sync = navmeshOverlaySync;
    },
    syncEditorPlayState: vi.fn(),
  };
});

vi.mock("../context/play-context", () => ({
  usePlay: () => play,
  usePlaySimulationDocumentId: () => null,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: documents.openDocuments,
  applySceneChange: documents.applySceneChange,
  projectDocument: documents.projectDocument,
  collectEditorSpritePayloads: documents.collectEditorSpritePayloads,
  collectEditorWaterContent: documents.collectEditorWaterContent,
  collectEditorRenderTargets: documents.collectEditorRenderTargets,
  collectEditorTilemapContent: documents.collectEditorTilemapContent,
  collectEditorTextureBytes: documents.collectEditorTextureBytes,
  collectEditorTexturePixelSizes: documents.collectEditorTexturePixelSizes,
  collectEditorFontFacetypeBytes: documents.collectEditorFontFacetypeBytes,
  collectEditorAreaEmissions: documents.collectEditorAreaEmissions,
  collectEditorFontMsdfPair: documents.collectEditorFontMsdfPair,
  collectEditorFontFaceEntries: documents.collectEditorFontFaceEntries,
  collectEditorFontCssStacks: documents.collectEditorFontCssStacks,
  collectEditorModelBytes: documents.collectEditorModelBytes,
  collectEditorModelPayloads: documents.collectEditorModelPayloads,
  collectEditorAudio: documents.collectEditorAudio,
  collectEditorMaterialLibrary: documents.collectEditorMaterialLibrary,
  readAssetChunk: documents.readAssetChunk,
  assetRegistry: documents.assetRegistry,
  registryEpoch: documents.registryEpoch,
})));

vi.mock("../context/scene-editing-context", async (importOriginal) => ({
  FALLBACK_PLACE_POSITION: [0, 0, 0],
  selectionAfterLockChange: (await importOriginal<typeof import("../context/scene-editing-context")>()).selectionAfterLockChange,
  useOptionalSceneEditing: () => null,
  useSceneEditing: () => ({
    selectedActorIds: selection.actorIds,
    shapeEditTarget: selection.shapeEditTarget,
    selectActor: selection.selectActor,
    setSelectedActorIds: vi.fn(),
    gizmoTool: "translate",
    gizmoSpace: "world",
    snapEnabled: false,
    viewportMode: selection.mode,
    gridVisible: true,
    navmeshVisible: false,
    dragSelectActive: false,
    setDragSelectActive: vi.fn(),
    setFrameActorHandler: vi.fn(),
    setViewportDropApi: selection.setViewportDropApi,
    setOverlayLayoutOptions: selection.setOverlayLayoutOptions,
    previewGameCamera: false,
    saveEditorCameraPose: vi.fn(),
    loadEditorCameraPose: vi.fn(() => null),
    registerLiveEditorCamera: vi.fn(() => () => {}),
    pivotAroundCenter: false,
    viewportShadingMode: "pbr",
    collisionsVisible: false,
    outlinesVisible: true,
    pixelArtVisible: true,
  }),
}));

vi.mock("../components/viewport-toolbar", () => ({
  ViewportToolbar: ({ onDrop, dropDisabled, showPixelArt }: { onDrop?: () => void; dropDisabled?: boolean; showPixelArt?: boolean }) => (
    <>
      <button type="button" onClick={onDrop} disabled={dropDisabled} data-show-pixel-art={showPixelArt ? "true" : "false"}>Drop</button>
      <input aria-label="Toolbar Field" />
    </>
  ),
}));

vi.mock("../components/viewport-joystick", () => ({
  ViewportJoystickOverlay: () => null,
}));

vi.mock("../lib/viewport-render-gate", () => ({
  attachViewportRenderGate: () => () => {},
}));

class IntersectionObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (!("IntersectionObserver" in globalThis)) {
  globalThis.IntersectionObserver =
    IntersectionObserverStub as unknown as typeof IntersectionObserver;
}

const textureChunk = (id: string, kind: string, sha256: string) =>
  ({ id, kind, mime: "application/octet-stream", sha256, byteLength: 4, locator: { inline: { offset: 0, length: 4 } } });

/** A registry entry for a Texture; each registry write re-indexes it as a new object. */
async function textureAsset(guid: string, payload: Record<string, unknown>, chunks: Array<ReturnType<typeof textureChunk>>) {
  return {
    rootId: "project",
    path: `assets/${guid}.texture.hasset`,
    header: {
      ...readAssetDocumentHeader(await encodeAssetDocument({ type: "Texture", guid, name: guid, version: 1, payload })),
      payload,
      chunks,
    },
  };
}

function renderViewport() {
  return render(
    <DocumentWorkspaceProvider documentId="scene:S">
      <ViewportPanel {...({} as IDockviewPanelProps)} />
    </DocumentWorkspaceProvider>,
    { wrapper: SceneToolsProvider },
  );
}

describe("ViewportPanel engine", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(256);
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(256);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    receiveActiveAppSettingsUpdate({ viewportDropDistance: 10_000, linkedScaleKeys: [], viewportZoomButtons: false });
    handle.editor.zoomDrive.start.mockClear();
    createEngineMock.mockClear();
    handle.editor.setGridSettings.mockClear();
    handle.editor.gizmos.setSnap.mockClear();
    handle.editor.setLinkedScaleActors.mockClear();
    play.registerSharedEngine.mockClear();
    play.reportSceneViewportLoading.mockClear();
    play.playing = false;
    play.preparing = false;
    documents.openDocuments = [];
    documents.assetRegistry = null;
    documents.registryEpoch = 0;
    documents.projectDocument = null;
    selection.actorIds = [];
    selection.shapeEditTarget = null;
    documents.applySceneChange.mockClear();
    handle.loadScene.mockClear();
    handle.loadSceneAsync.mockReset().mockResolvedValue(undefined);
    handle.setMeshAssets.mockClear();
    handle.replaceTextureBytes.mockClear();
    handle.setMaterialDocuments.mockClear();
    handle.dispose.mockClear();
    handle.handOverTextures.mockClear();
    handle.engine.onContextRestoredObservable.add.mockClear();
    handle.engine.onContextRestoredObservable.remove.mockClear();
    handle.whenEditorModelsReady.mockReset().mockResolvedValue(undefined);
    handle.whenMaterialTexturesReady.mockReset().mockResolvedValue(undefined);
    handle.setRenderSettings.mockClear();
    handle.editor.camera.importSessionState.mockClear();
    handle.editor.camera.exportSessionState.mockClear();
    handle.prewarmSceneMaterials.mockReset().mockResolvedValue(undefined);
    handle.presentFirstFrame.mockReset().mockResolvedValue(undefined);
    documents.collectEditorMaterialLibrary.mockReset().mockResolvedValue({
      documents: new Map(),
      functions: new Map(),
      textureGuids: [],
    });
    documents.collectEditorTextureBytes.mockReset().mockResolvedValue(new Map());
    documents.collectEditorSpritePayloads.mockReset().mockResolvedValue([]);
    documents.collectEditorAudio.mockReset();
    handle.editor.syncSelectionDebug.mockClear();
  });

  it("supplies attenuation metadata for selected scene audio without loading source clips", async () => {
    const audioActor = createActor("speaker", "Speaker", { components: [{
      id: "audio", classId: "AudioComponent", properties: { audioAssetGuid: "sound" },
    }] });
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [audioActor] },
    }];
    const library = audioLibraryFromAssets({ mixerGuid: null, assets: [
      { guid: "sound", type: "Audio", payload: { soundAttenuationGuid: "near" } },
      { guid: "near", type: "SoundAttenuation", payload: { innerRadius: 3, maxRadius: 12 } },
    ] });
    const loadSourceBytes = vi.fn(async () => null);
    documents.collectEditorAudio.mockResolvedValue({ library, loadSourceBytes });
    selection.actorIds = ["speaker"];
    renderViewport();
    await waitFor(() => expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedActorIds: ["speaker"], audioLibrary: library }),
    ));
    expect(loadSourceBytes).not.toHaveBeenCalled();
  });

  it("tells its Engine that a read-only Scene takes no drag, and offers no Drop there", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [createActor("a", "A")] },
    }];
    selection.actorIds = ["a"];
    const viewport = (readOnly: boolean) => (
      <EditorReadOnlyContext.Provider value={readOnly}>
        <DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>
      </EditorReadOnlyContext.Provider>
    );
    const view = render(viewport(false), { wrapper: SceneToolsProvider });
    const drop = () => screen.getByRole<HTMLButtonElement>("button", { name: "Drop" });
    await waitFor(() => expect(drop().disabled).toBe(false));
    expect(handle.editor.setReadOnly).toHaveBeenLastCalledWith(false);
    view.rerender(viewport(true));
    expect(handle.editor.setReadOnly).toHaveBeenLastCalledWith(true);
    expect(drop().disabled).toBe(true);
  });

  it("passes the selected actors whose Scale is linked to the viewport", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [createActor("a", "A"), createActor("b", "B")] },
    }];
    selection.actorIds = ["a", "b"];
    act(() => receiveActiveAppSettingsUpdate({ linkedScaleKeys: ["actor:a"] }));
    renderViewport();
    await waitFor(() => expect(handle.editor.setLinkedScaleActors).toHaveBeenCalled());
    expect(handle.editor.setLinkedScaleActors).toHaveBeenLastCalledWith(["a"]);

    act(() => receiveActiveAppSettingsUpdate({ linkedScaleKeys: ["actor:a", "actor:b"] }));
    await waitFor(() => expect(handle.editor.setLinkedScaleActors).toHaveBeenLastCalledWith(["a", "b"]));
  });

  it("places with the Place on Surfaces settings and rests a placed actor in its placement's Undo step", async () => {
    const box = createActor("box", "Box");
    box.transform.position = [1, 0, 2];
    const moved = createActor("moved", "Moved");
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [box, moved] },
    }];
    handle.editor.restActorsOnSurface.mockReturnValue([
      { actorId: "box", position: [1, 0.5, 2], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    ]);
    renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const api = selection.setViewportDropApi.mock.calls.at(-1)![0]!;

    act(() => receiveActiveAppSettingsUpdate({ viewportPlacementDistance: 12 }));
    expect(api.placementAtViewCenter()).toEqual({ position: [0, 0, -12], normal: null });
    act(() => receiveActiveAppSettingsUpdate({ viewportPlaceOnSurfaces: false }));
    expect(api.placementAtViewCenter()).toEqual({ position: [0, 0, -4], normal: null });

    // "moved" is no longer where its placement put it, so it keeps its position.
    act(() => api.restOnSurface([
      { actorId: "box", point: [1, 0, 2], normal: [0, 1, 0] },
      { actorId: "moved", point: [9, 9, 9], normal: [0, 1, 0] },
    ], "place:box"));
    await waitFor(() => expect(documents.applySceneChange).toHaveBeenCalledTimes(1));
    expect(handle.editor.restActorsOnSurface).toHaveBeenCalledWith([{ actorId: "box", point: [1, 0, 2], normal: [0, 1, 0] }]);
    const [, next, options] = documents.applySceneChange.mock.calls[0]!;
    expect(next.actors.find((actor) => actor.id === "box")?.transform.position).toEqual([1, 0.5, 2]);
    expect(options).toEqual({ mergeKey: "place:box" });
    handle.editor.restActorsOnSurface.mockReset().mockReturnValue([]);
    receiveActiveAppSettingsUpdate({ viewportPlaceOnSurfaces: true, viewportPlacementDistance: 25 });
  });

  it("prepares only the active scene's required water and resource catalog", async () => {
    const assets = await Promise.all(["used", "unused"].map(async (guid) => ({
      rootId: "project", path: `assets/${guid}.water.hasset`,
      header: readAssetDocumentHeader(await encodeAssetDocument({ type: "Water", guid, name: guid, version: 1, payload: {} })),
    })));
    documents.assetRegistry = { list: () => assets, getByGuid: (guid) => assets.find((asset) => asset.header.guid === guid) };
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [createActor("water", "Water", { components: [{
        id: "water", classId: "WaterOceanComponent", properties: { waterGuid: "used" },
      }] })] },
    }];
    renderViewport();
    await waitFor(() => expect(handle.loadSceneAsync).toHaveBeenCalled());
    expect(documents.collectEditorWaterContent).toHaveBeenLastCalledWith(new Set(["used"]));
    expect(documents.collectEditorRenderTargets).toHaveBeenLastCalledWith(new Set(["used"]));
    expect(documents.collectEditorFontFaceEntries).toHaveBeenLastCalledWith(new Set());
  });

  it("defers a hidden dock canvas without blocking its sibling, then waits for a real presentation", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const width = vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(0);
    const callbacks = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
      readonly callback: () => void;
      constructor(callback: () => void) { this.callback = callback; }
      observe() { callbacks.add(this.callback); }
      disconnect() { callbacks.delete(this.callback); }
    });
    let present!: () => void;
    handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((resolve) => { present = resolve; }));
    renderViewport();
    await waitFor(() => expect(callbacks.size).toBeGreaterThan(0));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(createEngineMock).not.toHaveBeenCalled();
    expect(handle.loadScene).not.toHaveBeenCalled();
    expect(handle.presentFirstFrame).not.toHaveBeenCalled();
    await act(async () => {
      width.mockReturnValue(256);
      for (const callback of [...callbacks]) callback();
    });
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledOnce());
    expect(screen.getByRole("dialog").textContent).toContain("Presenting First Frame");
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    await act(async () => present());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true");
  });

  it("cancels a first frame when its tab hides and retries only after activation", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const width = vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(256);
    const callbacks = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
      readonly callback: () => void;
      constructor(callback: () => void) { this.callback = callback; }
      observe() { callbacks.add(this.callback); }
      disconnect() { callbacks.delete(this.callback); }
    });
    let failPresentation!: (error: Error) => void;
    handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { failPresentation = reject; }));
    handle.dispose.mockImplementationOnce(() => failPresentation(new Error("Loading viewport disposed")));
    renderViewport();
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledOnce());
    await act(async () => {
      width.mockReturnValue(0);
      for (const callback of [...callbacks]) callback();
    });
    expect(handle.dispose).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(createEngineMock).toHaveBeenCalledOnce();
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    await act(async () => {
      width.mockReturnValue(256);
      for (const callback of [...callbacks]) callback();
    });
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    expect(createEngineMock).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      width.mockReturnValue(0);
      for (const callback of [...callbacks]) callback();
      width.mockReturnValue(256);
      for (const callback of [...callbacks]) callback();
    });
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(createEngineMock).toHaveBeenCalledTimes(2);
  });

  it("mounts blocking UI before scene creation and keeps it until the first frame", async () => {
    const scene = createDefaultScene();
    scene.settings.postProcessStack = [{
      id: "masked-pass", materialGuid: "mask-material", enabled: false,
      parameters: { Mask: { kind: "texture", textureAssetGuid: "entry-mask" } },
    }];
    const maskBytes = new Uint8Array([1, 2, 3, 4]);
    const renderTargets = new Map([["capture", { mode: "DepthPass", width: 256, height: 128 }]]);
    const renderTargetTextures = new Map([["capture-texture", { renderTargetGuid: "capture" }]]);
    documents.collectEditorRenderTargets.mockResolvedValueOnce({ renderTargets, renderTargetTextures });
    documents.collectEditorTextureBytes.mockImplementationOnce(async (_sprites, _tilesets, guids) =>
      new Map(guids?.includes("entry-mask") ? [["entry-mask", maskBytes]] : []));
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: scene,
    }];
    createEngineMock.mockImplementationOnce(() => {
      expect(screen.getByRole("dialog").textContent).toContain("Loading Scene");
      return handle;
    });
    let present!: () => void;
    handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((resolve) => { present = resolve; }));
    renderViewport();
    expect(createEngineMock).not.toHaveBeenCalled();
    expect(handle.loadScene).not.toHaveBeenCalled();
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledOnce());
    expect(handle.loadSceneAsync).toHaveBeenCalledWith(scene, expect.objectContaining({
      assets: expect.objectContaining({ textureBytes: new Map([["entry-mask", maskBytes]]), renderTargets, renderTargetTextures }),
    }));
    expect(screen.getByRole("dialog").textContent).toContain("Presenting First Frame");
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    await act(async () => present());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true");
  });

  it("collects once and waits for chunked realization before model readiness", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: createDefaultScene(),
    }];
    let finish!: () => void;
    handle.loadSceneAsync.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    renderViewport();
    await waitFor(() => expect(handle.loadSceneAsync).toHaveBeenCalledOnce());
    expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledOnce();
    expect(handle.setMaterialDocuments).not.toHaveBeenCalled();
    expect(handle.setMeshAssets).not.toHaveBeenCalled();
    expect(handle.loadScene).not.toHaveBeenCalled();
    expect(handle.whenEditorModelsReady).not.toHaveBeenCalled();
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    await act(async () => finish());
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
  });

  it.each(["create", "realize", "assets", "shaders", "present"] as const)(
    "keeps %s failures unready and retries with a fresh transition", async (stage) => {
      documents.openDocuments = [{
        id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
        content: createDefaultScene(),
      }];
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      const failure = new Error("Unavailable scene resource");
      if (stage === "create") createEngineMock.mockImplementationOnce(() => { throw failure; });
      if (stage === "realize") handle.loadSceneAsync.mockRejectedValueOnce(failure);
      if (stage === "assets") documents.collectEditorTextureBytes.mockRejectedValueOnce(failure);
      if (stage === "shaders") handle.prewarmSceneMaterials.mockRejectedValueOnce(failure);
      if (stage === "present") handle.presentFirstFrame.mockRejectedValueOnce(failure);
      try {
        renderViewport();
        await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Scene Loading Failed"));
        expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
        if (stage !== "create") expect(handle.dispose).toHaveBeenCalledOnce();
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
        expect(createEngineMock).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      } finally {
        errorLog.mockRestore();
      }
    },
  );

  it("shows Viewport Zoom Buttons once the scene is ready, driving the Engine's zoom, and hides them on a failed load", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    handle.loadSceneAsync.mockRejectedValueOnce(new Error("Unavailable scene resource"));
    try {
      renderViewport();
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Scene Loading Failed"));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.getByTestId("viewport-load-failed")).toBeTruthy());
      expect(screen.queryByTestId("viewport-zoom-controls")).toBeNull();

      fireEvent.click(screen.getByTestId("viewport-load-retry"));
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      const zoomIn = screen.getByRole("button", { name: "Zoom In" });
      expect(screen.getByTestId("viewport-zoom-controls").contains(zoomIn)).toBe(true);
      dispatchPointerEvent(zoomIn, "pointerdown");
      expect(handle.editor.zoomDrive.start).toHaveBeenCalledExactlyOnceWith(1);
      dispatchPointerEvent(zoomIn, "pointerup");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("keeps Retry in the viewport after closing a failed load and holds Play only while loading", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    handle.loadSceneAsync.mockRejectedValueOnce(new Error("Unavailable scene resource"));
    try {
      renderViewport();
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Scene Loading Failed"));
      expect(play.reportSceneViewportLoading).toHaveBeenCalledWith("scene:S", true);
      expect(play.reportSceneViewportLoading).toHaveBeenLastCalledWith("scene:S", false);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(screen.getByTestId("viewport-load-retry"));
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      expect(screen.queryByTestId("viewport-load-failed")).toBeNull();
      expect(createEngineMock).toHaveBeenCalledTimes(2);
      expect(play.reportSceneViewportLoading).toHaveBeenLastCalledWith("scene:S", false);
    } finally {
      errorLog.mockRestore();
    }
  });

  it("closes a failed load when the project Engine goes away, leaving no Retry for the old Engine", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    handle.loadSceneAsync.mockRejectedValueOnce(new Error("Rendering context was lost during scene loading."));
    const liveEngine = play.ensureSharedEngine();
    try {
      const view = renderViewport();
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Scene Loading Failed"));
      // The project Engine is gone: its controller detaches every client.
      play.ensureSharedEngine.mockReturnValue(null as unknown as typeof liveEngine);
      play.sharedEngineGeneration = 2;
      view.rerender(
        <DocumentWorkspaceProvider documentId="scene:S">
          <ViewportPanel {...({} as IDockviewPanelProps)} />
        </DocumentWorkspaceProvider>,
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByTestId("viewport-load-failed")).toBeNull();
      expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    } finally {
      play.ensureSharedEngine.mockReturnValue(liveEngine);
      play.sharedEngineGeneration = 1;
      errorLog.mockRestore();
    }
  });

  it("closes its loading dialog when a Simulation takes the viewport mid-load, and reloads on restore", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    let viewport!: SimulationViewport;
    play.registerSimulationViewport = (registered) => { viewport = registered; return () => {}; };
    // The first load never finishes warming shaders, as one blocked on a slow driver does.
    handle.prewarmSceneMaterials.mockReturnValueOnce(new Promise<void>(() => {}));
    try {
      renderViewport();
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("Compiling Shaders"));
      expect(play.reportSceneViewportLoading).toHaveBeenLastCalledWith("scene:S", true);
      await act(async () => { await viewport.suspend(); });
      // The Simulation is about to run over the viewport; a stale modal here would sit on top of it.
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(play.reportSceneViewportLoading).toHaveBeenLastCalledWith("scene:S", false);
      expect(handle.dispose).toHaveBeenCalledOnce();
      // Released without a handover: its textures are flushed with it.
      expect(handle.handOverTextures).not.toHaveBeenCalled();
      expect(createEngineMock).toHaveBeenCalledOnce();
      act(() => viewport.restore());
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      expect(createEngineMock).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } finally {
      play.registerSimulationViewport = undefined;
    }
  });

  it("is not ready while Play holds its released Engine, and is ready again once restored", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    let viewport!: SimulationViewport;
    play.registerSimulationViewport = (registered) => { viewport = registered; return () => {}; };
    try {
      renderViewport();
      const ready = () => screen.getByTestId("viewport-panel").getAttribute("data-scene-ready");
      await waitFor(() => expect(ready()).toBe("true"));
      await act(async () => { await viewport.suspend({ handOverTextures: true }); });
      // Released, the view has no Engine: anything waiting for readiness must wait for the restore.
      expect(handle.dispose).toHaveBeenCalledOnce();
      // Play's view takes over its textures, which the handle must know before it is disposed.
      expect(handle.handOverTextures).toHaveBeenCalledOnce();
      expect(handle.handOverTextures.mock.invocationCallOrder[0]).toBeLessThan(handle.dispose.mock.invocationCallOrder[0]!);
      expect(ready()).toBe("false");
      act(() => viewport.restore());
      await waitFor(() => expect(ready()).toBe("true"));
      expect(createEngineMock).toHaveBeenCalledTimes(2);
    } finally {
      play.registerSimulationViewport = undefined;
    }
  });

  it("applies compatible settings behind blocking progress without replacing the scene or camera", async () => {
    const scene = createDefaultScene();
    const document = {
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: scene,
    };
    documents.openDocuments = [document];
    documents.projectDocument = createEmptyProject("Rendering");
    const { settings } = documents.projectDocument;
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    let present!: () => void;
    handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((resolve) => { present = resolve; }));
    documents.projectDocument = { ...documents.projectDocument, settings: { ...settings, render: { ...settings.render, shadows: { ...DEFAULT_SHADOW_PROJECT_SETTINGS, softness: 0.4 } } } };
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    expect(handle.loadSceneAsync).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledTimes(2));
    expect(createEngineMock).toHaveBeenCalledOnce();
    expect(handle.dispose).not.toHaveBeenCalled();
    expect(handle.editor.camera.importSessionState).toHaveBeenCalledOnce();
    expect(handle.editor.camera.exportSessionState).not.toHaveBeenCalled();
    expect(handle.setRenderSettings).toHaveBeenCalledWith(expect.objectContaining({ shadows: expect.objectContaining({ softness: 0.4 }) }));
    expect(screen.getByRole("dialog").textContent).toContain("Updating Rendering");
    expect(screen.getByRole("dialog").textContent).toContain("Presenting First Frame");
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    await act(async () => present());
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    documents.openDocuments = [...documents.openDocuments];
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 180)); });
    expect(createEngineMock).toHaveBeenCalledOnce();
    expect(handle.presentFirstFrame).toHaveBeenCalledTimes(2);
  });

  it("applies a value of the Scene's Post-Processing overrides live, with no dialog over the Inspector", async () => {
    const scene = createDefaultScene();
    const open = (weight: number) => {
      documents.openDocuments = [{
        id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
        content: { ...scene, settings: { ...scene.settings, effectsOverrides: { bloom: { enabled: true, weight } } } },
      }];
    };
    open(0.25);
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const presented = handle.presentFirstFrame.mock.calls.length;
    handle.loadScene.mockClear();
    open(0.3);
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    await waitFor(() => expect(handle.loadScene.mock.calls.at(-1)?.[0].settings.effectsOverrides).toEqual({ bloom: { enabled: true, weight: 0.3 } }));
    // Longer than a rendering update's coalescing delay.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(screen.queryByTestId("scene-loading-dialog")).toBeNull();
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true");
    expect(handle.presentFirstFrame).toHaveBeenCalledTimes(presented);
  });

  it("recreates compiled material ownership when shading changes while keeping the project Engine", async () => {
    documents.projectDocument = createEmptyProject("Rendering");
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const project = documents.projectDocument;
    documents.projectDocument = { ...project, settings: { ...project.settings, render: { ...project.settings.render, mode: "cel" } } };
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    expect(handle.dispose).toHaveBeenCalledOnce();
    expect(handle.editor.camera.exportSessionState).toHaveBeenCalledOnce();
    expect(createEngineMock.mock.calls[1]?.[1]?.sharedEngine).toBe(createEngineMock.mock.calls[0]?.[1]?.sharedEngine);
  });

  it("keeps Engine Settings open, focused and interactive while its Scalability change waits, then updates rendering once it closes", async () => {
    const previousProject = documents.projectDocument;
    documents.projectDocument = createEmptyProject("Rendering");
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    // Overall Quality Low: every Scalability group at Low.
    const allLow = (scalability: Parameters<typeof resolveRenderingQuality>[0]) =>
      QUALITY_GROUPS.every((group) => qualityGroupLabel(resolveRenderingQuality(scalability), group) === "low");
    const appliedLow = () => handle.setRenderSettings.mock.calls.some(([settings]) => allLow(settings as Parameters<typeof resolveRenderingQuality>[0]));
    function EngineSettingsHost() {
      const [open, setOpen] = useState(true);
      return <SettingsModal open={open} onOpenChange={setOpen} scope="engine" initialCategoryId="scalability" />;
    }
    try {
      render(
        <AppSettingsProvider>
          <DocumentWorkspaceProvider documentId="scene:S">
            <ViewportPanel {...({} as IDockviewPanelProps)} />
          </DocumentWorkspaceProvider>
          <EngineSettingsHost />
        </AppSettingsProvider>,
        { wrapper: SceneToolsProvider },
      );
      const ready = () => screen.getByTestId("viewport-panel").getAttribute("data-scene-ready");
      await waitFor(() => expect(ready()).toBe("true"));
      // The rendering update this change starts would stay on its first frame until `present` runs.
      let present!: () => void;
      handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((resolve) => { present = resolve; }));
      const modal = screen.getByTestId("engine-settings-modal");
      const overall = await screen.findByLabelText("Overall Quality");
      fireEvent.click(overall);
      const low = await screen.findByRole("option", { name: "Low" });
      fireEvent.pointerDown(low);
      fireEvent.click(low);
      await waitFor(() => expect(allLow(getAppSettingsSnapshot().settings.scalability)).toBe(true));
      // Longer than the update's coalescing delay.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
      expect(screen.queryByTestId("scene-loading-dialog")).toBeNull();
      expect(screen.getAllByRole("dialog")).toEqual([modal]);
      expect(modal.isConnected && !modal.hasAttribute("data-closed")).toBe(true);
      expect(appliedLow()).toBe(false);
      expect(document.scrollingElement?.scrollTop ?? 0).toBe(0);
      expect(scrollTo).not.toHaveBeenCalled();
      await waitFor(() => expect(document.activeElement).toBe(overall));
      // The next press on the dropdown opens its list; Engine Settings stays open.
      fireEvent.click(overall);
      expect(await screen.findByRole("option", { name: "High" })).toBeTruthy();
      expect(modal.isConnected && !modal.hasAttribute("data-closed")).toBe(true);
      fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
      expect(screen.getByTestId("engine-settings-modal")).toBe(modal);
      // Closing Engine Settings applies the change behind the blocking progress.
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(screen.queryByTestId("engine-settings-modal")).toBeNull());
      await waitFor(() => expect(screen.getByTestId("scene-loading-dialog").textContent).toContain("Updating Rendering"));
      await waitFor(() => expect(appliedLow()).toBe(true));
      await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledTimes(2));
      expect(screen.getByTestId("scene-loading-dialog").textContent).toContain("Presenting First Frame");
      expect(ready()).toBe("false");
      await act(async () => present());
      await waitFor(() => expect(ready()).toBe("true"));
    } finally {
      documents.projectDocument = previousProject;
      await createAppSettingsStore().update((settings) => { settings.scalability = normalizeScalabilitySettings(undefined); });
    }
  }, 30_000);

  it("rejects stale same-handle asset completion while the replacement waits for presentation", async () => {
    const document = {
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    };
    documents.openDocuments = [document];
    let finishOldAssets!: () => void;
    documents.collectEditorSpritePayloads.mockReturnValueOnce(new Promise<[]>((resolve) => { finishOldAssets = () => resolve([]); }));
    let present!: () => void;
    handle.presentFirstFrame.mockReturnValueOnce(new Promise<void>((resolve) => { present = resolve; }));
    const view = renderViewport();
    await waitFor(() => expect(documents.collectEditorSpritePayloads).toHaveBeenCalledOnce());
    documents.openDocuments = [{ ...document, content: { ...document.content, name: "Replacement" } }];
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    await waitFor(() => expect(handle.presentFirstFrame).toHaveBeenCalledOnce());
    await act(async () => finishOldAssets());
    expect(handle.loadSceneAsync).toHaveBeenCalledOnce();
    expect(handle.setMeshAssets).not.toHaveBeenCalled();
    expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("false");
    expect(screen.getByRole("dialog").textContent).toContain("Presenting First Frame");
    await act(async () => present());
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    expect(createEngineMock).toHaveBeenCalledOnce();
  });

  it("persists a spline viewport gesture as one scene edit on the addressed component", async () => {
    const actor = createActor("a", "Path");
    actor.components.push({ id: "path", classId: "SplineComponent", properties: {
      points: [[0, 0, 0], [0, 0, 5]], curvature: 0.5, closed: false,
    } });
    const untouched = createActor("b", "Other");
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [actor, untouched] },
    }];
    renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const options = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
    act(() => options.onComponentShapeEdit?.({ actorId: "a", componentId: "path", properties: { points: [[1, 2, 3], [4, 5, 6]] } }));
    expect(documents.applySceneChange).toHaveBeenCalledOnce();
    const next = documents.applySceneChange.mock.calls[0]![1];
    expect(next.actors[0]!.components.at(-1)!.properties).toEqual({ points: [[1, 2, 3], [4, 5, 6]], curvature: 0.5, closed: false });
    expect(next.actors[0]!.transform).toBe(actor.transform);
    expect(next.actors[1]).toBe(untouched);
    expect(actor.components.at(-1)!.properties.points).toEqual([[0, 0, 0], [0, 0, 5]]);
  });

  it.each([
    { actorIds: ["paths"], target: { actorId: "paths", componentId: "curve" }, expected: ["curve"] },
    { actorIds: ["other"], target: { actorId: "paths", componentId: "curve" }, expected: undefined },
    { actorIds: ["paths", "other"], target: { actorId: "paths", componentId: "curve" }, expected: undefined },
    { actorIds: ["paths"], target: { actorId: "paths", componentId: "deleted" }, expected: undefined },
  ])("forwards only a valid sole actor's explicit shape target ($actorIds, $target.componentId)", async ({ actorIds, target, expected }) => {
    const actor = createActor("paths", "Paths", { components: [
      { id: "river", classId: "WaterRiverComponent", properties: {} },
      { id: "curve", classId: "SplineComponent", properties: {} },
    ] });
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: { ...createDefaultScene(), actors: [actor, createActor("other", "Other")] } }];
    selection.actorIds = actorIds;
    selection.shapeEditTarget = target;
    renderViewport();
    await waitFor(() => expect(handle.editor.syncSelectionDebug).toHaveBeenLastCalledWith(expect.objectContaining({ selectedActorIds: actorIds, selectedComponentIds: expected })));
    expect(documents.applySceneChange).not.toHaveBeenCalled();
  });

  it("drops the selected actors in one scene edit and leaves no-hit actors untouched", async () => {
    const a = createActor("a", "Box A");
    const b = createActor("b", "Box B");
    const miss = createActor("miss", "No Surface");
    const scene = { ...createDefaultScene(), actors: [a, b, miss] };
    documents.openDocuments = [{
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: scene,
    }];
    selection.actorIds = [a.id, b.id, miss.id];
    const stop = engineCommandBus.subscribe((command) => {
      if (command.type !== "editor.drop") return;
      expect(command.maxDistance).toBe(25_000.5);
      expect(command.viewportId).toBe(createEngineMock.mock.calls.at(-1)?.[1]?.editorViewportId);
      expect(command.actorIds).toEqual([a.id, b.id, miss.id]);
      engineCommandBus.dispatch({
        type: "editor.drop.result",
        viewportId: command.viewportId,
        requestId: command.requestId,
        transforms: [
          { actorId: a.id, ...a.transform, position: [0, -3, 0] },
          { actorId: b.id, ...b.transform, position: [0, -8, 0] },
        ],
      });
    });
    try {
      renderViewport();
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      act(() => receiveActiveAppSettingsUpdate({ viewportDropDistance: 25_000.5 }));
      fireEvent.click(screen.getByRole("button", { name: "Drop" }));
      expect(documents.applySceneChange).toHaveBeenCalledTimes(1);
      const next = documents.applySceneChange.mock.calls[0]![1];
      expect(next.actors.map((actor: typeof a) => actor.transform.position)).toEqual([[0, -3, 0], [0, -8, 0], [0, 0, 0]]);
      expect(next.actors[2]).toBe(miss);
    } finally {
      stop();
    }
  });

  describe("a clip previewed in Timeline mode", () => {
    const key = (id: string, Value: unknown) => ({ id, Time: 0, Value, Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0 });
    const half = Math.SQRT1_2;
    // The clip shows "a" at x 500 turned 90 degrees; its authored pose is the origin. "b" is not animated.
    const shown = { rotation: [0, half, 0, half] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const animated = (): SerializedScene => ({
      ...createDefaultScene(),
      actors: [createActor("a", "Animated"), createActor("b", "Still")],
      timelineClips: [{ ...createTimelineClip("clip", "Intro"), objects: [{ id: "o", actorId: "a", tracks: [
        { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("l0", { x: 500, y: 1000, z: 0 })] },
        { id: "rot", target: { kind: "transform", property: "rotation" }, valueType: "rotator", keys: [key("r0", { pitch: 0, yaw: 90, roll: 0 })] },
      ] }] }],
    });
    let tools: ReturnType<typeof useSceneTools>;
    const Tools = () => { tools = useSceneTools(); return null; };

    async function previewClip(scene: SerializedScene, autoKey: boolean) {
      documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: scene, layout: { sceneMode: "timeline" } }];
      selection.actorIds = ["a", "b"];
      render(<><Tools /><DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider></>, { wrapper: SceneToolsProvider });
      act(() => { tools.setTimelineClipId("clip"); tools.setTimelineAutoKey(autoKey); });
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      await waitFor(() => expect((screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement).disabled).toBe(false));
    }

    /** Drops both actors: the engine answers with the poses it draws. */
    function drop() {
      const stop = engineCommandBus.subscribe((command) => {
        if (command.type !== "editor.drop") return;
        engineCommandBus.dispatch({ type: "editor.drop.result", viewportId: command.viewportId, requestId: command.requestId, transforms: [
          { actorId: "a", ...shown, position: [500, 2, 0] },
          { actorId: "b", position: [0, -3, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        ] });
      });
      try { fireEvent.click(screen.getByRole("button", { name: "Drop" })); } finally { stop(); }
    }

    /** Ends a Game Camera pilot gesture that moved "a" along X only. */
    function pilot() {
      const options = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
      act(() => options.onPilotedActorMoveEnd?.({ actorId: "a", ...shown, position: [600, 1000, 0] }));
    }

    it.each([
      ["Drop", drop, { x: 500, y: 2, z: 0 }, [0, -3, 0]],
      ["a piloted camera move", pilot, { x: 600, y: 1000, z: 0 }, [0, 0, 0]],
    ] as const)("keys what %s changes with Auto Key and never stores the previewed pose", async (_name, move, value, still) => {
      const scene = animated();
      await previewClip(scene, true);
      move();
      expect(documents.applySceneChange).toHaveBeenCalledOnce();
      const next = documents.applySceneChange.mock.calls[0]![1];
      expect(next.actors[0]!.transform).toEqual(scene.actors[0]!.transform);
      expect(next.actors[1]!.transform.position).toEqual(still);
      const [location, rotation] = next.timelineClips![0]!.objects[0]!.tracks;
      expect(location!.keys.map((entry) => [entry.Time, entry.Value])).toEqual([[0, value]]);
      expect(rotation).toEqual(scene.timelineClips![0]!.objects[0]!.tracks[1]);
    });

    it.each([
      ["Drop", drop, { x: 500, y: 2, z: 0 }],
      ["a piloted camera move", pilot, { x: 600, y: 1000, z: 0 }],
    ] as const)("only previews what %s changes on an animated channel without Auto Key", async (_name, move, value) => {
      const scene = animated();
      await previewClip(scene, false);
      move();
      for (const [, next] of documents.applySceneChange.mock.calls) {
        expect(next.actors[0]!.transform).toEqual(scene.actors[0]!.transform);
        expect(next.timelineClips).toEqual(scene.timelineClips);
      }
      expect([...tools.timelineUnkeyed]).toEqual([["loc", value]]);
    });
  });

  it("does not dirty the scene when Drop has no surface or editing is unavailable", async () => {
    const actor = createActor("a", "Box");
    documents.openDocuments = [{
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [actor] },
    }];
    selection.actorIds = [actor.id];
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(documents.applySceneChange).not.toHaveBeenCalled();
    play.playing = true;
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    expect((screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("reads the stored navmesh once while scene edits redraw its overlay", async () => {
    const scene = createDefaultScene();
    const document = {
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...scene, settings: { ...scene.settings, showNavmesh: true } },
    };
    const stored = new Uint8Array([1, 2, 3]);
    documents.readAssetChunk.mockReset().mockResolvedValue(stored);
    navmeshOverlaySync.mockClear();
    documents.openDocuments = [document];
    const view = renderViewport();
    await waitFor(() => expect(navmeshOverlaySync).toHaveBeenCalledWith(stored, []));
    const syncs = navmeshOverlaySync.mock.calls.length;
    documents.openDocuments = [{ ...document, content: { ...document.content, actors: [createActor("box", "Box")] } }];
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    await waitFor(() => expect(navmeshOverlaySync.mock.calls.length).toBeGreaterThan(syncs));
    expect(navmeshOverlaySync).toHaveBeenLastCalledWith(stored, []);
    expect(documents.readAssetChunk).toHaveBeenCalledOnce();
  });

  describe("a Show Navmesh overlay that cannot be drawn", () => {
    const scene = createDefaultScene();
    const document = {
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...scene, settings: { ...scene.settings, showNavmesh: true } },
    };
    const logs: string[] = [];
    let stop = () => {};
    beforeEach(() => {
      logs.length = 0;
      stop = engineCommandBus.subscribe((command) => {
        if (command.type === "log") logs.push(command.message);
      });
      documents.openDocuments = [document];
      navmeshOverlaySync.mockClear();
    });
    afterEach(() => {
      stop();
      navmeshOverlaySync.mockReset();
    });

    it("logs a failed draw once, however many scene edits retry it", async () => {
      documents.readAssetChunk.mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
      navmeshOverlaySync.mockRejectedValue(new Error("bad navmesh bytes"));
      const view = renderViewport();
      await waitFor(() => expect(logs).toEqual(["Show Navmesh could not draw the navmesh: bad navmesh bytes"]));
      const syncs = navmeshOverlaySync.mock.calls.length;
      documents.openDocuments = [{ ...document, content: { ...document.content, actors: [createActor("box", "Box")] } }];
      view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
      await waitFor(() => expect(navmeshOverlaySync.mock.calls.length).toBeGreaterThan(syncs));
      await Promise.resolve();
      expect(logs).toHaveLength(1);
    });

    it("logs a failed read of the stored navmesh and still draws the blockers", async () => {
      documents.readAssetChunk.mockReset().mockRejectedValue(new Error("chunk unreadable"));
      renderViewport();
      await waitFor(() => expect(navmeshOverlaySync).toHaveBeenCalledWith(null, []));
      expect(logs).toEqual(["Show Navmesh could not draw the navmesh: chunk unreadable"]);
    });
  });

  it("disables Drop while changed scene models are loading", async () => {
    const actor = createActor("a", "Box");
    const document = {
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [actor] },
    };
    documents.openDocuments = [document];
    selection.actorIds = [actor.id];
    const view = renderViewport();
    const button = () => screen.getByRole("button", { name: "Drop" }) as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(false));
    let finishModels!: () => void;
    handle.whenEditorModelsReady.mockReturnValueOnce(new Promise<void>((resolve) => { finishModels = resolve; }));
    documents.openDocuments = [{ ...document, content: { ...document.content, actors: [{ ...actor, name: "Updated Box" }] } }];
    view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    try {
      expect(button().disabled).toBe(true);
      fireEvent.click(button());
      expect(documents.applySceneChange).not.toHaveBeenCalled();
    } finally {
      finishModels();
    }
    await waitFor(() => expect(button().disabled).toBe(false));
  });

  it("does not recreate the Engine when applySceneChange identity changes", async () => {
    const { rerender } = renderViewport();
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledTimes(1));
    documents.applySceneChange = vi.fn(async () => false);
    rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    expect(createEngineMock).toHaveBeenCalledTimes(1);
  });

  it("keeps its Engine view and loaded scene through every Scene mode, with no blocking load", async () => {
    const document = {
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(), layout: { sceneMode: "design" },
    };
    documents.openDocuments = [document];
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    expect(handle.loadSceneAsync).toHaveBeenCalledOnce();
    const loadingReports = play.reportSceneViewportLoading.mock.calls.length;
    for (const sceneMode of ["landscape", "foliage", "timeline", "script", "design"]) {
      documents.openDocuments = [{ ...document, layout: { sceneMode } }];
      view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true");
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(createEngineMock).toHaveBeenCalledOnce();
    expect(handle.dispose).not.toHaveBeenCalled();
    expect(handle.loadSceneAsync).toHaveBeenCalledOnce();
    // A mode change never holds Play behind a scene load.
    expect(play.reportSceneViewportLoading).toHaveBeenCalledTimes(loadingReports);
  });

  it("creates the viewport Scene on the project Engine", async () => {
    renderViewport();
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledOnce());
    expect(play.ensureSharedEngine).toHaveBeenCalled();
    expect(createEngineMock).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({
        editor: true,
        sharedEngine: play.ensureSharedEngine(),
      }),
    );
    expect(createEngineMock.mock.results[0]?.value.editor.setDrawMeshCollision).toHaveBeenCalledWith(
      false,
    );
    expect(createEngineMock.mock.results[0]?.value.editor.setShowOutlines).toHaveBeenCalledWith(true);
  });

  it("offers Show Pixel Art in a Scene's own viewport and not in a Scene Layer's tab, which never draws the mode", async () => {
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: createDefaultScene() }];
    const view = renderViewport();
    expect(screen.getByRole("button", { name: "Drop" }).getAttribute("data-show-pixel-art")).toBe("true");
    view.unmount();
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene-layer", path: "assets/HUD.overlay.hasset", label: "HUD" }, content: null }];
    renderViewport();
    expect(screen.getByRole("button", { name: "Drop" }).getAttribute("data-show-pixel-art")).toBe("false");
  });

  it("requests the overlay transform box for SceneLayer documents", async () => {
    documents.openDocuments = [
      {
        id: "scene:S",
        ref: {
          kind: "scene-layer",
          path: "assets/HUD.overlay.hasset",
          label: "HUD",
        },
        content: null,
      },
    ];
    renderViewport();
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledOnce());
    expect(createEngineMock).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ overlayTransformBox: true }),
    );
  });

  it("remounts the engine when a SceneLayer document appears", async () => {
    const { rerender } = renderViewport();
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledOnce());
    expect(createEngineMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ overlayTransformBox: false }),
    );
    documents.openDocuments = [
      {
        id: "scene:S",
        ref: {
          kind: "scene-layer",
          path: "assets/HUD.overlay.hasset",
          label: "HUD",
        },
        content: null,
      },
    ];
    rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    await waitFor(() => expect(createEngineMock).toHaveBeenCalledTimes(2));
    expect(createEngineMock.mock.calls.at(-1)?.[1]).toEqual(
      expect.objectContaining({ overlayTransformBox: true }),
    );
  });

  it("pushes independent 2D grid, movement snap, and camera bounds after engine creation", async () => {
    selection.mode = "2d";
    const scene = {
      name: "HUD",
      viewportMode: "2d" as const,
      settings: {
        grid: { tileSize: 400, tileSubdivisions: 4, snapTranslate: 50 },
        cameraBounds2D: { width: 16, height: 9 },
        cameraLocation2D: [200, -100],
        defaultCameraActorId: null,
        layerCanvas: { sizeMode: "custom", customSizePx: { width: 3200, height: 1800 }, rootAnchor: "center", scaling: "fitToScreen" },
      },
      overlayEditor: true,
      actors: [],
      folders: [],
    };
    documents.openDocuments = [
      {
        id: "scene:S",
        ref: {
          kind: "scene-layer",
          path: "assets/HUD.overlay.hasset",
          label: "HUD",
        },
        content: scene,
      },
    ];
    renderViewport();
    await waitFor(() => {
      expect(handle.editor.setGridSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          tileSize: 400,
          // The outline is the layer's 3200 x 1800 px canvas (layer units are pixels) moved by its Camera Location.
          cameraBounds2D: { width: 3200, height: 1800, center: [200, -100] },
        }),
      );
      // Grid is applied during construction; snap follows the engineEpoch effect.
      expect(handle.editor.gizmos.setSnap).toHaveBeenLastCalledWith(
        expect.objectContaining({ translate: 50 }),
      );
    });
    selection.mode = "3d";
  });

  it("pauses its view while a session holds the editor's views, and draws the same view again, without reloading, once released", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const { rerender } = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const loads = handle.loadSceneAsync.mock.calls.length;
    const rerenderPanel = () => rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    try {
      play.editorViewsPaused = true;
      rerenderPanel();
      expect(syncEditorPlayState).toHaveBeenLastCalledWith(handle, true);
      // Paused, it takes no picks or gizmo drags: it would change what it shows while drawing nothing.
      expect(getComputedStyle(screen.getByTestId("viewport-canvas")).pointerEvents).toBe("none");
      play.editorViewsPaused = false;
      rerenderPanel();
      expect(syncEditorPlayState).toHaveBeenLastCalledWith(handle, false);
      expect(getComputedStyle(screen.getByTestId("viewport-canvas")).pointerEvents).not.toBe("none");
      // Kept, not released: the same Engine view and Scene, ready throughout.
      expect(handle.dispose).not.toHaveBeenCalled();
      expect(createEngineMock).toHaveBeenCalledOnce();
      expect(handle.loadSceneAsync).toHaveBeenCalledTimes(loads);
      expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true");
    } finally {
      play.editorViewsPaused = false;
    }
  });

  it("finishes loading a view rebuilt while a settings window holds a rendering change, then applies the change once it closes", async () => {
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: createDefaultScene() }];
    const project = createEmptyProject("Rendering");
    const { render } = project.settings;
    documents.projectDocument = project;
    const { rerender } = renderViewport();
    const ready = () => waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    await ready();
    const softness = () => handle.setRenderSettings.mock.calls.map(([settings]) => (settings as { shadows: { softness: number } }).shadows.softness);
    const release = holdRenderingUpdates();
    try {
      documents.projectDocument = { ...project, settings: { ...project.settings, render: { ...render, shadows: { ...DEFAULT_SHADOW_PROJECT_SETTINGS, softness: 0.4 } } } };
      rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
      // The GPU context comes back: the loading dialog must not wait for the window it covers to close.
      const restored = handle.engine.onContextRestoredObservable.add.mock.calls.at(-1)![0] as () => void;
      act(() => restored());
      await waitFor(() => expect(createEngineMock).toHaveBeenCalledTimes(2));
      await ready();
      await waitFor(() => expect(screen.queryByTestId("scene-loading-dialog")).toBeNull());
      expect(softness()).not.toContain(0.4);
    } finally {
      act(() => release());
    }
    await waitFor(() => expect(softness()).toContain(0.4));
    await ready();
  });

  it("reloads after a context restore that came while a game held it paused only once it may draw again", async () => {
    documents.openDocuments = [{
      id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const { rerender } = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const rerenderPanel = () => rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    const restored = handle.engine.onContextRestoredObservable.add.mock.calls.at(-1)![0] as () => void;
    try {
      play.editorViewsPaused = true;
      rerenderPanel();
      // A reload now could not present, and would fail over the game.
      act(() => restored());
      expect(createEngineMock).toHaveBeenCalledOnce();
      play.editorViewsPaused = false;
      rerenderPanel();
      await waitFor(() => expect(createEngineMock).toHaveBeenCalledTimes(2));
    } finally {
      play.editorViewsPaused = false;
    }
  });

  it.each(["Material", "MaterialFunction"])("refreshes a saved %s without reloading the scene", async (type) => {
    const savedAsset = async (value: number) => ({
      rootId: "project",
      path: "assets/Surface.material.hasset",
      header: readAssetDocumentHeader(await encodeAssetDocument({
        type,
        guid: "saved-material",
        name: "Surface",
        version: 1,
        payload: { value },
      })),
    });
    let asset = await savedAsset(1);
    documents.assetRegistry = { list: () => [asset], getByGuid: () => asset };
    documents.openDocuments = [{
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    const { rerender } = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const initialLoads = handle.loadScene.mock.calls.length;
    const initialMaterials = handle.setMaterialDocuments.mock.calls.length;
    const updatedDocument = { ...createDefaultMaterialDocument(), name: "Saved Surface" };
    const updatedDocuments = new Map([["surface", updatedDocument]]);
    const newTexture = new Uint8Array([1, 2, 3, 4]);
    documents.collectEditorMaterialLibrary.mockResolvedValueOnce({
      documents: updatedDocuments,
      functions: new Map(),
      textureGuids: ["new-texture"],
    });
    documents.collectEditorTextureBytes.mockResolvedValueOnce(new Map([["new-texture", newTexture]]));
    asset = await savedAsset(2);
    documents.registryEpoch += 1;
    rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    await waitFor(() => {
      expect(handle.setMaterialDocuments).toHaveBeenLastCalledWith(updatedDocuments, new Map());
      expect(handle.setMeshAssets).toHaveBeenLastCalledWith(expect.objectContaining({
        textureBytes: new Map([["new-texture", newTexture]]),
      }));
    });
    expect(handle.loadScene).toHaveBeenCalledTimes(initialLoads);
    expect(handle.setMaterialDocuments).toHaveBeenCalledTimes(initialMaterials + 1);

    // An unchanged Save All / registry reindex must not trigger another load.
    asset = await savedAsset(2);
    documents.registryEpoch += 1;
    documents.openDocuments = [...documents.openDocuments];
    rerender(
      <DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>,
    );
    await Promise.resolve();
    expect(handle.setMaterialDocuments).toHaveBeenCalledTimes(initialMaterials + 1);
  });

  it("gives the engine each Tilemap's revision, which holds while other assets are saved and moves with its own save or open document", async () => {
    // A Tilemap is stored as its normalized map, so each revision saves a different map width.
    const saved = async (type: string, guid: string, value: number) => ({
      rootId: "project",
      path: `assets/${guid}.hasset`,
      header: readAssetDocumentHeader(await encodeAssetDocument({
        type, guid, name: guid, version: 1, payload: type === "Tilemap" ? { width: 16 + value } : { value },
      })),
    });
    const scene = {
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    };
    const first = await saved("Tilemap", "map-first", 1);
    const second = await saved("Tilemap", "map-second", 1);
    let assets = [first, second, await saved("Material", "surface", 1)];
    documents.assetRegistry = { list: () => assets, getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid) } as never;
    documents.openDocuments = [scene];
    const { rerender } = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const revisions = (installed: unknown) => (installed as { payloadRevisions: Map<string, string> }).payloadRevisions;
    const loadOptions = handle.loadSceneAsync.mock.lastCall as unknown as [unknown, { assets: unknown }];
    const loaded = revisions(loadOptions[1].assets);
    expect([...loaded.keys()].sort()).toEqual(["map-first", "map-second"]);

    const change = async (update: () => Promise<void> | void) => {
      const installs = handle.setMeshAssets.mock.calls.length;
      await update();
      documents.registryEpoch += 1;
      rerender(<DocumentWorkspaceProvider documentId="scene:S">
        <ViewportPanel {...({} as IDockviewPanelProps)} />
      </DocumentWorkspaceProvider>);
      await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalledTimes(installs + 1));
      return revisions(handle.setMeshAssets.mock.lastCall![0]);
    };

    // Saving an unrelated resource re-collects everything, and the Tilemaps keep their revisions.
    const afterMaterial = await change(async () => { assets = [first, second, await saved("Material", "surface", 2)]; });
    expect(afterMaterial).toEqual(loaded);

    // Saving a Tilemap moves only its revision.
    const afterSave = await change(async () => { assets = [await saved("Tilemap", "map-first", 2), second, assets[2]!]; });
    expect(afterSave.get("map-first")).not.toBe(loaded.get("map-first"));
    expect(afterSave.get("map-second")).toBe(loaded.get("map-second"));

    // An open Tilemap tab holds a newer document than the saved asset, and collection reads that one.
    const afterOpen = await change(async () => {
      documents.openDocuments = [scene, { id: "tilemap:second", ref: { kind: "tilemap", path: second.path, label: "second" }, content: { layers: [] } }];
      assets = [assets[0]!, second, await saved("Material", "surface", 3)];
    });
    expect(afterOpen.get("map-second")).not.toBe(afterSave.get("map-second"));
    expect(afterOpen.get("map-first")).toBe(afterSave.get("map-first"));
  });

  it("swaps a committed Texture encode in place, and still reloads assets when the Texture's content changes", async () => {
    const chunk = textureChunk;
    const texture = (payload: Record<string, unknown>, chunks: Array<ReturnType<typeof chunk>>) => textureAsset("tex", payload, chunks);
    const png = new Uint8Array([1, 2, 3, 4]);
    const ktx2 = new Uint8Array([9, 9, 9, 9, 9]);
    const reimported = new Uint8Array([5, 6, 7, 8]);
    let asset = await texture({ usage: "albedo", compressionState: "pending" }, [chunk("pixels", "pixels", "a")]);
    documents.assetRegistry = { list: () => [asset], getByGuid: () => asset };
    documents.openDocuments = [{
      id: "scene:S",
      ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
      content: createDefaultScene(),
    }];
    documents.collectEditorTextureBytes.mockResolvedValue(new Map([["tex", png]]));
    const { rerender } = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const refresh = () => rerender(<DocumentWorkspaceProvider documentId="scene:S">
      <ViewportPanel {...({} as IDockviewPanelProps)} />
    </DocumentWorkspaceProvider>);
    const loads = handle.loadScene.mock.calls.length;
    const installs = handle.setMeshAssets.mock.calls.length;
    const libraries = documents.collectEditorMaterialLibrary.mock.calls.length;
    const reads = documents.collectEditorTextureBytes.mock.calls.length;

    // A failed encode rewrites the header without touching what the viewport shows.
    asset = await texture({ usage: "albedo", compressionState: "encode_failed", encodeError: "Encoder failed." }, [chunk("pixels", "pixels", "a")]);
    documents.registryEpoch += 1;
    refresh();
    await act(async () => {});
    expect(documents.collectEditorTextureBytes).toHaveBeenCalledTimes(reads);

    // The commit swaps only that Texture, with nothing reloaded around it.
    documents.collectEditorTextureBytes.mockResolvedValueOnce(new Map([["tex", ktx2]]));
    asset = await texture(
      { usage: "albedo", compressionState: "compressed", ktx2ChunkId: "ktx2:abc" },
      [chunk("pixels", "pixels", "a"), chunk("ktx2:abc", "ktx2", "k")],
    );
    documents.registryEpoch += 1;
    refresh();
    await waitFor(() => expect(handle.replaceTextureBytes).toHaveBeenCalledWith(new Map([["tex", ktx2]])));
    expect(documents.collectEditorTextureBytes).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), ["tex"]);
    expect(documents.collectEditorTextureBytes).toHaveBeenCalledTimes(reads + 1);
    expect(handle.setMeshAssets).toHaveBeenCalledTimes(installs);
    expect(handle.loadScene).toHaveBeenCalledTimes(loads);
    expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(libraries);

    // A reimport changes the pixels: the whole asset set is installed again, not swapped.
    documents.collectEditorTextureBytes.mockResolvedValueOnce(new Map([["tex", reimported]]));
    asset = await texture(
      { usage: "albedo", compressionState: "compressed", ktx2ChunkId: "ktx2:abc" },
      [chunk("pixels", "pixels", "b"), chunk("ktx2:abc", "ktx2", "k")],
    );
    documents.registryEpoch += 1;
    refresh();
    await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalledTimes(installs + 1));
    await act(async () => {});
    expect(handle.replaceTextureBytes).toHaveBeenCalledTimes(1);
  });

  /** Mounts a loaded viewport whose scene installed these Textures as PNG, with their encodes still pending in the registry. */
  async function mountWithTextures(guids: readonly string[]) {
    const png = new Uint8Array([1, 2, 3, 4]);
    const ktx2 = (guid: string) => new Uint8Array([9, guid.charCodeAt(0)]);
    const sha = new Map(guids.map((guid) => [guid, "a"]));
    const entries = new Map<string, Awaited<ReturnType<typeof textureAsset>>>();
    const write = async (guid: string, committed: boolean) => {
      entries.set(guid, await textureAsset(
        guid,
        committed ? { usage: "albedo", compressionState: "compressed", ktx2ChunkId: "ktx2:abc" } : { usage: "albedo", compressionState: "pending" },
        [textureChunk("pixels", "pixels", sha.get(guid)!), ...(committed ? [textureChunk("ktx2:abc", "ktx2", "k")] : [])],
      ));
    };
    for (const guid of guids) await write(guid, false);
    documents.assetRegistry = { list: () => [...entries.values()], getByGuid: (guid) => entries.get(guid) };
    const doc = {
      id: "scene:S",
      ref: { kind: "scene" as const, path: "assets/S.scene.hasset", label: "S" },
      content: { ...createDefaultScene(), actors: [createActor("probe", "Probe")] },
    };
    documents.openDocuments = [doc];
    // A load asks for no extra guids and installs every Texture; a swap asks for the changed ones.
    documents.collectEditorTextureBytes.mockImplementation(async (_sprites, _tilesets, requested) =>
      requested?.length
        ? new Map(requested.map((guid): [string, Uint8Array] => [guid, ktx2(guid)]))
        : new Map(guids.map((guid): [string, Uint8Array] => [guid, png])));
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    handle.replaceTextureBytes.mockClear();
    const refresh = () => view.rerender(<DocumentWorkspaceProvider documentId="scene:S">
      <ViewportPanel {...({} as IDockviewPanelProps)} />
    </DocumentWorkspaceProvider>);
    const touch = () => { documents.registryEpoch += 1; refresh(); };
    return {
      ktx2,
      /** The Texture reads a swap made, in order; the initial load asks for none by guid. */
      swapReads: () => documents.collectEditorTextureBytes.mock.calls.flatMap((call) => call[2]?.length ? [[...call[2]]] : []),
      commit: async (guid: string) => { await write(guid, true); touch(); },
      reimport: async (guid: string) => { sha.set(guid, "b"); await write(guid, false); touch(); },
      editScene: async () => {
        const next = structuredClone(doc.content);
        next.actors[0]!.transform.position[0] += 1;
        doc.content = next;
        documents.openDocuments = [{ ...doc }];
        refresh();
        await waitFor(() => expect(handle.loadScene).toHaveBeenLastCalledWith(next, expect.anything()));
        await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      },
    };
  }
  const idle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });

  it("never restarts a running Texture swap: a commit that lands during its read is swapped by the next pass", async () => {
    const view = await mountWithTextures(["a", "b"]);
    let finishRead!: () => void;
    const reading = new Promise<void>((resolve) => { finishRead = resolve; });
    const read = documents.collectEditorTextureBytes.getMockImplementation()!;
    documents.collectEditorTextureBytes.mockImplementation(async (...args) => {
      if (args[2]?.join() === "a") await reading;
      return read(...args);
    });

    await view.commit("a");
    await waitFor(() => expect(view.swapReads()).toEqual([["a"]]));
    await view.commit("b");
    await idle();
    // The commit is not folded into a restarted read while the first one runs.
    expect(view.swapReads()).toEqual([["a"]]);
    expect(handle.replaceTextureBytes).not.toHaveBeenCalled();

    finishRead();
    await waitFor(() => expect(handle.replaceTextureBytes).toHaveBeenCalledTimes(2));
    expect(view.swapReads()).toEqual([["a"], ["b"]]);
    expect(handle.replaceTextureBytes).toHaveBeenNthCalledWith(1, new Map([["a", view.ktx2("a")]]));
    expect(handle.replaceTextureBytes).toHaveBeenNthCalledWith(2, new Map([["b", view.ktx2("b")]]));
  });

  it("stands down while a load is in flight, then swaps what committed meanwhile", async () => {
    const view = await mountWithTextures(["tex"]);
    let finishLoad!: () => void;
    const loading = new Promise<void>((resolve) => { finishLoad = resolve; });
    documents.collectEditorMaterialLibrary.mockImplementationOnce(async () => {
      await loading;
      return { documents: new Map(), functions: new Map(), textureGuids: [] as string[] };
    });
    const libraries = documents.collectEditorMaterialLibrary.mock.calls.length;
    const installs = handle.setMeshAssets.mock.calls.length;

    // A reimport reloads the assets, and that load waits on its Material library.
    await view.reimport("tex");
    await waitFor(() => expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(libraries + 1));
    await view.commit("tex");
    await idle();
    expect(view.swapReads()).toEqual([]);
    expect(handle.replaceTextureBytes).not.toHaveBeenCalled();

    finishLoad();
    await waitFor(() => expect(handle.replaceTextureBytes).toHaveBeenCalledWith(new Map([["tex", view.ktx2("tex")]])));
    expect(handle.setMeshAssets).toHaveBeenCalledTimes(installs + 1);
    expect(view.swapReads()).toEqual([["tex"]]);
  });

  it("keeps a Texture the engine did not take pending, retrying it with the next commit and not with a scene edit", async () => {
    const view = await mountWithTextures(["a", "b"]);
    // The engine has no such Texture installed yet, so it leaves it to setMeshAssets and returns nothing.
    handle.replaceTextureBytes.mockImplementationOnce(() => []);

    await view.commit("a");
    await waitFor(() => expect(handle.replaceTextureBytes).toHaveBeenCalledTimes(1));
    expect(view.swapReads()).toEqual([["a"]]);

    // A scene edit re-runs the load effect, but no registry write has happened since the attempt.
    await view.editScene();
    await idle();
    expect(view.swapReads()).toEqual([["a"]]);

    await view.commit("b");
    await waitFor(() => expect(handle.replaceTextureBytes).toHaveBeenCalledTimes(2));
    expect(view.swapReads()).toEqual([["a"], ["a", "b"]]);
    expect(handle.replaceTextureBytes).toHaveBeenLastCalledWith(new Map([["a", view.ktx2("a")], ["b", view.ktx2("b")]]));
  });

  it("updates transforms without collecting assets again and collects when a resource reference changes", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("light", "Light", { components: [{
      id: "light-component", classId: "LightComponent", properties: { lightKind: "point" },
    }] })];
    const doc = { id: "scene:S", ref: { kind: "scene" as const, path: "assets/S.scene.hasset", label: "S" }, content: scene };
    documents.openDocuments = [doc];
    const { rerender } = renderViewport();
    const refresh = () => rerender(<DocumentWorkspaceProvider documentId="scene:S">
      <ViewportPanel {...({} as IDockviewPanelProps)} />
    </DocumentWorkspaceProvider>);
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const collections = documents.collectEditorMaterialLibrary.mock.calls.length;
    for (const x of [1, 2, 3, 0]) { // Includes undo back to the original pose.
      const next = structuredClone(doc.content);
      next.actors[0]!.transform.position[0] = x;
      doc.content = next;
      documents.openDocuments = [{ ...doc }];
      refresh();
      await waitFor(() => expect(handle.loadScene).toHaveBeenLastCalledWith(next, expect.anything()));
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    }
    expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(collections);
    const next = structuredClone(doc.content);
    next.settings.environmentSource = "texture";
    next.settings.environmentTextureGuid = "new-environment";
    documents.openDocuments = [{ ...doc, content: next }];
    refresh();
    await waitFor(() => expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(collections + 1));
  });

  it("refreshes a prepared emission asset without rebuilding the scene or reacting to unchanged registry content", async () => {
    const sourceHash = "a".repeat(64);
    const header = readAssetDocumentHeader(await encodeAssetDocument({ type: "Texture", guid: "emission", name: "Emitter", version: 1, payload: {} }));
    header.chunks.push({ id: "pixels", kind: "pixels", mime: "image/png", sha256: sourceHash, byteLength: 4, locator: { inline: { offset: 0, length: 4 } } });
    let asset = { rootId: "project", path: "assets/Emitter.texture.hasset", header };
    documents.assetRegistry = { list: () => [asset], getByGuid: (guid) => guid === "emission" ? asset : undefined };
    // The registry re-indexes a rewritten Texture with a new header; it never edits one in place.
    const reindex = (chunks: typeof header.chunks) => {
      asset = { ...asset, header: { ...asset.header, chunks } };
      documents.registryEpoch += 1;
    };
    const scene = createDefaultScene();
    scene.actors = [createActor("emitter", "Emitter", { components: [{ id: "area", classId: "AreaRectLightComponent", properties: { textureGuid: "emission" } }] })];
    documents.openDocuments = [{ id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" }, content: scene }];
    const view = renderViewport();
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    const loads = handle.loadScene.mock.calls.length;
    const collects = documents.collectEditorAreaEmissions.mock.calls.length;
    const refresh = () => view.rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    reindex([...asset.header.chunks, { id: areaEmissionChunkId(sourceHash), kind: "area-emission", mime: "application/octet-stream", sha256: "b".repeat(64), byteLength: 8, locator: { inline: { offset: 4, length: 8 } } }]);
    refresh();
    await waitFor(() => expect(documents.collectEditorAreaEmissions).toHaveBeenCalledTimes(collects + 1));
    await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    expect(handle.loadScene).toHaveBeenCalledTimes(loads);
    refresh();
    await act(async () => {});
    expect(documents.collectEditorAreaEmissions).toHaveBeenCalledTimes(collects + 1);
    // Replacing the source invalidates the old prepared representation.
    reindex(asset.header.chunks.map((chunk) => chunk.id === "pixels" ? { ...chunk, sha256: "c".repeat(64) } : chunk));
    refresh();
    await waitFor(() => expect(documents.collectEditorAreaEmissions).toHaveBeenCalledTimes(collects + 2));
  });

  describe("assets an edit adds to the open document", () => {
    const asset = (type: string, guid: string, payload: Record<string, unknown>) => ({
      rootId: "project", path: `assets/${guid}.hasset`,
      header: { guid, type, name: guid, version: 1, payload, chunks: [], requiredDependencies: [], optionalDependencies: [], dependencies: [] },
    });
    const useAssets = (assets: Array<ReturnType<typeof asset>>) => {
      const list = assets as unknown as ReturnType<AssetRegistry["list"]>;
      documents.assetRegistry = { list: () => list, getByGuid: (guid) => list.find((entry) => entry.header.guid === guid) };
    };
    // One settings object for every edit, as an edit of a component keeps the Scene's: only then can an edit skip the scan.
    const unedited = createDefaultScene();
    const open = (components: SerializedScene["actors"][number]["components"], kind = "scene") => {
      documents.openDocuments = [{
        id: "scene:S", ref: { kind, path: "assets/S.scene.hasset", label: "S" },
        content: { ...unedited, actors: [createActor("actor", "Actor", { components })] },
      }];
    };
    /** Opens the panel, and gives back a render after an edit. */
    const renderReady = async () => {
      const { rerender } = renderViewport();
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      return () => rerender(<DocumentWorkspaceProvider documentId="scene:S"><ViewportPanel {...({} as IDockviewPanelProps)} /></DocumentWorkspaceProvider>);
    };

    it.each([
      ["2DTextComponent", "scene"], ["2DTextComponent", "scene-layer"], ["2DDropdownComponent", "scene-layer"],
    ])("registers the Default Font for a %s without a Font added to an open %s, and the next one chosen", async (classId, kind) => {
      useAssets(["default-font", "next-font"].map((guid) => asset("Font", guid, { family: guid, fallbackGuids: [] })));
      const project = createEmptyProject("Fonts");
      project.settings.fonts.defaultFontGuid = "default-font";
      documents.projectDocument = project;
      const collect = documents.collectEditorFontFaceEntries as unknown as ReturnType<typeof vi.fn<(guids: ReadonlySet<string>) => Promise<unknown[]>>>;
      collect.mockImplementation(async (guids) => [...guids].map((guid) => ({ guid, family: guid, bytes: new ArrayBuffer(4), weight: "400", style: "normal" })));
      onTestFinished(() => { collect.mockReset().mockResolvedValue([]); });
      open([], kind);
      const refresh = await renderReady();
      expect(handle.registerFonts).toHaveBeenLastCalledWith([]);

      open([{ id: "text", classId, properties: { text: "Hello", fontAssetGuid: null } }], kind);
      refresh();
      await waitFor(() => expect(handle.registerFonts).toHaveBeenLastCalledWith([expect.objectContaining({ guid: "default-font" })]));

      documents.projectDocument = { ...project, settings: { ...project.settings, fonts: { ...project.settings.fonts, defaultFontGuid: "next-font" } } };
      refresh();
      await waitFor(() => expect(handle.registerFonts).toHaveBeenLastCalledWith([expect.objectContaining({ guid: "next-font" })]));
    });

    it.each([
      ["a Render Target chosen for a capture", "RenderTarget", "RenderTargetCaptureComponent", "renderTargetGuid", "renderTargets"],
      ["a Water asset chosen for an ocean", "Water", "WaterOceanComponent", "assetGuid", "waters"],
    ] as const)("loads %s", async (_label, type, classId, key, installed) => {
      useAssets([asset(type, "chosen", {})]);
      const chosen = (required?: ReadonlySet<string>) => new Map(required?.has("chosen") ? [["chosen", {}]] : []);
      const waters = documents.collectEditorWaterContent as unknown as ReturnType<typeof vi.fn>;
      const targets = documents.collectEditorRenderTargets as unknown as ReturnType<typeof vi.fn>;
      waters.mockImplementation(async (required: ReadonlySet<string>) => chosen(type === "Water" ? required : undefined));
      targets.mockImplementation(async (required: ReadonlySet<string>) => ({ renderTargets: chosen(type === "RenderTarget" ? required : undefined), renderTargetTextures: new Map() }));
      onTestFinished(() => {
        waters.mockReset().mockResolvedValue(new Map());
        targets.mockReset().mockResolvedValue({ renderTargets: new Map(), renderTargetTextures: new Map() });
      });
      open([{ id: "component", classId, properties: { [key]: null } }]);
      const refresh = await renderReady();
      open([{ id: "component", classId, properties: { [key]: "chosen" } }]);
      refresh();
      await waitFor(() => expect(handle.setMeshAssets).toHaveBeenCalled());
      expect([...handle.setMeshAssets.mock.calls.at(-1)![0][installed].keys()]).toEqual(["chosen"]);
    });

    it("loads a Material that only a Timeline Clip's key sets on a Mesh", async () => {
      useAssets([asset("Material", "keyed", {})]);
      const collect = documents.collectEditorMaterialLibrary as unknown as ReturnType<typeof vi.fn<(scene: SerializedScene) => Promise<unknown>>>;
      collect.mockImplementation(async (scene) => ({
        documents: new Map(materialGuidsFromScenes([scene]).map((guid) => [guid, {}])), functions: new Map(), textureGuids: [],
      }));
      const actors = [createActor("actor", "Actor", { components: [createMeshComponent("mesh", "box")] })];
      const edit = (keys: string[]) => {
        documents.openDocuments = [{
          id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
          content: { ...unedited, actors, timelineClips: [{ ...createTimelineClip("clip", "Intro"), objects: [{ id: "o", actorId: "actor", tracks: [{
            id: "look", target: { kind: "component", componentId: "mesh", property: "materialGuid" }, valueType: "asset",
            keys: keys.map((Value, Time) => ({ id: Value, Time, Value, Interpolation: "constant", ArriveTangent: 0, LeaveTangent: 0 })),
          }] }] }] },
        }];
      };
      edit([]);
      const refresh = await renderReady();
      edit(["keyed"]);
      refresh();
      await waitFor(() => expect([...handle.setMaterialDocuments.mock.calls.at(-1)?.[0]?.keys() ?? []]).toEqual(["keyed"]));
    });

    it("reads a scene no more for a scrubbed component value than for a scrubbed transform", async () => {
      let reads = 0;
      const counted = <T extends { components: unknown }>(actor: T): T => {
        const { components } = actor;
        return Object.defineProperty({ ...actor }, "components", { enumerable: true, get: () => { reads += 1; return components; } });
      };
      const mesh = createMeshComponent("mesh");
      const actor = createActor("actor-0", "Actor 0", { components: [mesh] });
      const others = Array.from({ length: 49 }, (_, index) => counted(createActor(`actor-${index + 1}`, "Other", { components: [createMeshComponent("mesh")] })));
      const settings = createDefaultScene();
      const show = (first: typeof actor) => {
        documents.openDocuments = [{
          id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
          content: { ...settings, actors: [counted(first), ...others] },
        }];
      };
      show(actor);
      const refresh = await renderReady();
      const walks = async (sample: (value: number) => typeof actor) => {
        show(sample(1));
        await act(async () => refresh());
        show(sample(2));
        reads = 0;
        await act(async () => refresh());
        return reads / (others.length + 1);
      };
      const transformWalks = await walks((x) => ({ ...actor, transform: { ...actor.transform, position: [x, 0, 0] } }));
      const componentWalks = await walks((value) => ({ ...actor, components: [{ ...mesh, properties: { ...mesh.properties, scrubbed: value, vector: [value, 0, 0] } }] }));
      expect(componentWalks).toBeLessThan(transformWalks + 1);
    });

    it.each<[string, string, Partial<SerializedComponent>, Partial<SerializedComponent>]>([
      ["a Model", "MeshComponent", { properties: { assetGuid: null } }, { properties: { assetGuid: "model" } }],
      ["a material instance Texture", "MeshComponent",
        { properties: { materialGuid: "m" }, materialInstance: { materialGuid: "m", parameters: { Mask: { kind: "texture", textureAssetGuid: "a" } } } },
        { properties: { materialGuid: "m" }, materialInstance: { materialGuid: "m", parameters: { Mask: { kind: "texture", textureAssetGuid: "b" } } } }],
      ["a foliage batch's Material", "FoliageComponent",
        { properties: { batches: [{ modelGuid: "tree", materialGuid: null, cullDistance: 1 }] } },
        { properties: { batches: [{ modelGuid: "tree", materialGuid: "bark", cullDistance: 1 }] } }],
      ["a skybox face", "SkyboxComponent", { properties: { faces: { px: "a" } } }, { properties: { faces: { px: "b" } } }],
      ["a Sprite made from a Texture", "SpriteComponent", { properties: { assetGuid: "sprite" } }, { properties: { assetGuid: textureSpriteId("sprite") } }],
      ["a 2D Text's MSDF renderer", "2DTextComponent", { properties: { fontAssetGuid: "font", renderer: "bitmap" } }, { properties: { fontAssetGuid: "font", renderer: "msdf" } }],
      ["an image in a Rich Text", "2DRichTextComponent", { properties: { text: "[img=11111111-1111-4111-8111-111111111111]" } }, { properties: { text: "[img=22222222-2222-4222-8222-222222222222]" } }],
      // A number that appears where there was no value is not a scrub: the emission reader takes the first value present.
      ["a number that takes the place of an emission Texture", "AreaRectLightComponent",
        { propertyKey: "textureGuid", value: "emission" } as Partial<SerializedComponent>,
        { propertyKey: "textureGuid", "default:value": 1, value: "emission" } as Partial<SerializedComponent>],
    ])("collects again for %s chosen after a scrub", async (_label, classId, before, after) => {
      const component = (values: Partial<SerializedComponent>, size: number): SerializedComponent =>
        ({ id: "component", classId, ...values, properties: { ...values.properties, size } });
      open([component(before, 0)]);
      const refresh = await renderReady();
      const collections = documents.collectEditorMaterialLibrary.mock.calls.length;
      open([component(before, 1)]);
      await act(async () => refresh());
      expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(collections);
      open([component(after, 1)]);
      refresh();
      await waitFor(() => expect(documents.collectEditorMaterialLibrary).toHaveBeenCalledTimes(collections + 1));
    });
  });

  describe("with a value still being typed in the Inspector", () => {
    const pathCount = "property-path-curve-pointCount";
    const live = () => documents.openDocuments[0]!.content as SerializedScene;
    const field = (testId: string) => screen.getByTestId<HTMLInputElement>(testId);

    /** The Inspector beside the viewport of a Scene with Path selected; the canvas's presses reach the engine as its own listeners get them. */
    async function renderWithInspector() {
      documents.openDocuments = [{
        id: "scene:S", ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
        content: { ...createDefaultScene(), actors: [
          createActor("path", "Path", { components: [{ id: "curve", classId: "SplineComponent", properties: { points: [[0, 0, 0], [0, 0, 500]] } }] }),
          createActor("rock", "Rock"),
        ] },
      }];
      selection.actorIds = ["path"];
      let refresh = () => {};
      function Workspace() {
        const [, bump] = useState(0);
        refresh = () => bump((version) => version + 1);
        return <><SceneDetailsPanel {...({} as IDockviewPanelProps)} /><ViewportPanel {...({} as IDockviewPanelProps)} /></>;
      }
      documents.applySceneChange.mockImplementation(async (_id, content) => {
        documents.openDocuments = [{ ...documents.openDocuments[0]!, content }];
        refresh();
        return true;
      });
      selection.selectActor.mockImplementation((actorId) => {
        selection.actorIds = actorId ? [actorId] : [];
        refresh();
      });
      render(<DocumentWorkspaceProvider documentId="scene:S"><Workspace /></DocumentWorkspaceProvider>, { wrapper: SceneToolsProvider });
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
      const canvas = screen.getByTestId("viewport-canvas");
      const engine = createEngineMock.mock.calls.at(-1)![1] as import("@haptic/render").CreateEngineOptions;
      const pointer = (type: "pointerdown" | "pointerup", pointerType: "touch" | "mouse") =>
        act(() => dispatchPointerEvent(canvas, type, { pointerType }));
      return {
        /** A finger never takes focus from the field: the canvas prevents `touchstart`. */
        tap: (actorId: string | null) => {
          pointer("pointerdown", "touch");
          pointer("pointerup", "touch");
          act(() => engine.onPickActor?.(actorId));
        },
        /** Drags the selected Path's gizmo to X 10. A mouse takes focus from the field after `pointerdown`, a finger never. */
        dragGizmo: (pointerType: "touch" | "mouse") => {
          const start = () => engine.onGizmoDragStart?.();
          canvas.addEventListener("pointerdown", start, { once: true });
          pointer("pointerdown", pointerType);
          if (pointerType === "mouse") act(() => (document.activeElement as HTMLElement).blur());
          Object.assign(handle.editor, { selectedActorTransforms: () => [{ actorId: "path", position: [10, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }] });
          pointer("pointerup", pointerType);
          act(() => engine.onGizmoDragEnd?.());
        },
      };
    }
    const type = (testId: string, value: string) => {
      act(() => field(testId).focus());
      fireEvent.change(field(testId), { target: { value } });
    };
    const positionsX = () => live().actors.map((actor) => actor.transform.position[0]);
    const pointCount = () => (live().actors[0]!.components[0]!.properties.points as unknown[]).length;

    afterEach(() => {
      documents.applySceneChange.mockReset().mockResolvedValue(true);
      selection.selectActor.mockReset();
      Reflect.deleteProperty(handle.editor, "selectedActorTransforms");
    });

    it("keeps a Position on the actor it was typed for when a finger taps another one", async () => {
      const { tap } = await renderWithInspector();
      type("property-actor-position-x", "500");
      tap("rock");
      expect(field("property-actor-position-x").value).toBe("0");
      // The on-screen keyboard closes.
      fireEvent.blur(field("property-actor-position-x"));
      expect(positionsX()).toEqual([500, 0]);
    });

    it.each([["another actor", "rock"], ["empty space", null]])("keeps a Path Point Count when a finger taps %s", async (_name, picked) => {
      const { tap } = await renderWithInspector();
      type(pathCount, "5");
      tap(picked);
      expect(selection.actorIds).toEqual(picked ? [picked] : []);
      expect(pointCount()).toBe(5);
    });

    it("starts a gizmo drag from the typed value, which neither takes back", async () => {
      const { dragGizmo } = await renderWithInspector();
      type(pathCount, "5");
      dragGizmo("mouse");
      expect([positionsX()[0], pointCount()]).toEqual([10, 5]);

      type("property-actor-position-x", "500");
      dragGizmo("touch");
      fireEvent.blur(field("property-actor-position-x"));
      expect(positionsX()[0]).toBe(10);
    });
  });

  describe("actor edit keys", () => {
    const box = createActor("box", "Box");
    const lamp = createActor("lamp", "Lamp");

    async function renderSceneViewport() {
      documents.openDocuments = [{
        id: "scene:S",
        ref: { kind: "scene", path: "assets/S.scene.hasset", label: "S" },
        content: { ...createDefaultScene(), actors: [box, lamp] },
      }];
      selection.actorIds = [box.id];
      render(
        <KeybindProvider>
          <DocumentWorkspaceProvider documentId="scene:S">
            <ViewportPanel {...({} as IDockviewPanelProps)} />
          </DocumentWorkspaceProvider>
        </KeybindProvider>,
        { wrapper: SceneToolsProvider },
      );
      await waitFor(() => expect(screen.getByTestId("viewport-panel").getAttribute("data-scene-ready")).toBe("true"));
    }

    /** Presses the canvas, as a pick does, and returns what then has the keyboard. */
    function pressCanvas(pointerType: "mouse" | "touch" | "pen" = "mouse"): Element {
      const canvas = screen.getByTestId("viewport-canvas");
      act(() => dispatchPointerEvent(canvas, "pointerdown", { pointerType }));
      act(() => dispatchPointerEvent(canvas, "pointerup", { pointerType }));
      return document.activeElement!;
    }

    function sceneIdsAfter(call: number): string[] {
      return documents.applySceneChange.mock.calls[call]![1].actors.map((actor: { id: string }) => actor.id);
    }

    it.each(["mouse", "touch", "pen"] as const)("deletes, duplicates, copies and pastes the selection after a press on the viewport by %s", async (pointerType) => {
      await renderSceneViewport();
      const canvas = pressCanvas(pointerType);

      fireEvent.keyDown(canvas, { key: "Delete", code: "Delete" });
      expect(documents.applySceneChange).toHaveBeenCalledTimes(1);
      expect(sceneIdsAfter(0)).toEqual(["lamp"]);

      fireEvent.keyDown(canvas, { key: "d", code: "KeyD", ctrlKey: true });
      expect(documents.applySceneChange).toHaveBeenCalledTimes(2);
      expect(sceneIdsAfter(1)).toHaveLength(3);
      expect(sceneIdsAfter(1).slice(0, 2)).toEqual(["box", "lamp"]);

      fireEvent.keyDown(canvas, { key: "c", code: "KeyC", ctrlKey: true });
      expect(documents.applySceneChange).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(canvas, { key: "v", code: "KeyV", ctrlKey: true });
      await waitFor(() => expect(documents.applySceneChange).toHaveBeenCalledTimes(3));
      expect(sceneIdsAfter(2)).toHaveLength(3);
      expect(documents.applySceneChange.mock.calls[2]![1].actors[2]).toMatchObject({ name: expect.stringContaining("Box") });
    });

    it("leaves the keys to a text field in the viewport and ignores them while a pointer is down on it", async () => {
      await renderSceneViewport();
      const field = screen.getByRole("textbox", { name: "Toolbar Field" });
      field.focus();
      fireEvent.keyDown(field, { key: "Delete", code: "Delete" });
      fireEvent.keyDown(field, { key: "d", code: "KeyD", ctrlKey: true });
      expect(documents.applySceneChange).not.toHaveBeenCalled();

      const canvas = pressCanvas();
      dispatchPointerEvent(canvas, "pointerdown", { pointerId: 1, button: 0 });
      fireEvent.keyDown(canvas, { key: "Delete", code: "Delete" });
      expect(documents.applySceneChange).not.toHaveBeenCalled();
      dispatchPointerEvent(canvas, "pointerup", { pointerId: 1, button: 0 });
      fireEvent.keyDown(canvas, { key: "Delete", code: "Delete" });
      expect(documents.applySceneChange).toHaveBeenCalledTimes(1);
    });

    it("leaves the keyboard to a menu that opened under a finger still held on the viewport", async () => {
      await renderSceneViewport();
      const canvas = screen.getByTestId("viewport-canvas");
      const field = screen.getByRole("textbox", { name: "Toolbar Field" });
      act(() => field.focus());
      act(() => dispatchPointerEvent(canvas, "pointerdown", { pointerType: "touch" }));
      // A finger that lands takes nothing yet: closing the on-screen keyboard could move the page under a gizmo drag.
      expect(document.activeElement).toBe(field);
      const item = document.body.appendChild(document.createElement("button"));
      onTestFinished(() => item.remove());
      act(() => item.focus());
      act(() => dispatchPointerEvent(canvas, "pointerup", { pointerType: "touch" }));
      expect(document.activeElement).toBe(item);
    });
  });
});
