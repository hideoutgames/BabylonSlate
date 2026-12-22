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
    // It keeps the 40 cm radius clear of both walls, give or take the 1 cm skin.
    expect(-x * Math.sin(angle) - Math.abs(z) * Math.cos(angle)).toBeGreaterThan(40);
    expect(-x * Math.sin(angle) - Math.abs(z) * Math.cos(angle)).toBeLessThan(43);
  } finally {
    backend.dispose();
  }
});
