import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { FrameMap } from "@haptic/core";
import { drawsInOverlayPaintOrder, quantizeOverlayDepth, writeOverlayDepth } from "./overlay-paint-order";
import { compareDrawIdentity, type SpriteBounds } from "./sprite-batch-handle";

/**
 * Which see-through sorted 2D visuals (`applyComponentSorting`: Sprites and Tilemaps) lie under an opaque one of their
 * plane, and the order those draw in together.
 *
 * Opaque visuals are cut out and draw before everything that blends, with a depth test that lets a later draw win at
 * equal depth, so a see-through visual shows over each opaque one of its plane, whatever their order says. A covered one
 * therefore blends right after the cut-out visuals, and what covers it draws once more over it (`covered-draws.ts`),
 * clipped to its rectangle on screen (a cut): the same pixels again there, and nothing anywhere else. The order is by
 * depth, then sort key (Sorting Layer and Order in Layer), then the tie the cut-out queue breaks by (`compareDrawIdentity`).
 *
 * Only these leave their place:
 * - a see-through visual that an opaque one of its plane covers: later in the order, and over some of it;
 * - a see-through visual that lies behind such a one and touches it, directly or through others, which has to blend first,
 *   and the other chunks of its Tilemap layer, so that a map stays one surface to what draws between its chunks.
 * Those of a plane whose rectangles touch share one cut around them all, in which they and the opaque visuals after the
 * first of them draw in order. An opaque visual that reaches out of a cut is not drawn there, so what lies over it there
 * needs no second draw.
 *
 * Only a view along Z, where one plane has one depth, and only flat visuals that face it: at an angle the depth test
 * alone tells what lies on what.
 *
 * Cost: with nothing see-through in view, nothing. Else each opaque visual is asked which see-through ones its part of
 * the view holds (`CellLists`), so the work grows with both counts and not with their product, and what is drawn again is
 * what lies in the cuts. A frame allocates nothing.
 */

/** How far along the view `z` is, farther ones larger, in steps that equal Z-Orders share; undefined in a view at an angle. */
export function planeDepth(z: number, camera: Camera | null | undefined): number | undefined {
  const sign = camera ? alongZ(camera) : 0;
  return sign === 0 || !Number.isFinite(z) ? undefined : quantizeOverlayDepth(z * sign);
}

/** 1 or -1 where `camera` looks along world Z, up to about 8 degrees off it (a shake tips it a little), else 0. */
function alongZ(camera: Camera): number {
  const forward = camera.getViewMatrix().m[10]! * (camera.getScene().useRightHandedSystem ? -1 : 1);
  return Math.abs(forward) > 0.99 ? Math.sign(forward) : 0;
}

/** Whether `mesh` sorts by Sorting Layer and Order in Layer (`applyComponentSorting`) rather than in a layer's paint order. */
export function isSorted2DVisual(mesh: AbstractMesh): boolean {
  return typeof (mesh.metadata as { sortingGroupId?: unknown } | null)?.sortingGroupId === "string" && !drawsInOverlayPaintOrder(mesh);
}

/**
 * One flat visual facing the view and its place in the order. What is not a whole number goes between the methods below
 * in arrays: V8 makes an object of each such number a call passes or returns.
 */
export interface CoverVisual<Sprite = unknown> {
  /** What draws it; null for a batched opaque sprite, which its batch draws with others. */
  mesh: AbstractMesh | null;
  sprite: Sprite | null;
  seeThrough: boolean;
  renderingGroupId: number;
  /** Where its list keeps its sort key (`alphaIndex`). */
  number: number;
  sortGroup: string;
  sortLayer: number;
  ordinal: number;
  name: string;
  id: number;
  /** A batched opaque sprite's place among those of its rendering group and `alphaIndex`, else -1. */
  place: number;
  plane: number;
  /** Where the part of the view it may cover begins in its list's rectangles. */
  rect: number;
  /** The cut it draws in, or one over its rectangle: those of a plane that touch share one. */
  cut: number;
  covered: boolean;
  /** Draws among the cut-out visuals this frame. */
  moved: boolean;
}

function createVisual<Sprite>(): CoverVisual<Sprite> {
  return {
    mesh: null, sprite: null, seeThrough: false, renderingGroupId: 0, number: 0, sortGroup: "", sortLayer: 0, ordinal: 0, name: "", id: 0,
    place: -1, plane: 0, rect: 0, cut: 0, covered: false, moved: false,
  };
}

function compareIdentity(a: CoverVisual, b: CoverVisual): number {
  return compareDrawIdentity(a.sortGroup, a.sortLayer, a.ordinal, a.name, a.id, b.sortGroup, b.sortLayer, b.ordinal, b.name, b.id);
}

/** The order of planes: by rendering group, then the farthest first. */
const comparePlanes = (a: CoverPlane, b: CoverPlane): number => a.renderingGroupId - b.renderingGroupId || (a.depth > b.depth ? -1 : a.depth < b.depth ? 1 : 0);

/** Sorts the first `count` of `items` in place, a heap sort, which needs no second array as `Array.sort` does; how many it compared. */
function sortInPlace<T>(items: T[], count: number, compare: (a: T, b: T) => number): number {
  let sorted = true, compared = 0;
  for (let index = 1; sorted && index < count; index += 1, compared += 1) sorted = compare(items[index - 1]!, items[index]!) <= 0;
  if (sorted) return compared;
  for (let from = (count >> 1) - 1; from >= 0; from -= 1) compared += sink(items, from, count, compare);
  for (let end = count - 1; end > 0; end -= 1) {
    const last = items[end]!;
    items[end] = items[0]!;
    items[0] = last;
    compared += sink(items, 0, end, compare);
  }
  return compared;
}

function sink<T>(items: T[], from: number, end: number, compare: (a: T, b: T) => number): number {
  const item = items[from]!;
  let at = from, compared = 0;
  for (let child = at * 2 + 1; child < end; child = at * 2 + 1) {
    compared += 2;
    if (child + 1 < end && compare(items[child]!, items[child + 1]!) < 0) child += 1;
    if (compare(item, items[child]!) >= 0) break;
    items[at] = items[child]!;
    at = child;
  }
  items[at] = item;
  return compared;
}

/** Rectangles of the view, 0 to 1 each way: left, bottom, right and top of each from its offset on. */
type Rects = Float64Array;
const LEFT = 0, BOTTOM = 1, RIGHT = 2, TOP = 3;
const touches = (a: Rects, at: number, b: Rects, bt: number): boolean =>
  a[at + LEFT]! < b[bt + RIGHT]! && a[at + RIGHT]! > b[bt + LEFT]! && a[at + BOTTOM]! < b[bt + TOP]! && a[at + TOP]! > b[bt + BOTTOM]!;

/** Visuals of one frame in `items[0, count)`, kept between frames so that a frame allocates none. */
class VisualList<Sprite> {
  readonly items: CoverVisual<Sprite>[] = [];
  count = 0;
  rects: Rects = new Float64Array(64);
  /** Their sort keys. */
  alphas = new Float64Array(16);

  next(): CoverVisual<Sprite> {
    if (this.count === this.items.length) this.items.push(createVisual());
    const at = this.count++, visual = this.items[at]!;
    visual.rect = at * 4;
    visual.number = at;
    if (visual.rect === this.rects.length) this.rects = grown(this.rects, new Float64Array(visual.rect * 2));
    if (at === this.alphas.length) this.alphas = grown(this.alphas, new Float64Array(at * 2));
    return visual;
  }

  clear(): void {
    for (let index = 0; index < this.count; index += 1) this.items[index]!.mesh = this.items[index]!.sprite = null;
    this.count = 0;
  }
}

function grown<T extends Float64Array | Int32Array | Uint8Array>(from: T, to: T): T {
  to.set(from as never);
  return to;
}

/** How far beyond a cut's edge a visual is drawn again too, as the cut itself is rounded out to whole pixels: of the view, at least a pixel. */
const CUT_MARGIN = 1 / 128;
/** From this many on, the see-through visuals of a plane that move share one cut: which of them touch is not worth asking. */
const CUTS_LIMIT = 64;
/** Up to this many see-through visuals or cuts of a plane are asked one by one, and are in no cell's list: those of other planes are walked past there. */
const FEW = 8;

const CELLS = 32;
/** The column or row of `rects[at]`, 0 to 1. By `| 0`, a whole number to V8 too: a rounded fraction it may keep as an object. */
const cellOf = (rects: Rects, at: number): number => Math.min(CELLS - 1, (rects[at]! * CELLS) | 0);

/** What each of 32 × 32 parts of the view holds: lists of numbers, the one added last first. */
class CellLists {
  readonly heads = new Int32Array(CELLS * CELLS).fill(-1);
  next = new Int32Array(256);
  items = new Int32Array(256);
  private used = 0;

  clear(): void {
    if (this.used === 0) return;
    this.heads.fill(-1);
    this.used = 0;
  }

  /** Puts `item` in every cell the rectangle at `at` touches. */
  add(item: number, rects: Rects, at: number): void {
    const right = cellOf(rects, at + RIGHT), top = cellOf(rects, at + TOP);
    for (let y = cellOf(rects, at + BOTTOM); y <= top; y += 1) for (let x = cellOf(rects, at + LEFT); x <= right; x += 1) {
      if (this.used === this.next.length) this.grow();
      const node = this.used++, cell = y * CELLS + x;
      this.items[node] = item;
      this.next[node] = this.heads[cell]!;
      this.heads[cell] = node;
    }
  }

  /** Takes `node`, which follows `previous` (-1: the first), out of `cell`. */
  unlink(cell: number, previous: number, node: number): void {
    if (previous < 0) this.heads[cell] = this.next[node]!;
    else this.next[previous] = this.next[node]!;
  }

  private grow(): void {
    this.next = grown(this.next, new Int32Array(this.next.length * 2));
    this.items = grown(this.items, new Int32Array(this.items.length * 2));
  }
}

/** One depth of one rendering group with something see-through in view. */
interface CoverPlane {
  renderingGroupId: number;
  depth: number;
  /** Its place among the planes (`comparePlanes`). */
  rank: number;
  /** Where the view shows a place of it: across it at `x * perX + atX` of its width, 0 to 1, and up it likewise. */
  perX: number;
  atX: number;
  perY: number;
  atY: number;
  z: number;
  /** What its see-through visuals take up in the world, and a cut's margin around: an opaque one beside that is not asked further. */
  left: number;
  bottom: number;
  right: number;
  top: number;
  /** Its see-through visuals, `[from, to)` in the order, and its cuts. */
  from: number;
  to: number;
  cutFrom: number;
  cutTo: number;
  /** Whether one of them is covered. */
  covers: boolean;
}

const createPlane = (): CoverPlane => ({ renderingGroupId: 0, depth: 0, rank: 0, perX: 0, atX: 0, perY: 0, atY: 0, z: 0, left: 0, bottom: 0, right: 0, top: 0, from: 0, to: 0, cutFrom: 0, cutTo: 0, covers: false });

/**
 * One frame's plan for one camera. `begin` it, add the see-through visuals, `seal` them, add the opaque ones, and
 * `solve`: `order` then holds what draws together, in order. Whoever draws it says with what (`draw`), a batch of
 * sprites at once or `drawMeshes` one by one.
 *
 * `describe` writes what names a batched sprite in the order (`sortGroup`, `sortLayer`, `ordinal`, `name`, `id`).
 */
export class SpriteCoverPlan<Sprite = never> {
  /** What draws together, in order, after `solve`: the first `orderCount` of them. */
  get order(): readonly CoverVisual<Sprite>[] { return this.ordered; }
  orderCount = 0;
  /** The draws of the group endings, in order (`draw`): each a mesh, whether it blends, its rendering group, its depth and its cut, -1 for none. */
  readonly drawMeshes: (AbstractMesh | null)[] = [];
  readonly drawBlends: boolean[] = [];
  readonly drawGroups: number[] = [];
  readonly drawDepths: number[] = [];
  /** Whether the mesh is in no pass's list, and draws here alone. */
  readonly drawCopies: boolean[] = [];
  readonly drawCuts: number[] = [];
  /** Each cut's part of the view, 0 to 1 each way: left, bottom, right and top. */
  cuts: Float64Array = new Float64Array(64);
  drawCount = 0;
  /** What the last plan looked at, for tests of its cost: each place in a list it passed, and each two visuals it compared. */
  compared = 0;

  private readonly ordered: CoverVisual<Sprite>[] = [];
  private readonly ranks = new FrameMap<AbstractMesh, number>();
  private readonly seeThrough = new VisualList<Sprite>();
  private readonly covering = new VisualList<Sprite>();
  /** The see-through visuals not known to be covered yet, by the cells they touch, the first in the order first. */
  private readonly open = new CellLists();
  private readonly movedCells = new CellLists();
  private readonly cutCells = new CellLists();
  private cutCount = 0;
  /** Of each cut: what is drawn again in it (`CUT_MARGIN` past it), its first visual in the order, its plane, and whether one in it is covered. */
  private reaches: Rects = new Float64Array(64);
  private cutFirst = new Int32Array(16);
  private cutPlane = new Int32Array(16);
  private cutCovers = new Uint8Array(16);

  /** The box being added, as a mesh's corners are not in an array. */
  private readonly corners = new Float64Array(6);
  /** Its depth, which `planeAt` looks up, and that of its other side. */
  private readonly key = new Float64Array(2);
  private readonly planes: CoverPlane[] = [];
  private readonly ranked: CoverPlane[] = [];
  private planeCount = 0;
  /** An open-addressed table of `planes` by rendering group and depth, `index + 1` or 0. */
  private planeTable = new Int32Array(64);
  private lastPlane = -1;

  /** The opaque visuals in view that share a plane with a see-through one. */
  private opaqueCount = 0;
  private opaqueSprites: (Sprite | null)[] = [];
  private opaqueMeshes: (AbstractMesh | null)[] = [];
  private opaqueRects: Rects = new Float64Array(256);
  private opaqueAlphas = new Float64Array(64);
  private opaquePlaces = new Int32Array(64);
  private opaquePlanes = new Int32Array(64);

  /** The see-through visuals of its plane known to draw before the opaque one `findUnder` asks about, and those after it. */
  private knownBefore = 0;
  private knownAfter = 0;
  private described = false;
  private readonly probe = createVisual<Sprite>();
  private readonly describe: (visual: CoverVisual<Sprite>, sprite: Sprite) => void;
  private sign = 0;
  private view: ArrayLike<number> = [];
  /** Whether the view stands upright: across and up in the world are so on screen. */
  private upright = true;
  /** `touchesView`'s own. */
  private readonly asked = createPlane();
  private readonly askedRect = new Float64Array(4);

  constructor(describe: (visual: CoverVisual<Sprite>, sprite: Sprite) => void = () => {}) {
    this.describe = describe;
  }

  /** The one order of the sorted 2D visuals, see-through and opaque, cut by cut in a plane: negative when `a` draws first. */
  private readonly compareCover = (a: CoverVisual<Sprite>, b: CoverVisual<Sprite>): number => {
    if (a.plane !== b.plane) return this.planes[a.plane]!.rank - this.planes[b.plane]!.rank;
    if (a.cut !== b.cut) return a.cut - b.cut;
    const left = (a.seeThrough ? this.seeThrough.alphas : this.opaqueAlphas)[a.number]!, right = (b.seeThrough ? this.seeThrough.alphas : this.opaqueAlphas)[b.number]!;
    return left < right ? -1 : left > right ? 1 : a.place >= 0 && b.place >= 0 ? a.place - b.place : compareIdentity(a, b);
  };

  /** Whether two see-through visuals are of one Tilemap layer (or of one sprite: the two halves of a transition), which move together. */
  private sameSurface(a: CoverVisual, b: CoverVisual): boolean {
    const { alphas } = this.seeThrough;
    return a.plane === b.plane && alphas[a.number] === alphas[b.number] && a.sortGroup === b.sortGroup && a.sortLayer === b.sortLayer && a.ordinal === b.ordinal;
  }

  /** Starts a frame seen by `camera`; false in a view at an angle, which has no plan. */
  begin(camera: Camera | null | undefined): boolean {
    this.clear();
    this.compared = 0;
    this.sign = camera ? alongZ(camera) : 0;
    if (this.sign === 0) return false;
    camera!.getProjectionMatrix();
    const m = this.view = camera!.getTransformationMatrix().m;
    this.upright = Math.abs(m[1]!) < 1e-9 && Math.abs(m[4]!) < 1e-9 && Math.abs(m[3]!) < 1e-9 && Math.abs(m[7]!) < 1e-9;
    return true;
  }

  clear(): void {
    this.orderCount = 0;
    for (let index = 0; index < this.drawCount; index += 1) this.drawMeshes[index] = null;
    this.drawCount = 0;
    this.ranks.clear();
    this.seeThrough.clear();
    this.covering.clear();
    this.open.clear();
    this.movedCells.clear();
    this.cutCells.clear();
    this.cutCount = 0;
    if (this.planeCount > 0) this.planeTable.fill(0);
    this.planeCount = 0;
    this.lastPlane = -1;
    for (let index = 0; index < this.opaqueCount; index += 1) this.opaqueSprites[index] = this.opaqueMeshes[index] = null;
    this.opaqueCount = 0;
  }

  /** Adds `mesh`, a sorted 2D visual that blends. One that is not flat, does not face the view or is out of it is left out. */
  addSeeThroughMesh(mesh: AbstractMesh): void {
    const visual = this.enter(mesh.renderingGroupId, this.boxOf(mesh));
    if (!visual) return;
    visual.mesh = mesh;
    this.seeThrough.alphas[visual.number] = mesh.alphaIndex;
    describeMesh(visual, mesh);
  }

  /** Adds a batched sprite that blends, which `mesh` draws alone. */
  addSeeThroughSprite(sprite: Sprite, mesh: AbstractMesh, renderingGroupId: number, bounds: SpriteBounds): void {
    const visual = this.enter(renderingGroupId, bounds);
    if (!visual) return;
    visual.mesh = mesh;
    visual.sprite = sprite;
    this.seeThrough.alphas[visual.number] = mesh.alphaIndex;
    this.describe(visual, sprite);
  }

  private boxOf(mesh: AbstractMesh): SpriteBounds {
    const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox, { corners } = this;
    corners[0] = min.x; corners[1] = min.y; corners[2] = min.z;
    corners[3] = max.x; corners[4] = max.y; corners[5] = max.z;
    return corners;
  }

  /** Writes the depth of a flat box to `key`; false for one that is not. */
  private depthOf(box: SpriteBounds): boolean {
    const { key, sign } = this;
    writeOverlayDepth(box, 5, sign, key, 0);
    writeOverlayDepth(box, 2, sign, key, 1);
    return key[0] === key[1];
  }

  /** Writes the part of the view that `box` on `plane` may cover to `rects`; false when none. */
  private place(box: SpriteBounds, plane: CoverPlane, rects: Rects, at: number): boolean {
    let left: number, right: number, bottom: number, top: number;
    if (this.upright) {
      const x0 = box[0]! * plane.perX + plane.atX, x1 = box[3]! * plane.perX + plane.atX, y0 = box[1]! * plane.perY + plane.atY, y1 = box[4]! * plane.perY + plane.atY;
      left = Math.min(x0, x1); right = Math.max(x0, x1); bottom = Math.min(y0, y1); top = Math.max(y0, y1);
    } else {
      // In a view that is rolled, or tilted a little, a box has its corners anywhere.
      const m = this.view, { z } = plane;
      left = bottom = Number.POSITIVE_INFINITY; right = top = Number.NEGATIVE_INFINITY;
      for (let corner = 0; corner < 4; corner += 1) {
        const x = box[corner & 1 ? 3 : 0]!, y = box[corner & 2 ? 4 : 1]!, w = x * m[3]! + y * m[7]! + z * m[11]! + m[15]!;
        if (!(w > 0)) return false;
        const across = ((x * m[0]! + y * m[4]! + z * m[8]! + m[12]!) / w + 1) / 2, up = ((x * m[1]! + y * m[5]! + z * m[9]! + m[13]!) / w + 1) / 2;
        left = Math.min(left, across); right = Math.max(right, across); bottom = Math.min(bottom, up); top = Math.max(top, up);
      }
    }
    rects[at + LEFT] = left = Math.max(0, left); rects[at + BOTTOM] = bottom = Math.max(0, bottom);
    rects[at + RIGHT] = right = Math.min(1, right); rects[at + TOP] = top = Math.min(1, top);
    return left < right && bottom < top;
  }

  private enter(renderingGroupId: number, box: SpriteBounds): CoverVisual<Sprite> | null {
    if (!this.depthOf(box)) return null;
    let at = this.planeAt(renderingGroupId);
    if (at < 0) {
      const plane = this.planes[this.planeCount] ??= createPlane();
      if (!this.measure(plane, box)) return null;
      plane.renderingGroupId = renderingGroupId;
      plane.depth = this.key[0]!;
      plane.from = plane.to = plane.cutFrom = plane.cutTo = 0;
      plane.covers = false;
      plane.left = plane.bottom = Number.POSITIVE_INFINITY;
      plane.right = plane.top = Number.NEGATIVE_INFINITY;
      at = this.planeCount++;
      this.enlist(at);
    }
    const list = this.seeThrough, visual = list.next(), plane = this.planes[at]!;
    if (!this.place(box, plane, list.rects, visual.rect)) {
      list.count -= 1;
      return null;
    }
    const marginX = this.upright ? CUT_MARGIN / Math.abs(plane.perX) : Number.POSITIVE_INFINITY, marginY = this.upright ? CUT_MARGIN / Math.abs(plane.perY) : Number.POSITIVE_INFINITY;
    plane.left = Math.min(plane.left, box[0]! - marginX); plane.right = Math.max(plane.right, box[3]! + marginX);
    plane.bottom = Math.min(plane.bottom, box[1]! - marginY); plane.top = Math.max(plane.top, box[4]! + marginY);
    visual.seeThrough = true;
    visual.renderingGroupId = renderingGroupId;
    visual.place = -1;
    visual.plane = at;
    visual.cut = 0;
    visual.covered = visual.moved = false;
    return visual;
  }

  /** All see-through visuals are added: false when none is in view, and nothing else needs to be asked. */
  seal(): boolean {
    const { items, count, rects } = this.seeThrough;
    if (count === 0) return false;
    const { ranked } = this;
    for (let index = 0; index < this.planeCount; index += 1) ranked[index] = this.planes[index]!;
    this.compared += sortInPlace(ranked, this.planeCount, comparePlanes);
    for (let index = 0; index < this.planeCount; index += 1) ranked[index]!.rank = index;
    this.compared += sortInPlace(items, count, this.compareCover);
    for (let index = 0; index < count; index += 1) {
      const plane = this.planes[items[index]!.plane]!;
      if (plane.to === 0) plane.from = index;
      plane.to = index + 1;
    }
    // Backwards, as each cell gives the one added last first.
    for (let index = count - 1; index >= 0; index -= 1) {
      const { plane, rect } = items[index]!, { from, to } = this.planes[plane]!;
      if (to - from > FEW) this.open.add(index, rects, rect);
    }
    return true;
  }

  addOpaqueMesh(mesh: AbstractMesh): void {
    const index = this.addOpaque(mesh, null, mesh.renderingGroupId, -1, this.boxOf(mesh));
    if (index >= 0) this.opaqueAlphas[index] = mesh.alphaIndex;
    this.findCovered(index);
  }

  /** Adds a batched opaque sprite, the `place`th of its rendering group and the `alphaIndex` of `like`, its batch's mesh. */
  addOpaqueSprite(sprite: Sprite, like: AbstractMesh, place: number, bounds: SpriteBounds): void {
    const index = this.addOpaque(null, sprite, like.renderingGroupId, place, bounds);
    if (index >= 0) this.opaqueAlphas[index] = like.alphaIndex;
    this.findCovered(index);
  }

  /** Where the opaque visual is kept; -1 for one that shares no plane with a see-through one, or is out of view. */
  private addOpaque(mesh: AbstractMesh | null, sprite: Sprite | null, renderingGroupId: number, place: number, box: SpriteBounds): number {
    const flat = this.depthOf(box), planeIndex = this.planeAt(renderingGroupId), index = this.opaqueCount;
    if (planeIndex < 0 || !flat) return -1;
    const plane = this.planes[planeIndex]!;
    if (box[0]! > plane.right || box[3]! < plane.left || box[1]! > plane.top || box[4]! < plane.bottom) return -1;
    if (index === this.opaquePlanes.length) this.growOpaque();
    if (!this.place(box, plane, this.opaqueRects, index * 4)) return -1;
    this.opaqueCount += 1;
    this.opaqueSprites[index] = sprite;
    this.opaqueMeshes[index] = mesh;
    this.opaquePlaces[index] = place;
    this.opaquePlanes[index] = planeIndex;
    return index;
  }

  private findCovered(index: number): void {
    if (index >= 0 && this.findUnder(index)) this.planes[this.opaquePlanes[index]!]!.covers = true;
  }

  /** Marks the see-through visuals an opaque one covers; whether it marked one. Each cell gives them in the order, so the first that draws after it ends the list. */
  private findUnder(index: number): boolean {
    const { open, opaqueRects: rects } = this, { items, rects: others } = this.seeThrough, plane = this.planes[this.opaquePlanes[index]!]!, at4 = index * 4;
    const right = cellOf(rects, at4 + RIGHT), top = cellOf(rects, at4 + TOP);
    this.knownBefore = plane.from;
    this.knownAfter = plane.to;
    this.described = false;
    let found = false;
    if (plane.to - plane.from <= FEW) {
      for (let at = plane.from; at < plane.to; at += 1) {
        const visual = items[at]!;
        this.compared += 1;
        if (visual.covered) continue;
        if (!this.drawsBefore(at, index)) break;
        if (touches(others, visual.rect, rects, at4)) visual.covered = found = true;
      }
      return found;
    }
    for (let y = cellOf(rects, at4 + BOTTOM); y <= top; y += 1) for (let x = cellOf(rects, at4 + LEFT); x <= right; x += 1) {
      const cell = y * CELLS + x;
      for (let node = open.heads[cell]!, previous = -1; node >= 0;) {
        this.compared += 1;
        const at = open.items[node]!, next = open.next[node]!, visual = items[at]!;
        if (at >= plane.to) break;
        if (visual.covered) open.unlink(cell, previous, node);
        else {
          if (at >= plane.from) {
            if (!this.drawsBefore(at, index)) break;
            if (touches(others, visual.rect, rects, at4)) {
              visual.covered = found = true;
              open.unlink(cell, previous, node);
              node = next;
              continue;
            }
          }
          previous = node;
        }
        node = next;
      }
    }
    return found;
  }

  /** Whether see-through visual `at` draws before opaque one `index` of its plane, whose see-through ones are in order. */
  private drawsBefore(at: number, index: number): boolean {
    if (at < this.knownBefore) return true;
    if (at >= this.knownAfter) return false;
    const first = this.isAfter(index, at);
    if (first) this.knownBefore = at + 1;
    else this.knownAfter = at;
    return first;
  }

  /** Whether opaque visual `index` draws after see-through one `at` of its plane. */
  private isAfter(index: number, at: number): boolean {
    this.compared += 1;
    const visual = this.seeThrough.items[at]!, own = this.seeThrough.alphas[visual.number]!, alpha = this.opaqueAlphas[index]!;
    if (own !== alpha) return own < alpha;
    if (!this.described) this.describeOpaque(this.probe, index);
    this.described = true;
    return compareIdentity(visual, this.probe) < 0;
  }

  /** Finds what draws together; false when nothing see-through is covered, and everything keeps its place. */
  solve(): boolean {
    let covers = false;
    for (let index = 0; index < this.planeCount; index += 1) covers ||= this.planes[index]!.covers;
    if (!covers) return false;
    this.followCovered();
    for (let index = 0; index < this.planeCount; index += 1) this.cutPlaneUp(index);
    const { ordered } = this, { items, count } = this.seeThrough;
    let used = 0;
    for (let index = 0; index < count; index += 1) if (items[index]!.moved) ordered[used++] = items[index]!;
    for (let index = 0; index < this.opaqueCount; index += 1) used = this.addCovers(index, used);
    this.compared += sortInPlace(ordered, used, this.compareCover);
    this.orderCount = used;
    return true;
  }

  /** Gives the visuals of a plane that move their cuts: one for each, joined while two touch. */
  private cutPlaneUp(plane: number): void {
    const { items, rects } = this.seeThrough, { from, to } = this.planes[plane]!, start = this.cutCount;
    let moved = 0;
    for (let index = from; index < to; index += 1) if (items[index]!.moved) moved += 1;
    for (let index = from; index < to; index += 1) {
      const visual = items[index]!;
      if (!visual.moved) continue;
      if (moved < CUTS_LIMIT || this.cutCount === start) this.openCut(plane, index);
      visual.cut = this.cutCount - 1;
      this.widen(visual.cut, rects, visual.rect, visual.covered);
    }
    // A joined cut may touch one it did not before.
    for (let joined = true; joined;) {
      joined = false;
      for (let cut = start; cut < this.cutCount; cut += 1) for (let other = cut + 1; other < this.cutCount; other += 1) {
        this.compared += 1;
        if (!touches(this.reaches, cut * 4, this.reaches, other * 4)) continue;
        this.widen(cut, this.cuts, other * 4, this.cutCovers[other] === 1);
        this.dropCut(other, cut, from, to);
        other -= 1;
        joined = true;
      }
    }
    this.planes[plane]!.cutFrom = start;
    this.planes[plane]!.cutTo = this.cutCount;
    if (this.cutCount - start > FEW) for (let cut = start; cut < this.cutCount; cut += 1) if (this.cutCovers[cut]) this.cutCells.add(cut, this.reaches, cut * 4);
  }

  private openCut(plane: number, first: number): void {
    const cut = this.cutCount++;
    if (cut === this.cutFirst.length) {
      this.cuts = grown(this.cuts, new Float64Array(cut * 8));
      this.reaches = grown(this.reaches, new Float64Array(cut * 8));
      this.cutFirst = grown(this.cutFirst, new Int32Array(cut * 2));
      this.cutPlane = grown(this.cutPlane, new Int32Array(cut * 2));
      this.cutCovers = grown(this.cutCovers, new Uint8Array(cut * 2));
    }
    this.cutFirst[cut] = first;
    this.cutPlane[cut] = plane;
    this.cutCovers[cut] = 0;
    this.cuts[cut * 4 + LEFT] = this.cuts[cut * 4 + BOTTOM] = 1;
    this.cuts[cut * 4 + RIGHT] = this.cuts[cut * 4 + TOP] = 0;
  }

  private widen(cut: number, rects: Rects, at: number, covered: boolean): void {
    const { cuts, reaches } = this, to = cut * 4;
    for (let side = LEFT; side <= BOTTOM; side += 1) {
      cuts[to + side] = Math.min(cuts[to + side]!, rects[at + side]!);
      reaches[to + side] = Math.max(0, cuts[to + side]! - CUT_MARGIN);
      cuts[to + side + RIGHT] = Math.max(cuts[to + side + RIGHT]!, rects[at + side + RIGHT]!);
      reaches[to + side + RIGHT] = Math.min(1, cuts[to + side + RIGHT]! + CUT_MARGIN);
    }
    if (covered) this.cutCovers[cut] = 1;
  }

  /** Cut `gone` of the plane of the visuals `[from, to)` is part of `into` now, whose first is no later; the last takes its number. */
  private dropCut(gone: number, into: number, from: number, to: number): void {
    const last = --this.cutCount, { items } = this.seeThrough;
    this.cutFirst[into] = Math.min(this.cutFirst[into]!, this.cutFirst[gone]!);
    if (gone !== last) {
      for (let side = 0; side < 4; side += 1) {
        this.cuts[gone * 4 + side] = this.cuts[last * 4 + side]!;
        this.reaches[gone * 4 + side] = this.reaches[last * 4 + side]!;
      }
      this.cutFirst[gone] = this.cutFirst[last]!;
      this.cutPlane[gone] = this.cutPlane[last]!;
      this.cutCovers[gone] = this.cutCovers[last]!;
    }
    for (let index = from; index < to; index += 1) {
      const visual = items[index]!;
      if (!visual.moved) continue;
      if (visual.cut === gone) visual.cut = into;
      else if (visual.cut === last) visual.cut = gone;
    }
  }

  /** Puts opaque visual `index` in the order once for each cut it is drawn again in, past the `used` there; how many there are then. */
  private addCovers(index: number, used: number): number {
    const planeIndex = this.opaquePlanes[index]!, { covers, cutFrom, cutTo } = this.planes[planeIndex]!;
    if (!covers) return used;
    this.described = false;
    if (cutTo - cutFrom <= FEW) {
      for (let cut = cutFrom; cut < cutTo; cut += 1) if (this.cutCovers[cut]) used = this.addCover(index, cut, used);
      return used;
    }
    const { cutCells: cells, opaqueRects: rects, reaches } = this, at = index * 4;
    const left = cellOf(rects, at + LEFT), bottom = cellOf(rects, at + BOTTOM), right = cellOf(rects, at + RIGHT), top = cellOf(rects, at + TOP);
    for (let y = bottom; y <= top; y += 1) for (let x = left; x <= right; x += 1) for (let node = cells.heads[y * CELLS + x]!; node >= 0; node = cells.next[node]!) {
      this.compared += 1;
      const cut = cells.items[node]!;
      // Each pair is asked once: in the first cell the two share.
      if (this.cutPlane[cut] !== planeIndex || x !== Math.max(left, cellOf(reaches, cut * 4 + LEFT)) || y !== Math.max(bottom, cellOf(reaches, cut * 4 + BOTTOM))) continue;
      used = this.addCover(index, cut, used);
    }
    return used;
  }

  /** The same for one cut of its plane. */
  private addCover(index: number, cut: number, used: number): number {
    const at = index * 4, plane = this.planes[this.opaquePlanes[index]!]!;
    this.compared += 1;
    if (!touches(this.opaqueRects, at, this.reaches, cut * 4) || !this.isAfter(index, this.cutFirst[cut]!)) return used;
    const visual = this.covering.next();
    visual.mesh = this.opaqueMeshes[index]!;
    visual.sprite = this.opaqueSprites[index]!;
    visual.seeThrough = false;
    visual.renderingGroupId = plane.renderingGroupId;
    visual.plane = this.opaquePlanes[index]!;
    visual.number = index;
    visual.place = this.opaquePlaces[index]!;
    visual.cut = cut;
    visual.rect = at;
    this.describeOpaque(visual, index);
    this.ordered[used] = visual;
    return used + 1;
  }

  /** Whether a cut holds all that the opaque `visual` of `order` shows in the view. */
  cutHolds(visual: CoverVisual<Sprite>): boolean {
    const { opaqueRects: rects, cuts } = this, at = visual.rect, cut = visual.cut * 4;
    return rects[at + LEFT]! >= cuts[cut + LEFT]! && rects[at + RIGHT]! <= cuts[cut + RIGHT]! && rects[at + BOTTOM]! >= cuts[cut + BOTTOM]! && rects[at + TOP]! <= cuts[cut + TOP]!;
  }

  /** Moves the covered visuals, and with each what lies behind it and touches it: from the last in the order to the first. */
  private followCovered(): void {
    const { items, count, rects } = this.seeThrough;
    for (let end = count; end > 0;) {
      let from = end - 1, moves = false;
      while (from > 0 && this.sameSurface(items[from - 1]!, items[end - 1]!)) from -= 1;
      for (let index = from; !moves && index < end; index += 1) moves = items[index]!.covered || this.touchesMoved(items[index]!);
      for (let index = from; moves && index < end; index += 1) {
        const visual = items[index]!;
        visual.moved = true;
        this.movedCells.add(index, rects, visual.rect);
      }
      end = from;
    }
  }

  private touchesMoved(visual: CoverVisual<Sprite>): boolean {
    const { movedCells: cells } = this, { items, rects } = this.seeThrough, { rect } = visual;
    const right = cellOf(rects, rect + RIGHT), top = cellOf(rects, rect + TOP);
    for (let y = cellOf(rects, rect + BOTTOM); y <= top; y += 1) for (let x = cellOf(rects, rect + LEFT); x <= right; x += 1) {
      for (let node = cells.heads[y * CELLS + x]!; node >= 0; node = cells.next[node]!) {
        const other = items[cells.items[node]!]!;
        this.compared += 1;
        if (other.renderingGroupId === visual.renderingGroupId && touches(rects, other.rect, rects, rect)) return true;
      }
    }
    return false;
  }

  /**
   * Draws `mesh` next: a visual of `order`, or a batch of those from `visual` on. `copy`: no pass lists it. `moved`: it
   * leaves its place, as each that blends does; any other draws once more, in its cut.
   */
  draw(mesh: AbstractMesh, visual: CoverVisual<Sprite>, copy = false, moved = visual.seeThrough): void {
    const index = this.drawCount++;
    this.drawMeshes[index] = mesh;
    this.drawBlends[index] = visual.seeThrough;
    this.drawGroups[index] = visual.renderingGroupId;
    this.drawDepths[index] = this.planes[visual.plane]!.depth;
    this.drawCopies[index] = copy;
    this.drawCuts[index] = moved ? -1 : visual.cut;
    this.ranks.set(mesh, index);
  }

  /** Which of the draws of `renderingGroupId` is `mesh`, the last where there are several; -1 when none is. */
  rankOf(mesh: AbstractMesh, renderingGroupId: number): number {
    const rank = this.ranks.get(mesh);
    return rank !== undefined && this.drawGroups[rank] === renderingGroupId ? rank : -1;
  }

  /** Whether a flat visual of these world bounds is in the view at all. */
  touchesView(bounds: SpriteBounds): boolean {
    return this.measure(this.asked, bounds) && this.place(bounds, this.asked, this.askedRect, 0);
  }

  /** Writes where the view shows the plane of a flat `box`; false when it lies before or behind what the camera sees. */
  private measure(plane: CoverPlane, box: SpriteBounds): boolean {
    const m = this.view, z = box[5]!, w = z * m[11]! + m[15]!, depth = z * m[10]! + m[14]!;
    plane.z = z;
    plane.perX = m[0]! / w / 2; plane.atX = ((z * m[8]! + m[12]!) / w + 1) / 2;
    plane.perY = m[5]! / w / 2; plane.atY = ((z * m[9]! + m[13]!) / w + 1) / 2;
    // A view that is not upright has other depths beside the middle one: its boxes tell for themselves.
    return w > 0 && (!this.upright || depth >= -w * 1.0001 && depth <= w * 1.0001);
  }

  /** The plane of `renderingGroupId` at the depth in `key`, or -1. */
  private planeAt(renderingGroupId: number): number {
    const depth = this.key[0]!;
    // Most visuals share the plane of the one before.
    const last = this.lastPlane;
    if (last >= 0 && this.planes[last]!.depth === depth && this.planes[last]!.renderingGroupId === renderingGroupId) return last;
    const table = this.planeTable, mask = table.length - 1;
    for (let at = hashPlane(renderingGroupId, (depth * 65536) | 0) & mask; table[at]! > 0; at = (at + 1) & mask) {
      const plane = this.planes[table[at]! - 1]!;
      if (plane.depth === depth && plane.renderingGroupId === renderingGroupId) return (this.lastPlane = table[at]! - 1);
    }
    return -1;
  }

  /** Puts plane `index` in the table, which stays at least half empty. */
  private enlist(index: number): void {
    if (this.planeCount * 2 > this.planeTable.length) {
      this.planeTable = new Int32Array(this.planeTable.length * 2);
      for (let at = 0; at < index; at += 1) this.insertPlane(at);
    }
    this.insertPlane(index);
  }

  private insertPlane(index: number): void {
    const table = this.planeTable, mask = table.length - 1, plane = this.planes[index]!;
    let at = hashPlane(plane.renderingGroupId, (plane.depth * 65536) | 0) & mask;
    while (table[at]! > 0) at = (at + 1) & mask;
    table[at] = index + 1;
  }

  private describeOpaque(visual: CoverVisual<Sprite>, index: number): void {
    const mesh = this.opaqueMeshes[index];
    if (mesh) describeMesh(visual, mesh);
    else this.describe(visual, this.opaqueSprites[index]!);
  }

  private growOpaque(): void {
    const length = this.opaquePlanes.length * 2;
    this.opaqueRects = grown(this.opaqueRects, new Float64Array(length * 4));
    this.opaqueAlphas = grown(this.opaqueAlphas, new Float64Array(length));
    this.opaquePlaces = grown(this.opaquePlaces, new Int32Array(length));
    this.opaquePlanes = grown(this.opaquePlanes, new Int32Array(length));
  }
}

/** Of a plane whose depth, in 65,536ths, is `depth`. */
const hashPlane = (renderingGroupId: number, depth: number): number => (Math.imul(depth, 0x9e3779b1) >>> 8) + renderingGroupId * 31;

function describeMesh(visual: CoverVisual, mesh: AbstractMesh): void {
  const metadata = mesh.metadata as { sortingGroupId?: string; sortingLayerKey?: number; tilemapLayer?: { ordinal?: number }; sortingName?: string; sortingUniqueId?: number } | null;
  visual.sortGroup = metadata?.sortingGroupId ?? mesh.name;
  visual.sortLayer = metadata?.sortingLayerKey ?? 0;
  visual.ordinal = metadata?.tilemapLayer?.ordinal ?? 0;
  visual.name = metadata?.sortingName ?? mesh.name;
  visual.id = metadata?.sortingUniqueId ?? mesh.uniqueId;
}

/** A plan as the passes that draw it read it, whatever its batched sprites are. */
export type DrawnCoverPlan = Pick<SpriteCoverPlan, "drawCount" | "drawMeshes" | "drawBlends" | "drawGroups" | "drawDepths" | "drawCopies" | "drawCuts" | "cuts" | "rankOf">;

/** Plans what the pass that draws `camera`'s view now covers; null for a view it plans nothing for. */
export type CoverPlanner = (camera: Camera) => DrawnCoverPlan | null;

const scenePlanners = new WeakMap<Scene, CoverPlanner>();

/**
 * Has `scene`'s passes ask `planner` for their plan (`sceneCoverPlanner`): the batcher's, which draws covering sprites
 * again on their own. Each asks as it draws, since a cut is a place on screen: a Camera Shake, a Portal or a Pixel Art
 * picture's own projection moves the camera after the frame's other preparation. Passes of a Scene without one plan from
 * what they draw.
 */
export function setSceneCoverPlanner(scene: Scene, planner: CoverPlanner | null): void {
  if (planner) scenePlanners.set(scene, planner);
  else scenePlanners.delete(scene);
}

export function sceneCoverPlanner(scene: Scene): CoverPlanner | undefined {
  return scenePlanners.get(scene);
}
