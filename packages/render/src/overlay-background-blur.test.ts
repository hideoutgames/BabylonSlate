import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import {
  BACKGROUND_BLUR_MAX_LEVEL, backgroundBlurLevel, backgroundBlurRegion, backgroundBlurSettings, backgroundBlurSettingsOf,
  backgroundBlurWork, createBackgroundBlurMesh, isBackgroundBlurMesh, setBackgroundBlurSettings,
} from "./overlay-background-blur";

const engines: NullEngine[] = [];
afterEach(() => { while (engines.length) engines.pop()!.dispose(); });

/** A 200 × 100 view framing x -10..10, y -5..5. */
function view() {
  const engine = new NullEngine({ renderWidth: 200, renderHeight: 100, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  const scene = new Scene(engine);
  const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -10; camera.orthoRight = 10; camera.orthoBottom = -5; camera.orthoTop = 5;
  scene.activeCamera = camera;
  return { engine, scene };
}

describe("backgroundBlurSettingsOf", () => {
  it("turns Blur Strength design pixels into layer units by the layer's Pixels Per Unit", () => {
    expect(backgroundBlurSettingsOf({ blurStrength: 30, cornerRadius: 0.25 }, 100)).toEqual({ sigma: 0.3, cornerRadius: 0.25 });
    expect(backgroundBlurSettingsOf({ blurStrength: 30 }, 50).sigma).toBeCloseTo(0.6);
    expect(backgroundBlurSettingsOf(undefined, undefined)).toEqual({ sigma: 0.1, cornerRadius: 0 });
  });
});

describe("backgroundBlurLevel", () => {
  it("halves down to the first level where the blur spans at most three texels, from 1 and at most the coarsest", () => {
    expect(backgroundBlurLevel(0.5)).toBe(1);
    expect(backgroundBlurLevel(6)).toBe(1);
    expect(backgroundBlurLevel(6.5)).toBe(2);
    expect(backgroundBlurLevel(24)).toBe(3);
    expect(backgroundBlurLevel(100)).toBe(6);
    expect(backgroundBlurLevel(10_000)).toBe(BACKGROUND_BLUR_MAX_LEVEL);
  });
});

describe("backgroundBlurRegion", () => {
  it("widens the projected bounds by the reach and aligns them outward to whole texels of the level, within the target", () => {
    expect(backgroundBlurRegion([10, 50, 10, 50], [20, 20, 40, 40], 5, 2, 200, 100)).toEqual({ x0: 4, y0: 12, x1: 56, y1: 48 });
    expect(backgroundBlurRegion([-30, 250, -30, 250], [-5, -5, 90, 90], 8, 3, 200, 100)).toEqual({ x0: 0, y0: 0, x1: 200, y1: 100 });
  });

  it("covers a rotated rectangle's every corner", () => {
    expect(backgroundBlurRegion([100, 140, 60, 100], [10, 50, 50, 90], 0, 1, 200, 100)).toEqual({ x0: 60, y0: 10, x1: 140, y1: 90 });
  });

  it("is null off the target or for a degenerate projection, and fills the region given without allocating one", () => {
    expect(backgroundBlurRegion([300, 320, 300, 320], [10, 10, 20, 20], 2, 1, 200, 100)).toBeNull();
    expect(backgroundBlurRegion([NaN, 1, 2, 3], [0, 1, 2, 3], 2, 1, 200, 100)).toBeNull();
    const out = { x0: 0, y0: 0, x1: 0, y1: 0 };
    expect(backgroundBlurRegion([10, 20, 10, 20], [10, 10, 20, 20], 0, 1, 200, 100, out)).toBe(out);
  });
});

describe("Background Blur storage", () => {
  it("costs an Engine without a Background Blur nothing: no storage, no pass, however many frames draw", () => {
    const { engine, scene } = view();
    MeshBuilder.CreatePlane("panel", { size: 4 }, scene);
    for (let frame = 0; frame < 3; frame += 1) scene.render();
    expect(backgroundBlurWork(engine)).toBeNull();
    expect(scene.materials.some((material) => material.name === "haptic-background-blur")).toBe(false);
  });

  it("holds one shared set per Engine for every blur, and releases it with the last one", () => {
    const { engine, scene } = view();
    const first = createBackgroundBlurMesh(scene, "first", { sigma: 0.5, cornerRadius: 0 });
    const second = createBackgroundBlurMesh(scene, "second", { sigma: 0.2, cornerRadius: 0 });
    expect(isBackgroundBlurMesh(first)).toBe(true);
    expect(first.material).toBe(second.material);
    expect(backgroundBlurWork(engine)).toMatchObject({ users: 2, targets: 0 });
    first.dispose();
    expect(backgroundBlurWork(engine)).toMatchObject({ users: 1 });
    second.dispose();
    expect(backgroundBlurWork(engine)).toBeNull();
    expect(isBackgroundBlurMesh(first)).toBe(false);
  });

  it("degrades to tinted, unblurred without WebGL2: no storage is made and nothing is blurred", () => {
    const { engine, scene } = view();
    const mesh = createBackgroundBlurMesh(scene, "blur", { sigma: 1, cornerRadius: 0 });
    mesh.scaling.set(6, 4, 1);
    for (let frame = 0; frame < 2; frame += 1) scene.render();
    expect(backgroundBlurWork(engine)).toEqual({ blurs: 0, passes: 0, targets: 0, users: 1 });
  });

  it("takes new settings for its next draw", () => {
    const { scene } = view();
    const mesh = createBackgroundBlurMesh(scene, "blur", { sigma: 0.1, cornerRadius: 0 });
    setBackgroundBlurSettings(mesh, { sigma: 0.4, cornerRadius: 0.5 });
    expect(backgroundBlurSettings(mesh)).toEqual({ sigma: 0.4, cornerRadius: 0.5 });
    expect(backgroundBlurSettings(MeshBuilder.CreatePlane("plain", {}, scene))).toBeNull();
  });

  it("releases its storage with the Engine", () => {
    const { engine, scene } = view();
    createBackgroundBlurMesh(scene, "blur", { sigma: 0.1, cornerRadius: 0 });
    engines.pop();
    engine.dispose();
    expect(backgroundBlurWork(engine)).toBeNull();
  });
});
