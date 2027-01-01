import { FloatArray, IntArray, Raw, Recast, UnsignedCharArray } from "@recast-navigation/core";
import type { NavTileInput } from "./tile-input";
import type { NavMeshRecastConfig } from "./recast-config";
import type { NavTileData } from "./types";

/** Cells a tile reads beyond its edge, so that it joins its neighbours and keeps the agents' radius from what stands there. */
export function tileBorderCells(config: NavMeshRecastConfig): number {
  return config.walkableRadius + 3;
}

/** A built tile, null where nothing is walkable, or `polygons` for one with more of them than the mesh can name. */
export type BuiltTile = NavTileData | null | "polygons";

/**
 * Builds single tiles with the steps of Recast's own tiled generator (`generateTileNavMeshData`), which gives the same
 * tile. That one indexes the whole level's triangles first, makes its settings and a build context anew for each tile
 * and never frees all of it; here a tile's few triangles go straight in, and the arrays they are handed over in are kept.
 */
export class NavTileBuilder {
  private readonly config: NavMeshRecastConfig;
  private readonly start: number;
  private readonly cells: number;
  private readonly maxPolys: number;
  private readonly border: number;
  // Recast's own, not the package's wrapper of it, whose logs and timers would allocate for each step.
  private readonly listener = new Raw.Module.RecastBuildContextJsImpl();
  private readonly context = new Raw.Module.RecastBuildContext(this.listener);
  private readonly positions = new FloatArray();
  private readonly indices = new IntArray();
  private readonly areas = new UnsignedCharArray();
  private readonly outline = new FloatArray();
  private readonly params = new Raw.Module.dtNavMeshCreateParams();
  private readonly min = [0, 0, 0];
  private readonly max = [0, 0, 0];

  constructor(config: NavMeshRecastConfig, start: number, cells: number, maxPolys: number) {
    this.config = config;
    this.start = start;
    this.cells = cells;
    this.maxPolys = maxPolys;
    this.border = tileBorderCells(config);
    this.context.enableLog(false);
    this.context.enableTimer(false);
  }

  /** Builds tile (`x`, `z`) of the grid from `input`, whose triangles lie between `low` and `high`. */
  build(input: NavTileInput, x: number, z: number, low: number, high: number): BuiltTile {
    if (input.triangleCount === 0) return null;
    this.upload(input);
    const { config, context: raw, border, min, max } = this;
    const { cs, ch } = config;
    const side = this.cells * cs;
    min[0] = this.start + x * side - border * cs; min[2] = this.start + z * side - border * cs;
    max[0] = this.start + (x + 1) * side + border * cs; max[2] = this.start + (z + 1) * side + border * cs;
    // Whole cell heights from 0, so neighbours with other ground under them round their shared edge alike.
    min[1] = Math.floor(low / ch) * ch;
    max[1] = (Math.ceil(high / ch) + 1) * ch;
    const width = this.cells + border * 2;
    const recast = Raw.Recast;
    const solid = recast.allocHeightfield();
    const open = recast.allocCompactHeightfield();
    const contours = recast.allocContourSet();
    const mesh = recast.allocPolyMesh();
    const detail = recast.allocPolyMeshDetail();
    try {
      const { positions, indices, areas } = this;
      const triangles = input.triangleCount;
      if (!recast.createHeightfield(raw, solid, width, width, min, max, cs, ch)) throw stepFailed("heightfield");
      recast.markWalkableTriangles(raw, config.walkableSlopeAngle, positions.raw, input.vertexCount, indices.raw, triangles, areas.raw);
      if (input.flagged) {
        const at = areas.raw.getDataPointer(), heap = Raw.Module.HEAPU8;
        for (let triangle = 0; triangle < triangles; triangle++) if (input.flags[triangle]) heap[at + triangle] = input.flags[triangle] === 1 ? Recast.RC_WALKABLE_AREA : 0;
      }
      if (!recast.rasterizeTriangles(raw, positions.raw, input.vertexCount, indices.raw, areas.raw, triangles, solid, config.walkableClimb)) throw stepFailed("triangles");
      recast.filterLowHangingWalkableObstacles(raw, config.walkableClimb, solid);
      recast.filterLedgeSpans(raw, config.walkableHeight, config.walkableClimb, solid);
      recast.filterWalkableLowHeightSpans(raw, config.walkableHeight, solid);
      if (!recast.buildCompactHeightfield(raw, config.walkableHeight, config.walkableClimb, solid, open)) throw stepFailed("open space");
      // Before the agents' radius is taken off, which then keeps them clear of what is closed.
      this.mark(input, open);
      if (!recast.erodeWalkableArea(raw, config.walkableRadius, open)) throw stepFailed("radius");
      if (!recast.buildDistanceField(raw, open)) throw stepFailed("distances");
      if (!recast.buildRegions(raw, open, border, config.minRegionArea ** 2, config.mergeRegionArea ** 2)) throw stepFailed("regions");
      if (!recast.buildContours(raw, open, config.maxSimplificationError, config.maxEdgeLen, contours, Recast.RC_CONTOUR_TESS_WALL_EDGES)) throw stepFailed("contours");
      if (!recast.buildPolyMesh(raw, contours, config.maxVertsPerPoly, mesh)) throw stepFailed("polygons");
      const polys = mesh.npolys;
      if (polys === 0) return null;
      if (polys > this.maxPolys) return "polygons";
      if (!recast.buildPolyMeshDetail(raw, mesh, open, cs * config.detailSampleDist, ch * config.detailSampleMaxError, detail)) throw stepFailed("detail");
      for (let poly = 0; poly < polys; poly++) {
        // Ground that a volume prices keeps that volume's area.
        if (mesh.get_areas(poly) === Recast.RC_WALKABLE_AREA) mesh.set_areas(poly, 0);
        mesh.set_flags(poly, 1);
      }
      return this.pack(mesh, detail, x, z);
    } finally {
      recast.freeHeightfield(solid);
      recast.freeCompactHeightfield(open);
      recast.freeContourSet(contours);
      recast.freePolyMesh(mesh);
      recast.freePolyMeshDetail(detail);
    }
  }

  /** Recast's arrays only grow; the counts handed to each step say how much of them this tile uses. */
  private upload({ positions, indices, vertexCount, triangleCount }: NavTileInput): void {
    if (this.positions.size < vertexCount * 3) this.positions.resize(positions.length);
    if (this.indices.size < triangleCount * 3) this.indices.resize(indices.length);
    if (this.areas.size < triangleCount) this.areas.resize(Math.ceil(indices.length / 3));
    const module = Raw.Module;
    module.HEAPF32.set(positions.subarray(0, vertexCount * 3), this.positions.raw.getDataPointer() >> 2);
    module.HEAP32.set(indices.subarray(0, triangleCount * 3), this.indices.raw.getDataPointer() >> 2);
    // Recast marks what is walkable and leaves the rest as it was.
    const areas = this.areas.raw.getDataPointer();
    module.HEAPU8.fill(0, areas, areas + triangleCount);
  }

  /** Marks the ground inside the tile's volumes: the dearest last but for those that close it, which win. */
  private mark({ marks }: NavTileInput, open: InstanceType<typeof Raw.Module.rcCompactHeightfield>): void {
    if (marks.length === 0) return;
    marks.sort((a, b) => a.rank === b.rank ? 0 : a.rank - b.rank);
    for (const { outline, bottom, top, area } of marks) {
      if (this.outline.size < outline.length) this.outline.resize(outline.length);
      Raw.Module.HEAPF32.set(outline, this.outline.raw.getDataPointer() >> 2);
      Raw.Recast.markConvexPolyArea(this.context, this.outline.raw, outline.length / 3, bottom, top, area, open);
    }
  }

  private pack(mesh: InstanceType<typeof Raw.Module.rcPolyMesh>, detail: InstanceType<typeof Raw.Module.rcPolyMeshDetail>, x: number, z: number): NavTileData {
    const { params, config } = this, builder = Raw.DetourNavMeshBuilder;
    builder.setPolyMeshCreateParams(params, mesh);
    builder.setPolyMeshDetailCreateParams(params, detail);
    params.walkableHeight = config.walkableHeight * config.ch;
    params.walkableRadius = config.walkableRadius * config.cs;
    params.walkableClimb = config.walkableClimb * config.ch;
    params.cs = config.cs;
    params.ch = config.ch;
    params.buildBvTree = true;
    params.tileX = x;
    params.tileY = z;
    const result = builder.createNavMeshData(params);
    const { success, navMeshData } = result;
    Raw.destroy(result);
    if (!success) throw stepFailed("tile");
    return navMeshData;
  }

  dispose(): void {
    this.positions.destroy();
    this.indices.destroy();
    this.areas.destroy();
    this.outline.destroy();
    Raw.destroy(this.params);
    Raw.destroy(this.context);
    Raw.destroy(this.listener);
  }
}

const stepFailed = (step: string) => new Error(`Recast could not build a tile of the Dynamic NavMesh (${step}).`);
