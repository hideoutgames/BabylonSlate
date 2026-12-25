import type { Flags, MeshoptSimplifier } from "meshoptimizer/simplifier";

/**
 * Screen size (projected bounding-sphere diameter / viewport height) below
 * which each generated level starts, before the quality distance scale.
 */
const AUTO_LOD_SCREEN_SIZES = [0.5, 0.25, 0.125] as const;
/**
 * The sizes below which a static mesh gets levels for being small on screen, where a flat-shaded mesh of a few hundred
 * triangles first has any to spare: at 1080 lines, 68, 38, 19 and 9 pixels across.
 */
const SMALL_SCREEN_SIZES = [0.0625, 0.035, 0.0175, 0.00875] as const;
/** Deforming meshes are measured in bind pose, so they keep ratio floors. */
const DEFORMING_TRIANGLE_RATIOS = [0.5, 0.25, 0.125] as const;
/** Static meshes are error-driven down to this fraction of their triangles. */
const MIN_TRIANGLE_FRACTION = 0.01;
const MIN_LEVEL_TRIANGLES = 64;
/** A level must remove at least this fraction of the previous level's triangles. */
const MIN_REDUCTION = 0.2;
/** The same for a level of a mesh small on screen: many instances draw it, each level of them a batch more. */
const MIN_SMALL_REDUCTION = 0.25;
/** The fewest triangles worth drawing a mesh small on screen with. */
const MIN_SMALL_TRIANGLES = 8;
/**
 * meshoptimizer's quadric estimate can understate the true deviation by up to
 * about 1.6×, so a 1 px estimate keeps levels within about 2 px at their
 * switch point on a 1080 px view.
 */
const ERROR_PIXELS = 1;
/**
 * The same for the levels of a mesh small on screen. Their estimate counts shading too: measured on the engine's foliage
 * Models and primitives, no point of a surface moves by 2 px at its switch point either.
 */
const SMALL_ERROR_PIXELS = 1.25;
const REFERENCE_HEIGHT = 1080;
/** Normal and UV error weights; 1 would trade away more position quality. */
const NORMAL_WEIGHT = 0.5;
const UV_WEIGHT = 0.5;
/** A facet of a mesh small on screen spans a pixel or two, so its silhouette counts for more than its shading. */
const SMALL_NORMAL_WEIGHT = 0.1;

/** One mesh's simplification input: shared vertex streams and per-submesh index ranges. */
export type LodSimplifyInput = {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  /** Triangle indices of each submesh, referencing the shared vertex streams. */
  ranges: Uint32Array[];
  deforming: boolean;
  /** No other mesh of the model may meet this one's open edges, so they may move within the error budget. */
  alone?: boolean;
};

export type LodLevelIndices = {
  screenSize: number;
  /** Simplified indices of each input submesh, in input order. */
  ranges: Uint32Array[];
  triangles: number;
};

type Simplifier = typeof MeshoptSimplifier;

function attributeStream(input: LodSimplifyInput, normalWeight: number): { data: Float32Array; stride: number; weights: number[] } | null {
  const vertexCount = input.positions.length / 3;
  const normals = input.normals?.length === vertexCount * 3 ? input.normals : null;
  const uvs = input.uvs?.length === vertexCount * 2 ? input.uvs : null;
  if (!normals && !uvs) return null;
  const stride = (normals ? 3 : 0) + (uvs ? 2 : 0);
  const data = new Float32Array(vertexCount * stride);
  const weights: number[] = [];
  if (normals) weights.push(normalWeight, normalWeight, normalWeight);
  if (uvs) {
    // Weight UVs against their own range so tiled and atlas UVs both stay put.
    const range = [0, 1].map((axis) => {
      let min = Infinity;
      let max = -Infinity;
      for (let vertex = 0; vertex < vertexCount; vertex++) {
        const value = uvs[vertex * 2 + axis]!;
        if (value < min) min = value;
        if (value > max) max = value;
      }
      return Math.max(max - min, 1e-3);
    });
    weights.push(UV_WEIGHT / range[0]!, UV_WEIGHT / range[1]!);
  }
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    let offset = vertex * stride;
    if (normals) {
      data[offset++] = normals[vertex * 3]!;
      data[offset++] = normals[vertex * 3 + 1]!;
      data[offset++] = normals[vertex * 3 + 2]!;
    }
    if (uvs) {
      data[offset++] = uvs[vertex * 2]!;
      data[offset] = uvs[vertex * 2 + 1]!;
    }
  }
  return { data, stride, weights };
}

type Attributes = ReturnType<typeof attributeStream>;

/** Simplifies `ranges` toward `target` triangles in all within `error`; the triangles left and the error reached. */
function simplifyRanges(
  simplifier: Simplifier, input: LodSimplifyInput, ranges: Uint32Array[], target: number, error: number, attributes: Attributes, flags: Flags[],
): { ranges: Uint32Array[]; triangles: number; error: number } {
  const from = ranges.reduce((total, range) => total + range.length / 3, 0);
  let worst = 0;
  const reduced = ranges.map((range) => {
    if (range.length === 0 || range.length % 3 !== 0) return range;
    // Share the target across submeshes in proportion to their triangles.
    const share = Math.floor((target * range.length) / (3 * from)) * 3;
    const count = Math.min(range.length, Math.max(3, share));
    const [indices, reached] = attributes
      ? simplifier.simplifyWithAttributes(range, input.positions, 3, attributes.data, attributes.stride,
        attributes.weights, null, count, error, flags)
      : simplifier.simplify(range, input.positions, 3, count, error, flags);
    worst = Math.max(worst, reached);
    return indices;
  });
  return { ranges: reduced, triangles: reduced.reduce((total, range) => total + range.length / 3, 0), error: worst };
}

/**
 * Cascaded levels over the source vertices: each level simplifies the previous
 * one, spending only the remaining error budget, so levels stay within their
 * pixel budget and later levels are cheaper to compute. A static mesh's levels
 * for being small on screen follow (`smallLevels`).
 */
export function simplifyLevels(simplifier: Simplifier, input: LodSimplifyInput): LodLevelIndices[] {
  const scale = simplifier.getScale(input.positions, 3);
  const attributes = attributeStream(input, NORMAL_WEIGHT);
  const flags: Flags[] = ["LockBorder", "ErrorAbsolute"];
  // Deforming meshes keep better triangle shapes under skinning and morphs.
  if (input.deforming) flags.push("Regularize");
  const sourceTriangles = input.ranges.reduce((total, range) => total + range.length / 3, 0);
  const floor = Math.max(MIN_LEVEL_TRIANGLES, Math.ceil(sourceTriangles * MIN_TRIANGLE_FRACTION));
  const levels: LodLevelIndices[] = [];
  let current = input.ranges;
  let currentTriangles = sourceTriangles;
  let spentError = 0;
  for (const [level, screenSize] of AUTO_LOD_SCREEN_SIZES.entries()) {
    // A static mesh at or below its floor has no triangles left to remove here.
    if (!input.deforming && currentTriangles <= floor) break;
    const error = errorBudget(ERROR_PIXELS, screenSize, scale) - spentError;
    if (error <= 0) continue;
    const targetTriangles = input.deforming
      ? Math.floor(sourceTriangles * DEFORMING_TRIANGLE_RATIOS[level]!)
      : floor;
    const reduced = simplifyRanges(simplifier, input, current, targetTriangles, error, attributes, flags);
    // A collapsed mesh is culling, not a level, and every later level would collapse too.
    if (reduced.triangles === 0) return levels;
    // A later level has a larger error budget and may still reduce enough.
    if (reduced.triangles > currentTriangles * (1 - MIN_REDUCTION)) continue;
    levels.push({ screenSize, ranges: reduced.ranges, triangles: reduced.triangles });
    current = reduced.ranges;
    currentTriangles = reduced.triangles;
    spentError += reduced.error;
  }
  if (!input.deforming) smallLevels(simplifier, input, levels, { ranges: current, triangles: currentTriangles, spentError, scale });
  return levels;
}

/** The deviation, in model units, that spans `pixels` where a mesh of extent `scale` starts a level at `screenSize`. */
function errorBudget(pixels: number, screenSize: number, scale: number): number {
  return (pixels / (screenSize * REFERENCE_HEIGHT)) * scale;
}

/**
 * Appends the levels of a static mesh small on screen. A flat-shaded mesh splits every vertex by facet, and the strict
 * levels above keep each split and open edge, which leaves such a mesh whole at any size; these may merge across them,
 * within a pixel budget (texture coordinates keep their weight, so a palette's colours do not run). Each starts
 * from the last strict level with all of its own budget: cascading spends it on the level before.
 */
function smallLevels(
  simplifier: Simplifier, input: LodSimplifyInput, levels: LodLevelIndices[],
  from: { ranges: Uint32Array[]; triangles: number; spentError: number; scale: number },
): void {
  const attributes = attributeStream(input, SMALL_NORMAL_WEIGHT);
  const flags: Flags[] = ["ErrorAbsolute", "Permissive", "Prune"];
  // Parts that meet simplify apart, and their shared edge must not open.
  if (!input.alone || input.ranges.length > 1) flags.push("LockBorder");
  let previous = from.triangles;
  for (const screenSize of SMALL_SCREEN_SIZES) {
    if (previous <= MIN_SMALL_TRIANGLES) return;
    const error = errorBudget(SMALL_ERROR_PIXELS, screenSize, from.scale) - from.spentError;
    if (error <= 0) continue;
    const { ranges, triangles } = simplifyRanges(simplifier, input, from.ranges, MIN_SMALL_TRIANGLES, error, attributes, flags);
    if (triangles === 0) return;
    if (triangles > previous * (1 - MIN_SMALL_REDUCTION)) continue;
    levels.push({ screenSize, ranges, triangles });
    previous = triangles;
  }
}
