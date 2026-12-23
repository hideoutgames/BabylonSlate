import { afterEach, beforeEach, expect, it } from "vitest";
import type {
  ContactPoint, HavokPhysicsWithBindings, HP_BodyId, HP_CollectorId, HP_ShapeId, HP_WorldId, PointProximityInput, QTransform, Quaternion,
  RayCastInput, ShapeCastInput, ShapeProximityInput, Vector3,
} from "@babylonjs/havok";
import { DIRECT_HAVOK_CALLS, installDirectHavokCalls, type DirectHavokCall } from "./havok-direct-calls";
import { loadHavokModule, resetHavokModuleCache } from "./havok-loader";
import { IDENTITY_HAVOK_QUAT, NULL_BODY_ID, ZERO_HAVOK_VEC3 } from "./havok-wasm-memory";

type Calls = Pick<HavokPhysicsWithBindings, DirectHavokCall>;

let havok: HavokPhysicsWithBindings;
/** The package's own bindings, and what replaced them. */
let bound: Calls, direct: Calls;
let world: HP_WorldId;
const bodies: HP_BodyId[] = [], shapes: HP_ShapeId[] = [];

const ok = <T>([result, value]: readonly [unknown, T]): T => {
  expect(result).toBe(havok.Result.RESULT_OK);
  return value;
};
const pick = (): Calls => Object.fromEntries(DIRECT_HAVOK_CALLS.map((name) => [name, havok[name]])) as unknown as Calls;

/** Numbers that repeat for a seed, whose last bits a 32-bit float does not hold. */
function random(seed: number) {
  let state = seed;
  const next = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const vector = (scale: number): Vector3 => [(next() - 0.5) * scale, (next() - 0.5) * scale, (next() - 0.5) * scale];
  const turn = (): Quaternion => {
    const q = [next() - 0.5, next() - 0.5, next() - 0.5, next() - 0.5], length = Math.hypot(...q);
    return q.map((value) => value / length) as Quaternion;
  };
  return { next, vector, turn };
}

beforeEach(async () => {
  resetHavokModuleCache();
  const { default: HavokPhysics } = await import("@babylonjs/havok");
  const { createRequire } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const path = createRequire(import.meta.url).resolve("@babylonjs/havok/lib/esm/HavokPhysics.wasm");
  havok = await HavokPhysics({ wasmBinary: new Uint8Array(readFileSync(path)).buffer });
  bound = pick();
  expect(installDirectHavokCalls(havok)).toBe(true);
  direct = pick();
  world = ok(havok.HP_World_Create());
  const { next, vector, turn } = random(7);
  for (let index = 0; index < 60; index += 1) {
    const shape = ok(index % 3 === 0 ? havok.HP_Shape_CreateSphere([0.1, 0.2, 0], 0.5 + next())
      : index % 3 === 1 ? havok.HP_Shape_CreateBox(ZERO_HAVOK_VEC3, IDENTITY_HAVOK_QUAT, [1 + next(), 1, 1])
        : havok.HP_Shape_CreateCapsule([0, -0.5, 0], [0, 0.5, 0], 0.4));
    havok.HP_Shape_SetTrigger(shape, index % 7 === 0);
    // Masks up to the 32nd bit.
    bound.HP_Shape_SetFilterInfo(shape, [index % 2 ? 0x80000000 : 1, index % 5 ? 0xffffffff : 2]);
    const container = ok(havok.HP_Shape_CreateContainer());
    havok.HP_Shape_AddChild(container, shape, [[0.25, 0, 0], IDENTITY_HAVOK_QUAT, [1, 1, 1]]);
    const body = ok(havok.HP_Body_Create());
    havok.HP_Body_SetShape(body, index % 4 ? shape : container);
    havok.HP_Body_SetMotionType(body, index % 2 ? havok.MotionType.DYNAMIC : havok.MotionType.STATIC);
    havok.HP_Body_SetMassProperties(body, [[0, 0, 0], 2, [1, 1, 1], IDENTITY_HAVOK_QUAT]);
    bound.HP_Body_SetQTransform(body, [vector(20), turn()]);
    bound.HP_World_AddBody(world, body, false);
    shapes.push(shape, container);
    bodies.push(body);
  }
  havok.HP_World_Step(world, 1 / 60);
});

afterEach(() => {
  for (const body of bodies.splice(0)) havok.HP_Body_Release(body);
  for (const shape of shapes.splice(0)) havok.HP_Shape_Release(shape);
  havok.HP_World_Release(world);
  resetHavokModuleCache();
});

it("is what the loader hands to the game", async () => {
  const loaded = await loadHavokModule();
  expect(loaded.HP_World_ShapeCastWithCollector.toString()).toBe(direct.HP_World_ShapeCastWithCollector.toString());
  expect(DIRECT_HAVOK_CALLS.filter((name) => bound[name] === direct[name])).toEqual([]);
});

it("leaves a module without the C functions as it is", () => {
  const other = { ...havok, _HP_World_AddBody: undefined } as unknown as HavokPhysicsWithBindings;
  const before = other.HP_World_AddBody;
  expect(installDirectHavokCalls(other)).toBe(false);
  expect(other.HP_World_AddBody).toBe(before);
});

it("finds the same hits with every query", () => {
  const collector: HP_CollectorId = ok(havok.HP_QueryCollector_Create(8));
  const { next, vector, turn } = random(11);
  const found = { ray: 0, point: 0, proximity: 0, cast: 0 };
  // All but each contact's path, which Havok leaves unwritten for a shape without children.
  const read = ([result, [distance, ...contacts]]: [unknown, [number, ...ContactPoint[]]]) =>
    ({ result, distance, contacts: contacts.map(([body, shape, , position, normal, triangle]) => [body, shape, position, normal, triangle]) });
  const hits = (query: (calls: Calls) => unknown, hitOf: (calls: Calls, hit: number) => Parameters<typeof read>[0]): number => {
    const outcomes = [bound, direct].map((calls) => {
      const answer = query(calls);
      const count = ok(calls.HP_QueryCollector_GetNumHits(collector));
      return { answer, count, hits: Array.from({ length: count }, (_, hit) => read(hitOf(calls, hit))) };
    });
    expect(outcomes[1]).toEqual(outcomes[0]);
    // Results are the caller's own: the next call does not write into them.
    if (outcomes[1]!.count > 1) expect(outcomes[1]!.hits[0]).not.toEqual(outcomes[1]!.hits[1]);
    return outcomes[0]!.count;
  };
  for (let index = 0; index < 240; index += 1) {
    const triggers = index % 2 === 0, ignored = index % 3 ? NULL_BODY_ID : bodies[index % bodies.length]!;
    const shape = shapes[(index * 2) % shapes.length]!;
    const ray: RayCastInput = [vector(20), vector(20), [index % 4 ? 0xffffffff : 1, index % 5 ? 0xffffffff : 0x80000000], triggers, ignored];
    found.ray += hits((calls) => calls.HP_World_CastRayWithCollector(world, collector, ray), (calls, hit) => calls.HP_QueryCollector_GetCastRayResult(collector, hit));
    const point: PointProximityInput = [vector(20), 1 + next() * 3, [0xffffffff, 0xffffffff], triggers, ignored];
    found.point += hits((calls) => calls.HP_World_PointProximityWithCollector(world, collector, point), (calls, hit) => calls.HP_QueryCollector_GetPointProximityResult(collector, hit));
    const proximity: ShapeProximityInput = [shape, vector(20), turn(), next() * 2, triggers, ignored];
    found.proximity += hits((calls) => calls.HP_World_ShapeProximityWithCollector(world, collector, proximity), (calls, hit) => calls.HP_QueryCollector_GetShapeProximityResult(collector, hit));
    const cast: ShapeCastInput = [shape, turn(), vector(20), vector(20), triggers, ignored];
    found.cast += hits((calls) => calls.HP_World_ShapeCastWithCollector(world, collector, cast), (calls, hit) => calls.HP_QueryCollector_GetShapeCastResult(collector, hit));
  }
  for (const count of Object.values(found)) expect(count).toBeGreaterThan(40);
  havok.HP_QueryCollector_Release(collector);
});

it("moves, pushes and filters bodies as the bindings do", () => {
  const { vector, turn } = random(23);
  const [body, other] = [bodies[1]!, bodies[3]!];
  const state = (calls: Calls) => [
    calls.HP_Body_GetQTransform(body), calls.HP_Body_GetLinearVelocity(body), calls.HP_Body_GetAngularVelocity(body),
  ];
  for (let index = 0; index < 20; index += 1) {
    const pose: QTransform = [vector(30), turn()], linear = vector(8), angular = vector(5), location = vector(20), impulse = vector(3);
    const states = [bound, direct].map((calls) => {
      expect(calls.HP_Body_SetQTransform(body, pose)).toBe(havok.Result.RESULT_OK);
      expect(calls.HP_Body_SetLinearVelocity(body, linear)).toBe(havok.Result.RESULT_OK);
      expect(calls.HP_Body_SetAngularVelocity(body, angular)).toBe(havok.Result.RESULT_OK);
      expect(calls.HP_Body_ApplyImpulse(body, location, impulse)).toBe(havok.Result.RESULT_OK);
      const written = state(bound);
      // Each reads what the other reads.
      expect(state(direct)).toEqual(written);
      return written;
    });
    expect(states[1]).toEqual(states[0]);
    const targets = [bound, direct].map((calls) => {
      calls.HP_Body_SetQTransform(other, [[0, 0, 0], IDENTITY_HAVOK_QUAT]);
      expect(calls.HP_Body_SetTargetQTransform(other, pose)).toBe(havok.Result.RESULT_OK);
      return [bound.HP_Body_GetLinearVelocity(other), bound.HP_Body_GetAngularVelocity(other)];
    });
    expect(targets[1]).toEqual(targets[0]);
  }
  const filters = [bound, direct].map((calls) => {
    expect(calls.HP_Shape_SetFilterInfo(shapes[0]!, [0x80000001, 0xfffffff0])).toBe(havok.Result.RESULT_OK);
    return havok.HP_Shape_GetFilterInfo(shapes[0]!);
  });
  expect(filters[1]).toEqual(filters[0]);
});

it("takes bodies out of the world and back, and answers a wrong handle with the binding's error", () => {
  const count = () => ok(havok.HP_World_GetNumBodies(world));
  const before = count();
  expect(direct.HP_World_RemoveBody(world, bodies[0]!)).toBe(havok.Result.RESULT_OK);
  expect(count()).toBe(before - 1);
  expect(direct.HP_World_AddBody(world, bodies[0]!, true)).toBe(havok.Result.RESULT_OK);
  expect(count()).toBe(before);
  const wrong: HP_BodyId = [0n];
  expect(direct.HP_Body_SetLinearVelocity(wrong, [1, 0, 0])).toBe(bound.HP_Body_SetLinearVelocity(wrong, [1, 0, 0]));
  expect(direct.HP_Body_SetLinearVelocity(wrong, [1, 0, 0])).not.toBe(havok.Result.RESULT_OK);
});
