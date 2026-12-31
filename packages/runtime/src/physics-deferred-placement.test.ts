import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeededRng, identityTransform, UNITS_PER_METRE } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend, type BodyPlacement, type PhysicsBackend } from "@haptic/physics";
import { DynamicRuntimeMeshSync } from "./dynamic-runtime-mesh";
import { PhysicsWorldSync } from "./physics-sync";

const M = UNITS_PER_METRE;

afterEach(() => vi.restoreAllMocks());

function setup(backend: PhysicsBackend) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const spawn = (guid: string, x: number, motionType: string, collider: Record<string, unknown> = {}, parentId?: string) => {
    const transform = identityTransform();
    transform.position.x = x;
    const actor = world.createActor({ classId: "Actor", guid, transform, variables: parentId ? { parentId } : {} });
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType, mass: 1, gravityScale: 0 } }));
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, ...collider } }));
    world.spawnActorNow(actor);
    return actor;
  };
  const sync = new PhysicsWorldSync(backend);
  const step = (beforeStep?: () => unknown) => sync.step(1 / 60, world, 0, undefined, beforeStep);
  const move = (actor: Actor, x: number) => { actor.transform.position.x = x; sync.teleportActor(actor, world); };
  const at = (x: number) => sync.sphereOverlap({ x, y: 0, z: 0 }, 5).actorIds;
  return { world, spawn, sync, step, move, at };
}

const havok = () => createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
/** What the native backend was asked to place. A batch is a reused array, so it is counted as it is passed. */
function countPlacements(backend: PhysicsBackend) {
  const counts = { placed: 0, teleports: 0 };
  const placeBodies = backend.placeBodies!.bind(backend), teleportBody = backend.teleportBody.bind(backend);
  vi.spyOn(backend, "placeBodies" as "teleportBody").mockImplementation(((batch: BodyPlacement[]) => {
    counts.placed += batch.filter(({ bodyId }) => bodyId).length;
    placeBodies(batch);
  }) as never);
  vi.spyOn(backend, "teleportBody").mockImplementation((...args) => { counts.teleports++; teleportBody(...args); });
  return counts;
}

type Overlap = [kind: string, tick: number];
/**
 * Whether a pair's begins and ends are those of a run that placed each move at once. A body the step takes out of an
 * overlap ends it a tick later than one a query had put outside before, and not at all when it is back by then: an end
 * that the next tick takes back may be missing here, and nothing more may be there.
 */
function sameOverlaps(events: readonly Overlap[], placed: readonly Overlap[]): boolean {
  let at = 0;
  for (let i = 0; i < placed.length; i++) {
    const [kind, tick] = placed[i]!, event = events[at], next = placed[i + 1];
    if (event?.[0] === kind && Math.abs(event[1] - tick) <= 1) at++;
    else if (kind === "overlapEnd" && next && next[1] - tick <= 1) i++;
    else return false;
  }
  return at === events.length;
}

describe("scripted moves of kinematic and static bodies", () => {
  it.each([["kinematic", 0, 1], ["static", 1, 0]])("moves a %s body natively once for every move of a tick, and not again while it rests", async (motionType, placed, sent) => {
    const backend = await havok(), native = countPlacements(backend);
    const targets = vi.spyOn(backend, "setBodyTargetTransform");
    const { spawn, sync, step, move, at } = setup(backend);
    try {
      const actor = spawn("lift", 0, motionType);
      step();
      step();
      const teleports = native.teleports, before = targets.mock.calls.length;
      for (const x of [2 * M, 2.5 * M, 3 * M]) move(actor, x);
      expect(native.placed).toBe(0);
      step();
      // A static body is put there; a kinematic one is sent there, to push what is in its way.
      expect([native.placed, targets.mock.calls.length - before]).toEqual([placed, sent]);
      // Then it is told to stop there, and left alone.
      for (let i = 0; i < 3; i++) step();
      const settled = targets.mock.calls.length;
      for (let i = 0; i < 3; i++) step();
      expect([native.placed, targets.mock.calls.length]).toEqual([placed, settled]);
      expect(native.teleports).toBe(teleports);
      expect(at(3 * M)).toEqual(["lift"]);
      expect(at(0)).toEqual([]);
    } finally { sync.dispose(); }
  });

  it.each(["havok", "software"])("answers a query between two moves of a tick from the pose the first left, with the %s backend", async (kind) => {
    const { spawn, sync, step, move, at } = setup(kind === "havok" ? await havok() : createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      move(actor, 5 * M);
      expect(at(5 * M)).toEqual(["lift"]);
      expect(at(0)).toEqual([]);
      move(actor, 9 * M);
      expect(sync.getBackend().getBodyTransform("body:lift")?.position.x).toBe(9 * M);
      expect(at(5 * M)).toEqual([]);
      step();
      expect(at(9 * M)).toEqual(["lift"]);
      expect(sync.actorBodyVelocity("lift")?.linear).toEqual({ x: 0, y: 0, z: 0 });
    } finally { sync.dispose(); }
  });

  it("steps with the pose a script wrote in the pre-step hook", async () => {
    const { spawn, sync, step, move } = setup(await havok());
    try {
      spawn("crate", 0, "dynamic");
      const range = spawn("range", 20 * M, "static", { isTrigger: true });
      step();
      expect(sync.getBackend().pollContacts()).toEqual([]);
      step(() => move(range, 0));
      expect(sync.getBackend().pollContacts().map((event) => event.kind)).toEqual(["overlapBegin"]);
    } finally { sync.dispose(); }
  });

  it("keeps a move's pose when its actor changes parent before anything asks for it", async () => {
    const { spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      const parent = spawn("tower", 100 * M, "static");
      step();
      move(actor, 2 * M);
      actor.setVariable("parentId", parent.guid);
      expect(at(2 * M)).toEqual(["lift"]);
      step();
      expect(at(102 * M)).toEqual(["lift"]);
    } finally { sync.dispose(); }
  });

  it("retires a body whose actor moves and is destroyed in one tick", async () => {
    const { world, spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      move(actor, 2 * M);
      world.destroyActorInstance(actor);
      world.flushPending();
      step();
      expect(at(2 * M)).toEqual([]);
      expect(at(0)).toEqual([]);
    } finally { sync.dispose(); }
  });

  it("throws in the script that wrote a pose that is not one, and places the next move", async () => {
    const { spawn, sync, step, move, at } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      expect(() => move(actor, Number.NaN)).toThrow();
      expect(at(0)).toEqual(["lift"]);
      move(actor, 3 * M);
      step();
      expect(at(3 * M)).toEqual(["lift"]);
    } finally { sync.dispose(); }
  });

  it("answers a query with the shapes a host carries where their own actors now are", async () => {
    const { world, spawn, sync, step, move } = setup(await havok());
    try {
      const lift = spawn("lift", 0, "kinematic");
      const pivot = world.createActor({ classId: "Actor", guid: "pivot", transform: { ...identityTransform(), position: { x: 2 * M, y: 0, z: 0 } }, variables: { parentId: "lift" } });
      world.spawnActorNow(pivot);
      spawn("plate", 0, "static", {}, "pivot");
      step();
      const under = (x: number) => sync.lineTrace({ x, y: 5 * M, z: 0 }, { x, y: -5 * M, z: 0 })?.actorId ?? null;
      expect(under(2 * M)).toBe("plate");
      pivot.transform.position.x = 4 * M;
      move(lift, M / 10);
      expect(under(4.1 * M)).toBe("plate");
      expect(under(2.1 * M)).toBeNull();
    } finally { sync.dispose(); }
  });

  it("answers a query with a runtime mesh's new geometry after a move of its actor", async () => {
    const { world, sync, step, move } = setup(await havok());
    const meshes = new DynamicRuntimeMeshSync({ slot: () => 0, eligible: () => true, emit: () => {} });
    try {
      const actor = world.createActor({ classId: "Actor", guid: "ground", transform: identityTransform() });
      const component = world.createComponent({ classId: "DynamicRuntimeMeshComponent", variables: { enableCollision: true } });
      actor.attachComponent(component);
      world.spawnActorNow(actor);
      const raise = (y: number) => expect(meshes.invoke(component, "setDynamicMeshGeometry", {
        positions: [-M, y, -M, M, y, -M, M, y, M, -M, y, M], indices: [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2],
      }).success).toBe(true);
      const top = () => sync.lineTrace({ x: 0, y: 9 * M, z: 0 }, { x: 0, y: -M, z: 0 })?.distance;
      raise(0);
      step();
      expect(top()).toBeCloseTo(9 * M, 1);
      raise(2 * M);
      move(actor, M / 4);
      expect(top()).toBeCloseTo(7 * M, 1);
    } finally { meshes.dispose(); sync.dispose(); }
  });

  it("stops a kinematic body at once for a teleport that resets velocity, whatever other moves share its tick", async () => {
    const { world, spawn, sync, step, move } = setup(await havok());
    try {
      const actor = spawn("lift", 0, "kinematic");
      step();
      // A plain transform write is a target, which gives the body the velocity that reaches it.
      actor.transform.position.x = M / 4;
      step();
      const speed = () => sync.actorBodyVelocity("lift")!.linear.x;
      expect(speed()).toBeGreaterThan(M);
      move(actor, 2 * M);
      expect(speed()).toBeGreaterThan(M);
      move(actor, 3 * M);
      actor.transform.position.x = 4 * M;
      sync.teleportActor(actor, world, { velocity: "reset" });
      move(actor, 5 * M);
      expect(speed()).toBe(0);
      expect(sync.getBackend().getBodyTransform("body:lift")?.position.x).toBe(5 * M);
    } finally { sync.dispose(); }
  });

  it("begins the overlaps of a tick in the order its actors first moved", async () => {
    const { spawn, sync, step, move } = setup(await havok());
    try {
      const first = spawn("first", 40 * M, "static", { isTrigger: true }), second = spawn("second", 50 * M, "static", { isTrigger: true });
      spawn("runner-first", 0, "dynamic");
      spawn("runner-second", 10 * M, "dynamic");
      step();
      // Havok reports no overlap for a body running out of a range that comes down on it: the engine holds those itself.
      for (const id of ["runner-first", "runner-second"]) sync.setActorLinearVelocity(id, { x: 6 * M, y: 0, z: 0 });
      expect(sync.getBackend().pollContacts()).toEqual([]);
      move(first, 5 * M);
      move(second, 9.6 * M);
      move(first, -0.4 * M);
      step();
      const begun = sync.getBackend().pollContacts().map(({ kind, actorAId, actorBId }) => [kind, ...[actorAId, actorBId].sort()]);
      expect(begun).toEqual([["overlapBegin", "first", "runner-first"], ["overlapBegin", "runner-second", "second"]]);
    } finally { sync.dispose(); }
  });

  it("places a static body that moved away and back in one tick, and not one written where it stands", async () => {
    const backend = await havok(), native = countPlacements(backend);
    const { spawn, sync, step, move } = setup(backend);
    try {
      const slab = spawn("slab", 0, "static");
      step();
      const placed = native.placed;
      move(slab, 0);
      step();
      expect(native.placed).toBe(placed);
      move(slab, 5 * M);
      move(slab, 0);
      step();
      expect(native.placed).toBe(placed + 1);
    } finally { sync.dispose(); }
  });

  it.each(["2d", "software", "3d"])("shows scripts of random moves, turns and queries the same with moves queued as with each placed at once, %s", async (kind) => {
    // The break: a move that waits is seen, or steps, where or when a placed one is not.
    const planar = kind === "2d";
    let contacts = 0;
    const run = async (seed: number, atOnce: boolean) => {
      const { spawn, sync, step, move } = setup(kind === "software" ? createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }) : await createPhysicsBackend({ kind: planar ? "2d" : "3d", gravity: { x: 0, y: 0, z: 0 } }));
      const rng = createSeededRng(seed), int = (count: number) => Math.floor(rng.nextFloat() * count), place = () => (int(13) - 6) * 0.5 * M;
      const seen: unknown[] = [], overlaps = new Map<string, Overlap[]>();
      try {
        const shape = { shape: planar ? { kind: "box2d", halfExtents: { x: 40, y: 40 } } : { kind: "box", halfExtents: { x: 40, y: 40, z: 40 } } };
        const actors = Array.from({ length: 9 }, (_, index) => spawn(`body-${index}`, place(), index % 3 === 0 ? "static" : "kinematic", { ...shape, isTrigger: index % 3 === 1 }));
        const op = () => {
          const actor = actors[int(actors.length)]!, roll = rng.nextFloat();
          if (roll < 0.6) move(actor, place());
          else if (roll < 0.7) { const x = actor.transform.position.x; move(actor, place()); move(actor, x); }
          else if (roll < 0.8) { const half = rng.nextFloat() * 1.5; Object.assign(actor.transform.rotation, { z: Math.sin(half), w: Math.cos(half) }); move(actor, place()); }
          else if (roll < 0.9) seen.push(["overlap", [...sync.sphereOverlap({ x: place(), y: 0, z: 0 }, M / 2).actorIds].sort()]);
          else seen.push(["velocity", Math.round(sync.actorBodyVelocity(actor.guid)!.linear.x)]);
          if (atOnce) sync.getBackend();
        };
        step();
        for (let tick = 0; tick < 30; tick++) {
          if (tick % 5 < 4) for (let count = int(7); count > 0; count--) op();
          step(tick % 3 ? undefined : () => { op(); return true; });
          for (const { kind: event, actorAId, actorBId } of sync.getBackend().pollContacts()) {
            if (event === "hit") continue;
            const pair = [actorAId, actorBId].sort().join(" ");
            overlaps.set(pair, [...(overlaps.get(pair) ?? []), [event, tick]]);
            contacts++;
          }
          seen.push(actors.map((actor) => [actor.transform.position.x, actor.transform.position.y, actor.transform.rotation.z].map((value) => Math.round(value * 100) + 0)));
        }
      } finally { sync.dispose(); }
      return { seen, overlaps };
    };
    for (let seed = 1; seed <= 12; seed++) {
      const queued = await run(seed, false), placed = await run(seed, true);
      expect(queued.seen, `seed ${seed}`).toEqual(placed.seen);
      expect([...queued.overlaps.keys()].sort(), `pairs of seed ${seed}`).toEqual([...placed.overlaps.keys()].sort());
      for (const [pair, events] of queued.overlaps) {
        const others = placed.overlaps.get(pair)!;
        expect(sameOverlaps(events, others), `${pair} of seed ${seed}: ${JSON.stringify([events, others])}`).toBe(true);
      }
    }
    expect(contacts).toBeGreaterThan(200);
  }, 20_000);
});
