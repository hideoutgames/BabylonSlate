/** An upright piece of a volume that closes ground, or prices it: `outline` (flat x, y, z) from `bottom` to `top`. */
export interface NavTileMark { outline: Float32Array; bottom: number; top: number; area: number; rank: number }

/**
 * The triangles of the tile that is being built, in Recast's space and winding (counter-clockwise from above is
 * ground). One is kept and written over for every tile: it grows to the largest tile and then allocates nothing.
 */
export class NavTileInput {
  positions = new Float32Array(3 * 256);
  indices = new Int32Array(3 * 256);
  vertexCount = 0;
  triangleCount = 0;
  /** What a triangle is whatever its own slope: 1 walkable, 2 not, 0 as steep as it is. Read only when `flagged`. */
  flags = new Uint8Array(256);
  flagged = false;
  /** The cosine of the steepest slope agents walk. */
  walkable = 0;
  /** Volumes in the tile, in no order: the one with the highest `rank` keeps ground that two share. */
  readonly marks: NavTileMark[] = [];

  clear(): void {
    this.marks.length = 0;
    if (this.flagged) this.flags.fill(0, 0, this.triangleCount);
    this.flagged = false;
    this.vertexCount = 0;
    this.triangleCount = 0;
  }

  /** The triangle that is written next belongs to a surface with this normal (of any length). */
  flag(x: number, y: number, z: number): void {
    if (this.triangleCount >= this.flags.length) {
      const grown = new Uint8Array(this.indices.length / 3);
      grown.set(this.flags);
      this.flags = grown;
    }
    this.flags[this.triangleCount] = y > 0 && y * y > this.walkable * this.walkable * (x * x + y * y + z * z) ? 1 : 2;
    this.flagged = true;
  }

  /** Makes room for this many more vertices and triangles; the caller writes them and then moves the counts on. */
  reserve(vertices: number, triangles: number): void {
    const positions = (this.vertexCount + vertices) * 3, indices = (this.triangleCount + triangles) * 3;
    if (positions > this.positions.length) {
      const grown = new Float32Array(Math.max(positions, this.positions.length * 2));
      grown.set(this.positions);
      this.positions = grown;
    }
    if (indices > this.indices.length) {
      const grown = new Int32Array(Math.max(indices, this.indices.length * 2));
      grown.set(this.indices);
      this.indices = grown;
    }
  }
}

/** Something agents walk on or around, with its bounds in Recast's space. Tiles ask it for their triangles alone. */
export interface NavTileSource {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  /** Writes at least the triangles that reach into the given rectangle; a few beside it do no harm. */
  write(input: NavTileInput, minX: number, minZ: number, maxX: number, maxZ: number): void;
  /** Whether `other` gives every tile the same, so that it may stand in this one's place with nothing built again. */
  same(other: NavTileSource): boolean;
  /** It marks ground and is none, so its height is not the level's. */
  readonly volume?: true;
}
