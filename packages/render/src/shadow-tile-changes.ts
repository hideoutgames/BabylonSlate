import { boxMissesView, projectBox } from "./project-box";
import type { CascadeArea } from "./shadow-atlas";

/** Texels a tile's part to redraw reaches past what its casters cover: the ones they touch, and rounding. */
const MARGIN_TEXELS = 2;
/** Boxes a tile's part is bounded from: past it so many casters moved that measuring more costs more than drawing it whole. */
const MAX_BOXES = 256;
/** Every tile's bit. */
const ALL = -1;

/**
 * Which part of each tile of a shadow map its changed casters cover, in the view the tile was last drawn with: the
 * bounds of every old and new box added since `begin`. One per refresh, written over by the next.
 */
export class ShadowTileChanges {
  private count = 0;
  /** The tiles that changed anywhere in them (a bit each). */
  private whole = 0;
  private readonly views: ArrayLike<number>[] = [];
  private readonly margins: number[] = [];
  private readonly boxes: number[] = [];
  private readonly parts: CascadeArea[] = [];
  private readonly rect = new Float64Array(4);

  begin(): void {
    this.count = this.whole = 0;
  }

  /** Adds the map's next tile: `view`, its view-projection, and its `size` in texels. */
  addTile(view: ArrayLike<number>, size: number): void {
    const index = this.count++;
    this.views[index] = view;
    this.margins[index] = 2 * MARGIN_TEXELS / size;
    this.boxes[index] = 0;
    const part = (this.parts[index] ??= { minX: 0, minY: 0, maxX: 0, maxY: 0 });
    part.minX = part.minY = Infinity;
    part.maxX = part.maxY = -Infinity;
  }

  /** The tiles of `tiles` (a bit each) changed, where is not known. */
  addWhole(tiles = ALL): void {
    this.whole |= tiles;
  }

  /** The tiles of `tiles` (a bit each) changed where the world box `box` (min x, y, z, max x, y, z) stands. */
  addBox(box: ArrayLike<number>, tiles = ALL): void {
    const rect = this.rect;
    for (let tile = 0; tile < this.count; tile++) {
      const bit = 1 << tile;
      if (!(tiles & bit) || this.whole & bit) continue;
      const view = this.views[tile]!, margin = this.margins[tile]!, part = this.parts[tile]!;
      if (boxMissesView(view, box, 0)) continue;
      if (++this.boxes[tile]! > MAX_BOXES) {
        this.whole |= bit;
        continue;
      }
      projectBox(view, box, 0, rect);
      part.minX = Math.min(part.minX, rect[0]! - margin);
      part.minY = Math.min(part.minY, rect[1]! - margin);
      part.maxX = Math.max(part.maxX, rect[2]! + margin);
      part.maxY = Math.max(part.maxY, rect[3]! + margin);
      // One that covers the tile is the tile.
      if (part.minX <= -1 && part.maxX >= 1 && part.minY <= -1 && part.maxY >= 1) this.whole |= bit;
    }
  }

  /** Whether `tile` changed. */
  changed(tile: number): boolean {
    if (this.whole & (1 << tile)) return true;
    const part = this.parts[tile]!;
    return part.minX < 1 && part.maxX > -1 && part.minY < 1 && part.maxY > -1;
  }

  /** The part of `tile` that changed (`changed`); null for all of it. */
  part(tile: number): CascadeArea | null {
    return this.whole & (1 << tile) ? null : this.parts[tile]!;
  }
}
