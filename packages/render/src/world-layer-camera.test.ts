import { Camera } from "@babylonjs/core/Cameras/camera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { afterEach, describe, expect, it } from "vitest";
import { depthFromZOrder } from "@haptic/core";
import { fitOrthographicDepthBeforeRender } from "./ortho-depth-fit";
import { createTestEngine } from "./test-support/test-engine";
import { createWorldLayerCamera } from "./world-layer-camera";

const engines: Array<{ dispose(): void }> = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function layerCamera() {
  const { engine, scene } = createTestEngine();
  engines.push(engine);
  return createWorldLayerCamera(scene);
}

describe("createWorldLayerCamera", () => {
  it("starts orthographic on the origin, 500 m in front of the XY plane, framing the default 1600 × 900", () => {
    const { camera } = layerCamera();
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(camera.position.asArray()).toEqual([0, 0, -50_000]);
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoBottom, camera.orthoTop]).toEqual([-800, 800, -450, 450]);
  });

  it("frames Layer Camera Width × Height widened to the buffer's aspect, divided by zoom, at its location and roll", () => {
    const layer = layerCamera();
    layer.set({ x: 4, y: -2, rotation: 90, zoom: 2 }, { width: 16, height: 9 });
    // A 2:1 buffer widens the 16 × 9 view to 18 × 9; zoom 2 halves it.
    layer.fit(2);
    const { camera } = layer;
    expect(camera.position.asArray()).toEqual([4, -2, -50_000]);
    expect(camera.rotation.z).toBeCloseTo(Math.PI / 2);
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoBottom, camera.orthoTop]).toEqual([-4.5, 4.5, -2.25, 2.25]);
    // A taller buffer heightens the view instead: 16 × 16 at 1:1.
    layer.fit(1);
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoBottom, camera.orthoTop]).toEqual([-4, 4, -4, 4]);
  });

  it("draws every Z-Order, in front of it or behind it, in a Scene of either mode", () => {
    const layer = layerCamera();
    const scene = layer.camera.getScene();
    engines.push({ dispose: fitOrthographicDepthBeforeRender(scene, () => scene.activeCamera) });
    scene.activeCamera = layer.camera;
    const sprite = MeshBuilder.CreatePlane("sprite", {}, scene);
    // The camera sits at Z-Order 50,000; its old planes held Z-Order -50,000 … 49,990.
    for (const order of [500, 5000, 49_995, 60_000, 500_000, -60_000]) {
      sprite.position.z = depthFromZOrder(order);
      sprite.computeWorldMatrix(true);
      scene.onBeforeRenderObservable.notifyObservers(scene);
      const view = layer.camera.getViewMatrix().m;
      const depth = view[10]! * sprite.position.z + view[14]!;
      expect({ order, kept: depth >= layer.camera.minZ && depth <= layer.camera.maxZ }).toEqual({ order, kept: true });
    }
  });

  it("shows more world, not a larger one, for a pixelated buffer extended past its design size", () => {
    const layer = layerCamera();
    layer.fit(16 / 9, 1.5);
    expect(layer.camera.orthoTop).toBeCloseTo(450 * 1.5);
    expect(layer.camera.orthoRight).toBeCloseTo(800 * 1.5);
    layer.fit(16 / 9, 1);
    expect(layer.camera.orthoTop).toBeCloseTo(450);
  });
});
