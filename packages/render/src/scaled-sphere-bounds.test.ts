import { afterEach, describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import "./babylon-registrations";
import { cullSceneByWhatShows } from "./cull-accuracy";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

/** How far the box's corners reach from its centre, and its sphere's radius, in the world of `matrix`. */
function reach(half: Vector3, matrix: Matrix) {
  const info = new BoundingInfo(half.negate(), half, matrix);
  const center = info.boundingSphere.centerWorld;
  return { corners: Math.max(...info.boundingBox.vectorsWorld.map((corner) => Vector3.Distance(corner, center))), radius: info.boundingSphere.radiusWorld };
}

const turns = [[0, 0, 0], [0.785, 0.615, 0], [1.1, -0.4, 2.3], [-2.2, 0.9, 0.3], [0.5, 1.4, -1.2]].map(([yaw, pitch, roll]) =>
  Quaternion.RotationYawPitchRoll(yaw!, pitch!, roll!));

describe("bounding spheres of scaled meshes", () => {
  it("reach as far as a long mesh scaled along its length, however it is turned", () => {
    for (const turn of turns) {
      const { corners, radius } = reach(new Vector3(5, 5, 100), Matrix.Compose(new Vector3(1, 1, 10), turn, new Vector3(3, 4, 5)));
      expect(radius).toBeGreaterThanOrEqual(corners * 0.999);
      // Not far past it: a sphere is what a small caster is measured by.
      expect(radius).toBeLessThan(corners * 1.75);
    }
  });

  it("reach as far as a turned mesh under a stretched parent", () => {
    for (const child of turns) for (const parent of turns) {
      const world = Matrix.Compose(new Vector3(1, 1, 2), child, Vector3.Zero()).multiply(Matrix.Compose(new Vector3(0.5, 6, 1), parent, Vector3.Zero()));
      const { corners, radius } = reach(new Vector3(5, 5, 100), world);
      expect(radius).toBeGreaterThanOrEqual(corners * 0.999);
    }
  });

  it("stay as they were without a scale, and with the same scale on every axis along the world's axes", () => {
    const half = new Vector3(5, 5, 100);
    expect(reach(half, Matrix.Identity()).radius).toBe(half.length());
    expect(reach(half, Matrix.Scaling(3, 3, 3)).radius).toBeCloseTo(3 * half.length(), 6);
    expect(reach(half, Matrix.Scaling(1, 1, 10)).radius).toBeCloseTo(10 * half.length(), 6);
  });

  it("keep a long scaled beam in a view that shows its end", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    disposers.push(() => { scene.dispose(); engine.dispose(); });
    const beam = MeshBuilder.CreateBox("beam", { width: 10, height: 10, depth: 200 }, scene);
    const along = new Vector3(1, 1, 1).normalize();
    beam.scaling.z = 10;
    beam.rotationQuaternion = Quaternion.FromLookDirectionLH(along, new Vector3(-1, 1, 0).normalize());
    beam.computeWorldMatrix(true);
    cullSceneByWhatShows(scene);
    // The beam ends 1000 from its centre: this camera stands 800 along it and looks at the last 200.
    const camera = new FreeCamera("camera", along.scale(800), scene);
    camera.setTarget(along.scale(1000));
    const sees = () => beam.isInFrustum(Frustum.GetPlanes(camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true))));
    expect(sees()).toBe(true);
    camera.position.copyFrom(along.scale(1100));
    camera.setTarget(along.scale(1200));
    expect(sees()).toBe(false);
  });
});
