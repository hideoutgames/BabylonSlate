import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { ReactNode } from "react";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { materialDocumentDiagnostics, registryTextureExists } from "../lib/material-diagnostics";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { GraphInteractionSettingsContext } from "@haptic/graph-ui";
import { AssetRegistry, projectContentRoot } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  createDefaultMaterialInstanceDocument,
  createMaterialPreviewState,
  lowerMaterialDocument,
  materialPreviewReducer,
  newCustomGlslProperties,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  type MaterialDocument,
  type MaterialFunctionDocument,
  type MaterialNodePreviewTarget,
  type MaterialPreviewState,
} from "@haptic/shader-graph";
import { ReadOnlyEditor, tryEveryCommand, whatEdits } from "../testing/try-every-command";

const harness: {
  content: Record<string, unknown>;
  kind: string;
  applyAssetDocumentChange: ReturnType<typeof vi.fn>;
  previewState: MaterialPreviewState;
  requestRender: ReturnType<typeof vi.fn>;
  focusNode: ReturnType<typeof vi.fn>;
  selectedNodeId: string | null;
  /** Several selected nodes; otherwise `selectedNodeId` alone. */
  selectedNodeIds: string[] | null;
  registryEpoch: number;
  previewNode: MaterialNodePreviewTarget | null;
  setPreviewNode: ReturnType<typeof vi.fn>;
  /** The provider's Material Instance state, for a `material-instance` tab. */
  instance: unknown;
  functions: Record<string, MaterialFunctionDocument>;
  zoomDrive: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; step: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> };
} = {
  content: createDefaultMaterialDocument("Rock") as unknown as Record<
    string,
    unknown
  >,
  kind: "material",
  applyAssetDocumentChange: vi.fn(),
  previewState: createMaterialPreviewState(),
  requestRender: vi.fn(),
  focusNode: vi.fn(),
  selectedNodeId: null,
  selectedNodeIds: null,
  registryEpoch: 0,
  previewNode: null,
  setPreviewNode: vi.fn(),
  instance: null,
  functions: {},
  zoomDrive: { start: vi.fn(), stop: vi.fn(), step: vi.fn(), dispose: vi.fn() },
};
let assetRegistry: AssetRegistry;

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "material:assets/Rock.material.hasset" }),
  // The Preview window's visibility check: outside a workspace it counts as shown.
  useOptionalDocumentWorkspace: () => null,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "material:assets/Rock.material.hasset",
      ref: { kind: harness.kind, path: "assets/Rock.material.hasset", label: "Rock" },
      content: harness.content,
    },
  ],
  applyAssetDocumentChange: harness.applyAssetDocumentChange,
  assetRegistry,
  registryEpoch: harness.registryEpoch,
})));

vi.mock("../context/material-editing-context", () => ({
  useMaterialEditing: () => ({
    functions: harness.functions,
    // The provider lowers the open document once for every panel.
    lowering: lowerMaterialDocument(normalizeMaterialDocument(harness.content), { functions: harness.functions }),
    previewState: harness.previewState,
    // As the provider checks the open document.
    diagnostics: materialDocumentDiagnostics({
      material: harness.kind === "material" ? normalizeMaterialDocument(harness.content) : null,
      materialFunction: harness.kind === "material-function" ? normalizeMaterialFunctionDocument(harness.content) : null,
      instance: harness.instance as never,
    }, { functions: harness.functions, textureExists: () => true }),
    compileDiagnostics: [],
    selectedNodeIds: harness.selectedNodeIds ?? (harness.selectedNodeId ? [harness.selectedNodeId] : []),
    selectedNodeId: harness.selectedNodeIds?.[0] ?? harness.selectedNodeId,
    setSelectedNodeIds: vi.fn(),
    setSelectedNodeId: vi.fn(),
    focusedNodeId: null,
    focusNode: harness.focusNode,
    requestRender: harness.requestRender,
    attachPreviewCanvas: vi.fn(),
    setPreviewShown: vi.fn(),
    previewZoomDrive: () => harness.zoomDrive,
    frameBudgetMs: 1000 / 60,
    previewNode: harness.previewNode,
    setPreviewNode: harness.setPreviewNode,
    instance: harness.instance,
  }),
}));

const { EditorSessionStateProvider } = await import("../context/editor-session-state-context");
const { KeybindProvider } = await import("../context/keybind-context");
const {
  MaterialCompilerResultsPanel,
  MaterialDetailsPanel,
  MaterialFunctionInterfacePanel,
  MaterialFunctionGraphPanel,
  MaterialGraphPanel,
  MaterialPreviewPanel,
} = await import("./material-editor");

const panelProps = {} as IDockviewPanelProps;

beforeEach(async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("material-pickers.hproject");
  assetRegistry = new AssetRegistry(storage);
  await assetRegistry.mountRoot(projectContentRoot());
  for (const asset of [
    { guid: "env-1", name: "Studio Cube", type: "Texture", payload: { dimension: "cube", container: "env" } },
    { guid: "tex-1", name: "Bark", type: "Texture", payload: {} },
    { guid: "rtt-1", name: "Capture Output", type: "RenderTargetTexture", payload: { renderTargetGuid: "target" } },
    { guid: "model-1", name: "Statue", type: "Model", payload: {} },
    { guid: "function-1", name: "Blend", type: "MaterialFunction", payload: {} },
    { guid: "function-2", name: "Fade", type: "MaterialFunction", payload: {} },
    {
      guid: "globals-1", name: "World Globals", type: "GlobalParameterCollection",
      payload: { parameters: [
        { id: "tint", name: "Sky Tint", type: "color", defaultValue: [1, 1, 1, 1] },
        { id: "wind", name: "Wind", type: "vec3", defaultValue: [1, 0, 0] },
      ] },
    },
  ]) {
    await assetRegistry.createAsset("project", `${asset.guid}.hasset`, {
      ...asset, version: 1, dependencies: [], chunks: [],
    });
  }
  harness.registryEpoch = 0;
  harness.content = createDefaultMaterialDocument("Rock") as unknown as Record<
    string,
    unknown
  >;
  harness.kind = "material";
  harness.previewState = createMaterialPreviewState();
  harness.selectedNodeId = null;
  harness.selectedNodeIds = null;
  harness.applyAssetDocumentChange = vi.fn();
  harness.requestRender = vi.fn();
  harness.focusNode = vi.fn();
  harness.previewNode = null;
  harness.setPreviewNode = vi.fn();
  harness.instance = null;
  harness.functions = {};
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function lastCommit(): MaterialDocument {
  const calls = harness.applyAssetDocumentChange.mock.calls;
  return calls[calls.length - 1]![1] as MaterialDocument;
}

describe("Material preview panel", () => {
  it("stores the chosen primitive on the document", () => {
    render(<MaterialPreviewPanel {...panelProps} />);
    expect(screen.getByTestId("material-preview-mesh").querySelector('[aria-pressed="true"]')!.classList).toContain("toolbar-island-tool");
    fireEvent.click(screen.getByTestId("material-preview-mesh-cylinder"));
    expect(lastCommit().preview.mesh).toBe("cylinder");
  });

  it("opens the model picker when Custom is chosen with no mesh", () => {
    render(<MaterialPreviewPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-preview-mesh-custom"));
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("material-preview-mesh-picker")).toBeTruthy();
  });

  it("stores a picked custom model without a separate Pick Mesh button", () => {
    render(<MaterialPreviewPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-preview-mesh-custom"));
    fireEvent.click(screen.getByTestId("search-item-model-1"));
    expect(lastCommit().preview).toEqual({
      mesh: "custom",
      customMeshGuid: "model-1",
    });
    expect(screen.queryByTestId("material-preview-custom-mesh")).toBeNull();
  });

  it("refreshes an open custom mesh picker when Models change", async () => {
    const { rerender } = render(<MaterialPreviewPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-preview-mesh-custom"));
    expect(screen.getByTestId("search-item-model-1")).toBeTruthy();
    await assetRegistry.createAsset("project", "model-2.hasset", {
      guid: "model-2", name: "Bust", type: "Model", version: 1, dependencies: [], payload: {}, chunks: [],
    });
    await assetRegistry.deleteAsset("model-1");
    harness.registryEpoch += 1;
    rerender(<MaterialPreviewPanel {...panelProps} />);
    expect(await screen.findByTestId("search-item-model-2")).toBeTruthy();
    expect(screen.queryByTestId("search-item-model-1")).toBeNull();
  });

  it("returns to Cube when the custom picker chooses None", () => {
    render(<MaterialPreviewPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-preview-mesh-custom"));
    fireEvent.click(screen.getByTestId("search-item-__none__"));
    expect(lastCommit().preview).toEqual({
      mesh: "cube",
      customMeshGuid: null,
    });
  });

  it("keeps the current primitive when an initial custom pick is dismissed", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.preview = { mesh: "cylinder", customMeshGuid: null };
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialPreviewPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-preview-mesh-custom"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("material-preview-mesh-picker")).toBeNull(),
    );
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
  });

  it("names the previewed node and output in an amber banner over a framed canvas, and stops from it", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 1, 1, 1] } });
    harness.content = doc as unknown as Record<string, unknown>;
    const view = render(<MaterialPreviewPanel {...panelProps} />);
    expect(screen.queryByTestId("material-preview-node-banner")).toBeNull();

    harness.previewNode = { nodeId: "tint", pinId: "rgb" };
    view.rerender(<MaterialPreviewPanel {...panelProps} />);
    // The node as the canvas titles it (its parameter name), and which of its outputs.
    expect(screen.getByTestId("material-preview-node-banner").textContent).toContain("Previewing Node: Tint: RGB");
    fireEvent.click(screen.getByRole("button", { name: "Stop Previewing" }));
    expect(harness.setPreviewNode).toHaveBeenCalledWith(null);
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
  });

  it("surfaces a compile error under the canvas", () => {
    let state = materialPreviewReducer(createMaterialPreviewState(), {
      type: "edit",
      cost: "cheap",
    });
    state = materialPreviewReducer(state, {
      type: "compileStart",
      generation: 1,
    });
    state = materialPreviewReducer(state, {
      type: "result",
      generation: 1,
      ok: false,
      error: "block failed",
    });
    harness.previewState = state;
    render(<MaterialPreviewPanel {...panelProps} />);
    expect(screen.getByTestId("material-preview-error").textContent).toContain(
      "block failed",
    );
  });

  it("shows Viewport Zoom Buttons above the error line, driving the preview's zoom", () => {
    harness.previewState = materialPreviewReducer(materialPreviewReducer(materialPreviewReducer(createMaterialPreviewState(), {
      type: "edit", cost: "cheap",
    }), { type: "compileStart", generation: 1 }), { type: "result", generation: 1, ok: false, error: "block failed" });
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    try {
      render(<MaterialPreviewPanel {...panelProps} />);
      const controls = screen.getByTestId("material-preview-zoom-controls");
      // Stacked over the error line, never on it.
      expect(controls.compareDocumentPosition(screen.getByTestId("material-preview-error")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const zoomOut = within(controls).getByRole("button", { name: "Zoom Out" });
      dispatchPointerEvent(zoomOut, "pointerdown");
      expect(harness.zoomDrive.start).toHaveBeenCalledExactlyOnceWith(-1);
      dispatchPointerEvent(zoomOut, "pointerup");
    } finally {
      receiveActiveAppSettingsUpdate({ viewportZoomButtons: false });
    }
  });

  it("shows a User Interface Material on its flat quad with no mesh choice or zoom buttons", () => {
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    try {
      const { rerender } = render(<MaterialPreviewPanel {...panelProps} />);
      expect(screen.getByTestId("material-preview-mesh")).toBeTruthy();
      expect(screen.getByTestId("material-preview-zoom-controls")).toBeTruthy();
      harness.content = createDefaultMaterialDocument("Badge", "ui") as unknown as Record<string, unknown>;
      rerender(<MaterialPreviewPanel {...panelProps} />);
      expect(screen.queryByTestId("material-preview-overlay")).toBeNull();
      expect(screen.queryByTestId("material-preview-zoom-controls")).toBeNull();
      expect(screen.getByTestId("material-preview-canvas")).toBeTruthy();
    } finally {
      receiveActiveAppSettingsUpdate({ viewportZoomButtons: false });
    }
  });

  it("stores the 2D mesh and hides the zoom buttons while a Surface Material previews flat", () => {
    receiveActiveAppSettingsUpdate({ viewportZoomButtons: true });
    try {
      const { rerender } = render(<MaterialPreviewPanel {...panelProps} />);
      const flat = screen.getByTestId("material-preview-mesh-flat");
      expect(flat.getAttribute("aria-label")).toBe("2D");
      fireEvent.click(flat);
      expect(lastCommit().preview).toEqual({ mesh: "flat", customMeshGuid: null });
      harness.content = lastCommit() as unknown as Record<string, unknown>;
      rerender(<MaterialPreviewPanel {...panelProps} />);
      // The mesh choice stays, so Plane or any other shape returns to the orbit view.
      expect(screen.getByTestId("material-preview-mesh")).toBeTruthy();
      expect(screen.queryByTestId("material-preview-zoom-controls")).toBeNull();
      fireEvent.click(screen.getByTestId("material-preview-mesh-plane"));
      harness.content = lastCommit() as unknown as Record<string, unknown>;
      rerender(<MaterialPreviewPanel {...panelProps} />);
      expect(screen.getByTestId("material-preview-zoom-controls")).toBeTruthy();
    } finally {
      receiveActiveAppSettingsUpdate({ viewportZoomButtons: false });
    }
  });
});

describe("Material details panel", () => {
  it("edits and resets the fallback normals without changing Normal input links", async () => {
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("property-defaultNormals").textContent).toContain("Model Normals");
    fireEvent.click(screen.getByTestId("property-defaultNormals"));
    const option = await screen.findByRole("option", { name: "Flat Normals" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    expect(lastCommit().defaultNormals).toBe("flat");
    expect(lastCommit().edges).toEqual(createDefaultMaterialDocument().edges);
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Default Normals" }));
    expect(lastCommit().defaultNormals).toBe("model");
  });
  it("moves a gradient stop once, where the typed Position ends, and only that stop", () => {
    const doc = createDefaultMaterialDocument();
    const [red, green, blue] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    doc.nodes.push({ id: "ramp", type: "color.gradient", position: { x: 0, y: 0 }, properties: { stops: [
      { position: 0, color: red }, { position: 0.5, color: green }, { position: 1, color: blue },
    ] } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "ramp";
    render(<MaterialDetailsPanel {...panelProps} />);
    const last = screen.getAllByTestId("property-position")[2]!;
    for (const value of ["0", "0.", "0.2", "0.25"]) fireEvent.change(last, { target: { value } });
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.blur(last);
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(lastCommit().nodes.find((node) => node.id === "ramp")?.properties.stops).toEqual([
      { position: 0, color: red }, { position: 0.5, color: green }, { position: 0.25, color: blue },
    ]);
  });
  it("edits a parameter name and its RGBA default", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [0.1, 0.2, 0.3, 0.4] } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "tint";
    render(<MaterialDetailsPanel {...panelProps} />);
    const name = screen.getByTestId("property-name");
    fireEvent.change(name, { target: { value: "Surface Tint" } });
    fireEvent.blur(name);
    expect(lastCommit().nodes.find((node) => node.id === "tint")?.properties.name).toBe("Surface Tint");
    const alpha = screen.getByTestId("property-value-w");
    expect(alpha).not.toBeNull();
    fireEvent.change(alpha!, { target: { value: "0.75" } });
    fireEvent.blur(alpha!);
    expect(lastCommit().nodes.find((node) => node.id === "tint")?.properties.value).toEqual([0.1, 0.2, 0.3, 0.75]);
  });
  it("gives a Static Switch Parameter a name and a Default Value to check, and no Type to change", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "wet", type: "param.staticSwitch", position: { x: 0, y: 0 }, properties: { name: "Wet" } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "wet";
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("property-parameterType")).toBeNull();
    expect(screen.getByTestId("property-name")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-value"));
    expect(lastCommit().nodes.find((node) => node.id === "wet")?.properties).toMatchObject({ name: "Wet", value: true });
  });
  it("lists a Static Switch that is given a value only the shader knows, before the Material is built", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "switch", type: "logic.staticSwitch", position: { x: 0, y: 0 }, properties: {} },
      { id: "amount", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Amount", value: [1] } });
    doc.edges.push({ id: "value", sourceNodeId: "amount", sourcePinId: "out", targetNodeId: "switch", targetPinId: "value" },
      { id: "out", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    expect(screen.getByTestId("material-diagnostic-material.staticSwitch.value").getAttribute("data-severity")).toBe("error");
  });
  it("marks a Float or Color parameter Per Instance, and offers it on no other node", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 1, 1, 1] } });
    doc.nodes.push({ id: "albedo", type: "param.texture", position: { x: 0, y: 100 }, properties: { name: "Albedo" } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "tint";
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-perInstance"));
    expect(lastCommit().nodes.find((node) => node.id === "tint")?.properties.perInstance).toBe(true);
    harness.selectedNodeId = "albedo";
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("property-perInstance")).toBeNull();
  });

  it("shows material settings when no node is selected", () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("material-settings")).toBeTruthy();
    expect(screen.getByTestId("property-domain")).toBeTruthy();
    expect(screen.queryByTestId("material-node-details")).toBeNull();
  });

  it.each(["particle", "postProcess"] as const)("hides Blend Mode on %s Materials, which nothing blends by", (domain) => {
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("property-blendMode")).toBeTruthy();
    harness.content = createDefaultMaterialDocument("Pass", domain) as unknown as Record<string, unknown>;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("property-domain")).toBeTruthy();
    expect(screen.queryByTestId("property-blendMode")).toBeNull();
  });

  it("offers a Text Material Translucent, Additive and Multiply, and commits Multiply", async () => {
    harness.content = createDefaultMaterialDocument("Ink", "text") as unknown as Record<string, unknown>;
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("property-shadingModel")).toBeNull();
    fireEvent.click(screen.getByTestId("property-blendMode"));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Translucent", "Additive", "Multiply"]);
    const multiply = screen.getByRole("option", { name: "Multiply" });
    fireEvent.pointerDown(multiply, { pointerType: "mouse" });
    fireEvent.click(multiply);
    expect(lastCommit().blendMode).toBe("multiply");
  });

  it("shows only Domain and Blend Mode for a User Interface Material, blending Translucent, Additive or Multiply", async () => {
    harness.content = createDefaultMaterialDocument("Badge", "ui") as unknown as Record<string, unknown>;
    render(<MaterialDetailsPanel {...panelProps} />);
    const rows = [...screen.getByTestId("material-settings").querySelectorAll("[data-testid^='property-']")]
      .map((row) => row.getAttribute("data-testid"))
      .filter((id) => id === "property-domain" || id === "property-blendMode" || id === "property-shadingModel" ||
        id === "property-twoSided" || id === "property-defaultNormals" || id === "property-boundsPadding" || id === "property-alphaCutoff");
    expect(rows).toEqual(["property-domain", "property-blendMode"]);
    expect(screen.getByTestId("property-domain").textContent).toContain("User Interface");
    fireEvent.click(screen.getByTestId("property-blendMode"));
    const additive = await screen.findByRole("option", { name: "Additive" });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Translucent", "Additive", "Multiply"]);
    fireEvent.pointerDown(additive, { pointerType: "mouse" });
    fireEvent.click(additive);
    expect(lastCommit().blendMode).toBe("additive");
  });

  it("switches a Surface Material to User Interface with its output and forced settings", async () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-domain"));
    const option = await screen.findByRole("option", { name: "User Interface" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    const committed = lastCommit();
    expect(committed).toMatchObject({ domain: "ui", shadingModel: "unlit", blendMode: "translucent", twoSided: true });
    expect(committed.nodes.filter((node) => node.type.startsWith("output."))).toEqual([expect.objectContaining({ type: "output.ui" })]);
  });

  it("leaves a Material without Bounds Padding as it was when a typed one is cancelled", () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    const before = structuredClone(harness.content);
    const field = screen.getByTestId("property-boundsPadding");
    fireEvent.change(field, { target: { value: "7" } });
    expect(lastCommit().boundsPadding).toBe(7);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(lastCommit()).toEqual(before);
  });

  it("turns Emit Light on with its rows, asks for a color Emissive cannot give, and leaves no trace once all is back", async () => {
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    const before = structuredClone(harness.content), again = () => { harness.content = lastCommit() as unknown as Record<string, unknown>; rerender(<MaterialDetailsPanel {...panelProps} />); };
    const shown = () => ["emitLightSource", "emitLightColor", "emitLightIntensity", "emitLightRange"].filter((id) => screen.queryByTestId(`property-${id}`));
    expect(shown()).toEqual([]);
    fireEvent.click(screen.getByTestId("property-emitLight"));
    expect(lastCommit().emitLight).toEqual({ enabled: true, source: "emissive", color: [1, 1, 1], intensity: 1, range: 500 });
    again();
    expect(shown()).toEqual(["emitLightSource", "emitLightIntensity", "emitLightRange"]);
    fireEvent.change(screen.getByTestId("property-emitLightRange"), { target: { value: "800" } });
    expect(lastCommit().emitLight?.range).toBe(800);
    fireEvent.click(screen.getByTestId("property-emitLightSource"));
    const custom = await screen.findByRole("option", { name: "Custom" });
    fireEvent.pointerDown(custom, { pointerType: "mouse" });
    fireEvent.click(custom);
    expect(lastCommit().emitLight?.source).toBe("custom");
    again();
    expect(shown()).toContain("emitLightColor");
    harness.content = { ...before, emitLight: { enabled: true, source: "emissive", color: [1, 1, 1], intensity: 1, range: 500 } };
    rerender(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-emitLight"));
    expect(lastCommit()).toEqual(before);
  });

  it("offers Emit Light to Surface Materials alone", () => {
    harness.content = createDefaultMaterialDocument("Ground", "landscape") as unknown as Record<string, unknown>;
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("property-emitLight")).toBeNull();
  });

  it("hides material settings and shows node details when a node is selected", () => {
    harness.selectedNodeId = "output";
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("material-settings")).toBeNull();
    expect(screen.queryByTestId("property-domain")).toBeNull();
    expect(screen.getByTestId("material-node-details")).toBeTruthy();
    expect(screen.getByTestId("property-metallic")).toBeTruthy();
    expect(screen.queryByTestId("property-baseColor")).toBeNull();
  });

  it("switches to Particle with Particle Color wired into the Particle Output", async () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-domain"));
    const option = await screen.findByRole("option", { name: "Particle" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    const committed = lastCommit();
    expect(committed.domain).toBe("particle");
    const color = committed.nodes.find((node) => node.type === "input.particleColor");
    const output = committed.nodes.find((node) => node.type === "output.particle");
    expect(committed.edges).toEqual([
      expect.objectContaining({ sourceNodeId: color?.id, sourcePinId: "color", targetNodeId: output?.id, targetPinId: "color" }),
    ]);
  });

  it("offers Surface, Post-Process, Particle and User Interface without Interface", async () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-domain"));
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Surface" })).toBeTruthy();
    });
    expect(screen.getByRole("option", { name: "Post-Process" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Particle" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "User Interface" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Interface" })).toBeNull();
  });

  it("reports whether the graph renders automatically", () => {
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(
      screen.getByTestId("material-cost").getAttribute("data-cost-class"),
    ).toBe("cheap");
    // A new Material is one operation.
    expect(screen.getByTestId("material-cost").textContent).toBe("1 operation, 0 texture samples, renders automatically");
  });

  it("calls a post-process material expensive so it waits for Render", () => {
    harness.content = createDefaultMaterialDocument(
      "Blur",
      "postProcess",
    ) as unknown as Record<string, unknown>;
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(
      screen.getByTestId("material-cost").getAttribute("data-cost-class"),
    ).toBe("expensive");
  });

  it("shows a GLSL function body editor for the selected Custom GLSL node", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({
      id: "glsl",
      type: "custom.glsl",
      position: { x: 0, y: 0 },
      properties: newCustomGlslProperties(),
    });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "glsl";
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("material-node-glsl")).toBeTruthy();
    expect(screen.getByTestId("material-node-glsl-signature").textContent).toMatch(
      /Use input names as variables/,
    );
  });

  it("shows a texture picker for the selected texture parameter", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({
      id: "tex",
      type: "param.texture",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "tex-1" },
    });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "tex";
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("material-node-texture").textContent).toContain(
      "Bark",
    );
  });

  it("keeps a Material Function node's wires when its current function is picked again, and drops them for another", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push(
      { id: "tint", type: "constant.color", position: { x: 0, y: 0 }, properties: {} },
      { id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "function-1" } },
    );
    doc.edges.push({ id: "wire", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "call", targetPinId: "in" });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "call";
    render(<MaterialDetailsPanel {...panelProps} />);

    fireEvent.click(screen.getByTestId("material-node-function"));
    fireEvent.click(await screen.findByTestId("search-item-function-1"));
    await waitFor(() => expect(screen.queryByTestId("search-item-function-1")).toBeNull());
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("material-node-function"));
    fireEvent.click(await screen.findByTestId("search-item-function-2"));
    expect(lastCommit().nodes.find((node) => node.id === "call")?.properties).toEqual({ functionGuid: "function-2" });
    expect(lastCommit().edges.some((edge) => edge.id === "wire")).toBe(false);
  });

  it("points a Global Parameter node at a collection, then at one of its parameters", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "global", type: "global.parameter", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "global";
    const view = render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-material-global-parameter-collection"));
    fireEvent.click(await screen.findByTestId("search-item-globals-1"));
    expect(lastCommit().nodes.find((node) => node.id === "global")?.properties).toEqual({ collectionGuid: "globals-1" });
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    view.rerender(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-material-global-parameter-parameter"));
    const tint = await screen.findByRole("option", { name: "Sky Tint (Color)" });
    expect(screen.getByRole("option", { name: "Wind (Vector3)" })).toBeTruthy();
    fireEvent.pointerDown(tint);
    fireEvent.click(tint);
    expect(lastCommit().nodes.find((node) => node.id === "global")?.properties).toEqual({
      collectionGuid: "globals-1", parameterId: "tint", valueType: "color",
    });
  });

  it("shows a 2D texture picker for a Texture Sample and excludes environment cubes", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "tex-1" },
    });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "sample";
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("material-node-texture").textContent).toContain(
      "Bark",
    );
    fireEvent.click(screen.getByTestId("material-node-texture"));
    expect(await screen.findByRole("option", { name: /Bark/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Capture Output/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Studio Cube/ })).toBeNull();
    assetRegistry.getByGuid("tex-1")!.header.payload = { dimension: "cube", container: "env" };
    assetRegistry.getByGuid("env-1")!.header.payload = {};
    harness.registryEpoch += 1;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(await screen.findByRole("option", { name: /Studio Cube/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Bark/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Capture Output/ }));
    expect(lastCommit()).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ id: "sample", properties: expect.objectContaining({ textureGuid: "rtt-1" }) })]) });
  });

  it.each([["surface", true], ["landscape", true], ["decal", true], ["ui", false], ["postProcess", false]] as const)("offers Use Material Attributes on a %s Material: %s", (domain, offered) => {
    harness.content = createDefaultMaterialDocument("Rock", domain) as unknown as Record<string, unknown>;
    render(<MaterialDetailsPanel {...panelProps} />);
    const row = screen.queryByTestId("property-useMaterialAttributes");
    expect(row !== null).toBe(offered);
    if (!row) return;
    fireEvent.click(row);
    const { nodes, edges } = lastCommit(), made = nodes.find(({ type }) => type === "attributes.make")!;
    expect(edges.filter(({ targetNodeId }) => targetNodeId === "output")).toMatchObject([{ sourceNodeId: made.id, targetPinId: "attributes" }]);
    expect(edges.some(({ targetNodeId, targetPinId }) => targetNodeId === made.id && targetPinId === "baseColor")).toBe(true);
  });

  it("sets how a Blend Material Attributes blends the pixels' channels and the vertices'", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "blend", type: "attributes.blend", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "blend";
    render(<MaterialDetailsPanel {...panelProps} />);
    for (const property of ["pixelBlend", "vertexBlend"]) {
      const field = screen.getByTestId(`property-${property}`);
      expect(field.textContent).toContain("Blend");
      fireEvent.click(field);
      const option = await screen.findByRole("option", { name: "Use B" });
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
      expect(lastCommit().nodes.find((node) => node.id === "blend")!.properties[property]).toBe("useB");
    }
  });

  it.each(["texture.sampleCube", "param.textureCube"])("offers cubes alone on a %s, and says what is wrong with a picture on one", async (type) => {
    const doc = createDefaultMaterialDocument("Rock"), position = { x: 0, y: 0 };
    doc.nodes.push({ id: "cube", type, position, properties: { name: "Sky", textureGuid: "tex-1", "default:direction": [0, 1, 0] } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "cube";
    render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("material-node-texture"));
    expect(await screen.findByRole("heading", { name: "Pick Cube Texture" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Bark/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Capture Output/ })).toBeNull();
    fireEvent.click(await screen.findByRole("option", { name: /Studio Cube/ }));
    expect(lastCommit().nodes.find((node) => node.id === "cube")?.properties.textureGuid).toBe("env-1");
    const problems = (document: MaterialDocument) =>
      materialDocumentDiagnostics({ material: document, materialFunction: null, instance: null }, { textureExists: registryTextureExists(assetRegistry) })
        .filter(({ nodeId }) => nodeId === "cube").map(({ code }) => code);
    expect(problems(doc)).toEqual(["material.missingTexture"]);
    expect(problems(lastCommit())).toEqual([]);
  });

  it.each([
    { nodeType: "texture.sample", picker: "texture", type: "Texture", guid: "tex-1", name: "Bark", property: "textureGuid" },
    { nodeType: "function.call", picker: "function", type: "MaterialFunction", guid: "function-1", name: "Blend", property: "functionGuid" },
  ])("defers $type candidates during edits and refreshes an open picker on registry changes", async ({ nodeType, picker, type, guid, name, property }) => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "pick", type: nodeType, position: { x: 0, y: 0 }, properties: { [property]: guid } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "pick";
    const list = vi.spyOn(assetRegistry, "list");
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId(`material-node-${picker}`).textContent).toContain(name);
    for (const value of [0.25, 0.75]) {
      harness.content = { ...harness.content, alphaCutoff: value };
      harness.registryEpoch += 1; // An autosave reindexes the Material: a closed picker still waits.
      rerender(<MaterialDetailsPanel {...panelProps} />);
    }
    harness.selectedNodeId = "output";
    rerender(<MaterialDetailsPanel {...panelProps} />);
    harness.selectedNodeId = "pick";
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(list).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId(`material-node-${picker}`));
    expect(await screen.findByRole("option", { name: new RegExp(name) })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Statue|Studio Cube/ })).toBeNull();
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(list).toHaveBeenCalledTimes(1);

    const renamed = await assetRegistry.renameAsset(guid, "Renamed Asset");
    harness.registryEpoch += 1;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    const renamedOption = await screen.findByRole("option", { name: new RegExp(renamed.header.name) });
    expect(renamedOption.textContent).toContain(renamed.path);
    expect(screen.getByTestId(`material-node-${picker}`).textContent).toContain(renamed.header.name);
    await assetRegistry.deleteAsset(guid);
    await assetRegistry.createAsset("project", "new.hasset", {
      guid: "new", name: "New Asset", type, version: 1, dependencies: [], payload: {}, chunks: [],
    });
    harness.registryEpoch += 1;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(await screen.findByRole("option", { name: /New Asset/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: new RegExp(renamed.header.name) })).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-new"));
    expect(lastCommit().nodes.find((node) => node.id === "pick")?.properties[property]).toBe("new");
    const scans = list.mock.calls.length;
    // The pick is a document edit: the registry epoch stays put.
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(list).toHaveBeenCalledTimes(scans);
    expect(screen.getByTestId(`material-node-${picker}`).textContent).toContain("New Asset");
  });

  it("chooses a UV node's channel", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "uv";
    render(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-channel"));
    const option = await screen.findByRole("option", { name: "UV 1" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    expect(lastCommit().nodes.find((node) => node.id === "uv")?.properties).toEqual({ channel: 1 });
  });

  it("builds a Swizzle from one component row each, and ends the vector at a row set to None", async () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "swizzle", type: "vector.swizzle", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "swizzle";
    const choose = async (row: number, name: string) => {
      fireEvent.click(screen.getByTestId(`property-swizzle-${row}`));
      const option = await screen.findByRole("option", { name });
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
      return lastCommit().nodes.find((node) => node.id === "swizzle")?.properties;
    };
    const view = render(<MaterialDetailsPanel {...panelProps} />);
    expect(await choose(0, "Z")).toEqual({ components: "zyz" });
    view.unmount();
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(await choose(1, "None")).toEqual({ components: "x" });
  });

  it("offers a transform the spaces its Material has, and keeps one it has not for its error to name", async () => {
    const show = (domain: "surface" | "postProcess", properties: Record<string, unknown>) => {
      const doc = createDefaultMaterialDocument("Rock", domain);
      doc.nodes.push({ id: "turn", type: "space.transformVector", position: { x: 0, y: 0 }, properties });
      harness.content = doc as unknown as Record<string, unknown>;
      harness.selectedNodeId = "turn";
      return render(<MaterialDetailsPanel {...panelProps} />);
    };
    const options = async (row: string) => {
      fireEvent.click(screen.getByTestId(`property-${row}`));
      return (await screen.findAllByRole("option")).map((option) => option.textContent);
    };
    let view = show("surface", {});
    expect(await options("destination")).toEqual(["Tangent", "Local", "World", "View"]);
    const local = screen.getByRole("option", { name: "Local" });
    fireEvent.pointerDown(local, { pointerType: "mouse" });
    fireEvent.click(local);
    expect(lastCommit().nodes.find((node) => node.id === "turn")?.properties).toEqual({ destination: "local" });
    view.unmount();
    view = show("postProcess", {});
    expect(await options("source")).toEqual(["Tangent", "World", "View"]);
    view.unmount();
    show("postProcess", {});
    expect(await options("destination")).toEqual(["World", "View"]);
  });

  it("sets a noise's function, levels and tile, and a tile size only where it tiles", async () => {
    const show = (type: string, properties: Record<string, unknown> = {}) => {
      const doc = createDefaultMaterialDocument("Rock");
      doc.nodes.push({ id: "noise", type, position: { x: 0, y: 0 }, properties });
      harness.content = doc as unknown as Record<string, unknown>;
      harness.selectedNodeId = "noise";
      return render(<MaterialDetailsPanel {...panelProps} />);
    };
    const properties = () => lastCommit().nodes.find((node) => node.id === "noise")?.properties;
    const type = (row: string, value: string) => { const field = screen.getByTestId(`property-${row}`); fireEvent.change(field, { target: { value } }); fireEvent.blur(field); };
    let view = show("noise.levels");
    expect((screen.getByTestId("property-repeatSize") as HTMLInputElement).disabled).toBe(true);
    // A typed number compiles once, where the edit ends.
    type("levels", "3");
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(properties()).toEqual({ levels: 3 });
    fireEvent.click(screen.getByTestId("property-turbulence"));
    expect(properties()).toMatchObject({ turbulence: false });
    view.unmount();
    view = show("noise.vector", { tiling: true });
    type("tileSize", "48");
    expect(properties()).toEqual({ tiling: true, tileSize: 48 });
    fireEvent.click(screen.getByTestId("property-function"));
    const curl = await screen.findByRole("option", { name: "Perlin Curl" });
    fireEvent.pointerDown(curl, { pointerType: "mouse" });
    fireEvent.click(curl);
    expect(properties()).toMatchObject({ function: "curl" });
    view.unmount();
  });

  it("names Component Mask toggles X, Y, Z and W, as the other Vector nodes name components", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "mask", type: "vector.mask", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "mask";
    render(<MaterialDetailsPanel {...panelProps} />);
    for (const [channel, label] of [["r", "X"], ["g", "Y"], ["b", "Z"], ["a", "W"]]) {
      expect(screen.getByRole("checkbox", { name: label })).toBe(screen.getByTestId(`property-mask-${channel}`));
    }
  });

  it("writes an authored pin default from Details", () => {
    harness.selectedNodeId = "output";
    render(<MaterialDetailsPanel {...panelProps} />);
    const input = screen.getByTestId("property-metallic");
    fireEvent.change(input, { target: { value: "0.25" } });
    expect(
      lastCommit().nodes.find((node) => node.id === "output")?.properties,
    ).toEqual({ "default:metallic": [0.25] });
  });

  it("lists Material Output's Normal and Alpha Clip blank, takes a typed 0, and Reset blanks it again", () => {
    harness.selectedNodeId = "output";
    const { rerender } = render(<MaterialDetailsPanel {...panelProps} />);
    const clip = () => screen.getByTestId<HTMLInputElement>("property-alphaClip");
    const normal = () => ["X", "Y", "Z"].map((axis) => screen.getByRole<HTMLInputElement>("textbox", { name: `Normal ${axis}` }).value);
    expect([clip().value, normal()]).toEqual(["", ["", "", ""]]);
    const properties = () => lastCommit().nodes.find((node) => node.id === "output")?.properties;
    act(() => clip().focus());
    fireEvent.change(clip(), { target: { value: "0" } });
    act(() => clip().blur());
    expect(properties()).toEqual({ "default:alphaClip": [0] });
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(clip().value).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Reset Alpha Clip" }));
    expect(properties()).toEqual({});
  });
});

describe("Material details for several selected nodes", () => {
  function selectNodes(...nodes: MaterialDocument["nodes"]) {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push(...nodes);
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeIds = nodes.map((node) => node.id);
  }
  const at = { x: 0, y: 0 };
  const committedNode = (id: string) => lastCommit().nodes.find((node) => node.id === id)?.properties;

  it("shows the inputs an Add and a Multiply share, with Mixed Values where their defaults differ", () => {
    selectNodes(
      { id: "add", type: "math.add", position: at, properties: {} },
      { id: "multiply", type: "math.multiply", position: at, properties: {} },
    );
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("material-node-details").textContent).toContain("2 Nodes");
    expect(screen.getByTestId<HTMLInputElement>("property-a").value).toBe("0");
    // Add's B defaults to 0 and Multiply's to 1.
    expect(screen.getByTestId<HTMLInputElement>("property-b").value).toBe("Mixed Values");
    expect(screen.queryByTestId("material-settings")).toBeNull();
  });

  it("adds typed math to each node's own value in one document change, and keeps one undo step while typing", () => {
    selectNodes(
      { id: "one", type: "const.float", position: at, properties: { value: [1] } },
      { id: "five", type: "param.float", position: at, properties: { name: "Five", value: [5] } },
    );
    render(<MaterialDetailsPanel {...panelProps} />);
    const value = screen.getByTestId<HTMLInputElement>("property-value");
    expect(value.value).toBe("Mixed Values");
    // Per Instance and Parameter Name belong to the parameter alone.
    expect(screen.queryByTestId("property-perInstance")).toBeNull();
    expect(screen.queryByTestId("property-name")).toBeNull();
    fireEvent.focus(value);
    fireEvent.change(value, { target: { value: "Mixed Values+4" } });
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(committedNode("one")?.value).toEqual([5]);
    expect(committedNode("five")?.value).toEqual([9]);
    fireEvent.change(value, { target: { value: "Mixed Values*2" } });
    expect(committedNode("one")?.value).toEqual([2]);
    expect(committedNode("five")?.value).toEqual([10]);
    const [first, second] = harness.applyAssetDocumentChange.mock.calls;
    expect(first![2]).toEqual(expect.any(String));
    expect(second![2]).toBe(first![2]);
  });

  it("sets a shared choice on both Texture Samples in one change and hides Filter, which only one has", async () => {
    selectNodes(
      { id: "sample", type: "texture.sample", position: at, properties: { colorSpace: "color" } },
      { id: "lod", type: "texture.sampleLod", position: at, properties: { colorSpace: "color" } },
    );
    render(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.queryByTestId("property-filter")).toBeNull();
    expect(screen.queryByTestId("material-node-texture")).toBeNull();
    fireEvent.click(screen.getByTestId("property-colorSpace"));
    const option = await screen.findByRole("option", { name: "Data (Linear)" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(committedNode("sample")?.colorSpace).toBe("data");
    expect(committedNode("lod")?.colorSpace).toBe("data");
  });
});

describe("Material compiler results", () => {
  it("reports a clean material", () => {
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    expect(screen.getByText("No Issues")).toBeTruthy();
  });

  it("lists a validation error and focuses its node when tapped", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({
      id: "bogus",
      type: "math.doesNotExist",
      position: { x: 0, y: 0 },
      properties: {},
    });
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    const row = screen.getByTestId("material-diagnostic-material.unknownNode");
    fireEvent.click(row);
    expect(harness.focusNode).toHaveBeenCalledWith("bogus");
  });

  it("names a called function's unwired Texture input by its name", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "function-1" } });
    doc.edges = [{ id: "result", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "baseColor" }];
    harness.content = doc as unknown as Record<string, unknown>;
    harness.functions = { "function-1": { ...createDefaultMaterialFunctionDocument("Blend"), inputs: [{ id: "p_1f3a", name: "Picture", type: "texture" }] } };
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    expect(screen.getByTestId("material-diagnostic-material.missingInput").textContent).toMatch(/Rock › Blend › Picture$/);
  });

  it("names an open function's own unwired output by its name", () => {
    const fn = createDefaultMaterialFunctionDocument("Blend");
    fn.outputs[0]!.name = "Mask";
    fn.edges = [];
    harness.kind = "material-function";
    harness.content = fn as unknown as Record<string, unknown>;
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    expect(screen.getByTestId("material-diagnostic-material.function.unboundOutput").textContent).toMatch(/ › Function Outputs › Mask$/);
  });

  it("frames the node again and brings the Graph forward when a row is opened", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} });
    harness.content = doc as unknown as Record<string, unknown>;
    // The Graph is tabbed with Compiler Results, behind it.
    const setActive = vi.fn();
    const props = {
      api: { group: { id: "results" } },
      containerApi: {
        getPanel: (id: string) =>
          id === "material-graph" ? { group: { id: "results" }, api: { isVisible: false, setActive } } : undefined,
        hasMaximizedGroup: () => false,
      },
    } as unknown as IDockviewPanelProps;
    render(<MaterialCompilerResultsPanel {...props} />);
    const row = screen.getByTestId("material-diagnostic-material.unknownNode");
    fireEvent.click(row, { detail: 0 });
    expect(setActive).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(harness.focusNode.mock.calls).toEqual([["bogus"], ["bogus"]]);
    expect(setActive).toHaveBeenCalledTimes(1);
  });

  it("names a row's location by the Material, the node's title and the pin, and copies it so", () => {
    const doc = createDefaultMaterialDocument("Rock");
    doc.nodes.push({ id: "mix-up", type: "vector.swizzle", position: { x: 0, y: 0 }, properties: { components: "q" } });
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    const row = screen.getByTestId("material-diagnostic-material.swizzle");
    expect(row.textContent).toMatch(/material\.swizzle Rock › Swizzle[^›]* › Value$/);
    expect(row.textContent).not.toContain("mix-up");
    fireEvent.click(row);
    const details = screen.getByRole("region", { name: "Diagnostic Details" });
    expect(details.textContent).toMatch(/Rock › Swizzle[^›]* › Value/);
    expect(details.textContent).not.toMatch(/Node: |mix-up/);
  });

  it("warns about post-process fill rate without blocking", () => {
    harness.content = createDefaultMaterialDocument(
      "Blur",
      "postProcess",
    ) as unknown as Record<string, unknown>;
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    const row = screen.getByTestId(
      "material-diagnostic-material.postProcessCost",
    );
    expect(row.getAttribute("data-severity")).toBe("warning");
  });
});

describe("Material Instance compiler results", () => {
  it("warns about an override of another kind than the root's parameter", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Rock Wet", "root"), overrides: { Tint: { kind: "float", value: 1 } } };
    harness.kind = "material-instance";
    harness.content = document as unknown as Record<string, unknown>;
    harness.instance = { document, status: "ready", parameters: [{ name: "Tint", inherited: { kind: "color", value: [1, 1, 1, 1] } }], hidden: [] };
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    const row = screen.getByTestId("material-diagnostic-materialInstance.unusedOverride");
    expect(row.getAttribute("data-severity")).toBe("warning");
    expect(row.textContent).toContain("Override \"Tint\" is a Float, but the parent Material's \"Tint\" parameter is a Color, so it is not used.");
  });

  it("lists nothing while the root's parameters are still loading", () => {
    const document = { ...createDefaultMaterialInstanceDocument("Rock Wet", "root"), overrides: { Tint: { kind: "float", value: 1 } } };
    harness.kind = "material-instance";
    harness.content = document as unknown as Record<string, unknown>;
    harness.instance = { document, status: "loading", parameters: [], hidden: [] };
    render(<MaterialCompilerResultsPanel {...panelProps} />);
    expect(screen.getByText("No Issues")).toBeTruthy();
  });
});

describe("Material function interface", () => {
  it("lists the declared inputs and outputs", () => {
    harness.kind = "material-function";
    harness.content = createDefaultMaterialFunctionDocument(
      "Tint",
    ) as unknown as Record<string, unknown>;
    render(<MaterialFunctionInterfacePanel {...panelProps} />);
    expect(screen.getByTestId("material-function-inputs")).toBeTruthy();
    expect(screen.getByTestId("material-function-outputs")).toBeTruthy();
  });

  it.each([["input", true], ["output", false]] as const)("lists Texture and Cube Texture among the types of a new %s: %s", (list, offered) => {
    harness.kind = "material-function";
    harness.content = createDefaultMaterialFunctionDocument("Tint") as unknown as Record<string, unknown>;
    render(<MaterialFunctionInterfacePanel {...panelProps} />);
    fireEvent.click(screen.getByTestId(`material-function-${list}-add`));
    expect(screen.getByRole("menuitem", { name: "Vector3" })).toBeTruthy();
    for (const name of ["Texture", "Cube Texture"]) expect(screen.queryByRole("menuitem", { name }) !== null).toBe(offered);
    // A function takes a surface and returns one.
    expect(screen.getByRole("menuitem", { name: "Material Attributes" })).toBeTruthy();
    if (!offered) return;
    fireEvent.click(screen.getByRole("menuitem", { name: "Cube Texture" }));
    expect((harness.applyAssetDocumentChange.mock.lastCall![1] as { inputs: unknown[] }).inputs.at(-1)).toMatchObject({ type: "textureCube" });
  });

  it("refuses an input or output name another one in its list has", () => {
    harness.kind = "material-function";
    harness.content = {
      ...createDefaultMaterialFunctionDocument("Tint"),
      inputs: [{ id: "a", name: "Color", type: "vec3" }, { id: "b", name: "Amount", type: "float" }],
      outputs: [{ id: "c", name: "Result", type: "vec3" }, { id: "d", name: "Mask", type: "float" }],
    } as unknown as Record<string, unknown>;
    render(<MaterialFunctionInterfacePanel {...panelProps} />);
    for (const [from, to] of [["Amount", "Color"], ["Mask", "Result"]] as const) {
      fireEvent.doubleClick(screen.getByText(from));
      const field = screen.getByDisplayValue(from);
      fireEvent.change(field, { target: { value: to } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(screen.getByText(`A pin named "${to}" already exists.`)).toBeTruthy();
      expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByDisplayValue(to), { key: "Escape" });
    }
  });
});

describe("Material graph panel", () => {
  it.each(["", "Tint"])("preserves existing parameter nodes and links when a loaded name is invalid: %s", (invalidName) => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "old", type: "param.float", position: { x: 0, y: 100 }, properties: { name: "Tint", value: [1] } },
      { id: "existing", type: "param.color", position: { x: 0, y: 200 }, properties: { name: invalidName } },
    );
    doc.edges.push({ id: "existing-edge", sourceNodeId: "existing", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialGraphPanel {...panelProps} />);
    expect(screen.queryByTestId("material-parameter-name-prompt")).toBeNull();
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect((harness.content as unknown as MaterialDocument).nodes.some((node) => node.id === "existing")).toBe(true);
    expect((harness.content as unknown as MaterialDocument).edges.some((edge) => edge.id === "existing-edge")).toBe(true);
  });

  it("renames a parameter to a taken name with the first free _N suffix and retypes it", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "first", type: "param.float", position: { x: 0, y: 100 }, properties: { name: "Tint", value: [1] } },
      { id: "renamed", type: "param.color", position: { x: 0, y: 200 }, properties: { name: "Other", value: [0.5, 0.5, 0.5, 1] } },
    );
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "renamed";
    const view = render(<MaterialDetailsPanel {...panelProps} />);
    const name = screen.getByTestId("property-name");
    fireEvent.change(name, { target: { value: "Tint" } });
    fireEvent.blur(name);
    expect(lastCommit().nodes.find((node) => node.id === "renamed")?.properties.name).toBe("Tint_1");
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    view.rerender(<MaterialDetailsPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("property-parameterType"));
    const vector = await screen.findByRole("option", { name: "Vector3" });
    fireEvent.pointerDown(vector);
    fireEvent.click(vector);
    expect(lastCommit().nodes.find((node) => node.id === "renamed")).toMatchObject({
      type: "param.vec3",
      properties: { name: "Tint_1", value: [0.5, 0.5, 0.5] },
    });
  });
  it("pastes nodes copied in another Material, without those its Material Domain cannot use", async () => {
    const fog = createDefaultMaterialDocument("Fog", "postProcess");
    fog.nodes.push(
      { id: "depth", type: "input.sceneNormal", position: { x: 0, y: 300 }, properties: {} },
      { id: "scale", type: "math.multiply", position: { x: 300, y: 300 }, properties: {} },
    );
    harness.content = fog as unknown as Record<string, unknown>;
    const session = (canvas: ReactNode) => <EditorSessionStateProvider>{canvas}</EditorSessionStateProvider>;
    const view = render(session(<MaterialGraphPanel key="fog" {...panelProps} />));
    await waitFor(() => expect(view.container.querySelector('.react-flow__node[data-id="scale"]')).not.toBeNull());
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    for (const id of ["depth", "scale"]) fireEvent.click(view.container.querySelector(`.react-flow__node[data-id="${id}"]`)!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(screen.getByTestId("graph-copy"));

    harness.content = createDefaultMaterialDocument("Rock") as unknown as Record<string, unknown>;
    view.rerender(session(<MaterialGraphPanel key="rock" {...panelProps} />));
    fireEvent.click(screen.getByTestId("graph-paste"));
    const types = lastCommit().nodes.map((node) => node.type);
    expect(types).toContain("math.multiply");
    expect(types).not.toContain("input.sceneNormal");
    expect(screen.getByTestId("graph-notice").textContent).toBe("Scene Normal isn't available in this graph.");
  });
  it("names a parameter added from Add Node without asking", () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "old", type: "param.float", position: { x: 0, y: 100 }, properties: { name: "Parameter", value: [1] } },
    );
    harness.content = doc as unknown as Record<string, unknown>;
    render(<MaterialGraphPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Color Parameter" } });
    fireEvent.click(screen.getByTestId("node-palette-item-param.color"));
    expect(lastCommit().nodes.find((node) => node.type === "param.color")?.properties.name).toBe("Parameter_1");
    expect(screen.queryByTestId("material-parameter-name-prompt")).toBeNull();
  });
  it("converts a Constant to a Parameter and back from the node menu", async () => {
    const doc = createDefaultMaterialDocument();
    harness.content = doc as unknown as Record<string, unknown>;
    const { container, rerender } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="baseColor"]')).not.toBeNull());
    fireEvent.contextMenu(container.querySelector('[data-id="baseColor"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-convert-to-parameter"));
    const converted = lastCommit();
    expect(converted.nodes.find((node) => node.id === "baseColor")).toMatchObject({ type: "param.color", properties: { name: "Parameter" } });
    expect(converted.edges.find((edge) => edge.sourceNodeId === "baseColor")?.sourcePinId).toBe("rgb");
    harness.content = converted as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="baseColor"] [data-handleid="rgb"]')).not.toBeNull());
    fireEvent.contextMenu(container.querySelector('[data-id="baseColor"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-convert-to-constant"));
    expect(lastCommit().nodes.find((node) => node.id === "baseColor")?.type).toBe("const.color");
    expect(lastCommit().edges.find((edge) => edge.sourceNodeId === "baseColor")?.sourcePinId).toBe("out");
  });
  it("names a pin's full type in its menu's header, where the node shows a short label", async () => {
    harness.content = createDefaultMaterialDocument() as unknown as Record<string, unknown>;
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    const handle = () => container.querySelector('[data-id="baseColor"] .react-flow__handle[data-handleid="out"]');
    await waitFor(() => expect(handle()).not.toBeNull());
    expect(container.querySelector('[data-id="baseColor"] [data-pin-label]')?.textContent).toContain("V3");
    fireEvent.contextMenu(handle()!);
    expect((await screen.findByTestId("context-menu-item-pin-type")).textContent).toBe("Vector3");
    // A pin's menu leaves the Material alone.
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
  });
  it("converts an unwired math pin from its menu as one change, and offers no Convert Pin on a wired one", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "mul", type: "math.multiply", position: { x: 300, y: 0 }, properties: { "default:b": [2] } });
    doc.edges.push({ id: "color-mul", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "mul", targetPinId: "a" });
    harness.content = doc as unknown as Record<string, unknown>;
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    const handle = (pinId: string) => container.querySelector(`[data-id="mul"] .react-flow__handle[data-handleid="${pinId}"]`);
    await waitFor(() => expect(handle("b")).not.toBeNull());
    fireEvent.contextMenu(handle("b")!);
    expect((await screen.findByTestId("context-menu-item-pin-type")).textContent).toBe("Float");
    fireEvent.click(screen.getByTestId("material-pin-convert"));
    expect(screen.getAllByRole("menuitemradio").map((item) => `${item.textContent}${item.getAttribute("aria-checked") === "true" ? " (checked)" : ""}`))
      .toEqual(["Float (checked)", "Vector2", "Vector3", "Vector4"]);
    fireEvent.click(screen.getByTestId("material-pin-convert-vec3"));
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(lastCommit().nodes.find((node) => node.id === "mul")?.properties).toEqual({ "pinType:b": "vec3", "default:b": [2, 2, 2] });
    expect(lastCommit().edges).toEqual(doc.edges);

    fireEvent.contextMenu(handle("a")!);
    expect(await screen.findByTestId("context-menu-item-pin-type")).toBeTruthy();
    expect(screen.queryByTestId("material-pin-convert")).toBeNull();
  });
  it("previews a node from its menu without editing the Material, and stops from that node or the output node", async () => {
    harness.content = createDefaultMaterialDocument() as unknown as Record<string, unknown>;
    const { container, rerender } = render(<MaterialGraphPanel {...panelProps} />);
    const node = (id: string) => container.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    await waitFor(() => expect(node("baseColor")).not.toBeNull());
    expect(container.querySelector('[data-testid="graph-node-preview-tag"]')).toBeNull();
    fireEvent.contextMenu(node("baseColor").firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-preview-node"));
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith({ nodeId: "baseColor", pinId: "out" });
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();

    harness.previewNode = { nodeId: "baseColor", pinId: "out" };
    rerender(<MaterialGraphPanel {...panelProps} />);
    expect(within(node("baseColor")).getByTestId("graph-node-preview-tag").textContent).toBe("Previewing");
    expect(within(node("output")).queryByTestId("graph-node-preview-tag")).toBeNull();
    fireEvent.contextMenu(node("baseColor").firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-stop-previewing-node"));
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith(null);
    expect(screen.queryByTestId("material-preview-node")).toBeNull();

    fireEvent.contextMenu(node("output").firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-stop-previewing-node"));
    expect(harness.setPreviewNode).toHaveBeenCalledTimes(3);
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith(null);
  });

  it("lists each output of a node with several, marks the previewed one, and offers no preview of a Texture", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "sample", type: "texture.sample", position: { x: 0, y: 300 }, properties: { textureGuid: "tex-1" } },
      { id: "albedo", type: "param.texture", position: { x: 0, y: 600 }, properties: { name: "Albedo" } },
    );
    harness.content = doc as unknown as Record<string, unknown>;
    harness.previewNode = { nodeId: "sample", pinId: "rgba" };
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    const node = (id: string) => container.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    await waitFor(() => expect(node("sample")).not.toBeNull());
    expect(within(node("sample")).getByTestId("graph-node-preview-tag").textContent).toBe("Previewing RGBA");

    fireEvent.contextMenu(node("sample").firstElementChild!);
    expect(await screen.findByTestId("material-stop-previewing-node")).toBeTruthy();
    fireEvent.click(screen.getByTestId("material-preview-node"));
    const outputs = screen.getAllByRole("menuitemradio");
    expect(outputs.map((item) => `${item.textContent}${item.getAttribute("aria-checked") === "true" ? " (previewed)" : ""}`))
      .toEqual(["RGBA (previewed)", "RGB", "R", "G", "B", "A"]);
    fireEvent.click(screen.getByTestId("material-preview-node-rgb"));
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith({ nodeId: "sample", pinId: "rgb" });

    fireEvent.contextMenu(node("albedo").firstElementChild!);
    expect(await screen.findByRole("menuitem", { name: /Copy/ })).toBeTruthy();
    expect(screen.queryByTestId("material-preview-node")).toBeNull();
  });

  it("previews the one selected node with its key, stops with it again, and ignores it with several nodes selected", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 300 }, properties: { textureGuid: "tex-1" } });
    harness.content = doc as unknown as Record<string, unknown>;
    harness.selectedNodeId = "sample";
    const tree = () => <KeybindProvider><MaterialGraphPanel {...panelProps} /></KeybindProvider>;
    const { container, rerender } = render(tree());
    const node = (id: string) => container.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    await waitFor(() => expect(node("sample")).not.toBeNull());
    const pressP = () => fireEvent.keyDown(document.activeElement!, { key: "p", code: "KeyP" });

    // Without focus in the graph, the key belongs to whatever has it.
    pressP();
    expect(harness.setPreviewNode).not.toHaveBeenCalled();
    node("sample").focus();
    pressP();
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith({ nodeId: "sample", pinId: "rgba" });

    harness.previewNode = { nodeId: "sample", pinId: "rgb" };
    rerender(tree());
    pressP();
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith(null);

    harness.selectedNodeId = null;
    harness.selectedNodeIds = ["sample", "baseColor"];
    rerender(tree());
    pressP();
    expect(harness.setPreviewNode).toHaveBeenCalledTimes(2);

    // The menu shows the key on the entry it runs: the first output, or Stop on the previewed node.
    harness.previewNode = null;
    harness.selectedNodeIds = null;
    harness.selectedNodeId = "sample";
    rerender(tree());
    fireEvent.contextMenu(node("sample").firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-preview-node"));
    expect(screen.getAllByRole("menuitemradio").map((item) => item.getAttribute("aria-keyshortcuts"))).toEqual(["P", null, null, null, null, null]);
  });

  it("offers no second output node in Add Node", () => {
    render(<MaterialGraphPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Output" } });
    expect(screen.queryByTestId("node-palette-item-output.surface")).toBeNull();
  });
  it("finds the Float and Vector constants by their short type names", () => {
    render(<MaterialGraphPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("graph-add-node"));
    const search = screen.getByTestId("node-palette-search");
    for (const [query, type] of [["V1", "const.float"], ["V2", "const.vec2"], ["Vec3", "const.vec3"], ["Float4", "const.vec4"]]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByTestId(`node-palette-item-${type}`)).toBeTruthy();
    }
  });
  it("renders the graph canvas with catalog pins", async () => {
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => {
      expect(container.querySelector('[data-handleid="baseColor"]')).not.toBeNull();
    });
    expect(
      container.querySelector(
        '[data-id="output"] [data-handleid="worldPositionOffset"]',
      ),
    ).not.toBeNull();
  });

  /** Tap-to-connect is an opt-in Accessibility setting. */
  const TapToConnect = ({ children }: { children: ReactNode }) => (
    <GraphInteractionSettingsContext.Provider
      value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
    >
      {children}
    </GraphInteractionSettingsContext.Provider>
  );

  it.each([
    ["material", "const.float", "output", "baseColor"],
    ["material", "const.vec4", "output", "roughness"],
    ["material-function", "const.vec2", "outputs", "out_value"],
  ])("persists a numeric connection in %s from %s to %s.%s", async (kind, type, targetId, targetPin) => {
    const doc = kind === "material" ? createDefaultMaterialDocument() : createDefaultMaterialFunctionDocument();
    doc.nodes.push({ id: "numeric", type: type!, position: { x: 0, y: 0 }, properties: { value: [1, 2, 3, 0] } });
    harness.kind = kind!;
    harness.content = doc as unknown as Record<string, unknown>;
    const { container } = render(kind === "material" ? <MaterialGraphPanel {...panelProps} /> : <MaterialFunctionGraphPanel {...panelProps} />, {
      wrapper: TapToConnect,
    });
    const sourceSelector = '[data-id="numeric"] [data-handleid="out"][data-handlepos="right"]';
    await waitFor(() => expect(container.querySelector(sourceSelector)).not.toBeNull());
    fireEvent.click(container.querySelector(sourceSelector)!);
    fireEvent.click(container.querySelector(`[data-id="${targetId}"] [data-handleid="${targetPin}"][data-handlepos="left"]`)!);
    expect(lastCommit().edges.filter((edge) => edge.targetNodeId === targetId && edge.targetPinId === targetPin)).toEqual([
      expect.objectContaining({ sourceNodeId: "numeric", sourcePinId: "out" }),
    ]);
  });

  it("edits an unconnected material scalar and commits its numeric array on blur", async () => {
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-id="output"] [data-pin-label="Metallic"]',
        ),
      ).not.toBeNull();
    });
    const metallic = screen.getByTestId("pin-default-output-metallic");
    expect(metallic).toHaveProperty("value", "0");
    expect(metallic).toHaveProperty("disabled", false);
    expect(
      container.querySelector(
        '[data-id="output"] [data-handleid="baseColor"]',
      )?.parentElement?.querySelector("[data-pin-default]"),
    ).toBeNull();
    harness.applyAssetDocumentChange.mockClear();
    fireEvent.focus(metallic);
    fireEvent.change(metallic, { target: { value: "0.25" } });
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.blur(metallic);
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(lastCommit().nodes.find((node) => node.id === "output")?.properties["default:metallic"]).toEqual([0.25]);
  });
});

describe("Material Named Reroutes", () => {
  function reroutedDocument(): MaterialDocument {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "r", type: "reroute.declaration", position: { x: 0, y: 200 }, properties: { name: "Tint Route", color: [1, 0, 0] } },
      { id: "u", type: "reroute.usage", position: { x: 200, y: 200 }, properties: { declarationId: "r" } },
      { id: "s", type: "reroute.declaration", position: { x: 0, y: 400 }, properties: { name: "Other", color: [0, 0, 1] } },
    );
    doc.edges.push(
      { id: "e-color-r", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "r", targetPinId: "in" },
      { id: "e-u-emissive", sourceNodeId: "u", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" },
    );
    return doc;
  }
  const nodeTitle = (container: HTMLElement, id: string) =>
    container.querySelector(`[data-id="${id}"] [data-node-title]`)?.textContent;

  it("lists Create Named Reroute… and each declaration by name, and adds a usage found by its name", () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    render(<MaterialGraphPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("graph-add-node"));
    const search = screen.getByTestId("node-palette-search");
    fireEvent.change(search, { target: { value: "Reroute" } });
    expect(screen.getByTestId("node-palette-item-reroute.declaration").textContent).toContain("Create Named Reroute…");
    fireEvent.change(search, { target: { value: "Tint Route" } });
    expect(screen.queryByTestId("node-palette-item-reroute.usage:s")).toBeNull();
    fireEvent.click(screen.getByTestId("node-palette-item-reroute.usage:r"));
    const added = lastCommit().nodes.filter((node) => node.type === "reroute.usage" && node.id !== "u");
    expect(added.map((node) => node.properties)).toEqual([{ declarationId: "r" }]);
  });

  it("opens the rename of a new declaration, and a rename retitles the declaration and its usages", async () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    const { container, rerender } = render(<MaterialGraphPanel {...panelProps} />);
    fireEvent.click(screen.getByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Create Named Reroute" } });
    fireEvent.click(screen.getByTestId("node-palette-item-reroute.declaration"));
    const created = lastCommit().nodes.find((node) => node.type === "reroute.declaration" && node.id !== "r" && node.id !== "s")!;
    expect(created.properties).toEqual({ name: "Reroute", color: [0.9, 0.8, 0.25] });
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    const input = await waitFor(() => within(container.querySelector<HTMLElement>(`[data-id="${created.id}"]`)!).getByTestId("graph-node-rename") as HTMLInputElement);
    expect(input.value).toBe("Reroute");
    fireEvent.change(input, { target: { value: "Tint Route" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(lastCommit().nodes.find((node) => node.id === created.id)?.properties.name).toBe("Tint Route_1");

    // Double-clicking a declaration's title renames it; its usages take the new name.
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(nodeTitle(container, "u")).toBe("Tint Route"));
    fireEvent.doubleClick(container.querySelector(`[data-id="r"] [data-node-title]`)!);
    const rename = await waitFor(() => within(container.querySelector<HTMLElement>('[data-id="r"]')!).getByTestId("graph-node-rename"));
    fireEvent.change(rename, { target: { value: "Base" } });
    fireEvent.keyDown(rename, { key: "Enter" });
    harness.content = lastCommit() as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(nodeTitle(container, "u")).toBe("Base"));
    expect(nodeTitle(container, "r")).toBe("Base");
    expect(container.querySelector('[data-id="u"] [data-node-title]')?.getAttribute("style")).toContain("background-color: rgb(255, 0, 0)");
  });

  it("goes from a usage to its declaration by double-click and from its menu, and renames a declaration from its menu", async () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    const { container, rerender } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="u"]')).not.toBeNull());
    fireEvent.doubleClick(container.querySelector('[data-id="u"]')!);
    expect(harness.focusNode).toHaveBeenLastCalledWith("r");
    // Its title too: a usage has no name of its own to rename.
    fireEvent.doubleClick(container.querySelector('[data-id="u"] [data-node-title]')!);
    expect(harness.focusNode).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("graph-node-rename")).toBeNull();
    fireEvent.contextMenu(container.querySelector('[data-id="u"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-select-named-reroute-declaration"));
    expect(harness.focusNode).toHaveBeenCalledTimes(3);
    fireEvent.contextMenu(container.querySelector('[data-id="s"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-rename-node"));
    expect(within(container.querySelector<HTMLElement>('[data-id="s"]')!).getByTestId("graph-node-rename")).toBeTruthy();

    // Deleting the declaration ends its rename; undoing the delete does not reopen it.
    const without = reroutedDocument();
    without.nodes = without.nodes.filter((node) => node.id !== "s");
    harness.content = without as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="s"]')).toBeNull());
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    rerender(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="s"]')).not.toBeNull());
    expect(screen.queryByTestId("graph-node-rename")).toBeNull();
  });

  it("points a pasted usage at the declaration pasted with it", async () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="u"]')).not.toBeNull());
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(container.querySelector('.react-flow__node[data-id="r"]')!);
    fireEvent.click(container.querySelector('.react-flow__node[data-id="u"]')!);
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" });
    fireEvent.click(screen.getByTestId("graph-copy"));
    fireEvent.click(screen.getByTestId("graph-paste"));
    const added = lastCommit().nodes.filter((node) => !reroutedDocument().nodes.some((entry) => entry.id === node.id));
    const declaration = added.find((node) => node.type === "reroute.declaration")!;
    expect(declaration.properties.name).toBe("Tint Route_1");
    expect(added.find((node) => node.type === "reroute.usage")?.properties.declarationId).toBe(declaration.id);
  });

  it("names a declaration and sets its colour from the Inspector, and shows a usage's declaration", () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    harness.selectedNodeId = "r";
    const view = render(<MaterialDetailsPanel {...panelProps} />);
    const name = screen.getByTestId("property-rerouteName");
    fireEvent.change(name, { target: { value: "Other" } });
    fireEvent.blur(name);
    expect(lastCommit().nodes.find((node) => node.id === "r")?.properties.name).toBe("Other_1");
    fireEvent.change(screen.getByTestId("property-rerouteColor-hex"), { target: { value: "#00ff00" } });
    expect(lastCommit().nodes.find((node) => node.id === "r")?.properties.color).toEqual([0, 1, 0]);
    expect(harness.applyAssetDocumentChange.mock.lastCall?.[2]).toBe("material-node:r:color");

    harness.selectedNodeId = "u";
    view.rerender(<MaterialDetailsPanel {...panelProps} />);
    expect(screen.getByTestId("property-row-reroute").textContent).toContain("Tint Route");
    expect(screen.queryByTestId("property-rerouteName")).toBeNull();
  });

  it("renames a parameter from its title: a taken name gets a free suffix and Escape keeps the name", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "tint", type: "param.float", position: { x: 0, y: 200 }, properties: { name: "Tint", value: [1] } },
      { id: "gain", type: "param.float", position: { x: 0, y: 400 }, properties: { name: "Gain", value: [1] } },
    );
    harness.content = doc as unknown as Record<string, unknown>;
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="gain"] [data-node-title]')).not.toBeNull());
    const renameField = () => within(container.querySelector<HTMLElement>('[data-id="gain"]')!).getByTestId("graph-node-rename") as HTMLInputElement;

    fireEvent.doubleClick(container.querySelector('[data-id="gain"] [data-node-title]')!);
    const escaped = await waitFor(renameField);
    expect(escaped.value).toBe("Gain");
    fireEvent.change(escaped, { target: { value: "Scale" } });
    fireEvent.keyDown(escaped, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("graph-node-rename")).toBeNull());
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();

    fireEvent.contextMenu(container.querySelector('[data-id="gain"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-rename-node"));
    const field = await waitFor(renameField);
    fireEvent.change(field, { target: { value: "Tint" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(lastCommit().nodes.find((node) => node.id === "gain")?.properties.name).toBe("Tint_1");
    expect(lastCommit().nodes.find((node) => node.id === "tint")?.properties.name).toBe("Tint");
  });

  it("previews a usage by its declaration's name, and offers no preview of a declaration", async () => {
    harness.content = reroutedDocument() as unknown as Record<string, unknown>;
    const { container } = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(container.querySelector('[data-id="u"]')).not.toBeNull());
    fireEvent.contextMenu(container.querySelector('[data-id="u"]')!.firstElementChild!);
    fireEvent.click(await screen.findByTestId("material-preview-node"));
    expect(harness.setPreviewNode).toHaveBeenLastCalledWith({ nodeId: "u", pinId: "out" });
    cleanup();

    harness.previewNode = { nodeId: "u", pinId: "out" };
    render(<MaterialPreviewPanel {...panelProps} />);
    expect(screen.getByTestId("material-preview-node-banner").textContent).toContain("Previewing Node: Tint Route");
    cleanup();

    harness.previewNode = null;
    const graph = render(<MaterialGraphPanel {...panelProps} />);
    await waitFor(() => expect(graph.container.querySelector('[data-id="r"]')).not.toBeNull());
    fireEvent.contextMenu(graph.container.querySelector('[data-id="r"]')!.firstElementChild!);
    expect(await screen.findByTestId("material-rename-node")).toBeTruthy();
    expect(screen.queryByTestId("material-preview-node")).toBeNull();
  });
});

it("takes no edit of a read-only Material Function's pins, nor of a Material's preview mesh", async () => {
  harness.kind = "material-function";
  harness.content = createDefaultMaterialFunctionDocument("Tint") as unknown as Record<string, unknown>;
  const view = render(<ReadOnlyEditor><MaterialFunctionInterfacePanel {...panelProps} /></ReadOnlyEditor>);
  await tryEveryCommand();
  view.unmount();
  harness.kind = "material";
  harness.content = createDefaultMaterialDocument("Rock") as unknown as Record<string, unknown>;
  render(<ReadOnlyEditor><MaterialPreviewPanel {...panelProps} /></ReadOnlyEditor>);
  await tryEveryCommand();
  expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
}, 15_000);

it("takes no edit of a read-only Material Instance's parent, overrides and preview", async () => {
  const { MaterialInstanceDetailsPanel, MaterialInstancePreviewPanel } = await import("./material-instance-editor");
  harness.kind = "material-instance";
  harness.content = { parentGuid: "surface-1", overrides: { Roughness: { kind: "float", value: 0.25 }, Gone: { kind: "float", value: 1 } } };
  harness.instance = { status: "ready", error: null, rootGuid: "surface-1", domain: "surface", document: harness.content, parameters: [
    { name: "Roughness", inherited: { kind: "float", value: 0.5 } },
    { name: "Albedo", inherited: { kind: "texture", textureAssetGuid: null } },
  ], hidden: [] };
  const { readOnly, unreached } = await whatEdits(
    () => <><MaterialInstanceDetailsPanel {...panelProps} /><MaterialInstancePreviewPanel {...panelProps} /></>,
    () => harness.applyAssetDocumentChange.mock.calls.length, ["field: Roughness", "Reset Roughness", "Remove Unused", "choice: NoneClear reference", "Sphere"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
