import { useCallback, useEffect, useRef, useState } from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  normalizeModelPayload,
  simpleColliderToPhysicsShape,
  type ModelSimpleCollider,
} from "@haptic/assets";
import type { ColliderShape } from "@haptic/physics";
import {
  ViewportShadingOverlay,
  attachMaterialPreviewGestures,
  createColliderPickMesh,
  createColliderVisualMesh,
  createGizmoHost,
  createModelPreviewScene,
  setSceneRenderSettings,
  installPreviewEnvironment,
  loadModelPreviewSource,
  type ModelPreviewSource,
  mapCanvasPointer,
  placeColliderVisual,
  reportGlbLoadFailure,
  type GizmoHost,
  type MaterialPreviewPresenter,
  type MaterialPreviewScene,
  type ViewportShadingMode,
} from "@haptic/render";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { NestedMenu, prefersReducedMotion, ValueButton, type NestedMenuItem, useEditorReadOnly } from "@haptic/editor-kit";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import { Toggle } from "@haptic/ui/components/toggle";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import { useProjectState } from "../context/document-context";
import { useOptionalPlay } from "../context/play-context";
import { useModelColliderSession } from "../context/model-collider-session";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import { useModelSlotMaterials } from "../lib/use-model-slot-materials";
import { scaleGizmoLinked, scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import { watchBlockingEditorOverlay } from "../lib/viewport-render-gate";
import { createPreviewFrameLoop, type PreviewFrameLoop } from "../lib/preview-loop";
import { useRenderSettings } from "../lib/device-render-settings";

const MODEL_PREVIEW_SHADING: { value: ViewportShadingMode; label: string }[] = [
  { value: "pbr", label: "PBR" },
  { value: "unlit", label: "Unlit" },
  { value: "wireframe", label: "Wireframe" },
];

const MODEL_PREVIEW_GIZMO_TOOLS: {
  value: "translate" | "rotate" | "scale";
  label: string;
}[] = [
  { value: "translate", label: "Move" },
  { value: "rotate", label: "Rotate" },
  { value: "scale", label: "Scale" },
];

/** A length to four digits, and whole from ten metres on. */
const centimetres = (value: number) => String(value >= 1000 ? Math.round(value) : Number(value.toPrecision(4)));

export function ModelPreviewCanvas({
  payload,
  sourceBytes,
  onChange,
  active = true,
}: {
  payload: Record<string, unknown>;
  sourceBytes: Uint8Array;
  onChange?: (next: Record<string, unknown>) => void;
  /** Whether the preview is on screen (`usePreviewLoopActive`); it requests no frames otherwise. */
  active?: boolean;
}) {
  const readOnly = useEditorReadOnly();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const loopRef = useRef<PreviewFrameLoop | null>(null);
  const gesturesRef = useRef<ReturnType<typeof attachMaterialPreviewGestures> | null>(null);
  const zoomDrive = useCallback(() => gesturesRef.current?.zoomDrive, []);
  const play = useOptionalPlay();
  const {
    selectedColliderId,
    setSelectedColliderId,
    showCollision,
    setShowCollision,
    gizmoTool,
    setGizmoTool,
  } = useModelColliderSession();
  const { projectDocument } = useProjectState();
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const linkedScale = useLinkedScale();
  const scaleLinked = scaleGizmoLinked(
    linkedScale,
    selectedColliderId ? [scaleLinkKey.collider(selectedColliderId)] : [],
  );
  const [engine, setEngine] = useState<AbstractEngine | null>(null);
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const hostRef = useRef<MaterialPreviewScene | null>(null);
  const loadedRef = useRef<ModelPreviewSource | null>(null);
  const [size, setSize] = useState<{ x: number; y: number; z: number } | null>(null);
  const presenterRef = useRef<MaterialPreviewPresenter | null>(null);
  const shadingRef = useRef<ViewportShadingOverlay | null>(null);
  const gizmoHostRef = useRef<GizmoHost | null>(null);
  const colliderVisualsRef = useRef(new Map<string, Mesh>());
  /** The solid of each collider shown, by which a tap picks it: its collider's id. */
  const colliderSolidsRef = useRef(new Map<AbstractMesh, string>());
  const model = normalizeModelPayload(payload);
  const modelRef = useRef(model);
  modelRef.current = model;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const selectedColliderIdRef = useRef(selectedColliderId);
  selectedColliderIdRef.current = selectedColliderId;
  const [shadingMode, setShadingMode] = useState<ViewportShadingMode>("pbr");
  const shadingModeRef = useRef(shadingMode);
  shadingModeRef.current = shadingMode;
  const materials = useModelSlotMaterials({
    hostRef,
    engine,
    slots: model.materialSlots,
    generation: previewGeneration,
    onApplied: () => {
      shadingRef.current?.apply();
      presenterRef.current?.present({ force: true });
    },
  });
  const releaseMaterials = materials.release;
  const previewError = loadError ?? materials.error;
  useEffect(() => {
    const host = hostRef.current;
    if (host) {
      setSceneRenderSettings(host.scene, renderSettings ?? {});
      shadingRef.current?.apply();
      presenterRef.current?.present({ force: true });
    }
  }, [renderSettings, previewGeneration]);
  const colliderKey = JSON.stringify(model.simpleColliders);

  useEffect(() => {
    setEngine(play?.ensureSharedEngine() ?? null);
  }, [play]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !engine) return;
    let cancelled = false;
    let host: MaterialPreviewScene | null = null;
    let presenter: MaterialPreviewPresenter | null = null;
    let gestures: { dispose: () => void } | null = null;
    let loaded: ModelPreviewSource | null = null;
    let loop: PreviewFrameLoop | null = null;
    const visuals = colliderVisualsRef.current;
    const solids = colliderSolidsRef.current;
    const overlay = watchBlockingEditorOverlay();
    void (async () => {
      try {
        setLoadError(null);
        host = createModelPreviewScene(engine);
        installPreviewEnvironment(host.scene);
        // Nothing here plays an animation, so the frame only changes on the redraws requested below.
        presenter = createEditorPreviewPresenter(host, canvas, {
          maxFps: 1,
          onError: setLoadError,
          staticContent: true,
          // Gizmo handles draw on their own utility layer, whose shaders the Scene's readiness does not cover.
          settleWhen: () => !gizmoHostRef.current?.attachedMesh(),
          suspended: overlay.isOpen,
        });
        const previewHost = host;
        const gizmos = createGizmoHost(host.scene, {
          tool: "translate",
          // The preview draws through its renderer's graph: handles join it as an editor overlay.
          registerOverlay: (draw) => previewHost.renderer.attachEditorOverlay(draw),
          onDrag: () => presenter?.present({ force: true }),
          onDragEnd: () => {
            const attached = gizmos.attachedMesh();
            const id = selectedColliderIdRef.current;
            const current = modelRef.current;
            if (!attached || !id || !onChangeRef.current) return;
            const rotation = attached.rotationQuaternion;
            onChangeRef.current({
              ...current,
              simpleColliders: current.simpleColliders.map((collider) =>
                collider.id === id
                  ? {
                      ...collider,
                      position: [
                        attached.position.x,
                        attached.position.y,
                        attached.position.z,
                      ],
                      rotation: rotation
                        ? [rotation.x, rotation.y, rotation.z, rotation.w]
                        : collider.rotation,
                      scale: [
                        attached.scaling.x,
                        attached.scaling.y,
                        attached.scaling.z,
                      ],
                    }
                  : collider,
              ),
            });
            presenter?.present({ force: true });
          },
        });
        gizmoHostRef.current = gizmos;
        const pointerCanvas = () => ({
          width: canvas.clientWidth,
          height: canvas.clientHeight,
        });
        gestures = gesturesRef.current = attachMaterialPreviewGestures(canvas, host.camera, {
          zoomInstant: prefersReducedMotion,
          onChange: () => presenter?.present({ force: true }),
          blockOrbit: (x, y) =>
            gizmos.isDragging() || gizmos.hitTest(x, y, pointerCanvas()),
          onPointer: (type, x, y, pointerId) => {
            gizmos.forwardPointer(type, x, y, { ...pointerCanvas(), pointerId });
            // Handle highlights change on press and release, before any drag redraws.
            if (type !== "move") presenter?.present({ force: true });
          },
          onTap: (x, y) => {
            if (!host) return;
            const point = mapCanvasPointer(host.scene, x, y, pointerCanvas());
            // The nearest collider under the pointer, wherever on its shape, also where the model covers it.
            const colliders = colliderSolidsRef.current;
            const picked = host.scene.pick(point.x, point.y, (mesh) => colliders.has(mesh))?.pickedMesh;
            setSelectedColliderId((picked && colliders.get(picked)) ?? null);
          },
        });
        try {
          loaded = await loadModelPreviewSource(
            host,
            sourceBytes,
            modelRef.current.importScale,
          );
          if (!loaded) setLoadError("Failed to Load Mesh");
        } catch (error) {
          reportGlbLoadFailure("preview", error);
          setLoadError("Failed to Load Mesh");
        }
        if (cancelled || !host) {
          host?.dispose();
          loaded?.dispose();
          return;
        }
        const shading = new ViewportShadingOverlay(host.scene);
        shading.setMode(shadingModeRef.current);
        shadingRef.current = shading;
        hostRef.current = host;
        presenterRef.current = presenter;
        loadedRef.current = loaded;
        presenter.present({ force: true });
        setPreviewGeneration((value) => value + 1);
        const view = presenter;
        loop = loopRef.current = createPreviewFrameLoop(
          () => view.present(),
          () => view.present({ force: true }),
        );
        loop.setActive(activeRef.current);
      } catch (error) {
        reportGlbLoadFailure("preview", error);
        setLoadError("Failed to Load Mesh");
        presenter?.dispose();
        gestures?.dispose();
        loaded?.dispose();
        host?.dispose();
        hostRef.current = null;
        presenterRef.current = null;
        shadingRef.current = null;
        gizmoHostRef.current?.dispose();
        gizmoHostRef.current = null;
      }
    })();
    return () => {
      cancelled = true;
      loop?.dispose();
      if (loopRef.current === loop) loopRef.current = null;
      overlay.dispose();
      releaseMaterials();
      gestures?.dispose();
      presenter?.dispose();
      loaded?.dispose();
      host?.dispose();
      hostRef.current = null;
      presenterRef.current = null;
      loadedRef.current = null;
      shadingRef.current = null;
      gizmoHostRef.current?.dispose();
      gizmoHostRef.current = null;
      visuals.forEach((visual) => visual.dispose());
      visuals.clear();
      solids.clear();
    };
  }, [engine, sourceBytes, setSelectedColliderId, releaseMaterials]);

  // Scaled in place: a drag of Import Scale passes many values.
  useEffect(() => {
    loadedRef.current?.setImportScale(model.importScale);
    setSize(loadedRef.current?.size() ?? null);
    presenterRef.current?.present({ force: true });
  }, [model.importScale, previewGeneration]);

  useEffect(() => loopRef.current?.setActive(active), [active]);

  useEffect(() => {
    const overlay = shadingRef.current;
    if (!overlay) return;
    overlay.setMode(shadingMode);
    presenterRef.current?.present({ force: true });
  }, [shadingMode, previewGeneration]);


  useEffect(() => {
    const host = hostRef.current;
    const visuals = colliderVisualsRef.current;
    const solids = colliderSolidsRef.current;
    if (!host) return;
    if (showCollision) {
      const colliders = JSON.parse(colliderKey) as ModelSimpleCollider[];
      for (const collider of colliders) {
        const shape = simpleColliderToPhysicsShape(collider) as ColliderShape;
        const visual = createColliderVisualMesh(
          host.scene,
          `model-collider:${collider.id}_overlay`,
          shape,
          undefined,
          { bends: true },
        );
        visual.parent = host.mesh;
        const solid = createColliderPickMesh(host.scene, `model-collider:${collider.id}_solid`, shape);
        if (solid) {
          solid.parent = visual;
          solids.set(solid, collider.id);
        }
        placeColliderVisual(visual, collider);
        visuals.set(collider.id, visual);
      }
    }
    presenterRef.current?.present({ force: true });
    return () => {
      gizmoHostRef.current?.attachTo(null);
      visuals.forEach((visual) => visual.dispose());
      visuals.clear();
      solids.clear();
    };
  }, [colliderKey, previewGeneration, showCollision]);

  // A new preview (previewGeneration) creates a new gizmo host.
  useEffect(() => {
    gizmoHostRef.current?.setLinkedScale(scaleLinked);
  }, [scaleLinked, previewGeneration]);

  // Selection and the gizmo tool only move the gizmo; the collider visuals
  // above are rebuilt only when the colliders or their visibility change.
  useEffect(() => {
    const gizmos = gizmoHostRef.current;
    if (!gizmos) return;
    const selected = selectedColliderId
      ? colliderVisualsRef.current.get(selectedColliderId)
      : undefined;
    gizmos.attachTo(readOnly ? null : selected ?? null);
    if (selected) gizmos.setTool(gizmoTool);
    presenterRef.current?.present({ force: true });
    return () => gizmos.attachTo(null);
  }, [
    colliderKey,
    gizmoTool,
    previewGeneration,
    readOnly,
    selectedColliderId,
    showCollision,
  ]);

  const shadingItems: NestedMenuItem[] = [
    {
      type: "radio-group",
      id: "preview-shading",
      value: shadingMode,
      onValueChange: (value) => {
        if (value === "pbr" || value === "unlit" || value === "wireframe") {
          setShadingMode(value);
        }
      },
      items: MODEL_PREVIEW_SHADING.map((mode) => ({
        id: mode.value,
        label: mode.value === "pbr" && projectDocument?.settings.render.mode === "cel" ? "CEL" : mode.label,
        value: mode.value,
        testId: `model-preview-shading-${mode.value}`,
      })),
    },
  ];
  const shadingLabel = shadingMode === "pbr" && projectDocument?.settings.render.mode === "cel"
    ? "CEL"
    : MODEL_PREVIEW_SHADING.find((mode) => mode.value === shadingMode)?.label ?? "PBR";

  return (
    <div className="relative h-full min-h-0">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center p-2">
        <div className="pointer-events-auto toolbar-island flex-wrap">
          <Toggle
            size="sm"
            variant="outline"
            className="toolbar-island-tool"
            pressed={showCollision}
            onPressedChange={setShowCollision}
            aria-label="Show Collision"
            data-testid="model-show-collision"
          >
            Show Collision
          </Toggle>
          {selectedColliderId ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={1}
              value={[gizmoTool]}
              onValueChange={(value) => {
                const next = value[0];
                if (next === "translate" || next === "rotate" || next === "scale") {
                  setGizmoTool(next);
                }
              }}
              aria-label="Collider Transform Tool"
              data-testid="model-collider-gizmo-tools"
            >
              {MODEL_PREVIEW_GIZMO_TOOLS.map((tool) => (
                <ToggleGroupItem
                  key={tool.value}
                  value={tool.value}
                  className="toolbar-island-tool"
                  aria-label={tool.label}
                  data-testid={`model-collider-gizmo-${tool.value}`}
                >
                  {tool.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
        </div>
      </div>
      <div className="pointer-events-none absolute top-0 right-0 z-10 p-2">
        <div className="pointer-events-auto">
          <NestedMenu
            items={shadingItems}
            size="chrome"
            align="end"
            contentTestId="model-preview-shading-menu"
            trigger={
              <ValueButton
                type="button"
                size="sm"
                variant="outline"
                aria-label="Preview Shading"
                data-testid="model-preview-shading"
              />
            }
          >
            {shadingLabel}
          </NestedMenu>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        data-testid="model-preview-canvas"
        aria-busy={!materials.ready}
      />
      {size && !previewError ? (
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 mr-14 rounded-md bg-background/85 px-2 py-1 text-xs text-muted-foreground tabular-nums" data-testid="model-preview-size">
          Width {centimetres(size.x)}, Height {centimetres(size.y)}, Depth {centimetres(size.z)} cm
        </div>
      ) : null}
      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
        <ViewportZoomControls drive={zoomDrive} testId="model-preview-zoom-controls" />
      </div>
      {previewError ? (
        <div
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-3"
          data-testid="model-preview-load-error"
        >
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Preview Error</EmptyTitle>
              <EmptyDescription>
                {previewError}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : null}
    </div>
  );
}
