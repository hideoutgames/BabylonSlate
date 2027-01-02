import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Material } from "@babylonjs/core/Materials/material";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  multiplyQuatsRaw,
  composeAffineTransform,
  decomposeAffineTransform,
  identitySerializedTransform,
  resolvePixelsPerUnit,
  multiplyAffineTransforms,
  type SerializedActor,
  type SerializedScene,
  type SerializedTransform,
  type Transform,
} from "@haptic/core";
import {
  colliderBakePart,
  mergeNavBakeMeshes,
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  NAV_2D_WALL_HEIGHT,
  staticBlockerBakeParts,
  xyBoundsFromActors,
  type NavBakeBounds,
  type NavBakeGeometry,
  type NavBakeMeshPart,
  type NavColliderShape,
  type NavMeshPlane,
  type XyChain,
} from "@haptic/navigation";
import {
  bakeColliderLocal,
  colliderAffectsNavigation,
  meshAffectsNavigation,
  parseColliderProperties,
  placedShape2DCollider,
  quatToPlanarAngle,
} from "@haptic/physics";
import {
  collision2DPhysicsGeometry,
  DEFAULT_SPRITE_PIXEL_SIZE,
  spriteCollision2DFrame,
  type Collision2DGeometry,
} from "@haptic/assets";
import { authoredComponentActorTransform } from "./authored-transform-matrices";
import { spritePayloadFor, type MeshAssetContext } from "./mesh-assets";
import type { EditorSceneSync } from "./editor-scene-sync";
import { visualMeshes } from "./visual-meshes";
import { isEditorCameraModel } from "./editor-camera-model";

export type NavBakeCollectExtras = {
  tilemapChains?: readonly XyChain[];
  /** Sprite payloads, so a Sprite Collision Collider bakes its Sprite's physics shapes. */
  spriteAssets?: Pick<MeshAssetContext, "spritePayloads" | "texturePixelSizes" | "textureBytes" | "pixelsPerUnit">;
  bakeBounds?: NavBakeBounds;
  /** Dynamic NavMesh Blockers count as well: for the preview of a Dynamic NavMesh. */
  everyBlocker?: boolean;
};

/**
 * Recast bake input for a NavMesh on `plane`, its own Plane setting: neither the
 * Scene's Viewport nor its Physics World decides it. X/Z uses the world meshes of
 * MeshComponents that affect navigation (`meshAffectsNavigation`: by default
 * those on actors that stay in place), the 3D shapes of Colliders set to Affects
 * Navigation Always, and static blockers. X/Y uses a walkable quad, the walls of
 * 2D Collider shapes and Tilemaps, and remapped blockers (engineplan §14.2).
 * Lights, cameras, and NavMesh proxies stay out.
 */
export function collectNavBakeGeometry(
  sync: Pick<EditorSceneSync, "meshForActor"> & Partial<Pick<EditorSceneSync, "meshForComponent">>,
  sceneData: SerializedScene,
  plane: NavMeshPlane,
  extras?: NavBakeCollectExtras,
): NavBakeGeometry {
  const parts: NavBakeMeshPart[] = [];
  const scratch = new Vector3();
  const bounds = extras?.bakeBounds;
  if (plane === "xy") {
    const walls: NavBakeMeshPart[] = [];
    const actorsById = new Map(sceneData.actors.map((actor) => [actor.id, actor]));
    for (const actor of sceneData.actors) {
      if (!actor.components.some((component) => component.classId === "ColliderComponent")) continue;
      const world = actorWorldPose(actor, actorsById);
      if (!world) continue;
      for (const part of collider2dParts(actor, world, extras?.spriteAssets, actorsById)) {
        if (bounds && !partIntersectsXyBounds(part, bounds)) continue;
        walls.push(part);
      }
    }
    if (extras?.tilemapChains && extras.tilemapChains.length > 0) {
      const chains = bounds
        ? extras.tilemapChains.filter((chain) =>
            xyChainIntersectsBounds(chain, bounds),
          )
        : extras.tilemapChains;
      if (chains.length > 0) walls.push(recastWallsFromXyChains(chains, NAV_2D_WALL_HEIGHT));
    }
    // The floor reaches past every wall, not only past the actor origins.
    const xy = xyBoundsFromActors(sceneData.actors, walls);
    const clipped = bounds ? intersectXyBounds(xy, bounds) : xy;
    if (clipped) parts.push(recastWalkableQuadFromXy(clipped));
    parts.push(...walls);
  } else {
    let actorsById: Map<string, SerializedActor> | undefined;
    // An actor parented to another sits under its mesh, and bakes, or not, for itself.
    const roots = new Set(sceneData.actors.map((actor) => sync.meshForActor(actor.id)));
    for (const actor of sceneData.actors) {
      const meshes = actor.components.filter((component) => component.classId === "MeshComponent");
      if (meshes.length === 0) continue;
      actorsById ??= new Map(sceneData.actors.map((entry) => [entry.id, entry]));
      const left = meshes.filter((component) => !meshAffectsNavigation(actor, component, actorsById));
      // Affects Navigation: a moving actor's Meshes (Auto) and Never Meshes carve nothing.
      if (left.length === meshes.length) continue;
      const root = sync.meshForActor(actor.id);
      if (!root) continue;
      const leftRoots = left.flatMap((component) => sync.meshForComponent?.(actor.id, component.id) ?? []);
      for (const mesh of bakeVisualMeshes(root, roots)) {
        if (leftRoots.some((leftRoot) => mesh === leftRoot || mesh.isDescendantOf(leftRoot))) continue;
        if (bounds && !meshAabbIntersects(mesh, bounds)) continue;
        const part = meshPart(mesh, scratch);
        if (part) parts.push(part);
      }
    }
    parts.push(...collider3dParts(sceneData.actors, bounds));
  }
  parts.push(...staticBlockerBakeParts(sceneData.actors, plane, bounds, extras?.everyBlocker ? "all" : "static"));
  return mergeNavBakeMeshes(parts);
}

/**
 * The meshes whose triangles bake: a root's drawn parts without those under another actor's root (`roots`), a pooled
 * primitive's instance among them (its source's).
 */
function bakeVisualMeshes(root: Mesh, roots: ReadonlySet<AbstractMesh | null>): Array<Mesh | InstancedMesh> {
  return visualMeshes(root, roots).filter((mesh): mesh is Mesh | InstancedMesh => {
    if (!(mesh instanceof Mesh) && !(mesh instanceof InstancedMesh)) return false;
    const meta = mesh.metadata as { editorPickProxy?: boolean } | null;
    return !meta?.editorPickProxy && !isEditorCameraModel(mesh);
  });
}

function runtimeTransform(transform: SerializedTransform): Transform {
  const [px, py, pz] = transform.position;
  const [rx, ry, rz, rw] = transform.rotation;
  const [sx, sy, sz] = transform.scale;
  return {
    position: { x: px, y: py, z: pz },
    rotation: { x: rx, y: ry, z: rz, w: rw },
    scale: { x: sx, y: sy, z: sz },
  };
}

/** World pose through the parent chain (`local × parentWorld`), as Play composes it; null on a cycle. */
function actorWorldPose(
  actor: SerializedActor,
  actorsById: ReadonlyMap<string, SerializedActor>,
): Transform | null {
  const local = runtimeTransform(actor.transform);
  if (!actor.parentId || !actorsById.has(actor.parentId)) return local;
  const matrix = composeAffineTransform(local);
  let reference = local.rotation;
  const signs = { ...local.scale };
  const visited = new Set([actor.id]);
  for (let parentId: string | null = actor.parentId; parentId;) {
    if (visited.has(parentId)) return null;
    visited.add(parentId);
    const parent = actorsById.get(parentId);
    if (!parent) break;
    const parentLocal = runtimeTransform(parent.transform);
    multiplyAffineTransforms(matrix, composeAffineTransform(parentLocal), matrix);
    reference = multiplyQuatsRaw(parentLocal.rotation, reference);
    signs.x *= parentLocal.scale.x;
    signs.y *= parentLocal.scale.y;
    signs.z *= parentLocal.scale.z;
    parentId = parent.parentId;
  }
  const world = runtimeTransform(identitySerializedTransform());
  decomposeAffineTransform(matrix, reference, world, signs);
  return world;
}

/**
 * An actor's 2D colliders placed as the 2D physics world places them: actor ×
 * component scale (its parent components' included) baked into the shape, the component offset turned by the
 * actor's planar angle. Only Colliders that affect navigation bake
 * (`colliderAffectsNavigation`: by default those that stay in place), and one
 * physics rejects bakes nothing. A Sprite Collision Collider bakes the physics
 * shapes of its actor's Sprite image (`spriteColliderShapes`), or nothing when
 * the Sprite is not loaded.
 */
function collider2dParts(
  actor: SerializedActor,
  world: Transform,
  spriteAssets?: Pick<MeshAssetContext, "spritePayloads" | "texturePixelSizes" | "textureBytes" | "pixelsPerUnit">,
  actorsById?: ReadonlyMap<string, SerializedActor>,
): NavBakeMeshPart[] {
  const parts: NavBakeMeshPart[] = [];
  const bodyAngle = quatToPlanarAngle(world.rotation);
  const cos = Math.cos(bodyAngle);
  const sin = Math.sin(bodyAngle);
  for (const component of actor.components) {
    if (component.classId !== "ColliderComponent") continue;
    // Only Colliders that stay in place wall the bake (Affects Navigation).
    if (!colliderAffectsNavigation(actor, component, actorsById, "2d")) continue;
    let baked: Array<ReturnType<typeof bakeColliderLocal>>;
    try {
      const { shape } = parseColliderProperties({ shape: component.properties.shape }, "2d");
      const local = runtimeTransform(authoredComponentActorTransform(actor, component));
      baked = shape.kind === "sprite"
        ? spriteColliderShapes(actor, spriteAssets).map((placed) => {
          const attached = placedShape2DCollider(placed, local);
          return bakeColliderLocal(attached.shape, attached.local, world.scale);
        })
        : [bakeColliderLocal(shape, local, world.scale)];
    } catch {
      continue;
    }
    for (const part of baked) {
      const offset = part.translation;
      parts.push(...recastMeshesFromCollider2d(
        {
          x: world.position.x + offset.x * cos - offset.y * sin,
          y: world.position.y + offset.x * sin + offset.y * cos,
          angle: bodyAngle + quatToPlanarAngle(part.rotation),
        },
        part.shape as unknown as Record<string, unknown>,
      ));
    }
  }
  return parts;
}

/**
 * The shapes of the 3D Colliders that affect navigation (`colliderAffectsNavigation`: only Always, moving or not; Auto
 * leaves the bake to Mesh geometry), placed by component and actor transform as solids (`colliderBakePart`). A shape
 * physics rejects bakes nothing.
 */
function collider3dParts(actors: readonly SerializedActor[], bounds: NavBakeBounds | undefined): NavBakeMeshPart[] {
  const parts: NavBakeMeshPart[] = [];
  let actorsById: Map<string, SerializedActor> | undefined;
  for (const actor of actors) {
    for (const component of actor.components) {
      if (component.classId !== "ColliderComponent") continue;
      if (!colliderAffectsNavigation(actor, component, undefined, "3d")) continue;
      let shape: NavColliderShape;
      try {
        shape = parseColliderProperties({ shape: component.properties.shape }, "3d").shape as NavColliderShape;
      } catch {
        continue;
      }
      actorsById ??= new Map(actors.map((entry) => [entry.id, entry]));
      const part = colliderBakePart(actor, authoredComponentActorTransform(actor, component), shape, actorsById, bounds);
      if (part) parts.push(part);
    }
  }
  return parts;
}

/** Whether a Recast-space part's world XY extent meets the bake bounds. */
function partIntersectsXyBounds(part: NavBakeMeshPart, bounds: NavBakeBounds): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 2 < part.positions.length; i += 3) {
    // Recast (x, _, z) is world (x, z).
    const x = Number(part.positions[i]);
    const y = Number(part.positions[i + 2]);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return (
    minX <= Math.max(bounds.min.x, bounds.max.x) &&
    maxX >= Math.min(bounds.min.x, bounds.max.x) &&
    minY <= Math.max(bounds.min.y, bounds.max.y) &&
    maxY >= Math.min(bounds.min.y, bounds.max.y)
  );
}

function xyChainIntersectsBounds(
  chain: XyChain,
  bounds: NavBakeBounds,
): boolean {
  if (chain.points.length === 0) return false;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of chain.points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const boxMinX = Math.min(bounds.min.x, bounds.max.x);
  const boxMaxX = Math.max(bounds.min.x, bounds.max.x);
  const boxMinY = Math.min(bounds.min.y, bounds.max.y);
  const boxMaxY = Math.max(bounds.min.y, bounds.max.y);
  return minX <= boxMaxX && maxX >= boxMinX && minY <= boxMaxY && maxY >= boxMinY;
}

function intersectXyBounds(
  xy: { minX: number; minY: number; maxX: number; maxY: number },
  bounds: NavBakeBounds,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const minX = Math.max(xy.minX, Math.min(bounds.min.x, bounds.max.x));
  const minY = Math.max(xy.minY, Math.min(bounds.min.y, bounds.max.y));
  const maxX = Math.min(xy.maxX, Math.max(bounds.min.x, bounds.max.x));
  const maxY = Math.min(xy.maxY, Math.max(bounds.min.y, bounds.max.y));
  if (minX > maxX || minY > maxY) return null;
  return { minX, minY, maxX, maxY };
}

function meshAabbIntersects(
  mesh: Mesh | InstancedMesh,
  bounds: NavBakeBounds,
): boolean {
  mesh.computeWorldMatrix(true);
  mesh.refreshBoundingInfo();
  const box = mesh.getBoundingInfo().boundingBox;
  const min = box.minimumWorld;
  const max = box.maximumWorld;
  return (
    min.x <= Math.max(bounds.min.x, bounds.max.x) &&
    max.x >= Math.min(bounds.min.x, bounds.max.x) &&
    min.y <= Math.max(bounds.min.y, bounds.max.y) &&
    max.y >= Math.min(bounds.min.y, bounds.max.y) &&
    min.z <= Math.max(bounds.min.z, bounds.max.z) &&
    max.z >= Math.min(bounds.min.z, bounds.max.z)
  );
}

function meshPart(
  mesh: Mesh | InstancedMesh,
  scratch: Vector3,
): {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  transform: (x: number, y: number, z: number) => {
    x: number;
    y: number;
    z: number;
  };
} | null {
  mesh.computeWorldMatrix(true);
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices || positions.length < 9 || indices.length < 3) {
    return null;
  }
  const world = mesh.getWorldMatrix();
  return {
    positions,
    indices: windsForRecast(mesh) ? indices : reversedTriangles(indices),
    transform: (x, y, z) => {
      scratch.set(x, y, z);
      Vector3.TransformCoordinatesToRef(scratch, world, scratch);
      return { x: scratch.x, y: scratch.y, z: scratch.z };
    },
  };
}

/**
 * Whether a mesh's outward triangles already wind as Recast wants once placed: its `sideOrientation` (glTF parts wind
 * the other way, under the loader's mirrored root), turned over by each mirroring (negative scale) above it.
 */
function windsForRecast(mesh: Mesh | InstancedMesh): boolean {
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  return (source.sideOrientation === Material.ClockWiseSideOrientation) !== (mesh.getWorldMatrix().determinant() < 0);
}

/** Babylon is left-handed; Recast wants CCW triangles with +Y normals. */
function reversedTriangles(indices: ArrayLike<number>): number[] {
  const out: number[] = [];
  const count = Math.floor(indices.length / 3) * 3;
  for (let i = 0; i < count; i += 3) {
    out.push(Number(indices[i]), Number(indices[i + 2]), Number(indices[i + 1]));
  }
  return out;
}

/**
 * The physics shapes a Sprite Collision Collider takes from its actor's Sprite image, in the Sprite's frame
 * (pivot on the origin): what Play builds for the Sprite with no clip playing. Without the Sprite's payload there are no
 * shapes: an unresolved Sprite walls nothing.
 */
export function spriteColliderShapes(
  actor: SerializedActor,
  assets: Pick<MeshAssetContext, "spritePayloads" | "texturePixelSizes" | "textureBytes" | "pixelsPerUnit"> | undefined,
): Collision2DGeometry[] {
  const sprite = actor.components.find((component) => component.classId === "SpriteComponent");
  const guid = typeof sprite?.properties.assetGuid === "string" ? sprite.properties.assetGuid : "";
  const payload = spritePayloadFor(assets, guid);
  if (!payload) return [];
  const ppu = resolvePixelsPerUnit(payload.pixelsPerUnit > 0 ? payload.pixelsPerUnit : assets?.pixelsPerUnit);
  const frame = spriteCollision2DFrame({
    pivot: payload.pivot,
    pixelWidth: payload.width ?? DEFAULT_SPRITE_PIXEL_SIZE,
    pixelHeight: payload.height ?? DEFAULT_SPRITE_PIXEL_SIZE,
    pixelsPerUnit: ppu,
  });
  return collision2DPhysicsGeometry(payload.collision, frame);
}
