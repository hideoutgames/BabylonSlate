import {
  composeAffineTransform,
  identitySerializedTransform,
  multiplyAffineTransforms,
  springArmChildOffset,
  type AffineTransform,
  type CollisionTriangleMesh,
  type SerializedActor,
  type SerializedComponent,
  type SerializedTransform,
  UNITS_PER_METRE,
} from "@haptic/core";
import { complexCollisionMeshForMeshKind } from "./mesh-collision";
import {
  AUDIO_FINE_CELLS,
  AUDIO_GEOMETRY_COLLECT_SLICE,
  AUDIO_MAX_FINE_VOXELS,
  AUDIO_MAX_PROBES,
  AUDIO_OCCUPANCY_GRID_MAX_X,
  AUDIO_OCCUPANCY_GRID_MAX_Y,
  AUDIO_OCCUPANCY_GRID_MAX_Z,
  AUDIO_VOXEL_SIZE,
} from "./audio-payload";
import { triangleTouchesBox } from "./triangle-box";

export const AUDIO_REVERB_CHUNK_ID = "audioReverb";
const AUDIO_OCCLUSION_WALLS_TO_SATURATE = 2;
/** How far short of a voxel a triangle still marks it, for a face that lies on the border (`triangleTouchesBox`). */
const TOUCH_TOLERANCE = 1e-9;
export const AUDIO_MUFFLE_LOWPASS_HZ = 700;

const MAGIC = new TextEncoder().encode("HPAR");
/** The word after the magic; decode reads no field from a chunk with any other value. */
const FORMAT = 1;
const FLAG_DRY = 1;

export type AudioReverbProbe = {
  x: number;
  y: number;
  z: number;
  volume: number;
  openness: number;
  decay: number;
  damping: number;
  wet: number;
};

export type AudioReverbOccupancy = {
  originX: number;
  originY: number;
  originZ: number;
  voxelX: number;
  voxelY: number;
  voxelZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  /** One bit per cell a slanted surface touches: a line through it meets the surface. */
  bits: Uint8Array;
  /**
   * Per cell, where the surfaces square to X, Y and Z lie along that axis, in 256ths of the cell (0: none), so a line
   * beside a floor or wall in the same cell does not meet it.
   */
  faces: Uint8Array;
  /**
   * `FINE_BYTES` per cell, read where a slanted surface touches it: one bit for each of its small cells
   * (`AUDIO_FINE_CELLS`) that a surface `faces` does not hold runs through, so a listener under a roof finds the lines it
   * stops and those that pass below its eaves. All 0 in the slanted cells past `AUDIO_MAX_FINE_VOXELS`.
   */
  fine: Uint8Array;
  /** One layer that holds every depth's walls, for a 2D Scene (`flattenAudioReverbField`). Never stored. */
  flat?: true;
};

const [FINE_X, FINE_Y, FINE_Z] = AUDIO_FINE_CELLS;
const FINE_BYTES = Math.ceil((FINE_X * FINE_Y * FINE_Z) / 8);

export type AudioReverbField = {
  dryFallback: boolean;
  geometryHash: string;
  probes: AudioReverbProbe[];
  occupancy?: AudioReverbOccupancy;
};

export type AudioReverbTriangle = {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
};

export type AudioReverbGeometry = {
  triangles: AudioReverbTriangle[];
};

type AudioReverbOccupancyGrid = {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
};

export function audioReverbChunk(bytes: Uint8Array): {
  id: string;
  kind: string;
  mime: string;
  data: Uint8Array;
} {
  return {
    id: AUDIO_REVERB_CHUNK_ID,
    kind: "audioReverb",
    mime: "application/octet-stream",
    data: bytes,
  };
}

const OCCUPANCY_HEADER_BYTES = 54;

function occupancyBitCount(sizeX: number, sizeY: number, sizeZ: number): number {
  return Math.max(0, Math.ceil((sizeX * sizeY * sizeZ) / 8));
}

function encodeOccupancy(occupancy: AudioReverbOccupancy): Uint8Array {
  const sizeX = Math.max(1, Math.floor(occupancy.sizeX));
  const sizeY = Math.max(1, Math.floor(occupancy.sizeY));
  const sizeZ = Math.max(1, Math.floor(occupancy.sizeZ));
  const expectedBits = occupancyBitCount(sizeX, sizeY, sizeZ);
  const bits = new Uint8Array(expectedBits);
  bits.set(occupancy.bits.subarray(0, Math.min(occupancy.bits.length, expectedBits)));
  const cells = sizeX * sizeY * sizeZ, faceBytes = cells * 3;
  const slanted: number[] = [];
  for (let index = 0; index < cells && slanted.length < AUDIO_MAX_FINE_VOXELS; index += 1) if (isSlanted(bits, index)) slanted.push(index);
  const fineAt = OCCUPANCY_HEADER_BYTES + expectedBits + faceBytes;
  const bytes = new Uint8Array(fineAt + slanted.length * FINE_BYTES);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setFloat64(0, occupancy.originX, true);
  view.setFloat64(8, occupancy.originY, true);
  view.setFloat64(16, occupancy.originZ, true);
  view.setFloat64(24, occupancy.voxelX, true);
  view.setFloat64(32, occupancy.voxelY, true);
  view.setFloat64(40, occupancy.voxelZ, true);
  view.setUint16(48, sizeX, true);
  view.setUint16(50, sizeY, true);
  view.setUint16(52, sizeZ, true);
  bytes.set(bits, OCCUPANCY_HEADER_BYTES);
  bytes.set(occupancy.faces.subarray(0, faceBytes), OCCUPANCY_HEADER_BYTES + expectedBits);
  slanted.forEach((index, row) => bytes.set(occupancy.fine.subarray(index * FINE_BYTES, (index + 1) * FINE_BYTES), fineAt + row * FINE_BYTES));
  return bytes;
}

/** Whether a slanted surface touches cell `index`. */
function isSlanted(bits: Uint8Array, index: number): boolean {
  return ((bits[index >> 3]! >> (index & 7)) & 1) === 1;
}

function decodeOccupancy(
  bytes: Uint8Array,
  offset: number,
): AudioReverbOccupancy | undefined {
  if (bytes.byteLength < offset + OCCUPANCY_HEADER_BYTES) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sizeX = view.getUint16(offset + 48, true);
  const sizeY = view.getUint16(offset + 50, true);
  const sizeZ = view.getUint16(offset + 52, true);
  if (sizeX < 1 || sizeY < 1 || sizeZ < 1) {
    return undefined;
  }
  const expectedBits = occupancyBitCount(sizeX, sizeY, sizeZ);
  const facesAt = offset + OCCUPANCY_HEADER_BYTES + expectedBits;
  const cells = sizeX * sizeY * sizeZ, end = facesAt + cells * 3;
  if (bytes.byteLength < end) {
    return undefined;
  }
  const bits = bytes.slice(offset + OCCUPANCY_HEADER_BYTES, facesAt);
  // The slanted cells' small cells follow in the cells' order, as many as the chunk holds.
  const fine = new Uint8Array(cells * FINE_BYTES);
  for (let index = 0, row = end; index < cells && row + FINE_BYTES <= bytes.byteLength; index += 1) {
    if (!isSlanted(bits, index)) continue;
    fine.set(bytes.subarray(row, row + FINE_BYTES), index * FINE_BYTES);
    row += FINE_BYTES;
  }
  return {
    originX: view.getFloat64(offset, true),
    originY: view.getFloat64(offset + 8, true),
    originZ: view.getFloat64(offset + 16, true),
    voxelX: view.getFloat64(offset + 24, true),
    voxelY: view.getFloat64(offset + 32, true),
    voxelZ: view.getFloat64(offset + 40, true),
    sizeX,
    sizeY,
    sizeZ,
    bits,
    faces: bytes.slice(facesAt, end),
    fine,
  };
}

/** Whether a line running from `from` to `to` through cell `index` meets a slanted surface in one of its small cells. */
function meetsSlant(
  occupancy: AudioReverbOccupancy,
  index: number,
  cell: readonly [number, number, number],
  start: readonly [number, number, number],
  delta: readonly [number, number, number],
  from: number,
  to: number,
): boolean {
  const small: [number, number, number] = [0, 0, 0];
  const next: [number, number, number] = [Infinity, Infinity, Infinity];
  const spacing: [number, number, number] = [Infinity, Infinity, Infinity];
  for (let axis = 0; axis < 3; axis += 1) {
    const along = delta[axis]! * AUDIO_FINE_CELLS[axis]!, at = (start[axis]! - cell[axis]!) * AUDIO_FINE_CELLS[axis]!;
    small[axis] = Math.min(AUDIO_FINE_CELLS[axis]! - 1, Math.max(0, Math.floor(at + along * from)));
    if (along === 0) continue;
    next[axis] = (small[axis]! + (along > 0 ? 1 : 0) - at) / along;
    spacing[axis] = Math.abs(1 / along);
  }
  for (;;) {
    const axis = next[0] <= next[1] && next[0] <= next[2] ? 0 : next[1] <= next[2] ? 1 : 2;
    // The small cell the line ends in is the listener's own: they may be on either side of a surface in it.
    if (next[axis]! >= 1 && to >= 1) return false;
    const bit = small[0] + FINE_X * (small[1] + FINE_Y * small[2]);
    if (((occupancy.fine[index * FINE_BYTES + (bit >> 3)] ?? 0) >> (bit & 7)) & 1) return true;
    small[axis]! += delta[axis]! > 0 ? 1 : -1;
    if (next[axis]! >= to || small[axis]! < 0 || small[axis]! >= AUDIO_FINE_CELLS[axis]!) return false;
    next[axis]! += spacing[axis]!;
  }
}

/** What a slanted surface stops: every line through its cell, only those through its small cells, or none. */
type Slants = "whole" | "closely" | "ignored";

/**
 * Where (0..1 along the segment) a line running from `from` to `to` through cell (ix, iy, iz) meets a surface in it, or
 * -1. `start` and `delta` are the segment's, in cells.
 */
function surfaceCrossing(
  occupancy: AudioReverbOccupancy,
  cell: readonly [number, number, number],
  start: readonly [number, number, number],
  delta: readonly [number, number, number],
  from: number,
  to: number,
  slants: Slants,
): number {
  const [ix, iy, iz] = cell;
  const { sizeX, sizeY, sizeZ } = occupancy;
  if (ix < 0 || iy < 0 || iz < 0 || ix >= sizeX || iy >= sizeY || iz >= sizeZ) return -1;
  const index = ix + sizeX * (iy + sizeY * iz);
  if (slants !== "ignored" && isSlanted(occupancy.bits, index) &&
    (slants === "whole" || meetsSlant(occupancy, index, cell, start, delta, from, to))) return from;
  for (let axis = 0; axis < 3; axis += 1) {
    const face = occupancy.faces[index * 3 + axis];
    if (!face) continue;
    const at = (cell[axis]! + face / 256 - start[axis]!) / delta[axis]!;
    if (at >= from && at <= to) return at;
  }
  return -1;
}

/** Surfaces the emitter→listener segment meets past its first cell (the emitter's own mesh), saturated after two walls. */
export function occlusionFactor(
  emitter: { x: number; y: number; z: number },
  listener: { x: number; y: number; z: number },
  occupancy: AudioReverbOccupancy | null | undefined,
): number {
  return wallsMet(emitter, listener, occupancy, AUDIO_OCCLUSION_WALLS_TO_SATURATE, "whole") / AUDIO_OCCLUSION_WALLS_TO_SATURATE;
}

/** How many walls, `most` at most, the emitter→listener segment meets past the emitter's own cell. */
function wallsMet(
  emitter: { x: number; y: number; z: number },
  listener: { x: number; y: number; z: number },
  occupancy: AudioReverbOccupancy | null | undefined,
  most: number,
  slants: Slants,
): number {
  if (
    !occupancy ||
    occupancy.voxelX <= 0 ||
    occupancy.voxelY <= 0 ||
    occupancy.voxelZ <= 0
  ) {
    return 0;
  }
  const startX = (emitter.x - occupancy.originX) / occupancy.voxelX;
  const startY = (emitter.y - occupancy.originY) / occupancy.voxelY;
  const startZ = (emitter.z - occupancy.originZ) / occupancy.voxelZ;
  const endX = (listener.x - occupancy.originX) / occupancy.voxelX;
  const endY = (listener.y - occupancy.originY) / occupancy.voxelY;
  const endZ = (listener.z - occupancy.originZ) / occupancy.voxelZ;
  const start = [startX, startY, startZ] as const, delta = [endX - startX, endY - startY, endZ - startZ] as const;
  const sizes = [occupancy.sizeX, occupancy.sizeY, occupancy.sizeZ] as const;
  // The part of the line inside the grid: only it can meet a surface, however far away its ends are.
  let entered = 0;
  let leaves = 1;
  for (let axis = 0; axis < 3; axis += 1) {
    const at = start[axis]!, along = delta[axis]!;
    if (along === 0) {
      if (at < 0 || at > sizes[axis]!) return 0;
      continue;
    }
    const low = -at / along, high = (sizes[axis]! - at) / along;
    entered = Math.max(entered, Math.min(low, high));
    leaves = Math.min(leaves, Math.max(low, high));
  }
  if (entered >= leaves) return 0;
  /** An emitter in the grid does not meet its own cell; a line that enters the grid meets the first cell's surfaces. */
  let own = entered === 0;
  const cell: [number, number, number] = [0, 0, 0];
  /** Where the line crosses into the next cell of each axis, and how far apart those crossings lie. */
  const next: [number, number, number] = [Infinity, Infinity, Infinity];
  const spacing: [number, number, number] = [Infinity, Infinity, Infinity];
  for (let axis = 0; axis < 3; axis += 1) {
    const at = start[axis]!, along = delta[axis]!;
    cell[axis] = Math.min(sizes[axis]! - 1, Math.max(0, Math.floor(at + along * entered)));
    if (along === 0) continue;
    next[axis] = (cell[axis]! + (along > 0 ? 1 : 0) - at) / along;
    spacing[axis] = Math.abs(1 / along);
  }
  // Both faces of one wall, or a face on the border of two cells, are one wall: closer together than half a cell. The
  // shorter cells a low level has along one axis make no wall thinner.
  const voxels = [occupancy.voxelX, occupancy.voxelY, occupancy.voxelZ];
  const wallGap = Math.max(Math.min(...voxels), Math.min(AUDIO_VOXEL_SIZE, Math.max(...voxels))) / 2 /
    Math.hypot(listener.x - emitter.x, listener.y - emitter.y, listener.z - emitter.z);
  let walls = 0;
  let lastWall = Number.NEGATIVE_INFINITY;
  while (entered < leaves) {
    const left = Math.min(leaves, next[0], next[1], next[2]);
    const wall = own ? -1 : surfaceCrossing(occupancy, cell, start, delta, entered, left, slants);
    own = false;
    if (wall >= 0) {
      if (wall - lastWall >= wallGap) walls += 1;
      lastWall = wall;
      if (walls >= most) return walls;
    }
    entered = left;
    const axis = next[0] <= next[1] && next[0] <= next[2] ? 0 : next[1] <= next[2] ? 1 : 2;
    cell[axis]! += delta[axis]! > 0 ? 1 : -1;
    next[axis]! += spacing[axis]!;
  }
  return walls;
}

export function encodeAudioReverbChunk(field: AudioReverbField): Uint8Array {
  const hashBytes = new TextEncoder().encode(field.geometryHash);
  const header = 4 + 4 + 4 + 2 + hashBytes.byteLength + 2;
  const probeBytes = field.probes.length * 64;
  const occupancyBytes = field.occupancy
    ? encodeOccupancy(field.occupancy)
    : new Uint8Array();
  const bytes = new Uint8Array(header + probeBytes + occupancyBytes.byteLength);
  bytes.set(MAGIC, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(4, FORMAT, true);
  view.setUint32(8, field.dryFallback ? FLAG_DRY : 0, true);
  view.setUint16(12, hashBytes.byteLength, true);
  bytes.set(hashBytes, 14);
  let offset = 14 + hashBytes.byteLength;
  view.setUint16(offset, field.probes.length, true);
  offset += 2;
  for (const probe of field.probes) {
    view.setFloat64(offset, probe.x, true);
    view.setFloat64(offset + 8, probe.y, true);
    view.setFloat64(offset + 16, probe.z, true);
    view.setFloat64(offset + 24, probe.volume, true);
    view.setFloat64(offset + 32, probe.openness, true);
    view.setFloat64(offset + 40, probe.decay, true);
    view.setFloat64(offset + 48, probe.damping, true);
    view.setFloat64(offset + 56, probe.wet, true);
    offset += 64;
  }
  if (occupancyBytes.byteLength > 0) {
    bytes.set(occupancyBytes, offset);
  }
  return bytes;
}

export function decodeAudioReverbChunk(
  bytes: Uint8Array | null | undefined,
): AudioReverbField | null {
  if (!bytes || bytes.byteLength < 16) return null;
  if (
    bytes[0] !== MAGIC[0] ||
    bytes[1] !== MAGIC[1] ||
    bytes[2] !== MAGIC[2] ||
    bytes[3] !== MAGIC[3]
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== FORMAT) return null;
  const flags = view.getUint32(8, true);
  const hashLen = view.getUint16(12, true);
  if (14 + hashLen + 2 > bytes.byteLength) return null;
  const geometryHash = new TextDecoder().decode(
    bytes.subarray(14, 14 + hashLen),
  );
  let offset = 14 + hashLen;
  const probeCount = view.getUint16(offset, true);
  offset += 2;
  if (offset + probeCount * 64 > bytes.byteLength) return null;
  const probes: AudioReverbProbe[] = [];
  for (let i = 0; i < probeCount; i += 1) {
    probes.push({
      x: view.getFloat64(offset, true),
      y: view.getFloat64(offset + 8, true),
      z: view.getFloat64(offset + 16, true),
      volume: view.getFloat64(offset + 24, true),
      openness: view.getFloat64(offset + 32, true),
      decay: view.getFloat64(offset + 40, true),
      damping: view.getFloat64(offset + 48, true),
      wet: view.getFloat64(offset + 56, true),
    });
    offset += 64;
  }
  const occupancy = decodeOccupancy(bytes, offset);
  return {
    dryFallback: (flags & FLAG_DRY) !== 0,
    geometryHash,
    probes,
    ...(occupancy ? { occupancy } : {}),
  };
}

export function isDryAudioReverbFallback(
  field: AudioReverbField | null | undefined,
): boolean {
  return !field || field.dryFallback === true;
}

export function dryAudioReverbFallbackBytes(geometryHash: string): Uint8Array {
  return encodeAudioReverbChunk({
    dryFallback: true,
    geometryHash,
    probes: [],
  });
}

/** FNV-1a `hash` with one coordinate's four bytes added, quantized to a thousandth. */
function hashCoordinate(hash: number, value: number): number {
  const quantized = Math.round(value * 1000) | 0;
  let next = Math.imul(hash ^ (quantized & 0xff), 0x01000193);
  next = Math.imul(next ^ ((quantized >>> 8) & 0xff), 0x01000193);
  next = Math.imul(next ^ ((quantized >>> 16) & 0xff), 0x01000193);
  return Math.imul(next ^ (quantized >>> 24), 0x01000193);
}

/**
 * Sync FNV-1a of quantized triangle verts, not SHA-256. A big Scene has millions of coordinates and this runs on the
 * main thread, so the hash is a local 32-bit integer: one kept in a closure, or unsigned, is a new heap number per step.
 */
export function geometryHashForAudioBake(
  geometry: AudioReverbGeometry,
): string {
  let hash = hashCoordinate(0x811c9dc5 | 0, geometry.triangles.length);
  for (const { ax, ay, az, bx, by, bz, cx, cy, cz } of geometry.triangles) {
    hash = hashCoordinate(hash, ax);
    hash = hashCoordinate(hash, ay);
    hash = hashCoordinate(hash, az);
    hash = hashCoordinate(hash, bx);
    hash = hashCoordinate(hash, by);
    hash = hashCoordinate(hash, bz);
    hash = hashCoordinate(hash, cx);
    hash = hashCoordinate(hash, cy);
    hash = hashCoordinate(hash, cz);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** `Matrix.Compose` of a serialized transform (row-vector layout, as authored). */
function affineOf(transform: SerializedTransform | undefined): AffineTransform {
  const { position: [px, py, pz], rotation: [rx, ry, rz, rw], scale: [sx, sy, sz] } =
    transform ?? identitySerializedTransform();
  return composeAffineTransform({
    position: { x: px, y: py, z: pz },
    rotation: { x: rx, y: ry, z: rz, w: rw },
    scale: { x: sx, y: sy, z: sz },
  });
}

/**
 * Authored world matrices of actors (`local × parentWorld`, as the editor and
 * Play place them). A cyclic or dangling attachment has no placement: null.
 */
function actorWorldMatrices(actors: readonly SerializedActor[]): (actor: SerializedActor) => AffineTransform | null {
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const worlds = new Map<string, AffineTransform | null>();
  const world = (actor: SerializedActor): AffineTransform | null => {
    const cached = worlds.get(actor.id);
    if (cached !== undefined) return cached;
    worlds.set(actor.id, null);
    let matrix: AffineTransform | null = affineOf(actor.transform);
    if (actor.parentId) {
      const parent = byId.get(actor.parentId);
      const parentWorld = parent ? world(parent) : null;
      matrix = parentWorld ? multiplyAffineTransforms(matrix, parentWorld, matrix) : null;
    }
    worlds.set(actor.id, matrix);
    return matrix;
  };
  return world;
}

/** A component relative to its actor: its parent components (and Spring Arm sockets) compose in. */
function componentActorMatrix(actor: SerializedActor, component: SerializedComponent): AffineTransform {
  const matrix = affineOf(component.transform);
  const byId = new Map(actor.components.map((entry) => [entry.id, entry]));
  const visited = new Set([component.id]);
  let parent = component.parentId ? byId.get(component.parentId) : undefined;
  while (parent && !visited.has(parent.id)) {
    visited.add(parent.id);
    const offset = springArmChildOffset(parent);
    if (offset) {
      matrix[9] = matrix[9]! + offset[0];
      matrix[10] = matrix[10]! + offset[1];
      matrix[11] = matrix[11]! + offset[2];
    }
    multiplyAffineTransforms(matrix, affineOf(parent.transform), matrix);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return matrix;
}

function pushMeshTriangles(
  triangles: AudioReverbTriangle[],
  mesh: CollisionTriangleMesh,
  world: AffineTransform,
): void {
  const { positions, indices } = mesh;
  const point = (index: number): [number, number, number] => {
    const x = positions[index * 3]!, y = positions[index * 3 + 1]!, z = positions[index * 3 + 2]!;
    return [
      x * world[0]! + y * world[3]! + z * world[6]! + world[9]!,
      x * world[1]! + y * world[4]! + z * world[7]! + world[10]!,
      x * world[2]! + y * world[5]! + z * world[8]! + world[11]!,
    ];
  };
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [ax, ay, az] = point(indices[i]!);
    const [bx, by, bz] = point(indices[i + 1]!);
    const [cx, cy, cz] = point(indices[i + 2]!);
    triangles.push({ ax, ay, az, bx, by, bz, cx, cy, cz });
  }
}

/** Whether an actor's meshes are static audio geometry: it has a MeshComponent and no dynamic RigidBody. */
export function isStaticAudioGeometryActor(actor: SerializedActor): boolean {
  return !actor.components.some(
    (component) =>
      component.classId === "RigidBodyComponent" &&
      component.properties.motionType === "dynamic",
  ) && actor.components.some((component) => component.classId === "MeshComponent");
}

/**
 * Static MeshComponent triangles in world space: each primitive's own shape
 * and size (`createPrimitiveMesh`), placed through its component and actor
 * attachments. A Model mesh (`assetGuid`) stands in as the Box primitive:
 * the bake reads scene actors only, not Model geometry.
 */
export async function collectStaticAudioGeometry(options: {
  actors: readonly SerializedActor[];
  /** Asked every few actors: a promise pauses the collection until it settles, nothing carries on at once. */
  yieldSlice?: () => Promise<void> | void;
}): Promise<AudioReverbGeometry> {
  const triangles: AudioReverbTriangle[] = [];
  const actorWorld = actorWorldMatrices(options.actors);
  const meshes = new Map<string, CollisionTriangleMesh>();
  let processed = 0;
  for (const actor of options.actors) {
    if (!isStaticAudioGeometryActor(actor)) continue;
    const world = actorWorld(actor);
    for (const component of world ? actor.components : []) {
      if (component.classId !== "MeshComponent") continue;
      const kind = typeof component.properties.assetGuid === "string" && component.properties.assetGuid
        ? "box"
        : String(component.properties.meshKind ?? "box");
      let mesh = meshes.get(kind);
      if (!mesh) {
        mesh = complexCollisionMeshForMeshKind(kind);
        meshes.set(kind, mesh);
      }
      pushMeshTriangles(triangles, mesh, multiplyAffineTransforms(componentActorMatrix(actor, component), world!));
    }
    processed += 1;
    if (
      processed % AUDIO_GEOMETRY_COLLECT_SLICE === 0 &&
      options.yieldSlice
    ) {
      const pause = options.yieldSlice();
      if (pause) await pause;
    }
  }
  return { triangles };
}

type InternalGrid = AudioReverbOccupancyGrid & {
  /** Cells any surface touches. */
  occupied: Uint8Array;
  /** Cells a slanted surface touches, and `AudioReverbOccupancy.faces` and `.fine`. */
  slanted: Uint8Array;
  faces: Uint8Array;
  fine: Uint8Array;
  originX: number;
  originY: number;
  originZ: number;
  voxelX: number;
  voxelY: number;
  voxelZ: number;
};

function occupancyFromGrid(grid: InternalGrid): AudioReverbOccupancy {
  const sizeX = Math.max(1, Math.floor(grid.sizeX));
  const sizeY = Math.max(1, Math.floor(grid.sizeY));
  const sizeZ = Math.max(1, Math.floor(grid.sizeZ));
  const cellCount = sizeX * sizeY * sizeZ;
  const bits = new Uint8Array(occupancyBitCount(sizeX, sizeY, sizeZ));
  for (let i = 0; i < cellCount && i < grid.slanted.length; i += 1) {
    if (grid.slanted[i] !== 0) {
      bits[i >> 3] |= 1 << (i & 7);
    }
  }
  return {
    originX: grid.originX,
    originY: grid.originY,
    originZ: grid.originZ,
    voxelX: grid.voxelX,
    voxelY: grid.voxelY,
    voxelZ: grid.voxelZ,
    sizeX,
    sizeY,
    sizeZ,
    bits,
    faces: grid.faces,
    fine: grid.fine,
  };
}

function emptyGrid(): InternalGrid {
  return {
    sizeX: 1,
    sizeY: 1,
    sizeZ: 1,
    occupied: new Uint8Array(1),
    slanted: new Uint8Array(1),
    faces: new Uint8Array(3),
    fine: new Uint8Array(FINE_BYTES),
    originX: 0,
    originY: 0,
    originZ: 0,
    voxelX: AUDIO_VOXEL_SIZE,
    voxelY: AUDIO_VOXEL_SIZE,
    voxelZ: AUDIO_VOXEL_SIZE,
  };
}

function clampGridAxis(
  extent: number,
  maxCells: number,
): { size: number; voxel: number } {
  const safeExtent = Math.max(extent, AUDIO_VOXEL_SIZE);
  const size = Math.min(maxCells, Math.ceil(safeExtent / AUDIO_VOXEL_SIZE));
  return { size, voxel: safeExtent / size };
}

function buildOccupancy(geometry: AudioReverbGeometry): InternalGrid {
  if (geometry.triangles.length === 0) return emptyGrid();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const bump = (x: number, y: number, z: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  };
  for (const triangle of geometry.triangles) {
    bump(triangle.ax, triangle.ay, triangle.az);
    bump(triangle.bx, triangle.by, triangle.bz);
    bump(triangle.cx, triangle.cy, triangle.cz);
  }
  const x = clampGridAxis(maxX - minX, AUDIO_OCCUPANCY_GRID_MAX_X);
  const y = clampGridAxis(maxY - minY, AUDIO_OCCUPANCY_GRID_MAX_Y);
  const z = clampGridAxis(maxZ - minZ, AUDIO_OCCUPANCY_GRID_MAX_Z);
  const occupied = new Uint8Array(x.size * y.size * z.size);
  const slanted = new Uint8Array(occupied.length);
  const faces = new Uint8Array(occupied.length * 3);
  /** Share of each cell's cross-section its surfaces square to each axis cover. */
  const covered = new Float32Array(faces.length);
  const grid: InternalGrid = {
    sizeX: x.size,
    sizeY: y.size,
    sizeZ: z.size,
    occupied,
    slanted,
    faces,
    fine: new Uint8Array(occupied.length * FINE_BYTES),
    originX: minX,
    originY: minY,
    originZ: minZ,
    voxelX: x.voxel,
    voxelY: y.voxel,
    voxelZ: z.voxel,
  };
  const indexOf = (ix: number, iy: number, iz: number) =>
    ix + iy * grid.sizeX + iz * grid.sizeX * grid.sizeY;
  // Slightly wide, so rounding never leaves a face on the grid's far border just outside its last cell.
  const half = [grid.voxelX / 2 + 1e-6, grid.voxelY / 2 + 1e-6, grid.voxelZ / 2 + 1e-6] as const;
  const lows = [grid.originX, grid.originY, grid.originZ], sizes = [grid.voxelX, grid.voxelY, grid.voxelZ];
  // Mark the voxels of the triangle's bounds that the triangle itself touches:
  // a slanted wall marks a band of voxels, not the box around it.
  const markTriangle = (triangle: AudioReverbTriangle) => {
    const x0 = Math.min(triangle.ax, triangle.bx, triangle.cx);
    const y0 = Math.min(triangle.ay, triangle.by, triangle.cy);
    const z0 = Math.min(triangle.az, triangle.bz, triangle.cz);
    const x1 = Math.max(triangle.ax, triangle.bx, triangle.cx);
    const y1 = Math.max(triangle.ay, triangle.by, triangle.cy);
    const z1 = Math.max(triangle.az, triangle.bz, triangle.cz);
    // A face on the grid's far border belongs to the last cell.
    const ix0 = Math.min(grid.sizeX - 1, Math.max(0, Math.floor((x0 - grid.originX) / grid.voxelX)));
    const iy0 = Math.min(grid.sizeY - 1, Math.max(0, Math.floor((y0 - grid.originY) / grid.voxelY)));
    const iz0 = Math.min(grid.sizeZ - 1, Math.max(0, Math.floor((z0 - grid.originZ) / grid.voxelZ)));
    const ix1 = Math.min(
      grid.sizeX - 1,
      Math.floor((x1 - grid.originX) / grid.voxelX),
    );
    const iy1 = Math.min(
      grid.sizeY - 1,
      Math.floor((y1 - grid.originY) / grid.voxelY),
    );
    const iz1 = Math.min(
      grid.sizeZ - 1,
      Math.floor((z1 - grid.originZ) / grid.voxelZ),
    );
    const square = squareAxis(triangle);
    for (let iz = iz0; iz <= iz1; iz += 1) {
      for (let iy = iy0; iy <= iy1; iy += 1) {
        for (let ix = ix0; ix <= ix1; ix += 1) {
          const index = indexOf(ix, iy, iz);
          // A surface square to an axis is kept beside a slanted one too: a turned room's ceiling.
          if (slanted[index] && !square) continue;
          const center = [
            grid.originX + (ix + 0.5) * grid.voxelX,
            grid.originY + (iy + 0.5) * grid.voxelY,
            grid.originZ + (iz + 0.5) * grid.voxelZ,
          ] as const;
          if (!triangleTouchesBox(center[0], center[1], center[2], half, triangle, TOUCH_TOLERANCE)) continue;
          occupied[index] = 1;
          if (!square) {
            slanted[index] = 1;
            continue;
          }
          const { axis, at } = square;
          const cell = [ix, iy, iz][axis]!;
          // Never on the cell's border, so a line that enters or leaves the cell there still meets it. Of several
          // surfaces square to one axis the nearest to the origin stands for all, in every cell alike.
          const face = Math.min(255, Math.max(1, Math.round(((at(center) - lows[axis]!) / sizes[axis]! - cell) * 256)));
          covered[index * 3 + axis]! += crossSectionCover(triangle, axis, lows, sizes, [ix, iy, iz]);
          const kept = faces[index * 3 + axis]!;
          if (!kept || face < kept) faces[index * 3 + axis] = face;
        }
      }
    }
  };
  for (const triangle of geometry.triangles) markTriangle(triangle);
  // The rim of a floor tile or a wall's end blocks no line that passes above or beside it.
  for (let index = 0; index < faces.length; index += 1) if (covered[index]! < MIN_FACE_COVER) faces[index] = 0;
  for (const triangle of geometry.triangles) markFine(grid, triangle);
  return grid;
}

/**
 * Marks the small cells a triangle runs through where no face stands for it: those where it crosses a line through the
 * small cell's middle along any axis. A surface marked so has no gap between small cells that share a face, so no line
 * gets through it, and it reaches at most half a small cell beyond itself.
 */
function markFine(grid: InternalGrid, t: AudioReverbTriangle): void {
  const square = squareAxis(t)?.axis ?? -1;
  const sizes = [grid.sizeX * FINE_X, grid.sizeY * FINE_Y, grid.sizeZ * FINE_Z];
  const [a, b, c] = [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]].map(([x, y, z]) => [
    (x! - grid.originX) / grid.voxelX * FINE_X, (y! - grid.originY) / grid.voxelY * FINE_Y, (z! - grid.originZ) / grid.voxelZ * FINE_Z,
  ]) as [number[], number[], number[]];
  const cell = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const bu = b[u]! - a[u]!, bv = b[v]! - a[v]!, cu = c[u]! - a[u]!, cv = c[v]! - a[v]!, area = bu * cv - bv * cu;
    if (area === 0) continue;
    const first = (on: number) => Math.max(0, Math.ceil(Math.min(a[on]!, b[on]!, c[on]!) - 0.5));
    const last = (on: number) => Math.min(sizes[on]! - 1, Math.floor(Math.max(a[on]!, b[on]!, c[on]!) - 0.5));
    const firstV = first(v), lastU = last(u), lastV = last(v);
    for (cell[u] = first(u); cell[u]! <= lastU; cell[u]! += 1) {
      for (cell[v] = firstV; cell[v]! <= lastV; cell[v]! += 1) {
        const pu = cell[u]! + 0.5 - a[u]!, pv = cell[v]! + 0.5 - a[v]!;
        const toB = (pu * cv - pv * cu) / area, toC = (bu * pv - bv * pu) / area;
        // Slightly wide, so rounding loses no line that crosses the edge of two triangles.
        if (toB < -1e-9 || toC < -1e-9 || toB + toC > 1 + 1e-9) continue;
        const at = Math.floor(a[axis]! + (b[axis]! - a[axis]!) * toB + (c[axis]! - a[axis]!) * toC);
        cell[axis] = Math.min(sizes[axis]! - 1, Math.max(0, at));
        const index = Math.floor(cell[0]! / FINE_X) + grid.sizeX * (Math.floor(cell[1]! / FINE_Y) + grid.sizeY * Math.floor(cell[2]! / FINE_Z));
        if (square >= 0 && grid.faces[index * 3 + square]) continue;
        const bit = cell[0]! % FINE_X + FINE_X * (cell[1]! % FINE_Y + FINE_Y * (cell[2]! % FINE_Z));
        grid.fine[index * FINE_BYTES + (bit >> 3)]! |= 1 << (bit & 7);
      }
    }
  }
}

/** Cosine (about 14 degrees) within which a surface counts as square to an axis. */
const SQUARE_COSINE = 0.97;

/** Share of a cell's cross-section that surfaces square to an axis cover before they block a line along it. */
const MIN_FACE_COVER = 0.5;

/** Share of the cell's cross-section along `axis` that the triangle covers. */
function crossSectionCover(
  t: AudioReverbTriangle, axis: number, lows: readonly number[], sizes: readonly number[], cell: readonly number[],
): number {
  const u = (axis + 1) % 3, v = (axis + 2) % 3;
  // In the cell's own units.
  const along = (x: number, y: number, z: number, on: number) =>
    ((on === 0 ? x : on === 1 ? y : z) - lows[on]!) / sizes[on]! - cell[on]!;
  const au = along(t.ax, t.ay, t.az, u), av = along(t.ax, t.ay, t.az, v);
  const bu = along(t.bx, t.by, t.bz, u), bv = along(t.bx, t.by, t.bz, v);
  const cu = along(t.cx, t.cy, t.cz, u), cv = along(t.cx, t.cy, t.cz, v);
  // A triangle within the cell needs no cutting: a dense mesh has many, and the bake has a time limit.
  if (Math.min(au, av, bu, bv, cu, cv) >= 0 && Math.max(au, av, bu, bv, cu, cv) <= 1)
    return Math.abs(cu * av - au * cv + au * bv - bu * av + bu * cv - cu * bv) / 2;
  // Cut to the cell's unit square.
  let ring: Array<[number, number]> = [[au, av], [bu, bv], [cu, cv]];
  for (const [on, edge, sign] of [[0, 0, 1], [0, 1, -1], [1, 0, 1], [1, 1, -1]] as const) {
    ring = ring.flatMap((point, index) => {
      const before = ring[(index || ring.length) - 1]!;
      const here = (point[on] - edge) * sign, there = (before[on] - edge) * sign;
      const cut: Array<[number, number]> = [];
      if ((here < 0) !== (there < 0)) {
        const part = there / (there - here);
        cut.push([before[0] + (point[0] - before[0]) * part, before[1] + (point[1] - before[1]) * part]);
      }
      if (here >= 0) cut.push(point);
      return cut;
    });
  }
  return Math.abs(ring.reduce((sum, point, index) => {
    const before = ring[(index || ring.length) - 1]!;
    return sum + before[0] * point[1] - point[0] * before[1];
  }, 0)) / 2;
}

/** The axis a triangle is square to and where its plane lies along it beside a point; null for a slanted or empty one. */
function squareAxis(t: AudioReverbTriangle): { axis: number; at: (point: readonly number[]) => number } | null {
  const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
  const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
  const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(normal[0]!, normal[1]!, normal[2]!);
  const axis = normal.findIndex((value) => Math.abs(value) >= SQUARE_COSINE * length);
  if (axis < 0 || length === 0) return null;
  const corner = [t.ax, t.ay, t.az];
  return { axis, at: (point) => {
    let offset = 0;
    for (let other = 0; other < 3; other += 1) if (other !== axis) offset += normal[other]! * (point[other]! - corner[other]!);
    return corner[axis]! - offset / normal[axis]!;
  } };
}

const NEIGHBORS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function floodExterior(grid: InternalGrid): Uint8Array {
  const exterior = new Uint8Array(grid.occupied.length);
  const indexOf = (ix: number, iy: number, iz: number) =>
    ix + iy * grid.sizeX + iz * grid.sizeX * grid.sizeY;
  const inBounds = (ix: number, iy: number, iz: number) =>
    ix >= 0 &&
    iy >= 0 &&
    iz >= 0 &&
    ix < grid.sizeX &&
    iy < grid.sizeY &&
    iz < grid.sizeZ;
  const queue: number[] = [];
  const tryVisit = (ix: number, iy: number, iz: number) => {
    if (!inBounds(ix, iy, iz)) return;
    const index = indexOf(ix, iy, iz);
    if (grid.occupied[index] || exterior[index]) return;
    exterior[index] = 1;
    queue.push(index);
  };
  for (let iy = 0; iy < grid.sizeY; iy += 1) {
    for (let ix = 0; ix < grid.sizeX; ix += 1) {
      tryVisit(ix, iy, 0);
      tryVisit(ix, iy, grid.sizeZ - 1);
    }
  }
  for (let iz = 0; iz < grid.sizeZ; iz += 1) {
    for (let ix = 0; ix < grid.sizeX; ix += 1) {
      tryVisit(ix, 0, iz);
      tryVisit(ix, grid.sizeY - 1, iz);
    }
  }
  for (let iz = 0; iz < grid.sizeZ; iz += 1) {
    for (let iy = 0; iy < grid.sizeY; iy += 1) {
      tryVisit(0, iy, iz);
      tryVisit(grid.sizeX - 1, iy, iz);
    }
  }
  while (queue.length > 0) {
    const index = queue.pop()!;
    const ix = index % grid.sizeX;
    const plane = (index / grid.sizeX) | 0;
    const iy = plane % grid.sizeY;
    const iz = (plane / grid.sizeY) | 0;
    for (const [dx, dy, dz] of NEIGHBORS) {
      tryVisit(ix + dx, iy + dy, iz + dz);
    }
  }
  return exterior;
}

function cellCenter(
  grid: InternalGrid,
  ix: number,
  iy: number,
  iz: number,
): AudioReverbProbe {
  const x = grid.originX + (ix + 0.5) * grid.voxelX;
  const y = grid.originY + (iy + 0.5) * grid.voxelY;
  const z = grid.originZ + (iz + 0.5) * grid.voxelZ;
  return {
    x,
    y,
    z,
    volume: grid.voxelX * grid.voxelY * grid.voxelZ,
    openness: 0,
    decay: 0.4,
    damping: 0.5,
    wet: 0.25,
  };
}

/** What a listener hears who has `openness` of their sides open to the outside. */
function reverbProfile(openness: number): InterpolatedAudioReverb {
  const enclosed = 1 - openness;
  return { wet: Math.min(0.5, 0.1 + enclosed * 0.4), decay: 0.2 + enclosed * 0.5, damping: 0.3 + enclosed * 0.4 };
}

function subsampleCells(
  cells: number[],
  grid: InternalGrid,
  exterior: Uint8Array,
): AudioReverbProbe[] {
  if (cells.length === 0) return [];
  cells.sort((a, b) => a - b);
  const stride = Math.max(1, Math.ceil(cells.length / AUDIO_MAX_PROBES));
  const probes: AudioReverbProbe[] = [];
  const indexOf = (ix: number, iy: number, iz: number) =>
    ix + iy * grid.sizeX + iz * grid.sizeX * grid.sizeY;
  const decode = (index: number) => {
    const ix = index % grid.sizeX;
    const plane = (index / grid.sizeX) | 0;
    const iy = plane % grid.sizeY;
    const iz = (plane / grid.sizeY) | 0;
    return [ix, iy, iz] as const;
  };
  for (let i = 0; i < cells.length && probes.length < AUDIO_MAX_PROBES; i += stride) {
    const index = cells[i]!;
    const [ix, iy, iz] = decode(index);
    const probe = cellCenter(grid, ix, iy, iz);
    let open = 0;
    let neighbors = 0;
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = ix + dx;
      const ny = iy + dy;
      const nz = iz + dz;
      neighbors += 1;
      if (
        nx < 0 ||
        ny < 0 ||
        nz < 0 ||
        nx >= grid.sizeX ||
        ny >= grid.sizeY ||
        nz >= grid.sizeZ
      ) {
        open += 1;
        continue;
      }
      const nIndex = indexOf(nx, ny, nz);
      if (exterior[nIndex]) open += 1;
    }
    const openness = neighbors === 0 ? 1 : open / neighbors;
    probe.openness = openness;
    probe.volume = cells.length * grid.voxelX * grid.voxelY * grid.voxelZ;
    Object.assign(probe, reverbProfile(openness));
    probes.push(probe);
  }
  return probes;
}

export function bakeAudioReverb(geometry: AudioReverbGeometry): Uint8Array {
  const geometryHash = geometryHashForAudioBake(geometry);
  if (geometry.triangles.length === 0) {
    return dryAudioReverbFallbackBytes(geometryHash);
  }
  const grid = buildOccupancy(geometry);
  const exterior = floodExterior(grid);
  // Every closed room sounds the same (`listenerEnclosure`), so only the open cells need probes.
  const open: number[] = [];
  for (let i = 0; i < exterior.length; i += 1) if (exterior[i]) open.push(i);
  return encodeAudioReverbChunk({
    dryFallback: false,
    geometryHash,
    probes: subsampleCells(open, grid, exterior),
    occupancy: occupancyFromGrid(grid),
  });
}

export type InterpolatedAudioReverb = {
  wet: number;
  decay: number;
  damping: number;
};

const DRY_REVERB_PROFILE: InterpolatedAudioReverb = {
  wet: 0,
  decay: 0.4,
  damping: 0.5,
};

function blendProbeField(
  first: number,
  second: number,
  weightFirst: number,
  weightSecond: number,
): number {
  return (first * weightFirst + second * weightSecond) / (weightFirst + weightSecond);
}

/**
 * The ways a listener looks for the open: eight around them, level, 20° and 45° up, turned off the axes and diagonals that
 * walls and their corners lie along.
 */
const LOOK_WAYS: readonly (readonly [number, number, number])[] = [[0, 0.2], [Math.PI / 9, 0.59], [Math.PI / 4, 0.2]].flatMap(([up, turn]) =>
  Array.from({ length: 8 }, (_, index) => {
    const around = turn! + (index * Math.PI) / 4;
    return [Math.cos(around) * Math.cos(up!), Math.sin(up!), Math.sin(around) * Math.cos(up!)] as const;
  }));

/** How many of those ways may lead to the open from a closed room: through a door, or where coarse cells lose a wall's end. */
const CLOSED_ROOM_OPENINGS = 3;
/**
 * How many more ways it takes to hear the open alone. Between the two the reverb blends, so a step that finds one more
 * way out, at an open side or where coarse cells lose part of a wall, changes it a little instead of switching it.
 */
const OPENING_FADE = 2.5;

/**
 * The widest a small cell may be, in units, for a slanted surface in it to count as overhead. Small cells grow with the
 * level, and a wall turned off the axes marks those all the way up it: past this, a listener metres away from one would
 * be under a roof, and a street between two houses a room.
 */
const WIDEST_FINE_ROOF = 1.5 * UNITS_PER_METRE;

/** The ways a listener looks for the open in a 2D Scene: as many, all around on X and Y. */
const FLAT_LOOK_WAYS: readonly (readonly [number, number, number])[] = Array.from(LOOK_WAYS, (_, index) => {
  const around = 0.1 + (index * 2 * Math.PI) / LOOK_WAYS.length;
  return [Math.cos(around), Math.sin(around), 0] as const;
});

/**
 * A baked field as a 2D Scene hears it: on X and Y alone. Every wall counts whatever its depth, a surface that faces
 * along Z (a backdrop) stops nothing, and the probes lie on the plane. Listeners and sounds are then at Z 0.
 */
export function flattenAudioReverbField(field: AudioReverbField): AudioReverbField {
  const probes = field.probes.map((probe) => ({ ...probe, z: 0 }));
  const deep = field.occupancy;
  if (!deep) return { ...field, probes };
  const { sizeX, sizeY, sizeZ } = deep, cells = sizeX * sizeY;
  const bits = new Uint8Array(occupancyBitCount(sizeX, sizeY, 1)), faces = new Uint8Array(cells * 3), fine = new Uint8Array(cells * FINE_BYTES);
  const column = FINE_X * FINE_Y;
  for (let cell = 0; cell < cells; cell += 1) for (let layer = 0; layer < sizeZ; layer += 1) {
    const from = cell + cells * layer;
    if (isSlanted(deep.bits, from)) bits[cell >> 3]! |= 1 << (cell & 7);
    for (let axis = 0; axis < 2; axis += 1) faces[cell * 3 + axis] ||= deep.faces[from * 3 + axis]!;
    for (let small = 0; small < column * FINE_Z; small += 1) {
      if (!(((deep.fine[from * FINE_BYTES + (small >> 3)] ?? 0) >> (small & 7)) & 1)) continue;
      for (let depth = small % column; depth < column * FINE_Z; depth += column) fine[cell * FINE_BYTES + (depth >> 3)]! |= 1 << (depth & 7);
    }
  }
  const voxelZ = Math.min(deep.voxelX, deep.voxelY);
  return { ...field, probes, occupancy: { ...deep, originZ: -voxelZ / 2, voxelZ, sizeZ: 1, bits, faces, fine, flat: true } };
}

/**
 * How closed in the listener is, 0..1: 1 in a closed room, with something overhead and hardly a way around them to the
 * open. In a 2D Scene nothing is overhead, or above is a way like the others: only the ways around count.
 */
function listenerEnclosure(listener: { x: number; y: number; z: number }, occupancy: AudioReverbOccupancy): number {
  const { sizeX, sizeY, sizeZ, voxelX, voxelY, voxelZ, originX, originY, originZ } = occupancy;
  const reach = sizeX * voxelX + sizeY * voxelY + sizeZ * voxelZ +
    Math.abs(listener.x - originX) + Math.abs(listener.y - originY) + Math.abs(listener.z - originZ);
  // A line skips the cell it starts in, so it starts in the open and still meets a wall beside the listener. Slanted
  // surfaces are looked at closely: a cell with a roof in it also holds the listener below and the gap under its eaves.
  const isOpen = (lookX: number, lookY: number, lookZ: number, slants: Slants = "closely") =>
    wallsMet({ x: listener.x + lookX * reach, y: listener.y + lookY * reach, z: listener.z + lookZ * reach }, listener, occupancy, 1, slants) === 0;
  if (!occupancy.flat && isOpen(0, 1, 0, Math.max(voxelX / FINE_X, voxelZ / FINE_Z) > WIDEST_FINE_ROOF ? "ignored" : "closely")) return 0;
  const open = CLOSED_ROOM_OPENINGS + OPENING_FADE;
  let openings = 0;
  for (const [lookX, lookY, lookZ] of occupancy.flat ? FLAT_LOOK_WAYS : LOOK_WAYS) if (isOpen(lookX, lookY, lookZ) && ++openings >= open) return 0;
  return Math.min(1, (open - openings) / OPENING_FADE);
}

/**
 * The reverb around the listener: a closed room's in one, whatever its size, the open's (`openReverb`) outside, and a
 * blend of the two where only part of the way around the listener is closed.
 */
export function interpolateAudioReverb(
  listener: { x: number; y: number; z: number },
  probes: readonly AudioReverbProbe[],
  occupancy?: AudioReverbOccupancy | null,
): InterpolatedAudioReverb {
  const enclosure = occupancy ? listenerEnclosure(listener, occupancy) : 0;
  if (enclosure === 1) return reverbProfile(0);
  const open = openReverb(listener, probes);
  if (enclosure === 0) return open;
  const closed = reverbProfile(0);
  return {
    wet: blendProbeField(closed.wet, open.wet, enclosure, 1 - enclosure),
    decay: blendProbeField(closed.decay, open.decay, enclosure, 1 - enclosure),
    damping: blendProbeField(closed.damping, open.damping, enclosure, 1 - enclosure),
  };
}

/** The inverse-distance blend of the at most two nearest probes, which lie in the open. */
function openReverb(
  listener: { x: number; y: number; z: number },
  probes: readonly AudioReverbProbe[],
): InterpolatedAudioReverb {
  if (probes.length === 0) return { ...DRY_REVERB_PROFILE };
  if (probes.length === 1) {
    const probe = probes[0]!;
    return { wet: probe.wet, decay: probe.decay, damping: probe.damping };
  }
  let first: AudioReverbProbe | null = null;
  let second: AudioReverbProbe | null = null;
  let firstDist = Infinity;
  let secondDist = Infinity;
  for (const probe of probes) {
    const dist = Math.hypot(
      probe.x - listener.x,
      probe.y - listener.y,
      probe.z - listener.z,
    );
    if (dist < firstDist) {
      second = first;
      secondDist = firstDist;
      first = probe;
      firstDist = dist;
    } else if (dist < secondDist) {
      second = probe;
      secondDist = dist;
    }
  }
  if (!first) return { ...DRY_REVERB_PROFILE };
  if (!second || firstDist === 0) {
    return { wet: first.wet, decay: first.decay, damping: first.damping };
  }
  const w1 = 1 / firstDist;
  const w2 = 1 / secondDist;
  return {
    wet: blendProbeField(first.wet, second.wet, w1, w2),
    decay: blendProbeField(first.decay, second.decay, w1, w2),
    damping: blendProbeField(first.damping, second.damping, w1, w2),
  };
}

export function packAudioReverbTriangles(
  geometry: AudioReverbGeometry,
): Float32Array {
  const packed = new Float32Array(geometry.triangles.length * 9);
  let offset = 0;
  for (const triangle of geometry.triangles) {
    packed[offset] = triangle.ax;
    packed[offset + 1] = triangle.ay;
    packed[offset + 2] = triangle.az;
    packed[offset + 3] = triangle.bx;
    packed[offset + 4] = triangle.by;
    packed[offset + 5] = triangle.bz;
    packed[offset + 6] = triangle.cx;
    packed[offset + 7] = triangle.cy;
    packed[offset + 8] = triangle.cz;
    offset += 9;
  }
  return packed;
}

export function unpackAudioReverbTriangles(
  packed: Float32Array,
): AudioReverbGeometry {
  const triangles: AudioReverbTriangle[] = [];
  for (let i = 0; i + 8 < packed.length; i += 9) {
    triangles.push({
      ax: packed[i]!,
      ay: packed[i + 1]!,
      az: packed[i + 2]!,
      bx: packed[i + 3]!,
      by: packed[i + 4]!,
      bz: packed[i + 5]!,
      cx: packed[i + 6]!,
      cy: packed[i + 7]!,
      cz: packed[i + 8]!,
    });
  }
  return { triangles };
}
