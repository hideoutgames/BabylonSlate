import type { EditorLayerPreviews } from "./editor-layer-previews";
import { setScenePixelArtShown } from "./render-settings";
import { renderLayoutWorldBounds } from "./render-transform";
import { deformerBindings, sceneDefaultCameraActor } from "@haptic/core";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { SceneOutlineHost } from "./scene-outline-host";
import { createSelectionBoundsOutlines, outlinesActorBounds } from "./selection-bounds-outline";
import { isEditorGuideFrame } from "./helper-mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type {
  SerializedActor,
  ViewportMode,
} from "@haptic/core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  createEditorCamera,
  type EditorCameraController,
} from "./editor-camera";
import {
  viewCenterWorldPosition,
  worldPositionFromCanvas,
} from "./editor-place";
import { createEditorGrid } from "./editor-grid";
import { EditorSceneSync } from "./editor-scene-sync";
import { allowSceneOcclusionCulling } from "./view-occlusion";
import { calculateEditorDropTransforms } from "./editor-drop";
import {
  calculateSurfaceRestTransforms,
  surfacePlacementAtViewCenter,
  surfacePlacementFromCanvas,
} from "./editor-surface-placement";
import {
  ViewportShadingOverlay,
  type ViewportShadingMode,
} from "./viewport-shading-mode";
import { isText2DOverlayMesh, overlayMinOutlineWorldSize } from "./overlay-transform-box";
import { OverlaySlotDrag, overlaySlotGestures } from "./overlay-slot-edit";
import { CanvasGuideLines } from "./canvas-guides";
import { createGizmoHost, type GizmoHost } from "./gizmo-host";
import { createWaterHandles } from "./water-handles";
import { createSplineHandles } from "./spline-handles";
import { createDeformerHandles } from "./deformer-handles";
import { selectedShapeComponent } from "./shape-edit-target";
import type { ShapeHandlesHost } from "./shape-handles";
import {
  applyGizmoMultiSelectDrag,
  applyGizmoMultiSelectDragTo,
  axisScaledPivotWorld,
  beginGizmoMultiSelectDrag,
  pickGizmoAttachActorId,
  readMeshLocalTransform,
  selectionGizmoRoots,
  type GizmoMultiSelectDrag,
} from "./gizmo-multi-select";
import { linkedAxisScale, linkedScaleFromChange, type ScaleVector } from "./linked-axis-scale";
import { attachViewportGestures } from "./viewport-gestures";
import { attachViewportFlyKeys, DEFAULT_FLY_SPEED } from "./viewport-fly-keys";
import type { ViewFrames } from "./view-frames";
import { createViewportZoomDrive, editorZoomAtLimit } from "./viewport-zoom-drive";
import { createGameCameraPilot, type GameCameraPilotFraming } from "./game-camera-pilot";
import {
  editorComponentMeshName,
  hiddenByEditorVisibility,
  unfreezeActorTree,
  freezeActorTree,
} from "./scene-loader";
import { waterKindForClass, DEFORMER_COMPONENT_CLASS_ID, deformerTargetMesh, parseDeformerProperties } from "@haptic/core";
import {
  isEditorModelPlaceholder,
} from "./glb-anim";
import { actorFramingBox, actorFramingRadius, actorFramingTarget, authoredActorFramingBounds, combinedFramingBounds, type FramingBounds } from "./actor-framing";
import { navMeshDebugSurfaceBounds } from "./nav-debug-overlay";
import { visualHierarchyBoundingVectors } from "./visual-meshes";
import {
  isSkyboxMesh,
} from "./skybox";
import {
  syncAuthoredCamerasFromMeshes,
  syncAuthoredAreaLightsFromMeshes,
} from "./scene-illumination";
import { RenderScheduler } from "./render-scheduler";
import type { SnapshotSceneBinding } from "./snapshot-apply";
import { pickActorMeshName } from "./picking";
import { mapCanvasPointer } from "./pick-coords";
import { meshNamesInCanvasRect } from "./two-d";
import { overlayMarqueeMeetsVisible, overlayTapActor } from "./overlay-pick";
import { EditorDebugOverlay } from "./editor-debug-overlay";
import { SelectionWarmUp } from "./selection-warm-up";
import { configureOverlayRenderingGroups, RENDERING_GROUP } from "./sorting";

import type { CreateEngineOptions, EditorTools } from "./create-engine-types";

/** What the editor viewport tools read from the Engine handle being built. */
export interface EditorViewportToolsContext {
  canvas: HTMLCanvasElement;
  scene: Scene;
  options: CreateEngineOptions;
  editorSync: EditorSceneSync;
  /** Layer Components' previews (`EditorTools.setLayerPreviews`). */
  layerPreviews: EditorLayerPreviews | null;
  scheduler: RenderScheduler;
  /** The view's own frames, which held camera controls step in; null: the page's animation frames. */
  viewFrames: ViewFrames | null;
  outlineHost: SceneOutlineHost;
  worldRenderer: SceneRenderCoordinator;
  binding: SnapshotSceneBinding;
  viewportShading: ViewportShadingOverlay | null;
  /** The handle presents through a render target copied to the canvas. */
  presentRtt: boolean;
  pointerCanvas: () => { width: number; height: number };
  syncEditorOutlines: () => void;
  onRollback: (cleanup: () => void) => void;
  /**
   * Draws this view at device pixels (or at the Engine's level again) and resizes it: its render rows and render
   * pixels per CSS pixel as it now draws. A hidden view has no rows (null) until its next resize.
   */
  setDevicePixels: (enabled: boolean) => { height: number | null; pixelRatio: number };
}

/**
 * The editor viewport's camera, grid, gizmos, shape handles, Game Camera
 * pilot, gestures and debug overlay, and the `EditorTools` that drive them.
 * Every part it creates is disposed through `onRollback` if construction fails.
 */
export function createEditorViewportTools({
  canvas,
  scene,
  options,
  editorSync,
  layerPreviews,
  scheduler,
  viewFrames,
  outlineHost,
  worldRenderer,
  binding,
  viewportShading,
  presentRtt,
  pointerCanvas,
  syncEditorOutlines,
  onRollback,
  setDevicePixels,
}: EditorViewportToolsContext): {
  editor: EditorTools;
  debugOverlay: EditorDebugOverlay;
  /** Stops gestures, fly keys, the Game Camera pilot and pending tap picks. */
  disposeInput: () => void;
  /** The selected actors, kept so a scene reload or mesh rebuild reselects them. */
  selectedActorIds: () => string[];
  /** What a selection draws for the first time, prepared while the viewport is left alone. */
  selectionWarmUp: Pick<SelectionWarmUp, "step" | "release" | "contextRestored" | "diagnostics" | "dispose">;
} {
  let lastSelectedActorIds: string[] = [];
  let lastSelectedComponentIds: readonly string[] = [];
  const mode: ViewportMode = options.viewportMode ?? "3d";
  // The editor camera replaces the default viewport camera set up above.
  scene.activeCamera?.dispose();
  const cameraController = createEditorCamera(scene, { mode, scheduler });
  onRollback(() => cameraController.dispose());
  let previewGameCamera = false;
  const grid = createEditorGrid(scene, {
    mode,
    camera: cameraController.camera,
  });
  onRollback(() => grid.dispose());
  if (options.overlayTransformBox) {
    // As a Play layer: 2D visuals and the grid in `background`, 3D visuals over them in `world` after a depth clear.
    grid.mesh.renderingGroupId = RENDERING_GROUP.background;
    configureOverlayRenderingGroups(scene);
  }
  const selection = outlineHost.selection;
  onRollback(() => selection.dispose());
  const canvasGuides = new CanvasGuideLines(scene);
  onRollback(() => canvasGuides.clear());
  let multiSelectDrag: GizmoMultiSelectDrag | null = null;
  /** The running 2D box drag's slotted roots, which it lays out again and never moves. */
  let slotDrag: OverlaySlotDrag | null = null;
  let pointDrag: ShapeHandlesHost<never> | null = null;
  /** Actors whose Inspector Scale is linked; the gizmo links the group only when every selected root is. */
  let linkedScaleActorIds: ReadonlySet<string> = new Set();
  /**
   * A drag of a selection that is only partly linked, as the Inspector edits
   * one: the group follows the unlinked drag, then each linked root rescales
   * its other axes by its own factor on the dragged axis.
   */
  let mixedScale: {
    /** X, Y or Z scale handle; null for the 2D box. */
    axis: 0 | 1 | 2 | null;
    pivotStart: ReturnType<typeof readMeshLocalTransform>;
    linked: Array<{ mesh: AbstractMesh; start: ScaleVector }>;
  } | null = null;
  const parentIdOf = (id: string): string | null =>
    editorSync.lastSceneActor(id)?.parentId ?? null;
  const selectedActorTransforms = () => {
    const roots = selectionGizmoRoots(lastSelectedActorIds, parentIdOf);
    const live: Array<{
      actorId: string;
      position: [number, number, number];
      rotation: [number, number, number, number];
      scale: [number, number, number];
      text2dWrap?: { wrapWidth: number; wrapHeight: number };
    }> = [];
    for (const actorId of roots) {
      const mesh = editorSync.meshForActor(actorId);
      if (!mesh) continue;
      const meta = mesh.metadata as {
        text2dPendingWrap?: { wrapWidth: number; wrapHeight: number };
        text2dDragStartScale?: [number, number, number];
      } | null;
      const meshTransform = readMeshLocalTransform(mesh);
      if (meta?.text2dDragStartScale) meshTransform.scale = meta.text2dDragStartScale;
      live.push({
        actorId,
        ...(slotDrag?.authoredTransform(actorId, meshTransform) ?? meshTransform),
        ...(meta?.text2dPendingWrap
          ? { text2dWrap: meta.text2dPendingWrap }
          : {}),
      });
    }
    return live;
  };
  const gizmosRef: { host: GizmoHost | null } = { host: null };
  const beginMixedScale = (attached: AbstractMesh | null, roots: readonly string[]): typeof mixedScale => {
    const host = gizmosRef.host;
    if (!attached || !host) return null;
    const linkedRoots = roots.filter((id) => linkedScaleActorIds.has(id));
    if (linkedRoots.length === 0 || linkedRoots.length === roots.length) return null;
    const axis = host.scaleDragAxis();
    // Translate, rotate and the uniform handle treat every actor alike.
    if (axis === null && !options.overlayTransformBox) return null;
    return {
      axis,
      pivotStart: readMeshLocalTransform(attached),
      // 2D Text resizes its text box, not its scale.
      linked: linkedRoots.flatMap((id) => {
        const mesh = editorSync.meshForActor(id);
        return mesh && !isText2DOverlayMesh(mesh)
          ? [{ mesh, start: [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z] as ScaleVector }]
          : [];
      }),
    };
  };
  const followSelection = (attached: AbstractMesh | null) => {
    if (!multiSelectDrag || !attached) return;
    const axis = mixedScale?.axis ?? null;
    if (!mixedScale || axis === null) {
      applyGizmoMultiSelectDrag(multiSelectDrag, attached);
      return;
    }
    // The pivot as Babylon scales it, without its relinked axes.
    const value = axis === 0 ? attached.scaling.x : axis === 1 ? attached.scaling.y : attached.scaling.z;
    applyGizmoMultiSelectDragTo(multiSelectDrag, axisScaledPivotWorld(attached, mixedScale.pivotStart, axis, value));
  };
  const relinkMixedScale = (attached: AbstractMesh | null) => {
    if (!mixedScale) return;
    const mode = gizmosRef.host?.mode ?? "3d";
    const { axis } = mixedScale;
    for (const { mesh, start } of mixedScale.linked) {
      const current: ScaleVector = [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z];
      // Babylon keeps compounding the attached mesh's dragged axis, so that axis
      // is its factor; a follower's scale is rebuilt from its start every step.
      const next = mesh === attached && axis !== null
        ? linkedAxisScale(start, axis, current[axis], mode)
        : linkedScaleFromChange(start, current, mode);
      mesh.scaling.set(next[0], next[1], next[2]);
      mesh.computeWorldMatrix(true);
    }
  };
  const syncLinkedScale = () => {
    const roots = selectionGizmoRoots(lastSelectedActorIds, parentIdOf);
    gizmosRef.host?.setLinkedScale(roots.length > 0 && roots.every((id) => linkedScaleActorIds.has(id)));
  };
  const debugOverlayInstance = new EditorDebugOverlay(scene, {
    renderTargets: () => binding.renderTargets,
    previewFrameRate: options.cameraPreviewFrameRate,
    isShown: () => scheduler.isShown(),
  });
  onRollback(() => debugOverlayInstance.dispose());
  const gizmos = createGizmoHost(scene, {
    mode,
    registerOverlay: (draw) => worldRenderer.attachEditorOverlay(draw),
    scheduler,
    manipulator: options.overlayTransformBox ? "overlay-box" : "trs",
    canvasCssHeight: () => pointerCanvas().height,
    onDragStart: () => {
      mixedScale = null;
      const attached = gizmosRef.host?.attachedMesh() ?? null;
      pointDrag = (attached && pointHandles().find((handles) => attached === handles.selectedNode() && handles.beginSelectionDrag())) || null;
      if (pointDrag) return;
      const roots = selectionGizmoRoots(lastSelectedActorIds, parentIdOf);
      slotDrag = options.overlayTransformBox
        ? new OverlaySlotDrag((id) => editorSync.lastSceneActor(id), roots)
        : null;
      const followers = roots
        .filter((id) => !slotDrag?.slotted(id))
        .map((id) => editorSync.meshForActor(id))
        .filter(
          (mesh): mesh is NonNullable<typeof mesh> =>
            mesh !== null && mesh !== attached,
        );
      for (const root of roots) {
        const mesh = editorSync.meshForActor(root);
        if (mesh) unfreezeActorTree(mesh);
      }
      if (attached instanceof Mesh) unfreezeActorTree(attached);
      multiSelectDrag = beginGizmoMultiSelectDrag(attached, followers);
      mixedScale = beginMixedScale(attached, roots);
      options.onGizmoDragStart?.();
    },
    onDrag: () => {
      if (pointDrag) { pointDrag.dragSelection(); return; }
      const attached = gizmosRef.host?.attachedMesh() ?? null;
      followSelection(attached);
      relinkMixedScale(attached);
      const sceneData = editorSync.serializedScene();
      if (slotDrag && sceneData) {
        slotDrag.relayout(sceneData.actors, selectionGizmoRoots(lastSelectedActorIds, parentIdOf), (id) => editorSync.meshForActor(id),
          readMeshLocalTransform, editorSync.overlayLayoutOptions(), (actorId, componentId) => editorSync.meshForComponent(actorId, componentId));
      }
      syncAuthoredAreaLightsFromMeshes(scene, (id) => editorSync.meshForActor(id));
      if (sceneData) {
        syncAuthoredCamerasFromMeshes(scene, sceneData, (id) =>
          editorSync.meshForActor(id),
        );
      }
      debugOverlayInstance.followLivePose();
    },
    onDragEnd: () => {
      if (pointDrag) { pointDrag.endSelectionDrag(); pointDrag = null; return; }
      const attached = gizmosRef.host?.attachedMesh() ?? null;
      // A mixed drag's last step already placed and relinked the group; the
      // attached mesh may carry its relinked axes now.
      if (multiSelectDrag && attached && !mixedScale) {
        applyGizmoMultiSelectDrag(multiSelectDrag, attached);
      }
      multiSelectDrag = null;
      mixedScale = null;
      const roots = selectionGizmoRoots(lastSelectedActorIds, parentIdOf);
      for (const root of roots) {
        const mesh = editorSync.meshForActor(root);
        if (mesh) freezeActorTree(mesh);
      }
      if (attached instanceof Mesh) freezeActorTree(attached);
      options.onGizmoDragEnd?.();
      slotDrag = null;
      // Committed: a later drag or read starts from the scale the text has then.
      for (const root of roots) {
        const metadata = editorSync.meshForActor(root)?.metadata as { text2dPendingWrap?: unknown; text2dDragStartScale?: unknown } | null | undefined;
        if (!metadata) continue;
        delete metadata.text2dPendingWrap;
        delete metadata.text2dDragStartScale;
      }
    },
  });
  gizmosRef.host = gizmos;
  onRollback(() => gizmos.dispose());
  // Show Outlines: 3D actors keep their silhouette (the shared outline's selection group); 2D elements are outlined by
  // their bounds rectangle instead, on the gizmos' layer. Off draws neither, so no selection outline pass runs.
  const boundsOutlines = createSelectionBoundsOutlines(gizmos.layer, {
    scheduler,
    minOutlineWorld: () => overlayMinOutlineWorldSize(scene, pointerCanvas().height),
  });
  onRollback(() => boundsOutlines.dispose());
  let showOutlines = true;
  let silhouetteActorIds: readonly string[] = [];
  const outlinedByBounds = (id: string) => outlinesActorBounds(editorSync.lastSceneActor(id), options.overlayTransformBox === true);
  const outlinedBySilhouette = (id: string) => !outlinedByBounds(id);
  const syncSelectionTargets = () => outlineHost.keepSelectionTargets(showOutlines ? outlinedBySilhouette : null);
  syncSelectionTargets();
  /** `force` publishes the silhouettes even when unchanged (a new selection or rebuilt meshes). */
  const syncSelectionOutlines = (force: boolean) => {
    const ids = showOutlines ? lastSelectedActorIds : [];
    const silhouettes = ids.filter(outlinedBySilhouette);
    if (force || silhouettes.length !== silhouetteActorIds.length || silhouettes.some((id, index) => id !== silhouetteActorIds[index])) {
      silhouetteActorIds = silhouettes;
      outlineHost.setSelection(silhouettes);
    }
    boundsOutlines.set(ids.filter(outlinedByBounds).flatMap((id) => {
      const origin = editorSync.meshForActor(id);
      // A placed Scene Layer element is outlined at least at the minimum it is tapped on.
      return origin ? [{ origin, visuals: editorSync.selectionMeshesForActor(id), minimum: slotted(id) }] : [];
    }));
  };
  const waterHandles = createWaterHandles(gizmos.layer, scene, {
    scheduler,
    viewportCssHeight: () => pointerCanvas().height,
    onCommit: (edit) => options.onComponentShapeEdit?.(edit),
  });
  onRollback(() => waterHandles.dispose());
  const splineHandles = createSplineHandles(gizmos.layer, scene, {
    scheduler,
    viewportCssHeight: () => pointerCanvas().height,
    onCommit: (edit) => options.onComponentShapeEdit?.(edit),
    onSelectionChange: () => attachSelectionGizmo(),
  });
  const deformerHandles = createDeformerHandles(gizmos.layer, scene, {
    scheduler,
    viewportCssHeight: () => pointerCanvas().height,
    onCommit: (edit) => options.onComponentShapeEdit?.(edit),
    onSelectionChange: () => attachSelectionGizmo(),
  });
  onRollback(() => deformerHandles.dispose());
  const pointHandles = (): ShapeHandlesHost<never>[] => [splineHandles, deformerHandles];
  // A selected spline or deformer point takes the translate gizmo until a viewport
  // tap outside the handles or a new selection returns it to the actor.
  /**
   * A slotted Scene Layer actor: its slot places and sizes it, so the 2D box only outlines it. A top-level one stays
   * editable under a Preview Size: its gestures run where it is drawn and commit as design poses.
   */
  const slotGestures = (id: string | null) => !id || !options.overlayTransformBox ? "edit"
    : overlaySlotGestures(editorSync.lastSceneActor(id), (actorId) => editorSync.lastSceneActor(actorId), (actorId) => editorSync.overlayContentSized(actorId));
  const slotted = (id: string) => slotGestures(id) === "outline";
  // The 2D transform box frames every selected root it acts on, not just the
  // one it attaches to: the others follow its drags through the multi-select
  // delta. Attached to a free root, it leaves slotted roots out (they only get
  // their selection outline); attached to a slotted one, every root is slotted
  // or locked and the box is one outline around them all.
  const selectionBoxVisuals = (attachId: string) => {
    if (!options.overlayTransformBox) return editorSync.selectionMeshesForActor(attachId);
    const free = !slotted(attachId);
    const roots = selectionGizmoRoots(lastSelectedActorIds, parentIdOf).filter((id) => !free || !slotted(id));
    if (roots.length < 2) return editorSync.selectionMeshesForActor(attachId);
    return roots.flatMap((id) => {
      const mesh = editorSync.meshForActor(id);
      if (!mesh) return [];
      return isText2DOverlayMesh(mesh) && id !== attachId ? [mesh] : editorSync.selectionMeshesForActor(id);
    });
  };
  // Locked actors are not pickable; keep the gizmo off them so lock is
  // more than a pick filter. Attach to the first pickable selection root
  // so a selected child is not the group handle when its parent is too.
  let readOnly = false;
  const attachable = (id: string) => {
    const mesh = editorSync.meshForActor(id);
    if (!mesh || readOnly) return false;
    const locked = editorSync.lastSceneActor(id)?.locked;
    if (locked) return false;
    return mesh.isPickable || isEditorModelPlaceholder(mesh);
  };
  // A selection that mixes free and slotted actors moves by a free one, so the slotted ones stay put.
  const selectionAttachId = () => pickGizmoAttachActorId(lastSelectedActorIds, parentIdOf, (id) => attachable(id) && !slotted(id)) ??
    pickGizmoAttachActorId(lastSelectedActorIds, parentIdOf, attachable);
  /** The visuals the gizmo was last attached with; the 2D box reads their bounds every frame. */
  let attachedVisuals: readonly AbstractMesh[] = [];
  let attachedGestures: ReturnType<typeof slotGestures> = "edit";
  const attachSelectionGizmo = () => {
    const point = splineHandles.selectedNode() ?? deformerHandles.selectedNode();
    if (point) {
      attachedVisuals = [];
      gizmos.attachTo(point, [], { tool: "translate" });
      return;
    }
    const attachId = selectionAttachId();
    attachedVisuals = attachId ? selectionBoxVisuals(attachId) : [];
    attachedGestures = slotGestures(attachId);
    gizmos.attachTo(attachId ? editorSync.meshForActor(attachId) : null, [...attachedVisuals], { overlayGestures: attachedGestures });
  };
  // An async visual (a texture, a model) replaces an actor's root mesh after the
  // scene applied: reattach so the gizmo moves and frames the live mesh, not the
  // disposed one. Mid-drag or on a selected point, the attachment stays.
  /**
   * Show Outlines also hides the orange guide frames around 2D areas: the grid's camera frame (`setFrameVisible`) and
   * Screen space Layer Component outlines, which a scene apply can rebuild, so they are swept after each one too. An
   * outline of a hidden actor or component stays hidden (`hiddenByEditorVisibility`).
   */
  let guideFramesHidden = false;
  const syncGuideFrames = () => {
    grid.setFrameVisible(showOutlines);
    if (showOutlines && !guideFramesHidden) return;
    for (const mesh of scene.meshes) if (isEditorGuideFrame(mesh)) mesh.isVisible = showOutlines && !hiddenByEditorVisibility(mesh);
    guideFramesHidden = !showOutlines;
  };
  const refreshSelectionGizmo = () => {
    if (!showOutlines) syncGuideFrames();
    if (lastSelectedActorIds.length === 0) return;
    // Components added or removed change how an actor is outlined; a rebuilt visual changes what its bounds read.
    syncSelectionOutlines(false);
    if (gizmos.isDragging()) return;
    if (splineHandles.selectedNode() ?? deformerHandles.selectedNode()) return;
    const attachId = selectionAttachId();
    const mesh = attachId ? editorSync.meshForActor(attachId) : null;
    const visuals = attachId ? selectionBoxVisuals(attachId) : [];
    const same = mesh === gizmos.attachedMesh() && visuals.length === attachedVisuals.length &&
      visuals.every((visual, index) => visual === attachedVisuals[index]) && slotGestures(attachId) === attachedGestures;
    if (!same) attachSelectionGizmo();
  };
  onRollback(() => splineHandles.dispose());
  const syncShapeHandles = (actorIds: readonly string[]) => {
    const selected = readOnly ? undefined : selectedShapeComponent(editorSync.serializedScene(), actorIds, lastSelectedComponentIds);
    const { actor, component } = selected ?? {};
    const kind = component ? waterKindForClass(component.classId) : null;
    waterHandles.attach(actor && component && kind ? {
      actorId: actor.id, componentId: component.id, kind,
      meshName: editorComponentMeshName(actor.id, component.id),
      properties: component.properties,
    } : null);
    splineHandles.attach(actor && component?.classId === "SplineComponent" ? {
      actorId: actor.id, componentId: component.id,
      meshName: editorComponentMeshName(actor.id, component.id), properties: component.properties,
    } : null);
    const deformerTarget = actor && component?.classId === DEFORMER_COMPONENT_CLASS_ID
      ? deformerTargetMesh(actor.components, parseDeformerProperties(component.properties).targetMeshComponentId) : undefined;
    deformerHandles.attach(actor && component && deformerTarget ? {
      actorId: actor.id, componentId: component.id,
      meshName: editorComponentMeshName(actor.id, deformerTarget.id), properties: component.properties,
      resolveMesh: () => editorSync.meshForComponent(actor.id, deformerTarget.id),
      preview: deformerBindings(actor.id, actor.components).some((binding) => binding.id === component.id),
    } : null);
  };

  // Game Camera turns look, fly, pan and zoom onto the Default Camera actor.
  const pilot = createGameCameraPilot({
    mode: () => cameraController.mode,
    target: () => {
      if (!previewGameCamera || readOnly || options.editorFlyEnabled?.() === false) return null;
      const sceneData = editorSync.serializedScene();
      const actor = sceneData ? sceneDefaultCameraActor(sceneData) : null;
      if (!actor || actor.locked) return null;
      const mesh = editorSync.meshForActor(actor.id);
      const camera = scene.activeCamera;
      if (!mesh || !camera || camera === cameraController.camera) return null;
      return { actorId: actor.id, mesh, camera };
    },
    onBegin: ({ mesh }) => unfreezeActorTree(mesh as Mesh),
    onMove: () => {
      const sceneData = editorSync.serializedScene();
      if (sceneData) syncAuthoredCamerasFromMeshes(scene, sceneData, (id) => editorSync.meshForActor(id));
      scheduler.invalidate("camera");
    },
    onCommit: ({ actorId, mesh }) => {
      freezeActorTree(mesh as Mesh);
      options.onPilotedActorMoveEnd?.({ actorId, ...readMeshLocalTransform(mesh) });
    },
  });
  onRollback(() => pilot.dispose());
  type NavigationFraming = ReturnType<EditorCameraController["captureFraming"]> & {
    pilot?: GameCameraPilotFraming | null;
  };
  const navigation: EditorCameraController = Object.assign(
    Object.create(cameraController) as EditorCameraController,
    {
      look: (deltaYaw: number, deltaPitch: number) =>
        pilot.active() ? pilot.look(deltaYaw, deltaPitch) : cameraController.look(deltaYaw, deltaPitch),
      orbit: (deltaYaw: number, deltaPitch: number) =>
        pilot.active() ? pilot.look(deltaYaw, deltaPitch) : cameraController.orbit(deltaYaw, deltaPitch),
      fly: (forward: number, right: number) =>
        pilot.active() ? pilot.fly(forward, right) : cameraController.fly(forward, right),
      pan: (deltaX: number, deltaY: number) =>
        pilot.active() ? pilot.pan(deltaX, deltaY) : cameraController.pan(deltaX, deltaY),
      zoom: (factor: number, pivot?: Parameters<EditorCameraController["zoom"]>[1]) =>
        pilot.active() ? pilot.zoom(factor) : cameraController.zoom(factor, pivot),
      captureFraming: (): NavigationFraming => ({
        ...cameraController.captureFraming(),
        pilot: pilot.captureFraming(),
      }),
      restoreFraming: (framing: NavigationFraming) => {
        if (framing.pilot) pilot.restoreFraming(framing.pilot);
        else cameraController.restoreFraming(framing);
      },
    },
  );
  // The joystick orbits with Pivot Around Center; a piloted camera flies.
  Object.defineProperty(navigation, "pivotAroundCenter", {
    get: () => !pilot.active() && cameraController.pivotAroundCenter,
  });
  const navigationActive = () => !previewGameCamera || pilot.active();

  /**
   * Tap picks read back one after another, each reported in order, so both taps of a double-click reach `onPickActor`
   * however long a read-back takes, and the last tap's pick is the last reported.
   */
  let tapPicks: Promise<unknown> = Promise.resolve();
  let tapInputClosed = false;
  const gestures = attachViewportGestures(canvas, navigation, {
    scheduler,
    editorCameraActive: navigationActive,
    blockLook: (x, y) =>
      gizmos.isDragging() || waterHandles.isDragging() || splineHandles.isDragging() || deformerHandles.isDragging() || gizmos.hitTest(x, y, pointerCanvas()),
    // A press inside the 2D box released in place selects what is under it; moved, it drags the box.
    tapsThrough: (x, y) =>
      !gizmos.isDragging() && !waterHandles.isDragging() && !splineHandles.isDragging() && !deformerHandles.isDragging() &&
      gizmos.tapsThrough(x, y, pointerCanvas()),
    dragSelectActive: () => options.dragSelectActive?.() === true,
    onPointer:
      options.sharedEngine || presentRtt
        ? (type, x, y, pointerId) => {
            gizmos.forwardPointer(type, x, y, {
              ...pointerCanvas(),
              pointerId,
            });
          }
        : undefined,
    onPress: (x, y) => {
      const mapped = mapCanvasPointer(scene, x, y, pointerCanvas());
      warmUp.press(mapped.x, mapped.y);
    },
    onTap: (x, y, tap) => {
      splineHandles.clearSelection();
      deformerHandles.clearSelection();
      const mapped = mapCanvasPointer(scene, x, y, pointerCanvas());
      const pick = tapPicks.then(() => pickActorMeshName(scene, mapped.x, mapped.y));
      tapPicks = pick.catch(() => undefined);
      void pick.then((meshName) => {
        // A disposed handle or scene drops a read-back still in flight.
        if (tapInputClosed || scene.isDisposed) return;
        const picked = meshName ? editorSync.actorForMesh(meshName) : null;
        // A 2D overlay selects by the drawn rectangles too, whatever the visual's opacity.
        const actorId = options.overlayTransformBox ? overlayTapActor(scene, editorSync, mapped.x, mapped.y, picked) : picked;
        options.onPickActor?.(actorId, { additive: tap?.additive === true, at: tap?.at ?? performance.now() });
      });
    },
    onMarqueeMove: options.onMarqueeMove,
    onDragSelectEnd: options.onDragSelectEnd,
    onMarquee: (rect) => {
      if (!options.onMarqueeSelect) return;
      const css = canvas.getBoundingClientRect();
      // Overlay layout planes and text roots draw nothing (visibility 0) yet are the actor.
      // A 2D overlay's element counts only where its clips leave it visible.
      const names = meshNamesInCanvasRect(scene, rect, css.width, css.height, options.overlayTransformBox === true
        ? { includeInvisible: true, accept: (mesh) => overlayMarqueeMeetsVisible(scene, mesh, rect, css.width, css.height) }
        : {});
      const actorIds = [
        ...new Set(
          names
            .map((name) => editorSync.actorForMesh(name))
            .filter((id): id is string => id !== null),
        ),
      ];
      options.onMarqueeSelect(actorIds);
    },
  });
  onRollback(() => gestures.dispose());
  /** A pointer was down on the view, which has not been idle since. */
  let pressed = false;
  const warmUp = new SelectionWarmUp({
    scene,
    outlines: outlineHost.view,
    outlined: () => outlineHost.outlinableMeshes(),
    rehearseGizmos: () => gizmos.rehearse(),
    overLimit: () => outlineHost.selectionOverLimit,
  });
  onRollback(() => warmUp.dispose());
  const flyKeys =
    typeof window === "undefined"
      ? null
      : attachViewportFlyKeys(window, navigation, canvas, {
          scheduler,
          speed: () => options.editorFlySpeed?.() ?? DEFAULT_FLY_SPEED,
          isEnabled: () =>
            navigationActive() && options.editorFlyEnabled?.() !== false,
          requestFrame: viewFrames?.request,
          cancelFrame: viewFrames?.cancel,
        });
  onRollback(() => flyKeys?.dispose());
  const zoomDrive = createViewportZoomDrive(navigation, {
    scheduler,
    isEnabled: navigationActive,
    instantStep: () => options.editorZoomInstant?.() === true,
    requestFrame: viewFrames?.request,
    cancelFrame: viewFrames?.cancel,
    // Only the editor camera clamps (3D radius, 2D half-height or pixel
    // zoom); a piloted camera never stalls. The pilot check runs last: it
    // resolves the Default Camera actor.
    atLimit: (direction) =>
      editorZoomAtLimit(
        cameraController.mode,
        direction,
        cameraController.camera.radius,
        cameraController.orthoHalfHeight(),
        cameraController.pixelZoom(),
        cameraController.isPixelPerfect(),
      ) && !pilot.active(),
  });
  onRollback(() => zoomDrive.dispose());
  // A handle being disposed takes no more input: a piloted move still waiting
  // for its commit lands now, and a tap pick still reading back is dropped.
  const disposeInput = () => {
    gestures.dispose();
    flyKeys?.dispose();
    zoomDrive.dispose();
    pilot.flush();
    pilot.dispose();
    tapInputClosed = true;
  };

  const editor: EditorTools = {
    camera: cameraController,
    navigation,
    zoomDrive,
    frames: viewFrames,
    gizmos,
    grid,
    selection,
    sync: editorSync,
    setViewportMode: (next: ViewportMode) => {
      cameraController.setMode(next);
      gizmos.setMode(next);
      grid.setMode(next);
      scheduler.invalidate("camera");
    },
    setViewportShadingMode: (next: ViewportShadingMode) => {
      viewportShading?.setMode(next);
      syncEditorOutlines();
      scheduler.invalidate("asset");
    },
    setShowOutlines: (visible: boolean) => {
      if (visible === showOutlines) return;
      showOutlines = visible;
      syncSelectionTargets();
      // What a selection draws changed for every mesh: it is prepared anew once the view is idle.
      warmUp.release();
      gizmos.setOverlayFrameVisible(visible);
      syncGuideFrames();
      syncSelectionOutlines(true);
      scheduler.invalidate("selection");
    },
    setSelectionWarmUpLimit: (bytes: number | null) => {
      outlineHost.limitSelectionTargets(bytes);
      // Within the limit again, the view draws a frame, after which the warm-up goes on.
      scheduler.invalidate("selection");
    },
    setDrawMeshCollision: (enabled: boolean) => {
      editorSync.setDrawMeshCollision(enabled);
      scheduler.invalidate("asset");
    },
    setLayerPreviews: (entries) => {
      layerPreviews?.set(entries);
      scheduler.invalidate("asset");
    },
    setOcclusionCulling: (enabled: boolean) => {
      allowSceneOcclusionCulling(scene, enabled ? "always" : "never");
      scheduler.invalidate("asset");
    },
    setPixelArtShown: (shown: boolean) => {
      setScenePixelArtShown(scene, shown);
      scheduler.invalidate("asset");
    },
    setPixelPerfect: (settings) => {
      const view = setDevicePixels(settings !== null);
      if (view.height !== null) cameraController.setCanvasHeight(view.height);
      cameraController.setPixelPerfect(settings ? { ...settings, pixelRatio: view.pixelRatio } : null);
    },
    setSortingLayers: (layers) => {
      editorSync.setSortingLayers(layers);
      scheduler.invalidate("asset");
    },
    overlayLayoutOptions: () => editorSync.overlayLayoutOptions(),
    setOverlayCanvas: (canvas) => {
      editorSync.setOverlayCanvas(canvas);
      attachSelectionGizmo();
      scheduler.invalidate("asset");
    },
    setCanvasGuides: (guides) => {
      canvasGuides.set(guides);
      scheduler.invalidate("selection");
    },
    setGridSettings: (settings) => {
      grid.setSpacing(settings.tileSize);
      grid.setSubdivisions(settings.tileSubdivisions);
      grid.setCameraBounds(settings.cameraBounds2D);
      if (typeof settings.showGrid === "boolean") {
        grid.setVisible(settings.showGrid);
      }
      scheduler.invalidate("asset");
    },
    refreshSelectionGizmo,
    setLinkedScaleActors: (actorIds) => {
      linkedScaleActorIds = new Set(actorIds);
      syncLinkedScale();
    },
    setReadOnly: (next) => {
      if (next === readOnly) return;
      readOnly = next;
      syncShapeHandles(lastSelectedActorIds);
      attachSelectionGizmo();
      scheduler.invalidate("selection");
    },
    setSelectedActors: (actorIds: string[]) => {
      if (actorIds.length !== lastSelectedActorIds.length || actorIds.some((id, index) => id !== lastSelectedActorIds[index])) lastSelectedComponentIds = [];
      lastSelectedActorIds = [...actorIds];
      syncSelectionOutlines(true);
      syncShapeHandles(actorIds);
      syncLinkedScale();
      attachSelectionGizmo();
      scheduler.invalidate("selection");
    },
    syncSelectionDebug: (options) => {
      debugOverlayInstance.sync(options);
      editorSync.setCollisionSelection(options);
      lastSelectedComponentIds = options.selectedComponentIds ?? [];
      syncShapeHandles(lastSelectedActorIds);
      scheduler.invalidate("selection");
    },
    setPreviewCanvas: (canvas) => {
      debugOverlayInstance.setPreviewCanvas(canvas);
    },
    frameActors: (actorIds) => {
      const sceneData = editorSync.serializedScene();
      const meshes = actorIds.flatMap((actorId) => {
        const mesh = editorSync.meshForActor(actorId);
        return mesh && !isSkyboxMesh(mesh) ? [{ actorId, mesh }] : [];
      });
      const mesh = meshes[0]?.mesh;
      if (!mesh) return;
      const bounds = combinedFramingBounds(meshes.map(({ actorId, mesh }) =>
        // An actor whose volume draws no mesh (a NavMesh) frames the volume it covers, not its icon.
        actorFramingBox(mesh, authoredActorFramingBounds(sceneData?.actors.find((actor) => actor.id === actorId), {
          bakedSurface: () => navMeshDebugSurfaceBounds(scene),
          navigationGeometry: () => staticGeometryBounds(sceneData?.actors ?? []),
        }))));
      const center = actorFramingTarget(mesh, bounds);
      if (cameraController.mode === "3d") {
        cameraController.frame(
          center,
          actorFramingRadius(mesh, { minZ: cameraController.camera.minZ, bounds }),
        );
      } else {
        cameraController.frameArea(center, bounds ? bounds.max.x - bounds.min.x : 0, bounds ? bounds.max.y - bounds.min.y : 0);
      }
    },
    visualBounds2D: (actorIds) => {
      let bounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
      for (const actorId of actorIds) {
        for (const mesh of editorSync.visualMeshesForActor(actorId)) {
          // What is not drawn (a Hidden or Collapsed Scene Layer element) is not measured, as Play's content bounds.
          if (!mesh.isEnabled() || !mesh.isVisible || mesh.getTotalVertices() === 0) continue;
          mesh.computeWorldMatrix(true);
          // Desired measures the laid-out content: render transforms move only what is drawn.
          const laidOut = renderLayoutWorldBounds(mesh);
          const min = { x: laidOut.minX, y: laidOut.minY }, max = { x: laidOut.maxX, y: laidOut.maxY };
          bounds = bounds
            ? {
                minX: Math.min(bounds.minX, min.x),
                minY: Math.min(bounds.minY, min.y),
                maxX: Math.max(bounds.maxX, max.x),
                maxY: Math.max(bounds.maxY, max.y),
              }
            : { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y };
        }
      }
      return bounds;
    },
    selectedActorTransforms,
    dropSelectedActors: (selectedActorIds, maxDistance) => {
      const sceneData = editorSync.serializedScene();
      return sceneData ? calculateEditorDropTransforms({
        // Slots place their actors; Drop moves only free ones.
        sceneData, selectedActorIds: selectedActorIds.filter((id) => !slotted(id)), maxDistance, meshForActor: (id) => editorSync.meshForActor(id),
        assets: { modelBytes: binding.modelBytes, modelSources: binding.modelSources, modelPayloads: binding.modelPayloads,
          spritePayloads: binding.spritePayloads, tilemaps: binding.tilemaps, tilesets: binding.tilesets,
          // A Scene Layer document's Sprites and Tilemaps measure in layer pixels, as the sync draws them.
          pixelsPerUnit: binding.pixelsPerUnit, layerSpace: editorSync.spriteCollisionAssets().layerSpace },
      }) : [];
    },
    attachedActorTransform: () => {
      const mesh = gizmos.attachedMesh();
      if (!mesh) return selectedActorTransforms()[0] ?? null;
      const actorId = editorSync.actorForMesh(mesh.name);
      if (!actorId) return null;
      return (
        selectedActorTransforms().find(
          (entry) => entry.actorId === actorId,
        ) ?? {
          actorId,
          ...readMeshLocalTransform(mesh),
        }
      );
    },
    setPreviewGameCamera: (enabled: boolean) => {
      if (!enabled) pilot.flush();
      previewGameCamera = enabled;
      editorSync.setGameCameraPreview(enabled, cameraController.camera);
      scheduler.invalidate("camera");
    },
    worldPositionAtClient: (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return worldPositionFromCanvas(
        cameraController.camera,
        clientX - rect.left,
        clientY - rect.top,
        { width: rect.width, height: rect.height },
        cameraController.mode,
      );
    },
    worldPositionAtViewCenter: () =>
      viewCenterWorldPosition(cameraController.camera, cameraController.mode),
    surfacePlacementAtClient: (clientX, clientY, maxDistance) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return surfacePlacementFromCanvas(
        scene,
        cameraController.camera,
        clientX - rect.left,
        clientY - rect.top,
        { width: rect.width, height: rect.height },
        cameraController.mode,
        maxDistance,
      );
    },
    surfacePlacementAtViewCenter: (maxDistance) =>
      surfacePlacementAtViewCenter(scene, cameraController.camera, cameraController.mode, maxDistance),
    restActorsOnSurface: (rests) => {
      const sceneData = editorSync.serializedScene();
      return sceneData
        ? calculateSurfaceRestTransforms({ sceneData, rests, meshForActor: (id) => editorSync.meshForActor(id) })
        : [];
    },
  };
  /** The drawn bounds of the static geometry a NavMesh bakes from by default: Mesh actors without a moving Rigid Body. */
  const staticGeometryBounds = (actors: readonly SerializedActor[]): FramingBounds | null => {
    let bounds: FramingBounds | null = null;
    for (const actor of actors) {
      if (!actor.components.some((component) => component.classId === "MeshComponent")) continue;
      const moving = actor.components.some((component) => component.classId === "RigidBodyComponent" && component.properties?.motionType !== "static");
      const mesh = moving ? null : editorSync.meshForActor(actor.id);
      if (!mesh) continue;
      const { min, max } = visualHierarchyBoundingVectors(mesh);
      if (!bounds) bounds = { min: min.clone(), max: max.clone() };
      else { Vector3.CheckExtends(min, bounds.min, bounds.max); Vector3.CheckExtends(max, bounds.min, bounds.max); }
    }
    return bounds;
  };

  return {
    editor,
    debugOverlay: debugOverlayInstance,
    disposeInput,
    selectedActorIds: () => lastSelectedActorIds,
    selectionWarmUp: {
      // From the first frame nothing asks for: a loaded view draws none before its loading dialog closes. A press is about
      // to pick, orbit or drag, and more may follow: their own work goes first, until the view is idle again.
      step: () => {
        if (gestures.pressed()) pressed = true;
        else if (pressed ? scheduler.isIdle() : scheduler.isUntouched()) { pressed = false; warmUp.step(); }
      },
      release: () => warmUp.release(),
      contextRestored: () => warmUp.contextRestored(),
      diagnostics: () => warmUp.diagnostics(),
      dispose: () => warmUp.dispose(),
    },
  };
}
