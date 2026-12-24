/**
 * The collision a glTF or GLB file carries, taken out of it at import: meshes named as collision (`UBX_`, `USP_`,
 * `UCP_`, `UCX_`, `-col`, `-colonly`, `-convcol`, `-convcolonly`, `_collision`) or marked as it (a node's
 * `extras.collision`), and the shapes of `KHR_physics_rigid_bodies` with `KHR_implicit_shapes`. It becomes the Model's
 * Simple Collision, and the stored GLB no longer holds what only collides, so nothing that draws, measures or counts the
 * Model meets it.
 */
import { PRIMITIVE_MESH_DIMENSIONS } from "@haptic/core";
import { convexHull3d, type HullVec3 } from "../convex-hull";
import {
  forEachSceneNode,
  GltfGeometryUnreadableError,
  readGltfMeshBoundsCorners,
  readGltfMeshTriangles,
  type GltfTriangles,
  type Mat4,
} from "../glb-geometry";
import {
  createDefaultSimpleCollider,
  generateSimpleCollisionFromPoints,
  uniqueSimpleColliderName,
  type ModelSimpleCollider,
} from "../simple-collision";
import { decomposeMatrix } from "../skeleton-match";
import { separateSolids } from "../triangle-solids";
import { encodeGlbJsonBin, remapMaterialTextureRefs, splitGlbJsonBin, textureSourceHolders } from "./glb-parse";

type Json = Record<string, unknown>;
type Vec3 = [number, number, number];
/** Three perpendicular unit axes. */
type Frame = [Vec3, Vec3, Vec3];
type Fit = Partial<ModelSimpleCollider> & Pick<ModelSimpleCollider, "kind">;

/** What a mesh named or marked as collision becomes, and whether it is also drawn. */
interface MeshCollision {
  /** `parts` is a hull for each separate part of the mesh. */
  shape: "box" | "sphere" | "capsule" | "convex" | "parts" | "mesh";
  drawn: boolean;
  /** From a mark, which counts also when the file draws nothing else; such a name may be chance. */
  marked?: true;
}

const RIGID_BODIES = "KHR_physics_rigid_bodies";
const IMPLICIT_SHAPES = "KHR_implicit_shapes";
const PHYSICS_EXTENSIONS: readonly unknown[] = [RIGID_BODIES, IMPLICIT_SHAPES];

/** Unreal's prefixes, before the drawn mesh's name. */
const PREFIX_SHAPES: Readonly<Record<string, MeshCollision["shape"]>> = {
  ubx: "box",
  usp: "sphere",
  ucp: "capsule",
  ucx: "convex",
};

/** Godot's suffixes (`-col` and `-convcol` keep the mesh drawn), and `_collision`, which names no shape. */
const SUFFIXES: Readonly<Record<string, MeshCollision>> = {
  "-col": { shape: "mesh", drawn: true },
  "-colonly": { shape: "mesh", drawn: false },
  "-convcol": { shape: "convex", drawn: true },
  "-convcolonly": { shape: "convex", drawn: false },
  _collision: { shape: "convex", drawn: false },
};

/** The collision `name` asks for. The number a tool ends a second one with (`-col.001`, `_collision_02`) is ignored. */
export function namedCollision(name: string): MeshCollision | null {
  const prefix = /^(ubx|usp|ucp|ucx)_/i.exec(name);
  if (prefix) return { shape: PREFIX_SHAPES[prefix[1]!.toLowerCase()]!, drawn: false };
  const suffix = /(?:-col|-colonly|-convcol|-convcolonly|_collision)(?=[\s._\d]*$)/i.exec(name);
  return suffix ? SUFFIXES[suffix[0].toLowerCase()]! : null;
}

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function asList(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function nameOf(entry: Json): string {
  return typeof entry.name === "string" ? entry.name.trim() : "";
}

/**
 * The mark Tile3D writes to a node's `extras.collision`: `convex` when each separate part of the mesh is a convex shape,
 * `mesh` when one has a dent. Blender keeps it as a custom property.
 */
function markedCollision(node: Json): MeshCollision | null {
  const mark = asRecord(node.extras).collision;
  if (mark !== "convex" && mark !== "mesh") return null;
  return { shape: mark === "convex" ? "parts" : "mesh", drawn: false, marked: true };
}

/**
 * A node's mark decides, then its own name, then its mesh's: tools write the object's name to one and its data's to the
 * other.
 */
function nodeCollision(node: Json, meshes: readonly Json[]): MeshCollision | null {
  if (typeof node.mesh !== "number") return null;
  return markedCollision(node) ?? namedCollision(nameOf(node)) ?? namedCollision(nameOf(asRecord(meshes[node.mesh])));
}

function colliderGeometry(node: Json): Json | null {
  const collider = asRecord(asRecord(node.extensions)[RIGID_BODIES]).collider;
  return collider ? asRecord(asRecord(collider).geometry) : null;
}

/**
 * A GLB's collision as Simple Collision shapes in the Model's space (node transforms and Import Scale baked, X mirrored
 * as the loader does), and the GLB without it. A GLB that carries none comes back as it is. When every mesh is named as
 * collision, the file has nothing else to draw, so the names mean nothing and its meshes stay; marked ones still go.
 */
export function takeGltfCollision(
  bytes: Uint8Array,
  importScale: number,
): { bytes: Uint8Array; colliders: ModelSimpleCollider[] } {
  const none = { bytes, colliders: [] };
  const split = splitGlbJsonBin(bytes);
  if (!split) return none;
  const { json, bin } = split;
  const nodes = asList(json.nodes);
  const meshes = asList(json.meshes);
  // Files without collision are not walked: the walk refuses hierarchies the import of a rigged Model accepts.
  const physics = PHYSICS_EXTENSIONS.some((name) =>
    [json.extensionsUsed, json.extensionsRequired].some((list) => Array.isArray(list) && list.includes(name)));
  if (!physics && !nodes.some((node) => nodeCollision(node, meshes))) return none;

  const found: Array<{ node: Json; index: number; world: Mat4; collision: MeshCollision | null; geometry: Json | null }> = [];
  let draws = false;
  forEachSceneNode(json, (node, world, index) => {
    const collision = nodeCollision(node, meshes);
    if (typeof node.mesh === "number" && (!collision || collision.drawn)) draws = true;
    const geometry = colliderGeometry(node);
    if (collision || geometry) found.push({ node, index, world, collision, geometry });
  });

  const colliders: ModelSimpleCollider[] = [];
  const shapes = asList(asRecord(asRecord(json.extensions)[IMPLICIT_SHAPES]).shapes);
  const hidden: number[] = [];
  for (const { node, index, world, collision: asked, geometry } of found) {
    const collision = draws || asked?.marked ? asked : null;
    if (collision && !collision.drawn) hidden.push(index);
    const fits: Fit[] = [];
    if (typeof geometry?.shape === "number") {
      const fit = implicitShape(asRecord(shapes[geometry.shape]), world, importScale);
      if (fit) fits.push(fit);
    } else if (typeof geometry?.mesh === "number") {
      fits.push(...meshShapes(json, bin, geometry.mesh, world, importScale, geometry.convexHull === true ? "convex" : "mesh"));
    } else if (collision) {
      fits.push(...meshShapes(json, bin, node.mesh as number, world, importScale, collision.shape));
    }
    const name = nameOf(node) || nameOf(asRecord(meshes[node.mesh as number]));
    for (const [part, fit] of fits.entries()) {
      const base = createDefaultSimpleCollider(fit.kind);
      // Tools number their nodes too ("Collision 2"), so a number alone would not tell the parts of one apart.
      const own = (name || base.name) + (fits.length > 1 ? ` Part ${part + 1}` : "");
      colliders.push({ ...base, ...fit, id: base.id, name: uniqueSimpleColliderName(colliders, own) });
    }
  }
  if (!physics && hidden.length === 0) return { bytes, colliders };
  removeCollisionMeshes(json, hidden);
  if (physics) removePhysicsExtensions(json);
  return { bytes: encodeGlbJsonBin(json, bin), colliders };
}

/** The shapes of a mesh used as collision; the box of its declared bounds when its data cannot be read (Draco). */
function meshShapes(
  json: Json,
  bin: Uint8Array,
  meshIndex: number,
  world: Mat4,
  importScale: number,
  shape: MeshCollision["shape"],
): Fit[] {
  const node = nodeFrame(world);
  let triangles: GltfTriangles;
  try {
    triangles = readGltfMeshTriangles(json, bin, meshIndex, world, importScale);
  } catch (error) {
    if (!(error instanceof GltfGeometryUnreadableError)) throw error;
    const corners = toPoints(readGltfMeshBoundsCorners(json, meshIndex, world, importScale));
    return corners.length > 0 ? [fitBox(corners, [WORLD_FRAME, node])] : [];
  }
  const points = toPoints(triangles.positions);
  if (points.length === 0) return [];
  switch (shape) {
    case "box": return [fitBox(points, [WORLD_FRAME, node, ...faceFrame(points, triangles.indices)])];
    case "sphere": return [fitSphere(points, node)];
    case "capsule": return [fitCapsule(points, [...WORLD_FRAME, ...node, principalAxis(points)])];
    case "convex": return [hull(points)];
    case "parts": return partHulls(facingOut(triangles, world));
    case "mesh": return triangleMesh(triangles);
  }
}

function hull(points: readonly Vec3[]): Fit {
  return generateSimpleCollisionFromPoints(points.map(([x, y, z]): HullVec3 => ({ x, y, z })));
}

/** The triangles facing outwards, which a node that mirrors its mesh turns inside out. */
function facingOut({ positions, indices }: GltfTriangles, world: Mat4): GltfTriangles {
  const [x, y, z] = [0, 4, 8].map((i) => Array.from(world.slice(i, i + 3)) as Vec3) as Frame;
  if (dot(cross(x, y), z) >= 0) return { positions, indices };
  return { positions, indices: indices.map((_, i) => indices[i + [0, 1, -1][i % 3]!]!) };
}

/** A hull around a whole mesh is thinned out to 64 points; a part modelled as collision keeps up to this many. */
const PART_MAX_POINTS = 256;

/**
 * A hull for each separate part of a mesh. Parts may touch, and one hull around them would fill what is between them. A
 * flat part keeps its triangles, as physics refuses a hull without a volume, but a strip without a width is only what a
 * tool left along the thin side of a solid.
 */
function partHulls(triangles: GltfTriangles): Fit[] {
  return separateSolids(triangles).flatMap(({ points, indices }): Fit[] => {
    const places = points.map(({ x, y, z }): Vec3 => [x, y, z]);
    const corners = thickness(places, indices) < MIN_EXTENT ? [] : convexHull3d(points, PART_MAX_POINTS);
    if (corners.length >= 4) return [{ kind: "generated", points: corners }];
    if (fitCapsule(places, [principalAxis(places)]).radius! < MIN_EXTENT) return [];
    return triangleMesh({ positions: places.flat(), indices });
  });
}

/** How far points reach from the plane of their largest triangle. */
function thickness(points: readonly Vec3[], indices: readonly number[]): number {
  let largest: Vec3 = [0, 0, 0];
  let from = largest;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [points[indices[i]!]!, points[indices[i + 1]!]!, points[indices[i + 2]!]!];
    const normal = cross(subtract(b, a), subtract(c, a));
    if (length(normal) > length(largest)) [largest, from] = [normal, a];
  }
  const up = normalized(largest);
  return points.reduce((far, point) => Math.max(far, Math.abs(dot(subtract(point, from), up))), 0);
}

/** The triangles with equal vertices joined and those without area left out, which physics refuses. */
function triangleMesh({ positions, indices }: GltfTriangles): Fit[] {
  const kept: number[] = [];
  const corners: number[] = [];
  const known = new Map<string, number>();
  // Seven digits are what the physics' single floats hold.
  const rounded = (index: number) => [0, 1, 2].map((axis) => Number(positions[index * 3 + axis]!.toPrecision(7))) as Vec3;
  const vertex = (at: Vec3): number => {
    const key = at.join();
    let joined = known.get(key);
    if (joined === undefined) {
      joined = kept.length / 3;
      known.set(key, joined);
      kept.push(...at);
    }
    return joined;
  };
  const vertexCount = positions.length / 3;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const triangle = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    if (triangle.some((index) => index >= vertexCount)) continue;
    const places = triangle.map(rounded) as Frame;
    // As physics holds them, which can flatten a thin one.
    const [a, b, c] = places.map((place) => place.map(Math.fround)) as Frame;
    const u = subtract(b, a), v = subtract(c, a);
    if (length(cross(u, v)) <= 1e-6 * length(u) * length(v)) continue;
    corners.push(...places.map(vertex));
  }
  return corners.length > 0 ? [{ kind: "mesh", positions: kept, indices: corners }] : [];
}

/** A `KHR_implicit_shapes` shape under its node, or null for one that has no equal (an endless plane). */
function implicitShape(shape: Json, world: Mat4, importScale: number): Fit | null {
  const type = typeof shape.type === "string" ? shape.type : "";
  const values = asRecord(shape[type]);
  const number = (key: string, fallback: number) => typeof values[key] === "number" ? values[key] : fallback;
  // The node's matrix between mirrored spaces: every one of these shapes is its own mirror image.
  const mirrored = Array.from(world, (value, i) => (i % 4 === 0) !== (i < 4) ? 0 - value : value);
  const pose = decomposeMatrix(mirrored);
  const position = pose.position.map((value) => value * importScale) as Vec3;
  const [sx, sy, sz] = pose.scale.map((value) => Math.abs(value) * importScale) as Vec3;
  const place = { position, rotation: pose.rotation };
  const round = Math.max(sx, sz);
  switch (type) {
    case "box": {
      const size = Array.isArray(values.size) ? values.size.map(Number) : [1, 1, 1];
      return { kind: "box", ...place, halfExtents: { x: size[0]! / 2 * sx, y: size[1]! / 2 * sy, z: size[2]! / 2 * sz } };
    }
    case "sphere":
      return { kind: "sphere", ...place, radius: number("radius", 0.5) * Math.max(round, sy) };
    case "capsule":
    case "cylinder": {
      const height = number("height", 0.5);
      const bottom = number("radiusBottom", 0.25);
      const top = number("radiusTop", 0.25);
      if (top !== bottom) {
        const outline = type === "capsule" ? [...cap(-height / 2, bottom, -1), ...cap(height / 2, top, 1)]
          : [...ring(-height / 2, bottom, 24), ...ring(height / 2, top, 24)];
        return hull(outline.map(([x, y, z]) => [0, 1, 2].map((axis) =>
          (mirrored[axis]! * x + mirrored[4 + axis]! * y + mirrored[8 + axis]! * z + mirrored[12 + axis]!) * importScale) as Vec3));
      }
      return type === "capsule"
        ? { kind: "capsule", ...place, radius: top * round, halfHeight: height / 2 * sy }
        : { kind: "cylinder", ...place, radius: top * round, height: height * sy };
    }
    case "plane": {
      const x = number("sizeX", 0), z = number("sizeZ", 0);
      return x > 0 && z > 0
        ? { kind: "box", ...place, halfExtents: { x: x / 2 * sx, y: PRIMITIVE_MESH_DIMENSIONS.flatHalfThickness, z: z / 2 * sz } }
        : null;
    }
    default:
      return null;
  }
}

function ring(y: number, radius: number, segments: number): Vec3[] {
  return Array.from({ length: segments }, (_, i) => {
    const angle = (i / segments) * Math.PI * 2;
    return [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
  });
}

/** Half a sphere around (0, `y`, 0), towards +Y or -Y. */
function cap(y: number, radius: number, side: number): Vec3[] {
  return [0, 30, 60, 90].flatMap((degrees) => {
    const angle = (degrees / 180) * Math.PI;
    return ring(y + side * Math.sin(angle) * radius, Math.cos(angle) * radius, degrees === 90 ? 1 : 10);
  });
}

const WORLD_FRAME: Frame = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** A turned fit has to be this much smaller than an earlier, simpler one to be taken. */
const SMALLER = 0.999;
const MIN_EXTENT = 0.01;

function toPoints(positions: readonly number[]): Vec3[] {
  return Array.from({ length: positions.length / 3 }, (_, i) => positions.slice(i * 3, i * 3 + 3) as Vec3);
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function length(a: Vec3): number {
  return Math.hypot(...a);
}

function normalized(a: Vec3): Vec3 {
  const size = length(a) || 1;
  return [a[0] / size, a[1] / size, a[2] / size];
}

/** The node's own axes in the Model's space, or the Model's when the node is sheared or flat. */
function nodeFrame(world: Mat4): Frame {
  const axes = [0, 4, 8].map((i) => normalized([0 - world[i]!, world[i + 1]!, world[i + 2]!])) as Frame;
  return isFrame(axes) ? axes : WORLD_FRAME;
}

function isFrame([a, b, c]: Frame): boolean {
  return Math.abs(Math.abs(dot(cross(a, b), c)) - 1) < 1e-4;
}

/** The axes a box's faces point along, whatever turned it: its largest face, and the largest one square to it. */
function faceFrame(points: readonly Vec3[], indices: readonly number[]): Frame[] {
  const normals: Vec3[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [points[indices[i]!], points[indices[i + 1]!], points[indices[i + 2]!]];
    if (a && b && c) normals.push(cross(subtract(b, a), subtract(c, a)));
  }
  const largest = (from: readonly Vec3[]) => from.reduce<Vec3 | null>((best, normal) => !best || length(normal) > length(best) ? normal : best, null);
  const first = largest(normals);
  if (!first || length(first) === 0) return [];
  const x = normalized(first);
  const second = largest(normals.filter((normal) => length(normal) > 0 && Math.abs(dot(normalized(normal), x)) < 1e-3));
  if (!second) return [];
  const z = normalized(cross(x, second));
  return [[x, cross(z, x), z]];
}

/** Rotation taking X, Y and Z to a frame's axes, reordered and signed so it turns the least it can. */
function frameRotation(frame: Frame): { axes: Frame; rotation: [number, number, number, number] } {
  const left = [...frame];
  const axes = [0, 1, 2].map((i) => {
    left.sort((a, b) => Math.abs(b[i]!) - Math.abs(a[i]!));
    const axis = left.shift()!;
    return axis[i]! < 0 ? axis.map((value) => 0 - value) as Vec3 : axis;
  }) as Frame;
  if (dot(cross(axes[0], axes[1]), axes[2]) < 0) axes[2] = axes[2].map((value) => 0 - value) as Vec3;
  const [x, y, z] = axes;
  return { axes, rotation: decomposeMatrix([...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]).rotation };
}

function extents(points: readonly Vec3[], frame: Frame): { center: Vec3; half: Vec3 } {
  const center: Vec3 = [0, 0, 0];
  const half = frame.map((axis) => {
    let min = Infinity, max = -Infinity;
    for (const point of points) {
      const at = dot(point, axis);
      min = Math.min(min, at);
      max = Math.max(max, at);
    }
    for (let i = 0; i < 3; i++) center[i]! += axis[i]! * (min + max) / 2;
    return (max - min) / 2;
  }) as Vec3;
  return { center, half };
}

/** The smallest box around the points among those turned like `frames`. */
function fitBox(points: readonly Vec3[], frames: readonly Frame[]): Fit {
  let best: Fit | null = null;
  let smallest = Infinity;
  for (const frame of frames) {
    const { axes, rotation } = frameRotation(frame);
    const { center, half } = extents(points, axes);
    const [x, y, z] = half.map((value) => Math.max(MIN_EXTENT, value)) as Vec3;
    if (x * y * z >= smallest * SMALLER) continue;
    smallest = x * y * z;
    best = { kind: "box", position: center, rotation, halfExtents: { x, y, z } };
  }
  return best!;
}

function fitSphere(points: readonly Vec3[], frame: Frame): Fit {
  const { center } = extents(points, frame);
  return { kind: "sphere", position: center, radius: points.reduce((far, point) => Math.max(far, length(subtract(point, center))), 0) };
}

/** The direction the points spread most along. */
function principalAxis(points: readonly Vec3[]): Vec3 {
  const center = points.reduce<Vec3>((sum, point) => [0, 1, 2].map((i) => sum[i]! + point[i]! / points.length) as Vec3, [0, 0, 0]);
  const arms = points.map((point) => subtract(point, center));
  let axis = normalized(arms.reduce((far, arm) => length(arm) > length(far) ? arm : far));
  for (let step = 0; step < 32; step++) {
    const next: Vec3 = [0, 0, 0];
    for (const arm of arms) {
      const along = dot(arm, axis);
      for (let i = 0; i < 3; i++) next[i]! += arm[i]! * along;
    }
    if (length(next) === 0) break;
    axis = normalized(next);
  }
  return axis;
}

/** The smallest capsule around the points among those along `axes`. */
function fitCapsule(points: readonly Vec3[], axes: readonly Vec3[]): Fit {
  let best: Fit | null = null;
  let smallest = Infinity;
  for (const direction of axes) {
    if (length(direction) === 0) continue;
    const up = direction[1] < 0 ? direction.map((value) => 0 - value) as Vec3 : direction;
    const side = normalized(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]));
    const { center, half } = extents(points, [up, side, cross(up, side)]);
    const radius = points.reduce((far, point) => {
      const arm = subtract(point, center);
      const along = dot(arm, up);
      return Math.max(far, Math.sqrt(Math.max(0, dot(arm, arm) - along * along)));
    }, 0);
    const halfHeight = Math.max(0, half[0] - radius);
    const volume = radius * radius * (halfHeight + radius * 2 / 3);
    if (volume >= smallest * SMALLER) continue;
    smallest = volume;
    // The shortest turn from +Y, a capsule's axis, to `up`.
    const turn = [up[2], 0, 0 - up[0], 1 + up[1]];
    const size = Math.hypot(...turn);
    best = { kind: "capsule", position: center, rotation: turn.map((value) => value / size) as [number, number, number, number], radius, halfHeight };
  }
  return best!;
}

/**
 * Takes the nodes' meshes away, and with them what nothing drawn uses: the meshes (one only a physics collider names
 * too), their materials, and those materials' textures and images, which would become assets and Material slots. A node only a collision mesh needed leaves the
 * scene; one with children, a joint or an animated node stays, empty. Node indices do not change.
 */
function removeCollisionMeshes(json: Json, hidden: readonly number[]): void {
  const nodes = asList(json.nodes);
  const pinned = new Set<unknown>([
    ...asList(json.skins).flatMap((skin) => [skin.skeleton, ...(Array.isArray(skin.joints) ? skin.joints : [])]),
    ...asList(json.animations).flatMap((animation) => asList(animation.channels).map((channel) => asRecord(channel.target).node)),
  ]);
  const gone = new Set<unknown>();
  for (const index of hidden) {
    const node = nodes[index]!;
    delete node.mesh;
    delete node.skin;
    delete node.weights;
    if (!pinned.has(index) && !(Array.isArray(node.children) && node.children.length > 0)) gone.add(index);
  }
  const detach = (holder: Json, key: string) => {
    if (!Array.isArray(holder[key])) return;
    const kept = holder[key].filter((index) => !gone.has(index));
    if (kept.length > 0) holder[key] = kept;
    else delete holder[key];
  };
  for (const node of nodes) detach(node, "children");
  for (const scene of asList(json.scenes)) detach(scene, "nodes");

  const drawn = new Set<unknown>(nodes.map((node) => node.mesh));
  const meshes = asList(json.meshes);
  const removed = meshes.filter((_, index) => !drawn.has(index));
  const meshMap = keep(json, "meshes", (index) => drawn.has(index));
  for (const node of nodes) if (typeof node.mesh === "number") node.mesh = meshMap.get(node.mesh);

  const materialHolders = (list: readonly Json[]) => list.flatMap((mesh) => asList(mesh.primitives).flatMap((primitive) =>
    [primitive, ...asList(asRecord(asRecord(primitive.extensions).KHR_materials_variants).mappings)]));
  const materialsOf = (list: readonly Json[]) => new Set<unknown>(materialHolders(list).map((holder) => holder.material));
  const keptMeshes = asList(json.meshes);
  const unusedMaterials = without(materialsOf(removed), materialsOf(keptMeshes));
  const materials = asList(json.materials);
  const materialMap = keep(json, "materials", (index) => !unusedMaterials.has(index));
  for (const holder of materialHolders(keptMeshes)) {
    if (typeof holder.material === "number") holder.material = materialMap.get(holder.material);
  }
  if (unusedMaterials.size > 0) remapMaterialPointers(json, materialMap);

  const texturesOf = (list: readonly Json[]) => new Set<unknown>(list.flatMap(textureIndices));
  const unusedTextures = without(
    texturesOf(materials.filter((_, index) => unusedMaterials.has(index))),
    texturesOf(asList(json.materials)),
  );
  const textures = asList(json.textures);
  const textureMap = keep(json, "textures", (index) => !unusedTextures.has(index));
  for (const material of asList(json.materials)) remapMaterialTextureRefs(material, textureMap);

  const imagesOf = (list: readonly Json[]) => new Set<unknown>(list.flatMap((texture) => textureSourceHolders(texture).map((holder) => holder.source)));
  const unusedImages = without(
    imagesOf(textures.filter((_, index) => unusedTextures.has(index))),
    imagesOf(asList(json.textures)),
  );
  const imageMap = keep(json, "images", (index) => !unusedImages.has(index));
  for (const texture of asList(json.textures)) {
    for (const holder of textureSourceHolders(texture)) {
      if (typeof holder.source === "number") holder.source = imageMap.get(holder.source);
    }
  }
}

function without(all: ReadonlySet<unknown>, used: ReadonlySet<unknown>): Set<unknown> {
  return new Set([...all].filter((entry) => typeof entry === "number" && !used.has(entry)));
}

/** Filters `json[key]` by index and returns where each kept entry went. */
function keep(json: Json, key: string, kept: (index: number) => boolean): Map<number, number> {
  const entries: unknown[] = Array.isArray(json[key]) ? json[key] : [];
  const map = new Map<number, number>();
  const left = entries.filter((_, index) => {
    if (!kept(index)) return false;
    map.set(index, map.size);
    return true;
  });
  if (left.length > 0) json[key] = left;
  else delete json[key];
  return map;
}

/** Points KHR_animation_pointer channels at where their materials went, and drops those of a material that is gone. */
function remapMaterialPointers(json: Json, map: ReadonlyMap<number, number>): void {
  for (const animation of asList(json.animations)) {
    animation.channels = asList(animation.channels).filter((channel) => {
      const target = asRecord(asRecord(asRecord(channel.target).extensions).KHR_animation_pointer);
      const [, index, property] = /^\/materials\/(\d+)(\/.*)$/.exec(String(target.pointer)) ?? [];
      if (index === undefined) return true;
      const material = map.get(Number(index));
      if (material !== undefined) target.pointer = `/materials/${material}${property}`;
      return material !== undefined;
    });
  }
}

/** The texture indices a material reads (`baseColorTexture`, an extension's `clearcoatTexture`, ...). */
function textureIndices(value: unknown): number[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) => {
    if (key === "extras") return [];
    const index = asRecord(entry).index;
    return key.endsWith("Texture") && typeof index === "number" ? [index] : textureIndices(entry);
  });
}

/** The loader refuses a file that requires an extension it does not know, and nothing reads these after the import. */
function removePhysicsExtensions(json: Json): void {
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    if (!Array.isArray(json[key])) continue;
    const kept = json[key].filter((name) => !PHYSICS_EXTENSIONS.includes(name));
    if (kept.length > 0) json[key] = kept;
    else delete json[key];
  }
  for (const holder of [json, ...asList(json.nodes)]) {
    const extensions = asRecord(holder.extensions);
    delete extensions[RIGID_BODIES];
    delete extensions[IMPLICIT_SHAPES];
    if (holder.extensions && Object.keys(extensions).length === 0) delete holder.extensions;
  }
}
