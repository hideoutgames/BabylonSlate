import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";
import { createTestEngine } from "./test-support/test-engine";
import { CanvasGuideLines } from "./canvas-guides";

/** The ticks' X and Y extents in world units: the horizontal arm's and the vertical arm's lengths of one cross. */
function tickArms(scene: Scene): [number, number] {
  const mesh = scene.getMeshByName("canvasGuides:ticks")!;
  const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  return [p[3]! - p[0]!, p[10]! - p[7]!];
}

describe("CanvasGuideLines", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => { while (disposers.length) disposers.pop()!(); });

  function setup(cssHeight: number, frustumHeight: number) {
    const { engine, scene } = createTestEngine();
    disposers.push(() => engine.dispose());
    const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoTop = frustumHeight / 2;
    camera.orthoBottom = -frustumHeight / 2;
    scene.activeCamera = camera;
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue({ clientHeight: cssHeight } as HTMLCanvasElement);
    return { scene, camera };
  }

  it("draws each anchor cross 16 CSS pixels across, centred on its point", () => {
    // 9 world units over 450 CSS px: 0.02 units a pixel, so 16 px is 0.32 units.
    const { scene } = setup(450, 9);
    const guides = new CanvasGuideLines(scene);
    guides.set({ frames: [], anchors: [[2, -1]] });
    const [arm, vertical] = tickArms(scene);
    expect(arm).toBeCloseTo(0.32);
    expect(vertical).toBeCloseTo(0.32);
    const p = scene.getMeshByName("canvasGuides:ticks")!.getVerticesData(VertexBuffer.PositionKind)!;
    expect([p[0], p[1], p[3], p[4]]).toEqual([expect.closeTo(1.84), -1, expect.closeTo(2.16), -1]);
    expect(scene.getMeshByName("canvasGuides:ticks")!.isPickable).toBe(false);
  });

  it("keeps the same on-screen size when the view zooms out or in, on the next frame", () => {
    const { scene, camera } = setup(450, 9);
    const guides = new CanvasGuideLines(scene);
    guides.set({ frames: [], anchors: [[0, 0], [1, 1]] });
    // Zoomed far out: ten times the world per pixel, ten times the world size.
    camera.orthoTop = 45;
    camera.orthoBottom = -45;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(tickArms(scene)[0]).toBeCloseTo(3.2);
    // Far in.
    camera.orthoTop = 0.45;
    camera.orthoBottom = -0.45;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(tickArms(scene)[0]).toBeCloseTo(0.032);
  });

  it("counts CSS pixels, so a denser device draws the same size", () => {
    // The same 450 CSS px canvas: the render height (device pixels) never enters.
    const { scene } = setup(450, 9);
    vi.spyOn(scene.getEngine(), "getRenderHeight").mockReturnValue(900);
    const guides = new CanvasGuideLines(scene);
    guides.set({ frames: [], anchors: [[0, 0]] });
    expect(tickArms(scene)[0]).toBeCloseTo(0.32);
  });

  it("stops following the camera once cleared", () => {
    const { scene, camera } = setup(450, 9);
    const guides = new CanvasGuideLines(scene);
    guides.set({ frames: [{ width: 4, height: 3, center: [0, 0] }], anchors: [[0, 0]] });
    guides.set({ frames: [], anchors: [] });
    camera.orthoTop = 45;
    camera.orthoBottom = -45;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(scene.getMeshByName("canvasGuides:ticks")).toBeNull();
    expect(scene.getMeshByName("canvasGuides:frames")).toBeNull();
  });
});
