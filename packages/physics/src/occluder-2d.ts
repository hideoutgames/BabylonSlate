import { rotateQuatVec } from "./collider-bake";
import type { ColliderLocalTransform } from "./collider-bake";
import type { BodyColliderShape, ColliderShape2D } from "./types";

/**
 * A 2D light's shadow caster outline: flat XY pairs, `closed` for a solid shape (box, circle, capsule, polygon,
 * looped chain), open for a chain, a thin wall that shadows from both sides.
 */
export type Occluder2DShape = {
  closed: boolean;
  points: number[];
  /** A loop merged from a tile layer's full cells: round solid ones, or round a hole in them, which is not solid. */
  tiles?: "solid" | "hole";
};

/** Segments a circle or capsule end is drawn with. */
const ROUND_SEGMENTS = 16;

/** A 2D collider shape's outline in its own frame; null for a 3D or degenerate shape. */
export function colliderShapeOutline2D(shape: BodyColliderShape): Occluder2DShape | null {
  switch (shape.kind) {
    case "box2d": {
      const { x, y } = shape.halfExtents;
      return { closed: true, points: [-x, -y, x, -y, x, y, -x, y] };
    }
    case "circle": {
      const points: number[] = [];
      for (let index = 0; index < ROUND_SEGMENTS; index++) {
        const angle = (index / ROUND_SEGMENTS) * Math.PI * 2;
        points.push(Math.cos(angle) * shape.radius, Math.sin(angle) * shape.radius);
      }
      return { closed: true, points };
    }
    case "capsule2d": {
      // Along Y, as the 2D backend's capsule: two half circles joined by straight sides.
      const points: number[] = [];
      const half = ROUND_SEGMENTS / 2;
      for (let index = 0; index <= half; index++) {
        const angle = (index / half) * Math.PI;
        points.push(Math.cos(angle) * shape.radius, shape.halfHeight + Math.sin(angle) * shape.radius);
      }
      for (let index = 0; index <= half; index++) {
        const angle = Math.PI + (index / half) * Math.PI;
        points.push(Math.cos(angle) * shape.radius, -shape.halfHeight + Math.sin(angle) * shape.radius);
      }
      return { closed: true, points };
    }
    case "polygon":
      return shape.points.length >= 3 ? { closed: true, points: shape.points.flatMap((point) => [point.x, point.y]) } : null;
    case "chain":
      return shape.points.length >= 2 ? { closed: shape.loop === true, points: shape.points.flatMap((point) => [point.x, point.y]) } : null;
    default:
      return null;
  }
}

/**
 * `outlines` (in a component's frame) carried into its owner's frame through the component's local transform:
 * scaled, turned about Z, then moved. Returns new outlines.
 */
export function transformOutlines2D(outlines: readonly Occluder2DShape[], local: ColliderLocalTransform): Occluder2DShape[] {
  const q = local.rotation;
  const angle = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const sx = local.scale.x, sy = local.scale.y, tx = local.position.x, ty = local.position.y;
  return outlines.map((outline) => {
    const points = new Array<number>(outline.points.length);
    for (let index = 0; index < outline.points.length; index += 2) {
      const x = outline.points[index]! * sx, y = outline.points[index + 1]! * sy;
      points[index] = tx + x * cos - y * sin;
      points[index + 1] = ty + x * sin + y * cos;
    }
    return { ...outline, points };
  });
}

/** A shape placed in a component's Y-up frame, as `@haptic/assets` builds 2D collision (`Collision2DGeometry`). */
export type PlacedShape2D =
  | { kind: "polygon"; points: readonly { x: number; y: number }[] }
  | { kind: "circle"; center: { x: number; y: number }; radius: number }
  | { kind: "chain"; points: readonly { x: number; y: number }[]; loop: boolean };

/**
 * A placed shape as a collider shape and the component-local transform it attaches with: a circle's centre moves
 * the attachment (through the component's rotation and scale), polygon and chain points keep their positions.
 */
export function placedShape2DCollider(
  placed: PlacedShape2D,
  local: ColliderLocalTransform,
): { shape: ColliderShape2D; local: ColliderLocalTransform } {
  if (placed.kind !== "circle") {
    const shape: ColliderShape2D = placed.kind === "polygon"
      ? { kind: "polygon", points: placed.points }
      : { kind: "chain", points: placed.points, loop: placed.loop };
    return { shape, local };
  }
  const offset = rotateQuatVec(local.rotation, { x: placed.center.x * local.scale.x, y: placed.center.y * local.scale.y, z: 0 });
  return {
    shape: { kind: "circle", radius: placed.radius },
    local: { ...local, position: { x: local.position.x + offset.x, y: local.position.y + offset.y, z: local.position.z } },
  };
}
