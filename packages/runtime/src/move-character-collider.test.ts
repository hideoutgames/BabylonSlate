import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { PhysicsColliderSets } from "./physics-collider-sets";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

/** Move Character moves an actor of a 3D Scene as the capsule Collider its Collider pin names, or as the only one it has. */
const registry = createDefaultNodeRegistry();
type Kind = "3d" | "2d";
type Part = { id: string; shape: Record<string, unknown>; at?: [number, number, number]; trigger?: boolean; scale?: number };
const capsule = (id: string, radius: number, halfHeight: number, extra: Partial<Part> = {}): Part => ({ id, shape: { kind: "capsule", radius, halfHeight }, ...extra });
const box = (id: string, half: number): Part => ({ id, shape: { kind: "box", halfExtents: { x: half, y: half, z: half } } });

const wall = (kind: Kind, id: string, x: number, y: number, hx: number, hy: number): SerializedActor => createActor(id, id, {
  transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [
    { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
    { id: `${id}-shape`, classId: "ColliderComponent", properties: { shape: kind === "3d" ? { kind: "box", halfExtents: { x: hx, y: hy, z: 500 } } : { kind: "box2d", halfExtents: { x: hx, y: hy } } } },
  ] as SerializedComponent[],
});

/** Moves the mover 5 units to the right on every tick, with its Collider pin on the Collider `named`, and tells where it ends. */
async function walk(parts: Part[], named?: string, { kind = "3d" as Kind, scale = 1, obstacles = [wall(kind, "wall", 350, 0, 50, 300)], first = undefined as string | undefined } = {}) {
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: kind, dt: 1 / 60, playSceneGuid: "scene",
    playScene: { name: "Walk", viewportMode: kind, settings: { ...createDefaultSceneSettings(kind), physicsWorld: kind }, folders: [], actors: [
      createActor("mover", "Mover", {
        classId: "Mover", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [scale, scale, scale] },
        components: [
          { id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
          ...parts.map(({ id, shape, at = [0, 0, 0], trigger, scale: own = 1 }) => ({
            id, classId: "ColliderComponent", properties: { shape, ...(trigger ? { isTrigger: true } : {}) }, transform: { position: at, rotation: [0, 0, 0, 1], scale: [own, own, own] },
          })),
        ] as SerializedComponent[],
      }), ...obstacles,
    ] },
  });
  await runtime.loadScripts([compileClassScript({ registry, classId: "Mover", graph: { id: "event-graph", kind: "event",
    nodes: [
      graphNode(registry, "tick", "flow.event.tick"), graphNode(registry, "move", "physics.moveCharacter", { "default:translation": { x: 5, y: 0, z: 0 } }),
      graphNode(registry, "named", "variables.get", { variableName: "Shape", typeId: "object", typeClassId: "ColliderComponent", implicitSelf: true }),
    ],
    edges: [wire("tick", "execOut", "move", "execIn"), ...(named || first ? [wire("named", "value", "move", "collider")] : [])] } })]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  const mover = runtime.getWorld().findActor("mover")!, part = (id: string | undefined) => mover.components.find((component) => component.guid === id || component.sourceId === id) ?? null;
  try {
    mover.setVariable("$Shape", part(first ?? named));
    for (let i = 0; i < 30; i++) runtime.tick();
    mover.setVariable("$Shape", part(named));
    for (let i = 0; i < 90; i++) runtime.tick();
    const { x, y } = mover.transform.position;
    return { x, y, warnings: runtime.getDiagnostics().entries().map((entry) => entry.message) };
  } finally { runtime.stop(); }
}

describe("the capsule Move Character moves in 3D", () => {
  // The wall stands at 300, and the capsule stops a unit before it.
  it.each([
    ["its only capsule Collider", [capsule("small", 20, 30)], undefined, 1, 279],
    ["its only capsule Collider, where and how large that is", [capsule("small", 20, 30, { at: [15, 0, 0], scale: 1.5 })], undefined, 2, 300 - 1 - 60 - 30],
    ["its only capsule Collider beside a box and a trigger", [box("base", 5), capsule("range", 90, 30, { trigger: true }), capsule("small", 20, 30)], undefined, 1, 279],
    ["the capsule Collider the pin names", [capsule("wide", 60, 30), capsule("small", 20, 30)], "small", 1, 279],
    ["the other one the pin names", [capsule("wide", 60, 30), capsule("small", 20, 30)], "wide", 1, 239],
    ["40 by 180 units with two capsules and no pin", [capsule("wide", 60, 30), capsule("small", 20, 30)], undefined, 1, 259],
    ["40 by 180 units without a capsule", [box("crate", 100)], undefined, 1, 259],
  ] as const)("is %s", async (_what, parts, named, scale, x) => {
    const walked = await walk([...parts], named, { scale });
    expect(walked.x).toBeCloseTo(x, 0);
    expect(walked.warnings).toEqual([]);
  });

  it("goes under what is above its capsule Collider, and stops at what is not", async () => {
    // The capsule is 100 high about 0, its top at 50 and its sides up to 30: a beam from 55 up, and one from 20 up.
    expect((await walk([capsule("small", 20, 30)], undefined, { obstacles: [wall("3d", "beam", 200, 100, 50, 45)] })).x).toBeCloseTo(600, 0);
    expect((await walk([capsule("small", 20, 30)], undefined, { obstacles: [wall("3d", "beam", 200, 65, 50, 45)] })).x).toBeLessThan(150);
  });

  it("changes with the pin while the actor moves", async () => {
    expect((await walk([capsule("wide", 60, 30), capsule("small", 20, 30)], "small", { first: "wide" })).x).toBeCloseTo(279, 0);
  });

  it("takes a Collider that is no capsule as none, and says so once", async () => {
    const walked = await walk([box("crate", 100), capsule("small", 20, 30)], "crate");
    expect(walked.x).toBeCloseTo(279, 0);
    expect(walked.warnings).toEqual([expect.stringContaining('Move Character on "Mover"')]);
  });

  it("stays the actor's own Collider in 2D", async () => {
    const parts: Part[] = [{ id: "crate", shape: { kind: "box2d", halfExtents: { x: 100, y: 20 } } }, { id: "small", shape: { kind: "capsule2d", radius: 20, halfHeight: 30 } }];
    for (const named of [undefined, "small"]) expect((await walk(parts, named, { kind: "2d" })).x).toBeCloseTo(199, 0);
  });
});

it("looks for an actor's capsules once, and again only when one of its components changed", async () => {
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: "3d", dt: 1 / 60, playSceneGuid: "scene",
    playScene: { name: "Walk", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [], actors: [createActor("mover", "Mover", { components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
      ...[capsule("slim", 20, 40), capsule("wide", 60, 20)].map(({ id, shape }) => ({ id, classId: "ColliderComponent", properties: { shape } })),
    ] as SerializedComponent[] })] },
  });
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  try {
    const mover = runtime.getWorld().findActor("mover")!, slim = mover.components.find((component) => component.guid === "slim")!;
    const sync = runtime.getPhysicsSync()!, sets = (sync as unknown as { colliders: PhysicsColliderSets }).colliders, { capsuleColliders } = sets;
    let looked = 0;
    sets.capsuleColliders = (actor) => { looked++; return capsuleColliders.call(sets, actor); };
    const moves = () => { looked = 0; for (let tick = 0; tick < 5; tick++) { expect(sync.movesAsCollider(mover, slim)).toBe(true); sync.moveCharacter(mover, { x: 1, y: 0, z: 0 }, 1 / 60, undefined, slim); runtime.tick(); } return looked; };
    expect(moves()).toBe(1);
    expect(moves()).toBe(0);
    slim.setVariable("shape", { kind: "capsule", radius: 30, halfHeight: 40 });
    expect(moves()).toBe(1);
    slim.transform.position.y = 5;
    expect(moves()).toBe(1);
    // Its scale changes their size, not which they are.
    mover.transform.scale.y = 2;
    expect(moves()).toBe(0);
    slim.setVariable("isTrigger", true);
    expect(sync.movesAsCollider(mover, slim)).toBe(false);
  } finally { runtime.stop(); }
});
