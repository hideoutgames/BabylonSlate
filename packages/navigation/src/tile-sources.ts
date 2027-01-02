import { blockerPrisms } from "./blocker-volumes";
import type { NavMeshRecastConfig } from "./recast-config";
import { SURFACE_ROUNDING } from "./settings";
import type { NavTileInput, NavTileMark, NavTileSource } from "./tile-input";
import { mirrors, placedBox, sameValues } from "./tile-model";
import { NAV_UNITS_PER_METRE } from "./types";

/** A source of few triangles (a Collider, a built-in shape), which each of its tiles takes whole. */
export class NavTriangleSource implements NavTileSource {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  private readonly positions: Float32Array;
  private readonly indices: Uint16Array | Uint32Array;

  /** `positions` and `indices` are in Recast's space and winding. */
  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>) {
    this.positions = Float32Array.from(positions);
    this.indices = positions.length / 3 > 0xffff ? Uint32Array.from(indices) : Uint16Array.from(indices);
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i + 2 < this.positions.length; i += 3) {
      const x = this.positions[i]!, y = this.positions[i + 1]!, z = this.positions[i + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
  }

  same(other: NavTileSource): boolean {
    return other instanceof NavTriangleSource && sameValues(other.positions, this.positions) && sameValues(other.indices, this.indices);
  }

  write(input: NavTileInput): void {
    const { positions, indices } = this;
    const vertices = positions.length / 3, triangles = indices.length / 3;
    input.reserve(vertices, triangles);
    input.positions.set(positions, input.vertexCount * 3);
    const base = input.vertexCount, at = input.triangleCount * 3, out = input.indices;
    for (let i = 0; i < indices.length; i++) out[at + i] = base + indices[i]!;
    input.vertexCount += vertices;
    input.triangleCount += triangles;
  }
}

/** A Landscape's heights and where it lies. */
export interface NavHeightGrid {
  /** Z-major heights, `samplesX` in a row. They are read, never copied. */
  heights: Float32Array;
  samplesX: number;
  samplesZ: number;
  width: number;
  depth: number;
  /** Local space into Recast's: three rows of axes and the translation, as `AffineTransform` in `@haptic/core`. */
  world: ArrayLike<number>;
  /** The inverse of `world`. */
  local: ArrayLike<number>;
}

/**
 * A heightfield, of which a tile takes the cells under it and no others: what a tile costs follows from how dense the
 * heights are, not from how large the Landscape is, and the grid itself is the index that finds them.
 */
export class NavHeightSource implements NavTileSource {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  private readonly grid: NavHeightGrid;
  /** The world turns the grid's winding over (an odd number of mirrored axes). */
  private readonly mirrored: boolean;

  constructor(grid: NavHeightGrid) {
    this.grid = grid;
    const { heights } = grid;
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < heights.length; i++) {
      const height = heights[i]!;
      if (height < low) low = height;
      if (height > high) high = height;
    }
    const box = placedBox({ minX: -grid.width / 2, minY: low, minZ: -grid.depth / 2, maxX: grid.width / 2, maxY: high, maxZ: grid.depth / 2 }, grid.world);
    this.minX = box[0]!; this.minY = box[1]!; this.minZ = box[2]!;
    this.maxX = box[3]!; this.maxY = box[4]!; this.maxZ = box[5]!;
    this.mirrored = mirrors(grid.world);
  }

  same(other: NavTileSource): boolean {
    if (!(other instanceof NavHeightSource)) return false;
    const a = this.grid, b = other.grid;
    return a.heights === b.heights && a.width === b.width && a.depth === b.depth && sameValues(a.world, b.world);
  }

  write(input: NavTileInput, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const { heights, samplesX, samplesZ, width, depth, world: m, local: l } = this.grid;
    // The rectangle, as tall as the Landscape, in the grid's own space: turned or tilted, the cells under it are in here.
    let fromX = Infinity, fromZ = Infinity, toX = -Infinity, toZ = -Infinity;
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? maxX : minX, y = corner & 2 ? this.maxY : this.minY, z = corner & 4 ? maxZ : minZ;
      const lx = x * l[0]! + y * l[3]! + z * l[6]! + l[9]!, lz = x * l[2]! + y * l[5]! + z * l[8]! + l[11]!;
      if (lx < fromX) fromX = lx;
      if (lx > toX) toX = lx;
      if (lz < fromZ) fromZ = lz;
      if (lz > toZ) toZ = lz;
    }
    const stepX = width / (samplesX - 1), stepZ = depth / (samplesZ - 1);
    const x0 = Math.max(0, Math.floor((fromX + width / 2) / stepX)), x1 = Math.min(samplesX - 1, Math.ceil((toX + width / 2) / stepX));
    const z0 = Math.max(0, Math.floor((fromZ + depth / 2) / stepZ)), z1 = Math.min(samplesZ - 1, Math.ceil((toZ + depth / 2) / stepZ));
    if (x0 >= x1 || z0 >= z1) return;
    const columns = x1 - x0 + 1, rows = z1 - z0 + 1;
    input.reserve(columns * rows, (columns - 1) * (rows - 1) * 2);
    const { positions, indices } = input;
    let at = input.vertexCount * 3;
    for (let iz = z0; iz <= z1; iz++) {
      const z = iz * stepZ - depth / 2;
      for (let ix = x0; ix <= x1; ix++) {
        const x = ix * stepX - width / 2, y = heights[iz * samplesX + ix]!;
        positions[at++] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
        positions[at++] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
        positions[at++] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
      }
    }
    // Split along the diagonal physics and the drawn Landscape split each cell along, facing up.
    const second = this.mirrored ? 1 : columns, third = this.mirrored ? columns : 1;
    let to = input.triangleCount * 3;
    for (let row = 0; row < rows - 1; row++) for (let column = 0; column < columns - 1; column++) {
      const corner = input.vertexCount + row * columns + column, far = corner + columns + 1;
      indices[to++] = corner; indices[to++] = corner + second; indices[to++] = corner + third;
      indices[to++] = corner + third; indices[to++] = corner + second; indices[to++] = far;
    }
    input.vertexCount += columns * rows;
    input.triangleCount += (columns - 1) * (rows - 1) * 2;
  }
}

/** How far over and under its own volume a Cost blocker prices ground, as a bake does (`COST_VOLUME_SURFACE_MARGIN`). */
const COST_MARGIN = 0.5 * NAV_UNITS_PER_METRE;

/** A convex volume that closes the ground in and too low under it, or prices it, as a bake's blockers do (`withBlockers`). */
export class NavVolumeSource implements NavTileSource {
  readonly volume = true;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  private readonly points: Float32Array;
  private readonly area: number;
  private readonly marks: readonly NavTileMark[];

  /** `area` is 0 to close the ground, else the area of its price, and `cost` that price. */
  constructor(points: ArrayLike<number>, config: NavMeshRecastConfig, area: number, cost: number) {
    this.points = Float32Array.from(points);
    this.area = area;
    const { cs, ch, walkableHeight } = config;
    this.marks = blockerPrisms(points, cs, ch).map(({ outline, bottom, top }) => area === 0
      ? { outline: Float32Array.from(outline), bottom: bottom - (walkableHeight - 1) * ch, top: top + SURFACE_ROUNDING * ch, area, rank: Infinity }
      : { outline: Float32Array.from(outline), bottom: bottom - COST_MARGIN, top: top + COST_MARGIN, area, rank: cost });
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const { outline, bottom, top } of this.marks) {
      minY = Math.min(minY, bottom);
      maxY = Math.max(maxY, top);
      for (let i = 0; i < outline.length; i += 3) {
        minX = Math.min(minX, outline[i]!); maxX = Math.max(maxX, outline[i]!);
        minZ = Math.min(minZ, outline[i + 2]!); maxZ = Math.max(maxZ, outline[i + 2]!);
      }
    }
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
  }

  same(other: NavTileSource): boolean {
    return other instanceof NavVolumeSource && other.area === this.area && sameValues(other.points, this.points);
  }

  write(input: NavTileInput): void {
    for (const mark of this.marks) input.marks.push(mark);
  }
}
