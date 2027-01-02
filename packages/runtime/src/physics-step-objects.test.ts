import { identityTransform, UNITS_PER_METRE } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createPhysicsBackend } from "@haptic/physics";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, describe, expect, it } from "vitest";
import { MovementWorldSync } from "./movement";
import { PhysicsQueryChannels, type QueryChannelHost } from "./physics-query-channels";
import { PhysicsWorldSync } from "./physics-sync";
import { RagdollWorldSync } from "./ragdoll-sync";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

const M = UNITS_PER_METRE, DT = 1 / 60;

/** A walker on a floor with crates and a joint, a ragdoll in 3D, and a trigger that is put where the walker is in every step. */
async function busyWorld(kind: "3d" | "2d") {
  const is3d = kind === "3d";
  const world = new World({ seed: 1, dt: DT, classRegistry: new ClassRegistry(), componentHooksFor: () => ({ onCreation: (component) => movement.initialize(component) }) });
  const physics = new PhysicsWorldSync(await createPhysicsBackend({ kind, gravity: { x: 0, y: -9.81 * M, z: 0 } }));
  const movement: MovementWorldSync = new MovementWorldSync({ world, physics: () => physics, gravity: () => 9.81 * M, eligible: () => true, event: () => {}, warn: () => {} });
  const commands: CommandMessage[] = [];
  const ragdolls = new RagdollWorldSync({ world, physics: () => physics, slot: (actor) => actor.guid === "doll" ? 1 : undefined, eligible: (actor) => !actor.destroyed, deferNative: false, emit: (command) => commands.push(command), error: (error) => { throw error; } });
  const spawn = (guid: string, x: number, y: number, parts: Array<[string, Record<string, unknown>]>): Actor => {
    const actor = world.createActor({ classId: "Actor", guid, transform: { ...identityTransform(), position: { x: x * M, y: y * M, z: 0 } } });
    for (const [classId, variables] of parts) actor.attachComponent(world.createComponent({ classId, guid: `${guid}:${classId}`, variables }));
    world.spawnActorNow(actor);
    return actor;
  };
  const box = (x: number, y: number) => is3d ? { kind: "box", halfExtents: { x: x * M, y: y * M, z: x * M } } : { kind: "box2d", halfExtents: { x: x * M, y: y * M } };
  spawn("floor", 0, -0.5, [["RigidBodyComponent", { motionType: "static" }], ["ColliderComponent", { shape: box(40, 0.5) }]]);
  for (let index = 0; index < 4; index += 1) spawn(`crate-${index}`, 3 + index * 1.5, 0.5 + index, [["RigidBodyComponent", { motionType: "dynamic" }], ["ColliderComponent", { shape: box(0.5, 0.5) }]]);
  const anchor = spawn("anchor", -6, 5, [["RigidBodyComponent", { motionType: "static" }], ["ColliderComponent", { shape: box(0.2, 0.2) }]]);
  spawn("bob", -6, 3, [["RigidBodyComponent", { motionType: "dynamic" }], ["ColliderComponent", { shape: box(0.3, 0.3) }],
    ["PhysicsConstraintComponent", { kind: "hinge", targetActorId: anchor.guid, anchorA: { x: 0, y: 2 * M, z: 0 }, anchorB: { x: 0, y: 0, z: 0 }, axisA: { x: 0, y: 0, z: 1 }, axisB: { x: 0, y: 0, z: 1 } }]]);
  const walker = spawn("walker", 0, 1, [["MovementComponent", {}]]), motor = walker.components[0]!;
  const range = spawn("range", 0, 1, [["RigidBodyComponent", { motionType: "static" }], ["ColliderComponent", { shape: box(1, 1), isTrigger: true }]]);
  if (is3d) spawn("doll", 10, 4, [["RagdollComponent", { enabled: true }]]);
  let accepted = false;
  /** One step as the runtime takes it: what scripts moved, Movement as its hook, ragdolls around it, then what scripts ask. */
  const step = (direction: number, jump = false) => {
    movement.invoke(motor, "setMovementInput", { direction: { x: direction, y: 0, z: 0 } });
    if (jump) movement.invoke(motor, "jumpMovement", {});
    ragdolls.sync();
    const request = accepted ? undefined : commands.find((command) => command.type === "captureRagdollPose");
    if (request?.type === "captureRagdollPose") {
      accepted = true;
      ragdolls.accept({ type: "ragdollPoseCaptured", slotId: request.slotId, requestId: request.requestId, bones: [
        { name: "hip", parentName: null, position: { x: 10 * M, y: 4 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
        { name: "head", parentName: "hip", position: { x: 10 * M, y: 4.5 * M, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
      ] });
    }
    range.transform.position.x = walker.transform.position.x;
    range.transform.position.y = walker.transform.position.y;
    physics.teleportActor(range, world);
    movement.latchFrameInput();
    physics.step(DT, world, 0, 9.81 * M, () => movement.step(DT, physics));
    ragdolls.afterStep();
  };
  const ask = (channel: string, radius = 2 * M) => physics.sphereOverlap(walker.transform.position, radius, { channel });
  return { world, physics, step, ask, motor, dispose: () => { ragdolls.dispose(); movement.dispose(); physics.dispose(); } };
}

describe("what a step of a physics world makes", () => {
  // Each limit is the count rounded up: one more object in each step is over it. Most of what is left are native answers
  // about contacts and casts, each a list of lists that `near` of a character keeps until the next one.
  // On the Node the project runs on; a later one makes 12 fewer in 3D, where `Math.hypot` makes no list of its arguments.
  it.each<["3d" | "2d", number]>([["3d", 578], ["2d", 405]])("is few objects in %s, with a walker, crates, a joint, a ragdoll and a trigger that follows", async (kind, most) => {
    const { step, ask, dispose } = await busyWorld(kind);
    try {
      let turn = 0;
      const tick = () => { step(turn++ % 40 < 20 ? 1 : -1); ask("Static"); };
      for (let index = 0; index < 160; index += 1) tick();
      const made = [...tracedAllocations(tick, 40).objects].sort((a, b) => b[1] - a[1]);
      expect(made.reduce((sum, [, count]) => sum + count, 0), made.map(([maker, count]) => `${count} ${maker}`).join("\n")).toBeLessThanOrEqual(most);
    } finally { dispose(); }
  }, 60_000);
});

describe("the ignore lists of the query channels", () => {
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  function channelHost() {
    const motions = new Map<string, "static" | "dynamic" | "kinematic">(), movers = new Set<string>();
    const host = {
      structuralRevision: () => revision.now, motionOf: (id: string) => motions.get(id), hasMovementDrive: (actor: Actor) => movers.has(actor.guid),
      bodyOwners: new Map<string, Actor>(), hosts: () => hosts, ragdollActors: new Map<string, Actor>(), collisionOff: new Set<string>(),
    };
    const hosts = new Map<string, Actor>(), revision = { now: 0 };
    return { host: host as typeof host & QueryChannelHost, hosts, motions, movers, revision };
  }

  it("are those a fresh look gives, whatever changed since they were kept", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const next = seeded(seed), { host, hosts, motions, movers, revision } = channelHost();
      const kept = new PhysicsQueryChannels(host), anew = new PhysicsQueryChannels(host);
      const actors = Array.from({ length: 12 }, (_, index) => ({ guid: `actor-${index}` }) as Actor), any = () => actors[Math.floor(next() * actors.length)]!;
      const flip = <K,>(set: Set<K> | Map<K, Actor>, key: K, value?: Actor) => { if (!set.delete(key)) { if (set instanceof Map) set.set(key, value!); else set.add(key); } };
      for (let step = 0; step < 200; step += 1) {
        const what = next(), actor = any();
        if (what < 0.25) flip(host.bodyOwners, actor.guid, actor);
        else if (what < 0.45) motions.set(actor.guid, (["static", "dynamic", "kinematic"] as const)[Math.floor(next() * 3)]!);
        else if (what < 0.6) flip(hosts, actor.guid, any());
        else if (what < 0.7) flip(host.ragdollActors, actor.guid, actor);
        else if (what < 0.8) flip(host.collisionOff, actor.guid);
        else if (what < 0.9) { flip(movers, actor.guid); revision.now += 1; }
        // Else nothing but a body made anew.
        kept.invalidate();
        anew.clearCache();
        for (const channel of ["Static", "Dynamic", "Character"]) {
          const ids = (channels: PhysicsQueryChannels) => [...channels.options({ channel })?.ignoreActorSet ?? []].sort();
          expect(ids(kept), `${channel} after step ${step} of ${seed}`).toEqual(ids(anew));
        }
      }
      expect(kept.builds).toBeLessThan(anew.builds);
    }
  });
});
