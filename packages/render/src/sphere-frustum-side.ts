import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * -1 when the sphere lies wholly outside one plane, 1 when wholly inside every plane, else 0.
 * The margin absorbs float rounding, so a verdict never contradicts the exact corner test:
 * -1 implies every corner is behind that plane and 1 implies every corner is in front of all.
 */
export function sphereFrustumSide(planes: readonly Plane[], center: Vector3, radius: number): -1 | 0 | 1 {
  const reach = radius + radius * 1e-6 + 1e-4;
  let inside = true;
  for (let index = 0; index < planes.length; index++) {
    const distance = planes[index]!.dotCoordinate(center);
    if (distance < -reach) return -1;
    // Negated so a NaN distance falls back to the corner test.
    if (!(distance >= reach)) inside = false;
  }
  return inside ? 1 : 0;
}
