import { expect, it } from "vitest";
import { UNITS_PER_METRE } from "@haptic/core";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type PhysicsBackend, type Vec3 } from "./index";

/** Worlds measure in centimetres; the scenes below are written in metres and read back in metres. */
const M = UNITS_PER_METRE;
const cm = (v: Vec3): Vec3 => ({ x: v.x * M, y: v.y * M, z: v.z * M });

function body(backend: PhysicsBackend, id: string, position: Vec3, moving = false) {
  backend.createBody({
    id, actorId: id, motionType: moving ? "kinematic" : "static", mass: 1,
    linearDamping: 0, angularDamping: 0, gravityScale: 0,
    transform: { position: cm(position), rotation: { x: 0, y: 0, z: 0, w: 1 } },
  });
}

function box(backend: PhysicsBackend, id: string, halfExtents: Vec3, isTrigger = false) {
  backend.createCollider({
    id: `${id}:shape`, bodyId: id,
    shape: backend.kind === "3d" ? { kind: "box", halfExtents: cm(halfExtents) } : { kind: "box2d", halfExtents: cm(halfExtents) },
    friction: 0, restitution: 0, isTrigger, layer: 1, mask: 0xffffffff,
  });
}

it.each(["havok", "rapier", "software3d", "software2d"] as const)(
  "%s capsule falls, grounds, slides against a wall and jumps without colliding with itself or triggers",
  async (kind) => {
    const worldKind = kind === "rapier" || kind === "software2d" ? "2d" : "3d";
    const gravity = { x: 0, y: -9.81 * M, z: 0 };
    const backend = kind.startsWith("software")
      ? createSoftwarePhysicsBackend(worldKind, gravity)
      : await createPhysicsBackend({ kind: worldKind, gravity });
    const dt = 1 / 60;
    try {
      body(backend, "floor", { x: 0, y: -0.5, z: 0 });
      box(backend, "floor", { x: 8, y: 0.5, z: 8 });
      body(backend, "wall", { x: 2.5, y: 2, z: 0 });
      box(backend, "wall", { x: 0.5, y: 2, z: 8 });
      body(backend, "trigger", { x: 0.6, y: 1, z: 0 });
      box(backend, "trigger", { x: 0.2, y: 1, z: 8 }, true);
      body(backend, "player", { x: -0.25, y: 3, z: 0 }, true);
      backend.createCollider({
        id: "player:shape", bodyId: "player",
        shape: { kind: worldKind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: 0.5 * M },
        friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
      });
      backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
      // A discrete graph event moves the character before any tick.
      const immediate = backend.moveCharacter("motor", { x: 0.25 * M, y: 0, z: 0 }, 0)!;
      expect(immediate.position.x / M).toBeCloseTo(0, 4);
      expect(immediate.velocity).toEqual({ x: 0, y: 0, z: 0 });
      backend.step(dt);
      let result = backend.moveCharacter("motor", { x: 0, y: -0.05 * M, z: 0 }, dt)!;
      for (let i = 0; i < 90; i++) {
        result = backend.moveCharacter("motor", { x: 0, y: -0.05 * M, z: 0 }, dt)!;
        backend.step(dt);
      }
      expect(result.position.y / M).toBeCloseTo(0.91, 1);
      expect(result.position.x / M).toBeCloseTo(0, 3);
      expect(result.grounded).toBe(true);
      for (let i = 0; i < 60; i++) {
        result = backend.moveCharacter("motor", { x: 0.08 * M, y: -0.02 * M, z: (worldKind === "3d" ? 0.02 : 0) * M }, dt)!;
        backend.step(dt);
      }
      expect(result.position.x / M).toBeGreaterThan(1.5);
      expect(result.position.x / M).toBeLessThan(1.61);
      expect(result.velocity.x / M).toBeCloseTo(0, 2);
      if (worldKind === "3d") expect(result.position.z / M).toBeGreaterThan(1);
      const settled = result.position.y / M;
      const jumped = backend.moveCharacter("motor", { x: 0, y: 0.1 * M, z: 0 }, dt)!;
      backend.step(dt);
      expect(jumped.position.y / M).toBeGreaterThan(settled + 0.08);
      expect(jumped.grounded).toBe(false);
      // The private Havok CCT body must not steal an actor query or remain as a ghost.
      const hit = backend.lineTrace(
        { x: jumped.position.x, y: 5 * M, z: jumped.position.z },
        { x: jumped.position.x, y: 0, z: jumped.position.z },
      );
      expect(hit.actorId).toBe("player");
      backend.destroyBody("player");
      expect(backend.moveCharacter("motor", { x: M, y: 0, z: 0 }, dt)).toBeNull();
    } finally {
      backend.dispose();
    }
  },
);

it("Havok uses authored capsule height and radius for collision and releases controller shapes", async () => {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 8, y: 0.5, z: 8 });
    body(backend, "player", { x: 0, y: 4, z: 0 }, true);
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.6 * M, height: 3 * M });
    let result;
    for (let i = 0; i < 90; i++) {
      result = backend.moveCharacter("motor", { x: 0, y: -0.05 * M, z: 0 }, 1 / 60);
      backend.step(1 / 60);
    }
    expect(result!.position.y / M).toBeCloseTo(1.51, 1);
    expect(result!.grounded).toBe(true);
    backend.destroyCharacterController("motor");
    expect(backend.lineTrace({ x: 0, y: 5 * M, z: 0 }, { x: 0, y: 0.1 * M, z: 0 }).hit).toBe(false);
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier"] as const)("%s emits one overlap lifetime while its capsule enters, stays and leaves", async (kind) => {
  const backend = await createPhysicsBackend({ kind: kind === "havok" ? "3d" : "2d", gravity: { x: 0, y: 0, z: 0 } });
  try {
    body(backend, "trigger", { x: 0, y: 0, z: 0 });
    box(backend, "trigger", { x: 0.5, y: 2, z: 2 }, true);
    body(backend, "player", { x: -2, y: 0, z: 0 }, true);
    backend.createCollider({ id: "player:shape", bodyId: "player",
      shape: { kind: backend.kind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: 0.5 * M },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M });
    const events: string[] = [];
    const move = (x: number) => {
      backend.moveCharacter("motor", { x: x * M, y: 0, z: 0 }, 1 / 60);
      backend.step(1 / 60);
      events.push(...backend.pollContacts().filter((e) => e.kind !== "hit").map((e) => e.kind));
    };
    for (let i = 0; i < 20; i++) move(0.1);
    for (let i = 0; i < 10; i++) move(0);
    expect(events).toEqual(["overlapBegin"]);
    for (let i = 0; i < 20; i++) move(0.1);
    expect(events).toEqual(["overlapBegin", "overlapEnd"]);
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier", "software3d", "software2d"] as const)("%s snaps a grounded capsule down a short ledge without grounding an airborne capsule above the floor", async (kind) => {
  const worldKind = kind === "rapier" || kind === "software2d" ? "2d" : "3d";
  const gravity = { x: 0, y: 0, z: 0 };
  const backend = kind.startsWith("software") ? createSoftwarePhysicsBackend(worldKind, gravity)
    : await createPhysicsBackend({ kind: worldKind, gravity });
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 8, y: 0.5, z: 8 });
    body(backend, "ledge", { x: -2, y: 0.1, z: 0 });
    box(backend, "ledge", { x: 2, y: 0.1, z: 8 });
    body(backend, "player", { x: -1, y: 1.11, z: 0 }, true);
    backend.createCollider({ id: "player:shape", bodyId: "player",
      shape: { kind: worldKind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: 0.5 * M },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    const controller = { id: "motor", bodyId: "player", offset: 0.01 * M, groundSnapDistance: 0.3 * M };
    backend.createCharacterController(controller);
    const move = (x: number, y: number) => {
      const result = backend.moveCharacter("motor", { x: x * M, y: y * M, z: 0 }, 1 / 60)!;
      backend.step(1 / 60);
      return result;
    };
    for (let i = 0; i < 6; i++) move(0, -0.01);
    let result;
    for (let i = 0; i < 18; i++) result = move(0.1, -0.001);
    expect(result!.grounded).toBe(true);
    expect(result!.position.y / M).toBeCloseTo(0.91, 2);
    backend.teleportBody("player", { position: { x: 2 * M, y: M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    backend.createCharacterController(controller);
    result = move(0, 0);
    expect(result.grounded).toBe(false);
    expect(result.position.y / M).toBeCloseTo(1, 3);
  } finally {
    backend.dispose();
  }
});

async function characterBackend(kind: "havok" | "rapier" | "software3d" | "software2d") {
  const worldKind = kind === "rapier" || kind === "software2d" ? "2d" : "3d";
  const gravity = { x: 0, y: 0, z: 0 };
  return kind.startsWith("software")
    ? createSoftwarePhysicsBackend(worldKind, gravity)
    : createPhysicsBackend({ kind: worldKind, gravity });
}

function capsule(backend: PhysicsBackend, id: string, layer = 1, mask = 0xffffffff) {
  backend.createCollider({ id: `${id}:shape`, bodyId: id,
    shape: { kind: backend.kind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: 0.5 * M },
    friction: 0, restitution: 0, isTrigger: false, layer, mask });
}

it.each(["havok", "rapier", "software3d", "software2d"] as const)(
  "%s keeps the start rotation through a kinematic target and places other bodies at their solve",
  async (kind) => {
    const backend = await characterBackend(kind);
    try {
      body(backend, "player", { x: 0, y: 0, z: 0 }, true);
      capsule(backend, "player");
      backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M });
      // A small turn about the world's up axis (Y in 3D, the view axis Z in 2D).
      const half = 0.05;
      const turn = backend.kind === "3d"
        ? { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }
        : { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) };
      const result = backend.moveCharacter("motor", { x: 0.5 * M, y: 0, z: 0 }, 1 / 60,
        { position: { x: 0, y: 0, z: 0 }, rotation: turn })!;
      expect(result.position.x / M).toBeCloseTo(0.5, 3);
      expect(result.rotation.w).toBeCloseTo(turn.w, 6);
      backend.step(1 / 60);
      const pose = backend.getBodyTransform("player")!;
      expect(pose.position.x / M).toBeCloseTo(0.5, 3);
      expect(pose.rotation.y + pose.rotation.z).toBeCloseTo(Math.sin(half), 3);

      // Dynamic and static bodies take no kinematic target: the solve places them.
      for (const [id, motionType, x] of [["crate", "dynamic", 5], ["post", "static", 10]] as const) {
        backend.createBody({ id, actorId: id, motionType, mass: 1, linearDamping: 0, angularDamping: 0,
          gravityScale: 0, transform: { position: { x: x * M, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
        capsule(backend, id);
        backend.createCharacterController({ id: `${id}-motor`, bodyId: id, offset: 0.01 });
        const moved = backend.moveCharacter(`${id}-motor`, { x: M, y: 0, z: 0 }, 1 / 60)!;
        expect(moved.position.x / M).toBeCloseTo(x + 1, 3);
        expect(backend.getBodyTransform(id)!.position.x / M).toBeCloseTo(x + 1, 3);
      }
    } finally {
      backend.dispose();
    }
  },
);

it.each(["havok", "rapier", "software3d", "software2d"] as const)(
  "%s character passes obstacles outside its collision mask and stops at the others",
  async (kind) => {
    const backend = await characterBackend(kind);
    try {
      // The character (layer 2) collides only with layer 2.
      for (const [id, x, layer] of [["ignored", 1.5, 4], ["blocking", 4, 2]] as const) {
        body(backend, id, { x, y: 0, z: 0 });
        backend.createCollider({ id: `${id}:shape`, bodyId: id,
          shape: backend.kind === "3d" ? { kind: "box", halfExtents: { x: 0.25 * M, y: 2 * M, z: 2 * M } }
            : { kind: "box2d", halfExtents: { x: 0.25 * M, y: 2 * M } },
          friction: 0, restitution: 0, isTrigger: false, layer, mask: 0xffffffff });
      }
      body(backend, "player", { x: 0, y: 0, z: 0 }, true);
      capsule(backend, "player", 2, 2);
      backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M });
      let result;
      for (let i = 0; i < 60; i++) {
        result = backend.moveCharacter("motor", { x: 0.1 * M, y: 0, z: 0 }, 1 / 60)!;
        backend.step(1 / 60);
      }
      // Past the ignored wall, held a capsule radius before the blocking one.
      expect(result!.position.x / M).toBeGreaterThan(3);
      expect(result!.position.x / M).toBeLessThan(3.4);
    } finally {
      backend.dispose();
    }
  },
);

it("Havok stays grounded when standing still pressed against a wall and snaps down a ledge beside a side wall", async () => {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 8, y: 0.5, z: 8 });
    body(backend, "ledge", { x: -2, y: 0.1, z: 0 });
    box(backend, "ledge", { x: 2, y: 0.1, z: 8 });
    // Side wall running along X at z = 0.91 (face at z = 0.41, right at capsule radius 0.4 + offset 0.01).
    body(backend, "side-wall", { x: 0, y: 1.5, z: 0.91 });
    box(backend, "side-wall", { x: 8, y: 2, z: 0.5 });
    body(backend, "player", { x: -1, y: 1.11, z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, groundSnapDistance: 0.3 * M });
    const move = (x: number, y: number, z = 0) => {
      const result = backend.moveCharacter("motor", { x: x * M, y: y * M, z: z * M }, 1 / 60)!;
      backend.step(1 / 60);
      return result;
    };
    // Press firmly against both the ledge floor and the side wall, then stop completely.
    for (let i = 0; i < 6; i++) move(0, -0.01, 0.05);
    const standing = move(0, 0, 0);
    expect(standing.grounded).toBe(true);
    expect(standing.position.y / M).toBeCloseTo(1.11, 2);
    // Step off the ledge while continuing to hug the side wall: ground snap must not be masked by the wall.
    let result = standing;
    for (let i = 0; i < 18; i++) result = move(0.1, 0, 0.05);
    expect(result.grounded).toBe(true);
    expect(result.position.y / M).toBeCloseTo(0.91, 2);
    // Standing still on the lower floor while pressed against the wall stays grounded.
    const stillAtBottom = move(0, 0, 0);
    expect(stillAtBottom.grounded).toBe(true);
  } finally {
    backend.dispose();
  }
});

it.each([
  // Babylon's PhysicsCharacterController, which the Havok backend used before, left the 1 kg crate at x 6.50 with the
  // character at 5.55, and the 10 kg crate at 6.32 with the character at 5.35.
  { mass: 1, crate: 6.5, character: 5.55 },
  { mass: 10, crate: 6.32, character: 5.35 },
])("Havok character pushes a $mass kg crate it walks into and follows it", async ({ mass, crate, character }) => {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    backend.createCollider({ id: "floor:shape", bodyId: "floor", shape: { kind: "box", halfExtents: { x: 20 * M, y: 0.5 * M, z: 20 * M } },
      friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    backend.createBody({ id: "crate", actorId: "crate", motionType: "dynamic", mass, linearDamping: 0, angularDamping: 0,
      gravityScale: 1, transform: { position: { x: 2 * M, y: 0.5 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    backend.createCollider({ id: "crate:shape", bodyId: "crate", shape: { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } },
      friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    body(backend, "player", { x: 0, y: 0.91, z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
    const dt = 1 / 60;
    let result;
    // Walk at 3 m/s for two seconds.
    for (let i = 0; i < 120; i++) {
      result = backend.moveCharacter("motor", { x: (3 * dt) * M, y: -0.01 * M, z: 0 }, dt)!;
      backend.step(dt);
    }
    const pushed = backend.getBodyTransform("crate")!.position;
    const walked = result!.position.x / M;
    const crateX = pushed.x / M, crateZ = pushed.z / M;
    expect(Math.abs(crateX - crate)).toBeLessThan(0.4);
    expect(Math.abs(walked - character)).toBeLessThan(0.4);
    // The character stays behind the crate: a capsule radius and half a crate away.
    expect(crateX - walked).toBeGreaterThan(0.89);
    expect(Math.abs(crateZ)).toBeLessThan(0.05);
  } finally {
    backend.dispose();
  }
});
