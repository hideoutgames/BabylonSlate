import { UNITS_PER_METRE } from "@haptic/core";
import { aabbForShape, type ColliderShape, type LineTraceOptions, type PhysicsBackend, type PhysicsTransform, type Vec3 } from "@haptic/physics";

/** A solid shape of a character as it stands, relative to the actor's origin in world axes. */
export interface StandingShape {
  shape: ColliderShape;
  offset: Vec3;
  rotation: PhysicsTransform["rotation"];
}

/** A character stands this far (1 cm) off what it stands on and beside. */
const SKIN = 0.01 * UNITS_PER_METRE;
/** The ground is looked for from this far (10 cm) above the body, whose root may lie a little inside it. */
const LIFT = 0.1 * UNITS_PER_METRE;
/** Ground this far (20 cm) below the feet still takes them: a root bone at the feet lies a bone's radius above it. */
const REACH = 0.2 * UNITS_PER_METRE;
/** Free places are looked for this many half widths of the character around the body, nearest first. */
const RINGS = [0.5, 1, 1.5, 2, 3];
const DIRECTIONS = 8;

/**
 * Where the origin of a character made of `shapes` goes for it to stand upright where its limp body lies: over the
 * ground under `body` (its root bone), or, with no ground within reach of its feet, in the air at `originY`, the height
 * its origin has with the body. Beside a wall or under something low it is the nearest free place that a straight level line
 * from the body reaches, so it is never the other side of a wall. Without a free place it stands over the body.
 */
export function standingPlace(
  backend: Pick<PhysicsBackend, "lineTrace" | "shapeSweep">, shapes: readonly StandingShape[], body: Readonly<Vec3>, originY: number, ignoreActorIds: string[],
): Vec3 {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const { shape, offset, rotation } of shapes) {
    const { min, max } = aabbForShape(shape, offset, rotation);
    minX = Math.min(minX, min.x); minY = Math.min(minY, min.y); minZ = Math.min(minZ, min.z);
    maxX = Math.max(maxX, max.x); maxY = Math.max(maxY, max.y); maxZ = Math.max(maxZ, max.z);
  }
  if (!(minX <= maxX)) return { x: body.x, y: originY, z: body.z };
  const halfHeight = (maxY - minY) / 2;
  const halfWidth = Math.max(maxX - minX, maxZ - minZ) / 2;
  const query: LineTraceOptions = { ignoreActorIds, includeTriggers: false };

  const originAt = (x: number, z: number): Vec3 => {
    let y = originY;
    const ground = backend.lineTrace({ x, y: body.y + LIFT, z }, { x, y: Math.min(body.y, originY + minY) - REACH, z }, query);
    if (ground.hit && ground.location && ground.normal && ground.normal.y > 0) {
      // A round foot touches a slope beside its middle, so it stands higher over it than on flat ground.
      const slope = Math.min(halfWidth, halfHeight) * (1 / Math.max(ground.normal.y, 0.5) - 1);
      y = ground.location.y + slope + SKIN - minY;
    }
    return { x: x - (minX + maxX) / 2, y, z: z - (minZ + maxZ) / 2 };
  };
  const free = (origin: Vec3): boolean => shapes.every(({ shape, offset, rotation }) => {
    // Neither can be swept; a character has other shapes or takes the place over the body.
    if (shape.kind === "mesh" || shape.kind === "heightfield") return true;
    const at = { position: { x: origin.x + offset.x, y: origin.y + offset.y, z: origin.z + offset.z }, rotation };
    return !backend.shapeSweep(shape, at, at, query).hit;
  });

  const over = originAt(body.x, body.z);
  if (free(over)) return over;
  for (const ring of RINGS) {
    for (let step = 0; step < DIRECTIONS; step++) {
      const angle = (step * 2 * Math.PI) / DIRECTIONS;
      const x = body.x + Math.cos(angle) * ring * halfWidth, z = body.z + Math.sin(angle) * ring * halfWidth;
      if (backend.lineTrace({ x: body.x, y: body.y + LIFT, z: body.z }, { x, y: body.y + LIFT, z }, query).hit) continue;
      const origin = originAt(x, z);
      if (free(origin)) return origin;
    }
  }
  return over;
}
