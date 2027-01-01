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

/** One 60 Hz tick of gravity from rest, which Movement asks of a standing character each tick. */
const PULL = (-9.81 / 3600) * M;

/** A character standing on a kinematic floor whose top is y = 0, settled. `place` moves a kinematic body by the next step. */
async function standing(kind: "havok" | "rapier" | "software3d" | "software2d") {
  const backend = await characterBackend(kind);
  body(backend, "floor", { x: 0, y: -0.5, z: 0 }, true);
  box(backend, "floor", { x: 20, y: 0.5, z: 20 });
  body(backend, "player", { x: 0, y: 0.92, z: 0 }, true);
  capsule(backend, "player");
  backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
  const move = (x: number, y = PULL) => {
    const result = backend.moveCharacter("motor", { x: x * M, y, z: 0 }, 1 / 60)!;
    backend.step(1 / 60);
    return result;
  };
  const place = (id: string, x: number, y: number) =>
    backend.setBodyTargetTransform(id, { position: cm({ x, y, z: 0 }), rotation: { x: 0, y: 0, z: 0, w: 1 } });
  for (let i = 0; i < 10; i++) move(0);
  return { backend, move, place };
}

it.each(["havok", "rapier", "software3d", "software2d"] as const)(
  "%s reads no speed from what moves a standing character: a rising floor, a floor sliding away sideways, an advancing wall",
  async (kind) => {
    for (const mover of ["rising", "sliding", "wall"] as const) {
      const { backend, move, place } = await standing(kind);
      try {
        if (mover === "wall") {
          body(backend, "wall", { x: -1, y: 1.5, z: 0 }, true);
          box(backend, "wall", { x: 0.5, y: 1.4, z: 20 });
        }
        let result;
        for (let i = 1; i <= 60; i++) {
          if (mover === "rising") place("floor", 0, -0.5 + i / 60);
          else if (mover === "sliding") place("floor", (2 * i) / 60, -0.5);
          else place("wall", -1 + i / 60, 1.5);
          result = move(0);
          expect(Math.abs(result.velocity.x / M)).toBeLessThan(0.005);
          expect(Math.abs(result.velocity.y / M)).toBeLessThan(0.005);
          expect(result.grounded).toBe(true);
        }
        // The floor rose 1 m, and the wall's face reached x = 0.5: both took the character with them.
        const { x, y } = result!.position;
        if (mover === "rising") expect(Math.abs(y / M - 1.9)).toBeLessThan(0.03);
        // Rapier also carries a character along with the kinematic body it stands on.
        if (mover === "sliding" && kind === "rapier") expect(Math.abs(x / M - 2)).toBeLessThan(0.05);
        if (mover === "wall") expect(Math.abs(x / M - 0.9)).toBeLessThan(0.03);
      } finally {
        backend.dispose();
      }
    }
  },
);

it.each(["havok", "rapier"] as const)("%s keeps a character on the slope it stands on through a teleport that only turns it, not through one that moves it", async (kind) => {
  const backend = await characterBackend(kind);
  try {
    // Down 40 degrees, 0.2 m a tick falls 0.168 m, further than the ground snap: only a character that follows the
    // slope from its last move stays on it.
    const angle = (-40 * Math.PI) / 180, fall = 0.2 * Math.tan(angle);
    backend.createBody({ id: "slope", actorId: "slope", motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: cm({ x: 0.5 * Math.sin(angle), y: -0.5 * Math.cos(angle), z: 0 }), rotation: { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) } } });
    box(backend, "slope", { x: 20, y: 0.5, z: 5 });
    body(backend, "player", { x: 0, y: 0.5 + 0.41 / Math.cos(angle), z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
    const move = (x: number) => {
      const result = backend.moveCharacter("motor", { x: x * M, y: PULL, z: 0 }, 1 / 60)!;
      backend.step(1 / 60);
      return result;
    };
    let result = move(0);
    for (let i = 0; i < 20; i++) {
      const before = result.position;
      backend.teleportBody("player", { position: before, rotation: { x: 0, y: 0, z: 0, w: 1 } });
      result = move(0.2);
      expect(result.grounded).toBe(true);
      expect((result.position.y - before.y) / M).toBeCloseTo(fall, 2);
    }
    const { x, y, z } = result.position;
    backend.teleportBody("player", { position: { x, y: y + 0.05 * M, z }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    expect(move(0).grounded).toBe(false);
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier"] as const)("%s does not push a character through the wall that another wall crushes it against", async (kind) => {
  for (const speed of [0.2, 1, 6]) {
    const { backend, move, place } = await standing(kind);
    try {
      body(backend, "still", { x: 2.55, y: 1.5, z: 0 });
      box(backend, "still", { x: 0.05, y: 1.5, z: 20 });
      body(backend, "crusher", { x: -1, y: 1.5, z: 0 }, true);
      box(backend, "crusher", { x: 0.5, y: 1.4, z: 20 });
      // The crusher's face goes from x = -0.5 to the other wall's face at 2.5, where it stays.
      let result = move(0);
      for (let i = 1; i <= (3 * 60) / speed + 30; i++) {
        place("crusher", -1 + Math.min(3, (i * speed) / 60), 1.5);
        result = move(0);
        expect(Number.isFinite(result.position.x) && Number.isFinite(result.position.y)).toBe(true);
        expect(result.position.x / M).toBeLessThan(2.6);
      }
      expect(Math.abs(result.velocity.x / M)).toBeLessThan(0.01);
    } finally {
      backend.dispose();
    }
  }
});

it.each(["havok", "rapier"] as const)("%s overlaps a trigger that enters the world around a character at rest, until the character walks out", async (kind) => {
  const { backend, move } = await standing(kind);
  try {
    const overlaps = (x: number, ticks: number) => Array.from({ length: ticks }, () => {
      move(x);
      return backend.pollContacts().flatMap((event) => event.kind === "hit" ? [] : [`${event.kind} ${[event.actorAId, event.actorBId].sort().join("|")}`]);
    }).flat();
    expect(overlaps(0, 60)).toEqual([]);
    body(backend, "trigger", { x: 0, y: 1, z: 0 });
    box(backend, "trigger", { x: 0.6, y: 0.6, z: 0.6 }, true);
    expect(overlaps(0, 60)).toEqual(["overlapBegin player|trigger"]);
    expect(overlaps(5 / 60, 60)).toEqual(["overlapEnd player|trigger"]);
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier"] as const)("%s keeps a running character on a floor that rises", async (kind) => {
  const { backend, move, place } = await standing(kind);
  try {
    for (let i = 1; i <= 60; i++) {
      place("floor", 0, -0.5 + (1.5 * i) / 60);
      const result = move(5 / 60);
      expect(result.grounded).toBe(true);
      expect(result.velocity.x / M).toBeCloseTo(5, 2);
      // Within a tick of the floor's rise and the skin.
      expect(Math.abs(result.position.y / M - 0.9 - (1.5 * i) / 60)).toBeLessThan(0.03);
    }
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier", "software3d", "software2d"] as const)(
  "%s reads only the fall of a character that slowly presses into a wall as it falls past",
  async (kind) => {
    const backend = await characterBackend(kind);
    try {
      body(backend, "wall", { x: 1, y: 0, z: 0 });
      box(backend, "wall", { x: 0.5, y: 10, z: 8 });
      body(backend, "player", { x: 0.08, y: 5, z: 0 }, true);
      capsule(backend, "player");
      backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
      for (let i = 0; i < 40; i++) {
        const { velocity, grounded } = backend.moveCharacter("motor", { x: 0.005 * M, y: -0.04 * M, z: 0 }, 1 / 60)!;
        backend.step(1 / 60);
        expect(grounded).toBe(false);
        expect(velocity.y / M).toBeCloseTo(-2.4, 2);
        // It meets the wall on the second tick.
        if (i > 4) expect(Math.abs(velocity.x / M)).toBeLessThan(0.005);
      }
    } finally {
      backend.dispose();
    }
  },
);

it("Havok character presses down a dynamic body it stands on", async () => {
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 20, y: 0.5, z: 20 });
    body(backend, "pivot", { x: 0, y: 0.15, z: 0 });
    box(backend, "pivot", { x: 0.05, y: 0.15, z: 0.5 });
    backend.createBody({ id: "plank", actorId: "plank", motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0,
      gravityScale: 1, transform: { position: cm({ x: 0, y: 0.35, z: 0 }), rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    box(backend, "plank", { x: 2, y: 0.05, z: 0.5 });
    body(backend, "player", { x: 1, y: 1.31, z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
    for (let i = 0; i < 100; i++) {
      expect(backend.moveCharacter("motor", { x: 0, y: PULL, z: 0 }, 1 / 60)!.grounded).toBe(true);
      backend.step(1 / 60);
    }
    // The plank tips toward the end it stands on, clockwise about Z.
    expect(backend.getBodyTransform("plank")!.rotation.z).toBeLessThan(-0.05);
  } finally {
    backend.dispose();
  }
});

it.each([[1, 0], [1, 0.3], [0.5, 1]])("Havok character pressed into a narrowing gap toward (%s, %s) stops where it fits", async (dirX, dirZ) => {
  const backend = await characterBackend("havok");
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 20, y: 0.5, z: 20 });
    // Two walls that meet at the origin, 5 degrees either side of the X axis and open toward -X.
    const angle = (5 * Math.PI) / 180;
    for (const side of [1, -1]) {
      const id = `wall${side}`;
      backend.createBody({ id, actorId: id, motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: {
        position: cm({ x: -10 * Math.cos(angle) + 0.2 * Math.sin(angle), y: 1, z: side * (10 * Math.sin(angle) + 0.2 * Math.cos(angle)) }),
        rotation: { x: 0, y: Math.sin((side * angle) / 2), z: 0, w: Math.cos(angle / 2) } } });
      box(backend, id, { x: 10, y: 2, z: 0.2 });
    }
    body(backend, "player", { x: -7, y: 0.91, z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
    // Movement's motor: 30 m/s2 toward 5 m/s from the velocity the last move reported.
    let vx = 0, vz = 0, x = 0, z = 0;
    const length = Math.hypot(dirX, dirZ);
    for (let i = 0; i < 400; i++) {
      const dx = ((5 * dirX) / length) * M - vx, dz = ((5 * dirZ) / length) * M - vz, gap = Math.hypot(dx, dz);
      const share = gap > 0 ? Math.min(1, (30 * M) / 60 / gap) : 0;
      const result = backend.moveCharacter("motor", { x: (vx + dx * share) / 60, y: PULL, z: (vz + dz * share) / 60 }, 1 / 60)!;
      backend.step(1 / 60);
      ({ x: vx, z: vz } = result.velocity);
      ({ x, z } = result.position);
    }
    // It keeps the 40 cm radius clear of both walls, to the 0.2 mm that lets it pass where it fits exactly.
    expect(-x * Math.sin(angle) - Math.abs(z) * Math.cos(angle)).toBeGreaterThan(39.98);
    expect(-x * Math.sin(angle) - Math.abs(z) * Math.cos(angle)).toBeLessThan(43);
  } finally {
    backend.dispose();
  }
});

/** Movement's motor, held toward a direction (x, z) no longer than 1: 30 m/s2 toward 5 m/s, 0.35 of it in the air, jumps at 6 m/s. */
function motor(backend: PhysicsBackend, x: number, z: number) {
  let velocity: Vec3 = { x: 0, y: 0, z: 0 }, grounded = false, climb = 0, lift = 0;
  return (jump = false) => {
    const dx = 5 * M * x - velocity.x, dz = 5 * M * z - velocity.z, gap = Math.hypot(dx, dz);
    const share = gap > 0 ? Math.min(1, (30 * M * (grounded ? 1 : 0.35)) / 60 / gap) : 0;
    const rise = (grounded ? (jump ? Math.hypot(6 * M, climb) + lift : 0) : velocity.y) + PULL * 60;
    const moved = backend.moveCharacter("motor", { x: (velocity.x + dx * share) / 60, y: rise / 60, z: (velocity.z + dz * share) / 60 }, 1 / 60)!;
    backend.step(1 / 60);
    ({ velocity, climb, lift } = moved);
    grounded = moved.grounded && !jump;
    return moved;
  };
}

it.each([
  ["smooth", 0.5, 0], ["rough", 0.5, 0.005], ["smooth", 0.1, 0], ["rough", 0.1, 0.005],
])("Havok character falls freely and jumps to its full height in the corner of a %s mesh wall with %s m triangles", async (_, cell, rough) => {
  const backend = await characterBackend("havok");
  try {
    body(backend, "floor", { x: 0, y: -0.5, z: 0 });
    box(backend, "floor", { x: 20, y: 0.5, z: 20 });
    // The mesh faces -Z at z = 1, from x = -3 to 4 and up to y = 12; the other wall meets it at x = 3, turned by 30 degrees.
    const columns = Math.round(7 / cell), rows = Math.round(12 / cell), positions: number[] = [], indices: number[] = [];
    let seed = 5;
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        positions.push((column * cell - 3) * M, row * cell * M, (1 + rough * ((2 * seed) / 0x7fffffff - 1)) * M);
        const a = row * (columns + 1) + column, b = a + columns + 1;
        if (row < rows && column < columns) indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    body(backend, "mesh", { x: 0, y: 0, z: 0 });
    backend.createCollider({ id: "mesh:shape", bodyId: "mesh", shape: { kind: "mesh", positions: new Float32Array(positions), indices: new Uint32Array(indices) },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    const angle = Math.PI / 6;
    backend.createBody({ id: "wall", actorId: "wall", motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: cm({ x: 3, y: 6, z: 1 }), rotation: { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) } } });
    box(backend, "wall", { x: 0.2, y: 6, z: 4 });
    for (const [x, z] of [[0.8, 0.6], [0.6, 0.8], [1, 0.05]] as const) {
      body(backend, "player", { x: 0, y: 10, z: 0 }, true);
      capsule(backend, "player");
      backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
      const tick = motor(backend, x / Math.hypot(x, z), z / Math.hypot(x, z));
      let result = tick(), ticks = 1;
      while (!result.grounded && ticks < 200) {
        result = tick();
        ticks++;
      }
      // Free fall over 9.09 m takes 81 ticks: 0.13625 k (k + 1) cm.
      expect(result.position.y / M).toBeCloseTo(0.91, 1);
      expect(Math.abs(ticks - 82)).toBeLessThanOrEqual(2);
      for (let i = 0; i < 100; i++) result = tick();
      const from = result.position.y;
      let peak = tick(true).position.y;
      for (let i = 0; i < 50; i++) peak = Math.max(peak, tick().position.y);
      expect(peak - from).toBeGreaterThan(174);
      expect(peak - from).toBeLessThan(180);
      backend.destroyBody("player");
    }
  } finally {
    backend.dispose();
  }
});

it.each([0.0001, 0.0003, 0.001, 0.01])("Rapier character with an Offset of %s m slides down a wall of tiles it is moved into", async (offset) => {
  const backend = await characterBackend("rapier");
  try {
    for (let i = -20; i < 5; i++) {
      body(backend, `tile${i}`, { x: 0.25, y: i / 2, z: 0 });
      box(backend, `tile${i}`, { x: 0.25, y: 0.25, z: 1 });
    }
    body(backend, "player", { x: -0.4 - offset, y: 0, z: 0 }, true);
    capsule(backend, "player");
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: offset * M });
    for (let i = 1; i <= 100; i++) {
      const { position } = backend.moveCharacter("motor", { x: 8, y: -8, z: 0 }, 1 / 60)!;
      backend.step(1 / 60);
      expect(Math.abs(position.y + 8 * i)).toBeLessThan(0.5);
    }
  } finally {
    backend.dispose();
  }
});

it("Rapier character with a box collider stays in a room of one chain", async () => {
  const backend = await characterBackend("rapier");
  try {
    body(backend, "room", { x: 0, y: 0, z: 0 });
    backend.createCollider({ id: "room:shape", bodyId: "room", shape: { kind: "chain", loop: true, points: [{ x: -300, y: 0 }, { x: -100, y: 0 }, { x: 0, y: 0 }, { x: 88, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 400 }, { x: -300, y: 400 }] },
      friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
    body(backend, "player", { x: 0, y: 0.91, z: 0 }, true);
    box(backend, "player", { x: 0.4, y: 0.9, z: 0.4 });
    backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M });
    for (const way of [1, -1]) {
      for (let i = 0; i < 120; i++) {
        // Its flat side also comes over a point of the floor.
        expect(backend.moveCharacter("motor", { x: way * 8, y: i % 2 ? PULL : -4, z: 0 }, 1 / 60)!.grounded).toBe(true);
        backend.step(1 / 60);
      }
      const { x, y } = backend.getBodyTransform("player")!.position;
      expect(Math.abs(x - way * 259)).toBeLessThan(0.5);
      expect(Math.abs(y - 91)).toBeLessThan(0.5);
    }
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier"] as const)("%s reports how fast a character climbs a slope, not as a lift, and no lift under a low ceiling", async (kind) => {
  const { backend, move } = await standing(kind);
  try {
    // A ceiling 3 mm above the 1.8 m of the character, from x = 1, where the skin above and below it does not fit.
    body(backend, "ceiling", { x: 3, y: 2.303, z: 0 });
    box(backend, "ceiling", { x: 2, y: 0.5, z: 20 });
    for (let i = 0; i < 150; i++) {
      const { climb, lift, grounded } = move(3 / 60);
      expect(grounded).toBe(true);
      expect(Math.max(climb, lift) / M).toBeLessThan(0.05);
    }
    // Then a slope of 45 degrees from x = 8.
    backend.createBody({ id: "slope", actorId: "slope", motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: cm({ x: 14 + 0.5 * Math.SQRT1_2, y: 6 - 0.5 * Math.SQRT1_2, z: 0 }), rotation: { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) } } });
    box(backend, "slope", { x: 6 * Math.SQRT2, y: 0.5, z: 20 });
    let result;
    for (let i = 0; i < 100; i++) result = move(5 / 60);
    expect(result!.climb / M).toBeCloseTo(5, 1);
    expect(result!.lift).toBe(0);
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier", "software3d", "software2d"] as const)("%s reports how fast a rising floor lifts a character, and nothing for one that sinks", async (kind) => {
  const { backend, move, place } = await standing(kind);
  try {
    let result;
    for (let i = 1; i <= 30; i++) {
      place("floor", 0, -0.5 + i / 60);
      result = move(0);
    }
    expect(result!.lift / M).toBeCloseTo(1, 1);
    for (let i = 1; i <= 10; i++) {
      place("floor", 0, -i / 60);
      result = move(0);
    }
    expect(result!.lift).toBe(0);
    // A floor that is somewhere else at once is no lift.
    if (kind.startsWith("software")) return;
    for (let i = 0; i < 4; i++) {
      place("floor", 0, 0);
      expect(move(0).lift).toBe(0);
    }
  } finally {
    backend.dispose();
  }
});

it.each(["havok", "rapier"] as const)("%s reports how fast the floor rises, and no lift from a still one, while the character's capsule grows, bobs or circles", async (kind) => {
  // Its height and its centre from the body, each tick.
  const capsules: Record<string, (tick: number) => [height: number, x: number, y: number]> = {
    grows: (tick) => [0.9 + Math.min(tick, 24) * 0.0375, 0, 0],
    // Never up faster than the floor rises: a capsule that leaves the floor feels no lift.
    bobs: (tick) => [1.8, 0, 0.1 * Math.cos(tick * 0.15)],
    circles: (tick) => [1.8, 0.1 * Math.cos(tick * 0.3), 0],
  };
  // A floor, a slope, a floor that rises at 1 m/s, the foot of a ramp and the bottom of a valley, all through the origin.
  const grounds: Array<{ slopes: number[]; speed: number }> = [
    { slopes: [0], speed: 0 }, { slopes: [30], speed: 0 }, { slopes: [0], speed: 1 }, { slopes: [0, 45], speed: 0 }, { slopes: [-45, 45], speed: 0 },
  ];
  for (const [name, at] of Object.entries(capsules)) for (const { slopes, speed } of grounds) {
    const where = `${name} on ${slopes.join(" and ")} degrees`;
    const backend = await characterBackend(kind);
    try {
      for (const degrees of slopes) {
        const turn = (degrees * Math.PI) / 360, id = `floor ${degrees}`;
        backend.createBody({ id, actorId: id, motionType: "kinematic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0,
          transform: { position: cm({ x: 0.5 * Math.sin(2 * turn), y: -0.5 * Math.cos(2 * turn), z: 0 }), rotation: { x: 0, y: 0, z: Math.sin(turn), w: Math.cos(turn) } } });
        box(backend, id, { x: 20, y: 0.5, z: 20 });
      }
      const wear = ([height, x, y]: ReturnType<typeof at>) => {
        backend.destroyCollider("player:shape");
        backend.createCollider({ id: "player:shape", bodyId: "player", translation: cm({ x, y, z: 0 }),
          shape: { kind: backend.kind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: (height / 2 - 0.4) * M },
          friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
        backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: height * M, center: cm({ x, y, z: 0 }), groundSnapDistance: 0.2 * M });
      };
      body(backend, "player", { x: 0, y: 1.4, z: 0 }, true);
      wear(at(0));
      const move = (y: number) => {
        const result = backend.moveCharacter("motor", { x: 0, y, z: 0 }, 1 / 60)!;
        backend.step(1 / 60);
        return result;
      };
      for (let i = 0; i < 40; i++) move(-0.05 * M);
      const lifts: number[] = [];
      for (let tick = 1; tick <= 40; tick++) {
        if (speed) backend.setBodyTargetTransform("floor 0", { position: cm({ x: 0, y: -0.5 + (speed * tick) / 60, z: 0 }), rotation: { x: 0, y: 0, z: 0, w: 1 } });
        wear(at(tick));
        const result = move(PULL);
        expect(result.grounded, `${where}, tick ${tick}`).toBe(true);
        lifts.push(result.lift / M);
      }
      // The floor starts to rise a tick after it is told to, and one push alone is no lift.
      for (const lift of lifts.slice(4)) expect(Math.abs(lift - speed), `${where}, rising at ${speed} m/s: ${lifts.map((v) => v.toFixed(2)).join(" ")}`).toBeLessThan(0.05);
    } finally {
      backend.dispose();
    }
  }
});

/** Landscape heights over a grid of `samples` a side, in centimetres. */
const landscapes: Array<[string, number, number, (x: number, z: number) => number]> = [
  ["smooth hills in 1 m cells", 1, 41, (x, z) => 1.2 * (Math.sin(x / 4) + Math.sin(z / 3))],
  ["hills in 2 m cells", 2, 25, (x, z) => 2 * (Math.sin(x / 4) + Math.sin(z / 3))],
  ["rough ground in 25 cm cells", 0.25, 121, (x, z) => 0.1 * Math.abs(Math.sin(x * 917.3 + z * 411.7))],
  ["ridges of 49 degrees in 1 m cells", 1, 41, (x) => Math.abs(((x + 400) % 16) - 8) * Math.tan((49 * Math.PI) / 180)],
];

it.each(landscapes)("Havok character runs, stands, falls and jumps on a landscape of %s, at its body's origin and away from it", async (_, cell, samples, heightAt) => {
  const side = (samples - 1) * cell, heights = Float32Array.from({ length: samples * samples }, (_height, sample) =>
    heightAt((sample % samples) * cell - side / 2, Math.floor(sample / samples) * cell - side / 2) * M);
  const tracks: Vec3[][] = [];
  // Away from it, a container holds the landscape beside an inert shape.
  for (const away of [{ x: 0, y: 0, z: 0 }, { x: 3, y: -2, z: 1 }]) {
    const backend = await characterBackend("havok");
    try {
      body(backend, "land", { x: -away.x, y: -away.y, z: -away.z });
      backend.createCollider({ id: "land:shape", bodyId: "land", translation: cm(away), friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
        shape: { kind: "heightfield", numXSamples: samples, numZSamples: samples, width: side * M, depth: side * M, heights } });
      const overGround = ({ x, y, z }: Vec3): number =>
        y - backend.lineTrace({ x, y: 50 * M, z }, { x, y: -50 * M, z }, { ignoreActorIds: ["player"] }).location!.y;
      const track: Vec3[] = [];
      for (const [x, z] of [[1, 0], [-0.6, 0.8], [0, 0]] as const) {
        body(backend, "player", { x: 0.3, y: heightAt(0.3, 0.2) + 4, z: 0.2 }, true);
        capsule(backend, "player");
        backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
        const fall = motor(backend, 0, 0), run = motor(backend, x, z);
        let result = fall(), ticks = 1;
        for (; !result.grounded && ticks < 100; ticks++) result = fall();
        // Free fall over at most 3.2 m.
        expect(ticks).toBeLessThan(52);
        for (let i = 0; i < 80; i++) {
          const from = result.position;
          result = run();
          expect(result.grounded).toBe(true);
          if (i > 15) expect(Math.hypot(result.position.x - from.x, result.position.z - from.z)).toBeCloseTo((Math.hypot(x, z) * 500) / 60, 1);
          // Half its height and its skin over the ground under it, or more on a slope.
          expect(overGround(result.position)).toBeGreaterThan(90.8);
          track.push(result.position);
        }
        const from = result.position.y;
        let peak = run(true).position.y;
        for (let i = 0; i < 45; i++) peak = Math.max(peak, run().position.y);
        expect(peak - from).toBeGreaterThan(178);
        backend.destroyBody("player");
      }
      tracks.push(track);
    } finally {
      backend.dispose();
    }
  }
  const apart = tracks[0]!.map((at, i) => Math.hypot(at.x - tracks[1]![i]!.x, at.y - tracks[1]![i]!.y, at.z - tracks[1]![i]!.z));
  expect(Math.max(...apart)).toBeLessThan(1);
});

const NATIVE_AND_SOFTWARE = ["havok", "rapier", "software3d", "software2d"] as const;

/** A character on a kinematic raft 2 m wide at the origin, with a wall 2 m to its right and a ceiling 2.5 m above its feet. */
async function rafting(kind: (typeof NATIVE_AND_SOFTWARE)[number]) {
  const backend = await characterBackend(kind);
  body(backend, "raft", { x: 0, y: -0.5, z: 0 }, true);
  box(backend, "raft", { x: 1, y: 0.5, z: 1 });
  body(backend, "wall", { x: 2.5, y: 5, z: 0 });
  box(backend, "wall", { x: 0.5, y: 10, z: 4 });
  body(backend, "ceiling", { x: 0, y: 3, z: 0 });
  box(backend, "ceiling", { x: 2, y: 0.5, z: 4 });
  body(backend, "player", { x: 0, y: 0.91, z: 0 }, true);
  backend.createCollider({ id: "player:shape", bodyId: "player", friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    shape: { kind: backend.kind === "3d" ? "capsule" : "capsule2d", radius: 0.4 * M, halfHeight: 0.5 * M } });
  backend.createCharacterController({ id: "motor", bodyId: "player", offset: 0.01 * M, radius: 0.4 * M, height: 1.8 * M });
  const at = { x: 0, y: -0.5 };
  /** One step in which the raft goes by (x, y) metres and takes the character along, as Movement asks for it. */
  const sail = (x: number, y = 0, own: Vec3 = { x: 0, y: -0.01, z: 0 }) => {
    at.x += x;
    at.y += y;
    backend.teleportBody("raft", { position: cm({ ...at, z: 0 }), rotation: { x: 0, y: 0, z: 0, w: 1 } });
    const moved = backend.moveCharacter("motor", cm(own), 1 / 60, undefined, { ...cm({ x, y, z: 0 }), bodyId: "raft" })!;
    backend.step(1 / 60);
    return moved;
  };
  backend.moveCharacter("motor", cm({ x: 0, y: -0.01, z: 0 }), 1 / 60, undefined, null);
  backend.step(1 / 60);
  return { backend, sail };
}

it.each(NATIVE_AND_SOFTWARE)("%s takes a character along with the raft it stands on, which is no speed of its own, and names the raft", async (kind) => {
  const { backend, sail } = await rafting(kind);
  try {
    expect(backend.characterSupport("motor")).toEqual({ bodyId: "raft", colliderId: "raft:shape" });
    let moved = sail(0.1);
    for (let i = 0; i < 5; i++) moved = sail(0.1);
    expect(moved.position.x / M).toBeCloseTo(0.6, 3);
    expect(moved.velocity.x / M).toBeCloseTo(0, 2);
    expect([moved.grounded, moved.supportBody]).toEqual([true, "raft"]);
    // Its own way comes on top, and is its speed.
    moved = sail(-0.1, 0, { x: -0.05, y: -0.01, z: 0 });
    expect(moved.position.x / M).toBeCloseTo(0.45, 3);
    expect(moved.velocity.x / M).toBeCloseTo(-3, 2);
    expect(backend.moveCharacter("motor", cm({ x: 0, y: 0.2, z: 0 }), 1 / 60)!.supportBody).toBeNull();
    expect(backend.characterSupport("motor")).toBeNull();
  } finally {
    backend.dispose();
  }
});

it.each(NATIVE_AND_SOFTWARE)("%s lifts a character by the whole way of a raft that shoots up, down and under a ceiling", async (kind) => {
  const { backend, sail } = await rafting(kind);
  try {
    // 30 cm in a step, up and back down: more than its skin, its Ground Snap Distance, and what gravity takes it.
    const up = sail(0, 0.3);
    expect(up.position.y / M).toBeCloseTo(1.21, 2);
    expect(up.lift / M).toBeCloseTo(18, 0);
    expect(up.grounded).toBe(true);
    const down = sail(0, -0.3);
    expect(down.position.y / M).toBeCloseTo(0.91, 2);
    expect([down.grounded, down.lift]).toEqual([true, 0]);
    // 70 cm of room are left above its head. The raft does not push it into the ceiling in the steps that take it there.
    for (let i = 0; i < 2; i++) sail(0, 0.34);
    expect(sail(0, 0).position.y / M).toBeCloseTo(1.59, 1);
  } finally {
    backend.dispose();
  }
});

it.each(NATIVE_AND_SOFTWARE)("%s holds a character that its raft takes to a wall there, and lets the raft go on under it", async (kind) => {
  const { backend, sail } = await rafting(kind);
  try {
    let moved = sail(0.2);
    for (let i = 0; i < 9; i++) moved = sail(0.2);
    // The wall begins at 2 m.
    expect(moved.position.x / M).toBeCloseTo(1.59, 2);
    expect(moved.grounded).toBe(true);
    expect(moved.velocity.x / M).toBeCloseTo(0, 2);
  } finally {
    backend.dispose();
  }
});
