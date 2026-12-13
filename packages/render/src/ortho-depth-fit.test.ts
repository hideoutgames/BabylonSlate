import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { TWO_D_Z_ORDER_LIMIT, depthFromZOrder } from "@haptic/core";
import {
  ORTHO_DEPTH_BASE_EXTENT,
  OrthographicDepthFit,
  fitOrthographicDepthBeforeRender,
  setSceneTwoD,
  setUnfittedCameraPlanes,
  unfittedCameraPlanes,
} from "./ortho-depth-fit";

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

  it("holds a moved actor's children before the frame that draws them", () => {
    const { scene, camera } = layerScene();
    const fit = new OrthographicDepthFit(scene);
    disposers.push(() => fit.dispose());
    const root = MeshBuilder.CreatePlane("root", {}, scene);
    const child = MeshBuilder.CreatePlane("child", {}, scene);
    child.parent = root;
    child.position.z = -30;
    fit.update();
    scene.render();
    // Play writes the pose and computes the root's matrix (snapshot-apply.ts); Babylon would compute the child's only
    // during the next frame, after the planes are set.
    root.position.copyFromFloats(0, 0, -5000);
    root.computeWorldMatrix(true);
    fit.update();
    fit.apply(camera);
    expect(keeps(camera, -5030)).toBe(true);
    expect(child.getBoundingInfo().boundingBox.minimumWorld.z).toBe(-5030);
  });

  it("keeps neighbouring Z-Orders in separate depth steps across the whole supported range", () => {
    const { scene, camera } = layerScene();
    const fit = new OrthographicDepthFit(scene);
    disposers.push(() => fit.dispose());
    // The widest range the limit allows: content at both ends.
    for (const order of [TWO_D_Z_ORDER_LIMIT, -TWO_D_Z_ORDER_LIMIT]) {
      MeshBuilder.CreatePlane(`edge${order}`, {}, scene).position.z = depthFromZOrder(order);
    }
    fit.update();
    fit.apply(camera);
    const view = camera.getViewMatrix().m, projection = camera.getProjectionMatrix().m;
    const f = Math.fround;
    // A 24-bit depth buffer's step for world Z `z`, as a GPU computes it in float32 (view depth, then clip Z over W = 1).
    const depthStep = (z: number) => {
      const viewDepth = f(f(f(view[10]!) * f(z)) + f(view[14]!));
      const ndc = f(f(f(projection[10]!) * viewDepth) + f(projection[14]!));
      return Math.floor(((ndc + 1) / 2) * (2 ** 24 - 1));
    };
    for (const order of [-TWO_D_Z_ORDER_LIMIT, -100_000, -1, 0, 1, 100_000, TWO_D_Z_ORDER_LIMIT - 1]) {
      const below = depthStep(depthFromZOrder(order)), above = depthStep(depthFromZOrder(order + 1));
      // A higher Z-Order is nearer: a smaller depth.
      expect({ order, apart: above < below }).toEqual({ order, apart: true });
    }
  });
});

describe("fitOrthographicDepthBeforeRender", () => {
  const sceneWithContent = () => {
    const { scene, camera } = layerScene();
    scene.activeCamera = camera;
    MeshBuilder.CreatePlane("far", {}, scene).position.z = depthFromZOrder(5000);
    setUnfittedCameraPlanes(camera, 10, 100_000);
    disposers.push(fitOrthographicDepthBeforeRender(scene, () => scene.activeCamera));
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    return { scene, camera, frame };
  };

  it("fits an orthographic camera of a 2D Scene, and gives its own planes back once it is no 2D view", () => {
    const { scene, camera, frame } = sceneWithContent();
    setSceneTwoD(scene, true);
    frame();
    expect(keeps(camera, depthFromZOrder(5000))).toBe(true);
    expect(camera.minZ).toBeLessThan(0);
    // A fitted view's distance-reading consumers still see its own planes.
    expect(unfittedCameraPlanes(camera)).toEqual({ near: 10, far: 100_000 });
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    frame();
    expect([camera.minZ, camera.maxZ]).toEqual([10, 100_000]);
  });

  it("leaves an orthographic camera of a 3D Scene with its own planes", () => {
    const { scene, camera, frame } = sceneWithContent();
    setSceneTwoD(scene, false);
    frame();
    expect([camera.minZ, camera.maxZ]).toEqual([10, 100_000]);
    expect(keeps(camera, depthFromZOrder(5000))).toBe(false);
  });
});
