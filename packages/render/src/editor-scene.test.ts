import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  createDefaultSpritePayload,
  createDefaultTilemapPayload,
  embedGlbExternalImages,
  encodeGlbJsonBin,
  normalizeTilesetPayload,
  textureSpriteId,
} from "@haptic/assets";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  type SerializedScene,
} from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { isEngineDefaultMaterial } from "./default-material";
import {
  createEditorCamera,
  DEFAULT_CAMERA_RADIUS,
  TWO_D_ALPHA,
  TWO_D_BETA,
} from "./editor-camera";
import {
  MAX_CAMERA_RADIUS,
  MIN_CAMERA_RADIUS,
  readEditorCameraSessionState,
} from "./editor-camera-state";
import { worldPositionFromCanvas } from "./editor-place";
import { EditorSceneSync } from "./editor-scene-sync";
import { glbContainerLoadCount, accountedGeometryBytesForScene } from "./glb-anim";
import { encodeSharedMeshGlb, encodeTriangleGlb, encodeUvHierarchyGlb, encodeUvSphereGlb } from "./glb-test-fixtures";
import { visualMeshes } from "./visual-meshes";
import {
  CAMERA_BOUNDS_LINE_WIDTH,
  CAMERA_BOUNDS_MESH_NAME,
  createEditorGrid,
  GRID_MESH_NAME,
  gridCoverageWorld,
  gridEdgeFadeRange,
  gridHeightFadeRange,
  gridMacroOffsets,
  snapGridOrigin,
} from "./editor-grid";
import {
  createGizmoHost,
  gizmoAxisEnabledFlags,
  GIZMO_COLLIDER_SCALE,
  GIZMO_END_CAP_SCALE,
  GIZMO_ROTATION_COLLIDER_THICKNESS,
  GIZMO_ROTATION_THICKNESS,
  GIZMO_SHAFT_THICKNESS,
} from "./gizmo-host";
import { FontRegistry, type FontFaceLike } from "./font-registry";
import type { MeshAssetContext } from "./mesh-assets";
import { RenderScheduler } from "./render-scheduler";
import { isEditorModelPlaceholder } from "./glb-anim";
import { isColliderVisualMesh } from "./collider-visual";
import {
  editorComponentMeshName,
  editorMeshName,
  isEditorActorOrigin,
} from "./scene-loader";
import { RENDERING_GROUP } from "./sorting";
import { configureOverlayPaintOrder, drawsInOverlayPaintOrder, OverlayPaintOrder } from "./overlay-paint-order";
import { overlayVisualStyle } from "./overlay-visual-style";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";

function kenneyMannequinGlb(): Uint8Array {
  const dir = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../../engine-content/kenney-assets/Mannequin",
  );
  return embedGlbExternalImages(
    new Uint8Array(readFileSync(join(dir, "mannequin.glb"))),
    {
      "Textures/texture-d.png": new Uint8Array(
        readFileSync(join(dir, "mannequin.png")),
      ),
    },
  );
}

const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
  [];

function createHandle() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

function sceneWith(actors: SerializedScene["actors"]): SerializedScene {
  return { ...createDefaultScene(), actors };
}

function listedActiveMeshes(scene: {
  render: () => void;
  getActiveMeshes: () => { data: unknown[]; length: number };
}): unknown[] {
  scene.render();
  const active = scene.getActiveMeshes();
  return active.data.slice(0, active.length);
}

afterEach(() => {
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.scene.dispose();
    handle?.engine.dispose();
  }
});

describe("editor camera controller", () => {
  it("starts in perspective and switches to an orthographic 2D camera", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    expect(controller.camera.mode).toBe(0);

    controller.setMode("2d");
    expect(controller.mode).toBe("2d");
    expect(controller.camera.mode).toBe(1);
    expect(controller.camera.alpha).toBeCloseTo(TWO_D_ALPHA);
    expect(controller.camera.beta).toBeCloseTo(TWO_D_BETA);
  });

  it("places the 2D camera at negative Z looking toward +Z", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    // The arc camera derives its position from alpha/beta/radius when the view
    // matrix is next built.
    controller.camera.getViewMatrix();
    const position = controller.camera.position;
    expect(position.z).toBeLessThan(0);
    expect(Math.abs(position.x)).toBeLessThan(0.001);
    expect(Math.abs(position.y)).toBeLessThan(0.001);
    expect(scene.useRightHandedSystem).toBe(false);
  });

  it("refuses to orbit in 2D but still pans and zooms", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    const alpha = controller.camera.alpha;

    controller.orbit(1, 1);
    expect(controller.camera.alpha).toBeCloseTo(alpha);

    const before = controller.orthoHalfHeight();
    controller.zoom(2);
    expect(controller.orthoHalfHeight()).toBeCloseTo(before / 2);

    controller.pan(1, 0);
    expect(controller.camera.target.x).not.toBe(0);
  });

  it("looks in place in 3D without moving the camera position", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.camera.getViewMatrix();
    const positionBefore = controller.camera.position.clone();
    const alphaBefore = controller.camera.alpha;

    controller.look(0.3, 0.1);
    controller.camera.getViewMatrix();

    expect(controller.camera.alpha).not.toBeCloseTo(alphaBefore, 5);
    expect(controller.camera.position.x).toBeCloseTo(positionBefore.x, 5);
    expect(controller.camera.position.y).toBeCloseTo(positionBefore.y, 5);
    expect(controller.camera.position.z).toBeCloseTo(positionBefore.z, 5);
  });

  it("orbits around the target in 3D when pivotAroundCenter is on", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.setPivotAroundCenter(true);
    controller.camera.getViewMatrix();
    const targetBefore = controller.camera.target.clone();
    const positionBefore = controller.camera.position.clone();
    const alphaBefore = controller.camera.alpha;

    controller.look(0.3, 0.1);
    controller.camera.getViewMatrix();

    expect(controller.pivotAroundCenter).toBe(true);
    expect(controller.camera.alpha).not.toBeCloseTo(alphaBefore, 5);
    expect(controller.camera.target.x).toBeCloseTo(targetBefore.x, 5);
    expect(controller.camera.target.y).toBeCloseTo(targetBefore.y, 5);
    expect(controller.camera.target.z).toBeCloseTo(targetBefore.z, 5);
    expect(controller.camera.position.x).not.toBeCloseTo(positionBefore.x, 5);
  });

  it("refuses to orbit in 2D even when pivotAroundCenter is on", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.setPivotAroundCenter(true);
    const alpha = controller.camera.alpha;

    controller.look(1, 1);
    expect(controller.camera.alpha).toBeCloseTo(alpha);
    expect(controller.camera.alpha).toBeCloseTo(TWO_D_ALPHA);
    expect(controller.camera.beta).toBeCloseTo(TWO_D_BETA);
  });

  it("keeps the 3D camera eye when framing a new target without a radius", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.camera.getViewMatrix();
    const eyeBefore = controller.camera.position.clone();
    const target = new Vector3(3, 4, 5);

    controller.frame(target);
    controller.camera.getViewMatrix();

    expect(controller.camera.target.x).toBeCloseTo(3, 5);
    expect(controller.camera.target.y).toBeCloseTo(4, 5);
    expect(controller.camera.target.z).toBeCloseTo(5, 5);
    expect(controller.camera.position.x).toBeCloseTo(eyeBefore.x, 4);
    expect(controller.camera.position.y).toBeCloseTo(eyeBefore.y, 4);
    expect(controller.camera.position.z).toBeCloseTo(eyeBefore.z, 4);
    expect(controller.camera.radius).toBeCloseTo(
      Vector3.Distance(eyeBefore, target),
      4,
    );
  });

  it("does not alias the 3D orbit target to a live mesh position", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    const mesh = MeshBuilder.CreateBox("frame-alias", { size: 1 }, scene);
    mesh.position.set(4, 1, 2);
    mesh.computeWorldMatrix(true);

    controller.frame(mesh.getAbsolutePosition());
    expect(controller.camera.target).not.toBe(mesh.getAbsolutePosition());

    mesh.position.set(20, 8, -6);
    mesh.computeWorldMatrix(true);
    controller.camera.getViewMatrix();

    expect(controller.camera.target.x).toBeCloseTo(4, 5);
    expect(controller.camera.target.y).toBeCloseTo(1, 5);
    expect(controller.camera.target.z).toBeCloseTo(2, 5);
  });

  it("rebuilds 3D framing when the same point is framed again with a radius", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.camera.radius = 3;
    const point = new Vector3(2, 0, 1);

    controller.frame(point);
    controller.camera.radius = MIN_CAMERA_RADIUS;
    controller.frame(point, DEFAULT_CAMERA_RADIUS);
    controller.camera.getViewMatrix();

    expect(controller.camera.radius).toBeCloseTo(DEFAULT_CAMERA_RADIUS, 5);
    expect(
      Vector3.Distance(controller.camera.position, controller.camera.target),
    ).toBeCloseTo(DEFAULT_CAMERA_RADIUS, 4);
  });

  it("still pans the 2D target when framing", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.frame(new Vector3(6, -3, 0));
    expect(controller.camera.target.x).toBeCloseTo(6, 5);
    expect(controller.camera.target.y).toBeCloseTo(-3, 5);
  });

  it("refuses to look in 2D", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.look(1, 1);
    expect(controller.camera.alpha).toBeCloseTo(TWO_D_ALPHA);
    expect(controller.camera.beta).toBeCloseTo(TWO_D_BETA);
  });

  it("flies forward along the look direction in 3D", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.camera.getViewMatrix();
    const positionBefore = controller.camera.position.clone();
    const forward = controller.camera.getDirection(Vector3.Forward()).normalize();

    controller.fly(2, 0);
    controller.camera.getViewMatrix();

    const moved = controller.camera.position.subtract(positionBefore);
    expect(moved.length()).toBeCloseTo(2, 4);
    expect(moved.normalize().dot(forward)).toBeCloseTo(1, 4);
  });

  it("flies as XY pan in 2D", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    const targetBefore = controller.camera.target.clone();

    controller.fly(3, 2);

    expect(controller.camera.target.x).toBeCloseTo(targetBefore.x + 2, 5);
    expect(controller.camera.target.y).toBeCloseTo(targetBefore.y + 3, 5);
  });

  it("keeps orthographic bounds aspect correct", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, {
      mode: "2d",
      orthoHalfHeight: 5,
    });
    controller.updateOrthoBounds(2);
    expect(controller.camera.orthoTop).toBe(5);
    expect(controller.camera.orthoRight).toBe(10);
    expect(controller.camera.orthoLeft).toBe(-10);
  });

  it("clamps perspective zoom to the radius limits", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.zoom(0.0001);
    expect(controller.camera.radius).toBeLessThanOrEqual(MAX_CAMERA_RADIUS);
  });

  it("keeps a known 2D world point under the cursor while zooming", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, {
      mode: "2d",
      orthoHalfHeight: 6,
    });
    controller.updateOrthoBounds(800 / 600);
    const canvas = { width: 800, height: 600 };
    const pivot = { x: 200, y: 150, ...canvas };
    const before = worldPositionFromCanvas(
      controller.camera,
      pivot.x,
      pivot.y,
      canvas,
      "2d",
    );

    controller.zoom(2, pivot);

    expect(controller.camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    const after = worldPositionFromCanvas(
      controller.camera,
      pivot.x,
      pivot.y,
      canvas,
      "2d",
    );
    expect(after[0]).toBeCloseTo(before[0], 4);
    expect(after[1]).toBeCloseTo(before[1], 4);
    expect(controller.orthoHalfHeight()).toBeCloseTo(3, 5);
  });

  it("dollies 3D along the view center without shifting the target or orientation", () => {
    const { scene, engine } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.look(0.35, 0.15);
    controller.camera.getViewMatrix();
    const alpha = controller.camera.alpha;
    const beta = controller.camera.beta;
    const radiusBefore = controller.camera.radius;
    const canvas = {
      width: engine.getRenderWidth(),
      height: engine.getRenderHeight(),
    };
    const pivot = { x: canvas.width * 0.25, y: canvas.height * 0.3, ...canvas };
    const targetBefore = controller.camera.target.clone();
    const eyeBefore = controller.camera.position.clone();

    controller.zoom(2, pivot);
    controller.camera.getViewMatrix();

    expect(controller.camera.alpha).toBeCloseTo(alpha, 5);
    expect(controller.camera.beta).toBeCloseTo(beta, 5);
    expect(controller.camera.radius).toBeCloseTo(radiusBefore / 2, 5);
    expect(controller.camera.target.equalsWithEpsilon(targetBefore)).toBe(true);
    const expectedEye = Vector3.Center(eyeBefore, targetBefore);
    expect(controller.camera.position.equalsWithEpsilon(expectedEye)).toBe(true);
  });

  it("clears ArcRotate inertia so look-in-place does not keep drifting", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.camera.inertialAlphaOffset = 0.4;
    controller.camera.inertialBetaOffset = -0.2;
    controller.camera.inertialRadiusOffset = 3;
    controller.look(0.1, 0);
    expect(controller.camera.inertialAlphaOffset).toBe(0);
    expect(controller.camera.inertialBetaOffset).toBe(0);
    expect(controller.camera.inertialRadiusOffset).toBe(0);
  });

  it("invalidates the scheduler when the camera moves", () => {
    const { scene } = createHandle();
    const scheduler = new RenderScheduler();
    const invalidate = vi.spyOn(scheduler, "invalidate");
    const controller = createEditorCamera(scene, { scheduler });
    invalidate.mockClear();

    controller.orbit(0.1, 0);
    controller.pan(1, 1);
    controller.frame(new Vector3(1, 2, 3), 4);

    expect(invalidate).toHaveBeenCalledTimes(3);
    expect(invalidate).toHaveBeenCalledWith("camera");
  });

  it("restores 3D orbit, radius, and target after a 2D detour", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.look(0.4, 0.2);
    controller.zoom(2);
    controller.frame(new Vector3(3, 4, 5));
    const alpha = controller.camera.alpha;
    const beta = controller.camera.beta;
    const radius = controller.camera.radius;
    const target = controller.camera.target.clone();

    controller.setMode("2d");
    controller.frame(new Vector3(-8, 2, 0));
    controller.setMode("3d");

    expect(controller.camera.alpha).toBeCloseTo(alpha, 5);
    expect(controller.camera.beta).toBeCloseTo(beta, 5);
    expect(controller.camera.radius).toBeCloseTo(radius, 5);
    expect(controller.camera.target.x).toBeCloseTo(target.x, 5);
    expect(controller.camera.target.y).toBeCloseTo(target.y, 5);
    expect(controller.camera.target.z).toBeCloseTo(target.z, 5);
  });

  it("restores 2D pan and ortho zoom after a 3D detour", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.frame(new Vector3(6, -3, 0));
    controller.zoom(2);
    const target = controller.camera.target.clone();
    const halfHeight = controller.orthoHalfHeight();

    controller.setMode("3d");
    controller.frame(new Vector3(1, 1, 1), 12);
    controller.setMode("2d");

    expect(controller.camera.target.x).toBeCloseTo(target.x, 5);
    expect(controller.camera.target.y).toBeCloseTo(target.y, 5);
    expect(controller.orthoHalfHeight()).toBeCloseTo(halfHeight, 5);
  });

  it("keeps 3D and 2D targets independent after both modes have been visited", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.frame(new Vector3(5, 6, 7), 10);

    controller.setMode("2d");
    controller.frame(new Vector3(-3, 4, 0));

    controller.setMode("3d");
    expect(controller.camera.target.x).toBeCloseTo(5, 5);
    expect(controller.camera.target.y).toBeCloseTo(6, 5);
    expect(controller.camera.target.z).toBeCloseTo(7, 5);

    controller.setMode("2d");
    expect(controller.camera.target.x).toBeCloseTo(-3, 5);
    expect(controller.camera.target.y).toBeCloseTo(4, 5);
  });

  it("pins look to the 2D convention on the first switch from 3D", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.look(0.5, 0.2);

    controller.setMode("2d");

    expect(controller.camera.alpha).toBeCloseTo(TWO_D_ALPHA);
    expect(controller.camera.beta).toBeCloseTo(TWO_D_BETA);
  });

  it("restores pixel-perfect zoom when returning to 2D", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.setCanvasHeight(600);
    controller.setPixelPerfect({ pixelsPerUnit: 100 });
    controller.zoom(2);
    expect(controller.pixelZoom()).toBe(2);

    controller.setMode("3d");
    controller.setMode("2d");

    expect(controller.pixelZoom()).toBe(2);
    expect(controller.orthoHalfHeight()).toBe(1.5);
  });

  it("exports 3D live pose and stored 2D pose for a remounted controller", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.look(0.4, 0.2);
    controller.zoom(2);
    controller.frame(new Vector3(3, 4, 5));
    const alpha = controller.camera.alpha;
    const beta = controller.camera.beta;
    const radius = controller.camera.radius;
    const target3d = controller.camera.target.clone();

    controller.setMode("2d");
    controller.frame(new Vector3(-8, 2, 0));
    controller.zoom(2);
    const target2d = controller.camera.target.clone();
    const halfHeight = controller.orthoHalfHeight();

    controller.setMode("3d");
    const exported = controller.exportSessionState();

    const remounted = createEditorCamera(scene, { mode: "3d" });
    remounted.importSessionState(exported);

    expect(remounted.camera.alpha).toBeCloseTo(alpha, 5);
    expect(remounted.camera.beta).toBeCloseTo(beta, 5);
    expect(remounted.camera.radius).toBeCloseTo(radius, 5);
    expect(remounted.camera.target.x).toBeCloseTo(target3d.x, 5);
    expect(remounted.camera.target.y).toBeCloseTo(target3d.y, 5);
    expect(remounted.camera.target.z).toBeCloseTo(target3d.z, 5);

    remounted.setMode("2d");
    expect(remounted.camera.target.x).toBeCloseTo(target2d.x, 5);
    expect(remounted.camera.target.y).toBeCloseTo(target2d.y, 5);
    expect(remounted.orthoHalfHeight()).toBeCloseTo(halfHeight, 5);
  });

  it("exports 2D live pose and stored 3D pose for a remounted controller", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.frame(new Vector3(6, -3, 0));
    controller.zoom(2);
    const target2d = controller.camera.target.clone();
    const halfHeight = controller.orthoHalfHeight();

    controller.setMode("3d");
    controller.look(0.3, 0.1);
    controller.frame(new Vector3(1, 1, 1), 12);
    const alpha = controller.camera.alpha;
    const beta = controller.camera.beta;
    const radius = controller.camera.radius;
    const target3d = controller.camera.target.clone();

    controller.setMode("2d");
    const exported = controller.exportSessionState();

    const remounted = createEditorCamera(scene, { mode: "2d" });
    remounted.importSessionState(exported);

    expect(remounted.camera.target.x).toBeCloseTo(target2d.x, 5);
    expect(remounted.camera.target.y).toBeCloseTo(target2d.y, 5);
    expect(remounted.orthoHalfHeight()).toBeCloseTo(halfHeight, 5);

    remounted.setMode("3d");
    expect(remounted.camera.alpha).toBeCloseTo(alpha, 5);
    expect(remounted.camera.beta).toBeCloseTo(beta, 5);
    expect(remounted.camera.radius).toBeCloseTo(radius, 5);
    expect(remounted.camera.target.x).toBeCloseTo(target3d.x, 5);
    expect(remounted.camera.target.y).toBeCloseTo(target3d.y, 5);
    expect(remounted.camera.target.z).toBeCloseTo(target3d.z, 5);
  });

  it("leaves a default camera alone when importing null session state", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    const alpha = controller.camera.alpha;
    const beta = controller.camera.beta;
    const radius = controller.camera.radius;
    const target = controller.camera.target.clone();

    controller.importSessionState(null);

    expect(controller.camera.alpha).toBeCloseTo(alpha, 5);
    expect(controller.camera.beta).toBeCloseTo(beta, 5);
    expect(controller.camera.radius).toBeCloseTo(radius, 5);
    expect(controller.camera.target.x).toBeCloseTo(target.x, 5);
    expect(controller.camera.target.y).toBeCloseTo(target.y, 5);
    expect(controller.camera.target.z).toBeCloseTo(target.z, 5);
  });

  it("resets a moved 3D camera to the pose a new viewport opens with, for both mode slots", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.setMode("2d");
    controller.frame(new Vector3(9, -4, 0));
    controller.zoom(3);
    controller.setMode("3d");
    controller.look(0.7, -0.3);
    controller.frame(new Vector3(5, 6, 7), 40);

    controller.reset();

    expect(controller.camera.alpha).toBeCloseTo(-Math.PI / 2, 6);
    expect(controller.camera.beta).toBeCloseTo(Math.PI / 2.5, 6);
    expect(controller.camera.radius).toBe(1200);
    expect(controller.camera.target.asArray()).toEqual([0, 0, 0]);
    // The 2D slot is reset too, so switching shows the default 2D view rather than the old pan and zoom.
    controller.setMode("2d");
    expect(controller.camera.target.asArray()).toEqual([0, 0, 0]);
    expect(controller.orthoHalfHeight()).toBe(600);
  });

  it("resets a panned and zoomed 2D camera to the origin at 100% zoom", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "2d" });
    controller.setPixelPerfect({ pixelsPerUnit: 16 });
    controller.pan(4, -2);
    controller.zoom(2.5);
    controller.setPixelPerfect(null);
    controller.zoom(4);

    controller.reset();

    expect(controller.camera.target.x).toBe(0);
    expect(controller.camera.target.y).toBe(0);
    expect(controller.orthoHalfHeight()).toBe(600);
    expect(controller.pixelZoom()).toBe(1);
    expect(controller.camera.alpha).toBeCloseTo(TWO_D_ALPHA, 6);
  });

  it("restores a remembered state read back from stored JSON", () => {
    const { scene } = createHandle();
    const controller = createEditorCamera(scene, { mode: "3d" });
    controller.look(0.2, 0.1);
    controller.frame(new Vector3(2, 3, 4), 2000);
    const stored = JSON.parse(JSON.stringify(controller.exportSessionState())) as unknown;

    const remounted = createEditorCamera(scene, { mode: "3d" });
    remounted.importSessionState(readEditorCameraSessionState(stored));

    expect(remounted.camera.radius).toBeCloseTo(2000, 6);
    expect(remounted.camera.target.asArray()).toEqual([2, 3, 4]);
    expect(remounted.camera.alpha).toBeCloseTo(controller.camera.alpha, 6);
  });
});

describe("readEditorCameraSessionState", () => {
  const pose3d = { target: { x: 1, y: 2, z: 3 }, alpha: 0.5, beta: 1, radius: 2000 };
  const pose2d = { target: { x: -4, y: 5, z: 0 }, orthoHalfHeight: 3, pixelZoom: 2 };

  it("keeps complete poses of finite numbers", () => {
    expect(readEditorCameraSessionState({ pose3d, pose2d })).toEqual({ pose3d, pose2d });
  });

  it.each([
    ["a NaN target", { pose3d: { ...pose3d, target: { x: Number.NaN, y: 0, z: 0 } }, pose2d: null }],
    ["a zero orbit distance", { pose3d: { ...pose3d, radius: 0 }, pose2d: null }],
    ["a zero 2D zoom", { pose3d: null, pose2d: { ...pose2d, orthoHalfHeight: 0 } }],
    ["a missing pixel zoom", { pose3d: null, pose2d: { target: pose2d.target, orthoHalfHeight: 3 } }],
    ["a string angle", { pose3d: { ...pose3d, alpha: "1" }, pose2d: null }],
    ["no poses", { pose3d: null, pose2d: null }],
    ["not an object", 42],
  ])("ignores %s", (_case, value) => {
    expect(readEditorCameraSessionState(value)).toBeNull();
  });

  it("drops only the invalid slot and clamps limits", () => {
    expect(readEditorCameraSessionState({
      pose3d: { ...pose3d, beta: 4, radius: 1_000_000 },
      pose2d: { ...pose2d, pixelZoom: -1 },
    })).toEqual({ pose3d: { ...pose3d, beta: Math.PI - 0.01, radius: MAX_CAMERA_RADIUS }, pose2d: null });
  });
});

describe("EditorSceneSync", () => {

  it("clears a 2D scene to its Environment colour from its first apply, as 3D does", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    const withColour = (viewportMode: "2d" | "3d", environmentColor: [number, number, number]) => ({
      ...createDefaultScene(),
      viewportMode,
      settings: { ...createDefaultScene().settings, environmentColor },
      actors: [],
    });
    const clear = () => [scene.clearColor.r, scene.clearColor.g, scene.clearColor.b, scene.clearColor.a];
    sync.apply(withColour("2d", [0.2, 0.4, 0.6]));
    expect(clear()).toEqual([0.2, 0.4, 0.6, 1].map((value) => expect.closeTo(value, 6)));
    // An edit in 2D shows at once, and toggling to 3D and back changes nothing.
    sync.apply(withColour("2d", [0.5, 0.1, 0]));
    expect(clear()).toEqual([0.5, 0.1, 0, 1].map((value) => expect.closeTo(value, 6)));
    sync.apply(withColour("3d", [0.5, 0.1, 0]));
    sync.apply(withColour("2d", [0.5, 0.1, 0]));
    expect(clear()).toEqual([0.5, 0.1, 0, 1].map((value) => expect.closeTo(value, 6)));
    sync.dispose();
  });

  it("clears a SceneLayer editor viewport to opaque black", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply({
      ...createDefaultScene(),
      viewportMode: "2d",
      overlayEditor: true,
      settings: {
        ...createDefaultScene().settings,
        environmentColor: [0, 0, 0],
      },
      actors: [],
    });
    expect(scene.clearColor.r).toBe(0);
    expect(scene.clearColor.g).toBe(0);
    expect(scene.clearColor.b).toBe(0);
    expect(scene.clearColor.a).toBe(1);
  });

  it("omits MeshComponent collision dashes until Show Collisions is on", () => {
    const { scene } = createHandle();
    createEditorCamera(scene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    const crate = createActor("crate", "Crate", {
      components: [createMeshComponent("mesh", "box", "simple")],
    });
    sync.apply(sceneWith([crate]));
    const mesh = sync.meshForActor("crate");
    const hasDash = () =>
      Boolean(
        mesh
          ?.getChildMeshes()
          .some((child) => child instanceof Mesh && isColliderVisualMesh(child)),
      );
    expect(hasDash()).toBe(false);
    sync.setDrawMeshCollision(true);
    expect(hasDash()).toBe(true);
    expect(listedActiveMeshes(scene).some((entry) =>
      entry instanceof Mesh && entry.name.includes(":mesh-collider:")
    )).toBe(true);
    sync.setDrawMeshCollision(false);
    expect(hasDash()).toBe(false);
    expect(listedActiveMeshes(scene).some((entry) =>
      entry instanceof Mesh && entry.name.includes(":mesh-collider:")
    )).toBe(false);
  });

  it("scopes collider selection and Show Collisions to each editor scene", () => {
    const { scene } = createHandle();
    const otherScene = createHandle().scene;
    createEditorCamera(scene, { mode: "3d" });
    createEditorCamera(otherScene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    const other = new EditorSceneSync(otherScene);
    const document = sceneWith([
      createActor("parent", "Parent"),
      createActor("child", "Child", {
        parentId: "parent",
        components: [{ id: "collider", classId: "ColliderComponent", properties: {} }],
      }),
    ]);
    const drawnDashes = (target = scene) => listedActiveMeshes(target).filter(
      (entry) => entry instanceof Mesh && entry.name.includes(":dash:"),
    );
    sync.apply(document);
    other.apply(document);
    expect(drawnDashes()).toHaveLength(0);
    sync.setCollisionSelection({ selectedActorIds: ["parent"] });
    expect(drawnDashes().length).toBeGreaterThan(0);
    expect(drawnDashes(otherScene)).toHaveLength(0);
    sync.setCollisionSelection({ selectedActorIds: [] });
    expect(drawnDashes()).toHaveLength(0);
    sync.setDrawMeshCollision(true);
    expect(drawnDashes().length).toBeGreaterThan(0);
    expect(drawnDashes(otherScene)).toHaveLength(0);
    sync.setDrawMeshCollision(false);
    expect(drawnDashes()).toHaveLength(0);
    sync.setCollisionSelection({ selectedActorIds: [], selectedComponentIds: ["collider"] });
    expect(drawnDashes().length).toBeGreaterThan(0);
    sync.apply(document);
    expect(drawnDashes().length).toBeGreaterThan(0);
  });

  it("hides collider dashes without hiding attached mesh components and restores selection after rebuilds", () => {
    const { scene } = createHandle();
    createEditorCamera(scene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    const document = sceneWith([
      createActor("actor", "Actor", {
        components: [
          { id: "collider", classId: "ColliderComponent", properties: {} },
          { ...createMeshComponent("mesh", "box"), parentId: "collider" },
        ],
      }),
    ]);
    const drawnDashes = () => listedActiveMeshes(scene).filter(
      (entry) => entry instanceof Mesh && entry.name.includes(":dash:"),
    );
    sync.apply(document);
    expect(drawnDashes()).toHaveLength(0);
    expect(listedActiveMeshes(scene)).toContain(
      scene.getMeshByName(editorComponentMeshName("actor", "mesh")),
    );
    sync.setCollisionSelection({ selectedActorIds: ["actor"] });
    expect(drawnDashes().length).toBeGreaterThan(0);
    sync.setMeshAssets({ pixelsPerUnit: 32 });
    expect(drawnDashes().length).toBeGreaterThan(0);
    sync.apply({ ...document, actors: document.actors.map((actor) => ({ ...actor, visible: false })) });
    expect(drawnDashes()).toHaveLength(0);
    sync.setDrawMeshCollision(true);
    expect(drawnDashes()).toHaveLength(0);
    sync.apply(document);
    expect(drawnDashes().length).toBeGreaterThan(0);
  });

  it("does not draw MeshComponent collision dashes in a 2D world when Show Collisions is on", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply({
      ...createDefaultScene("2d"),
      actors: [
        createActor("crate", "Crate", {
          components: [createMeshComponent("mesh", "box")],
        }),
      ],
    });
    sync.setDrawMeshCollision(true);
    const mesh = sync.meshForActor("crate");
    expect(
      mesh
        ?.getChildMeshes()
        .some((child) => child instanceof Mesh && isColliderVisualMesh(child)),
    ).toBe(false);
  });

  it("creates, updates and removes meshes incrementally", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);

    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [createMeshComponent("c1", "box")] }),
        createActor("b", "B"),
      ]),
    );
    const meshA = sync.meshForActor("a");
    expect(meshA).not.toBeNull();
    expect(sync.actorCount()).toBe(2);

    sync.apply(
      sceneWith([
        createActor("a", "A", {
          transform: {
            position: [4, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [createMeshComponent("c1", "box")],
        }),
      ]),
    );

    // The surviving actor keeps its mesh instead of being rebuilt.
    expect(sync.meshForActor("a")).toBe(meshA);
    expect(meshA!.position.x).toBe(4);
    expect(sync.meshForActor("b")).toBeNull();
    expect(sync.actorCount()).toBe(1);
  });

  it("rebuilds a mesh when its mesh kind changes", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [createMeshComponent("c1", "box")] }),
      ]),
    );
    const before = sync.meshForActor("a");
    sync.apply(
      sceneWith([
        createActor("a", "A", {
          components: [createMeshComponent("c1", "sphere")],
        }),
      ]),
    );
    expect(sync.meshForActor("a")).not.toBe(before);
  });

  it("rebuilds a box proxy into a light billboard when LightComponent is added", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    const before = sync.meshForActor("a");
    expect(before!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    sync.apply(
      sceneWith([
        createActor("a", "A", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { intensity: 1, color: [0, 1, 0.4], lightKind: "point" },
            },
          ],
        }),
      ]),
    );
    const after = sync.meshForActor("a");
    expect(after).not.toBe(before);
    expect(after!.billboardMode).toBe(Mesh.BILLBOARDMODE_NONE);
    const icon = after!
      .getChildMeshes()
      .find((mesh) => (mesh.metadata as { editorBillboard?: string } | null)?.editorBillboard === "point_light");
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(
      (icon!.metadata as { editorBillboard?: string }).editorBillboard,
    ).toBe("point_light");
  });

  it("keeps a light billboard active when its authored color changes without requesting shadows", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("a", "A", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { intensity: 1, color: [1, 1, 1], lightKind: "point" },
            },
          ],
        }),
      ]),
    );
    const mesh = sync.meshForActor("a");
    const icon = mesh!
      .getChildMeshes()
      .find((entry) => (entry.metadata as { editorBillboard?: string } | null)?.editorBillboard === "point_light");
    sync.apply(
      sceneWith([
        createActor("a", "A", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { intensity: 1, color: [1, 0, 0], lightKind: "point" },
            },
          ],
        }),
      ]),
    );
    expect(sync.meshForActor("a")).toBe(mesh);
    expect(unlitBinding(icon!).color).toEqual([1, 1, 1]);
    expect(icon!.metadata.editorBillboardStatus).toBe("Active: This Light Is Operating as Configured.");
  });

  it("rebuilds a box proxy into a sprite quad when SpriteComponent is added", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    const before = sync.meshForActor("a");
    sync.apply(
      sceneWith([
        createActor("a", "A", {
          components: [
            {
              id: "sprite",
              classId: "SpriteComponent",
              properties: { assetGuid: null, sortingLayer: "Default", orderInLayer: 0 },
            },
          ],
        }),
      ]),
    );
    const after = sync.meshForActor("a");
    expect(after).not.toBe(before);
    expect(after?.name).toContain("a");
  });

  it("applies and updates parenting", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
      ]),
    );
    expect(sync.meshForActor("child")!.parent).toBe(sync.meshForActor("parent"));

    sync.apply(
      sceneWith([createActor("parent", "Parent"), createActor("child", "Child")]),
    );
    expect(sync.meshForActor("child")!.parent).toBeNull();
  });

  it("maps a picked mesh name back to its actor", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    expect(sync.actorForMesh(editorMeshName("a"))).toBe("a");
    expect(sync.actorForMesh(editorMeshName("missing"))).toBeNull();
    expect(sync.actorForMesh("actor-2")).toBeNull();
  });

  it("keeps the actor origin at actor.transform while component meshes use locals", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    const box = createMeshComponent("box", "box");
    const sphere = {
      ...createMeshComponent("sphere", "sphere"),
      transform: {
        position: [3, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    sync.apply(
      sceneWith([
        createActor("hero", "Hero", {
          transform: {
            position: [10, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [box, sphere],
        }),
      ]),
    );
    const root = sync.meshForActor("hero");
    expect(root?.position.x).toBe(10);
    expect(sync.actorForMesh(editorComponentMeshName("hero", "sphere"))).toBe(
      "hero",
    );
    const sphereMesh = scene.getMeshByName(
      editorComponentMeshName("hero", "sphere"),
    );
    expect(sphereMesh?.parent).toBe(root);
    expect(sphereMesh?.position.x).toBe(3);
    expect(
      sync.visualMeshesForActor("hero").map((mesh) => mesh.name),
    ).toEqual([
      editorComponentMeshName("hero", "box"),
      editorComponentMeshName("hero", "sphere"),
    ]);
  });

  it("parents a nested child actor origin to the parent actor origin", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    const sphere = {
      ...createMeshComponent("sphere", "sphere"),
      transform: {
        position: [2, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    sync.apply(
      sceneWith([
        createActor("parent", "Parent", {
          components: [createMeshComponent("box", "box")],
        }),
        createActor("child", "Child", {
          parentId: "parent",
          transform: {
            position: [4, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [sphere],
        }),
      ]),
    );
    const parentRoot = sync.meshForActor("parent");
    const childRoot = sync.meshForActor("child");
    expect(childRoot?.parent).toBe(parentRoot);
    expect(childRoot?.position.x).toBe(4);
    const childSphere = scene.getMeshByName(
      editorComponentMeshName("child", "sphere"),
    );
    expect(childSphere?.parent).toBe(childRoot);
    expect(childSphere?.position.x).toBe(2);
  });

  it("maps a tilemap chunk child name back to the actor", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("ground", "Ground", {
          components: [
            {
              id: "tm",
              classId: "TilemapComponent",
              properties: { assetGuid: "map-1" },
            },
          ],
        }),
      ]),
    );
    expect(
      sync.actorForMesh("editorActor:ground:layer-1:0:0"),
    ).toBe("ground");
  });

  it("marks the viewport dirty on every applied edit", () => {
    const { scene } = createHandle();
    const scheduler = new RenderScheduler();
    const invalidate = vi.spyOn(scheduler, "invalidate");
    const sync = new EditorSceneSync(scene, scheduler);
    sync.apply(sceneWith([createActor("a", "A")]));
    expect(invalidate).toHaveBeenCalledWith("asset");
  });

  it("disposes every mesh it owns", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A"), createActor("b", "B")]));
    sync.dispose();
    expect(sync.actorCount()).toBe(0);
    expect(scene.getMeshByName(editorMeshName("a"))).toBeNull();
  });

  it("keeps mesh identity when setMeshAssets is called with equivalent payloads", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    const bytes = new Uint8Array([1, 2, 3, 4]);
    sync.setMeshAssets({
      textureBytes: new Map([["tex-1", bytes]]),
      spritePayloads: new Map(),
    });
    const afterFirst = sync.meshForActor("a");
    expect(afterFirst).not.toBeNull();

    sync.setMeshAssets({
      textureBytes: new Map([["tex-1", bytes]]),
      spritePayloads: new Map(),
    });
    expect(sync.meshForActor("a")).toBe(afterFirst);
    expect(afterFirst!.isDisposed()).toBe(false);
  });

  it("restores default sprite ordering when collected sorting layers are explicitly empty", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("sprite", "Sprite", {
      components: [{ id: "visual", classId: "SpriteComponent", properties: { sortingLayer: "Default" } }],
    })]));
    const originalOrder = sync.meshForActor("sprite")!.alphaIndex;
    sync.setMeshAssets({ sortingLayers: ["Default", "Front"] });
    expect(sync.meshForActor("sprite")!.alphaIndex).not.toBe(originalOrder);
    sync.setMeshAssets({ sortingLayers: [] });
    expect(sync.meshForActor("sprite")!.alphaIndex).toBe(originalOrder);
  });

  it("draws Sprites in a Scene Layer view in the bands Play draws them in: Background with the 2D elements, Default above", () => {
    const { scene } = createHandle();
    configureOverlayPaintOrder(scene, new OverlayPaintOrder(), RENDERING_GROUP.background);
    const sync = new EditorSceneSync(scene);
    const sprite = (id: string, sortingLayer: string) => createActor(id, id, { classId: "SceneLayerActor",
      components: [{ id: "visual", classId: "SpriteComponent", properties: { sortingLayer, orderInLayer: 3 } }] });
    const panel = createActor("panel", "Panel", { classId: "SceneLayerActor", components: [{ id: "quad", classId: "2DTextureComponent", properties: {} }] });
    const layers = ["back", "default", "front", "ui"].map((id, index) => sprite(id, ["Background", "Default", "Foreground", "UI"][index]!));
    sync.apply(sceneWith([panel, ...layers]));
    const visual = (id: string) => sync.visualMeshesForActor(id)[0]!;
    const group = (id: string) => visual(id).renderingGroupId;
    // Play's layer Scene: 2D elements and Background Sprites in the ordered background group, each later Sorting Layer
    // in its own group (`renderingGroupForLayer`).
    const playBands = [RENDERING_GROUP.background, RENDERING_GROUP.background, RENDERING_GROUP.world, RENDERING_GROUP.foreground, RENDERING_GROUP.ui];
    expect([group("panel"), group("back"), group("default"), group("front"), group("ui")]).toEqual(playBands);
    expect(drawsInOverlayPaintOrder(visual("panel"))).toBe(true);
    expect(drawsInOverlayPaintOrder(visual("back"))).toBe(true);
    expect(drawsInOverlayPaintOrder(visual("default"))).toBe(false);
    // Applied again (an edit), the bands stay where they are.
    sync.apply(sceneWith([structuredClone(panel), ...layers.map((actor) => structuredClone(actor))]));
    expect([group("panel"), group("back"), group("default"), group("front"), group("ui")]).toEqual(playBands);
  });

  it("draws a faded container's opaque, cut-out and blended descendants at their own Opacity times the container's, and follows a re-edit", () => {
    const { scene } = createHandle();
    configureOverlayPaintOrder(scene, new OverlayPaintOrder(), RENDERING_GROUP.background);
    const sync = new EditorSceneSync(scene);
    const card = (opacity: number) => createActor("card", "Card", { classId: "SceneLayerActor", components: [
      { id: "box", classId: "2DVerticalBoxComponent", properties: { opacity } },
    ] });
    const child = (id: string, opacity: number) => createActor(id, id, { classId: "SceneLayerActor", parentId: "card",
      components: [{ id: "visual", classId: "2DTextureComponent", properties: { opacity } }] });
    // Opaque (1) and blended (0.5) children; a grandchild under an actor with two components, one attached under the other.
    const panel = createActor("panel", "Panel", { classId: "SceneLayerActor", parentId: "card", components: [
      { id: "surface", classId: "2DTextureComponent", properties: { opacity: 0.5 } },
      { id: "label", classId: "2DTextComponent", parentId: "surface", properties: { text: "A", opacity: 1 } },
    ] });
    const grandchild = createActor("deep", "Deep", { classId: "SceneLayerActor", parentId: "panel",
      components: [{ id: "visual", classId: "2DTextureComponent", properties: {} }] });
    // A 2D Background Blur blends by the same effective Opacity.
    const frost = createActor("frost", "Frost", { classId: "SceneLayerActor", parentId: "card",
      components: [{ id: "visual", classId: "2DBackgroundBlurComponent", properties: { opacity: 0.8 } }] });
    sync.apply(sceneWith([card(0.5), child("opaque", 1), child("blended", 0.5), panel, grandchild, frost]));
    const opacity = (actorId: string, componentId?: string) => {
      const mesh = componentId
        ? sync.visualMeshesForActor(actorId).find((entry) => entry.name === editorComponentMeshName(actorId, componentId))!
        : sync.visualMeshesForActor(actorId)[0]!;
      return overlayVisualStyle(mesh).opacity;
    };
    expect(opacity("opaque")).toBe(0.5);
    expect(opacity("blended")).toBe(0.25);
    expect(opacity("panel", "surface")).toBe(0.25);
    expect(opacity("panel", "label")).toBe(0.25);
    expect(opacity("deep")).toBe(0.25);
    expect(opacity("frost")).toBeCloseTo(0.4);
    sync.apply(sceneWith([card(1), child("opaque", 1), child("blended", 0.5), panel, grandchild, frost]));
    expect(opacity("opaque")).toBe(1);
    expect(opacity("blended")).toBe(0.5);
    expect(opacity("deep")).toBe(0.5);
    expect(opacity("frost")).toBeCloseTo(0.8);
  });

  it("rebuilds meshes when setMeshAssets payloads actually change", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A", { components: [{ id: "c", classId: "2DTextureComponent", properties: { textureGuid: "tex-1" } }] })]));
    sync.setMeshAssets({
      textureBytes: new Map([["tex-1", new Uint8Array([1, 2, 3, 4])]]),
    });
    const before = sync.meshForActor("a");
    sync.setMeshAssets({
      textureBytes: new Map([["tex-1", new Uint8Array([9, 9, 9, 9, 9])]]),
    });
    const after = sync.meshForActor("a");
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    expect(before!.isDisposed()).toBe(true);
  });

  describe("an install that changed", () => {
    const visual = (classId: string, properties: Record<string, unknown>) => [{ id: "c", classId, properties }];
    const actors = [
      createActor("crate", "Crate", { components: [createMeshComponent("c", "box")] }),
      createActor("hero", "Hero", { components: visual("SpriteComponent", { assetGuid: "hero-sprite" }) }),
      createActor("door", "Door", { components: visual("SpriteComponent", { assetGuid: textureSpriteId("door-texture") }) }),
      createActor("ground", "Ground", { components: visual("TilemapComponent", { assetGuid: "map" }) }),
      createActor("photo", "Photo", { components: visual("2DTextureComponent", { textureGuid: "photo-texture" }) }),
      createActor("caption", "Caption", { components: visual("2DRichTextComponent", { text: "Taken [img=photo-texture] here" }) }),
      createActor("sign", "Sign", { components: visual("2DTextComponent", { text: "Exit" }) }),
    ];
    const sprite = { ...createDefaultSpritePayload(), textureGuid: "hero-texture", width: 8, height: 8 };
    const tileset = normalizeTilesetPayload({ textureGuid: "atlas-texture" });
    const textures = ["hero", "door", "photo", "atlas"].map((name, index): [string, Uint8Array] => [`${name}-texture`, new Uint8Array([index, 1, 2, 3])]);
    const installed: MeshAssetContext = {
      pixelsPerUnit: 16,
      fontCssStack: "sans-serif",
      textureBytes: new Map(textures),
      spritePayloads: new Map([["hero-sprite", sprite]]),
      tilesets: new Map([["tiles", tileset]]),
      tilemaps: new Map([["map", { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }] }]]),
    };
    const edited = (guid: string) => ({ textureBytes: new Map([...textures, [guid, new Uint8Array([9, 9])] as const]) });

    it.each<[string, Partial<MeshAssetContext>, string[]]>([
      ["a Sprite's Texture", edited("hero-texture"), ["hero"]],
      ["a Sprite", { spritePayloads: new Map([["hero-sprite", { ...sprite, pivot: { x: 0, y: 0 } }]]) }, ["hero"]],
      ["a Texture shown as a Sprite", edited("door-texture"), ["door"]],
      ["a Tileset's Texture", edited("atlas-texture"), ["ground"]],
      ["a Tileset", { tilesets: new Map([["tiles", { ...tileset, tileWidth: 8 }]]) }, ["ground"]],
      ["a Texture an image and a text show", edited("photo-texture"), ["photo", "caption"]],
      ["that Texture, by removing it", { textureBytes: new Map(textures.filter(([guid]) => guid !== "photo-texture")) }, ["photo", "caption"]],
      ["the Default Font", { fontCssStack: "serif" }, ["caption", "sign"]],
      ["Pixels per Unit", { pixelsPerUnit: 32 }, ["hero", "door", "ground"]],
      ["only an asset nothing draws", edited("new-texture"), []],
    ])("%s rebuilds the actors that draw it and keeps the others' meshes", (_name, change, rebuilt) => {
      const { scene } = createHandle();
      const sync = new EditorSceneSync(scene);
      sync.setMeshAssets(installed);
      sync.apply(sceneWith(actors));
      const before = actors.map((actor) => sync.meshForActor(actor.id));
      expect(sync.setMeshAssets({ ...installed, ...change })).toBe(rebuilt.length > 0);
      expect(actors.filter((actor, index) => sync.meshForActor(actor.id) !== before[index]).map((actor) => actor.id)).toEqual(rebuilt);
    });
  });

  it("builds a 2D Text again at the next install when its Font loaded after it was drawn, and nothing else", async () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    const install = () => sync.setMeshAssets({ fontCssStackByGuid: new Map([["title-font", '"Title", sans-serif']]) });
    install();
    sync.apply(sceneWith([
      createActor("title", "Title", { components: [{ id: "c", classId: "2DTextComponent", properties: { text: "Hi", fontAssetGuid: "title-font" } }] }),
      createActor("crate", "Crate", { components: [createMeshComponent("c", "box")] }),
    ]));
    const [title, crate] = [sync.meshForActor("title"), sync.meshForActor("crate")];
    expect(install()).toBe(false);

    const face: FontFaceLike = { family: "Title", load: () => Promise.resolve(face) };
    const fonts = new FontRegistry({ create: () => face, add: () => {} });
    await fonts.register({ guid: "title-font", family: "Title", bytes: new Uint8Array([1]) });
    expect(install()).toBe(true);
    expect(sync.meshForActor("title")).not.toBe(title);
    expect(sync.meshForActor("crate")).toBe(crate);
    expect(install()).toBe(false);
  });

  it("serializes a Tilemap payload once across installs while its revision holds, and rebuilds when the revision moves", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A", { components: [{ id: "c", classId: "TilemapComponent", properties: { assetGuid: "map" } }] })]));
    let serialized = 0;
    // The host re-reads and re-normalizes payloads, so each install brings new objects.
    const install = (cell: number, revision: string) => sync.setMeshAssets({
      tilemaps: new Map([["map", { toJSON: () => { serialized += 1; return { cell }; } } as never]]),
      payloadRevisions: new Map([["map", revision]]),
    });

    expect(install(1, "r1")).toBe(true);
    const built = sync.meshForActor("a");
    serialized = 0;
    expect(install(1, "r1")).toBe(false);
    sync.replaceTextureEncodings(new Map(), []);
    expect(serialized).toBe(0);
    expect(sync.meshForActor("a")).toBe(built);

    expect(install(2, "r2")).toBe(true);
    expect(serialized).toBe(1);
    expect(sync.meshForActor("a")).not.toBe(built);
    expect(built!.isDisposed()).toBe(true);
  });

  it("uses an empty named root for a Model instead of baking the first primitive", () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    const root = sync.meshForActor("a");
    expect(root?.name).toBe(editorMeshName("a"));
    expect(root?.getTotalVertices()).toBe(0);
    expect(root?.isPickable).toBe(false);
    expect(root?.isVisible).toBe(false);
  });

  it("lists drawn glTF parts for outline, not the hidden Model placeholder", async () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    const root = sync.meshForActor("a");
    await sync.whenEditorModelsReady();
    const visuals = sync.visualMeshesForActor("a");
    expect(visuals.length).toBeGreaterThan(0);
    expect(visuals.some((part) => part.getTotalVertices() > 0)).toBe(true);
    expect(visuals.some((part) => isEditorModelPlaceholder(part))).toBe(false);
    expect(visuals).not.toContain(root);
  });

  it("loads every Model MeshComponent of an actor, after a primitive and through a staged replacement", async () => {
    const { scene } = createHandle();
    const box = createMeshComponent("box", "box");
    const first = createMeshComponent("first", "box");
    first.properties.assetGuid = "model-1";
    const second = createMeshComponent("second", "box");
    second.properties.assetGuid = "model-2";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()], ["model-2", encodeTriangleGlb()]]),
    });
    const modelTriangles = (componentId: string) =>
      visualMeshes(scene.getMeshByName(editorComponentMeshName("hero", componentId))!).filter((part) => part.getTotalVertices() === 3);
    sync.apply(sceneWith([createActor("hero", "Hero", { components: [box, first] })]));
    await sync.whenEditorModelsReady();
    await vi.waitFor(() => expect(modelTriangles("first").length).toBeGreaterThan(0));
    // Adding a second Model rebuilds the actor's visual; it publishes once both parts load.
    sync.apply(sceneWith([createActor("hero", "Hero", { components: [box, first, second] })]));
    await sync.whenEditorModelsReady();
    await vi.waitFor(() => {
      expect(modelTriangles("first").length).toBeGreaterThan(0);
      expect(modelTriangles("second").length).toBeGreaterThan(0);
    });
  });

  it("binds each Model MeshComponent's own Materials, not a sibling's slots or override", async () => {
    const { scene } = createHandle();
    const slotA = new StandardMaterial("slot-a", scene);
    const slotB = new StandardMaterial("slot-b", scene);
    const red = new StandardMaterial("red", scene);
    const box = createMeshComponent("box", "box");
    box.properties.materialGuid = "red";
    const first = createMeshComponent("first", "box");
    first.properties.assetGuid = "model-1";
    const second = createMeshComponent("second", "box");
    second.properties.assetGuid = "model-2";
    const materials = new Map([["mat-a", slotA], ["mat-b", slotB], ["red", red]]);
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: (guid) => materials.get(guid) ?? null });
    const payload = (materialGuid: string) => ({ skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true,
      materialSlots: [{ index: 0, name: "Mat", materialGuid }] });
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()], ["model-2", encodeTriangleGlb()]]),
      modelPayloads: new Map([["model-1", payload("mat-a")], ["model-2", payload("mat-b")]]) as never,
    });
    const modelTriangles = (componentId: string) =>
      visualMeshes(scene.getMeshByName(editorComponentMeshName("hero", componentId))!).filter((part) => part.getTotalVertices() === 3);
    sync.apply(sceneWith([createActor("hero", "Hero", { components: [box, first, second] })]));
    await sync.whenEditorModelsReady();
    await vi.waitFor(() => {
      expect(modelTriangles("first").length).toBeGreaterThan(0);
      expect(modelTriangles("second").length).toBeGreaterThan(0);
    });
    for (const part of modelTriangles("first")) expect(part.material).toBe(slotA);
    for (const part of modelTriangles("second")) expect(part.material).toBe(slotB);
  });

  it("reports one Model's failed load through readiness without an unhandled rejection", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { scene } = createHandle();
    const first = createMeshComponent("first", "box");
    first.properties.assetGuid = "good";
    const second = createMeshComponent("second", "box");
    second.properties.assetGuid = "broken";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["good", encodeTriangleGlb()], ["broken", encodeGlbJsonBin({ asset: { version: "99.0" } }, new Uint8Array())]]),
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      sync.apply(sceneWith([createActor("hero", "Hero", { components: [first, second] })]));
      await expect(sync.whenEditorModelsReady()).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it("hides and locks every part of a loaded Model, including parts drawn as instances of a shared mesh", async () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("model-mesh", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({ modelBytes: new Map([["model-1", encodeSharedMeshGlb()]]) });
    const actor = createActor("hero", "Hero", { components: [mesh] });
    sync.apply(sceneWith([actor]));
    await sync.whenEditorModelsReady();
    // Babylon only selects a mesh that is isVisible, and picks only isPickable ones.
    const parts = () =>
      sync.meshForActor("hero")!.getChildMeshes(false).filter((part) => part.getTotalVertices() > 0);
    const shown = () => parts().filter((part) => part.isVisible).map((part) => part.name);
    const pickable = () => parts().filter((part) => part.isPickable).map((part) => part.name);
    // The fixture's second node is the case at stake: an InstancedMesh part.
    expect(parts().filter((part) => part instanceof InstancedMesh)).toHaveLength(1);
    expect(shown()).toHaveLength(2);
    expect(pickable()).toHaveLength(2);

    sync.apply(sceneWith([{ ...actor, visible: false }]));
    expect(shown()).toEqual([]);

    sync.apply(sceneWith([{ ...actor, locked: true }]));
    expect(shown()).toHaveLength(2);
    expect(pickable()).toEqual([]);
  });

  it("loads the Model GLB under the MeshComponent child when a collider forces an origin", async () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("prefab-mesh", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    sync.apply(
      sceneWith([
        createActor("hero", "Mannequin", {
          components: [
            mesh,
            {
              id: "col",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "capsule", radius: 0.5, halfHeight: 1 },
              },
            },
          ],
        }),
      ]),
    );
    await sync.whenEditorModelsReady();
    const origin = sync.meshForActor("hero");
    expect(origin).not.toBeNull();
    expect(isEditorActorOrigin(origin!)).toBe(true);
    const componentRoot = scene.getMeshByName(
      editorComponentMeshName("hero", "prefab-mesh"),
    );
    expect(componentRoot).not.toBeNull();
    expect(isEditorModelPlaceholder(componentRoot!)).toBe(true);
    expect(componentRoot!.isPickable).toBe(false);
    await vi.waitFor(() => {
      expect(visualMeshes(componentRoot!).length).toBeGreaterThan(0);
    });
    for (const part of visualMeshes(componentRoot!)) {
      expect(part.isDescendantOf(componentRoot!)).toBe(true);
      expect(part.isPickable).toBe(true);
    }
    expect(
      origin!
        .getChildMeshes(true)
        .filter((child) => child.getTotalVertices() > 0)
        .every((child) => child === componentRoot || child.parent === origin),
    ).toBe(true);
    expect(
      visualMeshes(componentRoot!).some((part) => part.parent === origin),
    ).toBe(false);
    expect(
      sync
        .visualMeshesForActor("hero")
        .some((part) => part.getTotalVertices() > 0 && part !== componentRoot),
    ).toBe(true);
  });

  it("keeps the actor root when model bytes arrive after the first apply", async () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    const root = sync.meshForActor("a");
    expect(root?.getTotalVertices()).toBe(0);
    expect(root?.isDisposed()).toBe(false);

    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    expect(sync.meshForActor("a")).toBe(root);
    expect(root!.isDisposed()).toBe(false);
    await vi.waitFor(() => {
      expect(visualMeshes(root!).length).toBeGreaterThan(0);
    });
  });

  it("resolves whenEditorModelsReady immediately when the scene has no models", async () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [createMeshComponent("c1", "box")] }),
      ]),
    );
    await expect(sync.whenEditorModelsReady()).resolves.toBeUndefined();
  });

  it("whenEditorModelsReady waits until pending GLB instantiations finish", async () => {
    const { scene } = createHandle();
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    const root = sync.meshForActor("a");
    await sync.whenEditorModelsReady();
    expect(visualMeshes(root!).length).toBeGreaterThan(0);
  });

  it("loads a Model guid once for two actors on the same scene", async () => {
    const { scene } = createHandle();
    const bytes = encodeTriangleGlb();
    const meshA = createMeshComponent("c1", "box");
    meshA.properties.assetGuid = "shared-model";
    const meshB = createMeshComponent("c1", "box");
    meshB.properties.assetGuid = "shared-model";
    const sync = new EditorSceneSync(scene);
    sync.setMeshAssets({
      modelBytes: new Map([["shared-model", bytes]]),
    });
    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [meshA] }),
        createActor("b", "B", { components: [meshB] }),
      ]),
    );
    await vi.waitFor(() => {
      expect(visualMeshes(sync.meshForActor("a")!).length).toBeGreaterThan(0);
      expect(visualMeshes(sync.meshForActor("b")!).length).toBeGreaterThan(0);
    });
    expect(glbContainerLoadCount(scene)).toBe(1);
    expect(accountedGeometryBytesForScene(scene)).toBeGreaterThan(0);
  });

  it("binds MeshComponent.materialGuid onto the visual mesh", () => {
    const { scene } = createHandle();
    const assigned = new StandardMaterial("mat-rock", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-rock" ? assigned : null),
    });
    sync.apply(
      sceneWith([createActor("a", "A", { components: [mesh] })]),
    );
    const visual = sync.visualMeshesForActor("a")[0];
    expect(visual).toBeDefined();
    expect(visual?.material).toBe(assigned);
    expect(sync.meshForActor("a")?.material).toBe(assigned);
  });

  it("binds a User Interface 2DMaterialComponent.materialGuid onto the overlay plane, and leaves its look for another domain", () => {
    const { scene } = createHandle();
    const assigned = new StandardMaterial("mat-hud", scene);
    assigned.metadata = { materialDomain: "ui" };
    const surface = new StandardMaterial("mat-surface", scene);
    surface.metadata = { materialDomain: "surface" };
    let resolved: StandardMaterial = assigned;
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-hud" ? resolved : null),
    });
    const banner = sceneWith([
      createActor("banner", "Banner", {
        classId: "SceneLayerActor",
        components: [
          {
            id: "mat",
            classId: "2DMaterialComponent",
            properties: { materialGuid: "mat-hud", hitTest: "ignore" },
          },
        ],
      }),
    ]);
    sync.apply(banner);
    expect(sync.meshForActor("banner")?.material).toBe(assigned);
    // The same asset edited into the Surface domain: the plane draws its white unlit fallback, never the surface.
    resolved = surface;
    sync.apply(structuredClone(banner));
    const plane = sync.meshForActor("banner")!;
    expect(isUnlitMaterial(plane.material)).toBe(true);
    expect(unlitBinding(plane).color).toEqual([1, 1, 1]);
  });

  it("binds a 2D Panel's or 2D Material's User Interface Material to its own surface, never to child actors or other components", () => {
    const { scene } = createHandle();
    const card = new StandardMaterial("mat-card", scene);
    card.metadata = { materialDomain: "ui" };
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: (guid) => (guid === "mat-card" ? card : null) });
    const surface = (id: string, classId: string) => ({ id, classId, properties: classId === "2DPanelComponent"
      ? { source: "material", materialGuid: "mat-card" } : { materialGuid: "mat-card" } });
    for (const classId of ["2DPanelComponent", "2DMaterialComponent"]) {
      sync.apply(sceneWith([
        // One surface alone on its actor (the root is its visual) and one beside a 2D Texture on the same actor.
        createActor("card", "Card", { classId: "SceneLayerActor", components: [surface("panel", classId)] }),
        createActor("icon", "Icon", { classId: "SceneLayerActor", parentId: "card", components: [
          { id: "image", classId: "2DTextureComponent", properties: { tint: [0, 1, 0, 1] } },
        ] }),
        createActor("pair", "Pair", { classId: "SceneLayerActor", components: [
          surface("back", classId),
          { id: "front", classId: "2DTextureComponent", properties: {} },
        ] }),
      ]));
      const drawn = (actorId: string) => [sync.meshForActor(actorId)!, ...sync.visualMeshesForActor(actorId)];
      expect(sync.meshForActor("card")!.material, classId).toBe(card);
      expect(drawn("icon").some((mesh) => mesh.material === card), classId).toBe(false);
      expect(drawn("icon").some((mesh) => isUnlitMaterial(mesh.material)), classId).toBe(true);
      const pair = drawn("pair");
      expect(pair.find((mesh) => mesh.name.endsWith("back"))?.material, classId).toBe(card);
      expect(isUnlitMaterial(pair.find((mesh) => mesh.name.endsWith("front"))?.material ?? null), classId).toBe(true);
    }
  });

  it("binds MeshComponent.materialGuid on a Prefab-shaped one-component actor", () => {
    const { scene } = createHandle();
    const assigned = new StandardMaterial("mat-rock", scene);
    const mesh = createMeshComponent("prefab-mesh", "box");
    mesh.properties.materialGuid = "mat-rock";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-rock" ? assigned : null),
    });
    sync.apply(
      sceneWith([
        createActor("prefab-root", "Prefab Root", {
          components: [
            {
              id: "prefab-root-marker",
              classId: "MeshComponent",
              properties: { meshKind: "pivot", assetGuid: null },
            },
          ],
        }),
        createActor("prefab-mesh", "MeshComponent", {
          components: [mesh],
        }),
      ]),
    );
    expect(sync.visualMeshesForActor("prefab-mesh")[0]?.material).toBe(assigned);
  });

  it("rebinds a reused mesh when resolveMaterial starts succeeding", () => {
    const { scene } = createHandle();
    const assigned = new StandardMaterial("mat-rock", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const actor = createActor("a", "A", { components: [mesh] });
    let resolved: StandardMaterial | null = null;
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-rock" ? resolved : null),
    });
    sync.apply(sceneWith([actor]));
    const visual = sync.meshForActor("a");
    expect(visual?.material).not.toBe(assigned);
    resolved = assigned;
    sync.apply(sceneWith([actor]));
    expect(sync.meshForActor("a")).toBe(visual);
    expect(visual?.material).toBe(assigned);
  });

  it("clears a bound material when materialGuid is emptied and skips pivot markers", () => {
    const { scene } = createHandle();
    const assigned = new StandardMaterial("mat-rock", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-rock";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-rock" ? assigned : null),
    });
    sync.apply(
      sceneWith([createActor("a", "A", { components: [mesh] })]),
    );
    expect(sync.meshForActor("a")?.material).toBe(assigned);
    mesh.properties.materialGuid = null;
    sync.apply(
      sceneWith([createActor("a", "A", { components: [mesh] })]),
    );
    const cleared = sync.meshForActor("a");
    expect(cleared?.material).not.toBe(assigned);
    expect(cleared?.material).toBeNull();
    expect(isEngineDefaultMaterial(scene.defaultMaterial)).toBe(true);

    const pivot = createMeshComponent("marker", "pivot");
    pivot.properties.materialGuid = "mat-rock";
    sync.apply(
      sceneWith([
        createActor("prefab-root", "Prefab Root", { components: [pivot] }),
      ]),
    );
    const pivotMesh = sync.meshForActor("prefab-root");
    expect(pivotMesh?.material).not.toBe(assigned);
    expect(isUnlitMaterial(pivotMesh?.material)).toBe(true);
  });

  it("applies Model defaults, scene overrides, explicit None and a default reset without editing model slots", async () => {
    const { scene } = createHandle();
    const slotMat = new StandardMaterial("slot-mat", scene);
    const meshMat = new StandardMaterial("mesh-mat", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => {
        if (guid === "mat-slot") return slotMat;
        if (guid === "mat-mesh") return meshMat;
        return null;
      },
    });
    sync.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
      modelPayloads: new Map([
        [
          "model-1",
          {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [
              { index: 0, name: "Hero Mat", materialGuid: "mat-slot" },
            ],
          },
        ],
      ]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    await vi.waitFor(() => {
      expect(sync.meshForActor("a")?.visibility).toBe(0);
      expect(sync.meshForActor("a")?.getChildMeshes().length).toBeGreaterThan(0);
    });
    const visible = sync
      .meshForActor("a")!
      .getChildMeshes()
      .filter((child) => child.visibility > 0 && child.getTotalVertices() > 0);
    expect(visible.some((child) => child.material === slotMat)).toBe(true);

    mesh.properties.materialGuid = "mat-mesh";
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    expect(sync.meshForActor("a")?.material).toBe(meshMat);
    for (const child of sync.meshForActor("a")!.getChildMeshes()) {
      expect(child.material).toBe(meshMat);
    }

    mesh.properties.materialGuid = null;
    mesh.properties.materialSource = "override";
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    expect(sync.meshForActor("a")!.getChildMeshes().every((child) => child.material === null)).toBe(true);

    mesh.properties.materialSource = "model";
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    expect(visible.every((child) => child.material === slotMat)).toBe(true);
  });

  it("keeps automatic LOD levels on their master's material through overrides and restores", async () => {
    const { scene } = createHandle();
    const override = new StandardMaterial("override", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "sphere-model";
    mesh.properties.materialGuid = "mat-override";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-override" ? override : null),
    });
    sync.setMeshAssets({
      modelBytes: new Map([["sphere-model", encodeUvSphereGlb()]]),
      modelPayloads: new Map([
        [
          "sphere-model",
          { skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true, materialSlots: [] },
        ],
      ]),
    });
    const apply = () => sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    apply();
    let part: Mesh | undefined;
    await vi.waitFor(() => {
      part = visualMeshes(sync.meshForActor("a")!)[0] as Mesh | undefined;
      expect(part?.getLODLevels().length).toBeGreaterThan(0);
    });
    // A material publication rebinds the override while the levels exist.
    sync.refreshMaterials();
    const levels = part!.getLODLevels().map((level) => level.mesh!);
    for (const lod of levels) expect(lod.material).toBe(override);
    mesh.properties.materialGuid = null;
    apply();
    expect(part!.material).not.toBe(override);
    for (const lod of levels) expect(lod.material).toBe(part!.material);
  });

  it("adopts every UV'd glTF part and applies slot 0 to all of them", async () => {
    const { scene } = createHandle();
    const override = new StandardMaterial("slot-0", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "hero-model";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-1" ? override : null),
    });
    sync.setMeshAssets({
      modelBytes: new Map([["hero-model", encodeUvHierarchyGlb()]]),
      modelPayloads: new Map([
        [
          "hero-model",
          {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [{ index: 0, name: "MatA", materialGuid: "mat-1" }],
          },
        ],
      ]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    await vi.waitFor(() => {
      const root = sync.meshForActor("a");
      expect(root).toBeDefined();
      expect(visualMeshes(root!).length).toBe(2);
    });
    const visuals = visualMeshes(sync.meshForActor("a")!);
    for (const part of visuals) {
      expect(part.getVerticesData(VertexBuffer.UVKind)?.length ?? 0).toBeGreaterThan(
        0,
      );
      expect(part.material).toBe(override);
    }
  });

  it("maps separate glTF materials to independent editor slots", async () => {
    const { scene } = createHandle();
    const slot0 = new StandardMaterial("slot-0", scene);
    const slot1 = new StandardMaterial("slot-1", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "hero-model";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) =>
        guid === "mat-a" ? slot0 : guid === "mat-b" ? slot1 : null,
    });
    sync.setMeshAssets({
      modelBytes: new Map([
        ["hero-model", encodeUvHierarchyGlb({ separateMaterials: true })],
      ]),
      modelPayloads: new Map([
        [
          "hero-model",
          {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [
              { index: 0, name: "MatA", materialGuid: "mat-a" },
              { index: 1, name: "MatB", materialGuid: "mat-b" },
            ],
          },
        ],
      ]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    await vi.waitFor(() => {
      const root = sync.meshForActor("a");
      expect(root).toBeDefined();
      expect(visualMeshes(root!).length).toBe(2);
    });
    const visuals = visualMeshes(sync.meshForActor("a")!);
    expect(visuals.find((part) => part.name === "part-a")?.material).toBe(slot0);
    expect(visuals.find((part) => part.name === "part-b")?.material).toBe(slot1);
  });

  it("keeps a model's override Material without announcing a change when its actor is applied again", async () => {
    const { scene } = createHandle();
    const slot = new StandardMaterial("slot-0", scene);
    const override = new StandardMaterial("override", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "hero-model";
    mesh.properties.materialGuid = "mat-override";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-1" ? slot : guid === "mat-override" ? override : null),
    });
    sync.setMeshAssets({
      modelBytes: new Map([["hero-model", encodeUvHierarchyGlb()]]),
      modelPayloads: new Map([["hero-model", {
        skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true,
        materialSlots: [{ index: 0, name: "MatA", materialGuid: "mat-1" }],
      }]]),
    });
    const authored = sceneWith([createActor("a", "A", { components: [mesh] })]);
    sync.apply(authored);
    await vi.waitFor(() => {
      const root = sync.meshForActor("a");
      expect(root).toBeDefined();
      expect(visualMeshes(root!).length).toBe(2);
    });
    await sync.whenEditorModelsReady();
    const parts = visualMeshes(sync.meshForActor("a")!);
    // The override replaces the slot Material.
    for (const part of parts) expect(part.material).toBe(override);
    const changed = vi.fn();
    for (const part of parts) part.onMaterialChangedObservable.add(changed);

    // The slot assignment and the override each assign in turn, but only a net change is announced.
    sync.apply(structuredClone(authored));
    const moved = structuredClone(authored);
    moved.actors[0]!.transform.position = [1, 2, 3];
    sync.apply(moved);
    expect(changed).not.toHaveBeenCalled();
    for (const part of parts) expect(part.material).toBe(override);

    // Dropping the override really changes the Material, once per part.
    const cleared = structuredClone(moved);
    cleared.actors[0]!.components[0]!.properties.materialGuid = null;
    sync.apply(cleared);
    for (const part of parts) expect(part.material).toBe(slot);
    expect(changed).toHaveBeenCalledTimes(parts.length);
  });

  it("keeps a loaded model's instance when its actor moves", async () => {
    const { scene } = createHandle();
    const slot = new StandardMaterial("slot-0", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "hero-model";
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: (guid) => (guid === "mat-1" ? slot : null) });
    sync.setMeshAssets({
      modelBytes: new Map([["hero-model", encodeUvHierarchyGlb()]]),
      modelPayloads: new Map([["hero-model", {
        skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true,
        materialSlots: [{ index: 0, name: "MatA", materialGuid: "mat-1" }],
      }]]),
    });
    const authored = sceneWith([createActor("a", "A", { components: [mesh] })]);
    sync.apply(authored);
    await vi.waitFor(() => {
      const root = sync.meshForActor("a");
      expect(root).toBeDefined();
      expect(visualMeshes(root!).length).toBe(2);
    });
    await sync.whenEditorModelsReady();
    const parts = visualMeshes(sync.meshForActor("a")!);

    const moved = structuredClone(authored);
    moved.actors[0]!.transform.position = [1, 2, 3];
    sync.apply(moved);
    await sync.whenEditorModelsReady();
    expect(visualMeshes(sync.meshForActor("a")!)).toEqual(parts);
    for (const part of parts) expect(part.isDisposed()).toBe(false);
  });

  it("adopts a pack GLB with UVs on every visual mesh and slot 0 on all parts", async () => {
    const { scene } = createHandle();
    const override = new StandardMaterial("slot-0", scene);
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "mannequin";
    const sync = new EditorSceneSync(scene, undefined, {
      resolveMaterial: (guid) => (guid === "mat-1" ? override : null),
    });
    sync.setMeshAssets({
      modelBytes: new Map([["mannequin", kenneyMannequinGlb()]]),
      modelPayloads: new Map([
        [
          "mannequin",
          {
            skeletonGuid: null,
            importScale: 1,
            simpleColliders: [],
            autoLod: true,
            materialSlots: [
              { index: 0, name: "texture-d", materialGuid: "mat-1" },
            ],
          },
        ],
      ]),
    });
    sync.apply(sceneWith([createActor("a", "A", { components: [mesh] })]));
    await vi.waitFor(() => {
      const root = sync.meshForActor("a");
      expect(root).toBeDefined();
      expect(visualMeshes(root!).length).toBeGreaterThan(1);
    });
    const visuals = visualMeshes(sync.meshForActor("a")!);
    for (const part of visuals) {
      expect(part.getVerticesData(VertexBuffer.UVKind)?.length ?? 0).toBeGreaterThan(
        0,
      );
      expect(part.material).toBe(override);
    }
  });
});

describe("editor grid", () => {
  it("snaps the plane origin to the camera target on the grid plane", () => {
    expect(snapGridOrigin("3d", { x: 3.6, y: 10, z: -1.4 }, 1)).toEqual({
      x: 4,
      y: 0,
      z: -1,
    });
    expect(snapGridOrigin("2d", { x: 3.6, y: -1.4, z: 8 }, 2)).toEqual({
      x: 4,
      y: -2,
      z: 0,
    });
  });

  it("sizes 2D coverage from the ortho frustum", () => {
    expect(
      gridCoverageWorld("2d", { radius: 8, orthoTop: 5, orthoRight: 8 }),
    ).toBe(32);
  });

  it("scales the 3D distance fade with the eye height, down to a floor of major cells", () => {
    const low = gridHeightFadeRange(2, 1);
    const high = gridHeightFadeRange(2000, 1);
    expect(high.fadeStart / low.fadeStart).toBeCloseTo(1000);
    expect(high.fadeEnd).toBeGreaterThan(high.fadeStart);
    // Below the plane fades like above it.
    expect(gridHeightFadeRange(-2000, 1)).toEqual(high);
    // An eye resting on the plane still sees a grid, sized by the major spacing.
    const grounded = gridHeightFadeRange(0, 1);
    expect(grounded.fadeStart).toBeGreaterThan(10);
    expect(gridHeightFadeRange(0, 4).fadeStart).toBeCloseTo(grounded.fadeStart * 4);
  });

  it("keeps coarse grid levels world-aligned from a snapped plane origin", () => {
    // Levels ×10, ×100, ×1000 and ×10000 of the major spacing, (u, v) per level.
    const offsets = gridMacroOffsets({ u: 1234, v: -56 }, 1);
    const expected = [0.4, 0.4, 0.34, 0.44, 0.234, 0.944, 0.1234, 0.9944];
    offsets.forEach((offset, index) => expect(offset).toBeCloseTo(expected[index]!));
    gridMacroOffsets({ u: 20, v: -300 }, 2).forEach((offset) => {
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThan(1);
    });
    expect(gridMacroOffsets({ u: 20, v: -300 }, 2).slice(0, 2)).toEqual([0, 0]);
  });

  it("writes planar edge fade and distance fade uniforms on sync", () => {
    const { scene } = createHandle();
    const twoD = createEditorCamera(scene, { mode: "2d", orthoHalfHeight: 0.25 });
    twoD.camera.getViewMatrix();
    const closeGrid = createEditorGrid(scene, {
      mode: "2d",
      camera: twoD.camera,
    });
    closeGrid.sync();
    const closeCoverage = gridCoverageWorld("2d", {
      radius: twoD.camera.radius,
      orthoTop: twoD.camera.orthoTop,
      orthoRight: twoD.camera.orthoRight,
    });
    const closeRange = gridEdgeFadeRange(closeCoverage);
    const closeUniforms = (
      closeGrid.mesh.material as ShaderMaterial
    ).serialize();
    expect(closeRange.fadeEnd).toBeLessThan(Math.abs(twoD.camera.position.z));
    expect(closeUniforms.floats.fadeStart).toBeCloseTo(closeRange.fadeStart);
    expect(closeUniforms.floats.fadeEnd).toBeCloseTo(closeRange.fadeEnd);
    expect(closeUniforms.floats.gridExtent).toBeCloseTo(closeCoverage);
    closeGrid.dispose();

    // Zoomed all the way out the grid stays drawn, and fades before the far clip plane.
    const threeD = createEditorCamera(scene, { mode: "3d" });
    threeD.camera.radius = MAX_CAMERA_RADIUS;
    const farGrid = createEditorGrid(scene, {
      mode: "3d",
      camera: threeD.camera,
    });
    farGrid.sync();
    const farUniforms = (farGrid.mesh.material as ShaderMaterial).serialize();
    expect(farUniforms.floats.gridVisible).toBe(1);
    expect(farUniforms.floats.fadeStart).toBeGreaterThan(MAX_CAMERA_RADIUS);
    expect(farUniforms.floats.fadeEnd).toBeLessThan(threeD.camera.maxZ);
    expect(farUniforms.floats.gridExtent).toBeGreaterThan(farUniforms.floats.fadeEnd * 2);
    farGrid.dispose();
  });

  it("lays the grid on XZ in 3D and XY in 2D without a finite line mesh", () => {
    const { scene } = createHandle();
    const threeD = createEditorGrid(scene, { mode: "3d" });
    expect(threeD.mesh.isPickable).toBe(false);
    expect(threeD.mesh.rotation.x).toBeCloseTo(Math.PI / 2);
    expect(scene.getMeshByName("__editor-grid-minor__")).toBeNull();
    threeD.dispose();

    const twoD = createEditorGrid(scene, { mode: "2d" });
    expect(twoD.mesh.rotation.x).toBeCloseTo(0);
    twoD.dispose();
  });

  it("follows the editor camera's eye so the plane covers the view", () => {
    const { scene } = createHandle();
    const camera = createEditorCamera(scene, { mode: "3d" });
    camera.camera.setTarget(new Vector3(40, 2, 40));
    const grid = createEditorGrid(scene, {
      mode: "3d",
      camera: camera.camera,
    });
    grid.sync();
    camera.camera.getViewMatrix();
    expect(grid.mesh.position.x).toBe(Math.round(camera.camera.position.x));
    expect(grid.mesh.position.z).toBe(Math.round(camera.camera.position.z));
    expect(grid.mesh.scaling.x).toBeGreaterThan(8);
    grid.dispose();
  });

  it("keeps following the camera across repeated syncs and restores a plane that was moved", () => {
    const { scene } = createHandle();
    const camera = createEditorCamera(scene, { mode: "3d" });
    const grid = createEditorGrid(scene, { mode: "3d", camera: camera.camera });
    const material = grid.mesh.material as ShaderMaterial;
    grid.sync();
    const placed = grid.mesh.position.clone();
    const extent = grid.mesh.scaling.x;
    grid.sync();
    expect(grid.mesh.position.equals(placed)).toBe(true);
    expect(grid.mesh.scaling.x).toBe(extent);

    camera.camera.setTarget(new Vector3(12, 0, -7));
    grid.sync();
    camera.camera.getViewMatrix();
    const eyeX = Math.round(camera.camera.position.x);
    const eyeZ = Math.round(camera.camera.position.z);
    expect(grid.mesh.position.x).toBe(eyeX);
    expect(grid.mesh.position.z).toBe(eyeZ);
    // The world axes are drawn from the plane's snapped origin, so the uniform follows every move, not only the first.
    const axisOrigin = () => material.serialize().vectors2.axisOrigin as number[];
    expect(axisOrigin()[0]).toBeCloseTo(-eyeX);
    expect(axisOrigin()[1]).toBeCloseTo(-eyeZ);

    // Zooming out raises the eye, and the plane grows with it.
    camera.camera.radius *= 4;
    grid.sync();
    const zoomed = grid.mesh.scaling.x;
    expect(zoomed).toBeGreaterThan(extent * 3);
    expect(material.serialize().floats.gridExtent).toBeCloseTo(zoomed);
    camera.camera.getViewMatrix();
    const zoomedX = Math.round(camera.camera.position.x);
    expect(axisOrigin()[0]).toBeCloseTo(-zoomedX);
    expect(axisOrigin()[1]).toBeCloseTo(-Math.round(camera.camera.position.z));

    grid.mesh.position.x += 3;
    grid.mesh.scaling.setAll(1);
    grid.sync();
    expect(grid.mesh.position.x).toBe(zoomedX);
    expect(grid.mesh.scaling.x).toBeCloseTo(zoomed);

    grid.setMode("2d");
    expect(grid.mesh.position.z).not.toBe(eyeZ);
    grid.dispose();
  });

  it("keeps 2D camera bounds visible when the tile grid is hidden", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "2d" });
    grid.setCameraBounds({ width: 10, height: 6 });
    expect(scene.getMeshByName(CAMERA_BOUNDS_MESH_NAME)).not.toBeNull();
    expect(grid.boundsMesh?.position.asArray()).toEqual([0, 0, 0]);
    grid.setCameraBounds({ width: 10, height: 6, center: [-5, -3] });
    expect(grid.boundsMesh?.position.x).toBe(-5);
    expect(grid.boundsMesh?.position.y).toBe(-3);
    expect(grid.boundsMesh?.scaling.x).toBe(10);
    grid.setCameraBounds({ width: 10, height: 6 });
    expect(grid.boundsMesh?.position.x).toBe(0);
    expect(grid.boundsMesh?.isVisible).toBe(true);
    expect(grid.boundsMesh?.visibility).toBe(1);
    expect(grid.boundsMesh?.alwaysSelectAsActiveMesh).toBe(true);
    expect(grid.boundsMesh?.renderingGroupId).toBe(RENDERING_GROUP.foreground);
    expect(grid.boundsMesh?.material?.disableDepthWrite).toBe(true);
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats
        .boundsVisible,
    ).toBe(1);

    grid.setVisible(false);
    expect(grid.mesh.isVisible).toBe(true);
    expect(grid.mesh.visibility).toBe(0);
    expect(
      (grid.mesh.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(0);
    expect(grid.boundsMesh?.isVisible).toBe(true);
    expect(grid.boundsMesh?.visibility).toBe(1);
    expect(grid.boundsMesh?.alwaysSelectAsActiveMesh).toBe(true);
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats
        .boundsVisible,
    ).toBe(1);

    grid.setVisible(true);
    expect(grid.boundsMesh?.isVisible).toBe(true);
    expect(grid.boundsMesh?.visibility).toBe(1);

    grid.setCameraBounds(null);
    expect(scene.getMeshByName(CAMERA_BOUNDS_MESH_NAME)).toBe(grid.boundsMesh);
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats
        .boundsVisible,
    ).toBe(0);
    grid.dispose();
  });

  it("hides only the 2D camera frame for Show Outlines, whatever Show Grid does", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "2d" });
    grid.setCameraBounds({ width: 10, height: 6 });
    grid.setFrameVisible(false);
    // Not drawn at all, and the grid keeps showing.
    expect(grid.boundsMesh?.isVisible).toBe(false);
    expect(grid.mesh.visibility).toBe(1);
    expect((grid.mesh.material as ShaderMaterial).serialize().floats.gridVisible).toBe(1);
    // Show Grid and new bounds never bring it back.
    grid.setVisible(false);
    grid.setVisible(true);
    grid.setCameraBounds({ width: 4, height: 3, center: [1, 2] });
    expect(grid.boundsMesh?.isVisible).toBe(false);
    grid.setFrameVisible(true);
    expect(grid.boundsMesh?.isVisible).toBe(true);
    expect(grid.boundsMesh?.scaling.x).toBe(4);
    // With the grid hidden the frame still follows Show Outlines alone.
    grid.setVisible(false);
    expect(grid.boundsMesh?.isVisible).toBe(true);
    grid.dispose();
  });

  it("restores the grid after hide then apply then show", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    grid.setVisible(false);
    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [createMeshComponent("c1", "box")] }),
      ]),
    );
    expect(grid.mesh.isVisible).toBe(true);
    expect(grid.mesh.visibility).toBe(0);
    expect(
      (grid.mesh.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(0);
    grid.setVisible(true);
    expect(grid.mesh.isVisible).toBe(true);
    expect(grid.mesh.visibility).toBe(1);
    expect(
      (grid.mesh.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(1);
    expect(grid.mesh.alwaysSelectAsActiveMesh).toBe(true);
    grid.dispose();
  });

  it("draws a 2px screen-space orange 2D camera bounds frame", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "2d" });
    grid.setCameraBounds({ width: 16, height: 9 });
    expect(CAMERA_BOUNDS_LINE_WIDTH).toBe(2);
    expect(grid.boundsMesh?.name).toBe(CAMERA_BOUNDS_MESH_NAME);
    expect(grid.boundsMesh?.material).toBeInstanceOf(ShaderMaterial);
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats.lineWidth,
    ).toBe(CAMERA_BOUNDS_LINE_WIDTH);
    grid.dispose();
  });

  it("resizes the same 2D camera bounds plane instead of rebuilding it", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "2d" });
    grid.setCameraBounds({ width: 16, height: 9 });
    const first = grid.boundsMesh;
    const firstId = first?.uniqueId;
    expect(first).not.toBeNull();
    grid.setCameraBounds({ width: 32, height: 18 });
    expect(grid.boundsMesh).toBe(first);
    expect(grid.boundsMesh?.uniqueId).toBe(firstId);
    expect(grid.boundsMesh?.scaling.x).toBeCloseTo(32);
    expect(grid.boundsMesh?.scaling.y).toBeCloseTo(18);
    grid.dispose();
  });

  it("places 2D camera bounds world corners on the canvas rectangle", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "2d" });
    grid.setCameraBounds({ width: 32, height: 18 });
    const bounds = grid.boundsMesh;
    expect(bounds).not.toBeNull();
    bounds!.computeWorldMatrix(true);
    bounds!.refreshBoundingInfo(false, false);
    const box = bounds!.getBoundingInfo().boundingBox;
    expect(box.minimumWorld.x).toBeCloseTo(-16);
    expect(box.minimumWorld.y).toBeCloseTo(-9);
    expect(box.maximumWorld.x).toBeCloseTo(16);
    expect(box.maximumWorld.y).toBeCloseTo(9);
    grid.dispose();
  });

  it("hides camera bounds in 3D without disposing the freeze-stable mesh", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "3d" });
    grid.setCameraBounds({ width: 16, height: 9 });
    expect(grid.boundsMesh).not.toBeNull();
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats
        .boundsVisible,
    ).toBe(0);

    grid.setMode("2d");
    expect(grid.boundsMesh).not.toBeNull();
    expect(
      (grid.boundsMesh?.material as ShaderMaterial).serialize().floats
        .boundsVisible,
    ).toBe(1);
    grid.dispose();
  });

  it("draws the grid in the world group so meshes can occlude it", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("a", "A", { components: [createMeshComponent("c1", "box")] }),
      ]),
    );
    const mesh = sync.meshForActor("a");
    expect(grid.mesh.name).toBe(GRID_MESH_NAME);
    expect(grid.mesh.renderingGroupId).toBe(RENDERING_GROUP.world);
    expect(mesh?.renderingGroupId).toBe(RENDERING_GROUP.world);
    expect(grid.mesh.material?.disableDepthWrite).toBe(true);
    const worldClear = scene.getAutoClearDepthStencilSetup(RENDERING_GROUP.world);
    expect(worldClear.autoClear).toBe(false);
    grid.dispose();
  });

  it("draws the camera helper in front of the grid", () => {
    const { scene } = createHandle();
    const grid = createEditorGrid(scene, { mode: "3d" });
    const sync = new EditorSceneSync(scene);
    sync.apply(
      sceneWith([
        createActor("cam", "Camera", {
          components: [
            { id: "camera", classId: "CameraComponent", properties: {} },
          ],
        }),
      ]),
    );
    const origin = sync.meshForActor("cam");
    const billboard = origin
      ?.getChildMeshes()
      .find(
        (mesh) =>
          (mesh.metadata as { editorCameraModel?: boolean } | null)
            ?.editorCameraModel,
      );
    expect(billboard).toBeTruthy();
    expect(grid.mesh.renderingGroupId).toBe(RENDERING_GROUP.world);
    expect(billboard!.renderingGroupId).toBe(RENDERING_GROUP.foreground);
    expect(grid.mesh.alphaIndex).toBeLessThan(billboard!.alphaIndex);
    grid.dispose();
  });
});

describe("gizmo host", () => {
  it("hides the axes 2D cannot use", () => {
    expect(gizmoAxisEnabledFlags("2d", "translate")).toEqual({
      position: {
        x: true,
        y: true,
        z: false,
        xPlane: false,
        yPlane: false,
        zPlane: true,
      },
      rotation: { x: false, y: false, z: false },
      scale: { x: false, y: false, z: false, uniform: false },
    });
    expect(gizmoAxisEnabledFlags("2d", "rotate")).toEqual({
      position: {
        x: false,
        y: false,
        z: false,
        xPlane: false,
        yPlane: false,
        zPlane: false,
      },
      rotation: { x: false, y: false, z: true },
      scale: { x: false, y: false, z: false, uniform: false },
    });
    expect(gizmoAxisEnabledFlags("2d", "scale")).toEqual({
      position: {
        x: false,
        y: false,
        z: false,
        xPlane: false,
        yPlane: false,
        zPlane: false,
      },
      rotation: { x: false, y: false, z: false },
      scale: { x: true, y: true, z: false, uniform: true },
    });
    expect(gizmoAxisEnabledFlags("3d", "translate").position.z).toBe(true);
    expect(gizmoAxisEnabledFlags("3d", "translate").position.xPlane).toBe(true);
    expect(gizmoAxisEnabledFlags("3d", "translate").position.yPlane).toBe(true);
    expect(gizmoAxisEnabledFlags("3d", "translate").position.zPlane).toBe(true);
    expect(gizmoAxisEnabledFlags("3d", "rotate").rotation.x).toBe(true);
  });

  it("applies 2D axis flags to the live Babylon gizmos", () => {
    const { scene } = createHandle();
    const host = createGizmoHost(scene, { mode: "2d", tool: "translate" });
    expect(host.mode).toBe("2d");
    expect(host.positionGizmo.xGizmo.isEnabled).toBe(true);
    expect(host.positionGizmo.yGizmo.isEnabled).toBe(true);
    expect(host.positionGizmo.zGizmo.isEnabled).toBe(false);
    expect(host.positionGizmo.xPlaneGizmo.isEnabled).toBe(false);
    expect(host.positionGizmo.yPlaneGizmo.isEnabled).toBe(false);
    expect(host.positionGizmo.zPlaneGizmo.isEnabled).toBe(true);
    host.setTool("rotate");
    expect(host.tool).toBe("rotate");
    expect(host.positionGizmo.zPlaneGizmo.isEnabled).toBe(false);
    host.setMode("3d");
    expect(host.mode).toBe("3d");
    host.setTool("translate");
    expect(host.positionGizmo.zGizmo.isEnabled).toBe(true);
    expect(host.positionGizmo.xPlaneGizmo.isEnabled).toBe(true);
    expect(host.positionGizmo.yPlaneGizmo.isEnabled).toBe(true);
    host.dispose();
  });

  it("attaches to a mesh only for the active tool", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    const host = createGizmoHost(scene, { tool: "translate" });

    host.attachTo(sync.meshForActor("a"));
    expect(host.attachedMesh()).toBe(sync.meshForActor("a"));

    host.setTool("none");
    // The Select tool keeps the selection but shows no transform gizmo.
    expect(host.attachedMesh()).toBe(sync.meshForActor("a"));
    expect([host.positionGizmo.attachedMesh, host.rotationGizmo.attachedMesh, host.scaleGizmo.attachedMesh]).toEqual([null, null, null]);
    expect(host.hitTest(0, 0)).toBe(false);
    host.setTool("rotate");
    expect(host.rotationGizmo.attachedMesh).toBe(sync.meshForActor("a"));

    host.attachTo(null);
    expect(host.attachedMesh()).toBeNull();
    host.dispose();
  });

  it("reports isDragging as false until a handle drag starts", () => {
    const { scene } = createHandle();
    const host = createGizmoHost(scene);
    expect(host.isDragging()).toBe(false);
    expect(host.hitTest(0, 0)).toBe(false);
    host.dispose();
  });

  it("keeps the uniform scale handle small and does not inject a custom cube", () => {
    const { scene } = createHandle();
    const sync = new EditorSceneSync(scene);
    sync.apply(sceneWith([createActor("a", "A")]));
    const host = createGizmoHost(scene, { tool: "scale" });
    host.attachTo(sync.meshForActor("a"));

    const layerScene = host.scaleGizmo.uniformScaleGizmo.gizmoLayer.utilityLayerScene;
    expect(layerScene.getMeshByName("gizmo-uniform-scale")).toBeNull();

    const root = host.scaleGizmo.uniformScaleGizmo._rootMesh;
    root.computeWorldMatrix(true);
    const rootScale = Math.max(
      Math.abs(root.absoluteScaling.x),
      Math.abs(root.absoluteScaling.y),
      Math.abs(root.absoluteScaling.z),
      1e-6,
    );
    let maxHalfExtent = 0;
    for (const mesh of root.getChildMeshes()) {
      if (mesh.visibility <= 0) continue;
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo(false, false);
      const size = mesh.getBoundingInfo().boundingBox.extendSizeWorld;
      maxHalfExtent = Math.max(maxHalfExtent, size.x, size.y, size.z);
    }
    const relativeExtent = (maxHalfExtent * 2) / rootScale;
    expect(relativeExtent).toBeGreaterThan(0);
    expect(relativeExtent).toBeLessThan(0.05);
    host.dispose();
  });

  it("enlarges leaf collider meshes past the visible shafts", () => {
    const { scene } = createHandle();
    const host = createGizmoHost(scene);
    const children = host.positionGizmo.xGizmo._rootMesh.getChildMeshes();
    const visualShaft = children.find(
      (mesh) =>
        mesh.name === "cylinder" &&
        mesh.visibility > 0 &&
        Math.abs(mesh.position.z - 0.3) > 0.05,
    );
    const colliderShaft = children.find(
      (mesh) =>
        mesh.name === "cylinder" &&
        mesh.visibility === 0 &&
        mesh.getChildMeshes().length === 0 &&
        Math.abs(mesh.position.z - 0.3) > 0.05,
    );
    expect(visualShaft).toBeDefined();
    expect(colliderShaft).toBeDefined();
    expect(colliderShaft!.scaling.x / visualShaft!.scaling.x).toBeCloseTo(
      GIZMO_COLLIDER_SCALE,
    );
    host.dispose();
  });

  it("enlarges visible translate cones and scale boxes, not shafts", () => {
    const { scene } = createHandle();
    const host = createGizmoHost(scene);
    const translate = host.positionGizmo.xGizmo._rootMesh.getChildMeshes();
    const cone = translate.find(
      (mesh) =>
        mesh.name === "cylinder" &&
        mesh.visibility > 0 &&
        Math.abs(mesh.position.z - 0.3) < 0.02,
    );
    const shaft = translate.find(
      (mesh) =>
        mesh.name === "cylinder" &&
        mesh.visibility > 0 &&
        Math.abs(mesh.position.z - 0.3) > 0.05,
    );
    expect(cone).toBeDefined();
    expect(shaft).toBeDefined();
    expect(cone!.scaling.x).toBeCloseTo(GIZMO_END_CAP_SCALE);
    expect(shaft!.scaling.x).toBeCloseTo(1);

    const scaleAxis = host.scaleGizmo.xGizmo._rootMesh.getChildMeshes();
    const box = scaleAxis.find(
      (mesh) => mesh.name === "yPosMesh" && mesh.visibility > 0,
    );
    expect(box).toBeDefined();
    expect(box!.scaling.x).toBeCloseTo(0.1 * GIZMO_END_CAP_SCALE);
    host.dispose();
  });

  it("draws thin rotation rings inside fat pick tori on the same center line", () => {
    expect(GIZMO_ROTATION_THICKNESS).toBeGreaterThan(GIZMO_SHAFT_THICKNESS);
    expect(GIZMO_ROTATION_COLLIDER_THICKNESS).toBeGreaterThan(
      GIZMO_ROTATION_THICKNESS,
    );

    const { scene } = createHandle();
    const host = createGizmoHost(scene);
    // A torus in local space: max extent is ring radius + tube radius, min extent is the tube radius.
    const tube = (extend: Vector3) => 2 * Math.min(extend.x, extend.y, extend.z);
    const ringRadius = (extend: Vector3) =>
      Math.max(extend.x, extend.y, extend.z) - Math.min(extend.x, extend.y, extend.z);
    for (const axis of [
      host.rotationGizmo.xGizmo,
      host.rotationGizmo.yGizmo,
      host.rotationGizmo.zGizmo,
    ]) {
      const children = axis._rootMesh.getChildMeshes();
      const visual = children.find(
        (mesh) =>
          mesh.visibility > 0 &&
          mesh.name !== "rotationDisplay" &&
          mesh.getChildMeshes().length === 0,
      );
      const collider = children.find((mesh) => mesh.name === "ignore");
      expect(visual).toBeDefined();
      expect(collider).toBeDefined();
      expect(visual!.scaling.x).toBeCloseTo(1);
      expect(collider!.scaling.x).toBeCloseTo(1);
      const visualExtend = visual!.getBoundingInfo().boundingBox.extendSize;
      const colliderExtend = collider!.getBoundingInfo().boundingBox.extendSize;
      // The pick torus stays under the drawn line instead of growing off it.
      expect(ringRadius(visualExtend)).toBeCloseTo(ringRadius(colliderExtend), 5);
      // Babylon's thickness-8 pick tube (0.24) is the touch target; the drawn ring is a line.
      expect(tube(colliderExtend)).toBeGreaterThan(0.2);
      expect(tube(visualExtend)).toBeLessThan(0.01);
      expect(tube(colliderExtend) / tube(visualExtend)).toBeGreaterThan(10);
    }
    host.dispose();
  });
});
