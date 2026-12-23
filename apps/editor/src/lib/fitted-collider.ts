import { identitySerializedTransform, PRIMITIVE_MESH_DIMENSIONS as P, type SerializedComponent, type SerializedTransform } from "@haptic/core";
import type { ColliderShape } from "@haptic/physics";
import { authoredComponentRelativeTransform } from "@haptic/render";

type HalfSize = { x: number; y: number; z: number };

/** Thin axis for flat primitives, so a box collider still has volume. */
const FLAT_HALF_THICKNESS = P.flatHalfThickness;
const HALF = P.size / 2;

/**
 * Local half size of the built-in primitive meshes (`createPrimitiveMesh`, `PRIMITIVE_MESH_DIMENSIONS`).
 * Model, sprite and tilemap visuals have no synchronous size here.
 */
function primitiveHalfSize(meshKind: unknown): HalfSize | null {
  switch (meshKind) {
    case "sphere":
    case "box":
    case undefined:
    case null:
      return { x: HALF, y: HALF, z: HALF };
    case "cylinder":
      return { x: P.cylinderDiameter / 2, y: HALF, z: P.cylinderDiameter / 2 };
    case "plane":
    case "quad":
      return { x: HALF, y: HALF, z: FLAT_HALF_THICKNESS };
    case "ground":
      return { x: P.groundSize / 2, y: FLAT_HALF_THICKNESS, z: P.groundSize / 2 };
    default:
      return null;
  }
}

/** The primitive Mesh a collider is fitted to: the actor's first Mesh without a Model. */
function primitiveMesh(components: readonly SerializedComponent[]): SerializedComponent | undefined {
  return components.find(
    (component) =>
      component.classId === "MeshComponent" &&
      !(typeof component.properties.assetGuid === "string" && component.properties.assetGuid),
  );
}

/**
 * Where a new collider under `parentId` sits on the Mesh `fittedColliderShape` measures: its place and rotation (a
 * primitive's bounds are centred on its origin), at scale 1 because the shape holds the Mesh's scale. The parent's
 * origin when there is no such Mesh.
 */
export function fittedColliderTransform(components: readonly SerializedComponent[], parentId: string | null): SerializedTransform {
  const mesh = primitiveMesh(components);
  const pose = mesh && primitiveHalfSize(mesh.properties.meshKind)
    ? authoredComponentRelativeTransform({ components: [...components] }, mesh, parentId) : null;
  return pose ? { ...pose, scale: [1, 1, 1] } : identitySerializedTransform();
}

function meshHalfSize(components: readonly SerializedComponent[]): HalfSize | null {
  const mesh = primitiveMesh(components);
  if (!mesh) return null;
  const half = primitiveHalfSize(mesh.properties.meshKind);
  if (!half) return null;
  const scale = mesh.transform?.scale ?? [1, 1, 1];
  return {
    x: half.x * Math.abs(scale[0]),
    y: half.y * Math.abs(scale[1]),
    z: half.z * Math.abs(scale[2]),
  };
}

/**
 * A collider of `kind` that wraps the actor's primitive mesh, or `null` when
 * the actor has no primitive to measure (callers keep the default size).
 */
export function fittedColliderShape(
  kind: string,
  components: readonly SerializedComponent[],
): ColliderShape | null {
  const half = meshHalfSize(components);
  if (!half) return null;
  switch (kind) {
    case "box":
      return { kind: "box", halfExtents: { ...half } };
    case "sphere":
      return { kind: "sphere", radius: Math.max(half.x, half.y, half.z) };
    case "capsule": {
      const radius = Math.max(half.x, half.z);
      return { kind: "capsule", radius, halfHeight: Math.max(0, half.y - radius) };
    }
    case "cylinder":
      return { kind: "cylinder", radius: Math.max(half.x, half.z), height: half.y * 2 };
    case "box2d":
      return { kind: "box2d", halfExtents: { x: half.x, y: half.y } };
    case "circle":
      return { kind: "circle", radius: Math.max(half.x, half.y) };
    case "capsule2d":
      return { kind: "capsule2d", radius: half.x, halfHeight: Math.max(0, half.y - half.x) };
    default:
      return null;
  }
}
