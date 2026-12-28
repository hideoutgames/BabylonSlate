import { describe, expect, it, onTestFinished, vi } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { UNITS_PER_METRE } from "@haptic/core";
import { DEFAULT_CAMERA_ALPHA, DEFAULT_CAMERA_BETA, DEFAULT_CAMERA_RADIUS } from "./editor-camera";
import { updateAuthoredCameraTransform, type AuthoredCameraProperties } from "./scene-illumination";
import { createPlayHelperMesh } from "./snapshot-illumination";
import { ViewBlend, captureView } from "./view-blend";
import { createTestEngine } from "./test-support/test-engine";
import {
  PLAY_FREE_CAM_NAME,
  applyPlayFreeCamCommand,
  attachPlayFreeCamInput,
  createPlayFreeCamController,
  disablePlayFreeCam,
} from "./play-free-cam";
import {
  applyPossessCamera,
  createSnapshotSceneBinding,
} from "./snapshot-apply";
import { setupDefaultViewport } from "./viewport";
import { DEFAULT_FLY_SPEED } from "./viewport-fly-keys";

type Listener = (event: Event) => void;

class FakeTarget {
  readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: Record<string, unknown>): void {
    const payload = { preventDefault: () => {}, ...event } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(payload);
    }
  }
}

class FakeCanvas extends FakeTarget {
  clientWidth = 800;
  capturedPointers: number[] = [];

  setPointerCapture(pointerId: number): void {
    this.capturedPointers.push(pointerId);
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
}

describe("createPlayFreeCamController", () => {
  it("attaches a detached fly camera from the active pose and restores on off", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const source = scene.activeCamera!;
    const sourcePos = source.globalPosition.clone();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "3d" });
    freeCam.setEnabled(true);
    expect(freeCam.enabled()).toBe(true);
    expect(scene.activeCamera?.name).toBe(PLAY_FREE_CAM_NAME);
    expect(scene.activeCamera).toBeInstanceOf(UniversalCamera);
    expect(scene.activeCamera?.globalPosition.x).toBeCloseTo(sourcePos.x);
    expect(scene.getCameraByName("camera")).toBe(source);
    freeCam.fly(1, 0);
    expect(scene.activeCamera!.globalPosition.equalsWithEpsilon(sourcePos, 1e-4)).toBe(
      false,
    );
    freeCam.setEnabled(false);
    expect(freeCam.enabled()).toBe(false);
    expect(scene.activeCamera).toBe(source);
    expect(scene.getCameraByName(PLAY_FREE_CAM_NAME)).toBeNull();
    freeCam.dispose();
    engine.dispose();
  });

  it("pans on XY in 2D and ignores look", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "2d" });
    freeCam.setEnabled(true);
    const start = scene.activeCamera!.position.clone();
    freeCam.look(0.4, 0.2);
    expect(scene.activeCamera!.position.equalsWithEpsilon(start, 1e-4)).toBe(true);
    freeCam.fly(2, 3);
    expect(scene.activeCamera!.position.x).toBeCloseTo(start.x + 3);
    expect(scene.activeCamera!.position.y).toBeCloseTo(start.y + 2);
    freeCam.dispose();
    engine.dispose();
  });

  it("keeps game cameras live and restores possessed camera after off", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const gameCam = new UniversalCamera("authoredCamera:1", new Vector3(1, 2, 3), scene);
    binding.cameras.set(1, gameCam);
    binding.possessedCameraSlotId = 1;
    applyPossessCamera(scene, binding, 1);
    expect(scene.activeCamera).toBe(gameCam);
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "3d" });
    freeCam.setEnabled(true);
    expect(scene.activeCamera?.name).toBe(PLAY_FREE_CAM_NAME);
    expect(binding.cameras.get(1)).toBe(gameCam);
    freeCam.setEnabled(false);
    expect(scene.activeCamera).toBe(gameCam);
    freeCam.dispose();
    engine.dispose();
  });
});

/** World units in a metre: the literal positions below are written in metres. */
const M = UNITS_PER_METRE;

/** A Play camera as an assigned Camera component makes it: never drawn, posed by `updateAuthoredCameraTransform`. */
function playCamera(
  scene: Scene,
  binding: ReturnType<typeof createSnapshotSceneBinding>,
  slotId: number,
  props: AuthoredCameraProperties,
  position: Vector3,
  rotation: Quaternion,
): Camera {
  binding.cameraProps.set(slotId, props);
  createPlayHelperMesh(scene, slotId, `actor${slotId}`, "camera", binding, undefined, undefined);
  const camera = binding.cameras.get(slotId)!;
  updateAuthoredCameraTransform(camera, position, rotation);
  return camera;
}

/** Forward of a camera pitched down by `pitch` and yawed right by `yaw` (left-handed, Y up). */
function lookDirection(pitch: number, yaw: number): Vector3 {
  return new Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
}

/** Up of that camera with no roll. */
function levelUp(pitch: number, yaw: number): Vector3 {
  return new Vector3(Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
}

/** Babylon's matrices are single precision: a vertical view's direction is only good to about 1e-4. */
function expectVector(actual: Vector3, expected: Vector3): void {
  expect([actual.x, actual.y, actual.z]).toEqual([
    expect.closeTo(expected.x, 3),
    expect.closeTo(expected.y, 3),
    expect.closeTo(expected.z, 3),
  ]);
}

function expectView(camera: Camera, position: Vector3, forward: Vector3, up: Vector3): void {
  camera.computeWorldMatrix();
  expectVector(camera.globalPosition, position);
  expectVector(camera.getDirection(Vector3.Forward()), forward);
  expectVector(camera.getDirection(Vector3.Up()), up);
}

function enableFreeCam(scene: Scene, binding: ReturnType<typeof createSnapshotSceneBinding>, mode: "2d" | "3d" = "3d") {
  const freeCam = createPlayFreeCamController(scene, { binding, mode });
  applyPlayFreeCamCommand(freeCam, { type: "setFreeCam", enabled: true });
  const camera = scene.activeCamera!;
  expect(camera.name).toBe(PLAY_FREE_CAM_NAME);
  return { freeCam, camera };
}

describe("free camera start pose", () => {
  it.each([
    ["pitched down and yawed", 0.6, 2.3],
    ["pitched steeply down", 1.45, -0.7],
    ["pitched up", -0.9, 0.4],
    ["looking straight down", Math.PI / 2, 0.9],
    ["looking straight up", -Math.PI / 2, -2.2],
  ])("starts at a possessed camera's current view when %s, without a render in between", (_name, pitch, yaw) => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const source = playCamera(scene, binding, 1, { fieldOfView: 50 }, new Vector3(4 * M, 3 * M, -7 * M), Quaternion.FromEulerAngles(pitch, yaw, 0));
    applyPossessCamera(scene, binding, 1);
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expectView(camera, new Vector3(4 * M, 3 * M, -7 * M), lookDirection(pitch, yaw), levelUp(pitch, yaw));
    expect(camera.fov).toBeCloseTo(source.fov, 6);
    expect(camera.mode).toBe(Camera.PERSPECTIVE_CAMERA);
    expect(camera.minZ).toBe(source.minZ);
    expect(camera.maxZ).toBe(source.maxZ);
    freeCam.dispose();
    engine.dispose();
  });

  it("starts where a camera is now, not where it was last drawn", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const source = playCamera(scene, binding, 1, {}, new Vector3(1 * M, 1 * M, 1 * M), Quaternion.Identity());
    applyPossessCamera(scene, binding, 1);
    // A draw caches the view; the game then moves the camera before the console command arrives.
    source.getViewMatrix();
    updateAuthoredCameraTransform(source, new Vector3(-6 * M, 2 * M, 9 * M), Quaternion.FromEulerAngles(0.3, -1.1, 0));
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expectView(camera, new Vector3(-6 * M, 2 * M, 9 * M), lookDirection(0.3, -1.1), levelUp(0.3, -1.1));
    freeCam.dispose();
    engine.dispose();
  });

  it("keeps the look direction and levels a rolled camera", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    playCamera(scene, binding, 1, {}, new Vector3(2 * M, 5 * M, 3 * M), Quaternion.FromEulerAngles(0.5, 0.8, 0.4));
    applyPossessCamera(scene, binding, 1);
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expectView(camera, new Vector3(2 * M, 5 * M, 3 * M), lookDirection(0.5, 0.8), levelUp(0.5, 0.8));
    freeCam.dispose();
    engine.dispose();
  });

  it("copies an orthographic camera's window in a 3D Scene", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const source = playCamera(
      scene, binding, 1, { projectionMode: "orthographic", orthographicSize: 3 * M },
      new Vector3(0, 8 * M, -8 * M), Quaternion.FromEulerAngles(Math.PI / 4, 0, 0),
    );
    applyPossessCamera(scene, binding, 1);
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoTop, camera.orthoBottom])
      .toEqual([source.orthoLeft, source.orthoRight, 3 * M, -3 * M]);
    expectView(camera, new Vector3(0, 8 * M, -8 * M), lookDirection(Math.PI / 4, 0), levelUp(Math.PI / 4, 0));
    freeCam.dispose();
    engine.dispose();
  });

  it("starts at a 2D camera's offset position and zoomed window", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const source = playCamera(
      scene, binding, 1, { projectionMode: "orthographic", orthographicSize: 2.5 * M },
      new Vector3(5 * M, -2 * M, -10 * M), Quaternion.Identity(),
    );
    applyPossessCamera(scene, binding, 1);
    const { freeCam, camera } = enableFreeCam(scene, binding, "2d");
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoTop, camera.orthoBottom])
      .toEqual([source.orthoLeft, source.orthoRight, 2.5 * M, -2.5 * M]);
    expectView(camera, new Vector3(5 * M, -2 * M, -10 * M), new Vector3(0, 0, 1), new Vector3(0, 1, 0));
    freeCam.dispose();
    engine.dispose();
  });

  it("starts at a view blend's current pose", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const from = playCamera(scene, binding, 1, {}, new Vector3(0, 2 * M, 0), Quaternion.FromEulerAngles(0, 0, 0));
    playCamera(scene, binding, 2, {}, new Vector3(10 * M, 2 * M, 0), Quaternion.FromEulerAngles(0, Math.PI / 2, 0));
    applyPossessCamera(scene, binding, 2);
    const blend = new ViewBlend(scene, captureView(from), 1, "linear");
    scene.activeCamera = blend.camera;
    expect(blend.update(0.5, binding.cameras.get(2)!)).toBe(true);
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expectView(camera, new Vector3(5 * M, 2 * M, 0), lookDirection(0, Math.PI / 4), levelUp(0, Math.PI / 4));
    freeCam.dispose();
    blend.dispose();
    engine.dispose();
  });

  it("starts at the default viewport camera's view", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const a = DEFAULT_CAMERA_ALPHA;
    const b = DEFAULT_CAMERA_BETA;
    const r = DEFAULT_CAMERA_RADIUS;
    const position = new Vector3(r * Math.cos(a) * Math.sin(b), r * Math.cos(b), r * Math.sin(a) * Math.sin(b));
    const forward = position.scale(-1 / r);
    const pitch = Math.asin(-forward.y);
    const yaw = Math.atan2(forward.x, forward.z);
    const { freeCam, camera } = enableFreeCam(scene, binding);
    expectView(camera, position, forward, levelUp(pitch, yaw));
    freeCam.dispose();
    engine.dispose();
  });
});

describe("applyPlayFreeCamCommand", () => {
  it("enables from setFreeCam and disables on possessCamera without consuming it", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "3d" });
    expect(
      applyPlayFreeCamCommand(freeCam, { type: "setFreeCam", enabled: true }),
    ).toBe(true);
    expect(freeCam.enabled()).toBe(true);
    expect(
      applyPlayFreeCamCommand(freeCam, { type: "possessCamera", slotId: 1 }),
    ).toBe(false);
    expect(freeCam.enabled()).toBe(false);
    disablePlayFreeCam(freeCam);
    expect(freeCam.enabled()).toBe(false);
    freeCam.dispose();
    engine.dispose();
  });
});

describe("attachPlayFreeCamInput", () => {
  it("flies with WASD and looks with pointer drag only while enabled", () => {
    // Keys are pressed at 0 on the clock of the frames below.
    onTestFinished(() => { vi.restoreAllMocks(); });
    vi.spyOn(performance, "now").mockReturnValue(0);
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "3d" });
    const canvas = new FakeCanvas();
    const keys = new FakeTarget();
    const frames: FrameRequestCallback[] = [];
    const input = attachPlayFreeCamInput(
      canvas as unknown as HTMLCanvasElement,
      freeCam,
      {
        mode: "3d",
        keyTarget: keys as unknown as EventTarget,
        requestFrame: (callback) => {
          frames.push(callback);
          return frames.length;
        },
        cancelFrame: () => {},
      },
    );
    keys.emit("keydown", { code: "KeyW", target: { tagName: "BODY" } });
    frames[0]?.(0);
    frames[1]?.(1000);
    expect(scene.activeCamera?.name).not.toBe(PLAY_FREE_CAM_NAME);

    freeCam.setEnabled(true);
    const start = scene.activeCamera!.position.clone();
    keys.emit("keydown", { code: "KeyW", target: { tagName: "BODY" } });
    const afterEnable = frames.length;
    frames[afterEnable - 1]?.(0);
    frames[afterEnable]?.(50);
    expect(scene.activeCamera!.position.equalsWithEpsilon(start, 1e-4)).toBe(
      false,
    );
    expect(
      Vector3.Distance(scene.activeCamera!.position, start),
    ).toBeCloseTo(DEFAULT_FLY_SPEED * 0.05, 3);

    const beforeLook = (scene.activeCamera as UniversalCamera).rotationQuaternion?.clone();
    canvas.emit("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 1, clientX: 160, clientY: 80 });
    expect(
      (scene.activeCamera as UniversalCamera).rotationQuaternion?.equalsWithEpsilon(
        beforeLook!,
        1e-6,
      ),
    ).toBe(false);

    freeCam.setEnabled(false);
    const restored = scene.activeCamera!.position.clone();
    keys.emit("keydown", { code: "KeyW", target: { tagName: "BODY" } });
    frames.at(-1)?.(0);
    frames.at(-1)?.(1000);
    expect(scene.activeCamera!.position.equalsWithEpsilon(restored, 1e-4)).toBe(
      true,
    );
    input.dispose();
    freeCam.dispose();
    engine.dispose();
  });

  it("requires fresh keys and pointer gestures after input ownership resets", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const freeCam = createPlayFreeCamController(scene, { binding: createSnapshotSceneBinding() });
    freeCam.setEnabled(true);
    const canvas = new FakeCanvas();
    const keys = new FakeTarget();
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    const input = attachPlayFreeCamInput(canvas as unknown as HTMLCanvasElement, freeCam, {
      keyTarget: keys as unknown as EventTarget,
      requestFrame: callback => { frames.set(++nextFrame, callback); return nextFrame; },
      cancelFrame: id => { frames.delete(id); },
    });
    keys.emit("keydown", { code: "KeyW", repeat: false });
    canvas.emit("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    input.reset();
    const camera = scene.activeCamera as UniversalCamera;
    const position = camera.position.clone(), rotation = camera.rotationQuaternion!.clone();
    keys.emit("keydown", { code: "KeyW", repeat: true });
    canvas.emit("pointermove", { pointerId: 1, clientX: 180, clientY: 140 });
    expect(frames.size).toBe(0);
    expect(camera.position.equals(position)).toBe(true);
    expect(camera.rotationQuaternion!.equals(rotation)).toBe(true);
    keys.emit("keyup", { code: "KeyW" });
    keys.emit("keydown", { code: "KeyW", repeat: false });
    expect(frames.size).toBe(1);
    canvas.emit("pointerdown", { pointerId: 2, clientX: 100, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 2, clientX: 180, clientY: 140 });
    expect(camera.rotationQuaternion!.equals(rotation)).toBe(false);
    input.dispose(); freeCam.dispose(); engine.dispose();
  });

  it("looks right on pointer drag right and up on pointer drag up", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "3d" });
    const canvas = new FakeCanvas();
    freeCam.setEnabled(true);
    const input = attachPlayFreeCamInput(
      canvas as unknown as HTMLCanvasElement,
      freeCam,
      { mode: "3d" },
    );
    const camera = scene.activeCamera as UniversalCamera;
    camera.computeWorldMatrix();
    const right = camera.getDirection(Vector3.Right()).clone();
    const up = camera.getDirection(Vector3.Up()).clone();
    const forwardBefore = camera.getDirection(Vector3.Forward()).clone();

    canvas.emit("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 1, clientX: 180, clientY: 100 });
    camera.computeWorldMatrix();
    const afterYaw = camera.getDirection(Vector3.Forward());
    expect(
      Vector3.Dot(afterYaw.subtract(forwardBefore), right),
    ).toBeGreaterThan(0);

    canvas.emit("pointermove", { pointerId: 1, clientX: 180, clientY: 40 });
    camera.computeWorldMatrix();
    const afterPitch = camera.getDirection(Vector3.Forward());
    expect(Vector3.Dot(afterPitch.subtract(afterYaw), up)).toBeGreaterThan(0);

    input.dispose();
    freeCam.dispose();
    engine.dispose();
  });

  it("stops pitch short of vertical so the view never flips", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const freeCam = createPlayFreeCamController(scene, { binding: createSnapshotSceneBinding(), mode: "3d" });
    freeCam.setEnabled(true);
    const camera = scene.activeCamera as UniversalCamera;
    for (const delta of [1, 1, 1, -1, -1, -1, -1, -1, -1]) {
      freeCam.look(0.3, delta);
      camera.computeWorldMatrix();
      expect(camera.getDirection(Vector3.Up()).y).toBeGreaterThan(0);
    }
    freeCam.dispose();
    engine.dispose();
  });

  it("pans XY from pointer drag in 2D", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "2d" });
    const canvas = new FakeCanvas();
    freeCam.setEnabled(true);
    const start = scene.activeCamera!.position.clone();
    const input = attachPlayFreeCamInput(
      canvas as unknown as HTMLCanvasElement,
      freeCam,
      { mode: "2d" },
    );
    canvas.emit("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 1, clientX: 200, clientY: 50 });
    expect(scene.activeCamera!.position.x).toBeCloseTo(start.x - 1 * M);
    expect(scene.activeCamera!.position.y).toBeCloseTo(start.y + 0.5 * M);
    input.dispose();
    freeCam.dispose();
    engine.dispose();
  });

  it("leaves a gizmo-owned pointer gesture out of camera input until a fresh down", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const freeCam = createPlayFreeCamController(scene, { binding: createSnapshotSceneBinding(), mode: "2d" });
    const canvas = new FakeCanvas();
    freeCam.setEnabled(true);
    let gizmoOwns = true;
    const input = attachPlayFreeCamInput(canvas as unknown as HTMLCanvasElement, freeCam,
      { mode: "2d", blockPointer: () => gizmoOwns });
    const start = scene.activeCamera!.position.clone();
    canvas.emit("pointerdown", { pointerId: 1, clientX: 10, clientY: 10 });
    expect(input.isInteracting()).toBe(false);
    gizmoOwns = false;
    canvas.emit("pointermove", { pointerId: 1, clientX: 80, clientY: 30 });
    expect(scene.activeCamera!.position.equals(start)).toBe(true);
    canvas.emit("pointerup", { pointerId: 1 });
    canvas.emit("pointerdown", { pointerId: 2, clientX: 10, clientY: 10 });
    expect(input.isInteracting()).toBe(true);
    canvas.emit("pointermove", { pointerId: 2, clientX: 80, clientY: 30 });
    expect(scene.activeCamera!.position.equals(start)).toBe(false);
    input.dispose(); freeCam.dispose(); engine.dispose();
  });

  it("pinch-zooms 2D ortho and does not pan while two pointers are down", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const binding = createSnapshotSceneBinding();
    const freeCam = createPlayFreeCamController(scene, { binding, mode: "2d" });
    const canvas = new FakeCanvas();
    freeCam.setEnabled(true);
    const camera = scene.activeCamera as UniversalCamera;
    const start = camera.position.clone();
    const startTop = camera.orthoTop ?? 5;
    const input = attachPlayFreeCamInput(
      canvas as unknown as HTMLCanvasElement,
      freeCam,
      { mode: "2d" },
    );
    canvas.emit("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    canvas.emit("pointerdown", { pointerId: 2, clientX: 200, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 1, clientX: 50, clientY: 100 });
    canvas.emit("pointermove", { pointerId: 2, clientX: 250, clientY: 100 });
    expect(camera.orthoTop).toBeCloseTo(startTop / 2);
    expect(camera.position.equalsWithEpsilon(start, 1e-4)).toBe(true);
    input.dispose();
    freeCam.dispose();
    engine.dispose();
  });
});
