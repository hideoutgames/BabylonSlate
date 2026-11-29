import { afterEach, describe, expect, it, vi } from "vitest";
import { identityTransform } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import type { PhysicsContactEvent } from "@haptic/physics";
import { createInProcessRuntime } from "./driver";
import { PhysicsReadback } from "./physics-readback";

afterEach(() => vi.restoreAllMocks());

type Kind = "3d" | "2d";
type Runtime = ReturnType<typeof createInProcessRuntime>;

const box = (kind: Kind, x: number, y: number, z = x) =>
  kind === "3d" ? { kind: "box", halfExtents: { x, y, z } } : { kind: "box2d", halfExtents: { x, y } };

async function startSession(kind: Kind): Promise<Runtime> {
  const runtime = createInProcessRuntime({ seed: 1, physicsWorld: kind, dt: 1 / 60 });
  await runtime.loadPhysics();
  runtime.start();
  expect(runtime.getPhysicsSync()!.getBackend().kind).toBe(kind);
  return runtime;
}

function spawn(
  runtime: Runtime,
  guid: string,
  y: number,
  motionType: "static" | "dynamic",
  shape: Record<string, unknown>,
  isTrigger = false,
): Actor {
  const world = runtime.getWorld();
  const actor = world.createActor({ classId: "Actor", guid, transform: identityTransform(), variables: {} });
  actor.transform.position.y = y;
  actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType, mass: 1 } }));
  actor.attachComponent(world.createComponent({ sourceId: `${guid}-col`, classId: "ColliderComponent", variables: { shape, isTrigger } }));
  world.spawnActorNow(actor);
  return actor;
}

/** Native steps the main world's backend runs, and the contacts it reports, from now on. */
function watchBackend(runtime: Runtime) {
  const backend = runtime.getPhysicsSync()!.getBackend();
  const observed = { steps: 0, contacts: [] as PhysicsContactEvent[] };
  const step = backend.step.bind(backend);
  vi.spyOn(backend, "step").mockImplementation((dt) => { observed.steps++; step(dt); });
  const poll = backend.pollContacts.bind(backend);
  vi.spyOn(backend, "pollContacts").mockImplementation(() => {
    const events = poll();
    observed.contacts.push(...events);
    return events;
  });
  return { backend, observed };
}

describe("an idle main physics world", () => {
  it.each(["3d", "2d"] as const)("runs no native step and no readback in a %s Scene without bodies", async (kind) => {
    const runtime = await startSession(kind);
    try {
      const world = runtime.getWorld();
      for (let index = 0; index < 50; index++) {
        world.spawnActorNow(world.createActor({ classId: "Actor", guid: `plain-${index}`, transform: identityTransform(), variables: {} }));
      }
      runtime.tick();
      const { observed } = watchBackend(runtime);
      const readBack = vi.spyOn(PhysicsReadback.prototype, "readBack");
      for (let tick = 0; tick < 30; tick++) runtime.tick();
      expect(world.clock.tickIndex).toBe(31);
      expect(observed.steps).toBe(0);
      expect(readBack).not.toHaveBeenCalled();
    } finally {
      runtime.stop();
    }
  });

  it("still steps bodies another user created on the backend, as ragdoll bones are", async () => {
    const runtime = await startSession("3d");
    try {
      const { backend, observed } = watchBackend(runtime);
      backend.createBody({
        id: "bone", actorId: "ragdoll-owner", motionType: "dynamic",
        transform: { position: { x: 0, y: 5, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 1,
      });
      backend.createCollider({ id: "bone-col", bodyId: "bone", shape: { kind: "sphere", radius: 0.2 },
        friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
      for (let tick = 0; tick < 10; tick++) runtime.tick();
      expect(observed.steps).toBe(10);
      expect(backend.getBodyTransform("bone")!.position.y).toBeLessThan(5);
    } finally {
      runtime.stop();
    }
  });

  /**
   * A session whose world idles until bodies arrive, against a control whose backend never reports idle (so it
   * steps every tick, as before idling existed): the bodies, removed and added again with a trigger overlap, must
   * move, report contacts and answer traces and overlaps bit for bit alike.
   */
  it.each(["3d", "2d"] as const)("simulates %s bodies that arrive after idle ticks exactly as a world that stepped all along", async (kind) => {
    const run = async (control: boolean) => {
      const runtime = await startSession(kind);
      const { backend, observed } = watchBackend(runtime);
      if (control) Object.defineProperty(backend, "idle", { get: () => false });
      const poses: number[] = [];
      const traces: unknown[] = [];
      const record = () => {
        for (const guid of ["faller", "ground", "sensor"]) {
          const actor = runtime.getWorld().findActor(guid);
          if (actor) poses.push(actor.transform.position.x, actor.transform.position.y, actor.transform.rotation.z);
        }
        const hit = runtime.getPhysicsSync()!.lineTrace({ x: 0, y: 10, z: 0 }, { x: 0, y: -10, z: 0 });
        traces.push(hit.hit ? [hit.actorId, hit.location?.y, hit.distance] : false);
        traces.push([...runtime.getPhysicsSync()!.sphereOverlap({ x: 0, y: 0.25, z: 0 }, 0.5).actorIds].sort());
      };
      const tick = (count: number) => { for (let index = 0; index < count; index++) { runtime.tick(); record(); } };
      const add = () => {
        spawn(runtime, "ground", -1, "static", box(kind, 5, 0.5));
        spawn(runtime, "sensor", 0.25, "static", box(kind, 1, 0.25), true);
        spawn(runtime, "faller", 2, "dynamic", box(kind, 0.25, 0.25));
      };
      const remove = () => { for (const guid of ["faller", "ground", "sensor"]) runtime.getWorld().destroyActor(guid); };
      try {
        tick(20);
        add();
        tick(90);
        remove();
        tick(15);
        add();
        tick(90);
        return { poses, traces, contacts: observed.contacts, steps: observed.steps };
      } finally {
        runtime.stop();
      }
    };
    const idled = await run(false);
    const control = await run(true);
    expect(control.steps).toBe(215);
    // Idle ticks before the first bodies and after the removal settled skip the step; the removal tick still steps.
    expect(idled.steps).toBe(215 - 20 - 14);
    expect(idled.contacts.some((event) => event.kind === "overlapBegin")).toBe(true);
    expect(idled.contacts.some((event) => event.kind === "overlapEnd")).toBe(true);
    expect(idled.traces.some((entry) => Array.isArray(entry) && entry.includes("sensor"))).toBe(true);
    expect(idled.poses).toEqual(control.poses);
    expect(idled.contacts).toEqual(control.contacts);
    expect(idled.traces).toEqual(control.traces);
  });
});
