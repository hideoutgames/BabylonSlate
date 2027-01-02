import { expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, type MovementProperties, type SerializedComponent } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import type { PhysicsTransform, Vec3 } from "@haptic/physics";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { createInProcessRuntime } from "./driver";
import type { BaseMotion, MovementBase } from "./movement-base";
import { parsedMovementProperties } from "./movement-settings";
import type { PhysicsInterpolation } from "./physics-interpolation";

const DT = 1 / 60;
interface State { base: MovementBase | null; standing: MovementBase; motion: BaseMotion; velocity: Vec3; drift: { x: number; z: number } }
/** What of the motor runs for a base. */
interface Motor {
  states: Map<unknown, State>;
  noteFrameEnd(dt: number): void;
  noteBaseSpeed(state: State, moves: boolean, onGround: boolean, physics: unknown, dt: number): void;
  impart(state: State, props: MovementProperties, vertical: boolean): void;
}

/**
 * What a character that is carried makes anew in a frame of one step, in Movement's own code: everything that it runs for
 * a base and that the drawing does, in its order, without the engine, whose answers are made by it. Not `carried`: what the
 * drawing makes of any body. `more` runs with it.
 */
async function bytes(kind: "3d" | "2d", carried: boolean, more: () => void = () => {}): Promise<number> {
  const box = kind === "3d" ? { kind: "box", halfExtents: { x: 400, y: 20, z: 200 } } : { kind: "box2d", halfExtents: { x: 400, y: 20 } };
  const runtime = createInProcessRuntime({ seed: 1, dt: DT, playScene: { name: "Level", viewportMode: kind, settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, folders: [], actors: [
    createActor("deck", "deck", { components: [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } }, { id: "shape", classId: "ColliderComponent", properties: { shape: box } }] as SerializedComponent[] }),
    createActor("hero", "hero", { transform: { position: [0, 112, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "walk", classId: "MovementComponent", properties: {} }] as SerializedComponent[] }),
  ] } as never });
  try {
    await runtime.loadPhysics();
    runtime.realizePlayWorld();
    runtime.start();
    const world = runtime.getWorld(), deck = world.findActor("deck")!, hero = world.findActor("hero")!, at = deck.transform.position;
    for (let frame = 0; frame < 60; frame++) { at.x += 1; runtime.tick(); }
    const { movement, physicsInterpolation: drawing } = runtime as unknown as { movement: Motor; physicsInterpolation: PhysicsInterpolation };
    const sync = runtime.getPhysicsSync()!, backend = sync.getBackend(), [[component, state]] = [...movement.states] as [[Actor["components"][number], State]];
    const props = parsedMovementProperties.get(component), { standing, motion } = state;
    expect(state.base).toBe(standing);
    backend.readBodyTransform = (_body: string, { position, rotation }: PhysicsTransform) => {
      position.x = at.x; position.y = at.y; position.z = at.z;
      rotation.x = rotation.y = rotation.z = 0; rotation.w = 1;
      return true;
    };
    let frame = 0, moved = 0;
    const run = () => {
      at.x += frame++ % 200 < 100 ? 1.5 : -1.5;
      if (carried) { movement.noteFrameEnd(DT); sync.noteFrame(standing, DT); }
      drawing.beginSteps();
      const moves = carried && sync.baseMotion(hero, standing, DT, motion) === true;
      if (moves) moved++;
      if (carried) movement.noteBaseSpeed(state, moves, true, sync, DT);
      drawing.track(hero);
      drawing.ride(hero, null);
      hero.transform.position.x += carried ? motion.way.x : 1;
      if (carried) sync.movementBase(hero, standing.bodyId, standing, true, moves, true, false, DT);
      drawing.afterStep();
      drawing.present(0.5);
      if (carried) movement.impart(state, props, true);
      state.velocity.x = state.velocity.y = state.velocity.z = state.drift.x = state.drift.z = 0;
      more();
    };
    const made = allocatedBytesPerCall(run);
    expect(moved).toBe(carried ? frame : 0);
    return made;
  } finally { runtime.stop(); }
}

// Measured 168 to 200 in 3D and 184 to 216 in 2D, as far as the engine has compiled it: numbers that are boxed on the way,
// 16 bytes each, and what Math.hypot makes of its four. An object of three coordinates is 48.
it.each([["3d", 212], ["2d", 228]] as const)("makes no object to carry a character in Movement's own code, in %s", async (kind, most) => {
  const kept: unknown[] = [null];
  let n = 0;
  const drawing = await bytes(kind, false);
  expect(await bytes(kind, true) - drawing).toBeLessThan(most);
  // The smallest vector more would show.
  expect(await bytes(kind, true, () => { kept[0] = { x: n++, y: 0, z: 0 }; }) - drawing).toBeGreaterThan(most);
}, 60_000);
