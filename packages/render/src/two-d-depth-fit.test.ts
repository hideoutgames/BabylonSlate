import { afterEach, describe, expect, it } from "vitest";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import {
  DEFAULT_CAMERA_FAR_CLIP,
  DEFAULT_CAMERA_NEAR_CLIP,
  createActor,
  createDefaultScene,
  createMeshComponent,
  depthFromZOrder,
  type SerializedActor,
  type SerializedScene,
} from "@haptic/core";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createEngine } from "./editor-engine";
import { EDITOR_CAMERA_FAR_CLIP, EDITOR_CAMERA_NEAR_CLIP, MAX_CAMERA_RADIUS, MIN_CAMERA_RADIUS } from "./editor-camera-state";
import { AUTHORED_CAMERA_PREFIX } from "./scene-illumination";

class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  readonly style = { cursor: "", touchAction: "" };
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 256, height: 256 };
  }
}

const handles: Array<{ dispose: () => void }> = [];
const engines: NullEngine[] = [];

afterEach(() => {
  while (handles.length > 0) handles.pop()?.dispose();
  while (engines.length > 0) engines.pop()?.dispose();
});

function sharedEngine(): NullEngine {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
  engines.push(engine);
  return engine;
}

/** A box actor at `zOrder`, in a 2D Scene's convention (Z-Order is the negated local Z). */
const box = (zOrder: number): SerializedActor => createActor(`z${zOrder}`, `Z ${zOrder}`, {
  transform: { position: [0, 0, depthFromZOrder(zOrder)], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [createMeshComponent(`z${zOrder}-mesh`, "box", "simple")],
});

/** Whether `camera`'s planes, as the frame set them, keep world Z `z` (view depth between near and far). */
function keeps(camera: Camera, z: number): boolean {
  const view = camera.getViewMatrix().m;
  const depth = view[10]! * z + view[14]!;
  return depth >= camera.minZ && depth <= camera.maxZ;
}

/** Runs the before-render stage a drawn frame runs, where the planes are fitted. */
function beforeRender(handle: ReturnType<typeof createEngine>): void {
  handle.scene.onBeforeRenderObservable.notifyObservers(handle.scene);
}

const camera2D = (props: Record<string, unknown>): SerializedActor => createActor("cam", "Camera", {
  transform: { position: [0, 0, -1200], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [{ id: "cam-comp", classId: "CameraComponent", properties: { projectionMode: "orthographic", orthographicSize: 500, ...props }, parentId: null }],
});

describe("2D views fit their planes to the Scene's content", () => {
  // Z-Orders past each old limit: the editor's 2D eye at Z-Order 1200 with near 100 (1100 and up were clipped), and
  // far beyond every old far plane, either way.
  const orders = [11, 1101, 1200, 5000, 50_000, 500_000, -500_000];

  it("keeps every Z-Order visible in the editor's 2D viewport at any camera distance", () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, viewportMode: "2d" });
    handles.push(handle);
    const scene: SerializedScene = { ...createDefaultScene(), viewportMode: "2d", actors: orders.map(box) };
    handle.loadScene(scene);
    const controller = handle.editor!.camera;
    for (const radius of [controller.camera.radius, MIN_CAMERA_RADIUS, MAX_CAMERA_RADIUS]) {
      controller.camera.radius = radius;
      beforeRender(handle);
      for (const order of orders) expect({ radius, order, kept: keeps(controller.camera, depthFromZOrder(order)) }).toEqual({ radius, order, kept: true });
    }
    // 3D gets the editor's own planes back.
    handle.editor!.setViewportMode("3d");
    beforeRender(handle);
    expect([controller.camera.minZ, controller.camera.maxZ]).toEqual([EDITOR_CAMERA_NEAR_CLIP, EDITOR_CAMERA_FAR_CLIP]);
  });

  it("keeps a script's Z-Order change visible on the next frame through Play's Layer Camera", () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, playMode: true });
    handles.push(handle);
    handle.applyCommand({ type: "assignMesh", slotId: 0, meshKind: "box", meshAssetGuid: null });
    const layerCamera = handle.scene.activeCamera!;
    expect(layerCamera.name).toBe("playLayerCamera");
    const mesh = handle.scene.meshes.find((candidate) => candidate.metadata?.slotId === 0) ?? handle.scene.meshes.at(-1)!;
    beforeRender(handle);
    // The Layer Camera sits at Z-Order 50,000: 500 and 5000 lie in front of the XY plane, 60,000 and 500,000 behind it.
    for (const order of [500, 5000, 60_000, 500_000, -500_000]) {
      mesh.position.z = depthFromZOrder(order);
      mesh.computeWorldMatrix(true);
      beforeRender(handle);
      expect({ order, kept: keeps(layerCamera, depthFromZOrder(order)) }).toEqual({ order, kept: true });
    }
  });

  it("fits an orthographic camera actor in a 2D Scene whatever its clip planes, and leaves a 3D Scene's camera alone", () => {
    const engine = sharedEngine();
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, viewportMode: "2d" });
    handles.push(handle);
    const actors = [camera2D({ nearClip: 50, farClip: 60 }), box(12), box(5000), box(-5000)];
    handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors });
    const authored = handle.scene.cameras.find((camera) => camera.name.startsWith(AUTHORED_CAMERA_PREFIX))!;
    handle.scene.activeCamera = authored;
    beforeRender(handle);
    for (const order of [12, 5000, -5000]) expect({ order, kept: keeps(authored, depthFromZOrder(order)) }).toEqual({ order, kept: true });

    // The same camera in a 3D Scene, and a perspective one in a 2D Scene, draw with their own clip planes.
    handle.loadScene({ ...createDefaultScene(), viewportMode: "3d", actors });
    const in3D = handle.scene.cameras.find((camera) => camera.name.startsWith(AUTHORED_CAMERA_PREFIX))!;
    handle.scene.activeCamera = in3D;
    beforeRender(handle);
    expect([in3D.minZ, in3D.maxZ]).toEqual([50, 60]);
    handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors: [camera2D({ projectionMode: "perspective" }), box(5000)] });
    const perspective = handle.scene.cameras.find((camera) => camera.name.startsWith(AUTHORED_CAMERA_PREFIX))!;
    handle.scene.activeCamera = perspective;
    beforeRender(handle);
    expect([perspective.minZ, perspective.maxZ]).toEqual([DEFAULT_CAMERA_NEAR_CLIP, DEFAULT_CAMERA_FAR_CLIP]);
  });
});
