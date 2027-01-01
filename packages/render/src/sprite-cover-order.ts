import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { drawsInOverlayPaintOrder, quantizeOverlayDepth } from "./overlay-paint-order";
import { compareDrawIdentity, type SpriteBounds } from "./sprite-batch-handle";

/**
 * Which see-through sorted 2D visuals (`applyComponentSorting`: Sprites and Tilemaps) lie under an opaque one of their
 * plane, and the order those draw in together.
 *
 * Opaque visuals are cut out and draw before everything that blends, with a depth test that lets a later draw win at
 * equal depth, so a see-through visual shows over each opaque one of its plane, whatever their order says. A covered one
 * therefore draws among the cut-out visuals, just before what covers it (`covered-draws.ts`): by depth, then sort key
 * (Sorting Layer and Order in Layer), then the tie the cut-out queue breaks by (`compareDrawIdentity`). Everything else
 * keeps its queue and its place: a see-through visual nothing covers still blends after every opaque one and the particles.
 *
 * Only a view along Z, where one plane has one depth, and only flat visuals that face it: at an angle the depth test
 * alone tells what lies on what.
 */

/** How far along the view `z` is, farther ones larger, in steps that equal Z-Orders share; undefined in a view at an angle. */
export function planeDepth(z: number, camera: Camera | null | undefined): number | undefined {
  const sign = camera ? alongZ(camera) : 0;
  return sign === 0 || !Number.isFinite(z) ? undefined : quantizeOverlayDepth(z * sign);
}

/** 1 or -1 where `camera` looks along world Z (a shake that tips it a little included), else 0. */
function alongZ(camera: Camera): number {
  const forward = camera.getViewMatrix().m[10]! * (camera.getScene().useRightHandedSystem ? -1 : 1);
  return Math.abs(forward) > 0.99 ? Math.sign(forward) : 0;
}

/** Whether `mesh` sorts by Sorting Layer and Order in Layer (`applyComponentSorting`) rather than in a layer's paint order. */
export function isSorted2DVisual(mesh: AbstractMesh): boolean {
  return typeof (mesh.metadata as { sortingGroupId?: unknown } | null)?.sortingGroupId === "string" && !drawsInOverlayPaintOrder(mesh);
}

/** One flat visual facing the view: where it draws, and the rectangle it may cover. */
export interface CoverVisual {
  /** What draws it; a batched cut-out sprite has none (its batch is placed once the batches are made). */
  mesh: AbstractMesh | null;
  renderingGroupId: number;
  depth: number;
  alphaIndex: number;
  sortGroup: string;
  sortLayer: number;
  ordinal: number;
  name: string;
  id: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function createVisual(): CoverVisual {
  return { mesh: null, renderingGroupId: 0, depth: 0, alphaIndex: 0, sortGroup: "", sortLayer: 0, ordinal: 0, name: "", id: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

/** The one order of a rendering group's sorted 2D visuals, see-through and opaque: negative when `a` draws first. */
function compareCover(a: CoverVisual, b: CoverVisual): number {
  return a.renderingGroupId - b.renderingGroupId || b.depth - a.depth || a.alphaIndex - b.alphaIndex ||
    compareDrawIdentity(a.sortGroup, a.sortLayer, a.ordinal, a.name, a.id, b.sortGroup, b.sortLayer, b.ordinal, b.name, b.id);
}

/** Visuals of one frame, kept between frames so that a frame allocates none. */
class VisualList {
  readonly items: CoverVisual[] = [];
  private readonly spare: CoverVisual[] = [];

  next(): CoverVisual {
    const visual = this.spare.pop() ?? createVisual();
    this.items.push(visual);
    return visual;
  }

  /** Takes back the one `next` gave last. */
  drop(): void {
    this.spare.push(this.items.pop()!);
  }

  clear(): void {
    for (const visual of this.items) {
      visual.mesh = null;
      this.spare.push(visual);
    }
    this.items.length = 0;
  }
}

/** A plane's covered visuals: `[from, to)` of the plan's `covered`. */
interface PlaneRange { from: number; to: number }

/**
 * One frame's plan: fill `begin`, the see-through visuals, then the opaque ones of their planes (`sharesPlane`), and ask
 * `findCovered`. `stageOf` then says after how many of the covered ones an opaque visual draws (0: nothing under it is
 * see-through, so it keeps its place), and `rank` orders all that draw together.
 */
export class SpriteCoverPlan {
  /** Each mesh that leaves its place, by when it draws among them. */
  readonly ranks = new Map<AbstractMesh, number>();
  private readonly seeThrough = new VisualList();
  private readonly opaque = new VisualList();
  private readonly placed = new VisualList();
  private readonly covered: CoverVisual[] = [];
  /** The planes of see-through visuals, by rendering group and depth, with their covered ones once found. */
  private readonly planes: Array<Map<number, PlaneRange>> = [];
  /** Scratch: each rendering group's last covered visual, and the place `stageOf` asks about. */
  private readonly last: CoverVisual[] = [];
  private readonly probe = createVisual();
  private sign = 0;

  /** Starts a frame seen by `camera`; false in a view at an angle, which has no plan. */
  begin(camera: Camera | null | undefined): boolean {
    this.clear();
    this.sign = camera ? alongZ(camera) : 0;
    return this.sign !== 0;
  }

  clear(): void {
    if (this.ranks.size) this.ranks.clear();
    this.seeThrough.clear();
    this.opaque.clear();
    this.placed.clear();
    this.covered.length = 0;
    for (const planes of this.planes) planes?.clear();
  }

  depthOf(z: number): number {
    return quantizeOverlayDepth(z * this.sign);
  }

  /** Whether a see-through visual of `renderingGroupId` lies at `depth`. */
  sharesPlane(renderingGroupId: number, depth: number): boolean {
    return this.planes[renderingGroupId]?.has(depth) === true;
  }

  /** Lists `mesh`, a sorted 2D visual; false when it is not flat or does not face the view. */
  addMesh(mesh: AbstractMesh, seeThrough: boolean): boolean {
    const box = mesh.getBoundingInfo().boundingBox, { minimumWorld: min, maximumWorld: max } = box;
    const depth = this.depthOf(max.z);
    if (this.depthOf(min.z) !== depth || (!seeThrough && !this.sharesPlane(mesh.renderingGroupId, depth))) return false;
    const visual = (seeThrough ? this.seeThrough : this.opaque).next();
    visual.mesh = mesh;
    visual.renderingGroupId = mesh.renderingGroupId;
    visual.depth = depth;
    visual.alphaIndex = mesh.alphaIndex;
    const metadata = mesh.metadata as { sortingGroupId?: string; sortingLayerKey?: number; tilemapLayer?: { ordinal?: number }; sortingName?: string; sortingUniqueId?: number } | null;
    visual.sortGroup = metadata?.sortingGroupId ?? mesh.name;
    visual.sortLayer = metadata?.sortingLayerKey ?? 0;
    visual.ordinal = metadata?.tilemapLayer?.ordinal ?? 0;
    visual.name = metadata?.sortingName ?? mesh.name;
    visual.id = metadata?.sortingUniqueId ?? mesh.uniqueId;
    visual.minX = min.x; visual.minY = min.y; visual.maxX = max.x; visual.maxY = max.y;
    if (seeThrough) this.addPlane(visual);
    return true;
  }

  /** Lists a visual `write` fills (all but its rectangle and depth, which `bounds` gives) as `addMesh` lists a mesh. */
  addBounds(bounds: SpriteBounds, seeThrough: boolean, write: (visual: CoverVisual) => void): boolean {
    const depth = this.depthOf(bounds[5]!);
    if (this.depthOf(bounds[2]!) !== depth) return false;
    const list = seeThrough ? this.seeThrough : this.opaque, visual = list.next();
    write(visual);
    if (!seeThrough && !this.sharesPlane(visual.renderingGroupId, depth)) {
      list.drop();
      return false;
    }
    visual.depth = depth;
    visual.minX = bounds[0]!; visual.minY = bounds[1]!; visual.maxX = bounds[3]!; visual.maxY = bounds[4]!;
    if (seeThrough) this.addPlane(visual);
    return true;
  }

  private addPlane(visual: CoverVisual): void {
    const planes = this.planes[visual.renderingGroupId] ??= new Map();
    if (!planes.has(visual.depth)) planes.set(visual.depth, { from: 0, to: 0 });
  }

  /** Finds the see-through visuals an opaque one of their plane covers: later in the order, and over some of it. */
  findCovered(): boolean {
    const { covered } = this;
    covered.length = 0;
    for (const visual of this.seeThrough.items.sort(compareCover)) {
      if (!this.isCovered(visual)) continue;
      const range = this.planes[visual.renderingGroupId]!.get(visual.depth)!;
      if (range.to === range.from) range.from = covered.length;
      covered.push(visual);
      range.to = covered.length;
    }
    return covered.length > 0;
  }

  private isCovered(visual: CoverVisual): boolean {
    for (const other of this.opaque.items) {
      if (other.depth === visual.depth && other.renderingGroupId === visual.renderingGroupId &&
        other.minX < visual.maxX && other.maxX > visual.minX && other.minY < visual.maxY && other.maxY > visual.minY &&
        compareCover(visual, other) < 0) return true;
    }
    return false;
  }

  /**
   * After how many of the covered visuals an opaque one of this place draws; 0 when it covers none, so it keeps its place
   * in the cut-out queue. Visuals of one stage draw together.
   */
  stageOf(renderingGroupId: number, depth: number, alphaIndex: number, sortGroup: string, sortLayer: number, ordinal: number, name: string, id: number): number {
    const range = this.planes[renderingGroupId]?.get(depth);
    if (!range || range.to === range.from) return 0;
    const probe = this.probe;
    probe.renderingGroupId = renderingGroupId; probe.depth = depth; probe.alphaIndex = alphaIndex;
    probe.sortGroup = sortGroup; probe.sortLayer = sortLayer; probe.ordinal = ordinal; probe.name = name; probe.id = id;
    let to = range.to;
    while (to > range.from && compareCover(this.covered[to - 1]!, probe) > 0) to -= 1;
    return to === range.from ? 0 : to;
  }

  /** Places `mesh`, which draws an opaque visual of one stage (a batch sorts as the first sprite it draws). */
  place(mesh: AbstractMesh, renderingGroupId: number, depth: number, alphaIndex: number, sortGroup: string, sortLayer: number, ordinal: number, name: string, id: number): void {
    const visual = this.placed.next();
    visual.mesh = mesh;
    visual.renderingGroupId = renderingGroupId; visual.depth = depth; visual.alphaIndex = alphaIndex;
    visual.sortGroup = sortGroup; visual.sortLayer = sortLayer; visual.ordinal = ordinal; visual.name = name; visual.id = id;
  }

  /**
   * Orders what draws together: the placed opaque visuals, those listed that cover something, and each rendering group's
   * see-through ones up to its last covered one (one farther away blends first, or it would show over a nearer one).
   */
  rank(): void {
    const { covered, placed, ranks } = this;
    const order = placed.items;
    for (const visual of this.opaque.items) {
      if (visual.mesh && this.stageOf(visual.renderingGroupId, visual.depth, visual.alphaIndex, visual.sortGroup, visual.sortLayer, visual.ordinal, visual.name, visual.id) > 0) {
        this.place(visual.mesh, visual.renderingGroupId, visual.depth, visual.alphaIndex, visual.sortGroup, visual.sortLayer, visual.ordinal, visual.name, visual.id);
      }
    }
    // Both lists are in order: each group's last covered one is the last met.
    const last = this.last;
    last.length = 0;
    for (const visual of covered) last[visual.renderingGroupId] = visual;
    for (const visual of this.seeThrough.items) {
      const end = last[visual.renderingGroupId];
      if (!end || compareCover(visual, end) > 0) continue;
      this.place(visual.mesh!, visual.renderingGroupId, visual.depth, visual.alphaIndex, visual.sortGroup, visual.sortLayer, visual.ordinal, visual.name, visual.id);
    }
    order.sort(compareCover);
    for (let index = 0; index < order.length; index += 1) ranks.set(order[index]!.mesh!, index);
  }
}

/** Whether a flat rectangle at `bounds` touches the view of `planes`. */
export function boundsInView(bounds: SpriteBounds, planes: readonly Plane[]): boolean {
  for (const plane of planes) {
    const { normal, d } = plane;
    // Its corner farthest along the plane's normal.
    const x = normal.x > 0 ? bounds[3]! : bounds[0]!, y = normal.y > 0 ? bounds[4]! : bounds[1]!, z = normal.z > 0 ? bounds[5]! : bounds[2]!;
    if (normal.x * x + normal.y * y + normal.z * z + d < 0) return false;
  }
  return true;
}

const scenePlans = new WeakMap<Scene, SpriteCoverPlan>();

/**
 * Gives `scene` a plan made before its frame is culled, which its passes read (`sceneCoverPlan`): the batcher's, which
 * cuts its batches by it. Passes of a Scene without one plan from what they draw.
 */
export function setSceneCoverPlan(scene: Scene, plan: SpriteCoverPlan | null): void {
  if (plan) scenePlans.set(scene, plan);
  else scenePlans.delete(scene);
}

export function sceneCoverPlan(scene: Scene): SpriteCoverPlan | undefined {
  return scenePlans.get(scene);
}
