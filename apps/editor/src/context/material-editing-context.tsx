import { installedAssetIdentity, normalizeModelPayload, type IndexedAsset } from "@haptic/assets";
import { encodeRgbaPng, installTextureBytes } from "@haptic/render";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import {
  MaterialLibrary,
  attachMaterialPreviewGestures,
  createMaterialPreviewScene,
  setSceneRenderSettings,
  acquireMaterialTexture,
  materialTextureSampling,
  textureSamplerIdentity,
  installPreviewEnvironment,
  materialDoesNotCompile,
  materialUnavailable,
  resourceCacheForEngine,
  type MaterialPreviewPresenter,
  type MaterialPreviewScene,
  type ViewportZoomDrive,
} from "@haptic/render";
import { prefersReducedMotion } from "@haptic/editor-kit";
import {
  classifyMaterialCost,
  createMaterialPreviewState,
  lowerMaterialDocument,
  materialCompileKeyFromLowering,
  materialGraphParameters,
  materializeMaterialInstance,
  materialDependencies,
  materialPreviewReducer,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  normalizeMaterialInstanceDocument,
  materialNodePreviewDocument,
  materialPreviewError,
  renderActionEnabled,
  resolveMaterialInstance,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialDomain,
  type MaterialFunctionDocument,
  type MaterialInstanceDocument,
  type MaterialLowerResult,
  type MaterialNodePreviewTarget,
  type MaterialPreviewState,
} from "@haptic/shader-graph";
import { DEFAULT_RENDER_EFFECTS, materialQualityLevel, mergeRenderingQualityOverrides, normalizeRenderingQuality, qualityPresetPatch, resolvePlayFrameCap, resolveRenderingQuality } from "@haptic/core";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
} from "./document-context";
import { usePlay } from "./play-context";
import { useMaterialRenderControl } from "./material-render-control-context";
import { useMaterialInstanceSources } from "./material-instance-sources";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { textureUploadSignature } from "../lib/texture-upload-signature";
import { watchBlockingEditorOverlay } from "../lib/viewport-render-gate";
import { STALL_ROW_WAIT_MS, waitUntil } from "../lib/wait-until";
import { useOptionalValidation } from "./validation-context";
import { useAssetGraphDiagnostics, type ShownGraphRow } from "../lib/document-diagnostics";
import { useGlobalParameterCatalog } from "../lib/global-parameter-catalog";
import { materialDocumentDiagnostics, registryTextureExists } from "../lib/material-diagnostics";
import { materialInstanceParameters, type HiddenMaterialParameter, type MaterialInstanceParameter } from "../lib/material-instance-rows";
import { useNodeSelection } from "../lib/node-selection";
import { useNodeFocus } from "../lib/use-node-focus";
import { useRenderSettings } from "../lib/device-render-settings";

/** How long Compile waits for the preview to build; a later result waits for the next compile. */
const PREVIEW_BUILD_WAIT_MS = 10_000;
/** The row for a build that outlasts the wait; the build's end, or an edit, clears it. */
const PREVIEW_STALLED: MaterialDiagnostic = {
  severity: "error", code: "material.compile.stalled",
  message: "The Material's shader took too long to compile. Simplify the Material, or reopen it.",
};
const NO_DIAGNOSTICS: readonly MaterialDiagnostic[] = [];
const FUNCTION_KINDS = ["material-function"] as const;

/**
 * Node types whose output follows the scene clock. Every other node is a pure
 * function of mesh, camera, screen and parameter inputs, which redraw through
 * gestures, resizes and edits.
 */
const TIME_DRIVEN_NODE_TYPES: ReadonlySet<string> = new Set(["input.time", "input.waterSurface", "input.waterWaves"]);

/** Trailing debounce: the last edit always compiles, unlike a rate limiter. */
const IDLE_DEBOUNCE_MS = 220;
export const MANUAL_RENDER_COOLDOWN_MS = 3_000;

export interface MaterialInstanceEditing {
  document: MaterialInstanceDocument;
  status: "loading" | "ready" | "error";
  error: string | null;
  rootGuid: string | null;
  domain: MaterialDomain | null;
  parameters: MaterialInstanceParameter[];
  hidden: HiddenMaterialParameter[];
}

export interface MaterialEditingValue {
  /** Material Function documents in the project, keyed by asset guid. */
  functions: Record<string, MaterialFunctionDocument>;
  /** Normalized Material document when editing a Material tab (shared by graph, preview and details panels). */
  normalizedDocument: MaterialDocument | null;
  /** Normalized Material Function document when editing a Material Function tab. */
  normalizedFunctionDocument: MaterialFunctionDocument | null;
  /** Domain of the previewed graph (a Material Instance previews its root's). */
  previewDomain: MaterialDomain | null;
  /**
   * The Material's graph lowered once for this provider (null without a graph), even while a node is
   * previewed. Panels read it instead of lowering the same document again on every edit.
   */
  lowering: MaterialLowerResult | null;
  /** Set only for Material Instance documents. */
  instance: MaterialInstanceEditing | null;
  previewState: MaterialPreviewState;
  /** Compiler Results: what validation finds, then the preview's compile. */
  /** The problems to show: a graph's once a compile has shown them, a Material Instance's as they are found. */
  diagnostics: ShownGraphRow[];
  /** What the preview's last build reported, shown or not. */
  compileDiagnostics: readonly MaterialDiagnostic[];
  /** Every selected node; Details shows the properties they share. */
  selectedNodeIds: readonly string[];
  /** The first selected node. */
  selectedNodeId: string | null;
  setSelectedNodeIds: (nodeIds: readonly string[]) => void;
  setSelectedNodeId: (nodeId: string | null) => void;
  focusedNodeId: string | null;
  /** Changes on every `focusNode`, so the canvas frames the node again. */
  focusRequest: number;
  /** Frames a node on the canvas and selects it. */
  focusNode: (nodeId: string) => void;
  requestRender: () => void;
  attachPreviewCanvas: (canvas: HTMLCanvasElement | null) => void;
  /** Whether the Preview window is on screen; while it is not, the preview requests no frames. */
  setPreviewShown: (shown: boolean) => void;
  /** The preview's zoom drive for **Viewport Zoom Buttons**; stable, read at each press. */
  previewZoomDrive: () => ViewportZoomDrive | undefined;
  frameBudgetMs: number;
  /** The node output the preview shows instead of the Material's output; null shows the output. */
  previewNode: MaterialNodePreviewTarget | null;
  setPreviewNode: (target: MaterialNodePreviewTarget | null) => void;
}

const MaterialEditingContext = createContext<MaterialEditingValue | null>(null);

export function useMaterialEditing(): MaterialEditingValue {
  const value = useContext(MaterialEditingContext);
  if (!value) {
    throw new Error("useMaterialEditing must be used inside MaterialEditingProvider");
  }
  return value;
}

/**
 * Owns the Material preview for one document tab.
 *
 * The preview Scene lives on the app-lifetime Engine but presents through an
 * RTT + 2D blit — never `registerView` or default-framebuffer `scene.render()`,
 * which would overwrite the Scene viewport and Play overlay. Compilation is
 * generation safe: an edit during a compile is never dropped, and a stale
 * result never replaces a newer one.
 */
export function MaterialEditingProvider({
  documentId,
  active = true,
  children,
}: {
  documentId: string;
  active?: boolean;
  children: ReactNode;
}) {
  const { readAssetChunk } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { projectDocument } = useProjectState();
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const play = usePlay();
  const { register: registerRenderControl } = useMaterialRenderControl();
  const doc = useOpenDocument(documentId);
  const isFunctionDocument = doc?.ref.kind === "material-function";
  const isInstanceDocument = doc?.ref.kind === "material-instance";

  const [previewState, dispatch] = useReducer(
    materialPreviewReducer,
    undefined,
    createMaterialPreviewState,
  );
  /** What the preview's last build reported; null before the first one ends. */
  const [buildDiagnostics, setCompileDiagnostics] = useState<MaterialDiagnostic[] | null>(null);
  const compileDiagnostics = buildDiagnostics ?? NO_DIAGNOSTICS;
  const { selectedNodeIds, selectedNodeId, setSelectedNodeIds, setSelectedNodeId } = useNodeSelection();
  const { focusedNodeId, focusRequest, requestFocus: focusNode } = useNodeFocus();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewShown, setPreviewShown] = useState(true);
  const gesturesRef = useRef<ReturnType<typeof attachMaterialPreviewGestures> | null>(null);
  const previewZoomDrive = useCallback(() => gesturesRef.current?.zoomDrive, []);
  const [sharedEngine, setSharedEngine] = useState<AbstractEngine | null>(null);
  const [renderCoolingDown, setRenderCoolingDown] = useState(false);

  const hostRef = useRef<MaterialPreviewScene | null>(null);
  const presenterRef = useRef<MaterialPreviewPresenter | null>(null);
  const libraryRef = useRef<MaterialLibrary | null>(null);
  const functionsRef = useRef<Record<string, MaterialFunctionDocument>>({});
  const textureBytesRef = useRef<ReadonlyMap<string, Uint8Array | Blob>>(new Map());
  const engineRef = useRef<AbstractEngine | null>(null);
  const generationRef = useRef(0);
  const manualRenderPendingRef = useRef(false);
  const renderCooldownTimerRef = useRef<number | null>(null);
  const [previewSceneEpoch, setPreviewSceneEpoch] = useState(0);
  const frozen = !active || play.playing;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  /** A change the preview Scene cannot report itself; a frozen preview redraws once when it thaws. */
  const redraw = useCallback(() => {
    if (!frozenRef.current) presenterRef.current?.present({ force: true });
  }, []);
  const finishManualRender = useCallback(() => {
    if (!manualRenderPendingRef.current) return;
    manualRenderPendingRef.current = false;
    setRenderCoolingDown(true);
    if (renderCooldownTimerRef.current !== null) {
      window.clearTimeout(renderCooldownTimerRef.current);
    }
    renderCooldownTimerRef.current = window.setTimeout(() => {
      renderCooldownTimerRef.current = null;
      setRenderCoolingDown(false);
    }, MANUAL_RENDER_COOLDOWN_MS);
  }, []);

  // A cap that follows the display (0) budgets a 60 Hz frame, the display rate Haptic plans for.
  const { frameCap } = resolvePlayFrameCap(projectDocument?.settings.playFrameCap);
  const frameBudgetMs = 1000 / (frameCap > 0 ? frameCap : 60);

  // Keyed on `content`, not on the open-document entry: the store can replace
  // a document's content while keeping the entry identity, and memoizing on
  // the entry would leave the preview compiling a stale graph.
  const content = doc?.content;
  const hasContent = content != null;
  const instanceDocument = useMemo<MaterialInstanceDocument | null>(
    () => isInstanceDocument && content != null ? normalizeMaterialInstanceDocument(content ?? {}) : null,
    [content, isInstanceDocument],
  );
  const instanceSources = useMaterialInstanceSources(documentId, instanceDocument?.parentGuid ?? null);
  const instanceResolution = useMemo(() => {
    if (!instanceDocument || !instanceSources) return null;
    return resolveMaterialInstance(documentId, (guid) =>
      guid === documentId ? { kind: "instance", document: instanceDocument } : instanceSources.get(guid) ?? null);
  }, [documentId, instanceDocument, instanceSources]);
  // An instance compiles its root graph at the choices it makes of its Static Switch Parameters. Its other overrides, own
  // and inherited, are uniform writes on that material, so value edits never recompile.
  const sourceDocument = useMemo<MaterialDocument | null>(() => {
    if (isFunctionDocument || content == null) return null;
    if (isInstanceDocument) {
      if (!instanceResolution?.ok) return null;
      const { root, rootGuid, overrides } = instanceResolution;
      const choices = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value.kind === "staticSwitch"));
      return materializeMaterialInstance(root, rootGuid, choices, { name: root.name, preview: instanceDocument!.preview });
    }
    return normalizeMaterialDocument(content ?? {});
  }, [content, instanceDocument, instanceResolution, isFunctionDocument, isInstanceDocument]);
  const instanceOverrides = instanceResolution?.ok ? instanceResolution.overrides : null;

  const functionAssetsRef = useRef<IndexedAsset[]>([]);
  const functionAssets = useMemo(() => {
    void registryEpoch; // Registry contents mutate without replacing its instance.
    const next = (assetRegistry?.list() ?? []).filter(
      (asset) => asset.header.type === "MaterialFunction",
    );
    const previous = functionAssetsRef.current;
    if (
      previous.length === next.length &&
      next.every((asset, index) => asset === previous[index])
    ) {
      return previous;
    }
    functionAssetsRef.current = next;
    return next;
  }, [assetRegistry, registryEpoch]);
  const openFunctionDocuments = useOpenDocumentsOfKinds(FUNCTION_KINDS);
  const functionDocumentsRef = useRef<ReadonlyArray<readonly [string, unknown]>>([]);
  const functionDocuments = useMemo(() => {
    const next = openFunctionDocuments.filter((entry) => entry.content).map((entry) => [entry.ref.path, entry.content] as const);
    const previous = functionDocumentsRef.current;
    if (previous.length === next.length && next.every(([path, content], index) =>
      previous[index]![0] === path && previous[index]![1] === content)) return previous;
    functionDocumentsRef.current = next;
    return next;
  }, [openFunctionDocuments]);
  const normalizedFunctionDocument = useMemo<MaterialFunctionDocument | null>(
    () => (isFunctionDocument && content != null ? normalizeMaterialFunctionDocument(content) : null),
    [content, isFunctionDocument],
  );
  const functionRoot = normalizedFunctionDocument ?? sourceDocument;
  const functionRootsKey = JSON.stringify(functionRoot ? materialDependencies(functionRoot).functions : []);
  const [savedFunctions, setSavedFunctions] = useState<Record<string, MaterialFunctionDocument>>({});
  const [loadedFunctions, setLoadedFunctions] = useState<{ assets: typeof functionAssets; roots: string } | null>(null);
  const functionsReady = functionRootsKey === "[]" ||
    (loadedFunctions?.assets === functionAssets && loadedFunctions.roots === functionRootsKey);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, MaterialFunctionDocument> = {};
      const visited = new Set<string>();
      const pending = JSON.parse(functionRootsKey) as string[];
      while (pending.length && !cancelled) {
        const guid = pending.pop()!;
        if (visited.has(guid)) continue;
        visited.add(guid);
        const asset = functionAssets.find((entry) => entry.header.guid === guid);
        if (!asset) continue;
        try {
          let functionContent = functionDocuments.find(([path]) => path === asset.path)?.[1];
          if (!functionContent) {
            const bytes = await readAssetChunk?.(asset.path, "document", { ownerDocumentId: documentId });
            functionContent = bytes?.length ? JSON.parse(new TextDecoder().decode(bytes)) : asset.header.payload;
          }
          if (functionContent && typeof functionContent === "object" && Array.isArray((functionContent as Record<string, unknown>).nodes)) {
            const fn = normalizeMaterialFunctionDocument(functionContent);
            next[guid] = fn;
            pending.push(...materialDependencies(fn).functions);
          }
        } catch {
          // An unavailable function is diagnosed by graph validation.
        }
      }
      if (!cancelled) { setSavedFunctions(next); setLoadedFunctions({ assets: functionAssets, roots: functionRootsKey }); }
    })();
    return () => { cancelled = true; };
  }, [documentId, functionAssets, functionDocuments, functionRootsKey, readAssetChunk]);
  const functions = savedFunctions;
  functionsRef.current = functions;
  engineRef.current = sharedEngine;

  // **Preview Node**: while set, the preview compiles the node's output alone (`materialNodePreviewDocument`).
  // It is tab state, never saved or undone; a node or output that is gone clears it.
  const [previewNode, setPreviewNode] = useState<MaterialNodePreviewTarget | null>(null);
  const previewedDocument = useMemo(
    () => previewNode && sourceDocument && !isInstanceDocument ? materialNodePreviewDocument(sourceDocument, previewNode, { functions }) : null,
    [functions, isInstanceDocument, previewNode, sourceDocument],
  );
  useEffect(() => {
    // Until the Material Functions load, a call's outputs are unknown, not gone.
    if (previewNode && !previewedDocument && functionsReady) setPreviewNode(null);
  }, [functionsReady, previewNode, previewedDocument]);
  const document = previewedDocument ?? sourceDocument;
  const drawsOnLayer = document?.domain === "ui";
  // A Scene Layer draws over the finished frame, so the project's scene effects never reach its elements, and it always
  // draws at full quality.
  const previewSettings = useMemo(() => drawsOnLayer
    ? { ...renderSettings, effects: DEFAULT_RENDER_EFFECTS, quality: normalizeRenderingQuality(mergeRenderingQualityOverrides(renderSettings?.quality ?? {}, qualityPresetPatch("ultra", "textures"))) }
    : renderSettings ?? {}, [drawsOnLayer, renderSettings]);
  useEffect(() => {
    const host = hostRef.current;
    if (host) {
      setSceneRenderSettings(host.scene, previewSettings);
      if (!frozen) presenterRef.current?.present({ force: true });
    }
  }, [previewSettings, previewSceneEpoch, frozen]);
  // The level the preview's library compiles at (`sceneMaterialQuality`): a change of it compiles a Quality Switch anew.
  const quality = useMemo(() => materialQualityLevel(resolveRenderingQuality(previewSettings)), [previewSettings]);

  useEffect(() => {
    setSharedEngine(hasContent ? play?.ensureSharedEngine() ?? null : null);
  }, [play, hasContent]);

  /** Draws `material` as the previewed Material: on the mesh, or on its Domain's own stage. */
  const showMaterial = useCallback((host: MaterialPreviewScene, domain: MaterialDomain, material: NodeMaterial) => {
    host.applyParticleMaterial?.(domain === "particle" ? material : null);
    host.applyPostProcess(null);
    host.applyMaterial(domain === "particle" ? null : material);
  }, []);
  /** Shows the checkerboard the game draws while this Material does not compile (a Post-Process one is skipped there). */
  const drawFallback = useCallback(() => {
    const host = hostRef.current;
    const fallback = host && document ? libraryRef.current?.fallbackFor(host.scene, documentId, document.domain) : null;
    if (!host || !document || !fallback) return;
    showMaterial(host, document.domain, fallback);
    redraw();
  }, [document, documentId, redraw, showMaterial]);
  const drawFallbackRef = useRef(drawFallback);
  drawFallbackRef.current = drawFallback;

  useEffect(() => {
    if (libraryRef.current) return;
    libraryRef.current = new MaterialLibrary({
      textureIdentity: (guid) => { const source = textureBytesRef.current.get(guid); return source instanceof Blob ? `${installedAssetIdentity(source)}${engineRef.current ? textureSamplerIdentity(engineRef.current, guid) : ""}` : undefined; },
      particlePreview: true,
      functions: () => functionsRef.current,
      acquireTexture: (guid, _scene, filter) => {
        const bytes = textureBytesRef.current.get(guid);
        const engine = engineRef.current;
        return bytes && engine ? acquireMaterialTexture(resourceCacheForEngine(engine), guid, engine, bytes, materialTextureSampling(filter)) : null;
      },
      // A program the Engine cannot link is first created when the preview draws, after `ready` accepted the build, so
      // `compile` never sees it. The library has already retired the generation. The result for that compile is
      // dropped by the reducer (it is not newer than the ready one), so the failure is reported as the program's.
      onTextureError: (diagnostic) => {
        if (diagnostic.code !== "material.compile.failed") return;
        setCompileDiagnostics((current) => current?.some((entry) => entry.code === diagnostic.code && entry.message === diagnostic.message) ? current : [...current ?? [], diagnostic]);
        dispatch({ type: "programError", error: diagnostic.message });
        drawFallbackRef.current();
      },
    });
  }, []);

  // One preview Scene per tab, presented to a 2D canvas via RTT.
  useEffect(() => {
    if (!sharedEngine || !canvas) return;
    let host: MaterialPreviewScene | null = null;
    let presenter: MaterialPreviewPresenter | null = null;
    let gestures: { dispose: () => void } | null = null;
    const overlay = watchBlockingEditorOverlay();
    try {
      host = createMaterialPreviewScene(sharedEngine, {
        mesh: document?.preview.mesh ?? "cube",
      });
      installPreviewEnvironment(host.scene);
      presenter = createEditorPreviewPresenter(host, canvas, {
        suspended: overlay.isOpen,
        onError: (message) => {
          dispatch({ type: "previewError", error: message });
          if (message) {
            console.warn(`[render] Material preview presentation failed: ${message}`);
          }
        },
      });
      presenter.setFrozen(frozen);
      gestures = gesturesRef.current = attachMaterialPreviewGestures(canvas, host.camera, {
        zoomInstant: prefersReducedMotion,
        onChange: () => presenter?.present({ force: true }),
      });
    } catch {
      overlay.dispose();
      gestures?.dispose();
      presenter?.dispose();
      host?.dispose();
      return;
    }
    hostRef.current = host;
    presenterRef.current = presenter;
    setPreviewSceneEpoch((current) => current + 1);
    return () => {
      overlay.dispose();
      gestures?.dispose();
      presenter?.dispose();
      if (host) libraryRef.current?.releaseScene(host.scene);
      host?.dispose();
      hostRef.current = null;
      presenterRef.current = null;
      dispatch({ type: "dispose" });
    };
    // Mesh choice is applied in the effect below; freeze is pushed separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, sharedEngine]);

  // A hidden Preview window only stops the frame loop: unlike `frozen` it keeps Render enabled, and its forced
  // frame waits for the canvas to be shown again. The presenter keeps drawing every interval (no static
  // settle), so the first frame after a restart draws a fresh picture.
  useEffect(() => {
    presenterRef.current?.setFrozen(frozen);
    if (frozen || !previewShown) return;
    const presenter = presenterRef.current;
    if (!presenter) return;
    presenter.present({ force: true });
    let frame = 0;
    const tick = () => {
      presenter.present();
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [frozen, previewShown, canvas, sharedEngine]);

  // Keep the preview primitive in step with the document.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !document || document.domain === "particle") return;
    const mesh = document.preview.mesh;
    const guid = document.preview.customMeshGuid;
    let cancelled = false;
    void (async () => {
      let bytes: Uint8Array | null = null, importScale: number | undefined;
      if (mesh === "custom" && guid) {
        const asset = assetRegistry?.getByGuid(guid);
        if (asset && readAssetChunk) {
          importScale = normalizeModelPayload(asset.header.payload).importScale;
          bytes = await readAssetChunk(asset.path, "source", { ownerDocumentId: documentId });
        }
      }
      if (cancelled) return;
      await host.setMesh(mesh, bytes, importScale);
      redraw();
    })();
    return () => {
      cancelled = true;
    };
  }, [
    assetRegistry,
    canvas,
    documentId,
    document?.preview.customMeshGuid,
    document?.preview.mesh,
    readAssetChunk,
    redraw,
  ]);

  // One lowering per document and function set feeds the cost class, texture
  // keys and an instance's root parameters.
  const lowering = useMemo(
    () => (document ? lowerMaterialDocument(document, { functions, quality }) : null),
    [document, functions, quality],
  );
  // While a node is previewed, panels still describe the Material itself.
  const materialLowering = useMemo(
    () => (previewedDocument && sourceDocument ? lowerMaterialDocument(sourceDocument, { functions, quality }) : lowering),
    [functions, lowering, previewedDocument, quality, sourceDocument],
  );

  // Static previews redraw only on change. A Particle or Text preview animates itself, and a
  // graph that failed to lower has no frame to judge, so those keep presenting.
  const animates = useMemo(
    () =>
      !lowering?.ok ||
      lowering.plan.domain === "particle" ||
      lowering.plan.domain === "text" ||
      lowering.plan.operations.some((operation) => TIME_DRIVEN_NODE_TYPES.has(operation.nodeType)),
    [lowering],
  );
  useEffect(() => {
    presenterRef.current?.setStaticContent(!animates);
  }, [animates, previewSceneEpoch]);

  const costClass = useMemo(() => {
    if (!document || !lowering) return "cheap" as const;
    if (!lowering.ok) return "expensive" as const;
    return classifyMaterialCost(lowering.plan.cost, {
      frameBudgetMs,
      domain: document.domain,
      observedCompileMs: previewState.compileSamplesMs,
    });
    // `compileSamplesMs` deliberately participates: measured timings refine
    // the policy as the session goes on.
  }, [document, frameBudgetMs, lowering, previewState.compileSamplesMs]);

  const compileKey = useMemo(() => {
    if (!document || !lowering) return null;
    return materialCompileKeyFromLowering(document, lowering);
  }, [document, lowering]);

  const costClassRef = useRef(costClass);
  costClassRef.current = costClass;
  const invalidatePreview = useCallback(() => {
    generationRef.current += 1;
    const host = hostRef.current;
    if (host) libraryRef.current?.cancelPending(host.scene, documentId);
    dispatch({ type: "edit", cost: costClassRef.current });
    // A cold dependency completing is part of the requested Render. Keep that
    // request queued even when this graph is too expensive for auto-preview.
    if (manualRenderPendingRef.current) dispatch({ type: "render" });
  }, [documentId]);

  const textureGuidsKey = useMemo(() => {
    if (!lowering?.ok) return "";
    const overrideTextures = Object.values(instanceOverrides ?? {}).flatMap((value) =>
      value.kind === "texture" && value.textureAssetGuid ? [value.textureAssetGuid] : []);
    return [...new Set([...lowering.plan.dependencies.textures, ...overrideTextures])].sort().join(",");
  }, [instanceOverrides, lowering]);
  const textureSourcesKey = useMemo(() => {
    void registryEpoch;
    return JSON.stringify((textureGuidsKey ? textureGuidsKey.split(",") : []).map((guid) => {
      const asset = assetRegistry?.getByGuid(guid);
      return asset ? [guid, asset.path, asset.header.type, textureUploadSignature(asset.header)] : [guid, "missing"];
    }));
  }, [assetRegistry, registryEpoch, textureGuidsKey]);
  const [loadedTextureSourcesKey, setLoadedTextureSourcesKey] = useState("");
  const texturesReady =
    textureGuidsKey === "" || textureSourcesKey === loadedTextureSourcesKey;

  useEffect(() => {
    const guids = textureGuidsKey === "" ? [] : textureGuidsKey.split(",");
    if (guids.length === 0) {
      textureBytesRef.current = new Map();
      setLoadedTextureSourcesKey("");
      return;
    }
    let cancelled = false;
    setLoadedTextureSourcesKey("");
    void (async () => {
      const next = new Map<string, Uint8Array>();
      for (const guid of guids) {
        const asset = assetRegistry?.getByGuid(guid);
        if (!asset) continue;
        if (asset.header.type === "RenderTargetTexture") {
          // This preview has no scene capture; RTT samples use opaque black.
          next.set(guid, encodeRgbaPng(1, 1, new Uint8Array([0, 0, 0, 255])));
          continue;
        }
        if (!readAssetChunk) continue;
        const pixels = await readAssetChunk(asset.path, "pixels", { ownerDocumentId: documentId });
        if (pixels && pixels.byteLength > 0) {
          next.set(guid, pixels);
          continue;
        }
        const source = await readAssetChunk(asset.path, "source", { ownerDocumentId: documentId });
        if (source && source.byteLength > 0) next.set(guid, source);
      }
      if (cancelled) return;
      textureBytesRef.current = installTextureBytes(next) ?? new Map();
      libraryRef.current?.markDirty();
      setLoadedTextureSourcesKey(textureSourcesKey);
      invalidatePreview();
    })();
    return () => {
      cancelled = true;
    };
  }, [assetRegistry, documentId, invalidatePreview, readAssetChunk, textureGuidsKey, textureSourcesKey]);

  const rootLowering = isInstanceDocument ? lowering : null;
  const rootParameters = useMemo(
    () => rootLowering?.ok && sourceDocument ? materialGraphParameters(sourceDocument, functions) : null,
    [functions, rootLowering, sourceDocument],
  );
  // Until the root's Material Functions load, a failed lowering is not final.
  const rootLoweringError = functionsReady && rootLowering && !rootLowering.ok
    ? rootLowering.diagnostics.find((row) => row.severity === "error")?.message ?? "The parent Material does not compile."
    : null;

  /** Push the merged overrides as uniform/texture writes; unset names return to the root default. */
  const applyInstanceParameters = useCallback(() => {
    const host = hostRef.current;
    const library = libraryRef.current;
    if (!host || !library || !rootParameters || !instanceOverrides) return;
    for (const [name, fallback] of Object.entries(rootParameters.values)) {
      const value = instanceOverrides[name];
      const override = value?.kind === fallback.kind ? value : null;
      if (override) library.setParameter(host.scene, documentId, name, override);
      else library.resetParameter(host.scene, documentId, name);
      // A previewed post-process pass owns its own graph instance.
      host.setPostProcessParameter(name, override);
    }
  }, [documentId, instanceOverrides, rootParameters]);
  const applyInstanceParametersRef = useRef(applyInstanceParameters);
  applyInstanceParametersRef.current = applyInstanceParameters;
  useEffect(() => {
    if (!texturesReady) return;
    applyInstanceParameters();
    // Uniform writes change the image without touching the Scene.
    if (instanceOverrides) redraw();
  }, [applyInstanceParameters, instanceOverrides, previewState.readyGeneration, redraw, texturesReady]);

  useEffect(() => {
    const restored = sharedEngine?.onContextRestoredObservable;
    if (!restored?.add) return;
    const observer = restored.add(() => {
      libraryRef.current?.invalidate();
      if (!compileKey) return;
      invalidatePreview();
      presenterRef.current?.present({ force: true });
    });
    return () => {
      restored.remove(observer);
    };
  }, [compileKey, invalidatePreview, sharedEngine]);

  useEffect(() => {
    if (!compileKey) return;
    invalidatePreview();
  }, [compileKey, invalidatePreview, previewSceneEpoch]);

  // Starting, moving or stopping a node preview asks for one compile, as Render does, however expensive the graph.
  // It runs after the edit above, so what it queues is the new target.
  const requestedPreviewNodeRef = useRef(previewNode);
  useEffect(() => {
    if (requestedPreviewNodeRef.current === previewNode) return;
    requestedPreviewNodeRef.current = previewNode;
    manualRenderPendingRef.current = true;
    dispatch({ type: "render" });
  }, [previewNode]);

  useEffect(() => {
    hostRef.current?.applyParticleMaterial?.(null);
    hostRef.current?.applyPostProcess(null);
    redraw();
  }, [document?.domain, redraw]);

  // Trailing debounce so the final edit still compiles.
  useEffect(() => {
    if (previewState.status !== "dirty") return;
    const timer = window.setTimeout(() => dispatch({ type: "idle" }), IDLE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [previewState.status, previewState.generation]);

  const compile = useCallback(
    async (generation: number) => {
      const host = hostRef.current;
      const library = libraryRef.current;
      if (!host || !library || !document) return;
      dispatch({ type: "compileStart", generation });
      const started = performance.now();
      const editGeneration = generationRef.current;
      const previous = library.materialFor(host.scene, documentId);
      const result = library.acquire(host.scene, documentId, document);
      if (previous && !materialUnavailable(result)) library.release(host.scene, documentId);
      const errors = materialUnavailable(result) ? result.diagnostics : await result.ready;
      if (hostRef.current !== host || generationRef.current !== editGeneration) return;
      const durationMs = performance.now() - started;
      if (materialUnavailable(result) || errors.length) {
        setCompileDiagnostics([...errors]);
        dispatch({
          type: "result",
          generation,
          ok: false,
          durationMs,
          error: errors[0]?.message,
        });
        if (materialDoesNotCompile(errors)) drawFallback();
        finishManualRender();
        return;
      }
      setCompileDiagnostics([]);
      if (document.domain === "postProcess") {
        host.applyParticleMaterial?.(null);
        host.applyMaterial(null);
        host.applyPostProcess({ library, materialGuid: documentId, document });
      } else {
        showMaterial(host, document.domain, result.material);
      }
      applyInstanceParametersRef.current();
      dispatch({ type: "result", generation, ok: true, durationMs });
      redraw();
      finishManualRender();
    },
    [document, documentId, drawFallback, finishManualRender, redraw, showMaterial],
  );

  // Compile whatever the state machine queued, after Texture bytes are ready.
  useEffect(() => {
    if (previewState.status !== "queued") return;
    if (!texturesReady) return;
    if (!functionsReady) return;
    if (!hostRef.current) return;
    const generation = previewState.queuedGeneration ?? previewState.generation;
    // Yield so the pointer/keyboard event that queued this can finish first.
    const handle = window.setTimeout(() => compile(generation), 0);
    return () => window.clearTimeout(handle);
  }, [
    compile,
    previewSceneEpoch,
    previewState.generation,
    previewState.queuedGeneration,
    previewState.status,
    texturesReady,
    functionsReady,
  ]);

  useEffect(() => {
    return () => {
      if (renderCooldownTimerRef.current !== null) {
        window.clearTimeout(renderCooldownTimerRef.current);
      }
      libraryRef.current?.dispose();
      libraryRef.current = null;
    };
  }, []);

  const renderDisabled =
    frozen ||
    isFunctionDocument ||
    !document ||
    !canvas ||
    !sharedEngine ||
    renderCoolingDown ||
    !renderActionEnabled(previewState);
  const requestRender = useCallback(() => {
    if (renderDisabled) return;
    manualRenderPendingRef.current = true;
    dispatch({ type: "render" });
  }, [renderDisabled]);

  useEffect(() => {
    if (!active || isFunctionDocument) return;
    return registerRenderControl(documentId, {
      disabled: renderDisabled,
      requestRender,
      feedback: {
        status: !renderActionEnabled(previewState) ? "pending"
          : materialPreviewError(previewState) ? "error"
            : renderCoolingDown && previewState.status === "ready" ? "success" : "idle",
        message: renderActionEnabled(previewState) ? materialPreviewError(previewState) ?? undefined : undefined,
      },
    });
  }, [
    active,
    documentId,
    isFunctionDocument,
    registerRenderControl,
    renderDisabled,
    previewState,
    renderCoolingDown,
    requestRender,
  ]);

  const instance = useMemo<MaterialInstanceEditing | null>(() => {
    if (!instanceDocument) return null;
    const parentOverrides = instanceSources && instanceDocument.parentGuid
      ? resolveMaterialInstance(instanceDocument.parentGuid, (guid) => instanceSources.get(guid) ?? null)
      : null;
    const inherited = parentOverrides?.ok ? parentOverrides.overrides : {};
    return {
      document: instanceDocument,
      status: !instanceDocument.parentGuid || instanceResolution?.ok === false || rootLoweringError ? "error"
        : instanceResolution?.ok && rootParameters ? "ready" : "loading",
      error: !instanceDocument.parentGuid ? "Choose a parent Material to edit its parameters."
        : instanceResolution?.ok === false ? instanceResolution.message : rootLoweringError,
      rootGuid: instanceResolution?.ok ? instanceResolution.rootGuid : null,
      domain: document?.domain ?? null,
      ...(instanceResolution?.ok && rootParameters ? materialInstanceParameters(instanceResolution.root, rootParameters, inherited) : { parameters: [], hidden: [] }),
    };
  }, [document?.domain, instanceDocument, instanceResolution, instanceSources, rootLoweringError, rootParameters]);

  const textureExists = useMemo(() => registryTextureExists(assetRegistry), [assetRegistry]);
  const globalParameters = useGlobalParameterCatalog();
  const validationDiagnostics = useMemo(
    () => materialDocumentDiagnostics({ material: sourceDocument, materialFunction: normalizedFunctionDocument, instance }, { functions, textureExists, globalParameters, functionGuid: documentId }),
    [documentId, functions, globalParameters, instance, normalizedFunctionDocument, sourceDocument, textureExists],
  );
  /** The preview has built the Material as it is now, so what the build reported holds. */
  const previewBuilt = previewState.status === "ready" || previewState.status === "error";
  /** The generation whose build Compile stopped waiting for. */
  const [stalledGeneration, setStalledGeneration] = useState<number | null>(null);
  const stalled = stalledGeneration === previewState.generation;
  // A build of a graph the checks refuse reports the same problems again.
  const previewRows = useMemo(() => {
    if (!previewBuilt) return stalled ? [PREVIEW_STALLED] : null;
    return buildDiagnostics?.filter((row) => !validationDiagnostics.some((found) =>
      found.code === row.code && found.nodeId === row.nodeId && found.pinId === row.pinId && found.message === row.message)) ?? null;
  }, [buildDiagnostics, previewBuilt, stalled, validationDiagnostics]);
  const diagnostics = useAssetGraphDiagnostics({
    documentId, kind: isFunctionDocument ? "material-function" : isInstanceDocument ? "material-instance" : "material", path: doc?.ref.path,
    // A function still being read would count as missing.
    rows: functionsReady ? validationDiagnostics : null, previewRows, live: !isInstanceDocument, focusNode,
  });

  // Compile builds a stale preview first, as Render does: only the build finds a Custom GLSL node's or a link error.
  const previewBuildable = !frozen && canvas !== null && sharedEngine !== null && lowering?.ok === true;
  const previewBuildRef = useRef({ state: previewState, buildable: false, errors: 0 });
  previewBuildRef.current = {
    state: previewState,
    buildable: previewBuildable,
    errors: previewRows?.filter((row) => row.severity === "error").length ?? 0,
  };
  const registerPreviewBuild = useOptionalValidation()?.registerPreviewBuild;
  useEffect(() => {
    if (isFunctionDocument || isInstanceDocument) return;
    return registerPreviewBuild?.(documentId, async () => {
      if (previewBuildRef.current.buildable) {
        if (previewBuildRef.current.state.status === "dirty") {
          manualRenderPendingRef.current = true;
          dispatch({ type: "render" });
        }
        if (!await waitUntil(() => ["clean", "ready", "error"].includes(previewBuildRef.current.state.status), PREVIEW_BUILD_WAIT_MS)) {
          setStalledGeneration(previewBuildRef.current.state.generation);
          await waitUntil(() => previewBuildRef.current.errors > 0, STALL_ROW_WAIT_MS);
        }
      }
      return previewBuildRef.current.errors;
    });
  }, [documentId, isFunctionDocument, isInstanceDocument, registerPreviewBuild]);
  // Saved or not, a Material whose preview has not drawn it as it is now has something left for Compile to find.
  const setPreviewStale = useOptionalValidation()?.setPreviewStale;
  const previewStale = !isFunctionDocument && !isInstanceDocument && previewBuildable && previewState.status === "dirty";
  useEffect(() => {
    if (!previewStale) return;
    setPreviewStale?.(documentId, true);
    return () => setPreviewStale?.(documentId, false);
  }, [documentId, previewStale, setPreviewStale]);

  const value = useMemo<MaterialEditingValue>(
    () => ({
      functions,
      normalizedDocument: !isInstanceDocument ? sourceDocument : null,
      normalizedFunctionDocument,
      previewDomain: document?.domain ?? null,
      lowering: materialLowering,
      instance,
      previewState,
      diagnostics,
      compileDiagnostics,
      selectedNodeIds,
      selectedNodeId,
      setSelectedNodeIds,
      setSelectedNodeId,
      focusedNodeId,
      focusRequest,
      focusNode,
      requestRender,
      attachPreviewCanvas: setCanvas,
      setPreviewShown,
      previewZoomDrive,
      frameBudgetMs,
      previewNode: previewedDocument ? previewNode : null,
      setPreviewNode,
    }),
    [
      compileDiagnostics,
      diagnostics,
      document?.domain,
      focusNode,
      focusRequest,
      focusedNodeId,
      frameBudgetMs,
      functions,
      instance,
      isInstanceDocument,
      materialLowering,
      normalizedFunctionDocument,
      previewNode,
      previewState,
      previewZoomDrive,
      previewedDocument,
      requestRender,
      selectedNodeId,
      selectedNodeIds,
      setSelectedNodeId,
      setSelectedNodeIds,
      sourceDocument,
    ],
  );

  return (
    <MaterialEditingContext.Provider value={value}>
      {children}
    </MaterialEditingContext.Provider>
  );
}
