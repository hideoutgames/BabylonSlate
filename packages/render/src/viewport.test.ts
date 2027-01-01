import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, it, afterEach } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { isEngineDefaultMaterial } from "./default-material";
import { setupDefaultViewport } from "./viewport";
import { DEFAULT_CAMERA_ALPHA, DEFAULT_CAMERA_BETA, DEFAULT_CAMERA_RADIUS } from "./editor-camera";

describe("viewport", () => {
  const handles: Array<{
    engine: { dispose: () => void };
    scene: { dispose: () => void };
  }> = [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  function createHandle() {
    const handle = createTestEngine();
    handles.push(handle);
    return handle;
  }

  it("adds an active camera without a default hemispheric light", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);

    expect(scene.activeCamera).not.toBeNull();
    expect(scene.getCameraByName("camera")).not.toBeNull();
    expect(scene.getLightByName("light")).toBeNull();
    expect(scene.lights).toHaveLength(0);
    expect(isEngineDefaultMaterial(scene.defaultMaterial)).toBe(true);
  });

  it("frames the origin from the default radius", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);

    const camera = scene.getCameraByName("camera");
    expect(camera!.position.length()).toBeCloseTo(DEFAULT_CAMERA_RADIUS, 1);
  });

  it("looks as the editor's orbit camera does before it is moved, without being one", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    const camera = scene.activeCamera!;
    expect(camera).not.toBeInstanceOf(ArcRotateCamera);
    const orbit = new ArcRotateCamera("orbit", DEFAULT_CAMERA_ALPHA, DEFAULT_CAMERA_BETA, DEFAULT_CAMERA_RADIUS, Vector3.Zero(), scene);
    const view = camera.getViewMatrix(true).asArray(), expected = orbit.getViewMatrix(true).asArray();
    for (let at = 0; at < 16; at++) expect(view[at]).toBeCloseTo(expected[at]!, 4);
    expect([camera.fov, camera.minZ, camera.maxZ, camera.mode, camera.layerMask]).toEqual([orbit.fov, orbit.minZ, orbit.maxZ, orbit.mode, orbit.layerMask]);
  });
});
