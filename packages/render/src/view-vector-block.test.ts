import { afterEach, describe, expect, it } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { HAPTIC_VIEW_VECTOR_GLSL } from "./view-vector-block";

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
});

/**
 * Evaluates `hapticViewVector`'s own expressions on real Babylon matrices. A matrix reaches GLSL as its 16 floats read
 * column by column, so GLSL `m[c][r]` is Babylon's `m[c * 4 + r]`. Only the indices are read from the source; a wrong
 * index (the camera's right or up axis, or a perspective element as the orthographic flag) fails here.
 */
function evaluate(eye: Vector3, point: Vector3, view: Matrix, projection: Matrix): Vector3 {
  const at = (matrix: Matrix, c: string, r: string) => matrix.m[Number(c) * 4 + Number(r)]!;
  const select = HAPTIC_VIEW_VECTOR_GLSL.match(/return projection\[(\d)\]\[(\d)\] > 0\.5 \? -normalize\(vec3\(view\[(\d)\]\[(\d)\], view\[(\d)\]\[(\d)\], view\[(\d)\]\[(\d)\]\)\) : normalize\(eye - P\);/);
  expect(select, "hapticViewVector's single select").not.toBeNull();
  const [, pc, pr, xc, xr, yc, yr, zc, zr] = select!;
  if (at(projection, pc!, pr!) > 0.5) return new Vector3(at(view, xc!, xr!), at(view, yc!, yr!), at(view, zc!, zr!)).normalize().scale(-1);
  return eye.subtract(point).normalize();
}

describe("hapticViewVector", () => {
  function camera(mode: number): { camera: FreeCamera; scene: Scene } {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    disposers.push(() => { scene.dispose(); engine.dispose(); });
    const camera = new FreeCamera("camera", new Vector3(3, 4, -5), scene);
    camera.setTarget(new Vector3(0, 1, 0));
    camera.mode = mode;
    if (mode === Camera.ORTHOGRAPHIC_CAMERA) {
      camera.orthoLeft = -4; camera.orthoRight = 4; camera.orthoBottom = -3; camera.orthoTop = 3;
    }
    return { camera, scene };
  }
  // From the target back to the camera: the direction every orthographic ray comes from.
  const toward = new Vector3(3, 3, -5).normalize();
  const near = (actual: Vector3, expected: Vector3) => {
    expect(actual.x).toBeCloseTo(expected.x, 6);
    expect(actual.y).toBeCloseTo(expected.y, 6);
    expect(actual.z).toBeCloseTo(expected.z, 6);
  };

  it("is the parallel camera vector under an orthographic camera, the same at every point of a face", () => {
    const { camera: ortho } = camera(Camera.ORTHOGRAPHIC_CAMERA);
    const view = ortho.getViewMatrix(true), projection = ortho.getProjectionMatrix(true);
    for (const point of [new Vector3(0, 1, 0), new Vector3(-3, 0, 2), new Vector3(10, -4, 7)]) near(evaluate(ortho.position, point, view, projection), toward);
    // The floating origin's view takes the eye's translation; the rotation, and so the vector, is unchanged.
    const relative = Matrix.Translation(3, 4, -5).multiply(view);
    near(evaluate(Vector3.Zero(), new Vector3(-3, -3, 5), relative, projection), toward);
  });

  it("points from each point to the camera under a perspective camera, reverse depth included", () => {
    const { camera: perspective, scene } = camera(Camera.PERSPECTIVE_CAMERA);
    const view = perspective.getViewMatrix(true);
    const point = new Vector3(-2, 0, 3);
    const expected = perspective.position.subtract(point).normalize();
    near(evaluate(perspective.position, point, view, perspective.getProjectionMatrix(true)), expected);
    scene.getEngine().useReverseDepthBuffer = true;
    near(evaluate(perspective.position, point, view, perspective.getProjectionMatrix(true)), expected);
    // A point well off the view axis sees another vector than the target does: per pixel, not parallel.
    const aside = evaluate(perspective.position, new Vector3(10, 1, 0), view, perspective.getProjectionMatrix(true));
    near(aside, new Vector3(-7, 3, -5).normalize());
    expect(aside.subtract(toward).length()).toBeGreaterThan(1);
  });
});
