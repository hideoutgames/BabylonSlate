import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { ORTHO_DEPTH_BASE_EXTENT, OrthographicDepthFit } from "./ortho-depth-fit";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

/** A Scene Layer camera: orthographic, 10 units in front of the origin looking along +Z. */
function layerScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new UniversalCamera("layer", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return { scene, camera };
}

/** The view depths the camera's planes keep (view Z between near and far). */
const keeps = (camera: Camera, worldZ: number) => {
  const depth = camera.getViewMatrix().m[10]! * worldZ + camera.getViewMatrix().m[14]!;
  return depth >= camera.minZ && depth <= camera.maxZ;
};

describe("OrthographicDepthFit", () => {
  it("keeps every Z-Order from -1000 to 1000 between the planes without content", () => {
    const { scene, camera } = layerScene();
    const fit = new OrthographicDepthFit(scene);
    disposers.push(() => fit.dispose());
    fit.update();
    fit.apply(camera);
    // Z-Order is the negated Z: 99 sits 89 units behind the old near plane (the eye at -10, near 1).
    for (const z of [-ORTHO_DEPTH_BASE_EXTENT, -99, -9, 0, 99, ORTHO_DEPTH_BASE_EXTENT]) expect(keeps(camera, z)).toBe(true);
  });

  it("widens to an added mesh and to one moved past the range, never clipping it", () => {
    const { scene, camera } = layerScene();
    const fit = new OrthographicDepthFit(scene);
    disposers.push(() => fit.dispose());
    fit.update();
    const far = MeshBuilder.CreatePlane("far", {}, scene);
    far.position.z = -50_000;
    fit.update();
    fit.apply(camera);
    expect(keeps(camera, -50_000)).toBe(true);
    expect(fit.range.lo).toBeLessThan(-50_000);

    const back = MeshBuilder.CreatePlane("back", {}, scene);
    fit.update();
    back.position = new Vector3(0, 0, 1e7);
    back.computeWorldMatrix();
    fit.update();
    fit.apply(camera);
    expect(keeps(camera, 1e7)).toBe(true);
    expect(keeps(camera, -50_000)).toBe(true);
  });

  it("leaves the planes as they are while nothing moves past the range", () => {
    const { scene, camera } = layerScene();
    const fit = new OrthographicDepthFit(scene);
    disposers.push(() => fit.dispose());
    const mesh = MeshBuilder.CreatePlane("hud", {}, scene);
    fit.update();
    fit.apply(camera);
    const planes = [camera.minZ, camera.maxZ];
    mesh.position = new Vector3(5, 3, -400);
    mesh.computeWorldMatrix();
    fit.update();
    fit.apply(camera);
    expect([camera.minZ, camera.maxZ]).toEqual(planes);
  });
});
