import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, type RagdollBonePose, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createInProcessRuntime } from "./driver";

/**
 * A Movement and a Ragdoll on one actor, through a Play session on Havok: the ragdoll has the actor while its bones
 * simulate, and Movement goes on from where the body lies. World units are centimetres.
 */
type Place = [number, number, number];
/** The default capsule's centre above the floor it stands on: half its 180 cm and the controller's 1 cm. */
const STANDING = 91;

function block(id: string, position: Place, half: Place, rotationZ = 0): SerializedActor {
  const angle = (rotationZ * Math.PI) / 360;
  return createActor(id, id, {
    transform: { position, rotation: [0, 0, Math.sin(angle), Math.cos(angle)], scale: [1, 1, 1] },
    components: [
      { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: `${id}-collider`, classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: half[0], y: half[1], z: half[2] } } } },
    ],
  });
}
const FLOOR = block("floor", [0, -50, 0], [5000, 50, 5000]);

/** An Animation Graph whose one clip travels 100 cm along Z and turns 90 degrees each second. */
function travellingGraph() {
  const document = createDefaultAnimGraph();
  const { stateGraph } = document.stateMachine.states[0]!;
  stateGraph.nodes = stateGraph.nodes.map((node) => node.id !== "player" ? node : { ...node, data: { ...node.data, assetGuid: "walk", durationMs: 1000,
    rootMotion: { bone: "hips", track: { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 50, 100], yaw: [0, 45, 90] } } } });
  return document;
}

async function play(scenery: SerializedActor[] = [FLOOR], extra: SerializedComponent[] = [], at: Place = [0, STANDING, 0], motor = true, dt?: number) {
  const commands: CommandMessage[] = [];
  const events: string[] = [];
  (globalThis as { __events?: string[] }).__events = events;
  const scene = createDefaultScene();
  scene.actors = [...scenery, createActor("hero", "Hero", {
    classId: "Hero", transform: { position: at, rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [1, 1, 1] },
    components: [
      { id: "model", classId: "MeshComponent", properties: { assetGuid: "character", collisionMode: "none" } },
      ...(motor ? [{ id: "motor", classId: "MovementComponent", properties: {} }] : []),
      { id: "ragdoll", classId: "RagdollComponent", properties: { enabled: false } },
      ...extra,
    ],
  })];
  const runtime = createInProcessRuntime({ seed: 1, dt, playScene: scene, animGraphs: { travel: travellingGraph() }, onCommand: (command) => commands.push(command) });
  const heard = { Landed: "onMovementLanded", LeftGround: "onMovementLeftGround", Stopped: "onMovementStopped" };
  await runtime.loadScripts([{
    assetGuid: "hero-script", classId: "Hero", parentClassId: "Actor", anchors: [],
    entryPoints: [
      { name: "call", event: "call", isAsync: false }, { name: "enable", event: "enable", isAsync: false }, { name: "place", event: "place", isAsync: false }, { name: "face", event: "face", isAsync: false }, { name: "collide", event: "collide", isAsync: false },
      ...Object.entries(heard).map(([name, event]) => ({ name, event, isAsync: false, componentId: "motor" })),
    ],
    source: `
      export function call(ctx) { ctx.callComponentFunction(ctx.getComponentById(ctx.self, ctx.args.on), ctx.args.name, ctx.args.values); }
      export function enable(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "ragdoll"), "enabled", ctx.args.enabled); }
      export function place(ctx) { ctx.setActorLocation(ctx.self, ctx.args.location); }
      export function collide(ctx) { ctx.setActorCollisionEnabled(ctx.self, ctx.args.enabled); }
      export function face(ctx) { ctx.setActorRotation(ctx.self, { pitch: 0, yaw: ctx.args.yaw, roll: 0 }); }
      ${Object.keys(heard).map((name) => `export function ${name}() { globalThis.__events.push("${name}"); }`).join("\n")}`,
  }]);
  await runtime.loadScripts([{
    assetGuid: "platform-script", classId: "Platform", parentClassId: "Actor", anchors: [],
    entryPoints: [{ name: "move", event: "move", isAsync: false }],
    source: "export function move(ctx) { ctx.addActorWorldOffset(ctx.self, { x: 1, y: 1, z: 0 }); }",
  }]);
  await runtime.loadPhysics();
  runtime.realizePlayWorld();
  runtime.start();
  const actor = runtime.getWorld().findActor("hero")!;
  const component = (id: string) => actor.components.find((entry) => entry.guid === id)!;
  const backend = () => runtime.getPhysicsSync()!.getBackend();
  const call = (name: string, values: Record<string, unknown> = {}, on = "motor") => runtime.invokeScriptEvent("Hero", "call", actor, { on, name, values });
  const tick = (count: number, input = { x: 0, y: 0, z: 0 }) => {
    for (let i = 0; i < count; i++) { call("setMovementInput", { direction: input }); runtime.tick(); }
  };
  const enable = (enabled: boolean) => runtime.invokeScriptEvent("Hero", "enable", actor, { enabled });
  /** The renderer's reply: an upright body, its root at the capsule's centre or `root` above it. */
  const capture = (root = 0, behind = 0) => {
    const request = commands.filter((entry) => entry.type === "captureRagdollPose").at(-1)!;
    const { y, z } = actor.transform.position;
    const x = actor.transform.position.x - behind;
    const bone = (name: string, parentName: string | null, height: number): RagdollBonePose =>
      ({ name, parentName, position: { x, y: y + height, z }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    runtime.applyRagdollPoseCaptured({ type: "ragdollPoseCaptured", slotId: request.slotId, requestId: request.requestId, actorPosition: { x, y, z },
      bones: [bone("hips", null, root), bone("chest", "hips", 40), bone("head", "chest", 60)] });
  };
  const goLimp = () => { enable(true); capture(); expect(component("ragdoll").getVariable("status")).toBe("active"); };
  return { runtime, actor, events, motor: () => component("motor"), ragdoll: () => component("ragdoll"), backend, call, tick, enable, capture, goLimp };
}

const RIGHT = { x: 1, y: 0, z: 0 };

describe("Movement beside a Ragdoll", () => {
  it("walks with the Ragdoll off and until the pose is captured, rests while the body is limp, then stands up there and walks on", async () => {
    const { runtime, actor, events, motor, backend, call, tick, enable, capture } = await play();
    try {
      tick(60, RIGHT);
      expect(motor().getVariable("speed")).toBeCloseTo(500, 0);
      expect(motor().getVariable("isGrounded")).toBe(true);

      enable(true);
      const before = actor.transform.position.x;
      tick(3, RIGHT);
      expect(actor.transform.position.x - before).toBeCloseTo(25, 0);
      capture();
      expect(backend().getBodyTransform("body:hero")).toBeNull();
      const fell = actor.transform.position.x;
      events.length = 0;
      for (let i = 0; i < 180; i++) { call("jumpMovement"); call("addMovementVelocity", { velocity: { x: 0, y: 900, z: 0 } }); tick(1, RIGHT); }
      // The body keeps the walk's speed as it falls, and nothing Movement was told moves it.
      expect(actor.transform.position.x - fell).toBeGreaterThan(20);
      expect(actor.transform.position.y).toBeLessThan(40);
      expect(motor().getVariable("velocity")).toEqual({ x: 0, y: 0, z: 0 });
      expect([motor().getVariable("speed"), motor().getVariable("isMoving"), motor().getVariable("isGrounded")]).toEqual([0, false, true]);
      expect(events).toEqual(["Stopped"]);

      const lying = { ...actor.transform.position };
      enable(false);
      expect(actor.transform.position.x).toBeCloseTo(lying.x, 0);
      expect(actor.transform.position.z).toBeCloseTo(lying.z, 0);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
      expect(Math.hypot(actor.transform.rotation.x, actor.transform.rotation.z)).toBeCloseTo(0, 6);
      expect(actor.transform.rotation.y).toBeCloseTo(Math.SQRT1_2, 6);
      const stood = actor.transform.position.x;
      tick(10);
      expect(actor.transform.position.x).toBeCloseTo(stood, 2);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
      // It stood on the ground when it fell and does when it stands up: neither event runs between.
      expect(events).toEqual(["Stopped"]);
      tick(60, RIGHT);
      expect(motor().getVariable("speed")).toBeCloseTo(500, 0);
      expect(actor.transform.position.x - stood).toBeGreaterThan(400);
      call("jumpMovement");
      tick(5);
      expect(actor.transform.position.y).toBeGreaterThan(STANDING + 20);
    } finally { runtime.stop(); }
  });

  it("starts the limp body where the actor is, however late the drawn pose arrives", async () => {
    const { runtime, actor, tick, enable, capture, backend } = await play();
    try {
      tick(60, RIGHT);
      enable(true);
      tick(6, RIGHT);
      const { x } = actor.transform.position;
      capture(0, 50);
      expect(actor.transform.position.x).toBeCloseTo(x, 3);
      expect(backend().sphereOverlap({ x, y: STANDING, z: 0 }, 5).actorIds).toContain("hero");
      tick(90);
      const lying = actor.transform.position.x;
      enable(false);
      // The actor stayed with its body, so standing up moves neither it nor a camera on it sideways.
      expect(actor.transform.position.x).toBeCloseTo(lying, 1);
    } finally { runtime.stop(); }
  });

  it("stands on the ground when the root bone is at the feet, neither sunk in nor dropping", async () => {
    const { runtime, actor, events, tick, enable, capture } = await play();
    try {
      tick(30);
      events.length = 0;
      enable(true);
      capture(-84);
      tick(120);
      expect(Math.abs(actor.transform.position.y - STANDING)).toBeGreaterThan(0.5);
      enable(false);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
      tick(10);
      expect(events).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("falls on from the air when it is let go there, and lands", async () => {
    const { runtime, actor, events, motor, tick, enable, goLimp } = await play([FLOOR], [], [0, 1000, 0]);
    try {
      goLimp();
      tick(20);
      const height = actor.transform.position.y;
      expect(height).toBeGreaterThan(500);
      enable(false);
      expect(actor.transform.position.y).toBeCloseTo(height, 0);
      expect(motor().getVariable("velocity")).toEqual({ x: 0, y: 0, z: 0 });
      tick(120);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
      expect(events).toContain("Landed");
    } finally { runtime.stop(); }
  });

  it("stands beside a wall its body lies against, on the side it lies", async () => {
    // The wall's face is at x 100; the body is pushed against it.
    const { runtime, actor, call, tick, enable, goLimp, backend } = await play([FLOOR, block("wall", [110, 200, 0], [10, 200, 500])], [], [50, STANDING, 0]);
    try {
      tick(5);
      goLimp();
      for (let i = 0; i < 120; i++) {
        if (i % 10 === 0) call("addImpulse", { impulse: { x: 6000, y: 0, z: 0 }, strength: 1 }, "ragdoll");
        tick(1);
      }
      expect(actor.transform.position.x).toBeGreaterThan(65);
      enable(false);
      expect(actor.transform.position.x).toBeLessThanOrEqual(60);
      expect(actor.transform.position.x).toBeGreaterThan(-60);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 0);
      const at = { position: { ...actor.transform.position }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
      expect(backend().shapeSweep({ kind: "capsule", radius: 40, halfHeight: 50 }, at, at, { ignoreActorIds: ["hero"], includeTriggers: false }).hit).toBe(false);
      const stood = { ...actor.transform.position };
      tick(10);
      expect(actor.transform.position.x).toBeCloseTo(stood.x, 1);
      expect(actor.transform.position.y).toBeCloseTo(stood.y, 0);
    } finally { runtime.stop(); }
  });

  it("stands on a slope without sinking in or dropping", async () => {
    const { runtime, actor, motor, tick, enable, goLimp } = await play([block("slope", [0, 0, 0], [2000, 50, 2000], 25)], [], [0, 170, 0]);
    try {
      goLimp();
      tick(60);
      enable(false);
      const { x, y } = actor.transform.position;
      tick(1);
      expect(Math.abs(actor.transform.position.y - y)).toBeLessThan(2);
      tick(10);
      expect(motor().getVariable("isGrounded")).toBe(true);
      expect(actor.transform.position.x).toBeCloseTo(x, 0);
    } finally { runtime.stop(); }
  });

  it("gives a dynamic Rigid Body back at rest, standing on its own Collider", async () => {
    const { runtime, actor, motor, tick, enable, goLimp, backend } = await play([FLOOR], [
      { id: "rigid", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 60 } },
      { id: "shape", classId: "ColliderComponent", properties: { shape: { kind: "capsule", radius: 30, halfHeight: 50 }, friction: 0 },
        transform: { position: [0, 80, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
    ], [0, 1, 0]);
    // The captured root is at the feet too, and lies its bone's radius above the floor.
    try {
      tick(60, RIGHT);
      expect(motor().getVariable("speed")).toBeGreaterThan(450);
      goLimp();
      expect(backend().getBodyTransform("body:hero")).toBeNull();
      tick(180, RIGHT);
      enable(false);
      // Its origin is at its feet.
      expect(actor.transform.position.y).toBeCloseTo(1, 0);
      expect(backend().getBodyVelocity("body:hero")!.linear.x).toBeCloseTo(0, 3);
      tick(60);
      expect(Math.abs(actor.transform.position.y)).toBeLessThan(2);
      tick(60, RIGHT);
      expect(motor().getVariable("speed")).toBeGreaterThan(450);
    } finally { runtime.stop(); }
  });

  it("stands on the ledge its body lies on, at the very edge, and falls from beyond it", async () => {
    // The ledge ends at x 0, 300 above the floor.
    const { runtime, actor, motor, tick, enable, goLimp } = await play([FLOOR, block("ledge", [-500, 150, 0], [500, 150, 500])], [], [-5, 300 + STANDING, 0]);
    try {
      goLimp();
      tick(10);
      enable(false);
      const { x } = actor.transform.position;
      expect(x).toBeLessThan(0);
      expect(actor.transform.position.y).toBeCloseTo(300 + STANDING, 1);
      tick(30);
      expect(actor.transform.position.x).toBeCloseTo(x, 0);
      expect(motor().getVariable("isGrounded")).toBe(true);

      goLimp();
      runtime.invokeScriptEvent("Hero", "call", actor, { on: "ragdoll", name: "addImpulse", values: { impulse: { x: 24000, y: 0, z: 0 }, strength: 1 } });
      tick(30);
      expect(actor.transform.position.x).toBeGreaterThan(45);
      enable(false);
      tick(90);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
    } finally { runtime.stop(); }
  });

  it("stands at rest when its body is let go while it flies, and nothing throws it", async () => {
    const { runtime, actor, motor, tick, call, enable, goLimp } = await play();
    try {
      tick(5);
      goLimp();
      // 60 kg at 2000 cm/s along the ground, and a spin from the friction there.
      call("addImpulse", { impulse: { x: 120000, y: 0, z: 0 }, strength: 1 }, "ragdoll");
      tick(12);
      const before = actor.transform.position.x;
      tick(1);
      expect(actor.transform.position.x - before).toBeGreaterThan(10);
      enable(false);
      const { x } = actor.transform.position;
      expect(motor().getVariable("velocity")).toEqual({ x: 0, y: 0, z: 0 });
      let highest = -Infinity;
      for (let i = 0; i < 60; i++) { tick(1); highest = Math.max(highest, actor.transform.position.y); }
      expect(actor.transform.position.x).toBeCloseTo(x, 0);
      expect(highest).toBeLessThan(STANDING + 0.5);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
    } finally { runtime.stop(); }
  });

  it("stands on a platform that moves, up and along", async () => {
    const platform = createActor("platform", "Platform", {
      classId: "Platform", transform: { position: [0, 90, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [
        { id: "platform-body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
        { id: "platform-collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 300, y: 10, z: 300 } } } },
      ],
    });
    const { runtime, actor, motor, tick, enable, goLimp } = await play([FLOOR, platform], [], [0, 100 + STANDING, 0]);
    try {
      const lift = runtime.getWorld().findActor("platform")!;
      const ride = (count: number) => { for (let i = 0; i < count; i++) { runtime.invokeScriptEvent("Platform", "move", lift); tick(1); } };
      ride(10);
      goLimp();
      ride(60);
      enable(false);
      const feet = () => actor.transform.position.y - STANDING - (lift.transform.position.y + 10);
      expect(Math.abs(feet())).toBeLessThan(3);
      ride(30);
      expect(motor().getVariable("isGrounded")).toBe(true);
      expect(Math.abs(feet())).toBeLessThan(3);
    } finally { runtime.stop(); }
  });

  it("stays limp while a script turns the actor every tick, and stands up with the last facing", async () => {
    const { runtime, actor, ragdoll, tick, enable, goLimp } = await play();
    try {
      goLimp();
      for (let i = 0; i < 120; i++) { runtime.invokeScriptEvent("Hero", "face", actor, { yaw: i }); tick(1); }
      expect(ragdoll().getVariable("status")).toBe("active");
      expect(actor.transform.position.y).toBeLessThan(40);
      enable(false);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);
      expect((2 * Math.atan2(actor.transform.rotation.y, actor.transform.rotation.w) * 180) / Math.PI).toBeCloseTo(119, 3);
    } finally { runtime.stop(); }
  });

  it.each([[true], [false]])("leaves a limp actor alone when its clip has root motion, and moves it again after (Movement: %s)", async (motor) => {
    const { runtime, actor, enable, goLimp } = await play([FLOOR],
      [{ id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid: "travel" } }], [0, STANDING, 0], motor, 1 / 120);
    const step = (count: number) => { for (let i = 0; i < count; i++) runtime.tick(); };
    const turned = () => { const { x, y, z, w } = actor.transform.rotation; return [x, y, z, w].map((value) => value.toFixed(4)).join(); };
    const travelled = (from: { x: number; z: number }) => Math.hypot(actor.transform.position.x - from.x, actor.transform.position.z - from.z);
    try {
      step(10);
      let from = { ...actor.transform.position }, facing = turned();
      step(60);
      expect(travelled(from)).toBeGreaterThan(30);
      expect(turned()).not.toBe(facing);
      goLimp();
      // The body falls with the speed it had and comes to rest.
      step(480);
      from = { ...actor.transform.position };
      facing = turned();
      // Every frame, those between two physics steps too, which show what the clip would have written.
      let furthest = 0;
      const facings = new Set<string>();
      for (let i = 0; i < 60; i++) { step(1); furthest = Math.max(furthest, travelled(from)); facings.add(turned()); }
      expect(furthest).toBeLessThan(0.5);
      expect([...facings]).toEqual([facing]);
      enable(false);
      from = { ...actor.transform.position };
      step(60);
      expect(travelled(from)).toBeGreaterThan(30);
    } finally { runtime.stop(); }
  });

  it("stands where a script puts a limp actor, and keeps moving an actor whose Ragdoll failed", async () => {
    const { runtime, actor, motor, ragdoll, tick, enable, goLimp, backend } = await play();
    try {
      goLimp();
      tick(60);
      // As Set Actor Location: the ragdoll ends there and starts again from a pose captured at the new place.
      runtime.invokeScriptEvent("Hero", "place", actor, { location: { x: 1000, y: STANDING, z: 0 } });
      enable(false);
      tick(5);
      expect(actor.transform.position.x).toBeCloseTo(1000, 1);
      expect(actor.transform.position.y).toBeCloseTo(STANDING, 1);

      enable(true);
      actor.transform.scale.x = -1;
      tick(2, RIGHT);
      expect(ragdoll().getVariable("status")).toBe("failed");
      actor.transform.scale.x = 1;
      expect(backend().getBodyTransform("body:hero")).not.toBeNull();
      tick(30, RIGHT);
      expect(motor().getVariable("speed")).toBeCloseTo(500, 0);
    } finally { runtime.stop(); }
  });
});

describe("Set Actor Enable Collision on an actor whose Ragdoll is active", () => {
  /** Ticks on for two seconds and tells how high the root bone lies, and how far the furthest bone is from it. */
  const lie = ({ runtime, actor, backend, tick }: Awaited<ReturnType<typeof play>>) => {
    tick(120);
    const bones = [0, 1, 2].map((bone) => backend().getBodyTransform(`${(runtime as unknown as { ragdolls: { states: Map<unknown, { requestId: string }> } }).ragdolls.states.get(actor)!.requestId}:bone:${bone}`)!.position);
    return { height: bones[0]!.y, reach: Math.max(...bones.map((bone) => Math.hypot(bone.x - bones[0]!.x, bone.y - bones[0]!.y, bone.z - bones[0]!.z))) };
  };

  it.each(["before it goes limp", "while it is limp"])("lets the body fall through the floor when the collision is turned off %s, its bones still joined, and traces pass through it", async (when) => {
    const game = await play([FLOOR], [], [0, STANDING, 0], false);
    const { runtime, actor, goLimp } = game;
    const collide = (enabled: boolean) => runtime.invokeScriptEvent("Hero", "collide", actor, { enabled });
    try {
      if (when === "before it goes limp") collide(false);
      goLimp();
      if (when !== "before it goes limp") {
        expect(lie(game).height).toBeGreaterThan(-5);
        collide(false);
      }
      const { height, reach } = lie(game);
      expect(height).toBeLessThan(-500);
      expect(reach).toBeLessThan(105);
      const { x, y, z } = actor.transform.position;
      expect(runtime.getPhysicsSync()!.sphereOverlap({ x, y, z }, 200).actorIds).not.toContain("hero");
    } finally { runtime.stop(); }
  });

  it("lands the body when the collision is turned on again in the air", async () => {
    const game = await play([FLOOR], [], [0, 600, 0], false);
    const collide = (enabled: boolean) => game.runtime.invokeScriptEvent("Hero", "collide", game.actor, { enabled });
    try {
      collide(false);
      game.goLimp();
      game.tick(10);
      const before = game.actor.transform.position.y;
      collide(true);
      game.tick(1);
      // It goes on at the speed it has.
      expect(before - game.actor.transform.position.y).toBeGreaterThan(1.5);
      expect(lie(game).height).toBeGreaterThan(-5);
    } finally { game.runtime.stop(); }
  });
});
