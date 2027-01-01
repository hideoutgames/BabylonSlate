import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  convexHullMesh,
  extractGltfCollisionMesh,
  normalizeModelImportScale,
  collision2DPhysicsGeometry,
  resolveMeshCollisions,
  spriteCollision2DFrame,
  DEFAULT_SPRITE_PIXEL_SIZE,
  tilemapPhysicsShapes,
  type Collision2DGeometry,
} from "@haptic/assets";
import {
  identitySerializedTransform,
  landscapeHeightField,
  springArmChildOffset,
  type SerializedScene,
  type SerializedTransform,
  DEFAULT_EDITOR_DROP_DISTANCE,
  VOLUME_UNIT_SIZE,
} from "@haptic/core";
import {
  colliderAffectsNavigation,
  foldHeightFieldMirror,
  otherWorldShape,
  parseColliderProperties,
  placedShape2DCollider,
  scaleColliderShape,
  type ColliderShape,
  type HeightFieldColliderShape,
} from "@haptic/physics";
import { spritePayloadFor, spritePixelsPerUnit, type MeshAssetContext } from "./mesh-assets";

const EPS = 1e-8;
const IDENTITY_LOCAL = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
export type DropBounds = { min: Vector3; max: Vector3 };
type TriangleShape = {
  kind: "mesh";
  vertices: Vector3[];
  indices: ArrayLike<number>;
  convex: boolean;
};
type QueryShape =
  Exclude<ColliderShape, { kind: "convex" | "mesh" }> | TriangleShape;
type DropSurface = {
  actorId: string;
  shape: QueryShape;
  world: Matrix;
  inverse: Matrix;
};

type ColliderPose = { position: Vector3; rotation: Quaternion; scale: Vector3 };

function composePose(
  local: SerializedTransform,
  parent?: ColliderPose,
): ColliderPose {
  const position = new Vector3(...local.position);
  const rotation = new Quaternion(...local.rotation);
  const scale = new Vector3(...local.scale);
  if (!parent) return { position, rotation, scale };
  position.multiplyInPlace(parent.scale);
  position.rotateByQuaternionToRef(parent.rotation, position);
  position.addInPlace(parent.position);
  return {
    position,
    rotation: parent.rotation.multiply(rotation),
    scale: scale.multiply(parent.scale),
  };
}

/** Build once per Drop request; optional collision debug meshes are irrelevant. */
export function collisionSurfaces(
  sceneData: SerializedScene,
  assets?: MeshAssetContext,
): DropSurface[] {
  const surfaces: DropSurface[] = [];
  const worldKind = sceneData.settings.physicsWorld;
  const complexMeshes = new Map<
    string,
    ReturnType<typeof extractGltfCollisionMesh>
  >();
  const actors = new Map(sceneData.actors.map((actor) => [actor.id, actor]));
  const actorPoses = new Map<string, ColliderPose>();
  const resolvingActors = new Set<string>();
  const actorPoseFor = (id: string): ColliderPose => {
    const known = actorPoses.get(id);
    if (known) return known;
    const actor = actors.get(id);
    if (!actor || resolvingActors.has(id))
      return composePose(identitySerializedTransform());
    resolvingActors.add(id);
    const pose = composePose(
      actor.transform,
      actor.parentId ? actorPoseFor(actor.parentId) : undefined,
    );
    resolvingActors.delete(id);
    actorPoses.set(id, pose);
    return pose;
  };
  const add = (
    actorId: string,
    shape: ColliderShape,
    { scale, rotation, position }: ColliderPose,
  ) => {
    if (
      ![scale.x, scale.y, scale.z].every(
        (value) => Number.isFinite(value) && value !== 0,
      )
    )
      return;
    // A heightfield mirrored on one of X and Z is posed as physics poses it, so Drop meets the triangles drawn.
    const folded = shape.kind === "heightfield"
      ? foldHeightFieldMirror({ x: scale.x, y: scale.y, z: scale.z }, { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
      : null;
    // Physics bakes dimensions (sphere=max axis, capsule/cylinder=max XZ),
    // rather than allowing inverse TRS to turn round shapes into ellipsoids.
    const baked = scaleColliderShape(shape, folded?.scale ?? scale);
    const turn = folded?.rotation;
    const pose = Matrix.Compose(Vector3.One(), turn ? new Quaternion(turn.x, turn.y, turn.z, turn.w) : rotation, position);
    const triangles =
      baked.kind === "convex"
        ? convexHullMesh(baked.points)
        : baked.kind === "mesh"
          ? {
              vertices: Array.from({ length: baked.positions.length / 3 }, (_, i) => ({
                x: baked.positions[i * 3]!,
                y: baked.positions[i * 3 + 1]!,
                z: baked.positions[i * 3 + 2]!,
              })),
              indices: baked.indices,
            }
          : null;
    const prepared: QueryShape = triangles
      ? {
          kind: "mesh",
          vertices: triangles.vertices.map((v) => new Vector3(v.x, v.y, v.z)),
          indices: triangles.indices,
          convex: baked.kind === "convex",
        }
      : (baked as QueryShape);
    surfaces.push({
      actorId,
      shape: prepared,
      world: pose,
      inverse: Matrix.Invert(pose),
    });
  };
  const actorsById = new Map(sceneData.actors.map((entry) => [entry.id, entry]));
  for (const actor of sceneData.actors) {
    const actorWorld = actorPoseFor(actor.id);
    const spriteComponent = actor.components.find(
      (component) => component.classId === "SpriteComponent",
    );
    const spriteGuid = spriteComponent?.properties.assetGuid;
    const sprite =
      spritePayloadFor(assets, spriteGuid);
    // A Sprite Collision Collider stands on the Sprite image's physics shapes, as Play builds them.
    const spriteShapes =
      worldKind === "2d" && sprite
        ? collision2DPhysicsGeometry(sprite.collision, spriteCollision2DFrame({
            pivot: sprite.pivot,
            pixelWidth: sprite.width ?? DEFAULT_SPRITE_PIXEL_SIZE,
            pixelHeight: sprite.height ?? DEFAULT_SPRITE_PIXEL_SIZE,
            pixelsPerUnit: spritePixelsPerUnit(sprite.pixelsPerUnit, assets),
          }))
        : [];
    /** A placed 2D shape on `world`: a circle's centre moves its pose. */
    const addPlaced = (geometry: Collision2DGeometry, world: ColliderPose) => {
      const { shape, local } = placedShape2DCollider(geometry, IDENTITY_LOCAL);
      add(actor.id, shape, shape.kind === "circle"
        ? composePose({ ...identitySerializedTransform(), position: [local.position.x, local.position.y, 0] }, world)
        : world);
    };
    const components = new Map(
      actor.components.map((component) => [component.id, component]),
    );
    const componentWorlds = new Map<string, ColliderPose>();
    const visiting = new Set<string>();
    const componentWorldFor = (id: string): ColliderPose => {
      const known = componentWorlds.get(id);
      if (known) return known;
      const component = components.get(id);
      if (!component || visiting.has(id)) return actorWorld;
      visiting.add(id);
      const parent = component.parentId
        ? attachWorldFor(component.parentId)
        : actorWorld;
      const world = composePose(
        component.transform ?? identitySerializedTransform(),
        parent,
      );
      visiting.delete(id);
      componentWorlds.set(id, world);
      return world;
    };
    const attachWorldFor = (id: string): ColliderPose => {
      const world = componentWorldFor(id);
      const parent = components.get(id);
      const offset = parent ? springArmChildOffset(parent) : null;
      return offset
        ? composePose({ ...identitySerializedTransform(), position: offset }, world)
        : world;
    };
    for (const component of actor.components) {
      const world = componentWorldFor(component.id);
      const properties = component.properties;
      if (component.classId === "ColliderComponent") {
        // It does nothing in Play either.
        if (otherWorldShape(properties.shape, worldKind)) continue;
        const collider = parseColliderProperties(properties, worldKind);
        if (collider.isTrigger) continue;
        // In 2D, Drop stands on what walls the nav bake: Colliders that stay in place (Affects Navigation).
        if (worldKind === "2d" && !colliderAffectsNavigation(actor, component, actorsById)) continue;
        if (collider.shape.kind === "sprite") for (const geometry of spriteShapes) addPlaced(geometry, world);
        else add(actor.id, collider.shape, world);
      } else if (component.classId === "LandscapeComponent" && worldKind === "3d") {
        const shape = landscapeHeightField(properties);
        if (shape) add(actor.id, shape, world);
      } else if (component.classId === "BlockingVolumeComponent") {
        add(
          actor.id,
          worldKind === "2d"
            ? { kind: "box2d", halfExtents: { x: VOLUME_UNIT_SIZE / 2, y: VOLUME_UNIT_SIZE / 2 } }
            : { kind: "box", halfExtents: { x: VOLUME_UNIT_SIZE / 2, y: VOLUME_UNIT_SIZE / 2, z: VOLUME_UNIT_SIZE / 2 } },
          world,
        );
      } else if (
        component.classId === "MeshComponent" &&
        worldKind === "3d" &&
        properties.meshKind !== "pivot"
      ) {
        const guid =
          typeof properties.assetGuid === "string"
            ? properties.assetGuid.trim()
            : "";
        const modelPayload = assets?.modelPayloads?.get(guid);
        if (
          properties.collisionMode === "complex" &&
          guid &&
          !complexMeshes.has(guid)
        ) {
          const bytes = assets?.modelBytes?.get(guid);
          complexMeshes.set(
            guid,
            bytes
              ? extractGltfCollisionMesh(bytes, normalizeModelImportScale(modelPayload?.importScale))
              : null,
          );
        }
        for (const collision of resolveMeshCollisions(properties, {
          modelPayload,
          complexMesh: complexMeshes.get(guid),
        })) {
          // Match runtime composeMeshColliderLocal before actor scale baking:
          // a rotated component's collider offset stays in component local space.
          const local = composePose(
            collision,
            composePose(component.transform ?? identitySerializedTransform()),
          );
          const parent = component.parentId
            ? attachWorldFor(component.parentId)
            : actorWorld;
          add(
            actor.id,
            collision.shape as ColliderShape,
            composePose(
              {
                position: [
                  local.position.x,
                  local.position.y,
                  local.position.z,
                ],
                rotation: [
                  local.rotation.x,
                  local.rotation.y,
                  local.rotation.z,
                  local.rotation.w,
                ],
                scale: [local.scale.x, local.scale.y, local.scale.z],
              },
              parent,
            ),
          );
        }
      } else if (
        worldKind === "2d" &&
        component.classId === "TilemapComponent"
      ) {
        const guid =
          typeof properties.assetGuid === "string" ? properties.assetGuid : "";
        const map = assets?.tilemaps?.get(guid);
        if (map && assets?.tilesets) {
          const ppu = spritePixelsPerUnit(undefined, assets);
          for (const { geometry } of tilemapPhysicsShapes(
            map,
            assets.tilesets,
            map.tileWidth / ppu,
            map.tileHeight / ppu,
          ))
            addPlaced(geometry, world);
        }
      }
    }
  }
  return surfaces;
}

export function collisionBounds(
  surfaces: readonly DropSurface[],
): DropBounds | null {
  let bounds: DropBounds | null = null;
  for (const surface of surfaces) {
    const shape = surface.shape;
    let points: Vector3[];
    if (shape.kind === "mesh") points = shape.vertices;
    else if (shape.kind === "heightfield") {
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < shape.heights.length; i++) {
        const y = shape.heights[i]!;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minY)) continue;
      const hx = shape.width * 0.5;
      const hz = shape.depth * 0.5;
      points = [-hx, hx].flatMap((px) =>
        [minY, maxY].flatMap((py) => [-hz, hz].map((pz) => new Vector3(px, py, pz))),
      );
    } else if (shape.kind === "polygon" || shape.kind === "chain")
      points = shape.points.map((p) => new Vector3(p.x, p.y, 0));
    else {
      let x: number, y: number, z: number;
      if (shape.kind === "box" || shape.kind === "box2d") {
        x = shape.halfExtents.x;
        y = shape.halfExtents.y;
        z = shape.kind === "box" ? shape.halfExtents.z : 0;
      } else {
        x = shape.radius;
        y =
          shape.kind === "capsule" || shape.kind === "capsule2d"
            ? shape.halfHeight + shape.radius
            : shape.kind === "cylinder"
              ? shape.height / 2
              : shape.radius;
        z = shape.kind === "circle" || shape.kind === "capsule2d" ? 0 : x;
      }
      points = [-x, x].flatMap((px) =>
        [-y, y].flatMap((py) => [-z, z].map((pz) => new Vector3(px, py, pz))),
      );
    }
    for (const point of points) {
      const transformed = Vector3.TransformCoordinates(point, surface.world);
      if (!bounds)
        bounds = { min: transformed.clone(), max: transformed.clone() };
      else Vector3.CheckExtends(transformed, bounds.min, bounds.max);
    }
  }
  return bounds;
}

export function surfaceHit(
  surface: DropSurface,
  worldOrigin: Vector3,
): number | null {
  const origin = Vector3.TransformCoordinates(worldOrigin, surface.inverse);
  // Unnormalized local direction preserves the world-distance parameter t.
  const direction = Vector3.TransformNormal(Vector3.Down(), surface.inverse);
  return shapeHit(surface.shape, origin, direction);
}

function nearest(values: readonly number[]): number | null {
  let best = Infinity;
  for (const value of values) if (value >= -EPS && value < best) best = value;
  return Number.isFinite(best) ? Math.max(0, best) : null;
}

function quadratic(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < EPS) return Math.abs(b) < EPS ? [] : [-c / b];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
}

function sphereHits(
  origin: Vector3,
  direction: Vector3,
  radius: number,
  y = 0,
  twoD = false,
): number[] {
  const o = origin.subtract(new Vector3(0, y, 0));
  const d = direction.clone();
  if (twoD) {
    o.z = 0;
    d.z = 0;
  }
  if (o.lengthSquared() <= radius * radius) return [0];
  return quadratic(
    d.lengthSquared(),
    2 * Vector3.Dot(o, d),
    o.lengthSquared() - radius * radius,
  );
}

function boxHit(
  origin: Vector3,
  direction: Vector3,
  extents: { x: number; y: number; z?: number },
): number | null {
  let enter = -Infinity,
    leave = Infinity;
  const axes =
    extents.z === undefined
      ? (["x", "y"] as const)
      : (["x", "y", "z"] as const);
  for (const axis of axes) {
    const size = Math.abs(extents[axis]!);
    if (Math.abs(direction[axis]) < EPS) {
      if (Math.abs(origin[axis]) > size) return null;
      continue;
    }
    const a = (-size - origin[axis]) / direction[axis];
    const b = (size - origin[axis]) / direction[axis];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return null;
  }
  return leave < -EPS ? null : Math.max(0, enter);
}

function cylinderHits(
  origin: Vector3,
  direction: Vector3,
  radius: number,
  halfHeight: number,
): number[] {
  if (
    origin.x ** 2 + origin.z ** 2 <= radius ** 2 &&
    Math.abs(origin.y) <= halfHeight
  )
    return [0];
  const values = quadratic(
    direction.x ** 2 + direction.z ** 2,
    2 * (origin.x * direction.x + origin.z * direction.z),
    origin.x ** 2 + origin.z ** 2 - radius ** 2,
  ).filter((t) => Math.abs(origin.y + direction.y * t) <= halfHeight);
  if (Math.abs(direction.y) > EPS) {
    for (const y of [-halfHeight, halfHeight]) {
      const t = (y - origin.y) / direction.y;
      if (
        (origin.x + direction.x * t) ** 2 + (origin.z + direction.z * t) ** 2 <=
        radius ** 2 + EPS
      )
        values.push(t);
    }
  }
  return values;
}

function shapeHit(
  shape: QueryShape,
  origin: Vector3,
  direction: Vector3,
): number | null {
  switch (shape.kind) {
    case "box":
    case "box2d":
      return boxHit(origin, direction, shape.halfExtents);
    case "sphere":
    case "circle":
      return nearest(
        sphereHits(origin, direction, shape.radius, 0, shape.kind === "circle"),
      );
    case "cylinder":
      return nearest(
        cylinderHits(origin, direction, shape.radius, shape.height / 2),
      );
    case "capsule":
      return nearest([
        ...cylinderHits(origin, direction, shape.radius, shape.halfHeight),
        ...sphereHits(origin, direction, shape.radius, shape.halfHeight),
        ...sphereHits(origin, direction, shape.radius, -shape.halfHeight),
      ]);
    case "capsule2d": {
      const center = boxHit(origin, direction, {
        x: shape.radius,
        y: shape.halfHeight,
      });
      return nearest([
        ...(center === null ? [] : [center]),
        ...sphereHits(origin, direction, shape.radius, shape.halfHeight, true),
        ...sphereHits(origin, direction, shape.radius, -shape.halfHeight, true),
      ]);
    }
    case "heightfield":
      return heightFieldHit(shape, origin, direction);
    case "mesh": {
      if (shape.convex && shape.indices.length > 0) {
        let inside = true;
        for (let index = 0; index + 2 < shape.indices.length; index += 3) {
          const a = shape.vertices[shape.indices[index]!]!,
            b = shape.vertices[shape.indices[index + 1]!]!,
            c = shape.vertices[shape.indices[index + 2]!]!;
          if (
            Vector3.Dot(
              Vector3.Cross(b.subtract(a), c.subtract(a)),
              origin.subtract(a),
            ) > EPS
          ) {
            inside = false;
            break;
          }
        }
        if (inside) return 0;
      }
      const ray = new Ray(origin, direction, DEFAULT_EDITOR_DROP_DISTANCE);
      let closest: number | null = null;
      for (let index = 0; index + 2 < shape.indices.length; index += 3) {
        const a = shape.vertices[shape.indices[index]!],
          b = shape.vertices[shape.indices[index + 1]!],
          c = shape.vertices[shape.indices[index + 2]!];
        if (!a || !b || !c) continue;
        const hit = ray.intersectsTriangle(a, b, c);
        if (
          hit &&
          hit.distance >= -EPS &&
          (closest === null || hit.distance < closest)
        )
          closest = Math.max(0, hit.distance);
      }
      return closest;
    }
    case "polygon":
    case "chain": {
      if (shape.kind === "polygon") {
        let inside = false;
        for (
          let index = 0, previous = shape.points.length - 1;
          index < shape.points.length;
          previous = index++
        ) {
          const a = shape.points[index]!,
            b = shape.points[previous]!;
          if (
            a.y > origin.y !== b.y > origin.y &&
            origin.x < ((b.x - a.x) * (origin.y - a.y)) / (b.y - a.y) + a.x
          )
            inside = !inside;
        }
        if (inside) return 0;
      }
      const values: number[] = [];
      const count =
        shape.kind === "polygon" || shape.loop
          ? shape.points.length
          : shape.points.length - 1;
      for (let index = 0; index < count; index++) {
        const a = shape.points[index]!,
          b = shape.points[(index + 1) % shape.points.length]!;
        const sx = b.x - a.x,
          sy = b.y - a.y;
        const determinant = direction.x * sy - direction.y * sx;
        if (Math.abs(determinant) < EPS) continue;
        const qx = a.x - origin.x,
          qy = a.y - origin.y;
        const t = (qx * sy - qy * sx) / determinant;
        const u = (qx * direction.y - qy * direction.x) / determinant;
        if (u >= -EPS && u <= 1 + EPS) values.push(t);
      }
      return nearest(values);
    }
  }
}

function heightFieldHit(
  shape: HeightFieldColliderShape,
  origin: Vector3,
  direction: Vector3,
): number | null {
  const { numXSamples, numZSamples, width, depth, heights } = shape;
  const cellsX = numXSamples - 1;
  const cellsZ = numZSamples - 1;
  const hx = width * 0.5;
  const hz = depth * 0.5;
  const stepX = width / cellsX;
  const stepZ = depth / cellsZ;

  // Fast O(1) vertical drop when the landscape is horizontal.
  if (Math.abs(direction.x) < EPS && Math.abs(direction.z) < EPS) {
    if (
      Math.abs(direction.y) < EPS ||
      origin.x < -hx - EPS ||
      origin.x > hx + EPS ||
      origin.z < -hz - EPS ||
      origin.z > hz + EPS
    ) {
      return null;
    }
    const fx = (origin.x + hx) / stepX;
    const fz = (origin.z + hz) / stepZ;
    const ix = Math.min(cellsX - 1, Math.max(0, Math.floor(fx)));
    const iz = Math.min(cellsZ - 1, Math.max(0, Math.floor(fz)));
    const u = Math.min(1, Math.max(0, fx - ix));
    const v = Math.min(1, Math.max(0, fz - iz));
    const a = iz * numXSamples + ix;
    const b = a + numXSamples;
    const h00 = heights[a]!;
    const h10 = heights[a + 1]!;
    const h01 = heights[b]!;
    const h11 = heights[b + 1]!;
    // Diagonal split (1,0)-(0,1): u + v <= 1 uses (h00, h10, h01), else (h10, h11, h01).
    const surfaceY =
      u + v <= 1
        ? h00 + u * (h10 - h00) + v * (h01 - h00)
        : h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
    const t = (surfaceY - origin.y) / direction.y;
    return t >= -EPS ? Math.max(0, t) : null;
  }

  // General case (tilted/rotated landscape): clip [0, DEFAULT_EDITOR_DROP_DISTANCE] to X/Z footprint and traverse cells via 2D DDA.
  let tMin = 0;
  let tMax = DEFAULT_EDITOR_DROP_DISTANCE;
  if (Math.abs(direction.x) < EPS) {
    if (origin.x < -hx || origin.x > hx) return null;
  } else {
    let t1 = (-hx - origin.x) / direction.x;
    let t2 = (hx - origin.x) / direction.x;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (Math.abs(direction.z) < EPS) {
    if (origin.z < -hz || origin.z > hz) return null;
  } else {
    let t1 = (-hz - origin.z) / direction.z;
    let t2 = (hz - origin.z) / direction.z;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  const entryX = origin.x + direction.x * tMin;
  const entryZ = origin.z + direction.z * tMin;
  let ix = Math.min(cellsX - 1, Math.max(0, Math.floor((entryX + hx) / stepX)));
  let iz = Math.min(cellsZ - 1, Math.max(0, Math.floor((entryZ + hz) / stepZ)));

  const exitX = origin.x + direction.x * tMax;
  const exitZ = origin.z + direction.z * tMax;
  const endIx = Math.min(cellsX - 1, Math.max(0, Math.floor((exitX + hx) / stepX)));
  const endIz = Math.min(cellsZ - 1, Math.max(0, Math.floor((exitZ + hz) / stepZ)));

  const dirIx = direction.x > 0 ? 1 : direction.x < 0 ? -1 : 0;
  const dirIz = direction.z > 0 ? 1 : direction.z < 0 ? -1 : 0;
  const tDeltaX = dirIx !== 0 ? Math.abs(stepX / direction.x) : Infinity;
  const tDeltaZ = dirIz !== 0 ? Math.abs(stepZ / direction.z) : Infinity;
  let tNextX = dirIx > 0
    ? (-hx + (ix + 1) * stepX - origin.x) / direction.x
    : dirIx < 0
      ? (-hx + ix * stepX - origin.x) / direction.x
      : Infinity;
  let tNextZ = dirIz > 0
    ? (-hz + (iz + 1) * stepZ - origin.z) / direction.z
    : dirIz < 0
      ? (-hz + iz * stepZ - origin.z) / direction.z
      : Infinity;

  const ray = new Ray(origin, direction, DEFAULT_EDITOR_DROP_DISTANCE);
  const v00 = new Vector3();
  const v10 = new Vector3();
  const v01 = new Vector3();
  const v11 = new Vector3();
  let closest: number | null = null;
  const maxSteps = cellsX + cellsZ + 4;
  for (let step = 0; step < maxSteps; step++) {
    const x0 = -hx + ix * stepX;
    const x1 = x0 + stepX;
    const z0 = -hz + iz * stepZ;
    const z1 = z0 + stepZ;
    const a = iz * numXSamples + ix;
    const b = a + numXSamples;
    v00.set(x0, heights[a]!, z0);
    v10.set(x1, heights[a + 1]!, z0);
    v01.set(x0, heights[b]!, z1);
    v11.set(x1, heights[b + 1]!, z1);

    const h1 = ray.intersectsTriangle(v00, v10, v01);
    if (h1 && h1.distance >= -EPS && (closest === null || h1.distance < closest)) {
      closest = Math.max(0, h1.distance);
    }
    const h2 = ray.intersectsTriangle(v10, v11, v01);
    if (h2 && h2.distance >= -EPS && (closest === null || h2.distance < closest)) {
      closest = Math.max(0, h2.distance);
    }
    if (ix === endIx && iz === endIz) break;
    const nextT = Math.min(tNextX, tNextZ);
    if (closest !== null && closest <= nextT + EPS) break;
    if (tNextX < tNextZ) {
      ix += dirIx;
      tNextX += tDeltaX;
    } else {
      iz += dirIz;
      tNextZ += tDeltaZ;
    }
    if (ix < 0 || ix >= cellsX || iz < 0 || iz >= cellsZ) break;
  }
  return closest;
}
