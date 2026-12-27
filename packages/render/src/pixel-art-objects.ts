import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { isEditorHelperMesh } from "./helper-mesh";
import { followsPose } from "./pose-bounds";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { isSkyboxMesh } from "./skybox";
import { createSpriteBounds, isBatchedSpriteRoot, worldSpriteBounds } from "./sprite-batch-handle";
import { isWaterSurfaceMesh } from "./water-mesh-surface";

/**
 * What Pixel Art fixed to the world (`PixelArtSettings.style`) knows of the objects a view shows: for each mesh its box and
 * the point its game pixels go with, now and in the last drawn frame. A row changes only where the Scene's render change
 * journal says that something of the mesh did, so a still object costs nothing a frame and a moving one its row.
 *
 * Whatever moves a node writes its world matrix, which the journal hears: snapshots of actors, characters and physics
 * bodies, animated and attached parts, a drag in the editor. An object that moved goes with its topmost ancestor that
 * moves too, so a character's parts and what it holds share one grid.
 */
export const PIXEL_ART_OBJECT_FLOATS = 20;
/** Rows are positions from here, moved after the camera in steps this large, so 32 bits hold them anywhere in a large world. */
const BASE_STEP = 8192;
/** A node counts as one that moves from its second move after the first frame that saw it: one move places it. */
const MOVES = 2;
/** A pose no bounds follow may reach past the box of the rest pose. */
const UNFOLLOWED_POSE = 1.5;

interface Motion {
  /** Its world matrix, as one number. */
  key: number;
  moves: number;
  /** The update that last changed it, and where it was before and after. */
  update: number;
  x: number; y: number; z: number;
  lastX: number; lastY: number; lastZ: number;
}

const HIDING = RenderChange.Visibility | RenderChange.Enabled | RenderChange.Geometry;

export class PixelArtObjects {
  /** `count` rows of `PIXEL_ART_OBJECT_FLOATS`: the box's half axes, each with a coordinate of its middle, then the point its pixels go with (w: 1 for one that moves) and where that point was. */
  rows = new Float32Array(64 * PIXEL_ART_OBJECT_FLOATS);
  count = 0;
  /** The rows written since the last `takeWritten`. */
  private from = 0;
  private to = 0;
  readonly base = new Vector3();
  private readonly meshes: AbstractMesh[] = [];
  private readonly places = new Map<AbstractMesh, number>();
  private readonly motions = new WeakMap<Node, Motion>();
  private readonly posed = new Set<AbstractMesh>();
  private readonly touched = new Set<Node>();
  /** Meshes whose point moved in the last update: it stands still in this one unless they are touched again. */
  private moving = new Set<AbstractMesh>();
  private stood = new Set<AbstractMesh>();
  private readonly reader: RenderChangeReader;
  private readonly added: Observer<AbstractMesh>;
  private readonly removed: Observer<AbstractMesh>;
  private updates = 0;
  private readonly bounds = createSpriteBounds();
  private readonly scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
    this.reader = openRenderChangeReader(scene, RenderChange.Transform | HIDING);
    this.added = scene.onNewMeshAddedObservable.add((mesh) => { this.touched.add(mesh); })!;
    this.removed = scene.onMeshRemovedObservable.add((mesh) => { this.touched.delete(mesh); this.drop(mesh); })!;
    for (const mesh of scene.meshes) this.touched.add(mesh);
  }

  /** Brings the rows to the frame `camera` is about to draw. Once a drawn frame: the last one's points become the ones before. */
  update(camera: Camera): void {
    this.updates++;
    const eye = camera.globalPosition, { base } = this;
    const moved = Math.max(Math.abs(eye.x - base.x), Math.abs(eye.y - base.y), Math.abs(eye.z - base.z)) > BASE_STEP;
    if (moved) base.set(Math.round(eye.x / BASE_STEP) * BASE_STEP, Math.round(eye.y / BASE_STEP) * BASE_STEP, Math.round(eye.z / BASE_STEP) * BASE_STEP);
    if (!this.reader.drain(this.note) || moved) for (const mesh of this.scene.meshes) this.touched.add(mesh);
    // Every change of a node is known before a row reads its ancestors'.
    [this.moving, this.stood] = [this.stood, this.moving];
    for (const node of this.touched) if (node instanceof AbstractMesh) this.write(node);
    for (const mesh of this.stood) if (!this.touched.has(mesh)) this.write(mesh);
    for (const mesh of this.posed) if (!this.touched.has(mesh) && !this.stood.has(mesh)) this.write(mesh);
    this.touched.clear();
    this.stood.clear();
  }

  /** The rows that changed since the last call, as the first and the one past the last. */
  takeWritten(): readonly [number, number] {
    const written = [this.from, this.to] as const;
    this.from = this.to = 0;
    return written;
  }

  dispose(): void {
    this.reader.dispose();
    this.scene.onNewMeshAddedObservable.remove(this.added);
    this.scene.onMeshRemovedObservable.remove(this.removed);
  }

  private readonly note = (node: Node, kinds: number): void => {
    const moved = (kinds & RenderChange.Transform) !== 0 && this.follow(node);
    // A matrix computed again to the same values is no change.
    if (moved || kinds & HIDING) this.touched.add(node);
  };

  /** Reads where a node is now; whether that is somewhere new. */
  private follow(node: Node): boolean {
    const m = node.getWorldMatrix().m;
    let key = 0;
    for (let at = 0; at < 15; at++) key = key * 1.000061 + m[at]! * (at + 1);
    const motion = this.motions.get(node);
    if (!motion) {
      this.motions.set(node, { key, moves: 0, update: 0, x: m[12]!, y: m[13]!, z: m[14]!, lastX: m[12]!, lastY: m[13]!, lastZ: m[14]! });
      return true;
    }
    if (motion.key === key) return false;
    motion.key = key;
    if (motion.update !== this.updates) {
      motion.moves++;
      motion.update = this.updates;
      motion.lastX = motion.x; motion.lastY = motion.y; motion.lastZ = motion.z;
    }
    motion.x = m[12]!; motion.y = m[13]!; motion.z = m[14]!;
    return true;
  }

  /** The topmost node from `mesh` up that moves by itself or with one that does. */
  private mover(mesh: AbstractMesh): Motion | undefined {
    let found: Motion | undefined;
    for (let node: Node | null = mesh; node; node = node.parent) {
      const motion = this.motions.get(node);
      if (motion && motion.moves >= MOVES) found = motion;
    }
    return found;
  }

  private shown(mesh: AbstractMesh): boolean {
    if (mesh.isDisposed() || !mesh.isEnabled() || isEditorHelperMesh(mesh)) return false;
    if (isBatchedSpriteRoot(mesh)) return true;
    return mesh.isVisible && mesh.visibility > 0 && !mesh.infiniteDistance && mesh.getTotalVertices() > 0 &&
      !(mesh as Mesh).hasThinInstances && !isSkyboxMesh(mesh) && !isWaterSurfaceMesh(mesh);
  }

  private write(mesh: AbstractMesh): void {
    const { base, bounds } = this;
    const sprite = isBatchedSpriteRoot(mesh);
    if (!this.shown(mesh) || (sprite && !worldSpriteBounds(mesh, bounds))) { this.drop(mesh); return; }
    let place = this.places.get(mesh);
    if (place === undefined) {
      place = this.count++;
      this.places.set(mesh, place);
      this.meshes[place] = mesh;
      if (this.count * PIXEL_ART_OBJECT_FLOATS > this.rows.length) {
        const rows = new Float32Array(this.rows.length * 2);
        rows.set(this.rows);
        this.rows = rows;
        this.from = 0;
        this.to = this.count;
      }
      if (mesh.skeleton) this.posed.add(mesh);
    }
    const { rows } = this, at = place * PIXEL_ART_OBJECT_FLOATS, m = mesh.getWorldMatrix().m;
    let x: number, y: number, z: number, reach = 0;
    if (sprite) {
      rows.fill(0, at, at + PIXEL_ART_OBJECT_FLOATS);
      x = (bounds[0]! + bounds[3]!) / 2; y = (bounds[1]! + bounds[4]!) / 2; z = (bounds[2]! + bounds[5]!) / 2;
      const half = [(bounds[3]! - bounds[0]!) / 2, (bounds[4]! - bounds[1]!) / 2, (bounds[5]! - bounds[2]!) / 2];
      reach = Math.hypot(half[0]!, half[1]!, half[2]!);
      for (let axis = 0; axis < 3; axis++) rows[at + axis * 5] = Math.max(half[axis]!, reach * 1e-3, 1e-2);
    } else {
      const box = mesh.getBoundingInfo().boundingBox, low = box.minimum, high = box.maximum;
      const cx = (low.x + high.x) / 2, cy = (low.y + high.y) / 2, cz = (low.z + high.z) / 2;
      const wide = mesh.skeleton && !followsPose(mesh) ? UNFOLLOWED_POSE : 1;
      const hx = (high.x - low.x) / 2 * wide, hy = (high.y - low.y) / 2 * wide, hz = (high.z - low.z) / 2 * wide;
      // A flat mesh's box still has a side to divide by.
      const least = Math.max(hx, hy, hz) * 1e-3 + 1e-4;
      x = cx * m[0]! + cy * m[4]! + cz * m[8]! + m[12]!;
      y = cx * m[1]! + cy * m[5]! + cz * m[9]! + m[13]!;
      z = cx * m[2]! + cy * m[6]! + cz * m[10]! + m[14]!;
      for (let axis = 0; axis < 3; axis++) {
        const half = Math.max(axis === 0 ? hx : axis === 1 ? hy : hz, least);
        for (let side = 0; side < 3; side++) {
          const value = m[axis * 4 + side]! * half;
          rows[at + axis * 4 + side] = value;
          reach += value * value;
        }
      }
      reach = Math.sqrt(reach);
    }
    rows[at + 3] = x - base.x; rows[at + 7] = y - base.y; rows[at + 11] = z - base.z;
    const mover = this.mover(mesh);
    let lastX: number, lastY: number, lastZ: number;
    if (mover && Math.hypot(mover.x - x, mover.y - y, mover.z - z) < 4 * reach) {
      ({ x, y, z } = mover);
      const now = mover.update === this.updates;
      lastX = now ? mover.lastX : x; lastY = now ? mover.lastY : y; lastZ = now ? mover.lastZ : z;
    } else {
      // Its own middle, or, where its box breathes with a pose, its own origin.
      if (mesh.skeleton) { x = m[12]!; y = m[13]!; z = m[14]!; }
      const own = this.motions.get(mesh), now = own?.update === this.updates;
      lastX = now ? x - own.x + own.lastX : x; lastY = now ? y - own.y + own.lastY : y; lastZ = now ? z - own.z + own.lastZ : z;
    }
    if (lastX !== x || lastY !== y || lastZ !== z) this.moving.add(mesh);
    rows[at + 12] = x - base.x; rows[at + 13] = y - base.y; rows[at + 14] = z - base.z; rows[at + 15] = mover ? 1 : 0;
    rows[at + 16] = lastX - base.x; rows[at + 17] = lastY - base.y; rows[at + 18] = lastZ - base.z; rows[at + 19] = 0;
    this.wrote(place);
  }

  private wrote(place: number): void {
    if (this.to === 0) this.from = place;
    this.from = Math.min(this.from, place);
    this.to = Math.max(this.to, place + 1);
  }

  /** The last row takes the place of the one that goes. */
  private drop(mesh: AbstractMesh): void {
    this.moving.delete(mesh);
    this.posed.delete(mesh);
    const place = this.places.get(mesh);
    if (place === undefined) return;
    this.places.delete(mesh);
    const last = --this.count, moved = this.meshes[last]!;
    this.meshes.length = last;
    this.to = Math.min(this.to, last);
    if (last === place) return;
    this.meshes[place] = moved;
    this.places.set(moved, place);
    this.rows.copyWithin(place * PIXEL_ART_OBJECT_FLOATS, last * PIXEL_ART_OBJECT_FLOATS, (last + 1) * PIXEL_ART_OBJECT_FLOATS);
    this.wrote(place);
  }
}
