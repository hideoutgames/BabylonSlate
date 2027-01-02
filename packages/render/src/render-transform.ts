import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { DeepImmutable } from "@babylonjs/core/types";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import {
  composeRenderTransformToRef,
  isIdentityRenderTransform,
  type RenderTransform2D,
  type RenderTransformRect,
  OVERLAY_SURFACE_SIZE,
} from "@haptic/core";
import { childrenOf } from "./node-children";

/**
 * `matrix` as a pose of `node` with the signs its own scale has. Babylon answers a mirrored node with another pose of the
 * same matrix, turned half round and mirrored along Y, which must not be written back over what its author set. A matrix
 * of the other handedness, a scale having gone past zero, mirrors the axes that point against the node's. False when
 * scales of 0 leave no turn to read.
 */
export function decomposeAsAuthored(matrix: DeepImmutable<Matrix>, node: TransformNode, scale: Vector3, rotation: Quaternion, position: Vector3): boolean {
  const signs = scratchSigns.copyFrom(node.scaling);
  const mirrored = matrix.determinant() < 0;
  const agree = () => (signs.x * signs.y * signs.z < 0) === mirrored;
  if (!agree()) {
    const pose = trsToRef(node, scratchTrs);
    if (axisReversed(pose, matrix, 0)) signs.x = -signs.x;
    if (axisReversed(pose, matrix, 1)) signs.y = -signs.y;
    if (axisReversed(pose, matrix, 2)) signs.z = -signs.z;
  }
  return decomposeSigned(matrix, agree() ? signs : undefined, scale, rotation, position);
}

/** Whether a local axis points the other way in the matrix `to` than in `from`. */
export function axisReversed(from: DeepImmutable<Matrix>, to: DeepImmutable<Matrix>, axis: 0 | 1 | 2): boolean {
  const a = from.m, b = to.m, row = axis * 4;
  return a[row]! * b[row]! + a[row + 1]! * b[row + 1]! + a[row + 2]! * b[row + 2]! < 0;
}

/**
 * `decomposeAsAuthored` of `node`'s world matrix, which its parents' scales mirror too: each axis has the sign that its
 * own and its parents' scales multiply to, whatever they turn in between.
 */
export function decomposeWorldAsAuthored(matrix: DeepImmutable<Matrix>, node: TransformNode, scale: Vector3, rotation: Quaternion, position: Vector3): boolean {
  parentScaleSignsToRef(node, scratchSigns);
  return decomposeSigned(matrix, scratchSigns.multiplyInPlace(node.scaling), scale, rotation, position);
}

/** Per axis, whether the scales of `node`'s parents mirror it: -1, or 1. */
export function parentScaleSignsToRef(node: Node, out: Vector3): Vector3 {
  out.setAll(1);
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!isTransformNode(parent)) continue;
    if (parent.scaling.x < 0) out.x = -out.x;
    if (parent.scaling.y < 0) out.y = -out.y;
    if (parent.scaling.z < 0) out.z = -out.z;
  }
  return out;
}

const scratchSigns = new Vector3();

/** `matrix` as a scale with the signs of `signs` (Babylon's own choice without), a turn and a position; false when it shows no turn. */
function decomposeSigned(matrix: DeepImmutable<Matrix>, signs: Vector3 | undefined, scale: Vector3, rotation: Quaternion, position: Vector3): boolean {
  // Babylon reads only the scale of the node whose signs it keeps.
  if (matrix.decompose(scale, rotation, position, signs ? ({ scaling: signs } as TransformNode) : undefined, false)) return true;
  // Flat on one axis, its turn still shows in the other two.
  const sizes = scale.asArray();
  const flat = sizes.indexOf(0);
  if (flat !== sizes.lastIndexOf(0)) return false;
  const m = matrix.m;
  const axes = sizes.map((size, axis) => new Vector3(m[axis * 4]!, m[axis * 4 + 1]!, m[axis * 4 + 2]!).scaleInPlace(1 / (size || 1)));
  Vector3.CrossToRef(axes[(flat + 1) % 3]!, axes[(flat + 2) % 3]!, axes[flat]!);
  Quaternion.RotationQuaternionFromAxisToRef(axes[0]!, axes[1]!, axes[2]!, rotation);
  return true;
}

/**
 * Scene Layer Render Transforms on Babylon nodes, shared by the editor viewport and Play.
 *
 * A render transform is a node's pivot matrix (`setPivotMatrix(m, false)`: Babylon's local matrix is `pivot · TRS`),
 * so every consumer of the world matrix sees the drawn pose: the draw, batching (an affine, unmirrored pivot still
 * batches), the retained draw list (a pivot write makes the node unsynchronized, so its per-frame compute notes
 * `Transform`), frustum culling (world bounds hold the transformed geometry) and Babylon children, which carry their
 * parent's render transform as Unreal's do. The TRS fields stay the laid-out pose: what picks, the transform box,
 * Desired measurement and Post-Processing Panel rectangles use is `renderLayoutWorldMatrix`, the world matrix without
 * any render transform.
 *
 * A node's pivot is `component · base · actor`, each in Babylon's row-vector order:
 * - `component`: the render transform of the visual the node draws, in its own frame (after `base`'s scale), about
 *   its own drawn rectangle;
 * - `base`: a pivot the node already had (Play's component pose on an actor's single-visual mesh);
 * - `actor`: the actor's render transform in the node's TRS frame about the actor's drawn rectangle, times what it
 *   `inherit`s: a flat Play root follows its parent actor root's actor transform (Play's actor roots are not Babylon
 *   children of their parents; the editor's are, so they inherit through Babylon).
 * The frame of each is the node's unit space scaled by its laid-out world scale (X negated in a mirrored frame), so
 * translation is in layer units, rotation stays rigid on a non-uniformly scaled visual and turns counter-clockwise on
 * screen under any mirror, and the pivot's top-left is the drawn element's. The pivot is recomputed on every Scene frame before render
 * (`onBeforeRenderObservable`), as scale and drawn rectangles may move; it is written only when it changes.
 */
export interface NodeRenderTransformSpec {
  component?: RenderTransform2D | null;
  /** The component transform's rectangle in the node's unit space, for a node that draws none (a layout box's). */
  componentRect?: RenderTransformRect;
  actor?: RenderTransform2D | null;
  /**
   * A component whose render transform turns its whole actor (a Post-Processing Panel's: it transforms the panel's
   * picture), about its own rectangle in its own laid-out frame; applied first in the actor part, as a component's
   * transform comes before its actor's.
   */
  wholeActorComponent?: RenderTransformBoxFollow | null;
  /**
   * Layout boxes of the parent actor this actor root is placed in, innermost first: each turns the actor about the
   * box's rectangle as if it were the box's child, after its own actor transform and before what it `inherit`s.
   */
  boxes?: readonly RenderTransformBoxFollow[];
  /** Flat Play roots: the parent actor root whose actor render transform this node also draws with. */
  inherit?: TransformNode | null;
  /** The meshes the actor render transform's pivot rectangle bounds, disposed ones passed over (default, and with none left: the node's own drawn rectangle). */
  actorRectSources?: () => readonly AbstractMesh[];
}

/** A layout box an actor root follows (`NodeRenderTransformSpec.boxes`). */
export interface RenderTransformBoxFollow {
  transform: RenderTransform2D;
  /** The box's laid-out world matrix, written to `out` (its rectangle is `rect` in its unit space); null when unknown. */
  frame(out: Matrix): Matrix | null;
  rect: RenderTransformRect;
}

interface NodeState {
  spec: NodeRenderTransformSpec;
  base: Matrix;
  /** The pivot last written. */
  applied: Matrix;
  /** The actor part (`actor · inherit`) of the last sync, which flat children inherit. */
  actorPart: Matrix;
  /** The last sync's laid-out world of the TRS frame: a node it inherits from syncs while it is still read. */
  trsWorld: Matrix;
  stamp: number;
}

interface SceneState {
  nodes: Set<TransformNode>;
  observer: Observer<Scene> | null;
  stamp: number;
}

const states = new WeakMap<TransformNode, NodeState>();
const scenes = new WeakMap<Scene, SceneState>();

const scratchTrs = new Matrix();
const scratchInverse = new Matrix();
const scratchFrame = new Matrix();
const scratchParentFrame = new Matrix();
const scratchVisual = new Matrix();
const scratchPart = new Matrix();
const scratchPivot = new Matrix();
const scratchBoxFrame = new Matrix();
const scratchBoxPivot = new Matrix();
const scratchBoxInverse = new Matrix();
const scratchBoxPart = new Matrix();
const scratchEffect = new Matrix();
const scratchQuaternion = new Quaternion();
const scratchCorner = new Vector3();
const scratchPoint = new Vector3();
/** An actor that draws nothing turns about an unscaled 2D Panel's square: 100 layer pixels. */
const EMPTY_RECT: RenderTransformRect = { minX: -OVERLAY_SURFACE_SIZE / 2, maxX: OVERLAY_SURFACE_SIZE / 2, minY: -OVERLAY_SURFACE_SIZE / 2, maxY: OVERLAY_SURFACE_SIZE / 2 };

function isTransformNode(node: Node | null): node is TransformNode {
  return !!node && typeof (node as TransformNode).getPivotMatrix === "function";
}

/** The node's TRS as Babylon composes it (scaling, rotation quaternion or Euler rotation, position). */
function trsToRef(node: TransformNode, out: Matrix): Matrix {
  const rotation = node.rotationQuaternion ?? Quaternion.FromEulerAnglesToRef(node.rotation.x, node.rotation.y, node.rotation.z, scratchQuaternion);
  return Matrix.ComposeToRef(node.scaling, rotation, node.position, out);
}

/** The node's local matrix without its render transform: `base · TRS`. */
function layoutLocalToRef(node: TransformNode, out: Matrix): Matrix {
  const state = states.get(node);
  trsToRef(node, out);
  const base = state ? state.base : node.getPivotMatrix();
  if (!base.isIdentity()) base.multiplyToRef(out, out);
  return out;
}

/** Whether the node or a Babylon ancestor draws with a render transform, or follows one (`inherit`). */
export function hasRenderTransform(node: Node | null): boolean {
  for (let current = node; current; current = current.parent) {
    if (isTransformNode(current) && states.has(current)) return true;
  }
  return false;
}

/**
 * The node's world matrix without any render transform: the laid-out pose that picks, the transform box, Desired
 * measurement and Post-Processing Panel rectangles use. A node with none in its chain returns its world matrix.
 */
export function renderLayoutWorldMatrix(node: TransformNode, out: Matrix = new Matrix()): Matrix {
  if (!hasRenderTransform(node)) {
    out.copyFrom(node.computeWorldMatrix());
    return out;
  }
  layoutLocalToRef(node, out);
  const parent = node.parent;
  if (isTransformNode(parent)) {
    multiplyByLayoutWorld(out, parent);
  } else if (parent) {
    out.multiplyToRef(parent.getWorldMatrix(), out);
  }
  return out;
}

/** `out` times the laid-out world of `parent`, whose own parents are asked in turn: one kept matrix for each of them. */
function multiplyByLayoutWorld(out: Matrix, parent: TransformNode): void {
  const world = layoutWorlds[layoutDepth] ??= new Matrix();
  layoutDepth += 1;
  try { out.multiplyToRef(renderLayoutWorldMatrix(parent, world), out); } finally { layoutDepth -= 1; }
}

const layoutWorlds: Matrix[] = [];
let layoutDepth = 0;

/** The laid-out world of the node's TRS frame (`TRS · parent`, without its own pivot): what child actors and boxes are posed in. */
export function renderLayoutFrameWorld(node: TransformNode, out: Matrix = new Matrix()): Matrix {
  trsToRef(node, out);
  const parent = node.parent;
  if (isTransformNode(parent)) out.multiplyToRef(renderLayoutWorldMatrix(parent), out);
  else if (parent) out.multiplyToRef(parent.getWorldMatrix(), out);
  return out;
}

/**
 * World-axis bounds of the mesh's local box at its laid-out pose (its world bounds when nothing transforms it). A 2D
 * Text glyph mesh measures along its line from pen to advance (`text2dPenBox`, local x), not its quads: those are padded
 * cells that reach past the text's laid-out box.
 */
export function renderLayoutWorldBounds(mesh: AbstractMesh): { minX: number; minY: number; maxX: number; maxY: number; minZ: number; maxZ: number } {
  const box = mesh.getBoundingInfo().boundingBox;
  const pen = (mesh.metadata as { text2dPenBox?: readonly [number, number] } | null)?.text2dPenBox;
  if (!pen && !hasRenderTransform(mesh)) {
    const { minimumWorld: min, maximumWorld: max } = box;
    return { minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z };
  }
  const world = renderLayoutWorldMatrix(mesh);
  const bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  for (const corner of box.vectors) {
    if (pen) Vector3.TransformCoordinatesFromFloatsToRef(corner.x === box.minimum.x ? pen[0] : pen[1], corner.y, corner.z, world, scratchCorner);
    else Vector3.TransformCoordinatesToRef(corner, world, scratchCorner);
    bounds.minX = Math.min(bounds.minX, scratchCorner.x); bounds.maxX = Math.max(bounds.maxX, scratchCorner.x);
    bounds.minY = Math.min(bounds.minY, scratchCorner.y); bounds.maxY = Math.max(bounds.maxY, scratchCorner.y);
    bounds.minZ = Math.min(bounds.minZ, scratchCorner.z); bounds.maxZ = Math.max(bounds.maxZ, scratchCorner.z);
  }
  return bounds;
}

/** The eight corners of the mesh's local box at its laid-out pose, in world space. */
export function renderLayoutWorldCorners(mesh: AbstractMesh): readonly Vector3[] {
  const box = mesh.getBoundingInfo().boundingBox;
  if (!hasRenderTransform(mesh)) return box.vectorsWorld;
  const world = renderLayoutWorldMatrix(mesh);
  return box.vectors.map((corner) => Vector3.TransformCoordinates(corner, world));
}

/** The base pivot of a node (Play's component pose on a single-visual mesh): composed under its render transforms. */
export function setRenderBasePivotMatrix(node: TransformNode, matrix: Matrix): void {
  const state = states.get(node);
  if (!state) {
    node.setPreTransformMatrix(matrix);
    return;
  }
  state.base.copyFrom(matrix);
  syncNodeRenderTransform(node, ++sceneStateOf(node.getScene()).stamp);
}

function sceneStateOf(scene: Scene): SceneState {
  let state = scenes.get(scene);
  if (!state) scenes.set(scene, state = { nodes: new Set(), observer: null, stamp: 0 });
  return state;
}

function hasSpec(spec: NodeRenderTransformSpec): boolean {
  return !!(spec.component && !isIdentityRenderTransform(spec.component)) ||
    !!(spec.actor && !isIdentityRenderTransform(spec.actor)) || !!spec.inherit ||
    !!spec.boxes?.some((box) => !isIdentityRenderTransform(box.transform)) ||
    !!(spec.wholeActorComponent && !isIdentityRenderTransform(spec.wholeActorComponent.transform));
}

/**
 * Set (or with null / an identity spec, clear) a node's render transforms. The pivot is written at once and kept in
 * step with the node's pose and drawn rectangle on each frame of its Scene.
 */
export function setNodeRenderTransform(node: TransformNode, spec: NodeRenderTransformSpec | null): void {
  const scene = node.getScene();
  const sceneState = sceneStateOf(scene);
  let state = states.get(node);
  if (!spec || !hasSpec(spec)) {
    if (!state) return;
    states.delete(node);
    sceneState.nodes.delete(node);
    writePivot(node, state.base);
    if (sceneState.nodes.size === 0 && sceneState.observer) {
      scene.onBeforeRenderObservable.remove(sceneState.observer);
      sceneState.observer = null;
    }
    return;
  }
  if (!state) {
    state = { spec, base: node.getPivotMatrix().clone(), applied: node.getPivotMatrix().clone(), actorPart: Matrix.Identity(), trsWorld: new Matrix(), stamp: -1 };
    states.set(node, state);
    sceneState.nodes.add(node);
    node.onDisposeObservable.addOnce(() => {
      states.delete(node);
      sceneState.nodes.delete(node);
    });
  }
  state.spec = spec;
  sceneState.observer ??= scene.onBeforeRenderObservable.add(() => syncSceneRenderTransforms(scene));
  syncNodeRenderTransform(node, ++sceneState.stamp);
}

/**
 * What the actor-level render transforms a node draws with (its own actor part, the boxes it follows, what it
 * inherits and what its Babylon ancestors draw with) do in world space: the affine `E` with drawn = laid-out · `E`
 * (row vectors) for everything its child actors and component visuals draw beneath its own component transform.
 * Written to `out`, synced for the current pose; false (and identity) when they change nothing.
 */
export function renderActorEffectToRef(node: TransformNode, out: Matrix): boolean {
  out.copyFrom(Matrix.IdentityReadOnly);
  if (!hasRenderTransform(node)) return false;
  const state = states.get(node);
  if (state) syncNodeRenderTransform(node, ++sceneStateOf(node.getScene()).stamp);
  // E = F⁻¹ · actor part · TRS · D(parent), with F = TRS · L(parent) the TRS frame's laid-out world.
  const parent = node.parent;
  trsToRef(node, scratchTrs);
  const frame = scratchEffect.copyFrom(scratchTrs);
  if (isTransformNode(parent)) frame.multiplyToRef(renderLayoutWorldMatrix(parent), frame);
  else if (parent) frame.multiplyToRef(parent.getWorldMatrix(), frame);
  if (state) state.actorPart.multiplyToRef(scratchTrs, out);
  else out.copyFrom(scratchTrs);
  if (isTransformNode(parent)) out.multiplyToRef(parent.computeWorldMatrix(), out);
  else if (parent) out.multiplyToRef(parent.getWorldMatrix(), out);
  frame.invertToRef(scratchInverse);
  scratchInverse.multiplyToRef(out, out);
  if (out.equalsWithEpsilon(Matrix.IdentityReadOnly, 1e-9)) {
    out.copyFrom(Matrix.IdentityReadOnly);
    return false;
  }
  return true;
}

/** Recompute every render-transformed node of the Scene (its frames' before-render step; tests call it directly). */
export function syncSceneRenderTransforms(scene: Scene): void {
  const state = scenes.get(scene);
  if (!state || state.nodes.size === 0) return;
  framesStamp = ++state.stamp;
  state.nodes.forEach(syncAtStamp);
}

/** The stamp of the frame's step: its visitor is a kept function, as a closure would be made in every frame. */
let framesStamp = 0;
const syncAtStamp = (node: TransformNode): void => { syncNodeRenderTransform(node, framesStamp); };

/** Whether a mesh draws a rectangle of its own (vertices, such as a text's pick plane or a panel's quad). */
const drawsOwnRect = (node: Node): node is AbstractMesh => node instanceof AbstractMesh && node.getTotalVertices() > 0;

/**
 * Bounds, in `frame`'s unit space, of the sources' local boxes at their laid-out pose (`node`'s without any). A source without vertices
 * stands for the meshes under it that draw (each where its own drawing starts: a text's glyphs stay under its plane).
 */
function rectIn(frameWorld: Matrix, node: Node, sources?: readonly Node[]): Readonly<RenderTransformRect> {
  frameWorld.invertToRef(rectInverse);
  drawnRect.minX = drawnRect.minY = Infinity;
  drawnRect.maxX = drawnRect.maxY = -Infinity;
  let alone = true;
  if (sources) for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index]!;
    if (source.isDisposed()) continue;
    alone = false;
    addDrawnRect(source);
  }
  if (alone) addDrawnRect(node);
  return Number.isFinite(drawnRect.minX) && Number.isFinite(drawnRect.minY) ? drawnRect : EMPTY_RECT;
}

/** `rectIn`'s answer, read before it is asked again, and what it works with. */
const drawnRect: RenderTransformRect = { minX: 0, maxX: 0, minY: 0, maxY: 0 }, rectInverse = new Matrix(), rectWorld = new Matrix();

function addDrawnRect(node: Node): void {
  if (!drawsOwnRect(node)) {
    const children = childrenOf(node);
    if (children) for (let index = 0; index < children.length; index += 1) addDrawnRect(children[index]!);
    return;
  }
  renderLayoutWorldMatrix(node, rectWorld);
  const { vectors } = node.getBoundingInfo().boundingBox;
  for (let corner = 0; corner < vectors.length; corner += 1) {
    Vector3.TransformCoordinatesToRef(vectors[corner]!, rectWorld, scratchPoint);
    Vector3.TransformCoordinatesToRef(scratchPoint, rectInverse, scratchCorner);
    drawnRect.minX = Math.min(drawnRect.minX, scratchCorner.x); drawnRect.maxX = Math.max(drawnRect.maxX, scratchCorner.x);
    drawnRect.minY = Math.min(drawnRect.minY, scratchCorner.y); drawnRect.maxY = Math.max(drawnRect.maxY, scratchCorner.y);
  }
}

/**
 * The render transform as a pivot in a frame's unit space: `S⁻¹ · A · S` with `S` the frame's world scale and `A`
 * the transform about its pivot on the rectangle scaled into layer units, in Babylon's row-vector layout.
 */
function unitPivotToRef(transform: RenderTransform2D, frameWorld: Matrix, unitRect: Readonly<RenderTransformRect>, out: Matrix): Matrix {
  const m = frameWorld.m;
  // World-axis scale lengths of the frame's X and Y axes.
  const lengthX = Math.hypot(m[0]!, m[1]!, m[2]!), lengthY = Math.hypot(m[4]!, m[5]!, m[6]!);
  if (!(lengthX > 1e-12) || !(lengthY > 1e-12)) return out.copyFrom(Matrix.IdentityReadOnly);
  // A mirrored frame (negative determinant) takes its mirror on X, so S⁻¹ leaves a proper rotation: the transform then
  // turns counter-clockwise on screen, and its pivot and translation follow the element as drawn, whatever mirrors it.
  const sx = m[0]! * m[5]! - m[1]! * m[4]! < 0 ? -lengthX : lengthX, sy = lengthY;
  scaledRect.minX = Math.min(unitRect.minX * sx, unitRect.maxX * sx); scaledRect.maxX = Math.max(unitRect.minX * sx, unitRect.maxX * sx);
  scaledRect.minY = unitRect.minY * sy; scaledRect.maxY = unitRect.maxY * sy;
  const a = scratchAffine;
  composeRenderTransformToRef(transform, scaledRect, a);
  // Column form S⁻¹ A S with A's linear part [[a, c], [b, d]]: b scales by sx / sy, c by sy / sx, translation by 1 / S.
  return writeAffine(out, a[0]!, a[1]! * sx / sy, a[2]! * sy / sx, a[3]!, a[4]! / sx, a[5]! / sy);
}

/** `unitPivotToRef`'s rectangle and affine, worked with in every frame. */
const scaledRect: RenderTransformRect = { minX: 0, maxX: 0, minY: 0, maxY: 0 }, scratchAffine = new Float64Array(6);

function writeAffine(out: Matrix, a: number, b: number, c: number, d: number, tx: number, ty: number): Matrix {
  Matrix.FromValuesToRef(
    a, b, 0, 0,
    c, d, 0, 0,
    0, 0, 1, 0,
    tx, ty, 0, 1,
    out,
  );
  return out;
}

function writePivot(node: TransformNode, pivot: Matrix): void {
  const frozen = node.isWorldMatrixFrozen;
  if (frozen) node.unfreezeWorldMatrix();
  node.setPivotMatrix(pivot, false);
  if (!frozen) return;
  node.freezeWorldMatrix();
  // Frozen descendants hold matrices made from the old pose: make them again, parents first.
  for (const child of node.getDescendants(false)) {
    if (!isTransformNode(child) || !child.isWorldMatrixFrozen) continue;
    child.unfreezeWorldMatrix();
    child.freezeWorldMatrix();
  }
}

/**
 * A framed transform (a box the actor is placed in, a whole-actor component) moved into the TRS frame `trsWorld`:
 * `F(n) · F(b)⁻¹ · U(b) · F(b) · F(n)⁻¹`, its transform about its rectangle in its laid-out frame `F(b)`, so the node
 * draws as a Babylon child of that frame's node would. False when it changes nothing.
 */
function framePartToRef(follow: RenderTransformBoxFollow, trsWorld: Matrix, out: Matrix): boolean {
  if (isIdentityRenderTransform(follow.transform)) return false;
  const frame = follow.frame(scratchBoxFrame);
  if (!frame) return false;
  unitPivotToRef(follow.transform, frame, follow.rect, scratchBoxPivot);
  frame.invertToRef(scratchBoxInverse);
  trsWorld.multiplyToRef(scratchBoxInverse, out);
  out.multiplyToRef(scratchBoxPivot, out);
  out.multiplyToRef(frame, out);
  trsWorld.invertToRef(scratchBoxInverse);
  out.multiplyToRef(scratchBoxInverse, out);
  return true;
}

function syncNodeRenderTransform(node: TransformNode, stamp: number): Matrix {
  const state = states.get(node)!;
  if (state.stamp === stamp) return state.actorPart;
  state.stamp = stamp;
  const { spec } = state;
  // The TRS frame's laid-out world (`TRS · parent`), the frame the actor transform and child actors live in.
  const parent = node.parent;
  trsToRef(node, scratchTrs);
  const trsWorld = state.trsWorld.copyFrom(scratchTrs);
  if (isTransformNode(parent)) multiplyByLayoutWorld(trsWorld, parent);
  else if (parent) trsWorld.multiplyToRef(parent.getWorldMatrix(), trsWorld);
  // Actor part: a whole-actor component's transform, the own actor transform, the boxes it is placed in, then what a
  // flat root inherits.
  const actorPart = state.actorPart;
  actorPart.copyFrom(Matrix.IdentityReadOnly);
  if (spec.wholeActorComponent && framePartToRef(spec.wholeActorComponent, trsWorld, scratchBoxPart)) actorPart.copyFrom(scratchBoxPart);
  if (spec.actor && !isIdentityRenderTransform(spec.actor)) {
    unitPivotToRef(spec.actor, trsWorld, rectIn(trsWorld, node, spec.actorRectSources?.()), scratchBoxPart);
    actorPart.multiplyToRef(scratchBoxPart, actorPart);
  }
  const { boxes } = spec;
  if (boxes) for (let index = 0; index < boxes.length; index += 1) {
    if (framePartToRef(boxes[index]!, trsWorld, scratchBoxPart)) actorPart.multiplyToRef(scratchBoxPart, actorPart);
  }
  const inherit = spec.inherit && !spec.inherit.isDisposed() && states.has(spec.inherit) ? spec.inherit : null;
  if (inherit) {
    // inherited = F(n) · F(p)⁻¹ · actor(p) · F(p) · F(n)⁻¹, with F the TRS frames' laid-out worlds.
    const parentPart = syncNodeRenderTransform(inherit, stamp);
    if (!parentPart.isIdentity()) {
      trsToRef(inherit, scratchFrame);
      const parentFrame = scratchParentFrame.copyFrom(scratchFrame);
      if (isTransformNode(inherit.parent)) multiplyByLayoutWorld(parentFrame, inherit.parent);
      parentFrame.invertToRef(scratchInverse);
      trsWorld.multiplyToRef(scratchInverse, scratchPart);
      scratchPart.multiplyToRef(parentPart, scratchPart);
      scratchPart.multiplyToRef(parentFrame, scratchPart);
      trsWorld.invertToRef(scratchInverse);
      scratchPart.multiplyToRef(scratchInverse, scratchPart);
      actorPart.multiplyToRef(scratchPart, actorPart);
    }
  }
  // Component part, in the drawn visual's frame (`base · TRS · parent`), about its own rectangle.
  scratchPivot.copyFrom(Matrix.IdentityReadOnly);
  if (spec.component && !isIdentityRenderTransform(spec.component)) {
    const visualWorld = state.base.multiplyToRef(trsWorld, scratchVisual);
    unitPivotToRef(spec.component, visualWorld, spec.componentRect ?? rectIn(visualWorld, node), scratchPivot);
  }
  scratchPivot.multiplyToRef(state.base, scratchPivot);
  scratchPivot.multiplyToRef(actorPart, scratchPivot);
  if (!scratchPivot.equalsWithEpsilon(state.applied, 1e-9)) {
    state.applied.copyFrom(scratchPivot);
    writePivot(node, scratchPivot);
  }
  return actorPart;
}
