/**
 * The water surface's rest grid: graded and uniform axes, river strips, the cell budgets Water Mesh Density scales and
 * how Global Water follows the camera (`updateLayout`): its dense cells by whole cells, so near water keeps its vertices
 * where they are, and its outer lines with the camera itself (`gridFollowShift`), so the water beyond does not step with them.
 */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { createWaterFootprint, UNITS_PER_METRE, waterBlendVerticalTolerance, waterFootprint, waterRiverCentreline, type WaterBodyProperties } from "@haptic/core";
import { sceneWaterQualityDeviceClamp, sceneWaterQualityRevision } from "./render-settings";
import { sceneBlends } from "./water-mesh-blend-data";
import { writeRestPositions } from "./water-mesh-rest-data";
import { L_BUDGET, L_CX, L_CZ, L_EXTENT, L_STEP, L_VERSION, type Surface } from "./water-mesh-surface";
import { WATER_BLEND_FOLLOW_SHARE, WATER_FOLLOW_STRETCH } from "./water-shader-defines";
import { unfittedCameraPlanes } from "./ortho-depth-fit";

/** Dense cells of an axis with `count` cells: the middle half. */
const denseCells = (count: number) => count - 2 * Math.floor(count / 4);

/** Cells of an `axis` from `min` to `max` at `spacing` within `budget`. */
const axisCells = (min: number, max: number, spacing: number, budget: number) =>
  Math.min(budget, Math.max(8, Math.ceil((max - min) / spacing / 2) * 2));
/** Whether that `axis` is uniform: its budget covers the whole span at `spacing`, so the camera never shapes it. */
const uniformFits = (min: number, max: number, spacing: number, budget: number) =>
  (max - min) <= axisCells(min, max, spacing, budget) * spacing;

/**
 * Where an `axis`'s dense cells centre for a camera at `camera`: on a whole cell, never past an end. An axis its budget
 * covers uniformly is the same wherever the camera is, so its centre stays put.
 */
function denseCentre(min: number, max: number, spacing: number, camera: number, budget: number): number {
  if (uniformFits(min, max, spacing, budget)) return 0;
  const half = denseCells(axisCells(min, max, spacing, budget)) * spacing / 2;
  return Math.max(min + half, Math.min(max - half, Math.round(camera / spacing) * spacing));
}

/**
 * How far a Global grid vertex moves along one axis with the camera's `remainder` past the snapped centre, for its place
 * `line` on that axis (from the centre) and the dense cells' `half` extent, all in local units: not at all on the dense
 * cells, and by the whole remainder beyond three quarters of a dense cell from their edge. Between, the move is limited to
 * −2/3 and +2 times the distance `d` from the edge, outward positive. So the moved distance rises between 1/3 and 3 times
 * as fast as `d`: a gap of any width keeps at least a third of it, and no line crosses or meets another. A limit by
 * distance, not by line, as the first outer gaps are far narrower than the remainder.
 *
 * `beyond` (X only) is how far the vertex's row lies past the dense rows: twice that frees its dense columns too. Far rows
 * keep only some of those (`thinnedGridIndices`), so moved by a whole cell they would not land on each other. Columns
 * of one row still keep their order, and as a row stays straight every triangle keeps its winding.
 */
export function gridFollowShift(line: number, remainder: number, half: number, beyond = 0): number {
  const d = Math.max(Math.abs(line) - half, 0), side = line < 0 ? -1 : 1, free = (WATER_FOLLOW_STRETCH - 1) * beyond;
  return side * Math.min(Math.max(side * remainder, -Math.max((1 - 1 / WATER_FOLLOW_STRETCH) * d, free)), Math.max((WATER_FOLLOW_STRETCH - 1) * d, free));
}

/**
 * `gridFollowShift` where vertices that carry blend data stay put beside others that follow: at most
 * `WATER_BLEND_FOLLOW_SHARE` of the line's smaller gap. Two corners of a cell then move by at most two fifths of it
 * apart along each axis, whichever of them stay, so no triangle can turn over: its area keeps (1 − 2/5)² − (2/5)² = 1/5
 * or more. The outer line k lies k³·c from the dense cells and `root` is c's cube root, so the gap before it is
 * root·(3t² − 3t·root + root²) with t the cube root of its distance.
 */
function blendFollowShift(line: number, remainder: number, half: number, root: number): number {
  const d = Math.max(Math.abs(line) - half, 0), t = Math.cbrt(d);
  const limit = WATER_BLEND_FOLLOW_SHARE * Math.min(d, root * (3 * t * t - 3 * t * root + root * root));
  return Math.min(Math.max(remainder, -limit), limit);
}

/**
 * How far the Global vertex uploaded at local `x`, `z` moves with the camera (`Surface.follow`), into `out`; the caller
 * leaves a vertex that carries blend data where it is. In the rows that may hold such vertices, and one either side
 * (`indexRows`), X lines move by `blendFollowShift` and dense columns stay: those rows keep every column, so a recentre
 * lands them on each other. Z lines move by it over the whole grid while there are such rows, so the rows keep their
 * order. In every other row all vertices follow, so rows stay straight and `gridFollowShift` cannot turn a triangle.
 * The vertex shader computes the same (`vertexWaveSource`).
 */
export function gridFollow(follow: ArrayLike<number>, x: number, z: number, out: Float64Array): Float64Array {
  const fx = follow[0]!, fz = follow[1]!, halfX = follow[2]!, halfZ = follow[3]!, first = follow[6]!, last = follow[7]!;
  out[0] = z >= first && z <= last ? blendFollowShift(x, fx, halfX, follow[4]!) : gridFollowShift(x, fx, halfX, Math.max(Math.abs(z) - halfZ, 0));
  out[1] = first <= last ? blendFollowShift(z, fz, halfZ, follow[5]!) : gridFollowShift(z, fz, halfZ);
  return out;
}

/** Fixed endpoints, dense world-sized cells around `center` (`denseCentre`), smoothly graded outer cells. */
function axis(min: number, max: number, spacing: number, center: number, budget: number): number[] {
  const count = axisCells(min, max, spacing, budget);
  if (uniformFits(min, max, spacing, budget)) return Array.from({ length: count + 1 }, (_, i) => min + (max - min) * i / count);
  const outer = Math.floor(count / 4), inner = denseCells(count);
  const half = inner * spacing / 2;
  const left = center - half, right = center + half;
  return Array.from({ length: count + 1 }, (_, i) => {
    if (i < outer) return left - (left - min) * Math.pow((outer - i) / outer, 3);
    if (i > count - outer) return right + (max - right) * Math.pow((i - count + outer) / outer, 3);
    return left + (i - outer) * spacing;
  });
}

/**
 * Hard grid caps that still apply after Water Mesh Density scales Surface Resolution: Global Water cells per side,
 * finite volumes' cells per side, and river rows along and columns across the stream.
 */
export const WATER_GLOBAL_CELL_BUDGET = 192;
/**
 * A spectrum Ocean's cells per side (`oceanBudget`): its FFT waves need dense geometry near the camera, so like Global
 * Water its grid is graded around the camera (dense middle half, cubic outer cells reaching its fixed edges).
 */
export const WATER_OCEAN_CELL_BUDGET = 256;
/** A spectrum Ocean regrades its grid when the camera moves this share of the dense region's width. */
const OCEAN_RECENTRE_SHARE = 0.125;
/** River vertices stay this far (0.1 mm) inside the swept bank. */
const BANK_INSET = 1e-4 * UNITS_PER_METRE;
export const WATER_FINITE_CELL_BUDGET = 160;
const WATER_RIVER_ROW_BUDGET = 512;
const WATER_RIVER_COLUMN_BUDGET = 64;

/** Global Water cells per side for an effective resolution: even, at least 32 and at most the Global cap. */
function globalBudget(resolution: number): number {
  const cells = Math.round(resolution);
  return Math.min(WATER_GLOBAL_CELL_BUDGET, Math.max(32, cells + cells % 2));
}

/** Spectrum Ocean cells per side for an effective resolution: twice it, even, between 64 and the Ocean cap. */
function oceanBudget(resolution: number): number {
  const cells = Math.round(resolution * 2);
  return Math.min(WATER_OCEAN_CELL_BUDGET, Math.max(64, cells + cells % 2));
}

/** Cells along one axis of a finite volume: world-sized and fixed, never camera-dependent. */
function uniformAxis(min: number, max: number, worldLength: number, step: number): number[] {
  const count = Math.min(WATER_FINITE_CELL_BUDGET, Math.max(12, Math.ceil(worldLength / step / 2) * 2));
  return Array.from({ length: count + 1 }, (_, i) => min + (max - min) * i / count);
}

type RiverRow = { x: number; z: number; tx: number; tz: number; halfWidth: number };

/**
 * Rows across the sampled centreline, including rounded end caps that match the query footprint. `extend` (local units
 * per centreline sample) widens rows and caps that face a blending neighbour.
 */
function riverRows(body: WaterBodyProperties, sx: number, sz: number, step: number, widening: readonly number[] | null): RiverRow[] {
  const line = waterRiverCentreline(body);
  const half = (i: number) => line[i]!.halfWidth + (widening?.[i] ?? 0);
  const rows: RiverRow[] = [];
  const tangent = (i: number) => {
    const a = line[Math.max(0, i - 1)]!, b = line[Math.min(line.length - 1, i + 1)]!;
    const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz) || 1;
    return [dx / length, dz / length] as const;
  };
  const cap = (index: number, direction: number) => {
    const p = line[index]!, [tx, tz] = tangent(index), count = 6, radius = half(index);
    for (let k = 0; k < count; k++) {
      const f = direction < 0 ? 1 - k / count : (k + 1) / count;
      const outside = f * radius;
      const halfWidth = Math.sqrt(Math.max(0, radius * radius - outside * outside));
      rows.push({ x: p.x + tx * outside * direction, z: p.z + tz * outside * direction, tx, tz, halfWidth });
    }
  };
  cap(0, -1);
  let budget = WATER_RIVER_ROW_BUDGET;
  for (let i = 0; i < line.length; i++) {
    const p = line[i]!, [tx, tz] = tangent(i);
    rows.push({ x: p.x, z: p.z, tx, tz, halfWidth: half(i) });
    const next = line[i + 1];
    if (!next) break;
    const length = Math.hypot((next.x - p.x) * sx, (next.z - p.z) * sz);
    const splits = Math.max(1, Math.min(Math.ceil(length / step), Math.floor(budget / Math.max(1, line.length - i))));
    budget -= splits;
    const [nx, nz] = tangent(i + 1);
    for (let k = 1; k < splits; k++) {
      const t = k / splits, mx = tx + (nx - tx) * t, mz = tz + (nz - tz) * t, m = Math.hypot(mx, mz) || 1;
      rows.push({ x: p.x + (next.x - p.x) * t, z: p.z + (next.z - p.z) * t, tx: mx / m, tz: mz / m, halfWidth: half(i) + (half(i + 1) - half(i)) * t });
    }
  }
  cap(line.length - 1, 1);
  return rows;
}

const eye = new Vector3(), focus = new Vector3();

/** The editor's viewport camera, by its class name: a game holds no orbit camera, so its class is not loaded for this. */
const isOrbitCamera = (camera: Camera | null): camera is ArcRotateCamera => camera?.getClassName() === "ArcRotateCamera";
/** A camera point (its position or orbit target) in world space, including a parent, without waiting for Scene.render's camera update. */
function cameraWorld(camera: Camera, local: Vector3, out: Vector3): Vector3 {
  if (camera.parent) return Vector3.TransformCoordinatesToRef(local, camera.parent.getWorldMatrix(), out);
  return out.copyFrom(local);
}

/**
 * Water Mesh Density from the project Water quality (device-clamped), re-read only when the quality revision changes.
 * A frozen Material is marked dirty, so its water nodes prepare the new quality's defines (the march, the planar mirror).
 */
export function syncQuality(s: Surface): void {
  const scene = s.mesh.getScene(), revision = sceneWaterQualityRevision(scene);
  if (revision === s.qualityRevision) return;
  if (!Number.isNaN(s.qualityRevision) && s.mesh.material?.isFrozen) s.mesh.material.markDirty(true);
  s.qualityRevision = revision;
  const density = sceneWaterQualityDeviceClamp(scene).quality.meshDensity;
  if (density !== s.density) { s.density = density; s.version++; }
}

const UNCHANGED = 0;
export const RECENTRED = 1, REBUILT = 2;
export type LayoutChange = typeof UNCHANGED | typeof RECENTRED | typeof REBUILT;

/**
 * Keeps the rest grid current, and every frame Global Water's `follow`. When Global Water's centre only moves by whole cells, the grid is the same one
 * translated (its lines are fixed offsets from the snapped centre, and every other rest input is uniform over open
 * water), so only its rest positions move: `RECENTRED`, with no per-vertex rest data, allocation or new buffers (on the
 * GPU path the shader moves the uploaded grid by `gridOffset`: no upload either). An Ocean's grid keeps its cells and
 * edges as its dense ones follow the camera, so a recentre moves its lines (`placeOceanGrid`) in the buffers it has.
 * Any other input change builds a new grid: `REBUILT`.
 */
export function updateLayout(s: Surface, world: Matrix, inverse: Matrix): LayoutChange {
  const { body, water, mesh } = s;
  const m = world.m;
  const sx = Math.hypot(m[0]!, m[1]!, m[2]!), sz = Math.hypot(m[8]!, m[9]!, m[10]!);
  // Water Mesh Density scales Surface Resolution; the cell caps bound the result.
  const resolution = body.resolution * s.density;
  // The vertex stage reads each cascade at the mip its spacing resolves, so the spacing follows the wind sea's
  // wavelength only loosely (a twentieth of it, within a few centimetres and metres).
  const step = Math.min(3 * UNITS_PER_METRE, Math.max(0.2 * UNITS_PER_METRE, water.waveLength / 20)) * 96 / resolution;
  const graded = body.kind === "ocean";
  const budget = body.kind === "global" ? globalBudget(resolution) : graded ? oceanBudget(resolution) : 0;
  let cx = 0, cz = 0, extent = 0;
  if (graded) {
    // The dense cells follow the camera (or an orbit camera's target), snapped to a fraction of their width so moving
    // within it never rebuilds the grid.
    const camera = mesh.getScene().activeCamera;
    const point = camera ? cameraWorld(camera, isOrbitCamera(camera) ? camera.target : camera.position, eye) : eye.setAll(0);
    const local = Vector3.TransformCoordinatesToRef(point, inverse, eye);
    const snap = denseCells(budget) * step * OCEAN_RECENTRE_SHARE;
    // Past an edge the centre stays at the last dense cells the Ocean holds, so the grid does too.
    const extension = s.blend?.reach ?? 0;
    const halfX = body.width / 2 + extension / sx, halfZ = body.length / 2 + extension / sz;
    cx = denseCentre(-halfX, halfX, step / sx, Math.round(local.x * sx / snap) * snap / sx, budget);
    cz = denseCentre(-halfZ, halfZ, step / sz, Math.round(local.z * sz / snap) * snap / sz, budget);
  } else if (body.kind === "global") {
    const camera = mesh.getScene().activeCamera;
    const local = Vector3.TransformCoordinatesToRef(camera ? cameraWorld(camera, camera.position, eye) : eye.setAll(0), inverse, eye);
    // An orbiting camera looks at its target: shift the dense cells toward it (up to most of their half width), so
    // the wave geometry, and the waterline contacts that follow it, cover both the near water and what is in focus.
    if (isOrbitCamera(camera)) {
      Vector3.TransformCoordinatesToRef(cameraWorld(camera, camera.target, focus), inverse, focus);
      const dx = (focus.x - local.x) * sx, dz = (focus.z - local.z) * sz, reach = Math.hypot(dx, dz);
      const half = denseCells(budget) * step / 2;
      const shift = reach > 1e-6 ? Math.min(reach / 2, half * 0.85) / reach : 0;
      local.x += dx * shift / sx; local.z += dz * shift / sz;
    }
    extent = Math.max(256 * UNITS_PER_METRE, (camera ? unfittedCameraPlanes(camera).far : 1000 * UNITS_PER_METRE) * 1.2);
    cx = Math.round(local.x * sx / step) * step / sx; cz = Math.round(local.z * sz / step) * step / sz;
    const half = denseCells(budget) * step / 2, follow = s.follow;
    follow[0] = local.x - cx; follow[1] = local.z - cz; follow[2] = half / sx; follow[3] = half / sz;
    // A uniform axis has no cubic gaps: beside blending water its lines move with the cells alone.
    const root = uniformFits(-extent, extent, step, budget) ? 0 : Math.cbrt(extent - half) / Math.floor(budget / 4);
    follow[4] = root / Math.cbrt(sx); follow[5] = root / Math.cbrt(sz);
  }
  // Finite layouts depend only on the body and the volume's rotation/scale, so the camera never reshapes them. A blending
  // finite body extends its grid toward finite neighbours, or past its per-pixel seam (`SurfaceBlend.reach`).
  const reach = s.blend?.reach ?? 0, ex = reach / sx, ez = reach / sz;
  const state = s.layoutState;
  let shape = true;
  for (let i = 0; i < 12; i++) if (state[i] !== m[i]) shape = false;
  if (state[L_VERSION] !== s.version || state[L_STEP] !== step || state[L_BUDGET] !== budget || state[L_EXTENT] !== extent) shape = false;
  if (shape && state[L_CX] === cx && state[L_CZ] === cz) return UNCHANGED;
  s.shift[0] = cx - state[L_CX]!; s.shift[1] = cz - state[L_CZ]!;
  for (let i = 0; i < 12; i++) state[i] = m[i]!;
  state[L_VERSION] = s.version; state[L_STEP] = step; state[L_BUDGET] = budget; state[L_CX] = cx; state[L_CZ] = cz; state[L_EXTENT] = extent;
  if (shape && body.kind === "global" && s.base.length) {
    placeGlobalGrid(s, cx, cz);
    return RECENTRED;
  }
  // World-sized dense cells around the camera, graded out to the Ocean's fixed edges.
  const oceanLines = () => [
    axis(-body.width / 2 - ex, body.width / 2 + ex, step / sx, cx, budget),
    axis(-body.length / 2 - ez, body.length / 2 + ez, step / sz, cz, budget),
  ] as const;
  if (shape && graded && s.base.length) {
    placeOceanGrid(s, ...oceanLines(), world);
    return RECENTRED;
  }
  let xs: ArrayLike<number>, zs: ArrayLike<number>, strip: RiverRow[] | null = null;
  if (body.kind === "global") {
    // Grid lines around a centre of zero, so a recentre only adds the new centre to them.
    s.gridX = Float64Array.from(axis(-extent / sx, extent / sx, step / sx, 0, budget));
    s.gridZ = Float64Array.from(axis(-extent / sz, extent / sz, step / sz, 0, budget));
    xs = s.gridX.map((x) => cx + x); zs = s.gridZ.map((z) => cz + z);
  } else if (body.kind === "river") {
    const widening = riverWidening(s, world);
    if (s.blend) s.blend.widening = widening;
    strip = riverRows(body, sx, sz, step, widening);
    const widest = Math.max(...strip.map((row) => row.halfWidth)) * 2 * Math.max(sx, sz);
    const columns = Math.min(WATER_RIVER_COLUMN_BUDGET, Math.max(4, Math.ceil(widest / step / 2) * 2));
    xs = Array.from({ length: columns + 1 }, (_, i) => i / columns * 2 - 1);
    zs = strip.map((_, i) => i);
  } else if (graded) {
    [xs, zs] = oceanLines();
  } else {
    xs = uniformAxis(-body.width / 2 - ex, body.width / 2 + ex, (body.width + 2 * ex) * sx, step);
    zs = uniformAxis(-body.length / 2 - ez, body.length / 2 + ez, (body.length + 2 * ez) * sz, step);
  }
  const columns = xs.length - 1, rows = zs.length - 1, count = (columns + 1) * (rows + 1);
  s.layoutColumns = columns;
  s.base = new Float32Array(count * 3); s.positions = new Float32Array(count * 3);
  s.worldBase = new Float32Array(count * 3);
  s.normals = new Float32Array(count * 3); s.baseNormals = new Float32Array(count * 3);
  s.data = new Float32Array(count * 4); s.flow = new Float32Array(count * 3);
  s.spacing = new Float32Array(count);
  s.bankGradient = new Float32Array(count * 2);
  const base = s.base, worldBase = s.worldBase, footprint = createWaterFootprint();
  s.restMin.setAll(Infinity); s.restMax.setAll(-Infinity);
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= columns; col++) {
    let x = xs[col]!, z = zs[row]!;
    if (strip) {
      const r = strip[row]!, across = x * r.halfWidth;
      x = r.x - r.tz * across; z = r.z + r.tx * across;
      // Mitred rows on widening bends can overhang the swept bank by millimetres; keep float32 vertices queryable
      // (an extended grid reaches past the bank on purpose).
      if (!reach) {
        const bank = waterFootprint(body, x, z, footprint);
        if (bank.edge < BANK_INSET) { x += bank.edgeX * (bank.edge - BANK_INSET); z += bank.edgeZ * (bank.edge - BANK_INSET); }
      }
    }
    else if (body.kind === "lake" || body.kind === "puddle") {
      const u = x * 2 / (body.width + 2 * ex), v = z * 2 / (body.length + 2 * ez);
      x *= Math.sqrt(1 - v * v / 2); z *= Math.sqrt(1 - u * u / 2);
    }
    const i = (row * (columns + 1) + col) * 3;
    base[i] = x; base[i + 1] = waterFootprint(body, x, z, footprint).height; base[i + 2] = z;
    s.restMin.minimizeInPlaceFromFloats(base[i]!, base[i + 1]!, base[i + 2]!);
    s.restMax.maximizeInPlaceFromFloats(base[i]!, base[i + 1]!, base[i + 2]!);
    Vector3.TransformCoordinatesFromFloatsToRef(base[i]!, base[i + 1]!, base[i + 2]!, world, eye).toArray(worldBase, i);
  }
  // World X/Z distance to the farthest neighbour: the filter of components the grid cannot resolve.
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= columns; col++) {
    const index = row * (columns + 1) + col, a = index * 3;
    const left = (col > 0 ? index - 1 : index + 1) * 3, right = (col < columns ? index + 1 : index - 1) * 3;
    const below = (row > 0 ? index - columns - 1 : index + columns + 1) * 3, above = (row < rows ? index + columns + 1 : index - columns - 1) * 3;
    s.spacing[index] = Math.max(
      Math.hypot(worldBase[a]! - worldBase[left]!, worldBase[a + 2]! - worldBase[left + 2]!),
      Math.hypot(worldBase[a]! - worldBase[right]!, worldBase[a + 2]! - worldBase[right + 2]!),
      Math.hypot(worldBase[a]! - worldBase[below]!, worldBase[a + 2]! - worldBase[below + 2]!),
      Math.hypot(worldBase[a]! - worldBase[above]!, worldBase[a + 2]! - worldBase[above + 2]!),
    );
  }
  writeRestPositions(s, 0, count);
  const uvs: number[] = [];
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= columns; col++) uvs.push(col / columns, row / rows);
  // Global Water's blend rows are found after its blend data are written: `syncGlobalIndices` keeps them whole then.
  s.indexRows[0] = 1; s.indexRows[1] = 0;
  const indices = body.kind === "global" ? thinnedGridIndices(xs, zs, s.indexRows) : gridIndices(columns, rows, body.kind === "river");
  const data = new VertexData();
  data.positions = s.positions; data.normals = s.normals; data.indices = indices; data.uvs = uvs;
  data.applyToMesh(mesh, true);
  mesh.setVerticesData("hapticWaterData", s.data, true, 4);
  mesh.setVerticesData("hapticWaterFlow", s.flow, true, 3);
  mesh.setVerticesData("hapticWaterBaseNormal", s.baseNormals, true, 3);
  if (s.blend) {
    s.blendData = new Float32Array(count * 4); s.blendColors = new Float32Array(count * 2); s.blendWaves = new Float32Array(count * 2); s.blendRest = new Float32Array(count * 6);
    mesh.setVerticesData("hapticWaterBlend", s.blendData, true, 4);
    mesh.setVerticesData("hapticWaterBlendColors", s.blendColors, true, 2);
    mesh.setVerticesData("hapticWaterBlendWaves", s.blendWaves, true, 2);
  } else if (mesh.isVerticesDataPresent("hapticWaterBlend")) {
    mesh.removeVerticesData("hapticWaterBlend");
    mesh.removeVerticesData("hapticWaterBlendColors");
    mesh.removeVerticesData("hapticWaterBlendWaves");
  }
  return REBUILT;
}

const riverPoint = new Vector3();
/**
 * Per centreline sample, local units a blending river's rows widen by: the full reach where a neighbour's bounds come
 * within the river's half width plus the distance, fading out over one more distance, and where open water lies at a height
 * it blends at, fading out over the vertical tolerance beyond. Null when none widens.
 */
function riverWidening(s: Surface, world: Matrix): number[] | null {
  const state = sceneBlends.get(s.mesh.getScene()), blend = s.blend;
  if (!state || !blend?.reach) return null;
  const line = waterRiverCentreline(s.body), distance = state.distance, index = state.index;
  const bounds = index.neighbours(blend.self).map((j) => index.bodies[j]!.bounds), tolerance = waterBlendVerticalTolerance(distance);
  const m = world.m, scale = Math.hypot(m[0]!, m[1]!, m[2]!);
  const reach = blend.reach / Math.max(1e-6, (scale + Math.hypot(m[8]!, m[9]!, m[10]!)) / 2);
  return line.map((p) => {
    Vector3.TransformCoordinatesFromFloatsToRef(p.x, p.y, p.z, world, riverPoint);
    let gap = Infinity, open = 0;
    for (const b of bounds) {
      if (Number.isFinite(b[0]!)) continue;
      const drop = Math.max(0, b[2]! - riverPoint.y, riverPoint.y - b[3]!);
      open = Math.max(open, Math.min(1, 3 - drop / tolerance));
    }
    for (const b of bounds) if (Number.isFinite(b[0]!)) gap = Math.min(gap, Math.hypot(Math.max(0, b[0]! - riverPoint.x, riverPoint.x - b[1]!), Math.max(0, b[4]! - riverPoint.z, riverPoint.z - b[5]!)));
    const half = p.halfWidth * scale, t = Math.max(0, Math.min(1, (half + 2 * distance - gap) / distance));
    return reach * Math.max(open, t * t * (3 - 2 * t));
  });
}

/** A row may miss this share of its widest widening before the river's grid is built again: it changes far from any seam. */
const RIVER_WIDENING_TOLERANCE = 1 / 16;

/** Whether a blending surface's grid still fits its neighbours: a river's rows widen where they are, any other's never do. */
export function gridFitsNeighbours(s: Surface): boolean {
  if (s.body.kind !== "river" || !s.blend) return true;
  const built = s.blend.widening, wanted = riverWidening(s, s.mesh.getWorldMatrix());
  if (!built || !wanted) return built === wanted;
  const tolerance = Math.max(...built, ...wanted) * RIVER_WIDENING_TOLERANCE;
  return built.length === wanted.length && built.every((width, i) => Math.abs(width - wanted[i]!) <= tolerance);
}

/** Two triangles per cell of a full grid (a river's the other way round). */
function gridIndices(columns: number, rows: number, river: boolean): number[] {
  const indices: number[] = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
    const a = row * (columns + 1) + col, b = a + columns + 1;
    if (river) indices.push(a, b, a + 1, a + 1, b, b + 1);
    else indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  return indices;
}

/**
 * Global Water's triangles. Its dense columns run the grid's whole length, so far from the camera, where rows are
 * hundreds of metres long, a full grid draws cells far longer than wide: slivers a fraction of a pixel wide that crowd
 * the vanishing point and cost a triangle each. Each grid line keeps only
 * columns about as far apart as its rows (the shorter row beside it), so far cells stay square; the strip between two
 * lines zips their kept vertices together, so every edge is shared by both its triangles and nothing cracks. Near the
 * camera every column is kept and the triangles are the full grid's. Vertices are unchanged: unused ones are not drawn.
 */
function thinnedGridIndices(xs: ArrayLike<number>, zs: ArrayLike<number>, whole: Int32Array): number[] {
  const columns = xs.length - 1, rows = zs.length - 1, stride = columns + 1;
  const kept = Array.from({ length: rows + 1 }, (_, line) => {
    if (line >= whole[0]! && line <= whole[1]!) return Array.from({ length: columns + 1 }, (_, col) => col);
    const width = Math.min(line > 0 ? zs[line]! - zs[line - 1]! : Infinity, line < rows ? zs[line + 1]! - zs[line]! : Infinity);
    const cols = [0];
    for (let col = 1; col < columns; col++) if (xs[col]! - xs[cols[cols.length - 1]!]! >= width * (1 - 1e-6)) cols.push(col);
    // The last column closes the line; a kept column too close to it would leave a sliver.
    if (cols.length > 1 && xs[columns]! - xs[cols[cols.length - 1]!]! < width / 2) cols.pop();
    cols.push(columns);
    return cols;
  });
  const indices: number[] = [];
  for (let row = 0; row < rows; row++) {
    const bottom = kept[row]!, top = kept[row + 1]!, a = row * stride, b = a + stride;
    let i = 0, k = 0;
    while (i < bottom.length - 1 || k < top.length - 1) {
      // Advance the side whose next vertex lies further left; a full grid alternates exactly as `gridIndices` does.
      if (k === top.length - 1 || (i < bottom.length - 1 && xs[bottom[i + 1]!]! <= xs[top[k + 1]!]!)) {
        indices.push(a + bottom[i]!, a + bottom[i + 1]!, b + top[k]!); i++;
      } else {
        indices.push(a + bottom[i]!, b + top[k + 1]!, b + top[k]!); k++;
      }
    }
  }
  return indices;
}

/**
 * The row next to the dense ones if every row from it to `row` keeps its dense columns by itself (its smaller gap is no
 * wider than a dense cell), else `row`. `side` is 1 for `row` past the last dense row, −1 before the first. Such rows
 * beside those with blend data keep still in X with them: one that followed would shear the strip between.
 */
function wholeRowsFrom(zs: Float64Array, row: number, side: 1 | -1): number {
  const count = zs.length - 1, middle = count / 2, dense = middle + side * denseCells(count) / 2, cell = zs[middle + 1]! - zs[middle]!;
  if ((row - dense) * side <= 0) return row;
  for (let r = row - side; r !== dense; r -= side) if (Math.abs(zs[r]! - zs[r - side]!) > cell * (1 + 1e-6)) return row;
  return dense + side;
}

/**
 * Keeps every column of the grid lines a blending Global Water's blend data vary over: its rows within a neighbour's
 * reach (`blendRows`) and one line either side. The ownership margin and the union shoreline are per-vertex values the
 * fragment discards on, so across a thinned far cell (hundreds of metres wide) a vertex inside a neighbour would cut a
 * triangle of open water away with it. Rebuilds the index buffer only when those lines change: a recentre near a
 * neighbour or a blend refresh moves them; nothing else does. Also hands those rows to `gridFollow` (`Surface.follow`).
 */
export function syncGlobalIndices(s: Surface): void {
  if (s.body.kind !== "global" || !s.base.length) return;
  const rows = s.gridZ.length - 1;
  const first = s.blend ? Math.max(0, s.blendRows[0]! - 1) : 1, last = s.blend ? Math.min(rows, s.blendRows[1]! + 1) : 0;
  const empty = first > last, was = s.indexRows[0]! > s.indexRows[1]!;
  // Half a gap past the rows either side: no row but theirs lies within.
  const zs = s.gridZ, follow = s.follow, from = empty ? 0 : wholeRowsFrom(zs, first, 1), to = empty ? 0 : wholeRowsFrom(zs, last, -1);
  follow[6] = empty ? 1 : from > 0 ? (zs[from - 1]! + zs[from]!) / 2 : 2 * zs[0]!;
  follow[7] = empty ? 0 : to < rows ? (zs[to]! + zs[to + 1]!) / 2 : 2 * zs[rows]!;
  if (empty && was) return;
  if (first === s.indexRows[0] && last === s.indexRows[1]) return;
  s.indexRows[0] = first; s.indexRows[1] = last;
  rewriteIndices(s.mesh, thinnedGridIndices(s.gridX, s.gridZ, s.indexRows));
}

/**
 * Gives a mesh of one global SubMesh other triangles over the same vertices, keeping its index buffer and its SubMesh.
 * `Geometry.setIndices` would release the buffer and make another, mark the SubMeshes' attributes dirty and make a new
 * SubMesh (`_createGlobalSubMesh(true)`), so every pass drawing it (the scene view's, the depth and reflection passes,
 * a capture) would process its defines and ask for its Effect again; `updateIndices` makes a new SubMesh too when the
 * count changes. So: the CPU copy (picking, bounds, the wireframe's lines) takes the new array, the buffer (made
 * updatable with the grid) is rewritten in place (WebGL's `bufferData` takes any length; the vertex array objects keep the same buffer object), and
 * the SubMesh draws the new count. The vertex range, and so every bound, is unchanged; the bit width stays right, as
 * every triangle set keeps the grid's last vertex.
 */
function rewriteIndices(mesh: Mesh, indices: number[]): void {
  const geometry = mesh.geometry, buffer = geometry?.getIndexBuffer();
  const subMesh = mesh.subMeshes?.length === 1 ? mesh.subMeshes[0] : undefined;
  if (!geometry || !buffer || !subMesh || !subMesh.IsGlobal) {
    mesh.setIndices(indices, mesh.getTotalVertices(), true);
    return;
  }
  const engine = mesh.getEngine();
  geometry._indices = indices;
  engine.updateDynamicIndexBuffer(buffer, indices, 0);
  subMesh.indexCount = indices.length;
  // The wireframe's lines were built from the previous triangles.
  const lines = subMesh as unknown as { _linesIndexBuffer: DataBuffer | null };
  if (lines._linesIndexBuffer) {
    engine._releaseBuffer(lines._linesIndexBuffer);
    lines._linesIndexBuffer = null;
  }
}

/** Moves an Ocean's grid lines to `xs` and `zs`: flat rest positions and the mesh spacing their gaps give. */
function placeOceanGrid(s: Surface, xs: readonly number[], zs: readonly number[], world: Matrix): void {
  const m = world.m, columns = xs.length - 1, base = s.base;
  // World X/Z length of the wider gap beside each line: the farthest neighbour is always along one axis.
  const gaps = (lines: readonly number[], scale: number) => Float64Array.from(lines, (line, i) =>
    scale * Math.max(i > 0 ? line - lines[i - 1]! : 0, i < lines.length - 1 ? lines[i + 1]! - line : 0));
  const across = gaps(xs, Math.hypot(m[0]!, m[2]!)), along = gaps(zs, Math.hypot(m[8]!, m[10]!));
  for (let row = 0, n = 0; row < zs.length; row++) {
    const z = zs[row]!, gap = along[row]!;
    for (let col = 0; col <= columns; col++, n++) {
      base[n * 3] = xs[col]!; base[n * 3 + 1] = 0; base[n * 3 + 2] = z;
      s.spacing[n] = Math.max(across[col]!, gap);
    }
  }
}

/**
 * Moves Global Water's grid to a new snapped centre: rest positions and extents only, allocation-free. Open water's
 * height, normal, current, bank distance, depth and mesh spacing are the same everywhere, so nothing else changes.
 */
function placeGlobalGrid(s: Surface, cx: number, cz: number): void {
  const xs = s.gridX, zs = s.gridZ, base = s.base, columns = xs.length - 1;
  for (let row = 0; row < zs.length; row++) {
    const z = cz + zs[row]!;
    for (let col = 0; col <= columns; col++) {
      const i = (row * (columns + 1) + col) * 3;
      base[i] = cx + xs[col]!; base[i + 2] = z;
    }
  }
  s.restMin.x = base[0]!; s.restMin.z = base[2]!;
  s.restMax.x = base[base.length - 3]!; s.restMax.z = base[base.length - 1]!;
}
