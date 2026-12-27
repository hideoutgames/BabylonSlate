import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { IDockviewPanelProps } from "dockview-react";
import { AssetPicker, PanelFrame, PropertyGrid, assetRowIdentity, humanizePropertyLabel, prefersReducedMotion, useAssetCreate, useAssetOpen, type PropertyRow } from "@haptic/editor-kit";
import { ViewportZoomControls } from "../components/viewport-zoom-controls";
import {
  createDefaultWaterDefinition, normalizeWaterBody, normalizeWaterDefinition, resolveWaterStyling, UNITS_PER_METRE, WATER_STYLES, waterStylingValues, type RenderSettings, type WaterDefinition,
} from "@haptic/core";
import {
  attachMaterialPreviewGestures, builtInWaterMaterial,
  createParticlePreviewScene, createWaterMesh, setSceneRenderSettings, setSceneWaterTime, updateWaterMeshDefinition,
  MaterialLibrary, installTextureBytes, acquireMaterialTexture, materialTextureSampling, resourceCacheForEngine, type RenderShadingSettings,
} from "@haptic/render";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useOptionalPlay } from "../context/play-context";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import {
  isMaterialAssetType,
  materialDomainsFromAssets,
  materialPickerEntries,
  materialSlotRowState,
  materialSlotTakes,
} from "../lib/material-asset-filters";
import { materialClosureRevision } from "../lib/material-closure-revision";
import { MATERIAL_DOCUMENT_KINDS, useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { editorQuiet, subscribeEditorQuiet } from "../lib/editor-quiet";
import { useRenderSettings } from "../lib/device-render-settings";
import { WORLD_LENGTH_ROW } from "../lib/component-property-row-helpers";

/** Open tabs whose unsaved content a Custom Material's library load reads. */
const MATERIAL_CLOSURE_KINDS = ["material", "material-instance", "material-function"] as const;

/** Lengths are world units (centimetres); their ranges are written in metres. */
const M = UNITS_PER_METRE;

type NumberKey = { [K in keyof WaterDefinition]: WaterDefinition[K] extends number ? K : never }[keyof WaterDefinition];
type NumberControl = readonly [key: NumberKey, min: number, max: number];
/** Numeric rows in Details order: look (then Object Reflections), waves, then surface detail. */
const lookControls = [
  ["opacity", 0, 1], ["roughness", 0.02, 1], ["reflectionStrength", 0, 2], ["refraction", 0, 1], ["caustics", 0, 1],
  ["colorVariation", 0, 1],
  ["depthColorDistance", 0.01 * M, 1000 * M],
] as const satisfies readonly NumberControl[];
/** A wind sea and a swell: lengths and heights are independent, so a sea of any size takes any height. */
const waveControls = [
  ["waveHeight", 0, 20 * M], ["waveLength", 0.1 * M, 2000 * M], ["waveDirection", -360, 360], ["waveSpread", 0, 1],
  ["swellHeight", 0, 20 * M], ["swellLength", 0.5 * M, 2000 * M], ["swellDirection", -360, 360],
  ["waveSpeed", 0, 20], ["steepness", 0, 1], ["peakSharpness", 1, 7], ["waveSeed", 0, 65535], ["detailWaves", 0, 1],
] as const satisfies readonly NumberControl[];
const surfaceControls = [
  ["foamAmount", 0, 1], ["foamWidth", 0, 20 * M], ["crestFoam", 0, 1], ["surfaceFoam", 0, 1],
  ["contactFoamWidth", 0, 8 * M], ["subsurface", 0, 2], ["density", 1, 20000],
] as const satisfies readonly NumberControl[];
const LENGTH_CONTROLS: ReadonlySet<NumberKey> = new Set<NumberKey>([
  "depthColorDistance", "waveHeight", "waveLength", "swellHeight", "swellLength", "foamWidth", "contactFoamWidth",
]);
const descriptions: Partial<Record<NumberKey, string>> = {
  opacity: "Maximum opacity of deep water. Shallow water near banks stays clearer.",
  roughness: "How far the sun glint and sky reflection spread.",
  reflectionStrength: "Strength of the sky reflection.",
  depthColorDistance: "Depth of water that absorbs most light. Smaller values look deeper and darker sooner.",
  refraction: "Render only: how strongly the water bends the view of objects below it. 0 never samples the scene; needs the Water Refraction quality setting. Visible in scene viewports and Play, not in this preview.",
  caustics: "Render only: sunlight the waves focus on level ground in shallow water. Needs the Water Refraction quality setting. Visible in scene viewports and Play, not in this preview.",
  colorVariation: "Render only: slow tint variation across open water.",
  waveHeight: "Wind sea: about how high crests stand above the mean. Independent of Wave Length. Affects physics.",
  waveLength: "Wind sea: the most common distance between crests, from ripples on a puddle (under 100) to ocean waves (tens of thousands). Independent of Wave Height. Affects physics.",
  waveDirection: "Wind sea: the heading the waves travel, in degrees. Affects physics.",
  waveSpread: "How far wind-sea headings fan out from Wave Direction: 0 is long parallel crests, 1 is a confused sea. Affects physics.",
  swellHeight: "A second, longer swell under the wind sea: its crest height. 0 turns it off. Affects physics.",
  swellLength: "The swell's distance between crests. Long values give long-spanning waves that roll in from afar. Affects physics.",
  swellDirection: "The heading the swell travels, in degrees. Affects physics.",
  waveSpeed: "Scales how fast the whole sea moves. 1 is natural speed for the wavelengths.",
  steepness: "How far water moves sideways under the crests: higher values give sharp, peaked waves that fold into whitecaps. 0 moves water only up and down. Affects physics.",
  peakSharpness: "How tightly the waves gather around their wavelengths. Higher values give a more regular sea. Affects physics.",
  waveSeed: "Picks another repeatable arrangement of the same sea. Affects physics.",
  detailWaves: "Strength of the short waves riding the big ones. 0 leaves only the long waves. Affects physics.",
  foamWidth: "Centimetres of shoreline foam measured from the bank or terrain shoreline.",
  crestFoam: "How much of the sea whitecaps cover, on any sea: 0.2 is a fresh breeze, 1 a storm. Their foam trails each breaking crest for about a wave.",
  surfaceFoam: "Thin foam left lingering behind breaking crests.",
  subsurface: "Sunlight glowing through the crests of the waves.",
  contactFoamWidth: "Centimetres of foam around objects and terrain that cross the surface.",
  density: "Kilograms per cubic metre. Fresh water is approximately 1000.",
};

export function WaterDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const [picking, setPicking] = useState(false);
  const [deriving, setDeriving] = useState<"busy" | string | null>(null);
  const createAsset = useAssetCreate(), openAsset = useAssetOpen();
  const doc = useOpenDocument(documentId);
  const water = normalizeWaterDefinition(doc?.content);
  const latestWater = useRef(water);
  latestWater.current = water;
  const defaults = createDefaultWaterDefinition();
  // A value left at its default is the project's Water Style's: its row says what is drawn.
  const { projectDocument } = useProjectState();
  const styling = resolveWaterStyling(projectDocument?.settings.render.water), styled = waterStylingValues(styling), { shading } = WATER_STYLES[styling.style];
  const styleStatus = (key: keyof WaterDefinition): string | undefined => {
    const value = styled[key];
    if (value === undefined || JSON.stringify(water[key]) !== JSON.stringify(defaults[key]) || JSON.stringify(value) === JSON.stringify(defaults[key])) return undefined;
    return typeof value === "number" ? `${WATER_STYLES[styling.style].label}: ${Number(value.toFixed(3))}` : `Color of ${WATER_STYLES[styling.style].label}`;
  };
  /** `field` names the per-field merge key: one scrub or color drag is one undo step. */
  const commit = (next: WaterDefinition, field?: string) => { void applyAssetDocumentChange(documentId, normalizeWaterDefinition(next) as unknown as Record<string, unknown>, field ? `water:${field}` : undefined); };
  // Surface Materials change with the registry, not with edits of this Water.
  // An open Material tab's unsaved domain wins over its saved header.
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const domains = useMemo(() => {
    void registryEpoch;
    return materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const domainOf = (guid: string) => domains[guid];
  const pickerAssets = useMemo(() => {
    void registryEpoch;
    return materialPickerEntries(assetRegistry?.list() ?? [], materialDocuments, "surface");
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const selected = water.materialGuid
    ? (assetRegistry?.list() ?? []).find((asset) => asset.header.guid === water.materialGuid && isMaterialAssetType(asset.header.type))
    : undefined;
  const numberRow = ([key, min, max]: NumberControl): PropertyRow => {
    const description = descriptions[key];
    return {
      id: `water-${key}`, kind: "number", label: key === "steepness" ? "Choppiness" : humanizePropertyLabel(key), value: water[key],
      defaultValue: defaults[key], min, max, ...(key === "waveSeed" ? { precision: 0 } : LENGTH_CONTROLS.has(key) ? WORLD_LENGTH_ROW : {}),
      ...(description ? { description } : {}), status: styleStatus(key), onChange: (value) => commit({ ...water, [key]: value }, key),
    };
  };
  const rows: PropertyRow[] = [
    ...(["shallowColor", "deepColor", "foamColor"] as const).map((key): PropertyRow => ({ id: `water-${key}`, kind: "color", label: humanizePropertyLabel(key), value: water[key], defaultValue: defaults[key], status: styleStatus(key), onChange: (value) => commit({ ...water, [key]: [value[0], value[1], value[2]] }, key) })),
    ...lookControls.map(numberRow),
    { id: "water-objectReflections", kind: "boolean", label: "Object Reflections", value: water.objectReflections, defaultValue: defaults.objectReflections, description: "Render only: also reflect scene objects (screen-space or planar, per the Water Reflections quality setting). Off reflects only the sky. Visible in scene viewports and Play, not in this preview.", onChange: (objectReflections) => commit({ ...water, objectReflections }) },
    ...waveControls.map(numberRow),
    ...surfaceControls.map(numberRow),
    { id: "water-material", kind: "asset", label: "Custom Material", value: water.materialGuid, placeholder: "Built-In Water", description: "Optional Surface Material that replaces the built-in shading. Buoyancy keeps working; add a Water Waves node to displace the surface with the full waves. Edit as Material starts one from the built-in look.", ...(selected ? assetRowIdentity({ name: selected.header.name, type: selected.header.type }) : {}), assetTypes: ["Material", "MaterialInstance"], ...materialSlotRowState("surface", water.materialGuid, domainOf), onPick: () => setPicking(true), onChange: (materialGuid) => commit({ ...water, materialGuid }) },
  ];
  // Built-in water's look as an editable Material, made the Custom Material and opened for editing.
  const editAsMaterial = () => {
    if (!createAsset) return;
    setDeriving("busy");
    void createAsset.createAsset({ type: "Material", name: `${doc?.ref.label ?? "Water"} Material`, waterMaterial: shading }).then((materialGuid) => {
      setDeriving(null);
      commit({ ...latestWater.current, materialGuid });
      if (openAsset?.canOpen(materialGuid)) openAsset.openAsset(materialGuid);
    }, (failure: unknown) => setDeriving(failure instanceof Error ? failure.message : String(failure)));
  };
  return <PanelFrame data-testid="water-details-panel"><div className="min-h-0 flex-1 overflow-auto p-2"><PropertyGrid rows={rows} />
    {!water.materialGuid && createAsset?.canCreate("Material") ? <div className="flex flex-col gap-2 pt-2">
      <div><Button size="sm" variant="outline" className="pointer-coarse:min-h-[var(--touch-control)]" disabled={deriving === "busy"} onClick={editAsMaterial} data-testid="water-edit-as-material">Edit as Material</Button></div>
      {deriving && deriving !== "busy" ? <Alert variant="destructive"><AlertTitle>Could Not Create Material</AlertTitle><AlertDescription>{deriving}</AlertDescription></Alert> : null}
    </div> : null}</div>
    <AssetPicker open={picking} onOpenChange={setPicking} allowedTypes={["Material", "MaterialInstance"]} assets={pickerAssets} createTypes={["Material"]} createOptions={{ waterMaterial: shading }} onPick={(materialGuid) => { if (materialSlotTakes("surface", materialGuid, domainOf)) commit({ ...water, materialGuid }); setPicking(false); }} />
  </PanelFrame>;
}

/** The preview draws without a post-process chain, so Scene Linear effects must not move display output there. */
function previewRenderSettings(render: RenderSettings | undefined): RenderShadingSettings {
  if (!render) return {};
  const { effects: _effects, ...settings } = render;
  void _effects;
  return settings;
}

/** A finite Lake: its layout depends only on the body, never on the orbiting preview camera. */
const PREVIEW_BODY = { width: 24 * M, length: 24 * M, waveScale: 1, depth: 5 * M };

/**
 * Live preview of the open Water asset. The scene and mesh are built once per engine, Custom Material and
 * revision of everything that material reaches; other edits, such as each step of a Details scrub, apply to the
 * existing mesh, so the wave clock keeps running. Project render settings and this device's Scalability (Water
 * quality included) also apply to the existing scene.
 */
export function WaterPreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { collectPlayMaterialLibrary, collectPlayTextureBytes } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { projectDocument } = useProjectState();
  const play = useOptionalPlay();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gesturesRef = useRef<ReturnType<typeof attachMaterialPreviewGestures> | null>(null);
  const zoomDrive = useCallback(() => gesturesRef.current?.zoomDrive, []);
  const sceneRef = useRef<Scene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<AbstractEngine | null>(null);
  // The Play context changes identity on every document edit; only its shared engine matters here.
  useEffect(() => { setEngine(play?.ensureSharedEngine() ?? null); }, [play]);
  const definition = normalizeWaterDefinition(useOpenDocument(documentId)?.content);
  const definitionKey = JSON.stringify(definition);
  /** The latest definition, for a mesh whose Custom Material finishes loading after later edits. */
  const definitionRef = useRef(definition);
  definitionRef.current = definition;
  const { materialGuid } = definition;
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_CLOSURE_KINDS);
  const closureKey = useMemo(() => {
    void registryEpoch; // Registry contents change without replacing its instance.
    return materialGuid ? materialClosureRevision(materialGuid, assetRegistry, materialDocuments) : "";
  }, [materialGuid, assetRegistry, registryEpoch, materialDocuments]);
  const loadersRef = useRef({ collectPlayMaterialLibrary, collectPlayTextureBytes });
  loadersRef.current = { collectPlayMaterialLibrary, collectPlayTextureBytes };
  const meshRef = useRef<Mesh | null>(null);
  const presenterRef = useRef<ReturnType<typeof createEditorPreviewPresenter> | null>(null);
  // The preview resolves the project's Water quality (and render mode) like the viewports.
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const renderSettingsRef = useRef(renderSettings);
  renderSettingsRef.current = renderSettings;
  useEffect(() => {
    if (sceneRef.current) setSceneRenderSettings(sceneRef.current, previewRenderSettings(renderSettings));
  }, [renderSettings]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !engine) return;
    // The Custom Material reloads when it or anything it reaches changes.
    void closureKey;
    const host = createParticlePreviewScene(engine, { skybox: true });
    setSceneRenderSettings(host.scene, previewRenderSettings(renderSettingsRef.current));
    sceneRef.current = host.scene;
    const sun = new DirectionalLight("water-preview-sun", new Vector3(-0.3, -1, 0.6), host.scene);
    sun.intensity = 1.4;
    host.camera.radius = 28 * M;
    host.camera.lowerRadiusLimit = 8 * M;
    host.camera.upperRadiusLimit = 80 * M;
    // Orbit pivots on the lake's centre, above or below its surface.
    host.camera.target = Vector3.Zero();
    const presenter = presenterRef.current = createEditorPreviewPresenter(host, canvas, { onError: setError });
    // Drag orbits about the centre, pinch, wheel and the zoom buttons zoom. The running loop redraws while the water
    // animates; a zoom also draws at once, so it shows before the water has loaded.
    const gestures = gesturesRef.current = attachMaterialPreviewGestures(canvas, host.camera, {
      onChange: () => presenter.present({ force: true }),
      zoomInstant: prefersReducedMotion,
    });
    let materials: MaterialLibrary | null = null;
    let cancelled = false;
    let frame = 0;
    let animating = false;
    const start = performance.now();
    setError(null);
    const shown = () =>
      document.visibilityState !== "hidden" && !editorQuiet() && canvas.clientWidth > 0 && canvas.clientHeight > 0;
    // A hidden page, a game covering the editor or a zero-size canvas ends the loop; a resize,
    // visibility change or the editor coming back starts it again.
    const tick = (now: number) => {
      frame = 0;
      if (!shown()) return;
      try {
        setSceneWaterTime(host.scene, (now - start) / 1000);
        presenter.present();
        frame = requestAnimationFrame(tick);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Water preview could not render."); }
    };
    const resume = () => {
      if (!animating || frame !== 0 || !shown()) return;
      presenter.present({ force: true });
      frame = requestAnimationFrame(tick);
    };
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resume);
    resizeObserver?.observe(canvas);
    document.addEventListener("visibilitychange", resume);
    const stopQuietWatch = subscribeEditorQuiet(resume);
    void (async () => {
      let customMaterial = null;
      if (materialGuid) {
        const { collectPlayMaterialLibrary: collectLibrary, collectPlayTextureBytes: collectTextures } = loadersRef.current;
        const library = await collectLibrary(undefined, [], [materialGuid]);
        const bytes = await collectTextures(new Map(), new Map(), library.textureGuids);
        if (cancelled) return;
        const sources = installTextureBytes(bytes);
        const cache = resourceCacheForEngine(engine);
        materials = new MaterialLibrary({
          functions: () => Object.fromEntries(library.functions),
          acquireTexture: (guid, _scene, filter) => {
            const source = sources?.get(guid);
            return source ? acquireMaterialTexture(cache, guid, engine, source, { hasAlpha: true, ...materialTextureSampling(filter) }) : null;
          },
        });
        const document = library.documents.get(materialGuid);
        if (!document) throw new Error("The selected Water material is unavailable.");
        const acquired = materials.acquire(host.scene, materialGuid, document);
        if (acquired.ok === false) throw new Error(acquired.diagnostics.map((entry) => entry.message).join("\n"));
        const diagnostics = await acquired.ready;
        if (cancelled) return;
        if (diagnostics.length) throw new Error(diagnostics.map((entry) => entry.message).join("\n"));
        customMaterial = acquired.material;
      }
      if (cancelled) return;
      meshRef.current = createWaterMesh(host.scene, "water-preview", normalizeWaterBody(PREVIEW_BODY), definitionRef.current, customMaterial ?? builtInWaterMaterial(host.scene));
      animating = true;
      frame = requestAnimationFrame(tick);
    })().catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Water preview could not load."); });
    return () => {
      cancelled = true; sceneRef.current = null; meshRef.current = null; presenterRef.current = null;
      resizeObserver?.disconnect(); document.removeEventListener("visibilitychange", resume); stopQuietWatch();
      cancelAnimationFrame(frame); gestures.dispose(); presenter.dispose(); host.dispose(); materials?.dispose();
    };
  }, [engine, materialGuid, closureKey]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    updateWaterMeshDefinition(mesh, JSON.parse(definitionKey));
    // An edit shows at once: an idle preview draws at half its rate.
    presenterRef.current?.present({ force: true });
  }, [definitionKey]);

  return <PanelFrame data-testid="water-preview-panel">
    <div className="relative h-full min-h-0">
      <canvas ref={canvasRef} className="min-h-0 h-full w-full touch-none" aria-label="Water Preview" data-testid="water-preview-canvas" />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
        <ViewportZoomControls drive={zoomDrive} testId="water-preview-zoom-controls" />
      </div>
    </div>
    {error ? <Alert variant="destructive"><AlertTitle>Preview Failed</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
  </PanelFrame>;
}
