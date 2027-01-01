import { describe, expect, it, beforeEach } from "vitest";
import {
  createPhysicsBackend,
  createSoftwarePhysicsBackend,
  loadedBackendModules,
  parseColliderProperties,
  parseRigidBodyProperties,
  scaleColliderShape,
  type ColliderDesc,
  type PhysicsBackend,
} from "./index";
import { resetLoadedBackendModules } from "./create-backend";

function identity() {
  return {
    position: { x: 0, y: 5, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}

it.each(["software", "rapier"] as const)("%s applies an off-centre impulse as translation and rotation", async (kind) => {
  const gravity = { x: 0, y: 0, z: 0 };
  const backend = kind === "software"
    ? createSoftwarePhysicsBackend("3d", gravity)
    : await createPhysicsBackend({ kind: "2d", gravity });
  try {
    backend.createBody({
      id: "body", actorId: "actor", motionType: "dynamic", mass: 2,
      linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: identity(),
    });
    backend.createCollider({
      id: "shape", bodyId: "body",
      shape: backend.kind === "2d"
        ? { kind: "box2d", halfExtents: { x: 1, y: 0.5 } }
        : { kind: "box", halfExtents: { x: 1, y: 0.5, z: 1 } },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    });
    backend.step(1 / 60);
    backend.addImpulseAtPoint("body", { x: 0, y: 2, z: 0 }, { x: 1, y: 5, z: 0 });
    expect(backend.getBodyVelocity("body")!.linear.y).toBeGreaterThan(0);
    expect(backend.getBodyVelocity("body")!.angular.z).toBeGreaterThan(0);
    backend.step(1 / 60);
    expect(backend.getBodyTransform("body")!.position.y).toBeGreaterThan(5);
    expect(backend.getBodyTransform("body")!.rotation.z).toBeGreaterThan(0);
    backend.destroyBody("body");
    expect(backend.getBodyVelocity("body")).toBeNull();
  } finally { backend.dispose(); }
});

it.each(["software", "rapier", "havok"] as const)("%s reads a body pose into a caller-owned object", async (kind) => {
  const gravity = { x: 0, y: 0, z: 0 };
  const backend = kind === "software"
    ? createSoftwarePhysicsBackend("3d", gravity)
    : await createPhysicsBackend({ kind: kind === "rapier" ? "2d" : "3d", gravity });
  try {
    const quarterTurn = backend.kind === "2d"
      ? { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }
      : { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    backend.createBody({
      id: "body", actorId: "actor", motionType: "kinematic", mass: 1,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 1, y: 2, z: backend.kind === "2d" ? 0 : 3 }, rotation: quarterTurn },
    });
    backend.createCollider({
      id: "shape", bodyId: "body", shape: backend.kind === "2d" ? { kind: "circle", radius: 0.5 } : { kind: "sphere", radius: 0.5 },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    });
    backend.step(1 / 60);
    const out = { position: { x: 9, y: 9, z: 9 }, rotation: { x: 9, y: 9, z: 9, w: 9 } };
    expect(backend.readBodyTransform("body", out)).toBe(true);
    expect(out).toEqual(backend.getBodyTransform("body"));
    expect(out.position.x).toBeCloseTo(1);
    // A body that is gone leaves the caller's object as it was.
    const before = structuredClone(out);
    backend.destroyBody("body");
    expect(backend.readBodyTransform("body", out)).toBe(false);
    expect(out).toEqual(before);
  } finally { backend.dispose(); }
});

it("keeps Rapier teleport/target rotation consistent in body readback", async () => {
  const backend = await createPhysicsBackend({
    kind: "2d",
    gravity: { x: 0, y: 0, z: 0 },
  });
  try {
    const quarterTurn = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
    backend.createBody({
      id: "planar",
      actorId: "planar",
      motionType: "kinematic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: { position: { x: 0, y: 0, z: 0 }, rotation: quarterTurn },
    });
    expect(backend.getBodyTransform("planar")!.rotation.z).toBeCloseTo(
      Math.SQRT1_2,
    );
    backend.createCollider({
      id: "planar-shape",
      bodyId: "planar",
      shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.step(1 / 60);
    backend.teleportBody("planar", {
      position: { x: 2, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 2 },
    });
    expect(
      backend.lineTrace({ x: 2, y: 2, z: 0 }, { x: 2, y: -2, z: 0 }).actorId,
    ).toBe("planar");
    expect(
      backend.lineTrace({ x: 0, y: 2, z: 0 }, { x: 0, y: -2, z: 0 }).hit,
    ).toBe(false);
    expect(backend.getBodyTransform("planar")!.rotation.w).toBeCloseTo(1);
    backend.setBodyTargetTransform("planar", {
      position: { x: 4, y: 1, z: 0 },
      rotation: quarterTurn,
    });
    backend.step(1 / 60);
    expect(backend.getBodyTransform("planar")!.position.x).toBeCloseTo(4);
    expect(backend.getBodyTransform("planar")!.rotation.z).toBeCloseTo(
      Math.SQRT1_2,
    );
  } finally {
    backend.dispose();
  }
});

it("retires Rapier trigger pairs when both colliders are removed before polling and permits reuse", async () => {
  const backend = await createPhysicsBackend({
    kind: "2d",
    gravity: { x: 0, y: 0, z: 0 },
  });
  const collider = (id: string) => ({
    id,
    bodyId: id,
    shape: { kind: "box2d" as const, halfExtents: { x: 0.5, y: 0.5 } },
    isTrigger: id === "trigger",
    layer: 1,
    mask: 0xffffffff,
    friction: 0,
    restitution: 0,
  });
  try {
    for (const id of ["trigger", "visitor"]) {
      backend.createBody({
        id,
        actorId: id,
        motionType: id === "trigger" ? "static" : "dynamic",
        mass: 1,
        linearDamping: 0,
        angularDamping: 0,
        gravityScale: 0,
        transform: identity(),
      });
      backend.createCollider(collider(id));
    }
    backend.step(1 / 60);
    expect(backend.pollContacts().map((event) => event.kind)).toEqual([
      "overlapBegin",
    ]);
    backend.destroyCollider("trigger");
    backend.destroyCollider("visitor");
    expect(backend.pollContacts().map((event) => event.kind)).toEqual([
      "overlapEnd",
    ]);
    expect(
      backend.lineTrace({ x: 0, y: 7, z: 0 }, { x: 0, y: 3, z: 0 }).hit,
    ).toBe(false);
    for (const id of ["trigger", "visitor"])
      backend.createCollider(collider(id));
    backend.step(1 / 60);
    expect(backend.pollContacts().map((event) => event.kind)).toEqual([
      "overlapBegin",
    ]);
  } finally {
    backend.dispose();
  }
});

async function runFallScenario(backend: PhysicsBackend): Promise<number> {
  backend.createBody({
    id: "dynamic",
    actorId: "actor-a",
    motionType: "dynamic",
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 1,
    transform: identity(),
  });
  backend.createCollider({
    id: "col-a",
    bodyId: "dynamic",
    shape:
      backend.kind === "2d"
        ? { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }
        : { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger: false,
    layer: 1,
    mask: 0xffffffff,
  });
  backend.createBody({
    id: "ground",
    actorId: "actor-ground",
    motionType: "static",
    mass: 0,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 0,
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
  });
  backend.createCollider({
    id: "col-g",
    bodyId: "ground",
    shape:
      backend.kind === "2d"
        ? { kind: "box2d", halfExtents: { x: 5, y: 0.5 } }
        : { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger: false,
    layer: 1,
    mask: 0xffffffff,
  });

  for (let i = 0; i < 120; i++) backend.step(1 / 60);
  const t = backend.getBodyTransform("dynamic");
  return t?.position.y ?? NaN;
}

describe("@haptic/physics", () => {
  beforeEach(() => {
    resetLoadedBackendModules();
  });

  it("parses rigid body and collider properties with defaults", () => {
    expect(parseRigidBodyProperties({})).toEqual({
      motionType: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 1,
      axisLocks: { positionX: false, positionY: false, positionZ: false, rotationX: false, rotationY: false, rotationZ: false },
    });
    // Only `true` locks an axis.
    expect(parseRigidBodyProperties({ lockPositionY: true, lockRotationZ: true, lockRotationX: "yes" }).axisLocks)
      .toEqual({ positionX: false, positionY: true, positionZ: false, rotationX: false, rotationY: false, rotationZ: true });
    expect(parseColliderProperties({}, "3d").shape.kind).toBe("box");
    expect(parseColliderProperties({}, "2d").shape.kind).toBe("box2d");
    expect(parseColliderProperties({}, "3d").renderInGame).toBe(false);
    expect(
      parseColliderProperties({ renderInGame: true }, "3d").renderInGame,
    ).toBe(true);
  });

  it("software 3d: dynamic body falls and lineTrace hits ground", async () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: -9.81,
      z: 0,
    });
    const y = await runFallScenario(backend);
    expect(y).toBeLessThan(5);
    expect(y).toBeGreaterThanOrEqual(0.9);

    const hit = backend.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 });
    expect(hit.hit).toBe(true);
    expect(hit.actorId).toBeTruthy();
    backend.dispose();
  });

  it.each(["software", "rapier"] as const)(
    "%s: partial velocity updates preserve gravity and reject non-dynamic motion",
    async (kind) => {
      const backend =
        kind === "software"
          ? createSoftwarePhysicsBackend("3d", { x: 0, y: -9.81, z: 0 })
          : await createPhysicsBackend({
              kind: "2d",
              gravity: { x: 0, y: -9.81, z: 0 },
            });
      try {
        backend.createBody({
          id: "moving",
          actorId: "actor",
          motionType: "dynamic",
          mass: 1,
          linearDamping: 0,
          angularDamping: 0,
          gravityScale: 1,
          transform: identity(),
        });
        for (let i = 0; i < 15; i += 1) backend.step(1 / 60);
        const before = backend.getBodyTransform("moving")!.position;
        for (let i = 0; i < 15; i += 1) {
          backend.setBodyLinearVelocity("moving", { x: 2 });
          backend.step(1 / 60);
        }
        const after = backend.getBodyTransform("moving")!.position;
        expect(after.x - before.x).toBeCloseTo(0.5, 2);
        expect(after.y).toBeLessThan(before.y - 0.7);
        backend.updateBody("moving", { motionType: "static" });
        backend.setBodyLinearVelocity("moving", { x: 100 });
        backend.step(1 / 60);
        expect(backend.getBodyTransform("moving")!.position).toEqual(after);
      } finally {
        backend.dispose();
      }
    },
  );

  it("software 2d: sphere overlap and character controller move", () => {
    const backend = createSoftwarePhysicsBackend("2d", {
      x: 0,
      y: -9.81,
      z: 0,
    });
    backend.createBody({
      id: "player",
      actorId: "p",
      motionType: "kinematic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "pc",
      bodyId: "player",
      shape: { kind: "box2d", halfExtents: { x: 0.4, y: 0.4 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.createCharacterController({
      id: "cc",
      bodyId: "player",
      offset: 0.01,
    });
    const moved = backend.moveCharacter("cc", { x: 1, y: 0, z: 0 }, 1 / 60);
    expect(moved?.position.x).toBeCloseTo(1, 5);
    const overlap = backend.sphereOverlap({ x: 1, y: 1, z: 0 }, 1);
    expect(overlap.bodyIds).toContain("player");
    backend.dispose();
  });

  it("software destroyBody drops colliders and character controllers", () => {
    const backend = createSoftwarePhysicsBackend("2d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "player",
      actorId: "p",
      motionType: "kinematic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "pc",
      bodyId: "player",
      shape: { kind: "box2d", halfExtents: { x: 0.4, y: 0.4 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.createCharacterController({
      id: "cc",
      bodyId: "player",
      offset: 0.01,
    });
    backend.destroyBody("player");
    expect(
      backend.moveCharacter("cc", { x: 1, y: 0, z: 0 }, 1 / 60),
    ).toBeNull();
    expect(backend.sphereOverlap({ x: 0, y: 1, z: 0 }, 1).bodyIds).toEqual([]);
    expect(backend.getBodyTransform("player")).toBeNull();
    backend.dispose();
  });

  it("software destroyCharacterController stops later moves without destroying the body", () => {
    const backend = createSoftwarePhysicsBackend("2d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "player",
      actorId: "p",
      motionType: "kinematic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCharacterController({
      id: "cc",
      bodyId: "player",
      offset: 0.01,
    });
    backend.destroyCharacterController("cc");
    expect(
      backend.moveCharacter("cc", { x: 1, y: 0, z: 0 }, 1 / 60),
    ).toBeNull();
    expect(backend.getBodyTransform("player")?.position.x).toBe(0);
    backend.dispose();
  });

  it("Rapier destroyBody also tears down the character controller", async () => {
    const backend = await createPhysicsBackend({
      kind: "2d",
      gravity: { x: 0, y: 0, z: 0 },
    });
    backend.createBody({
      id: "player",
      actorId: "p",
      motionType: "kinematic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "pc",
      bodyId: "player",
      shape: { kind: "box2d", halfExtents: { x: 0.4, y: 0.4 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.createCharacterController({
      id: "cc",
      bodyId: "player",
      offset: 0.01,
    });
    expect(
      backend.moveCharacter("cc", { x: 0.5, y: 0, z: 0 }, 1 / 60),
    ).not.toBeNull();
    backend.destroyBody("player");
    expect(
      backend.moveCharacter("cc", { x: 1, y: 0, z: 0 }, 1 / 60),
    ).toBeNull();
    expect(backend.getBodyTransform("player")).toBeNull();
    backend.dispose();
  });

  it("lazy factory loads only Havok for 3d worlds", async () => {
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: -9.81, z: 0 },
    });
    expect(loadedBackendModules.havok).toBe(true);
    expect(loadedBackendModules.rapier).toBe(false);
    expect(backend.kind).toBe("3d");
    const y = await runFallScenario(backend);
    expect(Number.isFinite(y)).toBe(true);
    backend.dispose();
  });

  it("Rapier closed chain colliders catch traces on every rectangle edge", async () => {
    const backend = await createPhysicsBackend({
      kind: "2d",
      gravity: { x: 0, y: 0, z: 0 },
    });
    backend.createBody({
      id: "ground",
      actorId: "actor-ground",
      motionType: "static",
      mass: 0,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "loop",
      bodyId: "ground",
      shape: {
        kind: "chain",
        loop: true,
        points: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 2 },
          { x: 0, y: 2 },
        ],
      },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    const left = backend.lineTrace({ x: -1, y: 1, z: 0 }, { x: 1, y: 1, z: 0 });
    const right = backend.lineTrace({ x: 3, y: 1, z: 0 }, { x: 1, y: 1, z: 0 });
    const top = backend.lineTrace({ x: 1, y: 3, z: 0 }, { x: 1, y: 1, z: 0 });
    const bottom = backend.lineTrace(
      { x: 1, y: -1, z: 0 },
      { x: 1, y: 1, z: 0 },
    );
    expect(left?.hit).toBe(true);
    expect(right?.hit).toBe(true);
    expect(top?.hit).toBe(true);
    expect(bottom?.hit).toBe(true);
    // The closing edge is part of the same collider: an overlap that moves from
    // the first edge onto the closing (left) edge stays open until both are left.
    backend.createBody({
      id: "probe", actorId: "actor-probe", motionType: "kinematic", mass: 1,
      linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 0.1, y: 0.1, z: 0 }, rotation: identityRotation() },
    });
    backend.createCollider({
      id: "probe-col", bodyId: "probe", shape: { kind: "box2d", halfExtents: { x: 0.2, y: 0.2 } },
      friction: 0, restitution: 0, isTrigger: true, layer: 1, mask: 0xffffffff,
    });
    const overlaps = (x: number, y: number) => {
      backend.teleportBody("probe", { position: { x, y, z: 0 }, rotation: identityRotation() });
      backend.step(1 / 60);
      return backend.pollContacts().filter((event) => event.kind !== "hit").map((event) => event.kind);
    };
    expect(overlaps(0.1, 0.1)).toEqual(["overlapBegin"]);
    expect(overlaps(0.1, 1)).toEqual([]);
    expect(overlaps(1, 1)).toEqual(["overlapEnd"]);
    backend.dispose();
  });

  it("Rapier gives a dynamic body its authored mass, whatever its colliders' area", async () => {
    const backend = await createPhysicsBackend({
      kind: "2d", gravity: { x: 0, y: 0, z: 0 },
    });
    try {
      backend.createBody({
        id: "crate", actorId: "crate", motionType: "dynamic", mass: 2,
        linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: identity(),
      });
      // An area of 4 would add 4 units of default-density mass.
      for (const [id, half, x] of [["crate-col", 1, 0], ["crate-handle", 0.5, 1.5]] as const) {
        backend.createCollider({
          id, bodyId: "crate", shape: { kind: "box2d", halfExtents: { x: half, y: half } },
          translation: { x, y: 0, z: 0 },
          friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
        });
      }
      const pushed = (velocity: number) => {
        backend.addImpulse("crate", { x: 4, y: 0, z: 0 });
        expect(backend.getBodyVelocity("crate")!.linear.x).toBeCloseTo(velocity, 4);
      };
      pushed(2);
      // The remaining collider carries the whole mass.
      backend.destroyCollider("crate-handle");
      pushed(4);
      backend.updateBody("crate", { mass: 4 });
      pushed(5);
    } finally { backend.dispose(); }
  });

  it("lazy factory loads only Rapier for 2d worlds", async () => {
    resetLoadedBackendModules();
    const backend = await createPhysicsBackend({
      kind: "2d",
      gravity: { x: 0, y: -9.81, z: 0 },
    });
    expect(loadedBackendModules.rapier).toBe(true);
    expect(loadedBackendModules.havok).toBe(false);
    expect(backend.kind).toBe("2d");
    const y = await runFallScenario(backend);
    expect(Number.isFinite(y)).toBe(true);
    backend.dispose();
  });

  it("reads negative primitive sizes as unsigned so simulation still accepts them", () => {
    expect(
      parseColliderProperties(
        { shape: { kind: "box2d", halfExtents: { x: -1, y: 0.5 } } },
        "2d",
      ).shape,
    ).toEqual({ kind: "box2d", halfExtents: { x: 1, y: 0.5 } });
    expect(
      parseColliderProperties({ shape: { kind: "sphere", radius: -0.5 } }, "3d")
        .shape,
    ).toEqual({ kind: "sphere", radius: 0.5 });
    expect(() =>
      parseColliderProperties(
        { shape: { kind: "box", halfExtents: { x: 0, y: 1, z: 1 } } },
        "3d",
      ),
    ).toThrow("finite and positive");
  });

  it("parses extended collider shapes for both worlds", () => {
    expect(
      parseColliderProperties({ shape: { kind: "sphere", radius: 2 } }, "3d")
        .shape,
    ).toEqual({ kind: "sphere", radius: 2 });
    expect(
      parseColliderProperties({ shape: { kind: "circle", radius: 1 } }, "2d")
        .shape,
    ).toEqual({ kind: "circle", radius: 1 });
    expect(
      parseColliderProperties(
        {
          shape: {
            kind: "chain",
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 0 },
            ],
            loop: true,
          },
        },
        "2d",
      ).shape.kind,
    ).toBe("chain");
    expect(
      parseColliderProperties(
        {
          shape: {
            kind: "capsule2d",
            radius: 0.4,
            halfHeight: 1.2,
          },
        },
        "2d",
      ).shape,
    ).toEqual({ kind: "capsule2d", radius: 0.4, halfHeight: 1.2 });
    expect(() =>
      parseColliderProperties(
        {
          shape: {
            kind: "polygon",
            points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, "bad"],
          },
        },
        "2d",
      ),
    ).toThrow("Invalid collider point");
    expect(
      parseColliderProperties(
        { shape: { kind: "capsule", radius: 0.3, halfHeight: 0.8 } },
        "3d",
      ).shape,
    ).toEqual({ kind: "capsule", radius: 0.3, halfHeight: 0.8 });
    expect(
      parseColliderProperties(
        { shape: { kind: "cylinder", radius: 0.4, height: 2 } },
        "3d",
      ).shape,
    ).toEqual({ kind: "cylinder", radius: 0.4, height: 2 });
    expect(() =>
      parseColliderProperties(
        { shape: { kind: "convex", points: "nope" } },
        "3d",
      ),
    ).toThrow();
    expect(() =>
      parseColliderProperties(
        {
          shape: {
            kind: "mesh",
            vertices: [{ x: 1, y: 2, z: 3 }],
            indices: [0, "x", 2],
          },
        },
        "3d",
      ),
    ).toThrow("finite numbers");
    expect(() =>
      parseColliderProperties({ shape: { kind: "unknown" } }, "3d"),
    ).toThrow("Unsupported");
    expect(() =>
      parseColliderProperties({ shape: { kind: "unknown" } }, "2d"),
    ).toThrow("Unsupported");
    // A shape of the other Physics World says so, and what to do: the message is all a stopped Play shows.
    for (const [kind, world, message] of [
      ["capsule", "2d", "Capsule is a 3D shape, but physics is 2D here. Choose another Shape Kind."],
      ["circle", "3d", "Circle is a 2D shape, but physics is 3D here. Choose another Shape Kind."],
      ["capsule2d", "3d", "Capsule 2D is a 2D shape, but physics is 3D here. Choose another Shape Kind."],
      ["sprite", "3d", "Sprite Collision is a 2D shape, but physics is 3D here. Choose another Shape Kind."],
    ] as const) {
      expect(() => parseColliderProperties({ shape: { kind } }, world)).toThrow(message);
    }
    expect(() =>
      parseColliderProperties({ shape: { kind: "sphere", radius: NaN } }, "3d"),
    ).toThrow("finite numbers");
    for (const [shape, parsed] of [
      [{ kind: "sphere", radius: 0 }, { kind: "sphere", radius: 0 }],
      // Authored mesh rows stay object-per-vertex; parsing packs them for physics.
      [{ kind: "mesh", vertices: [], indices: [] }, { kind: "mesh", positions: new Float32Array(), indices: new Uint16Array() }],
    ]) {
      expect(() => parseColliderProperties({ shape }, "3d")).toThrow();
      expect(parseColliderProperties({ shape }, "3d", { validation: "authoring" }).shape).toEqual(parsed);
    }
    // Out-of-range authored indices stay visible to authoring and still fail simulation validation.
    const dangling = { kind: "mesh", vertices: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }], indices: [0, 1, 7] };
    expect(() => parseColliderProperties({ shape: dangling }, "3d")).toThrow("Invalid triangle mesh");
    expect(parseColliderProperties({ shape: dangling }, "3d", { validation: "authoring" }).shape.kind).toBe("mesh");
    expect(
      parseRigidBodyProperties({ motionType: "kinematic", mass: 2 }).motionType,
    ).toBe("kinematic");
  });

  it("scales cylinder radius on XZ and height on Y", () => {
    expect(
      scaleColliderShape(
        { kind: "cylinder", radius: 0.5, height: 2 },
        { x: 2, y: 3, z: 1 },
      ),
    ).toEqual({ kind: "cylinder", radius: 1, height: 6 });
  });

  it("software shapeSweep and impulse move a dynamic body", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "a",
      actorId: "actor",
      motionType: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "c",
      bodyId: "a",
      shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.addImpulse("a", { x: 10, y: 0, z: 0 }, 1);
    backend.step(1 / 60);
    const t = backend.getBodyTransform("a");
    expect(t!.position.x).toBeGreaterThan(0);
    const sweep = backend.shapeSweep(
      { kind: "sphere", radius: 0.25 },
      {
        position: { x: -5, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      {
        position: { x: 5, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    );
    expect(sweep.hit).toBe(true);
    backend.dispose();
  });

  it.each(["software", "rapier"] as const)("%s shapeSweep sweeps the whole shape, including an initial overlap", async (kind) => {
    const gravity = { x: 0, y: 0, z: 0 };
    const backend = kind === "software"
      ? createSoftwarePhysicsBackend("3d", gravity)
      : await createPhysicsBackend({ kind: "2d", gravity });
    const pose = (x: number, y: number) => ({ position: { x, y, z: 0 }, rotation: identityRotation() });
    const sphere = { kind: "sphere" as const, radius: 0.25 };
    try {
      backend.createBody({ id: "box", actorId: "box", motionType: "static", mass: 0,
        linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: pose(0, 0) });
      backend.createCollider({ id: "box-col", bodyId: "box",
        shape: backend.kind === "2d" ? { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }
          : { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
        friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      // The center line passes above the box; the sphere's lower half still meets it.
      expect(backend.lineTrace({ x: -5, y: 0.6, z: 0 }, { x: 5, y: 0.6, z: 0 }).hit).toBe(false);
      expect(backend.shapeSweep(sphere, pose(-5, 0.6), pose(5, 0.6))).toMatchObject({ hit: true, actorId: "box" });
      const head = backend.shapeSweep(sphere, pose(-5, 0), pose(5, 0));
      expect(head.distance).toBeCloseTo(4.25, 2);
      expect(head.location!.x).toBeCloseTo(-0.5, 2);
      expect(head.normal!.x).toBeCloseTo(-1, 2);
      const overlapping = backend.shapeSweep(sphere, pose(0.6, 0), pose(5, 0));
      expect(overlapping).toMatchObject({ hit: true, distance: 0, actorId: "box" });
      expect(overlapping.normal!.x).toBeCloseTo(1, 2);
      // A rotating sweep is rejected, not swept at its start rotation.
      const turned = { position: { x: 5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } };
      expect(() => backend.shapeSweep(sphere, pose(-5, 0), turned)).toThrow(/rotation/);
    } finally { backend.dispose(); }
  });

  it("software pushes dynamic bodies out along the shallowest axis, apart by mass, and only for colliding layers", () => {
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const body = (id: string, motionType: "static" | "dynamic", x: number, y: number,
      halfExtents = { x: 0.5, y: 0.5, z: 0.5 }, layer = 1, mask = 0xffffffff) => {
      backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0,
        gravityScale: 0, transform: { position: { x, y, z: 0 }, rotation: identityRotation() } });
      backend.createCollider({ id: `${id}-col`, bodyId: id, shape: { kind: "box", halfExtents },
        friction: 0, restitution: 0, isTrigger: false, layer, mask });
    };
    const x = (id: string) => backend.getBodyTransform(id)!.position.x;
    const y = (id: string) => backend.getBodyTransform(id)!.position.y;
    try {
      // Falling onto the seam of two floor tiles rises once by its penetration.
      body("left-tile", "static", -5, -0.5, { x: 5, y: 0.5, z: 5 });
      body("right-tile", "static", 5, -0.5, { x: 5, y: 0.5, z: 5 });
      body("lander", "dynamic", 0, 0.4);
      backend.setBodyLinearVelocity("lander", { y: -3 });
      // A wall overlapped from the side pushes sideways instead of up.
      body("wall", "static", 30, 0, { x: 0.5, y: 4, z: 4 });
      body("leaner", "dynamic", 30.9, 0);
      // Two dynamic bodies share the correction by mass.
      body("a", "dynamic", 60, 0);
      body("b", "dynamic", 60.6, 0);
      // A pair that excludes the other's layer neither contacts nor separates.
      body("floor", "static", 90, -0.5, { x: 5, y: 0.5, z: 5 });
      body("ghost", "dynamic", 90, 0.4, undefined, 2, 2);
      backend.step(1 / 60);
      expect(y("lander")).toBeCloseTo(0.5, 6);
      expect(backend.getBodyVelocity("lander")!.linear.y).toBe(0);
      expect(x("leaner")).toBeCloseTo(31, 6);
      expect(y("leaner")).toBeCloseTo(0, 6);
      expect(x("a")).toBeCloseTo(59.8, 6);
      expect(x("b")).toBeCloseTo(60.8, 6);
      expect(y("ghost")).toBeCloseTo(0.4, 6);
      expect(backend.pollContacts().some((event) => event.actorAId === "ghost" || event.actorBId === "ghost")).toBe(false);
    } finally { backend.dispose(); }
  });

  it("software 2D shapes collide as planar slabs at their body's depth, whatever their kind, while overlaps ignore depth", () => {
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const body = (id: string, z: number, shape: { kind: "box2d"; halfExtents: { x: number; y: number } } | { kind: "circle"; radius: number }) => {
      backend.createBody({ id, actorId: id, motionType: "kinematic", mass: 1, linearDamping: 0, angularDamping: 0,
        gravityScale: 0, transform: { position: { x: 0, y: 0, z }, rotation: identityRotation() } });
      backend.createCollider({ id: `${id}-col`, bodyId: id, shape, friction: 0, restitution: 0,
        isTrigger: false, layer: 1, mask: 0xffffffff });
    };
    try {
      body("ground", 0, { kind: "box2d", halfExtents: { x: 1, y: 1 } });
      // Half a metre (50 cm) in front of the ground, beyond each 1 cm slab.
      body("box", 50, { kind: "box2d", halfExtents: { x: 1, y: 1 } });
      body("circle", 50, { kind: "circle", radius: 1 });
      const touching = backend.pollContacts().flatMap((event) => [event.actorAId, event.actorBId]);
      expect(touching).not.toContain("ground");
      // Sphere Overlap reads only X/Y in a 2D world, as Rapier does.
      expect(backend.sphereOverlap({ x: 0, y: 0, z: 5 }, 0.1).actorIds.sort()).toEqual(["box", "circle", "ground"]);
    } finally { backend.dispose(); }
  });

  it("applyColliderChanges flips a blocking overlap to a trigger begin", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    for (const [id, actorId, x] of [
      ["a", "actor-a", 0],
      ["b", "actor-b", 0.25],
    ] as const) {
      backend.createBody({
        id,
        actorId,
        motionType: "static",
        mass: 0,
        linearDamping: 0,
        angularDamping: 0,
        gravityScale: 0,
        transform: {
          position: { x, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      });
      backend.createCollider({
        id: `${id}-col`,
        bodyId: id,
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
        friction: 0.5,
        restitution: 0,
        isTrigger: false,
        layer: 1,
        mask: 0xffffffff,
      });
    }
    expect(backend.pollContacts().map((event) => event.kind)).toEqual(["hit"]);
    backend.applyColliderChanges("a", {
      upsert: [
        {
          id: "a-col",
          bodyId: "a",
          shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
          friction: 0.5,
          restitution: 0,
          isTrigger: true,
          layer: 1,
          mask: 0xffffffff,
        },
      ],
      remove: [],
    });
    expect(backend.pollContacts().map((event) => event.kind)).toEqual([
      "overlapBegin",
    ]);
    backend.dispose();
  });

  it("updateBody mass changes how far an impulse moves the body", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "a",
      actorId: "actor",
      motionType: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "c",
      bodyId: "a",
      shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      friction: 0,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
    backend.updateBody("a", { mass: 10 });
    backend.addImpulse("a", { x: 10, y: 0, z: 0 }, 1);
    backend.step(1 / 60);
    const t = backend.getBodyTransform("a");
    expect(t!.position.x).toBeCloseTo(1 / 60, 5);
    backend.dispose();
  });

  it("offsets software collider AABBs by ColliderDesc translation", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "body",
      actorId: "actor",
      motionType: "static",
      mass: 0,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "col",
      bodyId: "body",
      shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
      translation: { x: 3, y: 0, z: 0 },
    });
    expect(backend.sphereOverlap({ x: 3, y: 0, z: 0 }, 0.2).bodyIds).toContain(
      "body",
    );
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).bodyIds).toEqual(
      [],
    );
    backend.dispose();
  });

  it("rotates software collider AABBs by ColliderDesc rotation", () => {
    const yaw90 = Math.SQRT1_2;
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    backend.createBody({
      id: "body",
      actorId: "actor",
      motionType: "static",
      mass: 0,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    });
    backend.createCollider({
      id: "col",
      bodyId: "body",
      shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 2 } },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
      rotation: { x: 0, y: yaw90, z: 0, w: yaw90 },
    });
    // A cylinder tilted 45° about X reaches y = 2·cos45° + 0.5·sin45° at its top rim.
    backend.createCollider({
      id: "tilted-cylinder",
      bodyId: "body",
      shape: { kind: "cylinder", radius: 0.5, height: 4 },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
      translation: { x: 10, y: 0, z: 0 },
      rotation: { x: Math.sin(Math.PI / 8), y: 0, z: 0, w: Math.cos(Math.PI / 8) },
    });
    expect(backend.sphereOverlap({ x: 10, y: 1.7, z: 1.06 }, 0.02).bodyIds).toEqual(["body"]);
    expect(
      backend.sphereOverlap({ x: 1.5, y: 0, z: 0 }, 0.2).bodyIds,
    ).toContain("body");
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 1.5 }, 0.2).bodyIds).toEqual(
      [],
    );
    backend.dispose();
  });

  it("preferSoftware never loads wasm backends", async () => {
    resetLoadedBackendModules();
    const backend = await createPhysicsBackend({
      kind: "3d",
      gravity: { x: 0, y: -9.81, z: 0 },
      preferSoftware: true,
    });
    expect(loadedBackendModules.havok).toBe(false);
    expect(loadedBackendModules.rapier).toBe(false);
    backend.dispose();
  });

  it("polls blocking overlap as hit every call while the pair overlaps", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    placeBox(backend, "a", "actor-a", { x: 0, y: 0, z: 0 }, false);
    placeBox(backend, "b", "actor-b", { x: 0.4, y: 0, z: 0 }, false);
    const first = backend.pollContacts();
    expect(first).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "hit",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    expect(first.some((event) => event.kind.startsWith("overlap"))).toBe(false);
    const second = backend.pollContacts();
    expect(second.some((event) => event.kind === "hit")).toBe(true);
    backend.dispose();
  });

  it("polls trigger overlap as begin then end when the pair separates", () => {
    const backend = createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
    placeBox(backend, "a", "actor-a", { x: 0, y: 0, z: 0 }, false);
    placeBox(backend, "b", "actor-b", { x: 0.4, y: 0, z: 0 }, true);
    const begun = backend.pollContacts();
    expect(begun).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overlapBegin",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    expect(begun.some((event) => event.kind === "hit")).toBe(false);
    expect(
      backend.pollContacts().some((event) => event.kind === "overlapBegin"),
    ).toBe(false);
    backend.teleportBody("b", {
      position: { x: 10, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
    const ended = backend.pollContacts();
    expect(ended).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overlapEnd",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    backend.dispose();
  });

  it("Rapier pollContacts includes collider ids for blocking and trigger pairs", async () => {
    const backend = await createPhysicsBackend({
      kind: "2d",
      gravity: { x: 0, y: 0, z: 0 },
    });
    placeBox2d(backend, "a", "actor-a", { x: 0, y: 0 }, false);
    placeBox2d(backend, "b", "actor-b", { x: 0.4, y: 0 }, false);
    backend.step(1 / 60);
    const hits = backend.pollContacts();
    expect(hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "hit",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    expect(hits.some((event) => event.kind.startsWith("overlap"))).toBe(false);

    backend.dispose();
    const triggerBackend = await createPhysicsBackend({
      kind: "2d",
      gravity: { x: 0, y: 0, z: 0 },
    });
    placeBox2d(triggerBackend, "a", "actor-a", { x: 0, y: 0 }, false);
    placeBox2d(triggerBackend, "b", "actor-b", { x: 0.4, y: 0 }, true);
    triggerBackend.step(1 / 60);
    const begun = triggerBackend.pollContacts();
    expect(begun).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overlapBegin",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    expect(begun.some((event) => event.kind === "hit")).toBe(false);
    triggerBackend.teleportBody("b", {
      position: { x: 10, y: 0, z: 0 },
      rotation: identityRotation(),
    });
    triggerBackend.step(1 / 60);
    const ended = triggerBackend.pollContacts();
    expect(ended).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overlapEnd",
          actorAId: "actor-a",
          actorBId: "actor-b",
          colliderAId: "a-col",
          colliderBId: "b-col",
        }),
      ]),
    );
    triggerBackend.dispose();
  });

  const flatWorld = (gravityY = 0) => createPhysicsBackend({ kind: "2d", gravity: { x: 0, y: gravityY, z: 0 } });
  const traceAcross = (backend: PhysicsBackend) => backend.lineTrace({ x: -500, y: 0, z: 0 }, { x: 500, y: 0, z: 0 });
  /** The event kinds of each of `steps` polls, one after every step. */
  const kindsPerStep = (backend: PhysicsBackend, steps: number) => Array.from({ length: steps }, () => {
    backend.step(1 / 60);
    return backend.pollContacts().map((event) => event.kind);
  });

  it("Rapier keeps simulating when a body leaves after a query, before the world's first step", async () => {
    const backend = await flatWorld();
    placeBox2d(backend, "a", "actor-a", { x: 0, y: 0 }, false);
    placeBox2d(backend, "b", "actor-b", { x: 900, y: 0 }, false);
    traceAcross(backend);
    backend.destroyBody("a");
    backend.setBodyLinearVelocity("b", { x: 60 });
    backend.step(1 / 60);
    expect(backend.getBodyTransform("b")?.position.x).toBeCloseTo(901, 3);
    backend.dispose();
  });

  it.each([
    ["ends an overlap", true, ["overlapEnd"]],
    ["stops hitting", false, []],
  ] as const)("Rapier %s when a trace follows the teleport that parts the pair", async (_name, isTrigger, parted) => {
    const backend = await flatWorld();
    placeBox2d(backend, "a", "actor-a", { x: 0, y: 0 }, false);
    placeBox2d(backend, "b", "actor-b", { x: 0.4, y: 0 }, isTrigger);
    kindsPerStep(backend, 1);
    backend.teleportBody("b", { position: { x: 50, y: 0, z: 0 }, rotation: identityRotation() });
    traceAcross(backend);
    expect(kindsPerStep(backend, 3)).toEqual([parted, [], []]);
    backend.dispose();
  });

  it("Rapier restarts an overlap once when both colliders are replaced in a frame, one of them on another layer", async () => {
    const backend = await flatWorld();
    placeBox2d(backend, "a", "actor-a", { x: 0, y: 0 }, true);
    placeBox2d(backend, "b", "actor-b", { x: 0.4, y: 0 }, false);
    expect(kindsPerStep(backend, 1)).toEqual([["overlapBegin"]]);
    backend.applyColliderChanges("a", { upsert: [box2dCollider("a", true, { shape: { kind: "box2d", halfExtents: { x: 0.6, y: 0.6 } } })], remove: [] });
    backend.applyColliderChanges("b", { upsert: [box2dCollider("b", false, { layer: 2 })], remove: [] });
    expect(kindsPerStep(backend, 3)).toEqual([["overlapEnd", "overlapBegin"], [], []]);
    backend.dispose();
  });

  it("Rapier sends no End Overlap for an overlap whose Begin was never polled", async () => {
    const backend = await flatWorld();
    placeBox2d(backend, "a", "actor-a", { x: 0, y: 0 }, true);
    placeBox2d(backend, "b", "actor-b", { x: 50, y: 0 }, false);
    kindsPerStep(backend, 1);
    backend.teleportBody("b", { position: { x: 0.4, y: 0, z: 0 }, rotation: identityRotation() });
    // The trace detects the overlap; the new layer then replaces the collider it began on.
    traceAcross(backend);
    backend.applyColliderChanges("b", { upsert: [box2dCollider("b", false, { layer: 2 })], remove: [] });
    expect(kindsPerStep(backend, 2)).toEqual([["overlapBegin"], []]);
    backend.dispose();
  });

  // Pairs are ordered by actor: "ball" comes before "floor" and "zball" after it.
  it.each([
    ["a box", "ball", -1],
    ["a box", "zball", 1],
    ["a chain", "ball", -1],
    ["a chain", "zball", 1],
  ] as const)("Rapier names where a body lands 8 m from the middle of %s, and the normal from A to B (%s)", async (floor, ball, normalY) => {
    const backend = await flatWorld(-981);
    const place = (id: string, motionType: "static" | "dynamic", x: number, y: number, collider: Partial<ColliderDesc>) => {
      backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
        transform: { position: { x, y, z: 0 }, rotation: identityRotation() } });
      backend.createCollider(box2dCollider(id, false, collider));
    };
    place("floor", "static", 0, 0, floor === "a chain"
      ? { shape: { kind: "chain", points: [{ x: -1000, y: 0 }, { x: 500, y: 0 }, { x: 1000, y: 0 }] } }
      : { shape: { kind: "box2d", halfExtents: { x: 1000, y: 25 } }, translation: { x: 0, y: -25, z: 0 } });
    place(ball, "dynamic", 800, 30, { shape: { kind: "circle", radius: 20 } });
    for (let i = 0; i < 60; i++) backend.step(1 / 60);
    const hits = backend.pollContacts().flatMap((event) => event.kind === "hit" ? [event] : []);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.location.x).toBeCloseTo(800, 0);
    expect(hits[0]!.location.y).toBeCloseTo(0, 0);
    expect(hits[0]!.normal.x).toBeCloseTo(0, 2);
    expect(hits[0]!.normal.y).toBeCloseTo(normalY, 2);
    backend.dispose();
  });

  it("Rapier raises no hits while no time passes, and still answers traces after a move", async () => {
    const backend = await flatWorld(-981);
    backend.createBody({ id: "wall", actorId: "wall", motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: { x: 0, y: -40, z: 0 }, rotation: identityRotation() } });
    backend.createCollider(box2dCollider("wall", false, { shape: { kind: "box2d", halfExtents: { x: 40, y: 40 } } }));
    placeBox2d(backend, "crate", "crate", { x: 0, y: 0.5 }, false);
    expect(kindsPerStep(backend, 3).at(-1)).toEqual(["hit"]);
    const frozen = Array.from({ length: 3 }, () => {
      backend.step(0);
      return backend.pollContacts();
    });
    expect(frozen).toEqual([[], [], []]);
    backend.destroyBody("crate");
    for (let x = 0; x < 30; x += 10) {
      backend.teleportBody("wall", { position: { x, y: -40, z: 0 }, rotation: identityRotation() });
      backend.step(0);
      expect(backend.lineTrace({ x: 0, y: 100, z: 0 }, { x: 0, y: -100, z: 0 }).actorId).toBe("wall");
    }
    backend.dispose();
  });
});

function box2dCollider(bodyId: string, isTrigger: boolean, changes: Partial<ColliderDesc> = {}): ColliderDesc {
  return {
    id: `${bodyId}-col`,
    bodyId,
    shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger,
    layer: 1,
    mask: 0xffffffff,
    ...changes,
  };
}

function identityRotation() {
  return { x: 0, y: 0, z: 0, w: 1 };
}

function placeBox(
  backend: PhysicsBackend,
  bodyId: string,
  actorId: string,
  position: { x: number; y: number; z: number },
  isTrigger: boolean,
) {
  backend.createBody({
    id: bodyId,
    actorId,
    motionType: "kinematic",
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 0,
    transform: { position, rotation: identityRotation() },
  });
  backend.createCollider({
    id: `${bodyId}-col`,
    bodyId,
    shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
    friction: 0.5,
    restitution: 0,
    isTrigger,
    layer: 1,
    mask: 0xffffffff,
  });
}

function placeBox2d(
  backend: PhysicsBackend,
  bodyId: string,
  actorId: string,
  position: { x: number; y: number },
  isTrigger: boolean,
) {
  backend.createBody({
    id: bodyId,
    actorId,
    motionType: "dynamic",
    mass: 1,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 0,
    transform: {
      position: { x: position.x, y: position.y, z: 0 },
      rotation: identityRotation(),
    },
  });
  backend.createCollider(box2dCollider(bodyId, isTrigger));
}
