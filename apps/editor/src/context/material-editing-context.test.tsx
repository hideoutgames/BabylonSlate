import { unzlibSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useRef, type ReactNode } from "react";
import { RefreshCwIcon } from "lucide-react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { ActionFeedbackButton } from "../components/action-feedback-button";
import { DEFAULT_RENDER_EFFECTS, normalizeRenderingQuality, qualityPresetPatch, type QualityLevel, type RenderSettings } from "@haptic/core";
import { createDefaultMaterialDocument, materialPreviewError, setMaterialDomain, validateMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import {
  MaterialEditingProvider,
  MANUAL_RENDER_COOLDOWN_MS,
  useMaterialEditing,
} from "./material-editing-context";
import {
  MaterialRenderControlProvider,
  useMaterialRenderControl,
} from "./material-render-control-context";
import type { Diagnostic } from "@haptic/scripting";
import { ValidationProvider, useValidation } from "./validation-context";

function sampledRock() {
  const doc = createDefaultMaterialDocument("Rock");
  doc.nodes.push({
    id: "sample",
    type: "texture.sample",
    position: { x: 0, y: 0 },
    properties: { textureGuid: "tex-1" },
  });
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
  doc.edges.push({
    id: "e-sample",
    sourceNodeId: "sample",
    sourcePinId: "rgb",
    targetNodeId: "output",
    targetPinId: "baseColor",
  });
  return doc;
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  // jsdom's Blob implements FileReader, but not Blob.arrayBuffer().
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const harness = vi.hoisted(() => ({
  functionAssets: [] as Array<{ path: string; header: { guid: string; type: string; payload: unknown } }>,
  registryEpoch: 0,
  playing: false,
  engine: {
    registerView: vi.fn(),
    unRegisterView: vi.fn(),
    runRenderLoop: vi.fn(),
    stopRenderLoop: vi.fn(),
    resize: vi.fn(),
    views: [] as unknown[],
    onContextRestoredObservable: {
      add: (cb: () => void) => {
        harness.contextRestored = cb;
        return { cb };
      },
      remove: vi.fn(),
    },
  },
  contextRestored: null as (() => void) | null,
  createScene: vi.fn(),
  createPresenter: vi.fn(),
  setRenderSettings: vi.fn(),
  attachGestures: vi.fn(),
  /** The build's end; null ends it at once. */
  ready: null as Promise<never[]> | null,
  acquireResult: {
    ok: true,
    material: {},
    hash: "hash",
  } as
    | { ok: true; material: object; hash: string }
    | { ok: false; diagnostics: [] },
  host: {
    scene: { render: vi.fn(), dispose: vi.fn() },
    camera: {
      attachControl: vi.fn(),
      radius: 4,
      outputRenderTarget: null as unknown,
    },
    mesh: {},
    setMesh: vi.fn(),
    applyMaterial: vi.fn(),
    applyPostProcess: vi.fn(),
    setPostProcessParameter: vi.fn(),
    dispose: vi.fn(),
  },
  presenter: {
    present: vi.fn(),
    setFrozen: vi.fn(),
    setStaticContent: vi.fn(),
    dispose: vi.fn(),
  },
  installPreviewEnvironment: vi.fn(),
  gestures: { dispose: vi.fn() },
  libraryOptions: null as {
    acquireTexture?: (guid: string) => { resource: unknown; release(): void } | null;
    functions?: () => unknown;
    onTextureError?: (diagnostic: { code: string; message: string; severity: "error" }) => void;
  } | null,
  checkerboard: { name: "checkerboard" },
  acquireCalls: 0,
  /** The documents the preview compiled, in order. */
  acquiredDocuments: [] as MaterialDocument[],
  /** The values written onto the compiled Material, in order. */
  parameterWrites: [] as Array<[string, unknown]>,
  invalidateCalls: 0,
  cacheDisposeCalls: 0,
  content: null as ReturnType<typeof createDefaultMaterialDocument> | null,
  readAssetChunk: vi.fn(
    async (_path: string, chunkId: string): Promise<Uint8Array | null> =>
      chunkId === "pixels" ? new Uint8Array([1, 2, 3, 4]) : null,
  ),
  textureAsset: {
    path: "assets/albedo.hasset",
    header: { guid: "tex-1", type: "Texture", name: "albedo", payload: {}, chunks: [{ id: "pixels", sha256: "original-pixels" }] },
  },
  cachedTextures: [] as Array<{ guid: string; bytes: Blob }>,
  instanceContent: null as Record<string, unknown> | null,
  /** What the project renders with on this device. */
  renderSettings: undefined as Pick<RenderSettings, "quality"> | undefined,
  rootMaterialAsset: null as { path: string; header: { guid: string; type: string; name: string; payload: unknown } } | null,
}));

const playValue = {
  get playing() {
    return harness.playing;
  },
  ensureSharedEngine: () => harness.engine,
};

vi.mock("../lib/device-render-settings", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/device-render-settings")>(),
  useRenderSettings: () => harness.renderSettings,
}));

vi.mock("./play-context", () => ({
  usePlay: () => playValue,
}));

const assetRegistry = {
  list: () => [harness.textureAsset, ...harness.functionAssets],
  getByGuid: (guid: string) => guid === harness.textureAsset.header.guid ? harness.textureAsset
    : guid === harness.rootMaterialAsset?.header.guid ? harness.rootMaterialAsset : null,
};

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  activeDocumentId: "material:assets/Rock.material.hasset",
  openDocuments: [
    {
      id: "material:assets/Rock.material.hasset",
      ref: { kind: "material", path: "assets/Rock.material.hasset" },
      get content() {
        return harness.content;
      },
    },
    {
      id: "material-instance:assets/RockInstance.material-instance.hasset",
      ref: { kind: "material-instance", path: "assets/RockInstance.material-instance.hasset" },
      get content() {
        return harness.instanceContent;
      },
    },
  ],
  assetRegistry,
  get registryEpoch() {
    return harness.registryEpoch;
  },
  projectDocument: { settings: { playFrameCap: 60 } },
  readAssetChunk: harness.readAssetChunk,
})));

vi.mock("@haptic/render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/render")>();
  const cache = {
    acquireTexture(guid: string, _engine: unknown, bytes: Blob) {
      harness.cachedTextures.push({ guid, bytes });
      return {
        resource: { name: guid, isDisposed: () => false }, key: guid, release: vi.fn(),
      };
    },
    dispose() {
      harness.cacheDisposeCalls += 1;
    },
  };
  return {
    ...actual,
    setSceneRenderSettings: harness.setRenderSettings,
    ResourceCache: class {
      acquireTexture = cache.acquireTexture;
      dispose = cache.dispose;
    },
    resourceCacheForEngine: () => cache,
    MaterialLibrary: class {
      constructor(options: {
        acquireTexture?: (guid: string) => { resource: unknown; release(): void } | null;
        functions?: () => unknown;
        onTextureError?: (diagnostic: { code: string; message: string; severity: "error" }) => void;
      }) {
        harness.libraryOptions = options;
      }
      acquire(_scene: unknown, _guid: string, document: MaterialDocument) {
        harness.acquireCalls += 1;
        harness.acquiredDocuments.push(document);
        return harness.acquireResult.ok
          ? { ...harness.acquireResult, ready: harness.ready ?? Promise.resolve([]) }
          : harness.acquireResult;
      }
      dispose() {}
      materialFor() { return null; }
      fallbackFor() { return harness.checkerboard; }
      setParameter(_scene: unknown, _guid: string, name: string, value: unknown) { harness.parameterWrites.push([name, value]); return true; }
      resetParameter() { return true; }
      release() {}
      markDirty() {}
      cancelPending() {}
      releaseScene() {}
      invalidate() {
        harness.invalidateCalls += 1;
      }
    },
    createMaterialPreviewScene: (...args: unknown[]) =>
      harness.createScene(...args),
    createMaterialPreviewPresenter: (...args: unknown[]) =>
      harness.createPresenter(...args),
    installPreviewEnvironment: (...args: unknown[]) =>
      harness.installPreviewEnvironment(...args),
    attachMaterialPreviewGestures: (...args: unknown[]) =>
      harness.attachGestures(...args),
  };
});

function AttachCanvas() {
  const editing = useMaterialEditing();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas) {
      Object.defineProperty(canvas, "clientWidth", { value: 320, configurable: true });
      Object.defineProperty(canvas, "clientHeight", { value: 180, configurable: true });
    }
    editing.attachPreviewCanvas(canvas);
    return () => editing.attachPreviewCanvas(null);
  }, [editing]);
  return <canvas data-testid="material-preview-canvas" ref={ref} />;
}

function RenderProbe() {
  const { control } = useMaterialRenderControl();
  return (
    <TooltipProvider><ActionFeedbackButton
      label="Render"
      icon={RefreshCwIcon}
      feedback={control?.feedback}
      disabled={control?.disabled ?? true}
      onAction={() => control?.requestRender()}
    /></TooltipProvider>
  );
}

function LoweringProbe() {
  const { lowering } = useMaterialEditing();
  return <output data-testid="lowering">{!lowering ? "none" : lowering.ok ? "ok" : "invalid"}</output>;
}

function PreviewStateProbe() {
  const { previewState } = useMaterialEditing();
  return <output data-testid="preview-state">{previewState.status}</output>;
}

function DiagnosticsProbe() {
  const { compileDiagnostics, previewState } = useMaterialEditing();
  return <output data-testid="diagnostics">{compileDiagnostics.map((entry) => entry.message).join("|")}::{materialPreviewError(previewState) ?? ""}</output>;
}

function materialTree(active = true, children?: ReactNode) {
  return (
    <MaterialRenderControlProvider>
      <MaterialEditingProvider
        documentId="material:assets/Rock.material.hasset"
        active={active}
      >
        {children ?? <AttachCanvas />}
      </MaterialEditingProvider>
    </MaterialRenderControlProvider>
  );
}

function mount(active = true, children?: ReactNode) {
  return render(materialTree(active, children));
}

describe("MaterialEditingProvider preview isolation", () => {
  beforeEach(() => {
    harness.functionAssets = [];
    harness.registryEpoch = 0;
    harness.playing = false;
    harness.engine.registerView.mockReset();
    harness.engine.unRegisterView.mockReset();
    harness.engine.runRenderLoop.mockReset();
    harness.engine.stopRenderLoop.mockReset();
    harness.engine.resize.mockReset();
    harness.createScene.mockReset().mockReturnValue(harness.host);
    harness.createPresenter.mockReset().mockReturnValue(harness.presenter);
    harness.attachGestures.mockReset().mockReturnValue(harness.gestures);
    harness.acquireResult = { ok: true, material: {}, hash: "hash" };
    harness.ready = null;
    harness.host.camera.attachControl.mockReset();
    harness.presenter.present.mockReset();
    harness.presenter.setFrozen.mockReset();
    harness.presenter.setStaticContent.mockReset();
    harness.presenter.dispose.mockReset();
    harness.installPreviewEnvironment.mockReset();
    harness.gestures.dispose.mockReset();
    harness.libraryOptions = null;
    harness.acquireCalls = 0;
    harness.acquiredDocuments = [];
    harness.parameterWrites = [];
    harness.invalidateCalls = 0;
    harness.cacheDisposeCalls = 0;
    harness.contextRestored = null;
    harness.cachedTextures = [];
    harness.instanceContent = null;
    harness.rootMaterialAsset = null;
    harness.renderSettings = undefined;
    harness.content = createDefaultMaterialDocument("Rock");
    harness.textureAsset = {
      path: "assets/albedo.hasset",
      header: { guid: "tex-1", type: "Texture", name: "albedo", payload: {}, chunks: [{ id: "pixels", sha256: "original-pixels" }] },
    };
    harness.readAssetChunk.mockClear();
    harness.readAssetChunk.mockImplementation(
      async (_path: string, chunkId: string) =>
        chunkId === "pixels" ? new Uint8Array([1, 2, 3, 4]) : null,
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("loads a closed Material Function from its saved document chunk", async () => {
    harness.content!.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    harness.functionAssets = [{ path: "assets/Wave.material-function.hasset", header: { guid: "wave", type: "MaterialFunction", payload: {} } }];
    harness.readAssetChunk.mockImplementation(async (_path, chunkId) => chunkId === "document" ? new TextEncoder().encode(JSON.stringify({ name: "Saved Wave", nodes: [], edges: [], inputs: [], outputs: [] })) : null);
    mount();
    await waitFor(() => expect(harness.libraryOptions?.functions?.()).toMatchObject({ wave: { name: "Saved Wave" } }));
  });

  it("holds back what the preview's build finds until a compile, which builds a stale preview first", async () => {
    const id = "material:assets/Rock.material.hasset", path = "assets/Rock.material.hasset";
    harness.acquireResult = { ok: false, diagnostics: [{ code: "material.compile.glsl", severity: "error", message: "undeclared identifier", nodeId: "output" }] } as never;
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    render(<ValidationProvider scopeKey={id}>{materialTree(true, <><AttachCanvas /><Probe /></>)}</ValidationProvider>);
    let errors: number | null = null;
    void validation.buildPreview(id).then((count) => { errors = count; });
    await waitFor(() => expect(errors).toBe(1));
    expect(validation.diagnosticsOf(id)).toEqual([]);
    act(() => validation.revealDiagnostics([{ documentId: id, path, content: {}, rows: [] }]));
    expect(validation.diagnosticsOf(id).map((row) => [row.code, row.nodeId, row.source])).toEqual([["material.compile.glsl", "output", "preview"]]);
  });

  it("leaves Compile something to do after a save while the preview has not drawn the edits, until it has", async () => {
    // Custom GLSL waits for Render, and so for Compile.
    harness.content!.nodes.push({ id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: {
      inputs: [], outputs: [{ id: "out", name: "Out", type: "float" }], body: "return 1.0;",
    } });
    harness.content!.edges = [{ id: "glsl-out", sourceNodeId: "glsl", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" }];
    const id = "material:assets/Rock.material.hasset", path = "assets/Rock.material.hasset";
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    render(<ValidationProvider scopeKey={id}>{materialTree(true, <><AttachCanvas /><Probe /><PreviewStateProbe /></>)}</ValidationProvider>);
    // What a save reveals: it starts no build.
    act(() => validation.revealDiagnostics([{ documentId: id, path, content: {}, rows: [] }]));
    await waitFor(() => expect(validation.compileCheckOf(id)?.unseen).toBe(true));
    let built = false;
    void validation.buildPreview(id).then(() => { built = true; });
    await waitFor(() => expect(built).toBe(true));
    expect(validation.compileCheckOf(id)?.unseen).toBe(false);
  });

  it("says that the shader took too long when the build outlasts Compile's wait, until the build ends", async () => {
    const id = "material:assets/Rock.material.hasset", path = "assets/Rock.material.hasset";
    let finish!: (rows: never[]) => void;
    harness.ready = new Promise((resolve) => { finish = resolve; });
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    render(<ValidationProvider scopeKey={id}>{materialTree(true, <><AttachCanvas /><Probe /><PreviewStateProbe /></>)}</ValidationProvider>);
    let errors: number | null = null;
    void validation.buildPreview(id).then((count) => { errors = count; });
    await waitFor(() => expect(errors).toBe(1), { timeout: 13_000 });
    act(() => validation.revealDiagnostics([{ documentId: id, path, content: {}, rows: [] }]));
    expect(validation.diagnosticsOf(id).map((row) => [row.code, row.source])).toEqual([["material.compile.stalled", "preview"]]);
    await act(async () => { finish([]); });
    await waitFor(() => expect(validation.diagnosticsOf(id)).toEqual([]));
  }, 50_000);

  it("counts a missing Material Function's error, but none while its functions still load", async () => {
    harness.content!.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    const wave = { path: "assets/Wave.material-function.hasset", header: { guid: "wave", type: "MaterialFunction", payload: {} } };
    harness.functionAssets = [wave];
    harness.readAssetChunk.mockImplementation(async (_path, chunkId) => chunkId === "document" ? new TextEncoder().encode(JSON.stringify({ name: "Saved Wave", nodes: [], edges: [], inputs: [], outputs: [] })) : null);
    const missing: boolean[] = [];
    let validation!: ReturnType<typeof useValidation>;
    const id = "material:assets/Rock.material.hasset", path = "assets/Rock.material.hasset";
    const lost: Diagnostic = { severity: "error", code: "material.function.missing", message: "Gone", assetGuid: path, graphId: id, nodeId: "call" };
    function Counted() {
      validation = useValidation();
      missing.push(validation.openErrors.some(({ diagnostic }) => diagnostic.code === "material.function.missing"));
      return null;
    }
    const tree = () => <ValidationProvider scopeKey="material:assets/Rock.material.hasset">{materialTree(true, <><AttachCanvas /><Counted /></>)}</ValidationProvider>;
    const view = render(tree());
    // An earlier compile showed it: it stays while the check cannot tell, and goes once the function has loaded.
    act(() => validation.revealDiagnostics([{ documentId: id, path, content: {}, rows: [lost] }]));
    expect(missing.at(-1)).toBe(true);
    await waitFor(() => expect(missing.at(-1)).toBe(false));
    expect(harness.libraryOptions?.functions?.()).toMatchObject({ wave: { name: "Saved Wave" } });
    // Deleted, it is missing again, which waits for a compile.
    harness.functionAssets = [];
    harness.registryEpoch += 1;
    view.rerender(tree());
    await waitFor(() => expect(validation.compileCheckOf(id)?.unseen).toBe(true));
    expect(missing.at(-1)).toBe(false);
  });

  it("does not reload saved Material Functions when the registry epoch advances without function changes", async () => {
    harness.content!.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "wave" } });
    const asset = {
      path: "assets/Wave.material-function.hasset",
      header: { guid: "wave", type: "MaterialFunction", payload: {} },
    };
    harness.functionAssets = [asset];
    harness.readAssetChunk.mockImplementation(async (_path, chunkId) =>
      chunkId === "document"
        ? new TextEncoder().encode(
            JSON.stringify({ name: "Saved Wave", nodes: [], edges: [], inputs: [], outputs: [] }),
          )
        : null,
    );
    const view = mount();
    await waitFor(() => expect(harness.readAssetChunk).toHaveBeenCalledTimes(1));

    harness.registryEpoch += 1;
    view.rerender(materialTree());
    await act(async () => {
      await Promise.resolve();
    });
    expect(harness.readAssetChunk).toHaveBeenCalledTimes(1);

    harness.functionAssets = [{ ...asset, header: { ...asset.header } }];
    harness.registryEpoch += 1;
    view.rerender(materialTree());
    await waitFor(() => expect(harness.readAssetChunk).toHaveBeenCalledTimes(2));
  });

  it("keeps unused functions unread and deduplicates a cyclic required function closure", async () => {
    harness.content!.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "outer" } });
    harness.functionAssets = ["outer", "inner", "unused"].map((guid) => ({
      path: `assets/${guid}.material-function.hasset`, header: { guid, type: "MaterialFunction", payload: {} },
    }));
    harness.readAssetChunk.mockImplementation(async (path) => new TextEncoder().encode(JSON.stringify({
      name: path, nodes: [{ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: path.includes("outer") ? "inner" : "outer" } }],
      edges: [], inputs: [], outputs: [],
    })));
    mount();
    await waitFor(() => expect(Object.keys(harness.libraryOptions?.functions?.() ?? {})).toEqual(["outer", "inner"]));
    expect(harness.readAssetChunk.mock.calls.map(([path]) => path)).toEqual([
      "assets/outer.material-function.hasset", "assets/inner.material-function.hasset",
    ]);
  });

  it("leaves a cold restored material tab and its function library unrealized", async () => {
    harness.content = null;
    harness.functionAssets = [{ path: "assets/Unused.material-function.hasset", header: { guid: "unused", type: "MaterialFunction", payload: {} } }];
    mount(false);
    await act(async () => { await Promise.resolve(); });
    expect(harness.readAssetChunk).not.toHaveBeenCalled();
    expect(harness.createScene).not.toHaveBeenCalled();
  });

  it("does not registerView, attachControl, resize, or runRenderLoop on the shared Engine", async () => {
    mount();
    await waitFor(() => {
      expect(harness.createScene).toHaveBeenCalled();
    });
    expect(harness.engine.registerView).not.toHaveBeenCalled();
    expect(harness.host.camera.attachControl).not.toHaveBeenCalled();
    expect(harness.engine.resize).not.toHaveBeenCalled();
    expect(harness.engine.runRenderLoop).not.toHaveBeenCalled();
    expect(harness.installPreviewEnvironment).toHaveBeenCalledWith(harness.host.scene);
    expect(harness.createPresenter).toHaveBeenCalled();
    expect(harness.attachGestures).toHaveBeenCalled();
  });

  it("freezes the presenter when the document is inactive", async () => {
    mount(false);
    await waitFor(() => {
      expect(harness.presenter.setFrozen).toHaveBeenCalledWith(true);
    });
  });

  it("freezes the presenter while Play is running", async () => {
    harness.playing = true;
    mount(true);
    await waitFor(() => {
      expect(harness.presenter.setFrozen).toHaveBeenCalledWith(true);
    });
  });

  it("redraws the preview when a gesture moves its camera", async () => {
    mount();
    await waitFor(() => expect(harness.attachGestures).toHaveBeenCalled());
    const options = harness.attachGestures.mock.lastCall![2] as { onChange: () => void };
    harness.presenter.present.mockClear();
    options.onChange();
    expect(harness.presenter.present).toHaveBeenCalledWith({ force: true });
  });

  it("shares its lowering with the panels and recompiles for graph edits, not node drags", async () => {
    const tree = () => materialTree(true, (
      <>
        <AttachCanvas />
        <LoweringProbe />
      </>
    ));
    const view = render(tree());
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(0));
    expect(screen.getByTestId("lowering").textContent).toBe("ok");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    const compiles = harness.acquireCalls;

    // A node drag changes positions only, which the compile key leaves out.
    const dragged = createDefaultMaterialDocument("Rock");
    dragged.nodes[0]!.position = { x: 500, y: -200 };
    harness.content = dragged;
    view.rerender(tree());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(harness.acquireCalls).toBe(compiles);

    const edited = createDefaultMaterialDocument("Rock");
    edited.nodes.find((node) => node.type === "const.color")!.properties = { value: [1, 0, 0, 1] };
    harness.content = edited;
    view.rerender(tree());
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(compiles));

    const broken = createDefaultMaterialDocument("Rock");
    broken.nodes.push({ id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} });
    harness.content = broken;
    view.rerender(tree());
    expect(screen.getByTestId("lowering").textContent).toBe("invalid");
  });

  it("compiles a previewed node's output alone, keeps the panels on the Material, and stops when the node goes", async () => {
    function PreviewProbe() {
      const { lowering, previewNode, setPreviewNode } = useMaterialEditing();
      return (
        <>
          <output data-testid="material-shading">{lowering?.ok ? lowering.plan.shadingModel : "none"}</output>
          <output data-testid="previewed">{previewNode ? `${previewNode.nodeId}.${previewNode.pinId}` : "none"}</output>
          <button type="button" data-testid="preview-color" onClick={() => setPreviewNode({ nodeId: "baseColor", pinId: "out" })} />
        </>
      );
    }
    const tree = () => materialTree(true, <><AttachCanvas /><PreviewProbe /></>);
    const view = render(tree());
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(0));
    expect(harness.acquiredDocuments.at(-1)!.shadingModel).toBe("pbr");

    fireEvent.click(screen.getByTestId("preview-color"));
    await waitFor(() => expect(harness.acquiredDocuments.at(-1)!.shadingModel).toBe("unlit"));
    const previewed = harness.acquiredDocuments.at(-1)!;
    expect(previewed.edges.filter((edge) => edge.targetNodeId === "output").map((edge) => edge.sourceNodeId)).toEqual(["__previewCombine"]);
    expect(previewed.edges.find((edge) => edge.targetNodeId === "__previewSplit")?.sourceNodeId).toBe("baseColor");
    expect(screen.getByTestId("previewed").textContent).toBe("baseColor.out");
    // Details and the cost line still describe the Material, not the previewed node.
    expect(screen.getByTestId("material-shading").textContent).toBe("pbr");

    const withoutNode = createDefaultMaterialDocument("Rock");
    withoutNode.nodes = withoutNode.nodes.filter((node) => node.id !== "baseColor");
    withoutNode.edges = [];
    harness.content = withoutNode;
    view.rerender(tree());
    await waitFor(() => expect(screen.getByTestId("previewed").textContent).toBe("none"));
    await waitFor(() => expect(harness.acquiredDocuments.at(-1)!.shadingModel).toBe("pbr"));
    // Undoing the delete does not bring the preview back.
    harness.content = createDefaultMaterialDocument("Rock");
    view.rerender(tree());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(screen.getByTestId("previewed").textContent).toBe("none");
    expect(harness.acquiredDocuments.at(-1)!.shadingModel).toBe("pbr");
  });

  it("re-applies a Material switched to User Interface in its open tab as a Material, then back", async () => {
    const tree = () => materialTree(true, <AttachCanvas />);
    const view = render(tree());
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    harness.host.applyMaterial.mockClear();
    harness.host.applyPostProcess.mockClear();

    harness.content = setMaterialDomain(createDefaultMaterialDocument("Rock"), "ui");
    view.rerender(tree());
    await waitFor(() => expect(harness.acquiredDocuments.at(-1)!.domain).toBe("ui"));
    // A Scene Layer draws over the finished frame, so the preview turns the project's scene effects off.
    expect(harness.setRenderSettings).toHaveBeenLastCalledWith(harness.host.scene, expect.objectContaining({ effects: DEFAULT_RENDER_EFFECTS }));
    // The render host swaps to its flat quad inside applyMaterial; a post-process pass never takes it.
    await waitFor(() => expect(harness.host.applyMaterial).toHaveBeenLastCalledWith(harness.acquireResult.ok ? harness.acquireResult.material : null));
    expect(harness.host.applyPostProcess).not.toHaveBeenCalledWith(expect.anything());

    harness.host.applyMaterial.mockClear();
    harness.content = createDefaultMaterialDocument("Rock");
    view.rerender(tree());
    await waitFor(() => expect(harness.acquiredDocuments.at(-1)!.domain).toBe("surface"));
    await waitFor(() => expect(harness.host.applyMaterial).toHaveBeenCalled());
    expect(harness.setRenderSettings).toHaveBeenLastCalledWith(harness.host.scene, {});
  });

  it("presents a User Interface Material without time-driven nodes only on change", async () => {
    harness.content = createDefaultMaterialDocument("Badge", "ui");
    mount();
    await waitFor(() => expect(harness.presenter.setStaticContent).toHaveBeenCalled());
    expect(harness.presenter.setStaticContent).toHaveBeenLastCalledWith(true);
  });

  it("presents a plain Material only on change", async () => {
    mount();
    await waitFor(() => expect(harness.presenter.setStaticContent).toHaveBeenCalled());
    expect(harness.presenter.setStaticContent).toHaveBeenLastCalledWith(true);
  });

  it("keeps presenting a Material whose output follows the Time node", async () => {
    harness.content!.nodes.push({ id: "clock", type: "input.time", position: { x: 0, y: 0 }, properties: {} });
    harness.content!.edges.push({
      id: "e-clock", sourceNodeId: "clock", sourcePinId: "time", targetNodeId: "output", targetPinId: "roughness",
    });
    mount();
    await waitFor(() => expect(harness.presenter.setStaticContent).toHaveBeenCalled());
    expect(harness.presenter.setStaticContent).toHaveBeenLastCalledWith(false);
  });

  it("does not treat a Time node that reaches no output as animation", async () => {
    harness.content!.nodes.push({ id: "clock", type: "input.time", position: { x: 0, y: 0 }, properties: {} });
    mount();
    await waitFor(() => expect(harness.presenter.setStaticContent).toHaveBeenCalled());
    expect(harness.presenter.setStaticContent).toHaveBeenLastCalledWith(true);
  });

  it("keeps presenting a Particle Material", async () => {
    harness.content = createDefaultMaterialDocument("Sparks", "particle");
    mount();
    await waitFor(() => expect(harness.presenter.setStaticContent).toHaveBeenCalled());
    expect(harness.presenter.setStaticContent).toHaveBeenLastCalledWith(false);
  });

  it("requests no frames while the Preview window is hidden, and keeps Render enabled", async () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    onTestFinished(() => frame.mockRestore());
    function HiddenPreview({ shown }: { shown: boolean }) {
      const { setPreviewShown } = useMaterialEditing();
      useEffect(() => setPreviewShown(shown), [setPreviewShown, shown]);
      return <AttachCanvas />;
    }
    const tree = (shown: boolean) => materialTree(true, <><HiddenPreview shown={shown} /><RenderProbe /></>);
    const view = render(tree(false));
    await waitFor(() => expect(screen.getByRole("button", { name: "Render" }).hasAttribute("disabled")).toBe(false));
    expect(harness.createPresenter).toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    // Hiding the window is not a freeze: Play and an inactive tab freeze the presenter.
    expect(harness.presenter.setFrozen).not.toHaveBeenCalledWith(true);

    harness.presenter.present.mockClear();
    view.rerender(tree(true));
    expect(frame).toHaveBeenCalledTimes(1);
    // Shown again, it draws at its full rate.
    expect(harness.presenter.present).toHaveBeenCalledWith({ force: true });
  });

  it("does not keep a present rAF running while the document is frozen", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    mount(false);
    await waitFor(() => {
      expect(harness.createPresenter).toHaveBeenCalled();
    });
    expect(harness.presenter.present).not.toHaveBeenCalled();
  });

  it.each(["success", "error"] as const)(
    "keeps manual Render disabled for three seconds after %s",
    async (result) => {
      vi.useFakeTimers();
      try {
        mount(true, (
          <>
            <AttachCanvas />
            <RenderProbe />
          </>
        ));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        const button = screen.getByRole("button", { name: "Render" });
        expect(button.hasAttribute("disabled")).toBe(false);

        harness.acquireResult =
          result === "success"
            ? { ok: true, material: {}, hash: "hash" }
            : { ok: false, diagnostics: [] };
        fireEvent.click(button);
        expect(button.getAttribute("aria-busy")).toBe("true");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(button.hasAttribute("disabled")).toBe(true);
        expect(button.getAttribute("data-action-state")).toBe(result);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(MANUAL_RENDER_COOLDOWN_MS - 1);
        });
        expect(button.hasAttribute("disabled")).toBe(true);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1);
        });
        expect(button.hasAttribute("disabled")).toBe(false);
        if (result === "error") {
          fireEvent.click(button);
          expect(screen.getByRole("status").textContent).toBe("Render in Progress");
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("constructs the preview library with a texture resolver", async () => {
    mount();
    await waitFor(() => {
      expect(harness.createScene).toHaveBeenCalled();
    });
    expect(typeof harness.libraryOptions?.acquireTexture).toBe("function");
  });

  it("loads Texture pixels then source and resolves them for preview compile", async () => {
    harness.content = sampledRock();
    harness.readAssetChunk.mockImplementation(
      async (_path: string, chunkId: string) => {
        if (chunkId === "pixels") return null;
        if (chunkId === "source") return new Uint8Array([9, 9, 9]);
        return null;
      },
    );
    mount();
    await waitFor(() => {
      expect(harness.readAssetChunk).toHaveBeenCalledWith(
        "assets/albedo.hasset",
        "pixels",
        { ownerDocumentId: "material:assets/Rock.material.hasset" },
      );
    });
    await waitFor(() => {
      expect(harness.readAssetChunk).toHaveBeenCalledWith(
        "assets/albedo.hasset",
        "source",
        { ownerDocumentId: "material:assets/Rock.material.hasset" },
      );
    });
    await waitFor(() => {
      expect(harness.libraryOptions?.acquireTexture?.("tex-1")?.resource).toEqual(
        expect.objectContaining({ name: "tex-1" }),
      );
    });
    expect(harness.cachedTextures).toHaveLength(1);
    expect(harness.cachedTextures[0]!.guid).toBe("tex-1");
    expect(await readBlobBytes(harness.cachedTextures[0]!.bytes)).toEqual(new Uint8Array([9, 9, 9]));
  });

  it("lists an error once when both the graph check and the preview's build report it", async () => {
    const id = "material:assets/Rock.material.hasset", path = "assets/Rock.material.hasset";
    harness.content!.nodes.push({ id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} });
    const found = validateMaterialDocument(harness.content!);
    harness.acquireResult = { ok: false, diagnostics: found as [] };
    let validation!: ReturnType<typeof useValidation>;
    function Probe() { validation = useValidation(); return null; }
    render(<ValidationProvider scopeKey={id}>{materialTree(true, <><AttachCanvas /><RenderProbe /><DiagnosticsProbe /><Probe /></>)}</ValidationProvider>);
    // An invalid graph builds only on request.
    await waitFor(() => expect(screen.getByRole("button", { name: "Render" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Render" }));
    await waitFor(() => expect(screen.getByTestId("diagnostics").textContent).toContain("not in the Material catalog"));
    // Render is no compile, so nothing is listed yet; a compile lists the check's row, and the build's copy of it is no second one.
    expect(validation.diagnosticsOf(id)).toEqual([]);
    const rows = found.map((row) => ({ ...row, assetGuid: path, graphId: id }));
    act(() => validation.revealDiagnostics([{ documentId: id, path, content: {}, rows }]));
    expect(validation.diagnosticsOf(id).map((row) => row.code)).toEqual(["material.unknownNode"]);
  });

  it("shows a program the Engine could not link, which fails only after the compile was accepted", async () => {
    mount(true, <><AttachCanvas /><PreviewStateProbe /><DiagnosticsProbe /></>);
    await waitFor(() => expect(screen.getByTestId("preview-state").textContent).toBe("ready"));
    expect(screen.getByTestId("diagnostics").textContent).toBe("::");
    // The library retires the generation and reports the compiler's log; `ready` carried nothing.
    const message = "FRAGMENT SHADER ERROR: 0:4: syntax error";
    act(() => {
      harness.libraryOptions!.onTextureError!({ code: "material.compile.failed", message, severity: "error" });
      harness.libraryOptions!.onTextureError!({ code: "material.compile.failed", message, severity: "error" });
    });
    expect(screen.getByTestId("diagnostics").textContent).toBe(`${message}::${message}`);
    // The preview shows what the game draws instead.
    expect(harness.host.applyMaterial).toHaveBeenLastCalledWith(harness.checkerboard);
  });

  it("finishes one manual Render after a cold Texture arrives for an expensive preview", async () => {
    const material = createDefaultMaterialDocument("Rock", "postProcess");
    material.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-1" } });
    material.edges = [{ id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgba", targetNodeId: "output", targetPinId: "color" }];
    harness.content = material;
    let finishRead!: (bytes: Uint8Array) => void;
    harness.readAssetChunk.mockImplementation(() => new Promise<Uint8Array>((resolve) => { finishRead = resolve; }));
    mount(true, <><AttachCanvas /><RenderProbe /><PreviewStateProbe /></>);
    await waitFor(() => expect(harness.readAssetChunk).toHaveBeenCalled());
    const renderButton = screen.getByRole("button", { name: "Render" });
    await waitFor(() => expect(renderButton.hasAttribute("disabled")).toBe(false));
    fireEvent.click(renderButton);
    expect(screen.getByTestId("preview-state").textContent).toBe("queued");
    expect(harness.acquireCalls).toBe(0);
    await act(async () => finishRead(new Uint8Array([9, 9, 9])));
    await waitFor(() => expect(screen.getByTestId("preview-state").textContent).toBe("ready"));
    expect(harness.acquireCalls).toBe(1);
    expect(harness.host.applyPostProcess).toHaveBeenCalledWith(expect.objectContaining({ document: material }));
  });

  it("compiles once when a node preview starts, moves and stops on a Material that waits for Render", async () => {
    const color = createDefaultMaterialDocument("Rock").nodes.find((node) => node.id === "baseColor")!;
    const material = createDefaultMaterialDocument("Rock", "postProcess");
    const doc = {
      ...material,
      nodes: [...material.nodes.filter((node) => node.type.startsWith("output.")), color, { ...color, id: "second" }],
      edges: [],
    };
    harness.content = doc;
    function PreviewProbe() {
      const { setPreviewNode } = useMaterialEditing();
      return <>{["baseColor", "second", null].map((nodeId) => (
        <button key={nodeId} type="button" data-testid={`preview-${nodeId}`} onClick={() => setPreviewNode(nodeId ? { nodeId, pinId: "out" } : null)} />
      ))}</>;
    }
    const tree = () => materialTree(true, <><AttachCanvas /><PreviewStateProbe /><PreviewProbe /></>);
    const view = render(tree());
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    await settle();
    expect(harness.acquireCalls).toBe(0);

    // Starting, moving to another node and stopping, each within the cooldown of the one before.
    for (const [index, target] of ["baseColor", "second", "null"].entries()) {
      fireEvent.click(screen.getByTestId(`preview-${target}`));
      await waitFor(() => expect(harness.acquireCalls).toBe(index + 1));
      await waitFor(() => expect(screen.getByTestId("preview-state").textContent).toBe("ready"));
    }

    // An edit afterwards waits for Render again.
    harness.content = { ...doc, nodes: doc.nodes.map((node) => node.type.startsWith("output.") ? { ...node, properties: { ...node.properties, "default:color": [1, 0, 0, 1] } } : node) };
    view.rerender(tree());
    await settle();
    expect(harness.acquireCalls).toBe(3);
  });

  it("resolves RenderTargetTexture samples to opaque black without reading image chunks", async () => {
    harness.content = sampledRock();
    harness.textureAsset.header.type = "RenderTargetTexture";
    const view = mount();
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(0));

    expect(harness.libraryOptions?.acquireTexture?.("tex-1")).not.toBeNull();
    expect(harness.readAssetChunk).not.toHaveBeenCalled();
    const png = await readBlobBytes(harness.cachedTextures[0]!.bytes);
    const data = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const compressed: Uint8Array[] = [];
    for (let offset = 8; offset < png.length;) {
      const length = data.getUint32(offset);
      const type = new TextDecoder().decode(png.subarray(offset + 4, offset + 8));
      if (type === "IHDR") {
        expect([data.getUint32(offset + 8), data.getUint32(offset + 12)]).toEqual([1, 1]);
      }
      if (type === "IDAT") compressed.push(png.subarray(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    // One unfiltered RGBA texel: opaque black, not transparent or missing.
    const pixels = unzlibSync(new Uint8Array(compressed.flatMap((chunk) => [...chunk])));
    expect([...pixels]).toEqual([0, 0, 0, 0, 255]);

    // A later registry change must not hide missing ordinary image data.
    harness.textureAsset.header.type = "Texture";
    harness.readAssetChunk.mockResolvedValue(null);
    harness.registryEpoch += 1;
    const compiled = harness.acquireCalls;
    view.rerender(materialTree());
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(compiled));
    expect(harness.libraryOptions?.acquireTexture?.("tex-1")).toBeNull();
  });

  it("keeps loaded Texture bytes across edits and reloads them when the Texture's registry entry changes", async () => {
    harness.content = sampledRock();
    const pixelReads = () =>
      harness.readAssetChunk.mock.calls.filter(([, chunk]) => chunk === "pixels").length;
    const view = mount();
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(0));
    expect(pixelReads()).toBe(1);

    // A different document saving or encode progress advancing the catalog
    // must not discard this preview's prepared bytes or render request.
    harness.registryEpoch += 1;
    const beforeUnrelatedChange = harness.acquireCalls;
    view.rerender(materialTree());
    await act(async () => { await Promise.resolve(); });
    expect(pixelReads()).toBe(1);
    expect(harness.acquireCalls).toBe(beforeUnrelatedChange);

    // Edits replace the content and the open-document list, as the provider
    // does on every edit, but leave the registry epoch alone.
    for (const alphaCutoff of [0.25, 0.75]) {
      harness.content = { ...sampledRock(), alphaCutoff };
      view.rerender(materialTree());
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(pixelReads()).toBe(1);

    // A re-encode or reimport replaces the Texture's index entry.
    harness.textureAsset = {
      ...harness.textureAsset,
      header: { ...harness.textureAsset.header, chunks: [{ id: "pixels", sha256: "reimported-pixels" }] },
    };
    harness.registryEpoch += 1;
    const compiled = harness.acquireCalls;
    view.rerender(materialTree());
    await waitFor(() => expect(pixelReads()).toBe(2));
    // The preview recompiles with the reloaded bytes.
    await waitFor(() => expect(harness.acquireCalls).toBeGreaterThan(compiled));
  });

  it("recompiles onto a new preview Scene after the canvas remounts", async () => {
    vi.useFakeTimers();
    const remount = {
      attach: null as ((canvas: HTMLCanvasElement | null) => void) | null,
      canvas: null as HTMLCanvasElement | null,
    };
    try {
      function RemountProbe() {
        const editing = useMaterialEditing();
        const ref = useRef<HTMLCanvasElement>(null);
        useEffect(() => {
          const canvas = ref.current;
          if (canvas) {
            Object.defineProperty(canvas, "clientWidth", {
              value: 320,
              configurable: true,
            });
            Object.defineProperty(canvas, "clientHeight", {
              value: 180,
              configurable: true,
            });
          }
          remount.attach = editing.attachPreviewCanvas;
          remount.canvas = canvas;
          editing.attachPreviewCanvas(canvas);
          // Attach once; the test remounts through `remount.attach`.
        }, [editing.attachPreviewCanvas]);
        return <canvas data-testid="material-preview-canvas" ref={ref} />;
      }

      mount(true, <RemountProbe />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(harness.createScene).toHaveBeenCalledTimes(1);
      expect(harness.acquireCalls).toBeGreaterThan(0);
      const acquiresBefore = harness.acquireCalls;

      await act(async () => {
        remount.attach?.(null);
      });
      await act(async () => {
        remount.attach?.(remount.canvas);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(harness.createScene.mock.calls.length).toBeGreaterThan(1);
      expect(harness.acquireCalls).toBeGreaterThan(acquiresBefore);
      expect(harness.host.applyMaterial).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidates compiled materials and GPU textures after WebGL restore", async () => {
    vi.useFakeTimers();
    try {
      mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(harness.contextRestored).toEqual(expect.any(Function));
      const acquiresBefore = harness.acquireCalls;
      await act(async () => {
        harness.contextRestored?.();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(harness.invalidateCalls).toBeGreaterThan(0);
      expect(harness.acquireCalls).toBeGreaterThan(acquiresBefore);
      expect(harness.presenter.present).toHaveBeenCalledWith({ force: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not dispose the shared ResourceCache when the Material tab unmounts", async () => {
    const view = mount();
    await waitFor(() => {
      expect(harness.createScene).toHaveBeenCalled();
    });
    view.unmount();
    expect(harness.cacheDisposeCalls).toBe(0);
  });

  it("reports a Material Instance whose parent Material does not compile as an error", async () => {
    const broken = createDefaultMaterialDocument("Broken");
    broken.edges.push({ id: "dangling", sourceNodeId: "missing", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    harness.rootMaterialAsset = {
      path: "assets/Broken.material.hasset",
      header: { guid: "broken-root", type: "Material", name: "Broken", payload: broken },
    };
    harness.instanceContent = { kind: "materialInstance", name: "Rock Instance", parentGuid: "broken-root", overrides: {} };
    function InstanceStatus() {
      const { instance } = useMaterialEditing();
      return <output data-testid="instance-status">{instance?.status}</output>;
    }
    render(
      <MaterialRenderControlProvider>
        <MaterialEditingProvider
          documentId="material-instance:assets/RockInstance.material-instance.hasset"
          active
        >
          <InstanceStatus />
        </MaterialEditingProvider>
      </MaterialRenderControlProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("instance-status").textContent).toBe("error"));
  });

  /** Roughness from `type`, with a Float of each pin's own value behind it. */
  function switchedRock(type: string, pins: Record<string, number>, properties: Record<string, unknown> = {}) {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "switch", type, position: { x: 0, y: 0 }, properties });
    doc.edges.push({ id: "out", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
    for (const [pin, value] of Object.entries(pins)) {
      doc.nodes.push({ id: pin, type: "param.float", position: { x: 0, y: 0 }, properties: { name: pin, value: [value] } });
      doc.edges.push({ id: `e-${pin}`, sourceNodeId: pin, sourcePinId: "out", targetNodeId: "switch", targetPinId: pin });
    }
    return doc;
  }
  /** The parameters the previewed graph was lowered with. */
  function LoweredProbe() {
    const { lowering, instance } = useMaterialEditing();
    const names = lowering?.ok ? lowering.plan.operations.filter((operation) => operation.nodeType === "param.float").map((operation) => operation.properties.name) : [];
    return <output data-testid="lowered">{[...names, ...(instance?.hidden ?? []).map(({ name }) => `hidden ${name}`)].join(",")}</output>;
  }

  it("compiles a Material Instance with its own choice of a Static Switch, and anew when it makes another", async () => {
    const root = switchedRock("param.staticSwitch", { whenTrue: 0.1, whenFalse: 0.9 }, { name: "Wet", value: false });
    harness.rootMaterialAsset = { path: "assets/Switched.material.hasset", header: { guid: "root", type: "Material", name: "Rock", payload: root } };
    const instance = (overrides: Record<string, unknown>) => ({ kind: "materialInstance", name: "Rock Instance", parentGuid: "root", overrides });
    harness.instanceContent = instance({ whenTrue: { kind: "float", value: 0.3 } });
    const tree = () => (
      <MaterialRenderControlProvider>
        <MaterialEditingProvider documentId="material-instance:assets/RockInstance.material-instance.hasset" active>
          <AttachCanvas /><LoweredProbe />
        </MaterialEditingProvider>
      </MaterialRenderControlProvider>
    );
    const view = render(tree());
    await waitFor(() => expect(screen.getByTestId("lowered").textContent).toBe("whenFalse,hidden whenTrue"));
    await waitFor(() => expect(harness.acquireCalls).toBe(1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    // A value is a uniform write, a choice compiles.
    harness.instanceContent = instance({ whenTrue: { kind: "float", value: 0.4 } });
    view.rerender(tree());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(harness.acquireCalls).toBe(1);
    expect(harness.parameterWrites).toEqual([]);
    harness.instanceContent = instance({ whenTrue: { kind: "float", value: 0.4 }, Wet: { kind: "staticSwitch", value: true } });
    view.rerender(tree());
    await waitFor(() => expect(harness.acquireCalls).toBe(2));
    expect(screen.getByTestId("lowered").textContent).toBe("whenTrue,hidden whenFalse");
    expect(harness.acquiredDocuments[1]!.nodes.find((node) => node.id === "switch")!.properties.value).toBe(true);
    // The values stay writes on it: the compiled graph holds the root's own. What waited behind the switch is written now.
    await waitFor(() => expect(harness.parameterWrites.at(-1)).toEqual(["whenTrue", { kind: "float", value: 0.4 }]));
    expect(harness.acquiredDocuments[1]!.nodes.find((node) => node.id === "whenTrue")!.properties.value).toEqual([0.1]);
  });

  it("compiles the level of the device's Materials quality, again when it changes, and the highest for a Scene Layer", async () => {
    harness.content = switchedRock("logic.qualitySwitch", { low: 0.1, high: 0.5, ultra: 0.9 });
    const level = (materials: QualityLevel) => { harness.renderSettings = { quality: normalizeRenderingQuality({ ...qualityPresetPatch("medium"), ...qualityPresetPatch(materials, "materials") }) }; };
    level("low");
    const tree = () => materialTree(true, <><AttachCanvas /><LoweredProbe /></>);
    const view = render(tree());
    await waitFor(() => expect(harness.acquireCalls).toBe(1));
    expect(screen.getByTestId("lowered").textContent).toBe("low");
    level("high");
    view.rerender(tree());
    await waitFor(() => expect(harness.acquireCalls).toBe(2));
    expect(screen.getByTestId("lowered").textContent).toBe("high");
    harness.content = setMaterialDomain(harness.content!, "ui");
    harness.content.edges.push({ id: "opacity", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: "opacity" });
    view.rerender(tree());
    await waitFor(() => expect(screen.getByTestId("lowered").textContent).toBe("ultra"));
  });
});
