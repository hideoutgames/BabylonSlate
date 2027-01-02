import type { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

/**
 * `BoundingInfo.reConstruct`, to the same bits, without the functions that hand its sphere the distance of the corners:
 * V8 makes an object of the number and one of its square wherever it does not inline them, and each copy of a Sprite
 * batch takes other bounds as covers come and go.
 */
export function writeBoundingInfo({ boundingBox: box, boundingSphere: sphere }: BoundingInfo, min: Vector3, max: Vector3, world: Matrix): void {
  box.reConstruct(min, max, world);
  sphere.minimum.copyFrom(min);
  sphere.maximum.copyFrom(max);
  sphere.center.copyFrom(box.center);
  const x = max.x - min.x, y = max.y - min.y, z = max.z - min.z;
  sphere.radius = Math.sqrt(x * x + y * y + z * z) * 0.5;
  sphere._update(world);
}
