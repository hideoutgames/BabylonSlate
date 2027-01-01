import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  parseSpringArmProperties,
  PORTAL_IDENTITY_MAP,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import type { ActorSlot } from "@haptic/bridge";
import { createTestEngine } from "./test-support/test-engine";
import {
  actorVisualFingerprint,
  applySceneToBabylonScene,
  editorComponentMeshName,
} from "./scene-loader";
import {
  applyAssignMesh,
  applyComponentTransformsCommand,
  applyHostClockPoses,
  applyPossessCamera,
  applySnapshotToScene,
  createSnapshotSceneBinding,
  hasHostClockPoses,
  retirePlaySlot,
  type AssignMeshPart,
} from "./snapshot-apply";
import { SPRING_ARM_DEBUG_PREFIX } from "./spring-arm";
import { applySpringArmProbes, carrySpringArmLag } from "./snapshot-spring-arms";

const YAW_90: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];

function springArm(properties: Record<string, unknown>, rotation = [0, 0, 0, 1]): SerializedComponent {
  return {
    id: "arm",
    classId: "SpringArmComponent",
    properties: { ...parseSpringArmProperties(properties) },
    transform: { position: [0, 0, 0], rotation: rotation as typeof YAW_90, scale: [1, 1, 1] },
  };
}

function expectVector(actual: Vector3, expected: [number, number, number]): void {
  expect(actual.x).toBeCloseTo(expected[0], 5);
  expect(actual.y).toBeCloseTo(expected[1], 5);
  expect(actual.z).toBeCloseTo(expected[2], 5);
}

/** Where an arm at `from` with a lag speed of 10 is after the 50 ms in which its target moved evenly from `was` to `is`. */
const trailed = (from: number, was: number, is: number): number => {
  const behind = (is - was) / 0.5;
  return is - behind + (from - was + behind) * Math.exp(-0.5);
};

describe("spring arm", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> = [];

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("attaches editor child components at the end of the rotated arm", () => {
    const { scene } = createHandle();
    const child = { ...createMeshComponent("box", "box"), parentId: "arm" };
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("boom", "Boom", {
          components: [springArm({ armLength: 3 }, YAW_90), child],
        }),
      ],
    };
    applySceneToBabylonScene(scene, sceneData);
    const mesh = scene.getMeshByName(editorComponentMeshName("boom", "box"))!;
    expectVector(mesh.computeWorldMatrix(true).getTranslation(), [-3, 0, 0]);

    const longer = {
      ...sceneData.actors[0]!,
      components: [springArm({ armLength: 5 }, YAW_90), child],
    };
    expect(actorVisualFingerprint(longer)).not.toBe(actorVisualFingerprint(sceneData.actors[0]!));
  });

  describe("Play", () => {
    function assign(
      scene: ReturnType<typeof createHandle>["scene"],
      binding: ReturnType<typeof createSnapshotSceneBinding>,
      arm: Partial<AssignMeshPart>,
    ): void {
      applyAssignMesh(scene, binding, {
        type: "assignMesh",
        slotId: 0,
        meshAssetGuid: null,
        meshKind: "springarm",
        camera: { projectionMode: "perspective" },
        parts: [
          {
            componentId: "arm",
            meshKind: "springarm",
            meshAssetGuid: null,
            parentId: null,
            position: [0, 1, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
            ...arm,
          },
          {
            componentId: "cam",
            meshKind: "camera",
            meshAssetGuid: null,
            parentId: "arm",
            position: [0, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        ],
      });
      // Play looks through the arm's camera once the runtime possesses the actor.
      applyPossessCamera(scene, binding, 0);
    }

    function snapshot(
      scene: ReturnType<typeof createHandle>["scene"],
      binding: ReturnType<typeof createSnapshotSceneBinding>,
      nowMs: number,
      pose: Partial<Pick<ActorSlot, "position" | "rotation">>,
    ): UniversalCamera {
      vi.spyOn(performance, "now").mockReturnValue(nowMs);
      applySnapshotToScene(scene, binding, {
        frameId: nowMs,
        tickIndex: nowMs,
        actorCount: 1,
        actors: [
          {
            slotId: 0,
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            scale: { x: 1, y: 1, z: 1 },
            flags: 1,
            ...pose,
          },
        ],
      });
      return binding.cameras.get(0) as UniversalCamera;
    }

    it("poses the slot camera at the socket and rotates it with the actor", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, { springArm: parseSpringArmProperties({ armLength: 4 }) });
      const camera = snapshot(scene, binding, 1000, {
        rotation: { x: YAW_90[0], y: YAW_90[1], z: YAW_90[2], w: YAW_90[3] },
      });
      expectVector(camera.position, [-4, 1, 0]);
      const yaw = Quaternion.FromArray(YAW_90);
      expect(Math.abs(Quaternion.Dot(camera.rotationQuaternion!, yaw))).toBeCloseTo(1, 5);
      expect(scene.activeCamera).toBe(camera);
    });

    it("holds the camera at the Camera Probe's length until the probe clears", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, { springArm: parseSpringArmProperties({ armLength: 4, cameraProbe: true }) });
      const camera = snapshot(scene, binding, 1000, {});
      expectVector(camera.position, [0, 1, -4]);
      applySpringArmProbes(binding, [{ slotId: 0, componentId: "arm", length: 1.5 }]);
      expectVector(snapshot(scene, binding, 1016, {}).position, [0, 1, -1.5]);
      // A probe for another slot's arm leaves this one alone.
      applySpringArmProbes(binding, [{ slotId: 1, componentId: "arm", length: 0.5 }]);
      expectVector(snapshot(scene, binding, 1033, {}).position, [0, 1, -1.5]);
      applySpringArmProbes(binding, [{ slotId: 0, componentId: "arm", length: null }]);
      expectVector(snapshot(scene, binding, 1050, {}).position, [0, 1, -4]);
    });

    it("rotates children with the arm component's own rotation", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, { rotation: YAW_90, springArm: parseSpringArmProperties({ armLength: 2 }) });
      expectVector(snapshot(scene, binding, 1000, {}).position, [-2, 1, 0]);
    });

    it.each([false, true])("retains component motion across actor snapshots with location lag %s", (enableLocationLag) => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, { springArm: parseSpringArmProperties({ armLength: 2, enableLocationLag, locationLagSpeed: 10 }) });
      const camera = snapshot(scene, binding, 1000, {});
      const root = binding.meshes.get(0);
      applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: 0, parts: [{ componentId: "arm", transform: {
        position: { x: 6, y: 3, z: 0 }, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, scale: { x: 2, y: 2, z: 2 },
      } }] });
      const pivot = enableLocationLag ? trailed : (_from: number, _was: number, is: number) => is;
      const pivotX = pivot(0, 0, 6), pivotY = pivot(1, 1, 3);
      expect(snapshot(scene, binding, 1050, {})).toBe(camera);
      expectVector(camera.position, [pivotX - 4, pivotY, 0]);
      expect(Math.abs(Quaternion.Dot(camera.rotationQuaternion!, Quaternion.FromArray(YAW_90)))).toBeCloseTo(1, 5);
      // No second component sample: its target must persist as the actor moves,
      // while the existing lag continues instead of resetting to that target.
      snapshot(scene, binding, 1100, { position: { x: 10, y: 0, z: 0 } });
      expectVector(camera.position, [pivot(pivotX, 6, 16) - 4, pivot(pivotY, 3, 3), 0]);
      expect(binding.meshes.get(0)).toBe(root);
    });

    it("lags the camera behind a moving actor, frame-rate independently", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, {
        springArm: parseSpringArmProperties({ armLength: 4, enableLocationLag: true, locationLagSpeed: 10 }),
      });
      expectVector(snapshot(scene, binding, 1000, {}).position, [0, 1, -4]);
      const moved = { position: { x: 10, y: 0, z: 0 } };
      const lagged = trailed(0, 0, 10);
      expectVector(snapshot(scene, binding, 1050, moved).position, [lagged, 1, -4]);

      const halfSteps = createSnapshotSceneBinding();
      assign(scene, halfSteps, {
        springArm: parseSpringArmProperties({ armLength: 4, enableLocationLag: true, locationLagSpeed: 10 }),
      });
      snapshot(scene, halfSteps, 1000, {});
      snapshot(scene, halfSteps, 1025, { position: { x: 5, y: 0, z: 0 } });
      expectVector(snapshot(scene, halfSteps, 1050, moved).position, [lagged, 1, -4]);
    });

    it("keeps lagging toward the applied pose on frames that bring no new one", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      assign(scene, binding, {
        springArm: parseSpringArmProperties({ armLength: 4, enableLocationLag: true, locationLagSpeed: 10 }),
      });
      snapshot(scene, binding, 1000, {});
      const camera = snapshot(scene, binding, 1050, { position: { x: 10, y: 0, z: 0 } });
      // The frame path re-poses a binding with spring arms between snapshots.
      expect(hasHostClockPoses(binding)).toBe(true);
      vi.spyOn(performance, "now").mockReturnValue(1100);
      applyHostClockPoses(scene, binding);
      // As if the 1050 pose had been applied again at 1100: 50 ms toward an actor that stands.
      expectVector(camera.position, [trailed(trailed(0, 0, 10), 10, 10), 1, -4]);
    });

    it("trails an actor that went through a Portal as it did before", () => {
      const { scene } = createHandle();
      const camera = [false, true].map((through) => {
        const binding = createSnapshotSceneBinding();
        assign(scene, binding, { springArm: parseSpringArmProperties({ armLength: 4, enableLocationLag: true, locationLagSpeed: 10 }) });
        snapshot(scene, binding, 1000, {});
        snapshot(scene, binding, 1050, { position: { x: 10, y: 0, z: 0 } });
        const beyond = through ? 5000 : 0;
        if (through) carrySpringArmLag(binding, 0, { ...PORTAL_IDENTITY_MAP, translation: { x: 5000, y: 0, z: 0 } });
        return snapshot(scene, binding, 1100, { position: { x: 20 + beyond, y: 0, z: 0 } }).position.x - beyond;
      });
      expect(camera[1]).toBeCloseTo(camera[0]!, 3);
    });

    it("keeps the lag across a property rebuild and draws debug lines until retired", () => {
      const { scene } = createHandle();
      const binding = createSnapshotSceneBinding();
      const lag = { armLength: 4, enableLocationLag: true, locationLagSpeed: 10 };
      assign(scene, binding, { springArm: parseSpringArmProperties(lag) });
      snapshot(scene, binding, 1000, {});
      assign(scene, binding, { springArm: parseSpringArmProperties({ ...lag, drawDebugLag: true }) });
      const camera = snapshot(scene, binding, 1050, { position: { x: 10, y: 0, z: 0 } });
      expect(camera.position.x).toBeCloseTo(trailed(0, 0, 10), 5);

      const debug = scene.getMeshByName(`${SPRING_ARM_DEBUG_PREFIX}0|arm`) as Mesh | null;
      expect(debug).not.toBeNull();
      expect(debug!.isPickable).toBe(false);
      const positions = debug!.getVerticesData("position")!;
      // Line 0 is the target arm: authored pivot to its socket.
      expect(Array.from(positions.slice(0, 6))).toEqual([10, 1, 0, 10, 1, -4].map((value) => expect.closeTo(value, 5)));

      retirePlaySlot(binding, 0);
      expect(debug!.isDisposed()).toBe(true);
    });
  });
});
