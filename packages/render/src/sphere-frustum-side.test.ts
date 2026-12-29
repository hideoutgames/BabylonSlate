import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createSeededRng } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { sphereFrustumSide } from "./sphere-frustum-side";

/** The decal pass's and the fog volumes' own copy, before they shared one. */
function before(planes: readonly Plane[], center: Vector3, radius: number): -1 | 0 | 1 {
  const reach = radius + radius * 1e-6 + 1e-4;
  let inside = true;
  for (let index = 0; index < planes.length; index++) {
    const distance = planes[index]!.dotCoordinate(center);
    if (distance < -reach) return -1;
    if (!(distance >= reach)) inside = false;
  }
  return inside ? 1 : 0;
}

describe("sphere against a frustum", () => {
  const planes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
  Frustum.GetPlanesToRef(Matrix.LookAtLH(new Vector3(0, 200, -1000), Vector3.Zero(), Vector3.Up())
    .multiply(Matrix.PerspectiveFovLH(0.8, 1.6, 10, 5000)), planes);

  it("gives the verdicts of both copies on random spheres", () => {
    const random = createSeededRng(7), seen = { "-1": 0, "0": 0, "1": 0 };
    for (let index = 0; index < 5_000; index += 1) {
      const center = new Vector3((random.nextFloat() - 0.5) * 6000, (random.nextFloat() - 0.5) * 4000, (random.nextFloat() - 0.4) * 7000);
      const radius = random.nextFloat() ** 3 * 1500;
      const side = sphereFrustumSide(planes, center, radius);
      if (side !== before(planes, center, radius)) throw new Error(`changed at ${index}`);
      seen[side] += 1;
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(100);
  });

  it("leaves a sphere within the margin, or without a number for a place, to the corner test", () => {
    const wall = [new Plane(1, 0, 0, 0)];
    expect(sphereFrustumSide(wall, new Vector3(-10, 0, 0), 10)).toBe(0);
    expect(sphereFrustumSide(wall, new Vector3(-10.001, 0, 0), 10)).toBe(-1);
    expect(sphereFrustumSide(wall, new Vector3(10, 0, 0), 10)).toBe(0);
    expect(sphereFrustumSide(wall, new Vector3(10.001, 0, 0), 10)).toBe(1);
    expect(sphereFrustumSide(wall, new Vector3(NaN, 0, 0), 10)).toBe(0);
  });
});
