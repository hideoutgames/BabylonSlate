import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { useEffect } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { createDefaultTimelineClipAsset, defaultTimelineProxyPreview, type SerializedScene, type SerializedTimelineClipAsset } from "@haptic/core";
import { TIMELINE_PROXY_SHAPE_CLASS_ID } from "@haptic/render";
import { SceneToolsProvider, useSceneTools } from "../context/scene-tools-context";
import { selectProxies, useSelectedProxies } from "../components/timeline-clip-asset-editor";
import { NumericDragField } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { normalizeTilesetPayload, type SpritePayload, type TilesetPayload } from "@haptic/assets";
import {
  materialGuidsFromScenes, playSpritePayloadsFromGuids, playTilemapPayloadsFromGuids, spriteAssetGuidsFromScene, textureGuidsFromPlayPayloads,
  tilemapAssetGuidsFromScene, tilesetGuidsFromTilemaps,
} from "../lib/play-content";
import { TimelineClipPreviewPanel } from "./timeline-clip-preview-panel";

const DOC = "timeline-clip-3d:assets/Swing.timelineclip3d.hasset";
const harness = vi.hoisted(() => {
  const handle = {
    editor: {
      camera: {
        importSessionState: vi.fn(), exportSessionState: vi.fn(() => ({})), setPivotAroundCenter: vi.fn(),
        mode: "3d", pivotAroundCenter: false, fly: vi.fn(), look: vi.fn(),
      },
      setViewportMode: vi.fn(),
      setViewportShadingMode: vi.fn(),
      setSelectedActors: vi.fn(),
      setGridSettings: vi.fn(),
      grid: { setCameraBounds: vi.fn(), setVisible: vi.fn() },
      gizmos: { setTool: vi.fn(), setSpace: vi.fn(), setSnap: vi.fn() },
      zoomDrive: { start: vi.fn(), stop: vi.fn(), step: vi.fn(), dispose: vi.fn() },
      selectedActorTransforms: vi.fn((): Array<{ actorId: string; position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] }> => []),
    },
    scheduler: { setAlwaysRender: vi.fn(), acquireObstruction: vi.fn(), setResizing: vi.fn(), acquireContinuous: vi.fn() },
    scaling: {},
    resourceCache: {},
    loadScene: vi.fn(),
    setMeshAssets: vi.fn(),
    registerFonts: vi.fn(async () => {}),
    setMaterialDocuments: vi.fn(),
    setRenderSettings: vi.fn(),
    setPaused: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
  };
  return {
    handle,
    createEngineMock: vi.fn<(canvas: unknown, options: Record<string, unknown>) => typeof handle>(() => handle),
    content: null as unknown as SerializedTimelineClipAsset,
    applyAssetDocumentChange: vi.fn(async (_id: string, payload: unknown) => {
      harness.content = payload as SerializedTimelineClipAsset;
      return true;
    }),
    assets: [] as unknown[],
    /** The saved Sprites, Tilemaps and Tilesets, by guid. */
    saved: new Map<string, unknown>(),
    classGraphs: [] as unknown[],
    /** Every Texture read, in order. */
    textureReads: [] as string[],
    kind: "timeline-clip-3d" as "timeline-clip-2d" | "timeline-clip-3d",
  };
});

vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createEngine: (canvas: unknown, options: Record<string, unknown>) => harness.createEngineMock(canvas, options),
  syncEditorPlayState: vi.fn(),
}));
vi.mock("../context/play-context", () => {
  // Stable like the provider's: a fresh Engine or callback per render would remount the viewport each time.
  const sharedEngine = { id: "shared" };
  const play = { ensureSharedEngine: () => sharedEngine, sharedEngineGeneration: 1, registerScheduler: () => () => {}, playing: false, preparing: false, editorViewsPaused: false };
  return { usePlay: () => play };
});
vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: DOC }) }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  get openDocuments() {
    return [{ id: DOC, ref: { kind: harness.kind, path: "assets/Swing.timelineclip3d.hasset" }, content: harness.content }, ...harness.classGraphs];
  },
  assetRegistry: { generation: 1, list: () => harness.assets, getByPath: () => undefined } as never,
  applyAssetDocumentChange: harness.applyAssetDocumentChange,
  projectDocument: null,
  collectEditorModelBytes: async () => new Map(),
  collectEditorModelPayloads: async () => new Map(),
  collectEditorMaterialLibrary: async (scene: SerializedScene, _extraScenes?: unknown, extraGuids: readonly string[] = []) =>
    ({ documents: new Map([...materialGuidsFromScenes([scene]), ...extraGuids].map((guid) => [guid, {}])), functions: new Map(), textureGuids: [] }),
  collectEditorSpritePayloads: async (scene: SerializedScene) => playSpritePayloadsFromGuids(spriteAssetGuidsFromScene(scene), (guid) => harness.saved.get(guid) ?? null, () => null),
  collectEditorTilemapContent: async (scene: SerializedScene) => {
    const tilemaps = playTilemapPayloadsFromGuids(tilemapAssetGuidsFromScene(scene), (guid) => harness.saved.get(guid) ?? null);
    return { tilemaps, tilesets: new Map(tilesetGuidsFromTilemaps(tilemaps).map((guid) => [guid, normalizeTilesetPayload(harness.saved.get(guid))])) };
  },
  collectEditorTextureBytes: async (sprites: Map<string, SpritePayload>, tilesets: Map<string, TilesetPayload>, guids: readonly string[] = []) => {
    const read = new Set([...textureGuidsFromPlayPayloads(sprites, tilesets), ...guids]);
    harness.textureReads.push(...read);
    return new Map([...read].map((guid) => [guid, new Uint8Array(1)]));
  },
  collectEditorTexturePixelSizes: () => new Map(),
})));
vi.mock("../components/viewport-toolbar", () => ({ ViewportToolbar: () => null }));
vi.mock("../lib/viewport-render-gate", () => ({ attachViewportRenderGate: () => () => {} }));

const key = (id: string, Time: number, Value: unknown) => ({ id, Time, Value, Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0 });
const asset = (type: string, guid: string, requiredDependencies: string[] = []) => ({
  path: `assets/${guid}.hasset`, rootId: "project", header: { guid, type, name: guid, parentClass: "Actor", payload: {}, chunks: [], requiredDependencies, dependencies: requiredDependencies },
});
const panel = {} as IDockviewPanelProps;
let tools: ReturnType<typeof useSceneTools> | null = null;
let selected: readonly string[] = [];
function Probe() {
  tools = useSceneTools();
  selected = useSelectedProxies(DOC);
  useEffect(() => {});
  return null;
}
const lastScene = () => harness.handle.loadScene.mock.calls.at(-1)![0] as SerializedScene;

beforeEach(() => {
  harness.kind = "timeline-clip-3d";
  harness.content = {
    ...createDefaultTimelineClipAsset("story"),
    length: 2,
    proxies: [{ id: "door", name: "Door", represents: "actor", classId: "Actor", tracks: [{
      id: "t", target: { kind: "transform", property: "location" }, valueType: "vec3",
      keys: [key("a", 0, { x: 0, y: 0, z: 0 }), key("b", 2, { x: 2, y: 0, z: 0 })],
    }] }],
    editorPreview: { proxies: { door: { ...defaultTimelineProxyPreview(0), location: [5, 0, 0], scale: [2, 2, 2] } } },
  };
  harness.createEngineMock.mockClear();
  harness.handle.loadScene.mockClear();
  harness.applyAssetDocumentChange.mockClear();
});
afterEach(() => {
  cleanup();
  tools = null;
  selectProxies(DOC, []);
});

describe("TimelineClipPreviewPanel", () => {
  it("renders its proxies to a texture on the shared Engine, each by its representation", async () => {
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    expect(harness.createEngineMock.mock.calls[0]![1]).toMatchObject({ editor: true, present: "rtt", viewportMode: "3d", previewLighting: true, sharedEngine: { id: "shared" } });
    const door = lastScene().actors.find((actor) => actor.id === "door")!;
    // A Shape in the proxy's colour, sized by the proxy's Scale.
    expect(door.components).toEqual([expect.objectContaining({ classId: TIMELINE_PROXY_SHAPE_CLASS_ID, properties: { color: "#f97316", twoD: false } })]);
    expect(door.transform.scale).toEqual([2, 2, 2]);
    // Relative: the keyed offset at 0 s is the preview placement itself.
    expect(door.transform.position).toEqual([5, 0, 0]);
  });

  it("loads the Materials the clip's keys and an unkeyed change set on a Component proxy", async () => {
    harness.content = { ...harness.content, proxies: [{ id: "body", name: "Body", represents: "component", classId: "MeshComponent", tracks: [{
      id: "look", target: { kind: "component", componentId: "body", property: "materialGuid" }, valueType: "asset",
      keys: [{ ...key("a", 0, "rust"), Interpolation: "constant" }, { ...key("b", 1, "gold"), Interpolation: "constant" }],
    }] }] };
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    const loaded = () => [...(harness.handle.setMaterialDocuments.mock.calls.at(-1)?.[0] as Map<string, unknown> | undefined)?.keys() ?? []];
    await waitFor(() => expect(loaded()).toEqual(["rust", "gold"]));
    act(() => tools!.setTimelineUnkeyed(new Map([["look", "moss"]])));
    await waitFor(() => expect(loaded()).toEqual(["rust", "gold", "moss"]));
  });

  it("reads nothing of what a proxy's Class uses but its preview does not draw", async () => {
    // The Door's graph sets a Material when it opens; the clip's proxy of it draws as a Shape.
    harness.assets = [asset("Class", "Door", ["glow"]), asset("Material", "glow", [])];
    harness.content = { ...harness.content, proxies: [{ ...harness.content.proxies[0]!, classId: "Door" }] };
    harness.handle.setMaterialDocuments.mockClear();
    try {
      render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
      await waitFor(() => expect(harness.handle.setMaterialDocuments).toHaveBeenCalled());
      expect([...(harness.handle.setMaterialDocuments.mock.calls.at(-1)![0] as Map<string, unknown>).keys()]).toEqual([]);
    } finally { harness.assets = []; }
  });

  it.each([["3D", "timeline-clip-3d", false], ["2D", "timeline-clip-2d", true]] as const)(
    "gives a %s clip's proxies shown as their Class the Sprite, Tilemap, Tileset and Textures they draw, and reads no other Texture", async (_name, kind, layerSpace) => {
      harness.kind = kind;
      harness.classGraphs = [["Hero", "SpriteComponent", "hero-sprite"], ["Level", "TilemapComponent", "level-map"]].map(([name, classId, assetGuid]) => ({
        id: `graph:assets/${name}.hasset`, ref: { kind: "graph", path: `assets/${name}.hasset` },
        content: { nodes: [], edges: [], members: [], components: [{ id: "visual", classId, properties: { assetGuid } }] },
      }));
      harness.saved = new Map<string, unknown>([
        ["hero-sprite", { textureGuid: "hero-sheet" }],
        ["level-map", { tilesets: [{ guid: "ground", firstGid: 1, tileCount: 1 }], tileWidth: 16, tileHeight: 16, chunkSize: 4, width: 4, height: 4,
          layers: [{ id: "l", name: "L", visible: true, chunks: [{ cx: 0, cy: 0, tiles: new Array(16).fill(1) }] }] }],
        ["ground", { textureGuid: "ground-sheet", tileWidth: 16, tileHeight: 16 }],
      ]);
      // The saved headers, from which Textures are read ahead.
      harness.assets = [asset("Sprite", "hero-sprite", ["hero-sheet"]), asset("Tilemap", "level-map", ["ground"]), asset("Tileset", "ground", ["ground-sheet"]),
        asset("Texture", "hero-sheet"), asset("Texture", "ground-sheet"), asset("Texture", "other-sheet")];
      harness.textureReads = [];
      const shownAsClass = { ...defaultTimelineProxyPreview(0), representation: "class" as const };
      harness.content = { ...harness.content, proxies: ["Hero", "Level"].map((name) => ({ id: name, name, represents: "actor", classId: name, tracks: [] })),
        editorPreview: { proxies: { Hero: shownAsClass, Level: shownAsClass } } };
      harness.handle.setMeshAssets.mockClear();
      try {
        render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
        await waitFor(() => expect(harness.handle.setMeshAssets).toHaveBeenCalled());
        const installed = harness.handle.setMeshAssets.mock.calls.at(-1)![0] as Record<string, Map<string, unknown> | undefined>;
        const keys = (field: string) => [...installed[field]?.keys() ?? []].sort();
        expect({ sprites: keys("spritePayloads"), tilemaps: keys("tilemaps"), tilesets: keys("tilesets"), textures: keys("textureBytes") })
          .toEqual({ sprites: ["hero-sprite"], tilemaps: ["level-map"], tilesets: ["ground"], textures: ["ground-sheet", "hero-sheet"] });
        // Each Texture is read once, and none is read and then dropped.
        expect([...harness.textureReads].sort()).toEqual(["ground-sheet", "hero-sheet"]);
        // A 2D clip draws them one unit per texel, as a Scene Layer does.
        expect(installed.layerSpace).toBe(layerSpace);
      } finally { harness.assets = []; harness.classGraphs = []; harness.saved = new Map(); }
    });

  it("moves the proxies with the playhead, and a pick selects the proxy", async () => {
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    act(() => tools!.timelinePlayhead.set(1));
    expect(lastScene().actors.find((actor) => actor.id === "door")!.transform.position).toEqual([6, 0, 0]);
    const { onPickActor } = harness.createEngineMock.mock.calls[0]![1] as { onPickActor: (id: string) => void };
    act(() => onPickActor("door"));
    expect(selected).toEqual(["door"]);
    await waitFor(() => expect(harness.handle.editor.setSelectedActors).toHaveBeenLastCalledWith(["door"]));
  });

  it("turns a released gizmo into a moved placement, and a tracked move into an unkeyed value without Auto Key", async () => {
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    expect(harness.handle.editor.gizmos.setTool).toHaveBeenCalled();
    const { onGizmoDragEnd } = harness.createEngineMock.mock.calls[0]![1] as { onGizmoDragEnd: () => void };
    // Turned 30 degrees where it stands: Rotation has no track, so the placement turns.
    const yaw30: [number, number, number, number] = [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)];
    harness.handle.editor.selectedActorTransforms.mockReturnValue([{ actorId: "door", position: [5, 0, 0], rotation: yaw30, scale: [2, 2, 2] }]);
    act(() => onGizmoDragEnd());
    const placed = harness.applyAssetDocumentChange.mock.calls.at(-1)![1] as SerializedTimelineClipAsset;
    expect(placed.editorPreview!.proxies.door!.rotation.map((value) => Math.round(value))).toEqual([0, 30, 0]);
    // Moved along the tracked Location while Auto Key is off: an unkeyed value, the asset unchanged.
    harness.applyAssetDocumentChange.mockClear();
    harness.handle.editor.selectedActorTransforms.mockReturnValue([{ actorId: "door", position: [7, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }]);
    act(() => onGizmoDragEnd());
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect([...tools!.timelineUnkeyed.keys()]).toEqual(["t"]);
  });

  it("leaves a proxy under the gizmo while the clip plays over the drag, then shows the playhead's frame", async () => {
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    const { onGizmoDragStart, onGizmoDragEnd } = harness.createEngineMock.mock.calls[0]![1] as { onGizmoDragStart?: () => void; onGizmoDragEnd: () => void };
    harness.handle.loadScene.mockClear();
    act(() => onGizmoDragStart?.());
    act(() => tools!.timelinePlayhead.set(1));
    expect(harness.handle.loadScene).not.toHaveBeenCalled();
    // Released where the clip puts it, so nothing is keyed: it goes on with the clip.
    harness.handle.editor.selectedActorTransforms.mockReturnValue([{ actorId: "door", position: [6, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }]);
    act(() => onGizmoDragEnd());
    expect(lastScene().actors.find((actor) => actor.id === "door")!.transform.position).toEqual([6, 0, 0]);
    act(() => tools!.timelinePlayhead.set(2));
    expect(lastScene().actors.find((actor) => actor.id === "door")!.transform.position).toEqual([7, 0, 0]);
  });

  it("selects the proxies a marquee frames, and adds or takes out a proxy on a Shift or Ctrl tap", async () => {
    harness.content = { ...harness.content, proxies: [...harness.content.proxies, { id: "lamp", name: "Lamp", represents: "actor", classId: "Actor", tracks: [] }] };
    render(<SceneToolsProvider><Probe /><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    const options = harness.createEngineMock.mock.calls[0]![1] as {
      onPickActor: (id: string | null, pick?: { additive: boolean }) => void;
      onMarqueeSelect: (ids: string[]) => void;
      onMarqueeMove: (rect: { x: number; y: number; width: number; height: number } | null) => void;
    };
    // The live marquee draws over the canvas while the finger drags.
    act(() => options.onMarqueeMove({ x: 4, y: 6, width: 40, height: 30 }));
    expect(document.querySelector('[data-testid="timeline-clip-viewport-marquee"]')).not.toBeNull();
    act(() => options.onMarqueeMove(null));
    expect(document.querySelector('[data-testid="timeline-clip-viewport-marquee"]')).toBeNull();
    act(() => options.onMarqueeSelect(["door", "lamp"]));
    expect(selected).toEqual(["door", "lamp"]);
    await waitFor(() => expect(harness.handle.editor.setSelectedActors).toHaveBeenLastCalledWith(["door", "lamp"]));
    act(() => options.onPickActor("door", { additive: true }));
    expect(selected).toEqual(["lamp"]);
    act(() => options.onPickActor("door", { additive: true }));
    expect(selected).toEqual(["lamp", "door"]);
    // A plain tap selects one; a tap on empty space clears.
    act(() => options.onPickActor("lamp", { additive: false }));
    expect(selected).toEqual(["lamp"]);
    act(() => options.onPickActor(null));
    expect(selected).toEqual([]);
    await waitFor(() => expect(harness.handle.editor.setSelectedActors).toHaveBeenLastCalledWith([]));
  });

  it("ends a value being typed when a finger presses it, and takes the keyboard from its field when the finger lifts", async () => {
    const onChange = vi.fn();
    render(<><NumericDragField aria-label="Radius" value={2} commitOnEnd onChange={onChange} /><SceneToolsProvider><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider></>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    const radius = screen.getByLabelText("Radius");
    act(() => radius.focus());
    fireEvent.change(radius, { target: { value: "5" } });
    expect(onChange).not.toHaveBeenCalled();
    const canvas = screen.getByTestId("timeline-clip-preview-canvas");
    act(() => dispatchPointerEvent(canvas, "pointerdown"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(5);
    expect(document.activeElement).toBe(radius);
    act(() => dispatchPointerEvent(canvas, "pointerup"));
    expect(document.activeElement).toBe(canvas);
  });

  it("shows the Joystick, whose stick flies the preview camera under a render lease", async () => {
    const release = vi.fn();
    harness.handle.scheduler.acquireContinuous.mockReturnValue(release);
    // jsdom has no pointer capture.
    HTMLElement.prototype.setPointerCapture = () => {};
    render(<SceneToolsProvider><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    const stick = screen.getByTestId("viewport-joystick");
    // Pushed straight up from its centre: forward.
    act(() => dispatchPointerEvent(stick, "pointerdown", { clientX: 0, clientY: -40 }));
    expect(harness.handle.scheduler.acquireContinuous).toHaveBeenCalledWith("viewport-joystick");
    await waitFor(() => expect(harness.handle.editor.camera.fly.mock.calls.some(([forward, right]) => forward > 0 && right === 0)).toBe(true));
    act(() => dispatchPointerEvent(stick, "pointerup", { clientX: 0, clientY: -40 }));
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("shows Viewport Zoom Buttons in its corner, driving the preview Engine's zoom", async () => {
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    try {
      render(<SceneToolsProvider><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
      await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
      const zoomIn = within(screen.getByTestId("timeline-clip-zoom-controls")).getByRole("button", { name: "Zoom In" });
      dispatchPointerEvent(zoomIn, "pointerdown");
      expect(harness.handle.editor.zoomDrive.start).toHaveBeenCalledExactlyOnceWith(1);
      dispatchPointerEvent(zoomIn, "pointerup");
      expect(harness.handle.editor.zoomDrive.stop).toHaveBeenCalledOnce();
    } finally {
      receiveActiveAppSettingsUpdate({ viewportZoomButtons: false });
    }
  });

  it("previews a 2D clip in a locked 2D overlay viewport", async () => {
    harness.kind = "timeline-clip-2d";
    render(<SceneToolsProvider><TimelineClipPreviewPanel {...panel} /></SceneToolsProvider>);
    await waitFor(() => expect(harness.handle.loadScene).toHaveBeenCalled());
    expect(harness.createEngineMock.mock.calls[0]![1]).toMatchObject({ viewportMode: "2d", overlayTransformBox: true, previewLighting: false });
    expect(lastScene()).toMatchObject({ viewportMode: "2d", overlayEditor: true });
  });
});
