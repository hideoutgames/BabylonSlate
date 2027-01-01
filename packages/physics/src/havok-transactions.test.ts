import { afterEach, describe, expect, it, vi } from "vitest";
import type { HP_ShapeId } from "@babylonjs/havok";
import { UNITS_PER_METRE } from "@haptic/core";
import { HavokPhysicsBackend } from "./havok-backend";
import { bakeColliderLocal } from "./collider-bake";
import type { ColliderDesc, PhysicsTransform } from "./types";

afterEach(() => vi.restoreAllMocks());
/** A native Havok vector (metres) in world units. */
const fromNative = (v: readonly number[]) => v.map((value) => value * UNITS_PER_METRE);
const expectNear = (actual: readonly number[], expected: readonly number[]) =>
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 4));
const pose = (x = 0, y = 0, z = 0): PhysicsTransform => ({
  position: { x, y, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
});
const create = (gravity = 0) =>
  HavokPhysicsBackend.create({
    kind: "3d",
    gravity: { x: 0, y: gravity, z: 0 },
  });
function body(
  backend: HavokPhysicsBackend,
  id = "body",
  motionType: "static" | "dynamic" | "kinematic" = "static",
  transform = pose(),
) {
  backend.createBody({
    id,
    actorId: id,
    motionType,
    mass: 2,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 1,
    transform,
  });
}
function box(id = "collider", x = 0, half = 0.5): ColliderDesc {
  return {
    id,
    bodyId: "body",
    shape: { kind: "box", halfExtents: { x: half, y: half, z: half } },
    translation: { x, y: 0, z: 0 },
    friction: 0.5,
    restitution: 0,
    isTrigger: false,
    layer: 1,
    mask: 0xffffffff,
  };
}
const trace = (backend: HavokPhysicsBackend, x = 0, z = 0) =>
  backend.lineTrace({ x, y: 3, z }, { x, y: -3, z });
const native = (backend: HavokPhysicsBackend, id = "body") =>
  backend.getNativeBodyId(id)!;
const attachedShape = (backend: HavokPhysicsBackend, id = "body"): HP_ShapeId | null => {
  const [res, shapeId] = backend.havok.HP_Body_GetShape(native(backend, id));
  return res === backend.havok.Result.RESULT_OK && shapeId[0] !== 0n ? shapeId : null;
};
const liveShapes = (backend: HavokPhysicsBackend) =>
  backend.havok.HP_GetStatistics()[1][1];
const tetrahedron = [
  { x: 0, y: 0, z: 0 },
  { x: 2, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: 0.5 },
];

describe("Havok attachment transactions", () => {
  it("keeps native geometry and resource counts bounded through 300 compound edit cycles", async () => {
    const backend = await create();
    try {
      body(backend);
      const originalBody = native(backend);
      const baseline = liveShapes(backend);
      const createBox = vi.spyOn(backend.havok, "HP_Shape_CreateBox");
      const createContainer = vi.spyOn(backend.havok, "HP_Shape_CreateContainer");
      for (let cycle = 0; cycle < 300; cycle++) {
        const ordered =
          cycle % 2
            ? [box("c", 3), box("b"), box("a", -3)]
            : [box("a", -3), box("b"), box("c", 3)];
        backend.applyColliderChanges("body", { upsert: ordered, remove: [] });
        expect(native(backend)).toBe(originalBody);
        const shape = attachedShape(backend)!;
        expect(shape).not.toBeNull();
        expect(backend.havok.HP_Shape_GetNumChildren(shape)[1]).toBe(3);
        expect(liveShapes(backend)).toBe(baseline + 4);
        for (const x of [-3, 0, 3]) expect(trace(backend, x).hit).toBe(true);
        createBox.mockClear();
        createContainer.mockClear();
        backend.applyColliderChanges("body", { upsert: ordered, remove: [] });
        expect(createBox).not.toHaveBeenCalled();
        expect(createContainer).not.toHaveBeenCalled();
        // Remove the first, middle and last logical child in a rotating order.
        const ids =
          cycle % 3 === 0
            ? ["a", "b", "c"]
            : cycle % 3 === 1
              ? ["b", "c", "a"]
              : ["c", "a", "b"];
        for (const id of ids) {
          backend.destroyCollider(id);
          expect(trace(backend, id === "a" ? -3 : id === "c" ? 3 : 0).hit).toBe(
            false,
          );
        }
        expect(attachedShape(backend)).toBeNull();
        expect(liveShapes(backend)).toBe(baseline);
        expect(
          backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 10).actorIds,
        ).toEqual([]);
      }
    } finally {
      backend.dispose();
    }
  });

  it("reuses geometry for attachment poses and filter tuning while recomputing inertia for resized geometry", async () => {
    const backend = await create();
    try {
      body(backend, "body", "dynamic");
      backend.createCollider(box());
      const handle = native(backend);
      const oldInertia = [...backend.havok.HP_Body_GetMassProperties(handle)[1][2]];
      backend.setBodyLinearVelocity("body", { x: 3, y: -2, z: 1 });
      const initialShape = attachedShape(backend)!;
      const createBox = vi.spyOn(backend.havok, "HP_Shape_CreateBox");
      const createContainer = vi.spyOn(backend.havok, "HP_Shape_CreateContainer");
      backend.applyColliderChanges("body", {
        upsert: [{ ...box(), layer: 2, mask: 4, friction: 0.8, isTrigger: true }],
        remove: [],
      });
      expect(createBox).not.toHaveBeenCalled();
      expect(createContainer).not.toHaveBeenCalled();
      expect(attachedShape(backend)![0]).toBe(initialShape[0]);
      expect(backend.lineTrace({ x: 0, y: 3, z: 0 }, { x: 0, y: -3, z: 0 }, { includeTriggers: false }).hit).toBe(false);
      expect(backend.lineTrace({ x: 0, y: 3, z: 0 }, { x: 0, y: -3, z: 0 }, { onlyTriggers: true }).hit).toBe(true);
      expect(backend.havok.HP_Shape_GetFilterInfo(initialShape)[1][0]).toBe(2);
      backend.applyColliderChanges("body", {
        upsert: [{ ...box(), translation: { x: 2, y: 0, z: 0 } }],
        remove: [],
      });
      expect(createBox).not.toHaveBeenCalled();
      expect(createContainer).toHaveBeenCalledTimes(1); // A pose container, no new geometry.
      expect(trace(backend, 2).hit).toBe(true);
      createBox.mockClear();
      createContainer.mockClear();
      backend.applyColliderChanges("body", {
        upsert: [
          {
            ...box(),
            shape: { kind: "box", halfExtents: { x: 2, y: 0.5, z: 0.5 } },
          },
        ],
        remove: [],
      });
      expect(createBox).toHaveBeenCalledTimes(1);
      const [, mass, inertia] = backend.havok.HP_Body_GetMassProperties(handle)[1];
      expect(mass).toBeCloseTo(2);
      expect(inertia[1]).toBeGreaterThan(oldInertia[1]!);
      expectNear(fromNative(backend.havok.HP_Body_GetLinearVelocity(handle)[1]), [3, -2, 1]);
    } finally {
      backend.dispose();
    }
  });

  it.each([
    { compound: false, mirrored: false },
    { compound: true, mirrored: false },
    { compound: false, mirrored: true },
    { compound: true, mirrored: true },
  ])(
    "applies asymmetric scaled hull/triangle local pose once (compound=$compound, mirrored=$mirrored)",
    async ({ compound, mirrored }) => {
      const backend = await create();
      try {
        body(backend);
        const baseline = liveShapes(backend);
        const rotation = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
        const scale = { x: mirrored ? -2 : 2, y: 1, z: 1 };
        const local = { ...pose(), scale };
        const hull: ColliderDesc = {
          ...box("hull"),
          shape: bakeColliderLocal(
            { kind: "convex", points: tetrahedron },
            local,
            { x: 1, y: 1, z: 1 },
          ).shape,
          translation: { x: 4, y: 0, z: 0 },
          rotation,
        };
        backend.applyColliderChanges("body", {
          upsert: [hull, ...(compound ? [box("other", -4)] : [])],
          remove: [],
        });
        expect(trace(backend, 4.1, mirrored ? 2.8 : -2.8).hit).toBe(true);
        expect(trace(backend, 4.7, 0.1).hit).toBe(false);
        expect(trace(backend, 0.1, 0.1).hit).toBe(false);
        const triangle: ColliderDesc = {
          ...hull,
          id: "triangle",
          shape: bakeColliderLocal(
            {
              kind: "mesh",
              positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 1]),
              indices: new Uint16Array([0, 1, 2]),
            },
            local,
            { x: 1, y: 1, z: 1 },
          ).shape,
          translation: { x: 8, y: 0, z: 0 },
        };
        backend.applyColliderChanges("body", {
          upsert: [triangle],
          remove: ["hull"],
        });
        expect(trace(backend, 8.2, mirrored ? 2.8 : -2.8).hit).toBe(true);
        expect(trace(backend, 8.7, mirrored ? -0.2 : 0.2).hit).toBe(false);
        expect(trace(backend, 4.1, -0.7).hit).toBe(false);
        // Active shapes: the triangle, its container, and the other box or the companion of a mesh alone in one.
        expect(liveShapes(backend)).toBe(baseline + 3);
      } finally {
        backend.dispose();
      }
    },
  );

  it("preserves current attachments on shape/container/native-attachment failure and releases provisional resources", async () => {
    const backend = await create();
    try {
      body(backend);
      backend.createCollider(box());
      const baseline = liveShapes(backend);
      const old = attachedShape(backend)!;
      const init = vi
        .spyOn(backend.havok, "HP_Shape_CreateConvexHull")
        .mockImplementationOnce(() => {
          throw new Error("shape constructor failed");
        });
      expect(() =>
        backend.applyColliderChanges("body", {
          upsert: [
            { ...box(), shape: { kind: "convex", points: tetrahedron } },
          ],
          remove: [],
        }),
      ).toThrow("shape constructor failed");
      init.mockRestore();
      expect(trace(backend).hit).toBe(true);
      expect(liveShapes(backend)).toBe(baseline);
      const child = vi
        .spyOn(backend.havok, "HP_Shape_AddChild")
        .mockImplementationOnce(() => {
          throw new Error("compound failed");
        });
      expect(() => backend.createCollider(box("second", 3))).toThrow(
        "compound failed",
      );
      child.mockRestore();
      expect(attachedShape(backend)![0]).toBe(old[0]);
      expect(liveShapes(backend)).toBe(baseline);
      const attach = vi
        .spyOn(backend.havok, "HP_Body_SetShape")
        .mockImplementationOnce(() => {
          throw new Error("attach failed");
        });
      expect(() => backend.createCollider(box("second", 3))).toThrow(
        "attach failed",
      );
      attach.mockRestore();
      expect(attachedShape(backend)![0]).toBe(old[0]);
      expect(liveShapes(backend)).toBe(baseline);
      expect(trace(backend).hit).toBe(true);
      expect(trace(backend, 3).hit).toBe(false);
      const nativeAttach = vi
        .spyOn(backend.havok, "HP_Body_SetShape")
        .mockReturnValueOnce(backend.havok.Result.RESULT_FAIL);
      expect(() => backend.createCollider(box("rejected", 6))).toThrow(
        "native shape attachment failed",
      );
      nativeAttach.mockRestore();
      expect(attachedShape(backend)![0]).toBe(old[0]);
      expect(liveShapes(backend)).toBe(baseline);
      expect(trace(backend).hit).toBe(true);
      expect(trace(backend, 6).hit).toBe(false);
      const cast = vi
        .spyOn(backend.havok, "HP_World_ShapeCastWithCollector")
        .mockImplementationOnce(() => {
          throw new Error("cast failed");
        });
      expect(() =>
        backend.shapeSweep(
          { kind: "convex", points: tetrahedron },
          pose(-5),
          pose(5),
        ),
      ).toThrow("cast failed");
      cast.mockRestore();
      expect(liveShapes(backend)).toBe(baseline);
    } finally {
      backend.dispose();
    }
  });

  it("reports rollback failure without releasing possibly attached native shapes", async () => {
    const backend = await create();
    try {
      body(backend);
      backend.createCollider(box());
      const attach = vi
        .spyOn(backend.havok, "HP_Body_SetShape")
        .mockImplementation(() => {
          throw new Error("native unavailable");
        });
      expect(() => backend.createCollider(box("second", 3))).toThrow(
        "rollback failed",
      );
      attach.mockRestore();
      expect(liveShapes(backend)).toBe(3);
      expect(() => trace(backend)).toThrow("rollback failed");
      backend.destroyBody("body");
      expect(liveShapes(backend)).toBe(0);
    } finally {
      backend.dispose();
    }
  });

  it("detached geometry cannot support a falling body and reattachment restores collision response", async () => {
    const backend = await create(-9.81);
    try {
      body(backend);
      backend.createCollider(box());
      body(backend, "falling", "dynamic", pose(0, 3));
      backend.createCollider({ ...box("falling-shape"), bodyId: "falling" });
      backend.destroyCollider("collider");
      for (let i = 0; i < 90; i++) backend.step(1 / 60);
      expect(backend.getBodyTransform("falling")!.position.y).toBeLessThan(-2);
      backend.createCollider(box());
      backend.teleportBody("falling", pose(0, 3), { velocity: "reset" });
      for (let i = 0; i < 120; i++) backend.step(1 / 60);
      expect(backend.getBodyTransform("falling")!.position.y).toBeCloseTo(1, 1);
    } finally {
      backend.dispose();
    }
  });
});

describe("Havok explicit native motion", () => {
  it("refuses steps and queries once disposed", async () => {
    const backend = await create();
    body(backend);
    backend.createCollider(box());
    backend.dispose();
    expect(backend.isDisposed).toBe(true);
    expect(() => backend.step(1 / 60)).toThrow("disposed");
    expect(() => trace(backend, 0)).toThrow("disposed");
  });

  it("retains controller-owned resources only while their native users are alive", async () => {
    const backend = await create();
    try {
      body(backend, "body", "kinematic");
      const baseline = liveShapes(backend);
      for (let i = 0; i < 50; i++) {
        backend.createCharacterController({
          id: "controller",
          bodyId: "body",
          offset: 0.01,
        });
        backend.teleportBody("body", pose(i + 1));
        expect(
          backend.moveCharacter("controller", { x: 0, y: 0, z: 0 }, 1 / 60)!
            .position.x,
        ).toBeCloseTo(i + 1);
        backend.destroyCharacterController("controller");
        expect(liveShapes(backend)).toBe(baseline);
        expect(backend.numBodies).toBe(1);
      }
    } finally {
      backend.dispose();
    }
  });

  it("keeps a static body's overlaps when a new friction cannot be applied, and ends each once as it is left", async () => {
    const backend = await create();
    try {
      body(backend);
      backend.createCollider({ ...box("zone"), bodyId: "body", isTrigger: true });
      body(backend, "visitor", "dynamic");
      backend.createCollider({ ...box("visitor-shape"), bodyId: "visitor" });
      const overlaps = (steps: number) => {
        for (let step = 0; step < steps; step++) backend.step(1 / 60);
        return backend.pollContacts().flatMap((event) => event.kind === "hit" ? [] : [event.kind]);
      };
      expect(overlaps(1)).toEqual(["overlapBegin"]);
      const failed = vi.spyOn(backend.havok, "HP_Shape_SetMaterial").mockImplementationOnce(() => { throw new Error("no material"); });
      expect(() => backend.createCollider({ ...box("zone"), bodyId: "body", isTrigger: true, friction: 1 })).toThrow("no material");
      failed.mockRestore();
      expect(overlaps(3)).toEqual([]);
      backend.updateBody("visitor", { gravityScale: 0 });
      backend.setBodyLinearVelocity("visitor", { x: 600, y: 0, z: 0 });
      expect(overlaps(10)).toEqual(["overlapEnd"]);
    } finally { backend.dispose(); }
  });

  it("ends retired trigger-pair generations without permanent or duplicate stale overlaps", async () => {
    const backend = await create();
    try {
      body(backend);
      const trigger = (id: string, x: number) => ({
        ...box(id, x),
        isTrigger: true,
      });
      backend.applyColliderChanges("body", {
        upsert: [trigger("left", -0.3), trigger("right", 0.3)],
        remove: [],
      });
      body(backend, "visitor", "dynamic");
      backend.createCollider({ ...box("visitor-shape"), bodyId: "visitor" });
      backend.step(1 / 60);
      expect(
        backend.pollContacts().filter((event) => event.kind === "overlapBegin"),
      ).toHaveLength(2);
      // A collider taken off ends its own overlap; the other's goes on.
      backend.destroyCollider("left");
      expect(backend.pollContacts().map((event) => [event.kind, event.colliderAId, event.colliderBId])).toEqual([["overlapEnd", "left", "visitor-shape"]]);
      backend.step(1 / 60);
      expect(backend.pollContacts()).toEqual([]);
      backend.destroyCollider("right");
      expect(
        backend.pollContacts().filter((event) => event.kind === "overlapEnd"),
      ).toHaveLength(1);
      for (let i = 0; i < 3; i++) backend.step(1 / 60);
      expect(backend.pollContacts()).toEqual([]);
      backend.createCollider(trigger("replacement", 0));
      backend.step(1 / 60);
      expect(
        backend.pollContacts().filter((event) => event.kind === "overlapBegin"),
      ).toHaveLength(1);
      const failedAttachment = vi.spyOn(backend.havok, "HP_Body_SetShape").mockImplementationOnce(() => {
        throw new Error("trigger attachment failed");
      });
      expect(() => backend.createCollider({
        ...trigger("replacement", 0),
        shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } },
      })).toThrow("trigger attachment failed");
      failedAttachment.mockRestore();
      expect(backend.pollContacts().filter((event) => event.kind === "overlapEnd")).toHaveLength(1);
      backend.step(1 / 60);
      expect(backend.pollContacts().filter((event) => event.kind === "overlapBegin")).toHaveLength(1);
      const failedTeleport = vi.spyOn(backend.havok, "HP_Body_SetQTransform").mockImplementationOnce(() => {
        throw new Error("trigger teleport failed");
      });
      expect(() => backend.teleportBody("visitor", pose(10))).toThrow("trigger teleport failed");
      failedTeleport.mockRestore();
      expect(backend.pollContacts().filter((event) => event.kind === "overlapEnd")).toHaveLength(1);
      backend.step(1 / 60);
      expect(backend.pollContacts().filter((event) => event.kind === "overlapBegin")).toHaveLength(1);
      // A successful teleport that stays inside keeps the same overlap lifetime.
      for (let i = 1; i <= 3; i++) {
        backend.teleportBody("visitor", pose(i * 0.1));
        backend.step(1 / 60);
      }
      expect(backend.pollContacts()).toEqual([]);
      backend.teleportBody("visitor", pose(10));
      for (let i = 0; i < 3; i++) backend.step(1 / 60);
      // The unconfirmed pair ends on the colliders its begin named, so
      // component-bound End Overlap reaches the same trigger component.
      expect(
        backend.pollContacts().filter((event) => event.kind === "overlapEnd"),
      ).toEqual([{
        kind: "overlapEnd",
        actorAId: "body",
        actorBId: "visitor",
        colliderAId: "replacement",
        colliderBId: "visitor-shape",
      }]);
    } finally {
      backend.dispose();
    }
  });

  it("teleports falling and sleeping bodies immediately and preserves or resets both velocities", async () => {
    const backend = await create(-9.81);
    try {
      body(backend, "body", "dynamic", pose(0, 5));
      backend.createCollider(box());
      const havok = backend.havok;
      const handle = native(backend);
      backend.setBodyLinearVelocity("body", { x: 2 });
      backend.setBodyAngularVelocity("body", { x: 0, y: 1, z: 0 });
      for (let i = 0; i < 10; i++) backend.step(1 / 60);
      const linear = [...havok.HP_Body_GetLinearVelocity(handle)[1]];
      const angular = [...havok.HP_Body_GetAngularVelocity(handle)[1]];
      backend.teleportBody("body", {
        ...pose(8),
        rotation: { x: 0, y: 0, z: 0, w: 3 },
      });
      expectNear(fromNative(havok.HP_Body_GetQTransform(handle)[1][0]), [8, 0, 0]);
      expect(trace(backend, 8).hit).toBe(true);
      expect(trace(backend).hit).toBe(false);
      expect(havok.HP_Body_GetLinearVelocity(handle)[1]).toEqual(linear);
      expect(havok.HP_Body_GetAngularVelocity(handle)[1]).toEqual(angular);
      backend.step(1 / 60);
      expect(backend.getBodyTransform("body")!.position.x).toBeGreaterThan(8);
      expect(backend.getBodyTransform("body")!.position.y).toBeLessThan(0);
      havok.HP_Body_SetActivationState(handle, havok.ActivationState.INACTIVE);
      expect(havok.HP_Body_GetActivationState(handle)[1]).toBe(
        havok.ActivationState.INACTIVE,
      );
      backend.teleportBody("body", pose(12), { velocity: "reset" });
      expect(trace(backend, 12).hit).toBe(true);
      expect(havok.HP_Body_GetLinearVelocity(handle)[1]).toEqual([0, 0, 0]);
      expect(havok.HP_Body_GetAngularVelocity(handle)[1]).toEqual([0, 0, 0]);
      backend.step(1 / 60);
      expect(backend.getBodyTransform("body")!.position.x).toBeCloseTo(12);
      expect(backend.getBodyTransform("body")!.position.y).toBeLessThan(0);
      const transform = vi
        .spyOn(havok, "HP_Body_SetQTransform")
        .mockImplementationOnce(() => {
          throw new Error("teleport failed");
        });
      expect(() => backend.teleportBody("body", pose(20))).toThrow(
        "teleport failed",
      );
      transform.mockRestore();
      const failedAdd = vi
        .spyOn(havok, "HP_World_AddBody")
        .mockReturnValueOnce(havok.Result.RESULT_FAIL);
      expect(() => backend.teleportBody("body", pose(30))).toThrow(
        "query membership insertion failed",
      );
      failedAdd.mockRestore();
      expect(trace(backend, 12).hit).toBe(true);
      expect(trace(backend, 30).hit).toBe(false);
      expect(native(backend)).toBe(handle);
      const failedPose = vi
        .spyOn(havok, "HP_Body_SetQTransform")
        .mockReturnValueOnce(havok.Result.RESULT_FAIL);
      expect(() => backend.teleportBody("body", pose(30))).toThrow(
        "native body teleport failed",
      );
      failedPose.mockRestore();
      expect(trace(backend, 12).hit).toBe(true);

      backend.updateBody("body", { motionType: "kinematic" });
      backend.createCharacterController({ id: "movement", bodyId: "body", offset: 0.01 });
      const previousPose = backend.getBodyTransform("body")!;
      const failedMovement = vi.spyOn(havok, "HP_Body_SetQTransform")
        .mockReturnValueOnce(havok.Result.RESULT_FAIL);
      expect(() => backend.moveCharacter("movement", { x: 0, y: 0, z: 0 }, 1 / 60, pose(20)))
        .toThrow("native body teleport failed");
      failedMovement.mockRestore();
      expect(backend.getBodyTransform("body")).toEqual(previousPose);
      expectNear(fromNative(havok.HP_Body_GetQTransform(handle)[1][0]), [
        previousPose.position.x, previousPose.position.y, previousPose.position.z,
      ]);
      expect(backend.moveCharacter("movement", { x: 0, y: 0, z: 0 }, 1 / 60)?.position)
        .toEqual(previousPose.position);
      expect(backend.moveCharacter("movement", { x: 0.1, y: 0, z: 0 }, 1 / 60, pose(20))?.position.x)
        .toBeCloseTo(20.1);
      backend.step(1 / 60);
      expect(backend.getBodyTransform("body")?.position.x).toBeCloseTo(20.1);
      const failedRollback = vi.spyOn(havok, "HP_Body_SetQTransform")
        .mockReturnValueOnce(havok.Result.RESULT_FAIL)
        .mockReturnValueOnce(havok.Result.RESULT_FAIL);
      expect(() => backend.moveCharacter("movement", { x: 0, y: 0, z: 0 }, 1 / 60, pose(30)))
        .toThrow("Movement pose rollback failed");
      failedRollback.mockRestore();
      expect(() => backend.moveCharacter("movement", { x: 1, y: 0, z: 0 }, 1 / 60, pose(40)))
        .toThrow("Movement pose rollback failed");
    } finally {
      backend.dispose();
    }
  });

  it("keeps constraints and body policy on the same native handle across immediate teleports", async () => {
    const backend = await create();
    try {
      body(backend, "anchor");
      body(backend, "body", "dynamic", pose(2));
      backend.createCollider(box());
      const havok = backend.havok;
      const handle = native(backend);
      backend.updateBody("body", {
        linearDamping: 0.2,
        angularDamping: 0.3,
        gravityScale: 0.4,
        mass: 3,
      });
      const mass = havok.HP_Body_GetMassProperties(handle)[1];
      backend.createConstraint({
        id: "tether",
        kind: "distance",
        bodyAId: "anchor",
        bodyBId: "body",
        anchorA: { x: 0, y: 0, z: 0 },
        anchorB: { x: 0, y: 0, z: 0 },
        distance: 2,
      });
      backend.step(1 / 60);
      backend.teleportBody("body", pose(8));
      expect(trace(backend, 8).actorId).toBe("body");
      expect(native(backend)).toBe(handle);
      expect(havok.HP_Body_GetMassProperties(handle)[1]).toEqual(mass);
      expect(havok.HP_Body_GetLinearDamping(handle)[1]).toBeCloseTo(0.2);
      expect(havok.HP_Body_GetAngularDamping(handle)[1]).toBeCloseTo(0.3);
      expect(havok.HP_Body_GetGravityFactor(handle)[1]).toBeCloseTo(0.4);
      for (let i = 0; i < 90; i++) backend.step(1 / 60);
      expect(
        Math.abs(backend.getBodyTransform("body")!.position.x),
      ).toBeLessThan(2.1);
    } finally {
      backend.dispose();
    }
  });

  it("moves a kinematic pusher by targets", async () => {
    const backend = await create();
    try {
      body(backend, "body", "kinematic", pose(-2));
      backend.createCollider(box());
      body(backend, "pushed", "dynamic");
      backend.createCollider({ ...box("pushed-shape"), bodyId: "pushed" });
      for (let i = 0; i < 90; i++) {
        backend.setBodyTargetTransform("body", pose(-2 + (i + 1) / 30));
        backend.step(1 / 60);
      }
      expect(backend.getBodyTransform("body")!.position.x).toBeCloseTo(1, 2);
      expect(backend.getBodyTransform("pushed")!.position.x).toBeGreaterThan(
        1.5,
      );
    } finally {
      backend.dispose();
    }
  });

  it.each([
    ["further than", { position: { x: 5000, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }],
    ["turned more than", { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 1, z: 0, w: 0 } }],
  ])("puts a kinematic body at a target %s its speed limits allow in a step", async (_beyond, target) => {
    const backend = await create();
    try {
      body(backend, "body", "kinematic");
      backend.createCollider(box());
      backend.step(1 / 60);
      backend.setBodyTargetTransform("body", target);
      for (let i = 0; i < 2; i++) {
        backend.step(1 / 60);
        expect(backend.getBodyTransform("body")).toEqual(target);
      }
      expect(trace(backend, target.position.x).actorId).toBe("body");
    } finally {
      backend.dispose();
    }
  });

  it("lets a body fall that turned dynamic after it was sent to turn", async () => {
    const backend = await create(-1000);
    try {
      body(backend, "body", "kinematic");
      backend.createCollider(box());
      backend.step(1 / 60);
      backend.setBodyTargetTransform("body", { position: { x: 20, y: 0, z: 0 }, rotation: { x: 0, y: Math.sin(0.35), z: 0, w: Math.cos(0.35) } });
      backend.updateBody("body", { motionType: "dynamic" });
      // Havok holds on to the target for this step, and from there on the body keeps the speed.
      let height = 0;
      for (const x of [20, 40, 60]) {
        backend.step(1 / 60);
        const { position } = backend.getBodyTransform("body")!;
        expect(position.x).toBeCloseTo(x, 1);
        expect(position.y).toBeLessThan(height - 0.1);
        height = position.y;
      }
    } finally {
      backend.dispose();
    }
  });

  it.each([5, 20, 40, 43, 80])("turns a kinematic body all of %i degrees in one step", async (degrees) => {
    const backend = await create();
    try {
      body(backend, "body", "kinematic");
      backend.createCollider(box());
      backend.step(1 / 60);
      const half = (degrees * Math.PI) / 360, target = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) } };
      backend.setBodyTargetTransform("body", target);
      backend.step(1 / 60);
      const { rotation } = backend.getBodyTransform("body")!;
      expect(rotation.y).toBeCloseTo(target.rotation.y, 5);
      expect(rotation.w).toBeCloseTo(target.rotation.w, 5);
      expect(backend.getBodyVelocity("body")!.angular.y).toBeCloseTo(((degrees * Math.PI) / 180) * 60, -1);
      // It stays there, natively too.
      backend.setBodyTargetTransform("body", target);
      backend.step(1 / 60);
      expect(backend.getBodyTransform("body")!.rotation.y).toBeCloseTo(target.rotation.y, 5);
    } finally {
      backend.dispose();
    }
  });

  it("applies kinematic targets through reused native vectors and rejects a bad one", async () => {
    const backend = await create();
    body(backend, "lift", "kinematic", pose(0, 0, 20));
    backend.createCollider({ ...box("lift-shape"), bodyId: "lift" });
    body(backend, "platform", "kinematic", pose(0, 0, 40));
    backend.createCollider({ ...box("platform-shape"), bodyId: "platform" });
    try {
      const setTarget = vi.spyOn(backend.havok, "HP_Body_SetTargetQTransform");
      // One caller-owned pose serves both bodies, as the runtime's sync does (moves stay under Havok's speed cap).
      const target = pose(1, 0, 20);
      backend.setBodyTargetTransform("lift", target);
      target.position.x = 1.5;
      target.position.z = 40;
      backend.setBodyTargetTransform("platform", target);
      expect(setTarget.mock.calls[1]![1]).toBe(setTarget.mock.calls[0]![1]);
      expect(setTarget.mock.calls[1]![1][0]).toBe(setTarget.mock.calls[0]![1][0]);
      expect(setTarget.mock.calls[1]![1][1]).toBe(setTarget.mock.calls[0]![1][1]);
      backend.step(1 / 60);
      expect(backend.getBodyTransform("lift")!.position.x).toBeCloseTo(1);
      expect(backend.getBodyTransform("platform")!.position).toMatchObject({ x: expect.closeTo(1.5), z: expect.closeTo(40) });
      expect(() => backend.setBodyTargetTransform("lift", pose(Number.NaN))).toThrow("finite position");
      expect(() => backend.setBodyTargetTransform("lift", { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 0 } }))
        .toThrow("nonzero quaternion");
    } finally {
      backend.dispose();
    }
  });
});

describe("Havok contact reports", () => {
  it("reports one hit per collider pair per poll window, naming the colliders that touch whatever their order", async () => {
    const backend = await create();
    // 1 m boxes, as a game builds them.
    const M = UNITS_PER_METRE;
    try {
      body(backend, "pad");
      backend.createCollider({ ...box("own", 0, 0.5 * M), bodyId: "pad" });
      // A shape hosted for the pad on another body, created after the pad's own.
      body(backend, "host", "kinematic", pose(50 * M));
      backend.createCollider({ ...box("hosted", 0, 0.5 * M), bodyId: "host", actorId: "pad" });
      body(backend, "visitor", "dynamic", pose(0, 0.9 * M));
      backend.createCollider({ ...box("visitor-shape", 0, 0.5 * M), bodyId: "visitor" });
      const hits = () =>
        backend
          .pollContacts()
          .filter((event) => event.kind === "hit")
          .map(({ actorAId, actorBId, colliderAId, colliderBId }) => ({ actorAId, actorBId, colliderAId, colliderBId }));
      // Overlapping steps keep reporting the pair; only the first report of the window survives.
      for (let i = 0; i < 3; i++) backend.step(1 / 60);
      expect(hits()).toEqual([
        { actorAId: "pad", actorBId: "visitor", colliderAId: "own", colliderBId: "visitor-shape" },
      ]);
      // A transaction on the pad's body re-lists "own" behind the host's shape, which is not the one that is touched.
      backend.createCollider({ ...box("extra", 3 * M, 0.5 * M), bodyId: "pad" });
      for (let i = 0; i < 3; i++) backend.step(1 / 60);
      expect(hits()).toEqual([
        { actorAId: "pad", actorBId: "visitor", colliderAId: "own", colliderBId: "visitor-shape" },
      ]);
    } finally {
      backend.dispose();
    }
  });
});
