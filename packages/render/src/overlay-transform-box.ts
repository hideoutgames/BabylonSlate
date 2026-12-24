import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import {
  Matrix,
  Quaternion,
  Vector3,
} from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { setUnlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";
import { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import { OVERLAY_SURFACE_SIZE, text2DWrapForDrawnSize } from "@haptic/core";
import { SELECTION_COLOR } from "./selection-style";
import type { RenderScheduler } from "./render-scheduler";
import { overlayMinTargetWorldSize } from "./overlay-touch-target";
import { linkedAxisScale } from "./linked-axis-scale";
import { decomposeWorldAsAuthored, parentScaleSignsToRef, renderLayoutWorldCorners, renderLayoutWorldMatrix } from "./render-transform";

const OVERLAY_BOX_HANDLES = [
  "n",
  "s",
  "e",
  "w",
  "ne",
  "nw",
  "se",
  "sw",
] as const;

export type OverlayBoxHandle = (typeof OVERLAY_BOX_HANDLES)[number];

export type OverlayBoxGesture = OverlayBoxHandle | "move" | "rotate";

/** Local XY AABB of visuals in the attached mesh's space (geometry, not scaled). */
export interface OverlayBoxLocalBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface OverlayBoxTransform {
  position: [number, number, number];
  /** Z rotation in radians (XY plane). */
  rotationZ: number;
  scale: [number, number, number];
}

export interface OverlayBoxSnap {
  enabled: boolean;
  translate: number;
  rotateDeg: number;
  scale: number;
}

export interface OverlayBoxDragStart {
  gesture: OverlayBoxGesture;
  bounds: OverlayBoxLocalBounds;
  transform: OverlayBoxTransform;
  /** Pointer in parent XY (world XY when unparented). */
  pointer: { x: number; y: number };
  /**
   * Scale is linked: an edge scales the other axis by the same factor about
   * the box's centre on that axis, and a corner keeps the aspect ratio.
   */
  linked?: boolean;
}

/** Floor for overlay resize so scale cannot pass through zero. */
export const OVERLAY_BOX_MIN_SCALE = 0.001;

function snapValue(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

function rotate2d(
  x: number,
  y: number,
  cos: number,
  sin: number,
): [number, number] {
  return [x * cos - y * sin, x * sin + y * cos];
}

function toBoxSpace(
  x: number,
  y: number,
  position: readonly [number, number, number],
  rotationZ: number,
): [number, number] {
  const cos = Math.cos(-rotationZ);
  const sin = Math.sin(-rotationZ);
  return rotate2d(x - position[0], y - position[1], cos, sin);
}

function applyOverlayBoxMove(
  start: OverlayBoxDragStart,
  pointer: { x: number; y: number },
  snap?: OverlayBoxSnap,
): OverlayBoxTransform {
  const { transform } = start;
  let x = transform.position[0] + (pointer.x - start.pointer.x);
  let y = transform.position[1] + (pointer.y - start.pointer.y);
  if (snap?.enabled) {
    x = snapValue(x, snap.translate);
    y = snapValue(y, snap.translate);
  }
  return {
    position: [x, y, transform.position[2]],
    rotationZ: transform.rotationZ,
    scale: [...transform.scale],
  };
}

function applyOverlayBoxResize(
  start: OverlayBoxDragStart,
  pointer: { x: number; y: number },
  snap?: OverlayBoxSnap,
): OverlayBoxTransform {
  const { bounds, gesture, transform } = start;
  const handle = gesture as OverlayBoxHandle;
  const [sx, sy, sz] = transform.scale;
  if (sx < 0 || sy < 0) {
    // A mirrored element covers what its own size with mirrored bounds covers: resized as that, it keeps its signs.
    const next = applyOverlayBoxResize({
      ...start,
      bounds: {
        minX: sx < 0 ? -bounds.maxX : bounds.minX, maxX: sx < 0 ? -bounds.minX : bounds.maxX,
        minY: sy < 0 ? -bounds.maxY : bounds.minY, maxY: sy < 0 ? -bounds.minY : bounds.maxY,
      },
      transform: { ...transform, scale: [Math.abs(sx), Math.abs(sy), sz] },
    }, pointer, snap);
    return { ...next, scale: [sx < 0 ? -next.scale[0] : next.scale[0], sy < 0 ? -next.scale[1] : next.scale[1], next.scale[2]] };
  }
  const theta = transform.rotationZ;
  const localW = bounds.maxX - bounds.minX;
  const localH = bounds.maxY - bounds.minY;
  const minW = OVERLAY_BOX_MIN_SCALE * Math.max(localW, OVERLAY_BOX_MIN_SCALE);
  const minH = OVERLAY_BOX_MIN_SCALE * Math.max(localH, OVERLAY_BOX_MIN_SCALE);

  const west0 = sx * bounds.minX;
  const east0 = sx * bounds.maxX;
  const south0 = sy * bounds.minY;
  const north0 = sy * bounds.maxY;
  let west = west0;
  let east = east0;
  let south = south0;
  let north = north0;
  const [bx, by] = toBoxSpace(pointer.x, pointer.y, transform.position, theta);

  const moveE = handle.includes("e");
  const moveW = handle.includes("w");
  const moveN = handle.includes("n");
  const moveS = handle.includes("s");
  if (moveE) east = Math.max(west + minW, bx);
  if (moveW) west = Math.min(east - minW, bx);
  if (moveN) north = Math.max(south + minH, by);
  if (moveS) south = Math.min(north - minH, by);

  let nextSx = localW > 0 ? (east - west) / localW : sx;
  let nextSy = localH > 0 ? (north - south) / localH : sy;
  nextSx = Math.max(OVERLAY_BOX_MIN_SCALE, nextSx);
  nextSy = Math.max(OVERLAY_BOX_MIN_SCALE, nextSy);
  const linked = start.linked === true;
  if (linked) {
    const horizontal = moveE || moveW;
    const vertical = moveN || moveS;
    // A corner keeps the aspect ratio: the pointer is projected onto the
    // diagonal from the fixed corner, and X carries the factor.
    if (horizontal && vertical && sx !== 0) {
      const anchorX = moveE ? west0 : east0;
      const anchorY = moveN ? south0 : north0;
      const diagX = (moveE ? east0 : west0) - anchorX;
      const diagY = (moveN ? north0 : south0) - anchorY;
      const length2 = diagX * diagX + diagY * diagY;
      if (length2 > 0) {
        const factor = ((bx - anchorX) * diagX + (by - anchorY) * diagY) / length2;
        nextSx = Math.max(OVERLAY_BOX_MIN_SCALE, sx * factor);
      }
    }
    // The dragged axis (X for a corner) snaps; the other follows it.
    const axis = horizontal ? 0 : 1;
    let value = axis === 0 ? nextSx : nextSy;
    if (snap?.enabled) value = Math.max(OVERLAY_BOX_MIN_SCALE, snapValue(value, snap.scale));
    [nextSx, nextSy] = linkedAxisScale([sx, sy, sz], axis, value, "2d");
    nextSx = Math.max(OVERLAY_BOX_MIN_SCALE, nextSx);
    nextSy = Math.max(OVERLAY_BOX_MIN_SCALE, nextSy);
  } else if (snap?.enabled) {
    if (moveE || moveW) nextSx = Math.max(OVERLAY_BOX_MIN_SCALE, snapValue(nextSx, snap.scale));
    if (moveN || moveS) nextSy = Math.max(OVERLAY_BOX_MIN_SCALE, snapValue(nextSy, snap.scale));
  }

  // Only the west/south edges feed the new position; the east/north edges
  // follow from the snapped scale. An axis no handle moves grows about its
  // centre while linked.
  if (moveW && !moveE) west = east0 - nextSx * localW;
  else if (linked && !moveE) west = (west0 + east0) / 2 - (nextSx * localW) / 2;
  if (moveS && !moveN) south = north0 - nextSy * localH;
  else if (linked && !moveN) south = (south0 + north0) / 2 - (nextSy * localH) / 2;

  const dx = west - nextSx * bounds.minX;
  const dy = south - nextSy * bounds.minY;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const [wx, wy] = rotate2d(dx, dy, cos, sin);
  return {
    position: [
      transform.position[0] + wx,
      transform.position[1] + wy,
      transform.position[2],
    ],
    rotationZ: theta,
    scale: [nextSx, nextSy, sz],
  };
}

function overlayBoxVisualCenter(
  bounds: OverlayBoxLocalBounds,
  transform: OverlayBoxTransform,
): { x: number; y: number } {
  const cx = ((bounds.minX + bounds.maxX) / 2) * transform.scale[0];
  const cy = ((bounds.minY + bounds.maxY) / 2) * transform.scale[1];
  const cos = Math.cos(transform.rotationZ);
  const sin = Math.sin(transform.rotationZ);
  const [wx, wy] = rotate2d(cx, cy, cos, sin);
  return {
    x: transform.position[0] + wx,
    y: transform.position[1] + wy,
  };
}

function applyOverlayBoxRotate(
  start: OverlayBoxDragStart,
  pointer: { x: number; y: number },
  snap?: OverlayBoxSnap,
): OverlayBoxTransform {
  const { bounds, transform } = start;
  const center = overlayBoxVisualCenter(bounds, transform);
  const startAngle = Math.atan2(
    start.pointer.y - center.y,
    start.pointer.x - center.x,
  );
  const nowAngle = Math.atan2(pointer.y - center.y, pointer.x - center.x);
  let rotationZ = transform.rotationZ + (nowAngle - startAngle);
  if (snap?.enabled) {
    rotationZ = snapValue(rotationZ, (snap.rotateDeg * Math.PI) / 180);
  }
  const delta = rotationZ - transform.rotationZ;
  const cos = Math.cos(delta);
  const sin = Math.sin(delta);
  const ox = transform.position[0] - center.x;
  const oy = transform.position[1] - center.y;
  const [rx, ry] = rotate2d(ox, oy, cos, sin);
  return {
    position: [center.x + rx, center.y + ry, transform.position[2]],
    rotationZ,
    scale: [...transform.scale],
  };
}

export function applyOverlayBoxDrag(
  start: OverlayBoxDragStart,
  pointer: { x: number; y: number },
  snap?: OverlayBoxSnap,
): OverlayBoxTransform {
  if (start.gesture === "move") {
    return applyOverlayBoxMove(start, pointer, snap);
  }
  if (start.gesture === "rotate") {
    return applyOverlayBoxRotate(start, pointer, snap);
  }
  return applyOverlayBoxResize(start, pointer, snap);
}

const HANDLE_OFFSET: Record<OverlayBoxHandle, { x: number; y: number }> = {
  n: { x: 0, y: 1 },
  s: { x: 0, y: -1 },
  e: { x: 1, y: 0 },
  w: { x: -1, y: 0 },
  ne: { x: 1, y: 1 },
  nw: { x: -1, y: 1 },
  se: { x: 1, y: -1 },
  sw: { x: -1, y: -1 },
};

const FALLBACK_HANDLE_WORLD = 0.2;
const ROTATE_STEM_HANDLES = 1.75;
const TOUCH_HANDLE_PX = 44;
/** Visual cubes/disc as a fraction of the 44px pick mesh. */
const OVERLAY_HANDLE_VISUAL_SCALE = 0.25;

const scratchScale = new Vector3();
const scratchRotation = new Quaternion();
const scratchWriteEuler = new Vector3();
const scratchPosition = new Vector3();
const scratchLocal = new Vector3();
const scratchLayoutWorld = new Matrix();
const scratchWorld = new Vector3();
const scratchEuler = new Vector3();
const scratchInv = Matrix.Identity();

function skipOverlayBoxVisual(mesh: AbstractMesh): boolean {
  const meta = mesh.metadata as {
    editorPickProxy?: boolean;
    editorColliderVisual?: boolean;
    uiControl2DDecoration?: boolean;
  } | null;
  // A control is framed by its own Width and Height, not by a thumb past its end, which does not grow with them.
  return Boolean(meta?.editorPickProxy || meta?.editorColliderVisual || meta?.uiControl2DDecoration);
}

export function isText2DOverlayMesh(mesh: AbstractMesh): boolean {
  return Boolean(
    (mesh.metadata as { text2d?: boolean } | null | undefined)?.text2d,
  );
}

/** Refill `into` with the meshes whose bounds make up the box. */
export function fillOverlayBoxSources(
  into: AbstractMesh[],
  origin: AbstractMesh,
  visuals: readonly AbstractMesh[],
): AbstractMesh[] {
  into.length = 0;
  // 2D Text frames its wrap box (the origin), not its glyphs. A multi-selection
  // also lists the other selected actors' visuals, which still count.
  const text = isText2DOverlayMesh(origin);
  if (text || visuals.length === 0) {
    if (!skipOverlayBoxVisual(origin)) into.push(origin);
    if (!text) return into;
  }
  for (const mesh of visuals) {
    if (text && (mesh === origin || mesh.isDescendantOf(origin))) continue;
    if (!skipOverlayBoxVisual(mesh)) into.push(mesh);
  }
  return into;
}

export function overlayBoxLocalBounds(
  origin: AbstractMesh,
  visuals: readonly AbstractMesh[] = [],
): OverlayBoxLocalBounds {
  return boundsOfSources(origin, fillOverlayBoxSources([], origin, visuals));
}

/** An actor that draws nothing gets a box the size of an unscaled 2D Panel: 100 layer pixels square. */
const EMPTY_HALF = OVERLAY_SURFACE_SIZE / 2;
const emptyBounds = (): OverlayBoxLocalBounds => ({ minX: -EMPTY_HALF, maxX: EMPTY_HALF, minY: -EMPTY_HALF, maxY: EMPTY_HALF });

/**
 * The smallest outline and tap target, in CSS pixels, a placed (slotted) element gets in the editor, centred on its
 * laid-out rectangle: an empty panel or button is 0 × 0 yet stays visible and selectable. Layout and Play are unchanged.
 */
export const OVERLAY_MIN_OUTLINE_PX = 24;

/** `OVERLAY_MIN_OUTLINE_PX` in world units at the scene's camera (0 without a sized canvas). */
export function overlayMinOutlineWorldSize(scene: Scene, cssHeight?: number): number {
  const camera = scene.activeCamera;
  const engine = scene.getEngine();
  // Without a laid-out canvas (a headless engine), its render height.
  const canvasHeight = cssHeight != null && cssHeight > 0 ? cssHeight : engine.getRenderingCanvas()?.clientHeight || engine.getRenderHeight();
  return overlayMinTargetWorldSize(OVERLAY_MIN_OUTLINE_PX, canvasHeight, Math.abs((camera?.orthoTop ?? 0) - (camera?.orthoBottom ?? 0)));
}

/** A laid-out world matrix that collapses X or Y (a zero-size element): nothing maps into its frame. */
const DEGENERATE_SCALE = 1e-9;
export function isDegenerateOverlayFrame(world: Matrix): boolean {
  const m = world.m;
  return Math.hypot(m[0]!, m[1]!) <= DEGENERATE_SCALE || Math.hypot(m[4]!, m[5]!) <= DEGENERATE_SCALE;
}

/** The world rectangle the box frames: its centre, its turn about Z and its width and height, in world units. */
export interface OverlayBoxWorldRect {
  x: number;
  y: number;
  z: number;
  angle: number;
  width: number;
  height: number;
}

const scratchRectWorld = new Matrix();
const scratchRectPoint = new Vector3();
/**
 * The world rectangle of `origin`'s box (`overlayBoxLocalBounds` at its laid-out pose). A zero-size element's frame
 * maps nothing back, so it is the world bounds of what it draws, unturned, about its laid-out position.
 */
export function overlayBoxWorldRect(origin: AbstractMesh, visuals: readonly AbstractMesh[] = []): OverlayBoxWorldRect {
  origin.computeWorldMatrix(true);
  const world = renderLayoutWorldMatrix(origin, scratchRectWorld);
  const m = world.m;
  if (!isDegenerateOverlayFrame(world)) {
    const bounds = overlayBoxLocalBounds(origin, visuals);
    Vector3.TransformCoordinatesFromFloatsToRef((bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, 0, world, scratchRectPoint);
    return { x: scratchRectPoint.x, y: scratchRectPoint.y, z: scratchRectPoint.z, angle: Math.atan2(m[1]!, m[0]!),
      width: (bounds.maxX - bounds.minX) * Math.hypot(m[0]!, m[1]!), height: (bounds.maxY - bounds.minY) * Math.hypot(m[4]!, m[5]!) };
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const source of fillOverlayBoxSources([], origin, visuals)) {
    source.computeWorldMatrix(true);
    source.refreshBoundingInfo(false, false);
    for (const corner of renderLayoutWorldCorners(source)) {
      minX = Math.min(minX, corner.x); maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y); maxY = Math.max(maxY, corner.y);
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return { x: m[12]!, y: m[13]!, z: m[14]!, angle: 0, width: 0, height: 0 };
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: m[14]!, angle: 0, width: maxX - minX, height: maxY - minY };
}

/** The local XY bounds of `sources` in `origin`'s laid-out frame (`fillOverlayBoxSources` lists them). */
export function boundsOfSources(
  origin: AbstractMesh,
  sources: readonly AbstractMesh[],
): OverlayBoxLocalBounds {
  if (sources.length === 0) return emptyBounds();
  origin.computeWorldMatrix(true);
  // The laid-out rectangle: a render transform moves only what is drawn, never the box or the hit area.
  renderLayoutWorldMatrix(origin, scratchLayoutWorld).invertToRef(scratchInv);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const visual of sources) {
    visual.computeWorldMatrix(true);
    visual.refreshBoundingInfo(false, false);
    for (const corner of renderLayoutWorldCorners(visual)) {
      Vector3.TransformCoordinatesToRef(corner, scratchInv, scratchLocal);
      minX = Math.min(minX, scratchLocal.x);
      maxX = Math.max(maxX, scratchLocal.x);
      minY = Math.min(minY, scratchLocal.y);
      maxY = Math.max(maxY, scratchLocal.y);
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return emptyBounds();
  return { minX, maxX, minY, maxY };
}

/**
 * Everything `layout` reads from the scene. A frame whose snapshot matches the
 * one taken after the last layout cannot change the box, so it skips the
 * bounds refresh. Numbers are compared with `Object.is`, so a signed zero is a
 * change and NaN is stable.
 *
 * Matrices are read without forcing. A rendered frame starts a new render id,
 * and Babylon then re-derives any node whose own or an ancestor's transform
 * changed, so a move still changes the snapshot while an idle selection leaves
 * its world matrices (and its parents') untouched. Within one render id Babylon
 * returns the cached matrix, so a move made after that frame's first compute
 * shows up on the next render id: one frame later, then it self-corrects. Only
 * the layout forces the matrices.
 */
export interface LayoutInputs {
  numbers: number[];
  refs: unknown[];
}

function pushMatrix(numbers: number[], matrix: Matrix): void {
  const m = matrix.m;
  for (let i = 0; i < 16; i++) numbers.push(m[i]!);
}

export function recordLayoutInputs(
  into: LayoutInputs,
  origin: AbstractMesh,
  sources: readonly AbstractMesh[],
  handleSize: number,
): void {
  const { numbers, refs } = into;
  numbers.length = 0;
  refs.length = 0;
  numbers.push(handleSize);
  // Unforced: the cached matrix within a render id, re-derived on the next one if the node or an ancestor moved.
  pushMatrix(numbers, origin.computeWorldMatrix());
  for (const source of sources) {
    pushMatrix(numbers, source.computeWorldMatrix());
    // The stored bounds are what Babylon updates when geometry is edited;
    // swapped geometry or position data is caught by the references below.
    const info = source.getBoundingInfo();
    const { minimum, maximum } = info;
    numbers.push(
      minimum.x,
      minimum.y,
      minimum.z,
      maximum.x,
      maximum.y,
      maximum.z,
      info.isLocked ? 1 : 0,
      source.getTotalVertices(),
    );
    refs.push(
      source,
      info,
      source.getVertexBuffer(VertexBuffer.PositionKind)?.getData() ?? null,
    );
  }
}

export function sameLayoutInputs(a: LayoutInputs, b: LayoutInputs): boolean {
  if (a.numbers.length !== b.numbers.length || a.refs.length !== b.refs.length) {
    return false;
  }
  for (let i = 0; i < a.numbers.length; i++) {
    if (!Object.is(a.numbers[i], b.numbers[i])) return false;
  }
  for (let i = 0; i < a.refs.length; i++) {
    if (a.refs[i] !== b.refs[i]) return false;
  }
  return true;
}

/**
 * The wrap a box resize from `startScale` to `nextScale` gives a text whose wrap is `wrapWidthPx` x `wrapHeightPx`:
 * the box it now draws, at the start scale it keeps (`text2DWrapForDrawnSize`, as the Inspector's Size writes).
 */
export function overlayTextWrapFromResize(
  startScale: readonly [number, number, number],
  nextScale: readonly [number, number, number],
  wrapWidthPx: number,
  wrapHeightPx: number,
): { wrapWidth: number; wrapHeight: number } {
  const axis = (wrapPx: number, index: 0 | 1) => {
    if (startScale[index] === 0) return Math.max(1, wrapPx);
    return text2DWrapForDrawnSize(wrapPx * Math.abs(nextScale[index]), startScale[index]);
  };
  return { wrapWidth: axis(wrapWidthPx, 0), wrapHeight: axis(wrapHeightPx, 1) };
}

type Text2DOverlayMeta = {
  text2d?: boolean;
  text2dWrapWidth?: number;
  text2dWrapHeight?: number;
  text2dPendingWrap?: { wrapWidth: number; wrapHeight: number };
  text2dDragStartScale?: [number, number, number];
};

function readOverlayBoxTransform(mesh: AbstractMesh): OverlayBoxTransform {
  const rotation = mesh.rotationQuaternion
    ? mesh.rotationQuaternion
    : Quaternion.FromEulerVector(mesh.rotation);
  return {
    position: [mesh.position.x, mesh.position.y, mesh.position.z],
    rotationZ: rotation.toEulerAngles().z,
    scale: [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z],
  };
}

export function writeOverlayBoxTransform(
  mesh: AbstractMesh,
  next: OverlayBoxTransform,
  start?: OverlayBoxTransform,
): void {
  if (mesh.isWorldMatrixFrozen) mesh.unfreezeWorldMatrix();
  mesh.position.set(next.position[0], next.position[1], next.position[2]);
  mesh.rotationQuaternion ??= Quaternion.FromEulerVector(mesh.rotation);
  // The box only turns about Z; a 3D actor keeps its X/Y tilt from the Inspector.
  mesh.rotationQuaternion.toEulerAnglesToRef(scratchWriteEuler);
  Quaternion.FromEulerAnglesToRef(
    scratchWriteEuler.x,
    scratchWriteEuler.y,
    next.rotationZ,
    mesh.rotationQuaternion,
  );
  const meta = (mesh.metadata ?? {}) as Text2DOverlayMeta;
  if (isText2DOverlayMesh(mesh) && start) {
    // The text's wrap plane is its wrap in layer units (design pixels).
    const extent = mesh.getBoundingInfo().boundingBox.extendSize;
    const wrapWidthPx =
      typeof meta.text2dWrapWidth === "number" && meta.text2dWrapWidth > 0
        ? meta.text2dWrapWidth
        : Math.max(1, extent.x * 2);
    const wrapHeightPx =
      typeof meta.text2dWrapHeight === "number" && meta.text2dWrapHeight > 0
        ? meta.text2dWrapHeight
        : Math.max(1, extent.y * 2);
    mesh.metadata = {
      ...meta,
      text2dPendingWrap: overlayTextWrapFromResize(
        start.scale,
        next.scale,
        wrapWidthPx,
        wrapHeightPx,
      ),
      text2dDragStartScale: [...start.scale] as [number, number, number],
    };
    mesh.scaling.set(next.scale[0], next.scale[1], next.scale[2]);
    const invX = next.scale[0] !== 0 ? start.scale[0] / next.scale[0] : 1;
    const invY = next.scale[1] !== 0 ? start.scale[1] / next.scale[1] : 1;
    // Only this text's own glyph quads counter-scale; child actors and helpers
    // keep their scale. A glyph's rest scale (bold MSDF) is kept across moves.
    // A batch of static glyphs has no per-glyph transforms, so it re-poses its
    // baked quads instead.
    for (const child of mesh.getChildMeshes(true)) {
      const glyph = child.metadata as {
        text2dGlyph?: boolean;
        text2dRestScale?: [number, number];
        text2dCounterScale?: (x: number, y: number) => void;
      } | null;
      if (!glyph?.text2dGlyph) continue;
      if (glyph.text2dCounterScale) {
        glyph.text2dCounterScale(invX, invY);
        continue;
      }
      const rest = glyph.text2dRestScale ?? [child.scaling.x, child.scaling.y];
      if (!glyph.text2dRestScale) child.metadata = { ...glyph, text2dRestScale: rest };
      child.scaling.set(rest[0] * invX, rest[1] * invY, child.scaling.z);
    }
    return;
  }
  mesh.scaling.set(next.scale[0], next.scale[1], next.scale[2]);
}

function overlayHandleWorldSize(scene: Scene, cssHeight?: number): number {
  const camera = scene.activeCamera;
  const canvasHeight =
    (cssHeight != null && cssHeight > 0
      ? cssHeight
      : scene.getEngine().getRenderingCanvas()?.clientHeight) ?? 0;
  const top = camera?.orthoTop ?? 0;
  const bottom = camera?.orthoBottom ?? 0;
  const worldH = Math.abs(top - bottom);
  const sized = overlayMinTargetWorldSize(TOUCH_HANDLE_PX, canvasHeight, worldH);
  return sized > 0 ? sized : FALLBACK_HANDLE_WORLD;
}

/** The box's handles and interior: flat colour from both sides, in the utility layer; editor helpers draw without fog. */
const HANDLE_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "helper" };

function handleBinding(color: Color3, alpha = 1): UnlitBinding {
  return { texture: null, color: [color.r, color.g, color.b], alpha, cutoff: 0, blend: false, textureAlpha: false, twoSided: false };
}

function worldToParentXy(
  mesh: AbstractMesh,
  world: Vector3,
): { x: number; y: number } {
  const parent = mesh.parent;
  if (!parent) return { x: world.x, y: world.y };
  parent.computeWorldMatrix(true);
  // The parent's laid-out frame: drags write laid-out poses, whatever a render transform draws.
  if (parent instanceof TransformNode) renderLayoutWorldMatrix(parent, scratchLayoutWorld).invertToRef(scratchInv);
  else parent.getWorldMatrix().invertToRef(scratchInv);
  Vector3.TransformCoordinatesToRef(world, scratchInv, scratchLocal);
  return { x: scratchLocal.x, y: scratchLocal.y };
}

function rectPoints(halfW: number, halfH: number): Vector3[] {
  return [
    new Vector3(-halfW, -halfH, 0),
    new Vector3(halfW, -halfH, 0),
    new Vector3(halfW, halfH, 0),
    new Vector3(-halfW, halfH, 0),
    new Vector3(-halfW, -halfH, 0),
  ];
}

function stemPoints(length: number): Vector3[] {
  return [new Vector3(0, 0, 0), new Vector3(0, length, 0)];
}

/**
 * What an attached box offers. `"edit"` is every gesture: move, the eight resize handles and rotate. `"outline"` draws
 * nothing of its own (the selection's bounds outlines show it): a slotted Scene Layer element is placed and sized by
 * its parent, so its box takes no pointer at all (a tap on it picks, a drag pans or marquee-selects, as anywhere else). `"move"`
 * offers move and rotate but no resize handle: a free element sized to its content takes its size from its children.
 */
export type OverlayBoxGestures = "edit" | "move" | "outline";

export interface OverlayTransformBoxOptions {
  scheduler?: Pick<RenderScheduler, "invalidate">;
  onDragStart?: () => void;
  onDrag?: () => void;
  onDragEnd?: () => void;
  /** View-canvas CSS height; 44px handles use this, not the drawing buffer. */
  canvasCssHeight?: () => number;
}

export interface OverlayTransformBox {
  /** `gestures` defaults to `"edit"`. */
  attachTo: (mesh: AbstractMesh | null, visuals?: AbstractMesh[], gestures?: OverlayBoxGestures) => void;
  attachedMesh: () => AbstractMesh | null;
  isDragging: () => boolean;
  /** Whether a press on this picked part is a tap when released in place: the interior, which only moves the box. */
  tapsThrough: (mesh: AbstractMesh | null | undefined) => boolean;
  setSnap: (snap: OverlayBoxSnap) => void;
  /** Linked Scale keeps the box's proportions (`OverlayBoxDragStart.linked`); read when a drag starts. */
  setLinkedScale: (linked: boolean) => void;
  /** Show Outlines: whether the frame between the handles draws (default on); handles and gestures stay. */
  setFrameVisible: (visible: boolean) => void;
  dispose: () => void;
}

export function createOverlayTransformBox(
  layer: UtilityLayerRenderer,
  originalScene: Scene,
  options: OverlayTransformBoxOptions = {},
): OverlayTransformBox {
  const util = layer.utilityLayerScene;
  const color = SELECTION_COLOR;
  const fill = handleBinding(color);
  const interiorFill = handleBinding(color, 0);

  const root = new TransformNode("overlay-box-root", util);
  const boxScale = new TransformNode("overlay-box-scale", util);
  boxScale.parent = root;

  const frame: LinesMesh = CreateLines(
    "overlay-box-frame",
    { points: rectPoints(0.5, 0.5), updatable: true },
    util,
  );
  frame.color = color;
  frame.isPickable = false;
  frame.parent = boxScale;

  const interior = CreatePlane("overlay-box-interior", { size: 1 }, util);
  setUnlitMaterial(interior, HANDLE_MATERIAL, interiorFill);
  interior.visibility = 0;
  interior.isVisible = true;
  interior.isPickable = true;
  interior.parent = boxScale;

  const handles = new Map<OverlayBoxHandle, Mesh>();
  for (const id of OVERLAY_BOX_HANDLES) {
    const handle = CreateBox(`overlay-box-handle-${id}`, { size: 1 }, util);
    setUnlitMaterial(handle, HANDLE_MATERIAL, fill);
    handle.isPickable = true;
    handle.visibility = 0;
    handle.isVisible = true;
    handle.parent = root;
    const visual = CreateBox(`overlay-box-handle-${id}-visual`, { size: 1 }, util);
    setUnlitMaterial(visual, HANDLE_MATERIAL, fill);
    visual.isPickable = false;
    visual.parent = handle;
    visual.scaling.setAll(OVERLAY_HANDLE_VISUAL_SCALE);
    handles.set(id, handle);
  }

  // A unit segment; layout scales it to the zoom-dependent stem length.
  const stem: LinesMesh = CreateLines(
    "overlay-box-rotate-stem",
    { points: stemPoints(1) },
    util,
  );
  stem.color = color;
  stem.isPickable = false;
  stem.parent = root;

  const knob = CreateDisc(
    "overlay-box-rotate",
    { radius: 0.5, tessellation: 24, sideOrientation: Mesh.DOUBLESIDE },
    util,
  );
  setUnlitMaterial(knob, HANDLE_MATERIAL, fill);
  knob.isPickable = true;
  knob.visibility = 0;
  knob.isVisible = true;
  knob.parent = root;
  const knobVisual = CreateDisc(
    "overlay-box-rotate-visual",
    { radius: 0.5, tessellation: 24, sideOrientation: Mesh.DOUBLESIDE },
    util,
  );
  setUnlitMaterial(knobVisual, HANDLE_MATERIAL, fill);
  knobVisual.isPickable = false;
  knobVisual.parent = knob;
  knobVisual.scaling.setAll(OVERLAY_HANDLE_VISUAL_SCALE);

  let attached: AbstractMesh | null = null;
  let visuals: AbstractMesh[] = [];
  let gestures: OverlayBoxGestures = "edit";
  let snap: OverlayBoxSnap | undefined;
  let linkedScale = false;
  let frameVisible = true;
  let session: OverlayBoxDragStart | null = null;
  let dragging = false;

  const pointerFrom = (world: Vector3): { x: number; y: number } => {
    if (!attached) return { x: world.x, y: world.y };
    return worldToParentXy(attached, world);
  };

  const frameInputs: LayoutInputs = { numbers: [], refs: [] };
  const laidOutInputs: LayoutInputs = { numbers: [], refs: [] };
  // Refilled by every layout; the per-frame pass allocates no source list.
  const sources: AbstractMesh[] = [];
  let laidOut = false;

  /** Size the frame and place the handles, stem and knob for a box `worldWidth` × `worldHeight` about the root. */
  const placeBox = (worldWidth: number, worldHeight: number, handleSize: number) => {
    const halfW = Math.max(worldWidth / 2, 1e-4);
    const halfH = Math.max(worldHeight / 2, 1e-4);
    boxScale.scaling.set(worldWidth || 1e-4, worldHeight || 1e-4, 1);
    const visualSize = handleSize * OVERLAY_HANDLE_VISUAL_SCALE;
    const stemLen = visualSize * ROTATE_STEM_HANDLES;
    for (const [id, handle] of handles) {
      const offset = HANDLE_OFFSET[id];
      handle.position.set(offset.x * halfW, offset.y * halfH, -visualSize);
      handle.scaling.set(handleSize, handleSize, handleSize);
    }
    stem.position.set(0, halfH, -visualSize * 0.5);
    stem.scaling.set(1, stemLen, 1);
    knob.position.set(0, halfH + stemLen, -visualSize * 1.5);
    knob.scaling.set(handleSize, handleSize, handleSize);
  };

  /**
   * World matrices of the pickable parts, now: a pick reads them, and Babylon keeps a matrix for the rest of the render
   * it was computed in, so without this a press before the next frame would hit the box where it was drawn last.
   */
  const settlePickableParts = () => {
    root.computeWorldMatrix(true);
    boxScale.computeWorldMatrix(true);
    interior.computeWorldMatrix(true);
    knob.computeWorldMatrix(true);
    for (const handle of handles.values()) handle.computeWorldMatrix(true);
  };

  // Attach and drag always take the full path; the per-frame pass passes
  // `skipIfUnchanged` and returns early while nothing layout reads has moved.
  const layout = (skipIfUnchanged = false) => {
    const show = attached !== null;
    root.setEnabled(show);
    if (!attached) {
      // Do not keep the last selection's meshes and vertex data alive.
      sources.length = 0;
      if (laidOut) {
        laidOut = false;
        frameInputs.refs.length = 0;
        laidOutInputs.refs.length = 0;
      }
      return;
    }
    const handleSize = overlayHandleWorldSize(
      originalScene,
      options.canvasCssHeight?.(),
    );
    fillOverlayBoxSources(sources, attached, visuals);
    if (skipIfUnchanged && laidOut) {
      recordLayoutInputs(frameInputs, attached, sources, handleSize);
      if (sameLayoutInputs(frameInputs, laidOutInputs)) return;
    }
    attached.computeWorldMatrix(true);
    // The box frames the laid-out pose, not what a render transform draws.
    const attachedWorld = renderLayoutWorldMatrix(attached, scratchLayoutWorld);
    const degenerate = isDegenerateOverlayFrame(attachedWorld);
    // A placed element's outline, or a free one its content sizes (an empty Named Slot), is at least
    // OVERLAY_MIN_OUTLINE_PX on each side, centred, so a 0 × 0 one still shows.
    const minOutline = gestures === "outline" || gestures === "move" ? overlayMinOutlineWorldSize(originalScene, options.canvasCssHeight?.()) : 0;
    if (degenerate) {
      // A zero-size element: nothing maps into its frame, so frame its world bounds, unturned.
      const rect = overlayBoxWorldRect(attached, visuals);
      root.position.set(rect.x, rect.y, rect.z);
      root.rotationQuaternion ??= new Quaternion();
      root.rotationQuaternion.set(0, 0, 0, 1);
      root.scaling.setAll(1);
      placeBox(Math.max(rect.width, minOutline), Math.max(rect.height, minOutline), handleSize);
      settlePickableParts();
      recordLayoutInputs(laidOutInputs, attached, sources, handleSize);
      laidOut = true;
      return;
    }
    const bounds = boundsOfSources(attached, sources);
    // A mirrored element's handles stand where they do on it unmirrored. A mirrored parent mirrors them with it: a drag
    // sizes the element in its parent's space, so each handle stands where the side it moves there is drawn.
    decomposeWorldAsAuthored(attachedWorld, attached, scratchScale, scratchRotation, scratchPosition);
    parentScaleSignsToRef(attached, root.scaling);
    root.scaling.z = 1;
    const localCx = (bounds.minX + bounds.maxX) / 2;
    const localCy = (bounds.minY + bounds.maxY) / 2;
    scratchLocal.set(localCx, localCy, 0);
    Vector3.TransformCoordinatesToRef(
      scratchLocal,
      attachedWorld,
      scratchWorld,
    );
    root.position.set(scratchWorld.x, scratchWorld.y, scratchWorld.z);
    root.rotationQuaternion ??= new Quaternion();
    scratchRotation.toEulerAnglesToRef(scratchEuler);
    Quaternion.FromEulerAnglesToRef(0, 0, scratchEuler.z, root.rotationQuaternion);

    const worldWidth = Vector3.TransformNormalFromFloatsToRef(
      bounds.maxX - bounds.minX,
      0,
      0,
      attachedWorld,
      scratchWorld,
    ).length();
    const worldHeight = Vector3.TransformNormalFromFloatsToRef(
      0,
      bounds.maxY - bounds.minY,
      0,
      attachedWorld,
      scratchWorld,
    ).length();
    placeBox(Math.max(worldWidth, minOutline), Math.max(worldHeight, minOutline), handleSize);
    settlePickableParts();
    // Recorded after the bounds refresh, which may have corrected stale bounds.
    recordLayoutInputs(laidOutInputs, attached, sources, handleSize);
    laidOut = true;
  };

  const begin = (
    gesture: OverlayBoxGesture,
    world: Vector3,
  ) => {
    if (!attached || gestures === "outline") return;
    session = {
      gesture,
      bounds: overlayBoxLocalBounds(attached, visuals),
      transform: readOverlayBoxTransform(attached),
      pointer: pointerFrom(world),
      linked: linkedScale,
    };
    dragging = true;
    options.onDragStart?.();
  };

  const update = (world: Vector3) => {
    if (!session || !attached) return;
    writeOverlayBoxTransform(
      attached,
      applyOverlayBoxDrag(session, pointerFrom(world), snap),
      session.transform,
    );
    // Followers in a multi-selection move in onDrag; lay out after them so the
    // frame around the whole selection does not trail a step behind.
    options.onDrag?.();
    layout();
    options.scheduler?.invalidate("gizmo");
  };

  const finish = (world: Vector3) => {
    // An outline-only box never starts a gesture, so it has nothing to end.
    if (!dragging) return;
    if (session && attached) update(world);
    session = null;
    dragging = false;
    options.scheduler?.invalidate("gizmo");
    options.onDragEnd?.();
  };

  const bind = (mesh: Mesh, gesture: OverlayBoxGesture) => {
    const behavior = new PointerDragBehavior({
      dragPlaneNormal: Vector3.Forward(),
    });
    behavior.moveAttached = false;
    behavior.useObjectOrientationForDragging = false;
    mesh.addBehavior(behavior, true);
    behavior.onDragStartObservable.add((event) => {
      begin(gesture, event.dragPlanePoint);
    });
    behavior.onDragObservable.add((event) => {
      update(event.dragPlanePoint);
    });
    behavior.onDragEndObservable.add((event) => {
      finish(event.dragPlanePoint);
    });
  };

  bind(interior, "move");
  bind(knob, "rotate");
  for (const [id, handle] of handles) bind(handle, id);

  const observer = util.onBeforeRenderObservable.add(() => {
    if (!dragging) layout(true);
  });

  root.setEnabled(false);

  return {
    attachTo: (mesh, nextVisuals, nextGestures) => {
      attached = mesh;
      visuals = nextVisuals ? [...nextVisuals] : [];
      gestures = mesh ? nextGestures ?? "edit" : "edit";
      // An outline has no frame, no handles, no rotate knob and no pickable interior, so the viewport's own tap,
      // pan and marquee handle pointers over it; the selection's bounds outlines show what is selected.
      // `"move"` keeps the interior and rotate knob but no resize handle (a free element sized to its content).
      const edit = gestures === "edit", moves = gestures !== "outline";
      for (const handle of handles.values()) handle.setEnabled(edit);
      stem.setEnabled(moves);
      knob.setEnabled(moves);
      interior.setEnabled(moves);
      frame.setEnabled(moves && frameVisible);
      layout();
    },
    attachedMesh: () => attached,
    isDragging: () => dragging,
    tapsThrough: (mesh) => mesh === interior,
    setSnap: (next) => {
      snap = next.enabled ? next : undefined;
    },
    setLinkedScale: (next) => {
      linkedScale = next;
    },
    setFrameVisible: (visible) => {
      frameVisible = visible;
      frame.setEnabled(gestures !== "outline" && visible);
      options.scheduler?.invalidate("gizmo");
    },
    dispose: () => {
      if (observer) util.onBeforeRenderObservable.remove(observer);
      for (const handle of handles.values()) handle.dispose();
      handles.clear();
      interior.dispose();
      frame.dispose();
      stem.dispose();
      knob.dispose();
      boxScale.dispose();
      root.dispose();
    },
  };
}
