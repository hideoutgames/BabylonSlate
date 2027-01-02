/** Triangles in Recast's winding, in a mesh's own space. */
export interface NavTriangles {
  readonly positions: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
  /**
   * For each triangle of a coarser copy the normal (of any length) of the surface it stands for: merged vertices tilt
   * small triangles, and what agents can walk on is the slope of the surface itself. Null: each has its own.
   */
  readonly normals: Float32Array | null;
}

/** Vertices or triangles that the makers of copies and indices go through between two `yield`s. */
export const MODEL_CHUNK = 4096;

/** A copy is worth its second-hand shape only when it has at most this part of the triangles. */
const WORTH = 0.6;

/** Which way a surface faces, of six, or 6 when it has no area: parts of one edge that face differently are kept apart. */
const facing = (x: number, y: number, z: number): number => {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax + ay + az === 0) return 6;
  return ay >= ax && ay >= az ? (y >= 0 ? 0 : 1) : ax >= az ? (x >= 0 ? 2 : 3) : z >= 0 ? 4 : 5;
};

/** Finds equal triples of whole numbers: open addressing in flat arrays, which allocates nothing for each. */
class Triples {
  private keys: Int32Array;
  private slots: Int32Array;
  count = 0;

  constructor(expected: number) {
    this.keys = new Int32Array(Math.max(64, expected) * 3);
    this.slots = new Int32Array(1 << Math.ceil(Math.log2(Math.max(64, expected) * 2)));
  }

  /** The number of the triple, in the order they first came; a new one's is `count` from before. */
  idOf(a: number, b: number, c: number): number {
    const slot = this.slotOf(a, b, c), entry = this.slots[slot]!;
    if (entry !== 0) return entry - 1;
    const at = this.count * 3;
    if (at === this.keys.length) {
      const grown = new Int32Array(at * 2);
      grown.set(this.keys);
      this.keys = grown;
    }
    this.keys[at] = a; this.keys[at + 1] = b; this.keys[at + 2] = c;
    this.slots[slot] = ++this.count;
    if (this.count * 2 > this.slots.length) this.grow();
    return this.count - 1;
  }

  has(a: number, b: number, c: number): boolean {
    return this.slots[this.slotOf(a, b, c)] !== 0;
  }

  /** Whether the numbers of two triples lie at most 1 apart each. */
  near(one: number, other: number): boolean {
    const { keys } = this, a = one * 3, b = other * 3;
    return Math.abs(keys[a]! - keys[b]!) <= 1 && Math.abs(keys[a + 1]! - keys[b + 1]!) <= 1 && Math.abs(keys[a + 2]! - keys[b + 2]!) <= 1;
  }

  /** Where the triple is, or would be. */
  private slotOf(a: number, b: number, c: number): number {
    const mask = this.slots.length - 1;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) >>> 0;
    slot = (slot ^ (slot >>> 15)) & mask;
    for (let entry = this.slots[slot]!; entry !== 0; entry = this.slots[slot = (slot + 1) & mask]!) {
      const at = (entry - 1) * 3;
      if (this.keys[at] === a && this.keys[at + 1] === b && this.keys[at + 2] === c) break;
    }
    return slot;
  }

  private grow(): void {
    this.slots = new Int32Array(this.slots.length * 2);
    for (let id = 0; id < this.count; id++) this.slots[this.slotOf(this.keys[id * 3]!, this.keys[id * 3 + 1]!, this.keys[id * 3 + 2]!)] = id + 1;
  }
}

/**
 * A copy with fewer triangles whose surface lies nowhere farther than `reach` from the mesh's: all vertices inside one
 * box of a grid become their middle. `reach` is given along each axis of the mesh, as its actor scales them: the box is as
 * wide in each, so that its diagonal where the actor places it is the reach there. A triangle follows its corners, so a closed
 * surface stays closed and a hole wider than that stays open. One that shrinks to a line or a point still stands in an
 * agent's way (a dense thin railing is nothing else), so it is kept unless a triangle of that facing covers it.
 * Null when too few would go. Works in steps of `MODEL_CHUNK`, since a Model can arrive while the game runs.
 */
export function* coarseTriangles({ positions, indices }: NavTriangles, reach: readonly [number, number, number]): Generator<void, NavTriangles | null, unknown> {
  const triangles = Math.floor(indices.length / 3), [wide, high, deep] = reach.map((length) => length / Math.sqrt(3)) as [number, number, number];
  const cubes = new Triples(triangles >> 2), cubeOf = new Int32Array(positions.length / 3).fill(-1);
  const sums: number[] = [], counts: number[] = [];
  for (let corner = 0; corner < triangles * 3; corner++) {
    if (corner % MODEL_CHUNK === MODEL_CHUNK - 1) yield;
    const vertex = indices[corner]!;
    if (cubeOf[vertex] !== -1) continue;
    const x = positions[vertex * 3]!, y = positions[vertex * 3 + 1]!, z = positions[vertex * 3 + 2]!;
    const cube = cubes.idOf(Math.floor(x / wide), Math.floor(y / high), Math.floor(z / deep));
    cubeOf[vertex] = cube;
    if (cube === counts.length) {
      counts.push(1);
      sums.push(x, y, z);
    } else {
      counts[cube]!++;
      sums[cube * 3]! += x; sums[cube * 3 + 1]! += y; sums[cube * 3 + 2]! += z;
    }
  }
  const middles = new Float32Array(sums.length);
  for (let cube = 0; cube < counts.length; cube++) for (let axis = 0; axis < 3; axis++) middles[cube * 3 + axis] = sums[cube * 3 + axis]! / counts[cube]!;

  const most = Math.floor(triangles * WORTH);
  // As large as they can get, so that none is moved to a larger place within a step: memory that is not written costs nothing.
  const faces = new Triples(most), covered = new Triples(triangles * 2), out = new Int32Array(most * 3), normals = new Float32Array(most * 3);
  let count = 0;
  const cover = (a: number, b: number, side: number) => covered.idOf(Math.min(a, b), Math.max(a, b), side);
  // Whole triangles first: what they cover needs no line.
  for (let pass = 0; pass < 2; pass++) for (let triangle = 0; triangle < triangles; triangle++) {
    if (triangle % MODEL_CHUNK === MODEL_CHUNK - 1) yield;
    const i = indices[triangle * 3]!, j = indices[triangle * 3 + 1]!, k = indices[triangle * 3 + 2]!;
    let a = cubeOf[i]!, b = cubeOf[j]!, c = cubeOf[k]!;
    const whole = a !== b && b !== c && c !== a;
    if (whole !== (pass === 0)) continue;
    const ux = positions[j * 3]! - positions[i * 3]!, uy = positions[j * 3 + 1]! - positions[i * 3 + 1]!, uz = positions[j * 3 + 2]! - positions[i * 3 + 2]!;
    const vx = positions[k * 3]! - positions[i * 3]!, vy = positions[k * 3 + 1]! - positions[i * 3 + 1]!, vz = positions[k * 3 + 2]! - positions[i * 3 + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, side = facing(nx, ny, nz);
    if (whole) {
      // The smallest first, in the same turn: a triangle that comes twice is one.
      while (a > b || a > c) [a, b, c] = [b, c, a];
      const face = faces.idOf(a, b, c);
      if (face < count) {
        normals[face * 3]! += nx; normals[face * 3 + 1]! += ny; normals[face * 3 + 2]! += nz;
        continue;
      }
      cover(a, b, side); cover(b, c, side); cover(c, a, side);
      cover(a, a, side); cover(b, b, side); cover(c, c, side);
    } else {
      if (a === b) b = c;
      const known = covered.count;
      if (cover(a, b, side) < known) continue;
      // Between two cubes side by side that both have such surface: nothing of it is farther from that than a cube.
      if (a !== b && cubes.near(a, b) && covered.has(a, a, side) && covered.has(b, b, side)) continue;
      cover(a, a, side); cover(b, b, side);
      c = b;
    }
    if (count === most) return null;
    const at = count++ * 3;
    out[at] = a; out[at + 1] = b; out[at + 2] = c;
    normals[at] = nx; normals[at + 1] = ny; normals[at + 2] = nz;
  }
  return { positions: middles, indices: counts.length <= 0x10000 ? new Uint16Array(out.subarray(0, count * 3)) : new Uint32Array(out.subarray(0, count * 3)), normals: normals.slice(0, count * 3) };
}
