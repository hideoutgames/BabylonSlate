import { UNITS_PER_METRE } from "@haptic/core";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Gizmo } from "@babylonjs/core/Gizmos/gizmo";
import { PositionGizmo } from "@babylonjs/core/Gizmos/positionGizmo";
import { RotationGizmo } from "@babylonjs/core/Gizmos/rotationGizmo";
import { ScaleGizmo } from "@babylonjs/core/Gizmos/scaleGizmo";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, type Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateTorusVertexData } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import type { Scene } from "@babylonjs/core/scene";
import type { ViewportMode } from "@haptic/core";
import { mapCanvasPointer, type PointerCanvasSize } from "./pick-coords";
import type { RenderScheduler } from "./render-scheduler";
import { applyWorldDeltaToMesh } from "./gizmo-multi-select";
import { createOverlayTransformBox, type OverlayBoxGestures } from "./overlay-transform-box";
import { linkedAxisScale, type ScaleVector } from "./linked-axis-scale";
import { axisReversed } from "./render-transform";
import { ownedUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

export type GizmoTool = "none" | "translate" | "rotate" | "scale";

/**
 * Orientation of the translate and rotate handles: aligned to the world axes,
 * or to the attached mesh's own rotation. Scale always acts on local axes.
 */
export type GizmoSpace = "world" | "local";

type GizmoManipulator = "trs" | "overlay-box";

export interface GizmoSnapSettings {
  enabled: boolean;
  translate: number;
  rotateDeg: number;
  scale: number;
}

interface GizmoHostOptions {
  mode?: ViewportMode;
  tool?: GizmoTool;
  space?: GizmoSpace;
  scheduler?: Pick<RenderScheduler, "invalidate" | "acquireContinuous">;
  onDragStart?: () => void;
  onDrag?: () => void;
  onDragEnd?: () => void;
  /**
   * `overlay-box` is the SceneLayer 2D transform widget. World scenes stay
   * on Babylon Position/Rotation/Scale gizmos (`trs`).
   */
  manipulator?: GizmoManipulator;
  /** View-canvas CSS height for overlay-box 44px handles. */
  canvasCssHeight?: () => number;
  /** Coordinated views draw overlays after final output instead of relying on
   * Babylon's native camera callback, which FrameGraph does not emit. */
  registerOverlay?: (draw: (camera: Camera) => void) => () => void;
}

export interface GizmoHost {
  readonly tool: GizmoTool;
  readonly mode: ViewportMode;
  readonly space: GizmoSpace;
  readonly positionGizmo: PositionGizmo;
  readonly rotationGizmo: RotationGizmo;
  readonly scaleGizmo: ScaleGizmo;
  /** Shared utility layer, so other editor handles get the same picking and pointer routing. */
  readonly layer: UtilityLayerRenderer;
  setTool: (tool: GizmoTool) => void;
  setMode: (mode: ViewportMode) => void;
  setSpace: (space: GizmoSpace) => void;
  setSnap: (snap: GizmoSnapSettings) => void;
  /**
   * While linked, an X, Y or Z scale handle scales the other shown axes by
   * the same factor (`linkedAxisScale`), as the Inspector's linked Scale
   * field does, and the overlay box keeps its proportions. Off by default;
   * read when a drag starts.
   */
  setLinkedScale: (linked: boolean) => void;
  /** Show Outlines: whether the 2D box draws its frame (default on); its handles stay. No effect on the 3D gizmos. */
  setOverlayFrameVisible: (visible: boolean) => void;
  /**
   * `tool` overrides the active tool for this attachment (a spline point always translates); `overlayGestures`
   * `"outline"` makes the 2D box draw and take nothing (a slotted Scene Layer element, which only its bounds outline shows).
   */
  attachTo: (mesh: AbstractMesh | null, visuals?: AbstractMesh[], attach?: { tool?: GizmoTool; overlayGestures?: OverlayBoxGestures }) => void;
  attachedMesh: () => AbstractMesh | null;
  /**
   * Has the handles of every tool draw once in the view's next frame that finds their programs ready, at no size, so a
   * selection and another tool show them at once. No effect on the 2D box.
   */
  rehearse: () => void;
  /** True while a gizmo handle drag is in progress. */
  isDragging: () => boolean;
  /** Local axis an X, Y or Z scale handle is dragging (set before `onDragStart`); null otherwise. */
  scaleDragAxis: () => 0 | 1 | 2 | null;
  /** True when a gizmo handle sits under the canvas point. */
  hitTest: (
    canvasX: number,
    canvasY: number,
    canvas?: PointerCanvasSize,
  ) => boolean;
  /**
   * True when the gizmo part under the canvas point takes a press only to drag: the 2D transform box's interior. A
   * press there released in place is the viewport's tap (`ViewportGestureOptions.tapsThrough`).
   */
  tapsThrough: (
    canvasX: number,
    canvasY: number,
    canvas?: PointerCanvasSize,
  ) => boolean;
  /**
   * Drive PointerDragBehavior from a canvas that is not the Engine input
   * element (Scene registerView blit or Prefab RTT blit).
   */
  forwardPointer: (
    type: "down" | "move" | "up",
    canvasX: number,
    canvasY: number,
    canvas?: PointerCanvasSize & { pointerId?: number },
  ) => void;
  dispose: () => void;
}

/** Screen-space scale: smaller visuals; pick size lives on collider scales. */
const GIZMO_HANDLE_SCALE = 1.8;

/** Invisible pick meshes, scaled independently of the thin visual shafts. */
export const GIZMO_COLLIDER_SCALE = 2.5;

/**
 * Floor for Babylon's perspective gizmo `scaleRatio * depth`. Depth ~0 when the
 * attached mesh sits on the editor eye (default Camera actor).
 */
export const GIZMO_MIN_CAMERA_DISTANCE = 2 * UNITS_PER_METRE;

/**
 * Visible rotation ring tube multiplier (Babylon draws `0.005 × thickness`).
 * A thin line like the translate/scale shafts; picking does not use it.
 */
export const GIZMO_ROTATION_THICKNESS = 1.2;

/**
 * Invisible rotation pick torus multiplier (Babylon builds `0.03 × thickness`).
 * Fat enough for touch and centered on the visible ring's line.
 */
export const GIZMO_ROTATION_COLLIDER_THICKNESS = 8;

/**
 * Babylon's dragStrength already divides out the handle's screen scale, so a
 * drag across half the view scales by roughly 3× (larger values compound per
 * pointer event and make the handle unusable).
 */
const GIZMO_SCALE_SENSITIVITY = 1.5;

/** Visible translate cones and scale boxes only — not shafts. */
export const GIZMO_END_CAP_SCALE = 1.6;

/** Thinner than Babylon's default shaft thickness of 1. */
export const GIZMO_SHAFT_THICKNESS = 0.45;

const GIZMO_ROTATION_TESSELLATION = 64;

export const GIZMO_PLANAR_IDLE_ALPHA = 0.16;

export const GIZMO_PLANAR_HOVER_ALPHA = 0.42;

/**
 * Hardcoded to match chrome `--axis-x/y/z` (destructive / success / blue).
 * `packages/render` cannot read CSS tokens.
 */
export const GIZMO_AXIS_COLORS = {
  x: new Color3(0.86, 0.24, 0.22),
  y: new Color3(0.22, 0.68, 0.38),
  z: new Color3(0.28, 0.48, 0.86),
} as const;

/** Unlit center handle for uniform scale (Babylon octahedron). */
const GIZMO_UNIFORM_COLOR = new Color3(0.82, 0.84, 0.88);

interface GizmoAxisEnabledFlags {
  position: {
    x: boolean;
    y: boolean;
    z: boolean;
    /** YZ plane (includes Z). */
    xPlane: boolean;
    /** XZ plane (includes Z). */
    yPlane: boolean;
    /** XY plane. */
    zPlane: boolean;
  };
  rotation: { x: boolean; y: boolean; z: boolean };
  scale: { x: boolean; y: boolean; z: boolean; uniform: boolean };
}

/** Pure axis visibility for 2D/3D + tool — unit-tested without Babylon gizmos. */
export function gizmoAxisEnabledFlags(
  mode: ViewportMode,
  tool: GizmoTool,
): GizmoAxisEnabledFlags {
  const twoD = mode === "2d";
  const translate = tool === "translate";
  return {
    position: {
      x: translate,
      y: translate,
      z: translate && !twoD,
      xPlane: translate && !twoD,
      yPlane: translate && !twoD,
      zPlane: translate,
    },
    rotation: {
      x: tool === "rotate" && !twoD,
      y: tool === "rotate" && !twoD,
      z: tool === "rotate",
    },
    scale: {
      x: tool === "scale",
      y: tool === "scale",
      z: tool === "scale" && !twoD,
      uniform: tool === "scale",
    },
  };
}

/**
 * Clamp Babylon's perspective gizmo scale so handles stay pickable when the
 * attached mesh is on (or behind) the editor camera.
 */
export function clampGizmoScreenScale(
  currentScale: number,
  scaleRatio: number,
): number {
  const minAbs = Math.abs(scaleRatio) * GIZMO_MIN_CAMERA_DISTANCE;
  if (!Number.isFinite(currentScale) || Math.abs(currentScale) < minAbs) {
    return (Math.sign(currentScale) || 1) * minAbs;
  }
  return currentScale;
}

/** World axes a translate handle moves: an axis arrow one, a plane square two. */
type TranslateDragAxes = { x: boolean; y: boolean; z: boolean };

/**
 * Move snap is grid-absolute: each axis the handle drags lands on a multiple
 * of `step` in world space, while the other axes keep their exact start value
 * (float drift from repeated world/local conversion never snaps them).
 */
function snapDraggedPositionToGrid(
  free: { x: number; y: number; z: number },
  start: { x: number; y: number; z: number },
  step: number,
  axes: TranslateDragAxes,
  result: Vector3,
): Vector3 {
  return result.set(
    axes.x ? Math.round(free.x / step) * step : start.x,
    axes.y ? Math.round(free.y / step) * step : start.y,
    axes.z ? Math.round(free.z / step) * step : start.z,
  );
}

function brighten(color: Color3, amount = 0.38): Color3 {
  return new Color3(
    Math.min(1, color.r + (1 - color.r) * amount),
    Math.min(1, color.g + (1 - color.g) * amount),
    Math.min(1, color.b + (1 - color.b) * amount),
  );
}

/** Gizmo handles from both sides, without fog: editor helpers draw unfogged. */
const GIZMO_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "helper" };

/** The material slots Babylon's gizmos swap on their meshes for idle, hover and disabled. */
interface GizmoMaterialSlots {
  _coloredMaterial: StandardMaterial | NodeMaterial;
  _hoverMaterial: StandardMaterial | NodeMaterial;
  _disableMaterial: StandardMaterial | NodeMaterial;
}
const SLOTS = ["_coloredMaterial", "_hoverMaterial", "_disableMaterial"] as const;

/** Babylon's gizmo axis caches: the materials each handle's meshes swap between. */
interface GizmoAxisCache {
  material: Material;
  hoverMaterial: Material;
  disableMaterial: Material;
}

function gizmoUnlitMaterial(scene: Scene, color: Color3, alpha: number): NodeMaterial {
  const material = ownedUnlitMaterial(scene, GIZMO_MATERIAL, {
    texture: null, color: [color.r, color.g, color.b], alpha, cutoff: 0, blend: false, textureAlpha: false, twoSided: false,
  });
  // Babylon's gizmos copy the material's `diffuseColor` to their line meshes.
  (material as unknown as { diffuseColor: Color3 }).diffuseColor = color.clone();
  return material;
}

/**
 * Gives a gizmo's idle, hover and disabled slots unlit Materials of their own (each its colour and alpha), recording
 * which Standard material each replaces for the meshes and axis caches still holding it.
 */
function styleUnlitAxis(
  gizmo: object,
  replaced: Map<Material, Material>,
  color: Color3,
  alpha = 1,
  hoverAlpha = alpha,
): void {
  const slots = gizmo as unknown as GizmoMaterialSlots;
  const disabled = slots._disableMaterial as StandardMaterial;
  const fills: Record<(typeof SLOTS)[number], [Color3, number]> = {
    _coloredMaterial: [color, alpha],
    _hoverMaterial: [brighten(color), hoverAlpha],
    _disableMaterial: [disabled.diffuseColor, disabled.alpha],
  };
  for (const slot of SLOTS) {
    const previous = slots[slot];
    const [fill, fillAlpha] = fills[slot];
    const material = gizmoUnlitMaterial(previous.getScene(), fill, fillAlpha);
    replaced.set(previous, material);
    slots[slot] = material;
  }
}

function styleEditorGizmos(
  layer: UtilityLayerRenderer,
  position: PositionGizmo,
  rotation: RotationGizmo,
  scale: ScaleGizmo,
): void {
  const axes = [
    {
      color: GIZMO_AXIS_COLORS.x,
      drag: position.xGizmo,
      plane: position.xPlaneGizmo,
      rot: rotation.xGizmo,
      scaleAxis: scale.xGizmo,
    },
    {
      color: GIZMO_AXIS_COLORS.y,
      drag: position.yGizmo,
      plane: position.yPlaneGizmo,
      rot: rotation.yGizmo,
      scaleAxis: scale.yGizmo,
    },
    {
      color: GIZMO_AXIS_COLORS.z,
      drag: position.zGizmo,
      plane: position.zPlaneGizmo,
      rot: rotation.zGizmo,
      scaleAxis: scale.zGizmo,
    },
  ] as const;
  const replaced = new Map<Material, Material>();
  for (const axis of axes) {
    styleUnlitAxis(axis.drag, replaced, axis.color);
    styleUnlitAxis(axis.rot, replaced, axis.color);
    styleUnlitAxis(axis.scaleAxis, replaced, axis.color);
    styleUnlitAxis(axis.plane, replaced, axis.color, GIZMO_PLANAR_IDLE_ALPHA, GIZMO_PLANAR_HOVER_ALPHA);
  }
  styleUnlitAxis(scale, replaced, GIZMO_UNIFORM_COLOR);
  styleUnlitAxis(scale.uniformScaleGizmo, replaced, GIZMO_UNIFORM_COLOR);
  // The parent gizmos' axis caches and the handle meshes hold the Standard materials they were built with.
  for (const gizmo of [position, rotation, scale]) {
    const caches = (gizmo as unknown as { _gizmoAxisCache: Map<unknown, GizmoAxisCache> })._gizmoAxisCache;
    for (const cache of caches.values()) {
      cache.material = replaced.get(cache.material) ?? cache.material;
      cache.hoverMaterial = replaced.get(cache.hoverMaterial) ?? cache.hoverMaterial;
      cache.disableMaterial = replaced.get(cache.disableMaterial) ?? cache.disableMaterial;
    }
  }
  for (const mesh of layer.utilityLayerScene.meshes) {
    const material = mesh.material && replaced.get(mesh.material);
    if (material) mesh.material = material;
  }
  for (const previous of replaced.keys()) previous.dispose();
}

function isLeafMesh(mesh: AbstractMesh): boolean {
  return mesh.getChildMeshes().length === 0;
}

/** Translate arrow heads sit at z=0.3; shafts sit closer to the origin. */
function isTranslateCone(mesh: AbstractMesh): boolean {
  return mesh.name === "cylinder" && Math.abs(mesh.position.z - 0.3) < 0.02;
}

function enlargeGizmoTouchTargets(root: AbstractMesh): void {
  for (const mesh of root.getChildMeshes()) {
    if (!isLeafMesh(mesh)) continue;
    if (mesh.visibility === 0) {
      // Uniform torus scale would grow the ring off the visible line.
      if (mesh.name === "ignore") continue;
      mesh.scaling.scaleInPlace(GIZMO_COLLIDER_SCALE);
      if (mesh.name === "cylinder" && !isTranslateCone(mesh)) {
        // A shaft starts at the gizmo's center. Scaled about its middle, its collider would come out behind the center and
        // take presses on the arrow drawn there, so it starts at the center too and keeps the end it has by that scale.
        const reach = (1 + GIZMO_COLLIDER_SCALE) / 2;
        mesh.scaling.y *= reach / GIZMO_COLLIDER_SCALE;
        mesh.position.z *= reach;
      }
    } else if (mesh.name === "yPosMesh" || isTranslateCone(mesh)) {
      mesh.scaling.scaleInPlace(GIZMO_END_CAP_SCALE);
    }
  }
}

/** The world scale of a local axis, without its sign. */
function axisLength(world: Matrix, axis: 0 | 1 | 2): number {
  const row = axis * 4;
  return Math.hypot(world.m[row]!, world.m[row + 1]!, world.m[row + 2]!);
}

/** The drawn torus: an unnamed leaf (the pick torus is "ignore", the drag disc "rotationDisplay"). */
function isRotationRing(mesh: AbstractMesh): mesh is Mesh {
  return (
    mesh instanceof Mesh &&
    isLeafMesh(mesh) &&
    mesh.visibility > 0 &&
    mesh.name === ""
  );
}

/**
 * Babylon builds the visible torus and its pick torus from one thickness.
 * Keep the fat collider for touch and rebuild the drawn ring as a thin tube on
 * the same center line, so the touch target does not move off the line.
 */
function thinRotationRings(rotation: RotationGizmo): void {
  for (const axis of [rotation.xGizmo, rotation.yGizmo, rotation.zGizmo]) {
    for (const mesh of axis._rootMesh.getChildMeshes()) {
      if (!isRotationRing(mesh)) continue;
      const extend = mesh.getBoundingInfo().boundingBox.extendSize;
      const tubeRadius = Math.min(extend.x, extend.y, extend.z);
      const ringRadius = Math.max(extend.x, extend.y, extend.z) - tubeRadius;
      CreateTorusVertexData({
        diameter: ringRadius * 2,
        thickness: 0.005 * GIZMO_ROTATION_THICKNESS,
        tessellation: GIZMO_ROTATION_TESSELLATION,
      }).applyToMesh(mesh);
    }
  }
}

/**
 * Translate / rotate / scale gizmos on a utility layer, with the axis set
 * filtered by viewport mode: 2D exposes XY translate plus the XY plane, Z rotate
 * and XY scale, and hides the Z arrow and YZ/XZ planes rather than merely
 * ignoring them (engineplan §13.1).
 */
export function createGizmoHost(
  scene: Scene,
  options: GizmoHostOptions = {},
): GizmoHost {
  const layer = new UtilityLayerRenderer(scene, true, !!options.registerOverlay);
  layer.utilityLayerScene.onBeforeDrawPhaseObservable.add(() => {
    if (layer.utilityLayerScene.activeCamera?.outputRenderTarget) {
      // Babylon's camera RTT clear path ignores depth-only auto-clears when
      // autoClear is false. Preserve the world color, but draw handles on top.
      scene.getEngine().clear(null, false, true, true);
    }
  });

  // A drag writes a mirrored actor's scale back with its own signs, not as a turn and another mirrored axis.
  Gizmo.PreserveScaling = true;
  Gizmo.UseAbsoluteScaling = false;
  const position = new PositionGizmo(layer, GIZMO_SHAFT_THICKNESS);
  const rotation = new RotationGizmo(
    layer,
    GIZMO_ROTATION_TESSELLATION,
    false,
    GIZMO_ROTATION_COLLIDER_THICKNESS,
  );
  thinRotationRings(rotation);
  const scale = new ScaleGizmo(layer, GIZMO_SHAFT_THICKNESS);
  const gizmos = [position, rotation, scale];

  for (const gizmo of [position, rotation]) {
    gizmo.scaleRatio = GIZMO_HANDLE_SCALE;
  }
  scale.scaleRatio = GIZMO_HANDLE_SCALE;
  scale.sensitivity = GIZMO_SCALE_SENSITIVITY;
  // Snapped scale steps linearly (1.1, 1.2, …) instead of compounding.
  scale.incrementalSnap = true;
  position.planarGizmoEnabled = true;
  styleEditorGizmos(layer, position, rotation, scale);

  let tool: GizmoTool = options.tool ?? "translate";
  let mode: ViewportMode = options.mode ?? "3d";
  let space: GizmoSpace = options.space ?? "world";
  let snapSettings: GizmoSnapSettings | null = null;
  const manipulator = options.manipulator ?? "trs";
  let attached: AbstractMesh | null = null;
  let overlayVisuals: AbstractMesh[] = [];
  let forcedTool: GizmoTool | null = null;
  let overlayGestures: OverlayBoxGestures = "edit";
  const activeTool = () => forcedTool ?? tool;
  const overlay = () => manipulator === "overlay-box" && !forcedTool;
  let releaseLease: (() => void) | null = null;
  let dragging = false;
  let translateSnap = 0;
  // World axes each translate handle moves; rotate and scale handles never snap here.
  const translateAxes = new Map<object, TranslateDragAxes>([
    [position.xGizmo, { x: true, y: false, z: false }],
    [position.yGizmo, { x: false, y: true, z: false }],
    [position.zGizmo, { x: false, y: false, z: true }],
    [position.xPlaneGizmo, { x: false, y: true, z: true }],
    [position.yPlaneGizmo, { x: true, y: false, z: true }],
    [position.zPlaneGizmo, { x: true, y: true, z: false }],
  ]);
  // Unsnapped world position the pointer has dragged to, plus the last
  // snapped position written back (Babylon adds each delta to the mesh).
  let snapDrag: { start: Vector3; free: Vector3; last: Vector3; axes: TranslateDragAxes } | null = null;
  const dragTranslation = new Vector3();
  let linkedScale = false;
  const scaleAxes = new Map<object, 0 | 1 | 2>([
    [scale.xGizmo, 0],
    [scale.yGizmo, 1],
    [scale.zGizmo, 2],
  ]);
  const scaleHandles = new Set<object>([...scaleAxes.keys(), scale.uniformScaleGizmo]);
  /** What the last step of a snapped scale drag has added since its start, 0 within the first step (`incrementalSnap`). */
  let snappedScale = 0;
  for (const handle of [scale.xGizmo, scale.yGizmo, scale.zGizmo, scale.uniformScaleGizmo]) {
    handle.onSnapObservable.add(({ snapDistance }) => { snappedScale = snapDistance; });
  }
  // Babylon scales only the dragged local axis; a linked drag then rescales
  // the other axes from their drag-start values after each of its steps.
  let linkedScaleDrag: { axis: 0 | 1 | 2; start: ScaleVector } | null = null;
  /** Local axis of the X, Y or Z scale handle being dragged. */
  let activeScaleAxis: 0 | 1 | 2 | null = null;

  /** The dragged mesh's pose when its drag began, which `keepDraggedPose` holds it to. */
  let dragPose: { mesh: AbstractMesh; handle: object; world: Matrix; turn: Vector3; quaternion: Quaternion | null; scaling: Vector3 } | null = null;

  /**
   * After each step Babylon reads the mesh's turn and scale back from the matrix it wrote, which shows no turn for a
   * scale of 0 and the wrong one for a scale the step took past zero. So a move keeps both and a scale keeps the turn,
   * mirroring an axis that came out reversed (or that snapped steps, which Babylon applies without a sign, took past
   * zero); a flat mesh that turned is read back by the axes it has left.
   */
  const keepDraggedPose = () => {
    if (!dragPose || attached !== dragPose.mesh) return;
    const { mesh, handle, world, turn, quaternion, scaling } = dragPose;
    const scales = scaleHandles.has(handle), turns = !scales && !translateAxes.has(handle);
    if (turns && scaling.x !== 0 && scaling.y !== 0 && scaling.z !== 0) return;
    const written = mesh.getWorldMatrix().clone();
    const sizes = mesh.scaling.clone();
    if (quaternion && mesh.rotationQuaternion) mesh.rotationQuaternion.copyFrom(quaternion);
    else mesh.rotation.copyFrom(turn);
    mesh.scaling.copyFrom(scaling);
    if (turns) applyWorldDeltaToMesh(mesh, written, Matrix.IdentityReadOnly);
    if (scales) {
      const added = snappedScale;
      snappedScale = 0;
      const scaled = (axis: 0 | 1 | 2, size: number, start: number) => {
        if (scale.snapDistance === 0) return Math.abs(size) * ((start < 0) !== axisReversed(world, written, axis) ? -1 : 1);
        // Steps are of the world scale; the uniform handle's go along the diagonal.
        const steps = handle === scale.uniformScaleGizmo ? added / Math.sqrt(3) : scaleAxes.get(handle) === axis ? added : 0;
        const drawn = axisLength(world, axis);
        return drawn === 0 ? Math.abs(size) * Math.sign(steps) : start * (1 + steps / drawn);
      };
      mesh.scaling.set(scaled(0, sizes.x, scaling.x), scaled(1, sizes.y, scaling.y), scaled(2, sizes.z, scaling.z));
    }
    mesh.computeWorldMatrix(true);
  };

  const linkScaleDrag = () => {
    const mesh = scale.attachedMesh;
    if (!linkedScaleDrag || !mesh) return;
    const { axis, start } = linkedScaleDrag;
    const value = axis === 0 ? mesh.scaling.x : axis === 1 ? mesh.scaling.y : mesh.scaling.z;
    mesh.scaling.set(...linkedAxisScale(start, axis, value, mode));
    mesh.computeWorldMatrix(true);
  };

  const snapTranslateDrag = () => {
    const mesh = position.attachedMesh;
    if (!snapDrag || !mesh) return;
    mesh.computeWorldMatrix(true).getTranslationToRef(dragTranslation);
    snapDrag.free.addInPlace(dragTranslation).subtractInPlace(snapDrag.last);
    snapDraggedPositionToGrid(snapDrag.free, snapDrag.start, translateSnap, snapDrag.axes, snapDrag.last);
    mesh.setAbsolutePosition(snapDrag.last);
    mesh.computeWorldMatrix(true);
  };

  // `handle` is the axis or plane gizmo dragged; the overlay box passes null.
  const startDrag = (handle: object | null) => {
    dragging = true;
    const mesh = position.attachedMesh;
    const axes = handle ? translateAxes.get(handle) : undefined;
    snapDrag =
      translateSnap > 0 && mesh && axes
        ? (() => {
            const start = mesh.computeWorldMatrix(true).getTranslation();
            return { start, free: start.clone(), last: start.clone(), axes };
          })()
        : null;
    snappedScale = 0;
    dragPose = handle && attached
      ? { mesh: attached, handle, world: attached.computeWorldMatrix(true).clone(), turn: attached.rotation.clone(),
        quaternion: attached.rotationQuaternion?.clone() ?? null, scaling: attached.scaling.clone() }
      : null;
    const scaleAxis = handle ? scaleAxes.get(handle) : undefined;
    activeScaleAxis = scaleAxis ?? null;
    const scaled = scale.attachedMesh;
    linkedScaleDrag =
      linkedScale && scaled && scaleAxis !== undefined
        ? { axis: scaleAxis, start: [scaled.scaling.x, scaled.scaling.y, scaled.scaling.z] }
        : null;
    releaseLease ??= options.scheduler?.acquireContinuous("gizmo") ?? null;
    options.onDragStart?.();
  };

  const endDrag = () => {
    dragging = false;
    dragPose = null;
    snapDrag = null;
    linkedScaleDrag = null;
    activeScaleAxis = null;
    releaseLease?.();
    releaseLease = null;
    options.scheduler?.invalidate("gizmo");
    options.onDragEnd?.();
  };

  const drag = () => {
    keepDraggedPose();
    snapTranslateDrag();
    linkScaleDrag();
    options.scheduler?.invalidate("gizmo");
    options.onDrag?.();
  };

  const axisHandles = [
    position.xGizmo,
    position.yGizmo,
    position.zGizmo,
    position.xPlaneGizmo,
    position.yPlaneGizmo,
    position.zPlaneGizmo,
    rotation.xGizmo,
    rotation.yGizmo,
    rotation.zGizmo,
    scale.xGizmo,
    scale.yGizmo,
    scale.zGizmo,
    scale.uniformScaleGizmo,
  ];
  for (const axis of axisHandles) {
    enlargeGizmoTouchTargets(axis._rootMesh);
    axis.dragBehavior.onDragStartObservable.add(() => startDrag(axis));
    axis.dragBehavior.onDragObservable.add(drag);
    axis.dragBehavior.onDragEndObservable.add(endDrag);
  }

  /** The hidden handles this frame draws at no size (`beginRehearsal`). */
  const rehearsed = new Set<Mesh>();
  // Babylon rescales the handles only while a gizmo is attached, in an observer that runs before this one.
  const clampHandleScale = () => {
    if (!attached) return;
    for (const axis of axisHandles) {
      const mesh = axis._rootMesh;
      if (rehearsed.has(mesh)) continue;
      mesh.scaling.set(
        clampGizmoScreenScale(mesh.scaling.x, axis.scaleRatio),
        clampGizmoScreenScale(mesh.scaling.y, axis.scaleRatio),
        clampGizmoScreenScale(mesh.scaling.z, axis.scaleRatio),
      );
    }
  };
  const scaleObserver = layer.utilityLayerScene.onBeforeRenderObservable.add(
    clampHandleScale,
  );

  const applyAxisVisibility = () => {
    if (overlay()) {
      position.xGizmo.isEnabled = false;
      position.yGizmo.isEnabled = false;
      position.zGizmo.isEnabled = false;
      position.xPlaneGizmo.isEnabled = false;
      position.yPlaneGizmo.isEnabled = false;
      position.zPlaneGizmo.isEnabled = false;
      rotation.xGizmo.isEnabled = false;
      rotation.yGizmo.isEnabled = false;
      rotation.zGizmo.isEnabled = false;
      scale.xGizmo.isEnabled = false;
      scale.yGizmo.isEnabled = false;
      scale.zGizmo.isEnabled = false;
      scale.uniformScaleGizmo.isEnabled = false;
      return;
    }
    const flags = gizmoAxisEnabledFlags(mode, activeTool());
    position.xGizmo.isEnabled = flags.position.x;
    position.yGizmo.isEnabled = flags.position.y;
    position.zGizmo.isEnabled = flags.position.z;
    position.xPlaneGizmo.isEnabled = flags.position.xPlane;
    position.yPlaneGizmo.isEnabled = flags.position.yPlane;
    position.zPlaneGizmo.isEnabled = flags.position.zPlane;
    rotation.xGizmo.isEnabled = flags.rotation.x;
    rotation.yGizmo.isEnabled = flags.rotation.y;
    rotation.zGizmo.isEnabled = flags.rotation.z;
    scale.xGizmo.isEnabled = flags.scale.x;
    scale.yGizmo.isEnabled = flags.scale.y;
    scale.zGizmo.isEnabled = flags.scale.z;
    scale.uniformScaleGizmo.isEnabled = flags.scale.uniform;
  };

  const applySnap = () => {
    const snap = snapSettings;
    const translate =
      snap?.enabled && snap.translate > 0 ? snap.translate : 0;
    // World space snaps to the world grid in snapTranslateDrag, so the gizmo
    // drags freely. A local axis crosses that grid diagonally, so local space
    // keeps Babylon's drag-relative steps along the handle instead.
    translateSnap = space === "world" ? translate : 0;
    position.snapDistance = space === "local" ? translate : 0;
    rotation.snapDistance = snap?.enabled
      ? (snap.rotateDeg * Math.PI) / 180
      : 0;
    scale.snapDistance = snap?.enabled ? snap.scale : 0;
  };

  const applySpace = () => {
    const local = space === "local";
    position.updateGizmoRotationToMatchAttachedMesh = local;
    rotation.updateGizmoRotationToMatchAttachedMesh = local;
    applySnap();
    options.scheduler?.invalidate("gizmo");
  };

  applySpace();

  const overlayBox =
    manipulator === "overlay-box"
      ? createOverlayTransformBox(layer, scene, {
          scheduler: options.scheduler,
          canvasCssHeight: options.canvasCssHeight,
          onDragStart: () => startDrag(null),
          onDrag: drag,
          onDragEnd: endDrag,
        })
      : null;

  const applyAttachment = () => {
    const current = activeTool();
    if (overlay()) {
      position.attachedMesh = null;
      rotation.attachedMesh = null;
      scale.attachedMesh = null;
      overlayBox?.attachTo(attached, overlayVisuals, overlayGestures);
    } else {
      position.attachedMesh = current === "translate" ? attached : null;
      rotation.attachedMesh = current === "rotate" ? attached : null;
      scale.attachedMesh = current === "scale" ? attached : null;
      overlayBox?.attachTo(null);
    }
    applyAxisVisibility();
    options.scheduler?.invalidate("gizmo");
  };

  applyAttachment();

  /** `rehearse` was asked for and no frame has drawn it yet. */
  let rehearsalDue = false;
  /** Shows every handle that is hidden at no size for one draw, once their programs are ready; returns how to end it. */
  const beginRehearsal = (camera: Camera): (() => void) | null => {
    if (!rehearsalDue || dragging) return null;
    const engine = scene.getEngine(), pass = engine.currentRenderPassId;
    // What is attached already draws its own.
    const roots = axisHandles.map((axis) => axis._rootMesh).filter((root) => !root.isEnabled(false));
    const drawn = roots.flatMap((root) => root.getChildMeshes()).filter((mesh) => mesh.visibility > 0 && mesh.isVisible && mesh.getTotalVertices() > 0);
    engine.currentRenderPassId = camera.renderPassId;
    let ready = true;
    // Every one is asked, so each missing program starts compiling.
    try { for (const mesh of drawn) ready = mesh.isReady(true) && ready; }
    finally { engine.currentRenderPassId = pass; }
    if (!ready) return null;
    rehearsalDue = false;
    const scales = roots.map((root) => root.scaling.clone());
    const always = drawn.map((mesh) => mesh.alwaysSelectAsActiveMesh);
    for (const root of roots) { root.setEnabled(true); root.scaling.setAll(0); rehearsed.add(root); }
    for (const mesh of drawn) mesh.alwaysSelectAsActiveMesh = true;
    return () => {
      roots.forEach((root, index) => { root.setEnabled(false); root.scaling.copyFrom(scales[index]!); });
      rehearsed.clear();
      drawn.forEach((mesh, index) => { mesh.alwaysSelectAsActiveMesh = always[index]!; });
    };
  };

  const detachOverlay = options.registerOverlay?.((camera) => {
    layer.setRenderCamera(camera);
    const engine = scene.getEngine();
    const cameraScene = camera._scene;
    const leftScene = camera.leftCamera?._scene;
    const rightScene = camera.rightCamera?._scene;
    const target = engine._currentRenderTarget;
    const viewport = engine.currentViewport;
    const width = engine.getRenderWidth();
    const height = engine.getRenderHeight();
    const renderPass = engine.currentRenderPassId;
    const endRehearsal = beginRehearsal(camera);
    try {
      // Uses the selected camera's output target; preserves world color.
      layer.render();
    } finally {
      endRehearsal?.();
      // Babylon temporarily borrows the camera but does not restore its Scene
      // if a utility draw throws. Never strand the shared Engine/view owner.
      camera._scene = cameraScene;
      if (camera.leftCamera && leftScene) camera.leftCamera._scene = leftScene;
      if (camera.rightCamera && rightScene) camera.rightCamera._scene = rightScene;
      engine.currentRenderPassId = renderPass;
      if (engine._currentRenderTarget !== target) {
        if (target) engine.bindFramebuffer(target);
        else engine.restoreDefaultFramebuffer();
      }
      engine.setViewport(viewport ?? camera.viewport, width, height);
      scene.resetCachedMaterial();
    }
  });

  return {
    get tool() {
      return tool;
    },
    get mode() {
      return mode;
    },
    get space() {
      return space;
    },
    positionGizmo: position,
    rotationGizmo: rotation,
    scaleGizmo: scale,
    layer,
    setTool: (next: GizmoTool) => {
      if (next === tool) return;
      tool = next;
      applyAttachment();
    },
    setMode: (next: ViewportMode) => {
      if (next === mode) return;
      mode = next;
      applyAttachment();
    },
    setSpace: (next: GizmoSpace) => {
      if (next === space) return;
      space = next;
      applySpace();
    },
    setSnap: (snap: GizmoSnapSettings) => {
      snapSettings = { ...snap };
      applySnap();
      overlayBox?.setSnap(snap);
    },
    setLinkedScale: (linked: boolean) => {
      linkedScale = linked;
      overlayBox?.setLinkedScale(linked);
    },
    setOverlayFrameVisible: (visible: boolean) => {
      overlayBox?.setFrameVisible(visible);
    },
    attachTo: (mesh, visuals, attach) => {
      attached = mesh;
      overlayVisuals = visuals ? [...visuals] : [];
      forcedTool = mesh ? attach?.tool ?? null : null;
      overlayGestures = mesh ? attach?.overlayGestures ?? "edit" : "edit";
      applyAttachment();
    },
    attachedMesh: () => attached,
    rehearse: () => { rehearsalDue = manipulator === "trs"; },
    isDragging: () => dragging || overlayBox?.isDragging() === true,
    scaleDragAxis: () => activeScaleAxis,
    hitTest: (canvasX, canvasY, canvasSize) => {
      const mapped = mapCanvasPointer(scene, canvasX, canvasY, canvasSize);
      const pick = layer.utilityLayerScene.pick(mapped.x, mapped.y);
      return pick?.hit === true;
    },
    tapsThrough: (canvasX, canvasY, canvasSize) => {
      if (!overlayBox) return false;
      const mapped = mapCanvasPointer(scene, canvasX, canvasY, canvasSize);
      const pick = layer.utilityLayerScene.pick(mapped.x, mapped.y);
      return pick?.hit === true && overlayBox.tapsThrough(pick.pickedMesh);
    },
    forwardPointer: (type, canvasX, canvasY, canvasSize) => {
      const mapped = mapCanvasPointer(scene, canvasX, canvasY, canvasSize);
      scene.pointerX = mapped.x;
      scene.pointerY = mapped.y;
      const pick = layer.utilityLayerScene.pick(mapped.x, mapped.y);
      const pointerEventInit = {
        pointerId: canvasSize?.pointerId ?? 1,
        button: 0,
      };
      if (type === "down") {
        scene.simulatePointerDown(pick, pointerEventInit);
        return;
      }
      if (type === "move") {
        scene.simulatePointerMove(pick, pointerEventInit);
        return;
      }
      scene.simulatePointerUp(pick, pointerEventInit);
    },
    dispose: () => {
      detachOverlay?.();
      releaseLease?.();
      releaseLease = null;
      overlayBox?.dispose();
      if (scaleObserver) {
        layer.utilityLayerScene.onBeforeRenderObservable.remove(scaleObserver);
      }
      for (const gizmo of gizmos) {
        gizmo.dispose();
      }
      layer.dispose();
    },
  };
}
