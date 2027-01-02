import { MODEL_CHUNK, type NavTriangles } from "./coarse-triangles";
import type { NavTileInput, NavTileSource } from "./tile-input";

/** Triangles a cell of the index holds on average. */
const TRIANGLES_PER_CELL = 32;

/** Values a cell of the index has in `bounds`: its smallest and largest x, y and z. */
const BOUNDS = 6;

/**
 * A mesh's triangles sorted once into the cells of a grid, for every actor that shows it. Each triangle is in the cell
 * of its middle, and a cell knows the box around its own triangles, so a tile passes over whole cells and no triangle is
 * in two. Made in one pass over the triangles, unlike a tree: a Model arrives while the game runs.
 */
export class NavTriangleIndex {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly positions: Float32Array;
  /** Vertex indices, the triangles of a cell together. */
  readonly indices: Uint16Array | Uint32Array;
  /** Where each used cell's triangles start, and where the last ones end. */
  readonly starts: Uint32Array;
  readonly bounds: Float32Array;

  /** See `NavTriangles`; in the order of `indices`. */
  readonly normals: Float32Array | null;

  private constructor(parts: Pick<NavTriangleIndex, "minX" | "minY" | "minZ" | "maxX" | "maxY" | "maxZ" | "positions" | "indices" | "starts" | "bounds" | "normals">) {
    this.minX = parts.minX; this.minY = parts.minY; this.minZ = parts.minZ;
    this.maxX = parts.maxX; this.maxY = parts.maxY; this.maxZ = parts.maxZ;
    this.positions = parts.positions;
    this.indices = parts.indices;
    this.starts = parts.starts;
    this.bounds = parts.bounds;
    this.normals = parts.normals;
  }

  /** Takes over `positions`. Works in steps of `MODEL_CHUNK`. */
  static *make({ positions, indices, normals }: NavTriangles): Generator<void, NavTriangleIndex, unknown> {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      if (i % (MODEL_CHUNK * 12) === MODEL_CHUNK * 12 - 3) yield;
      const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const triangles = Math.floor(indices.length / 3);
    const sizeX = maxX - minX, sizeY = maxY - minY, sizeZ = maxZ - minZ;
    // Cubes, as many as give a cell its share if the triangles lay evenly on the box's faces.
    const area = 2 * (sizeX * sizeY + sizeY * sizeZ + sizeZ * sizeX);
    const edge = Math.sqrt(area * TRIANGLES_PER_CELL / Math.max(1, triangles)) || 1;
    const columns = cellsAlong(sizeX, edge), layers = cellsAlong(sizeY, edge), rows = cellsAlong(sizeZ, edge);
    const cells = columns * layers * rows;
    const cellOf = new Uint32Array(triangles), counts = new Uint32Array(cells + 1);
    for (let triangle = 0; triangle < triangles; triangle++) {
      if (triangle % MODEL_CHUNK === MODEL_CHUNK - 1) yield;
      const a = indices[triangle * 3]! * 3, b = indices[triangle * 3 + 1]! * 3, c = indices[triangle * 3 + 2]! * 3;
      const at = (axis: number) => (positions[a + axis]! + positions[b + axis]! + positions[c + axis]!) / 3;
      const cell = cellAt(at(0) - minX, edge, columns) + columns * (cellAt(at(1) - minY, edge, layers) + layers * cellAt(at(2) - minZ, edge, rows));
      cellOf[triangle] = cell;
      counts[cell + 1]!++;
    }
    let used = 0;
    for (let cell = 0; cell < cells; cell++) {
      if (counts[cell + 1]! > 0) used++;
      counts[cell + 1]! += counts[cell]!;
    }
    const sorted = indices instanceof Uint16Array ? new Uint16Array(triangles * 3) : new Uint32Array(triangles * 3);
    const next = counts.slice(0, cells), turned = normals && new Float32Array(triangles * 3);
    for (let triangle = 0; triangle < triangles; triangle++) {
      if (triangle % (MODEL_CHUNK * 4) === MODEL_CHUNK * 4 - 1) yield;
      const to = next[cellOf[triangle]!]!++ * 3;
      if (turned) for (let axis = 0; axis < 3; axis++) turned[to + axis] = normals[triangle * 3 + axis]!;
      sorted[to] = indices[triangle * 3]!;
      sorted[to + 1] = indices[triangle * 3 + 1]!;
      sorted[to + 2] = indices[triangle * 3 + 2]!;
    }
    const starts = new Uint32Array(used + 1), bounds = new Float32Array(used * BOUNDS);
    let entry = 0;
    for (let cell = 0; cell < cells; cell++) {
      const from = counts[cell]!, to = counts[cell + 1]!;
      if (from === to) continue;
      // A cell has about `TRIANGLES_PER_CELL`.
      if (entry % (MODEL_CHUNK / 16) === MODEL_CHUNK / 16 - 1) yield;
      starts[entry] = from;
      const box = bounds.subarray(entry * BOUNDS, (entry + 1) * BOUNDS);
      box.fill(Infinity, 0, 3);
      box.fill(-Infinity, 3);
      for (let corner = from * 3; corner < to * 3; corner++) for (let axis = 0; axis < 3; axis++) {
        const value = positions[sorted[corner]! * 3 + axis]!;
        if (value < box[axis]!) box[axis] = value;
        if (value > box[axis + 3]!) box[axis + 3] = value;
      }
      entry++;
    }
    starts[used] = triangles;
    return new NavTriangleIndex({ minX, minY, minZ, maxX, maxY, maxZ, positions, indices: sorted, starts, bounds, normals: turned });
  }

  /** Bytes it keeps. */
  get bytes(): number {
    return this.positions.byteLength + this.indices.byteLength + this.starts.byteLength + this.bounds.byteLength + (this.normals?.byteLength ?? 0);
  }
}

/** At most this many cells along one side, so that a few triangles far apart make no huge grid. */
const MAX_CELLS_ALONG = 64;
const cellsAlong = (size: number, edge: number): number => Math.min(MAX_CELLS_ALONG, Math.max(1, Math.ceil(size / edge)));
const cellAt = (offset: number, edge: number, cells: number): number => Math.min(cells - 1, Math.max(0, Math.floor(offset / edge)));

/** World units (a tenth of a millimetre) by which a tile asks for more than it reads. */
const HAIR = 0.01;

/** One actor's copy of a mesh: where the shared triangles of an index lie. */
export class NavMeshSource implements NavTileSource {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly index: NavTriangleIndex;
  private readonly world: ArrayLike<number>;
  private readonly local: ArrayLike<number>;
  private readonly mirrored: boolean;

  /** `world` takes the mesh's own space to Recast's (rows of axes, then the translation); `local` is its inverse. */
  constructor(index: NavTriangleIndex, world: ArrayLike<number>, local: ArrayLike<number>) {
    this.index = index;
    this.world = world;
    this.local = local;
    this.mirrored = mirrors(world);
    const box = placedBox(index, world);
    this.minX = box[0]!; this.minY = box[1]!; this.minZ = box[2]!;
    this.maxX = box[3]!; this.maxY = box[4]!; this.maxZ = box[5]!;
  }

  same(other: NavTileSource): boolean {
    return other instanceof NavMeshSource && other.index === this.index && sameValues(other.world, this.world);
  }

  write(input: NavTileInput, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const { index, world: m, local: l, mirrored } = this, { positions: from, indices, starts, bounds, normals } = index;
    // The rectangle as tall as this copy, in the mesh's own space; a hair more, or rounding leaves out a flat floor.
    let lowX = Infinity, lowY = Infinity, lowZ = Infinity, highX = -Infinity, highY = -Infinity, highZ = -Infinity;
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? maxX + HAIR : minX - HAIR, y = corner & 2 ? this.maxY + HAIR : this.minY - HAIR, z = corner & 4 ? maxZ + HAIR : minZ - HAIR;
      const lx = x * l[0]! + y * l[3]! + z * l[6]! + l[9]!, ly = x * l[1]! + y * l[4]! + z * l[7]! + l[10]!, lz = x * l[2]! + y * l[5]! + z * l[8]! + l[11]!;
      if (lx < lowX) lowX = lx;
      if (lx > highX) highX = lx;
      if (ly < lowY) lowY = ly;
      if (ly > highY) highY = ly;
      if (lz < lowZ) lowZ = lz;
      if (lz > highZ) highZ = lz;
    }
    for (let cell = 0; cell + 1 < starts.length; cell++) {
      const box = cell * 6;
      if (bounds[box]! > highX || bounds[box + 3]! < lowX || bounds[box + 1]! > highY || bounds[box + 4]! < lowY || bounds[box + 2]! > highZ || bounds[box + 5]! < lowZ) continue;
      const first = starts[cell]!, last = starts[cell + 1]!;
      input.reserve((last - first) * 3, last - first);
      const { positions, indices: out } = input;
      for (let triangle = first; triangle < last; triangle++) {
        const vertex = input.vertexCount, at = vertex * 3;
        for (let corner = 0; corner < 3; corner++) {
          const v = indices[triangle * 3 + corner]! * 3, x = from[v]!, y = from[v + 1]!, z = from[v + 2]!, to = at + corner * 3;
          positions[to] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
          positions[to + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
          positions[to + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
        }
        // Written over by the next one when it lies beside the tile.
        if (positions[at]! > maxX && positions[at + 3]! > maxX && positions[at + 6]! > maxX) continue;
        if (positions[at]! < minX && positions[at + 3]! < minX && positions[at + 6]! < minX) continue;
        if (positions[at + 2]! > maxZ && positions[at + 5]! > maxZ && positions[at + 8]! > maxZ) continue;
        if (positions[at + 2]! < minZ && positions[at + 5]! < minZ && positions[at + 8]! < minZ) continue;
        const to = input.triangleCount * 3;
        out[to] = vertex;
        out[to + 1] = mirrored ? vertex + 2 : vertex + 1;
        out[to + 2] = mirrored ? vertex + 1 : vertex + 2;
        if (normals) {
          // A surface's normal turns with the inverse, whatever scales and mirrors it.
          const nx = normals[triangle * 3]!, ny = normals[triangle * 3 + 1]!, nz = normals[triangle * 3 + 2]!;
          input.flag(nx * l[0]! + ny * l[1]! + nz * l[2]!, nx * l[3]! + ny * l[4]! + nz * l[5]!, nx * l[6]! + ny * l[7]! + nz * l[8]!);
        }
        input.vertexCount += 3;
        input.triangleCount += 1;
      }
    }
  }
}

/** The most a placement makes any length grow: exact without skew, and never too little. */
export function largestScale(m: ArrayLike<number>): number {
  let most = 0;
  for (let a = 0; a < 9; a += 3) {
    let sum = 0;
    for (let b = 0; b < 9; b += 3) sum += Math.abs(m[a]! * m[b]! + m[a + 1]! * m[b + 1]! + m[a + 2]! * m[b + 2]!);
    most = Math.max(most, sum);
  }
  return Math.sqrt(most);
}

/** Whether a placement turns triangles over: an odd number of its axes is mirrored. */
export function mirrors(m: ArrayLike<number>): boolean {
  return m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!) < 0;
}

/** The box around `box` once placed: smallest x, y, z, then largest. */
export function placedBox(box: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }, m: ArrayLike<number>): number[] {
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const x = corner & 1 ? box.maxX : box.minX, y = corner & 2 ? box.maxY : box.minY, z = corner & 4 ? box.maxZ : box.minZ;
    for (let axis = 0; axis < 3; axis++) {
      const value = x * m[axis]! + y * m[3 + axis]! + z * m[6 + axis]! + m[9 + axis]!;
      out[axis] = Math.min(out[axis]!, value);
      out[axis + 3] = Math.max(out[axis + 3]!, value);
    }
  }
  return out;
}

export function sameValues(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
