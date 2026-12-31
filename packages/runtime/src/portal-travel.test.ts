import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor, createDefaultSceneSettings, eulerDegreesToQuaternion, parsePortalProperties, quatRotateVector, UNITS_PER_METRE,
  type SerializedActor, type SerializedComponent, type Vec3,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeComposition } from "./runtime-composition";
import type { CompiledScript } from "./script-host";

/** Actors going through linked Portals in a Play session, on the native 3D physics. */
const M = UNITS_PER_METRE;
type Triple = [number, number, number];
type TravelCommand = Extract<CommandMessage, { type: "portalTravel" }>;
type TravelersCommand = Extract<CommandMessage, { type: "portalTravelers" }>;

const part = (id: string, classId: string, properties: Record<string, unknown>, position: Triple = [0, 0, 0]): SerializedComponent =>
  ({ id, classId, properties, transform: { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }) as SerializedComponent;
const at = (position: Triple, turn: Triple = [0, 0, 0]) => ({ position, rotation: eulerDegreesToQuaternion(turn), scale: [1, 1, 1] as Triple });

function floor(id: string, x: number): SerializedActor {
  return createActor(id, id, { transform: at([x, -0.5 * M, 0]), components: [
    part(`${id}-body`, "RigidBodyComponent", { motionType: "static" }),
    part(`${id}-collider`, "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 9 * M, y: 0.5 * M, z: 40 * M } } }),
  ] });
}
/** A 2 × 3 m opening standing on the floor, its front toward -Z turned by `turn` (pitch, yaw, roll). */
function portal(id: string, position: Triple, link: string | null, turn: Triple = [0, 0, 0], properties: Record<string, unknown> = {}): SerializedActor {
  return createActor(id, id, { transform: at(position, turn), components: [part("opening", "PortalComponent", {
    ...parsePortalProperties({ width: 2 * M, height: 3 * M, linkTo: link ? { $sceneValue: "reference", actorId: link, componentId: "opening" } : null, ...properties }),
  })] });
}

/** 1 leads to 2, 2 to 3 and 3 back to 2: rooms 20 m apart, every front facing -Z. */
const chain = (): SerializedActor[] => [
  floor("room-1", 0), floor("room-2", 20 * M), floor("room-3", 40 * M),
  portal("one", [0, 1.5 * M, 0], "two"), portal("two", [20 * M, 1.5 * M, 0], "three"), portal("three", [40 * M, 1.5 * M, 0], "two"),
];

const script = (classId: string, source: string, events: string[]): CompiledScript => ({
  assetGuid: `${classId}-asset`, classId, parentClassId: "Actor", anchors: [], source,
  entryPoints: events.map((event) => ({ name: event, event, isAsync: false })),
}) as CompiledScript;

const MOTOR = `const motor = ctx.self.components.find((c) => c.classId === "MovementComponent");`;
/** Walks the way it faces, and writes down what it hears of portals. */
const WALKER = script("Walker", `
  export function onTick(ctx) { ${MOTOR}
    const [x, y, z, w] = [ctx.self.transform.rotation.x, ctx.self.transform.rotation.y, ctx.self.transform.rotation.z, ctx.self.transform.rotation.w];
    const input = globalThis.__travel.input ?? { x: 2 * (x * z + w * y), y: 0, z: 1 - 2 * (x * x + y * y) };
    ctx.callComponentFunction(motor, "setMovementInput", { direction: input });
  }
  export function onPortalTraveled(ctx) { const args = ctx.args;
    globalThis.__travel.heard.push([args.portal.owner.guid, args.exitPortal.owner.guid, args.yawChange]);
  }`, ["onTick", "onPortalTraveled"]);

type Session = {
  runtime: ReturnType<typeof createInProcessRuntime>;
  commands: CommandMessage[];
  heard: [string, string, number][];
  actor(id: string): Actor;
  /** Ticks until `done` or `ticks` are up; where `id` was after each. */
  run(ticks: number, id: string, done?: (actor: Actor) => boolean): Vec3[];
};

async function play(actors: SerializedActor[], options: { scripts?: CompiledScript[]; gravity?: Triple; input?: Vec3 } = {}, check: (session: Session) => void | Promise<void>): Promise<void> {
  const travel = { heard: [] as Session["heard"], input: options.input };
  (globalThis as { __travel?: unknown }).__travel = travel;
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: "3d", dt: 1 / 60, onCommand: (command) => commands.push(command),
    playScene: { name: "Portals", viewportMode: "3d", folders: [], settings: { ...createDefaultSceneSettings(), gravity: options.gravity ?? [0, -9.81 * M, 0] }, actors },
  });
  await runtime.loadScripts(options.scripts ?? [WALKER]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  const actor = (id: string) => runtime.getWorld().findActor(id)!;
  try {
    await check({
      runtime, commands, heard: travel.heard, actor,
      run: (ticks, id, done) => {
        const track: Vec3[] = [];
        for (let tick = 0; tick < ticks; tick++) {
          runtime.tick();
          track.push({ ...actor(id).transform.position });
          if (done?.(actor(id))) break;
        }
        return track;
      },
    });
  } finally { runtime.stop(); }
}

/** The driver's own view of itself: its physics worlds and render slots. */
const composition = (runtime: Session["runtime"]) => runtime as unknown as RuntimeComposition;
const STAND = 0.92 * M;
const walker = (position: Triple, turn: Triple = [0, 0, 0], components: SerializedComponent[] = []): SerializedActor =>
  createActor("walker", "walker", { classId: "Walker", transform: at(position, turn), components: [part("motor", "MovementComponent", {}), ...components] });
const travels = (commands: readonly CommandMessage[]) => commands.filter((command): command is TravelCommand => command.type === "portalTravel");
const forward = (actor: Actor) => quatRotateVector(actor.transform.rotation, { x: 0, y: 0, z: 1 });

describe("walking through Portals", () => {
  it("follows each portal's own link, keeping pace, height and heading in the frame it goes through", async () => {
    await play([...chain(), walker([0.3 * M, STAND, -3 * M])], {}, ({ run, heard, commands, actor }) => {
      const track = run(120, "walker", () => heard.length > 0);
      expect(heard[0]!.slice(0, 2)).toEqual(["one", "two"]);
      expect(Math.abs(heard[0]![2])).toBeCloseTo(180, 3);
      const before = track.at(-2)!, after = track.at(-1)!;
      // In at 30 cm to the right of 1's middle, out as far to the walker's right of 2's, going the other way.
      expect(after.x).toBeCloseTo(19.7 * M, 0);
      expect(after.y).toBeCloseTo(before.y, 1);
      // The step across is as long as the others: 500 cm/s for 1/60 s.
      expect(-after.z - before.z).toBeCloseTo(500 / 60, 1);
      expect(forward(actor("walker")).z).toBeCloseTo(-1, 5);
      const next = run(10, "walker");
      expect(next[0]!.z - after.z).toBeCloseTo(-500 / 60, 1);
      expect(travels(commands)).toEqual([expect.objectContaining({ into: "one/opening", out: "two/opening" })]);
    });
  });

  it("goes on through 2 to 3, not back to 1, and from 3 to 2", async () => {
    await play([...chain(), walker([20 * M, STAND, -2 * M])], {}, ({ run, heard }) => {
      run(200, "walker", () => heard.length >= 1);
      expect(heard.map((entry) => entry.slice(0, 2))).toEqual([["two", "three"]]);
    });
    await play([...chain(), walker([40 * M, STAND, -2 * M])], {}, ({ run, heard }) => {
      run(200, "walker", () => heard.length >= 1);
      expect(heard.map((entry) => entry.slice(0, 2))).toEqual([["three", "two"]]);
    });
  });

  it("stays on the ground and keeps moving, with no landing or stop on the way", async () => {
    const listening = { ...WALKER, source: `${WALKER.source}
      export function other(ctx) { globalThis.__travel.heard.push(["moved", "", 0]); }`,
    entryPoints: [...WALKER.entryPoints, ...["onMovementLanded", "onMovementLeftGround", "onMovementStopped"].map((event) => ({ name: "other", event, isAsync: false, componentId: "motor" }))] } as CompiledScript;
    await play([...chain(), walker([0, STAND, -3 * M])], { scripts: [listening] }, ({ run, heard }) => {
      run(15, "walker");
      heard.length = 0;
      run(60, "walker");
      expect(heard.map(([event]) => event)).toEqual(["one"]);
    });
  });

  it("turns steering in world space with the walker: Input Yaw and the input it holds", async () => {
    // 2 faces +X: whoever goes +Z into 1 comes out going +X, a quarter turn to the right.
    await play([floor("a", 0), floor("b", 20 * M), portal("one", [0, 1.5 * M, 0], "two"), portal("two", [20 * M, 1.5 * M, 0], null, [0, -90, 0]), walker([0, STAND, -2 * M])],
      { scripts: [script("Walker", `
        let set = false;
        export function onTick(ctx) { ${MOTOR}
          if (!set) ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: 0, y: 0, z: 1 } });
          set = true;
        }
        export function onPortalTraveled(ctx) { const args = ctx.args; globalThis.__travel.heard.push([args.portal.owner.guid, args.exitPortal.owner.guid, args.yawChange]); }`, ["onTick", "onPortalTraveled"])] },
      ({ run, heard, actor }) => {
        run(120, "walker", () => heard.length > 0);
        expect(heard[0]![2]).toBeCloseTo(90, 3);
        const motor = actor("walker").components.find((component) => component.classId === "MovementComponent")!;
        expect(motor.getVariable("inputYaw")).toBeCloseTo(90, 3);
        const track = run(12, "walker");
        expect((track.at(-1)!.x - track[0]!.x) / 11).toBeCloseTo(500 / 60, 1);
        expect(track.at(-1)!.z).toBeCloseTo(track[0]!.z, 1);
      });
  });

  it("walks into a portal on a solid wall and out of one, stopped only beside it", async () => {
    const solid = (id: string, position: Triple, x: number): SerializedActor => createActor(id, id, { transform: at(position), components: [
      part(`${id}-body`, "RigidBodyComponent", { motionType: "static" }),
      part(`${id}-collider`, "ColliderComponent", { shape: { kind: "box", halfExtents: { x, y: 2 * M, z: 0.5 * M } } }),
    ] });
    // Each portal hangs flush on a wall a metre thick; the second leads nowhere.
    const scene = [
      floor("a", 0), floor("b", 20 * M), solid("wall-a", [0, 2 * M, 0.5 * M], 6 * M), solid("wall-b", [20 * M, 2 * M, 0.5 * M], 6 * M),
      portal("one", [0, 1.5 * M, 0], "two"), portal("two", [20 * M, 1.5 * M, 0], null),
    ];
    await play([...scene, walker([0, STAND, -3 * M])], {}, ({ run, heard }) => {
      const track = run(80, "walker", () => heard.length > 0), out = run(40, "walker");
      expect(heard).toHaveLength(1);
      // At a walking pace up to the opening and away from the other, without a jump out of the wall.
      expect(track.at(-2)!.z - track.at(-3)!.z).toBeCloseTo(500 / 60, 1);
      for (let index = 1; index < out.length; index++) expect(out[index - 1]!.z - out[index]!.z).toBeCloseTo(500 / 60, 1);
      expect(out.at(-1)!.y).toBeCloseTo(track.at(-2)!.y, 1);
    });
    await play([...scene, walker([2 * M, STAND, -3 * M])], {}, ({ run, heard }) => {
      expect(run(80, "walker").at(-1)!.z).toBeLessThan(-0.35 * M);
      expect(heard).toEqual([]);
    });
    // One nothing goes into stays a wall.
    await play([...scene, walker([20 * M, STAND, -3 * M])], {}, ({ run, heard }) => {
      expect(run(80, "walker").at(-1)!.z).toBeLessThan(-0.35 * M);
      expect(heard).toEqual([]);
    });
  });

  it("does not go through from behind, beside, or a portal that is closed, a window or leads nowhere", async () => {
    const closed: [string, SerializedActor[]][] = [
      ["from behind", [portal("one", [0, 1.5 * M, 0], "two", [0, 180, 0])]],
      ["beside", [portal("one", [1.5 * M, 1.5 * M, 0], "two")]],
      ["disabled", [portal("one", [0, 1.5 * M, 0], "two", [0, 0, 0], { enabled: false })]],
      ["a window", [portal("one", [0, 1.5 * M, 0], "two", [0, 0, 0], { teleportEnabled: false })]],
      ["unlinked", [portal("one", [0, 1.5 * M, 0], null)]],
    ];
    for (const [name, portals] of closed) {
      await play([floor("a", 0), floor("b", 20 * M), ...portals, portal("two", [20 * M, 1.5 * M, 0], "one"), walker([0, STAND, -M])], {}, ({ run, heard }) => {
        expect(run(40, "walker").at(-1)!.z, name).toBeGreaterThan(M);
        expect(heard, name).toEqual([]);
      });
    }
  });
});

describe("a Spring Arm behind a walker", () => {
  it("probes through the portal its camera looks through, up to what stands on the other side", async () => {
    const block = createActor("block", "block", { transform: at([0, 1.5 * M, -3 * M]), components: [
      part("block-body", "RigidBodyComponent", { motionType: "static" }),
      part("block-collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: M, y: M, z: 0.5 * M } } }),
    ] });
    const wall = createActor("wall", "wall", { transform: at([20 * M, 2 * M, 0.5 * M]), components: [
      part("wall-body", "RigidBodyComponent", { motionType: "static" }),
      part("wall-collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 6 * M, y: 2 * M, z: 0.5 * M } } }),
    ] });
    const arm = part("arm", "SpringArmComponent", { armLength: 4 * M, cameraProbe: true, probeSize: 0.15 * M, probeReturnSpeed: 0 });
    await play([...chain(), wall, block, walker([0.2 * M, STAND, -0.5 * M], [0, 0, 0], [arm])], {}, ({ run, heard, commands, actor }) => {
      run(60, "walker", () => heard.length > 0);
      run(6, "walker");
      const length = commands.filter((command) => command.type === "springArmProbe").at(-1)!.arms[0]!.length!;
      // Out of 2, the camera is behind it: before 1 again, on the way back to the block whose near face is at z = -2.5 m.
      const past = -actor("walker").transform.position.z;
      expect(length).toBeCloseTo(past + 2.5 * M - 0.15 * M, 0);
    });
  });

  it.each([["straight", 0], ["at an angle", 35]] as const)("keeps its length %s into a portal on a solid wall and out of another", async (_way, yaw) => {
    const wall = (id: string, x: number) => createActor(id, id, { transform: at([x, 2 * M, 0.51 * M]), components: [
      part(`${id}-body`, "RigidBodyComponent", { motionType: "static" }),
      part(`${id}-collider`, "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 6 * M, y: 2 * M, z: 0.5 * M } } }),
    ] });
    // Its pivot stands ahead of the walker: past the plane, in the wall, before the walker is.
    const arm = { ...part("arm", "SpringArmComponent", { armLength: 3 * M, cameraProbe: true, probeSize: 0.2 * M, probeReturnSpeed: 0 }), transform: at([0, 0.7 * M, 0.3 * M], [20, 0, 0]) };
    const start: Triple = [-Math.tan(yaw * Math.PI / 180) * 2 * M, STAND, -2 * M];
    await play([...chain(), wall("wall-1", 0), wall("wall-2", 20 * M), walker(start, [0, yaw, 0], [arm])], {}, ({ run, heard, commands }) => {
      run(100, "walker", () => heard.length > 0);
      expect(heard).toHaveLength(1);
      run(30, "walker");
      const lengths = commands.flatMap((command) => command.type === "springArmProbe" ? command.arms.map(({ length }) => length!) : []);
      expect(Math.min(...lengths)).toBeGreaterThan(3 * M - 0.5);
    });
  });
});

describe("what else goes through", () => {
  it("carries a body's velocity and spin, turned as it is", async () => {
    // Out of a floor: 2 lies face up, so what flies into 1 leaves upward.
    const crate = createActor("crate", "crate", { transform: at([0, 1.5 * M, -M]), components: [
      part("body", "RigidBodyComponent", { motionType: "dynamic", mass: 1, linearDamping: 0, angularDamping: 0 }),
      part("collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 20, y: 20, z: 20 } } }),
    ] });
    await play([portal("one", [0, 1.5 * M, 0], "two"), portal("two", [20 * M, 0, 0], null, [90, 0, 0]), crate], { scripts: [], gravity: [0, 0, 0] }, ({ runtime, run, commands, actor }) => {
      run(2, "crate");
      const physics = composition(runtime).physics.forActor(actor("crate"))!;
      physics.setActorLinearVelocity("crate", { x: 0, y: 0, z: 600 });
      physics.setActorAngularVelocity("crate", { x: 0, y: 0, z: 2 });
      run(60, "crate", () => travels(commands).length > 0);
      const { linear, angular } = physics.actorBodyVelocity("crate")!;
      expect(linear.y).toBeCloseTo(600, 0);
      expect(Math.hypot(linear.x, linear.z)).toBeLessThan(1);
      expect(angular.y).toBeCloseTo(2, 2);
      const track = run(6, "crate");
      expect(track.at(-1)!.y - track[0]!.y).toBeCloseTo(50, 0);
      expect(track.at(-1)!.x).toBeCloseTo(20 * M, 0);
    });
  });

  it("takes along what is attached, and tells the renderer of all of it", async () => {
    const hat = createActor("hat", "hat", { parentId: "walker", transform: at([0, M, 0]) });
    await play([...chain(), walker([0, STAND, -2 * M]), hat], {}, ({ runtime, run, heard, commands, actor }) => {
      run(100, "walker", () => heard.length > 0);
      const [travel] = travels(commands);
      expect(travel!.slots).toEqual(["walker", "hat"].map((id) => composition(runtime).actorSlot(actor(id))));
      const near = commands.filter((command): command is TravelersCommand => command.type === "portalTravelers");
      expect(near.at(-1)!.view).toBeNull();
      expect(near.at(-1)!.travelers).toEqual([{ slotId: travel!.slotId, middle: [0, 0, 0], slots: travel!.slots, near: true }]);
    });
  });

  it("follows an actor a script moves by its location, and not one it teleports", async () => {
    const mover = (move: string) => script("Mover", `export function onTick(ctx) { ${move} }`, ["onTick"]);
    const actor = createActor("mover", "mover", { classId: "Mover", transform: at([0, 1.5 * M, -30]) });
    await play([...chain(), actor], { scripts: [mover(`const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y, z: p.z + (p.x < 1000 ? 10 : -10) });`)] }, ({ run }) => {
      expect(run(8, "mover").at(-1)!.x).toBeCloseTo(20 * M, 3);
    });
    await play([...chain(), actor], { scripts: [mover(`const p = ctx.self.transform.position; ctx.teleportActor(ctx.self, { x: p.x, y: p.y, z: p.z + 10 }, { pitch: 0, yaw: 0, roll: 0 }, false);`)] }, ({ run }) => {
      const end = run(8, "mover").at(-1)!;
      expect(end.x).toBeCloseTo(0, 3);
      expect(end.z).toBeGreaterThan(0);
    });
  });

  it("follows an actor's first movement from where it stood, and no placing of one", async () => {
    // A shot crosses the opening in its first step, 83 cm on.
    const shot = [part("shell", "RigidBodyComponent", { motionType: "dynamic", mass: 1 }), part("ball", "ColliderComponent", { shape: { kind: "sphere", radius: 5 } })];
    const FIRE = "ctx.setPhysicsVelocity(ctx.self, false, { x: 0, y: 0, z: 5000 }, false);";
    const once = (classId: string, body: string) => script(classId, `let done = false;
      export function onTick(ctx) { if (!done) { done = true; ${body} } }`, ["onTick"]);
    const crossed = async (z: number, body: string, components: SerializedComponent[] = []) => {
      let through = false;
      await play([...chain(), createActor("mover", "mover", { classId: "Mover", transform: at([0, 1.5 * M, z]), components })],
        { scripts: [once("Mover", body)], gravity: [0, 0, 0] }, ({ run, commands }) => { run(4, "mover"); through = travels(commands).length === 1; });
      return through;
    };
    expect(await crossed(-50, FIRE, shot)).toBe(true);
    const walk = script("Mover", `let tick = 0;
      export function onTick(ctx) { if (++tick === 3) ctx.setActorLocation(ctx.self, { x: 0, y: ${1.5 * M}, z: 30 }); }`, ["onTick"]);
    await play([...chain(), createActor("mover", "mover", { classId: "Mover", transform: at([0, 1.5 * M, -30]) })], { scripts: [walk] }, ({ run, commands }) => {
      run(4, "mover");
      expect(travels(commands)).toHaveLength(1);
    });
    // One script spawns a body, puts it behind the opening or before it and fires: only the shot is a way.
    const spawned = (z: number, speed: number) => script("Gun", `let tick = 0;
      export function onTick(ctx) {
        if (++tick !== 3) return;
        const shell = ctx.spawnActor("Shell");
        ctx.setActorLocation(shell, { x: 0, y: ${1.5 * M}, z: -300 });
        ctx.setActorLocation(shell, { x: 0, y: ${1.5 * M}, z: ${z} });
        ctx.setPhysicsVelocity(shell, false, { x: 0, y: 0, z: ${speed} }, false);
      }`, ["onTick"]);
    const shell = { ...script("Shell", "", []), components: shot } as unknown as CompiledScript;
    for (const [z, speed, ways] of [[-50, 5000, 1], [50, 5000, 0]] as const) {
      await play([...chain(), createActor("gun", "gun", { classId: "Gun", transform: at([0, 0, -900]) })], { scripts: [shell, spawned(z, speed)], gravity: [0, 0, 0] }, ({ run, commands }) => {
        run(8, "gun");
        expect(travels(commands), `spawned at ${z}`).toHaveLength(ways);
      });
    }
  });

  it("goes on out of the other portal with its tweens of location, rotation and transform", async () => {
    // 2 faces +X, so going +Z into 1 is going +X out of it, a quarter turn to the right. 1 is crossed halfway.
    const way = [portal("one", [0, 1.5 * M, 0], "two"), portal("two", [20 * M, 1.5 * M, 0], null, [0, -90, 0])];
    const ends = async (tweens: string) => {
      let end: { position: Vec3; forward: Vec3 } | undefined;
      await play([...way, createActor("mover", "mover", { classId: "Mover", transform: at([0, 1.5 * M, -100]) })], { gravity: [0, 0, 0], scripts: [script("Mover", `let done = false;
        export function onTick(ctx) { if (done) return; done = true; ${tweens} }`, ["onTick"])] }, ({ run, actor, commands }) => {
        const track = run(40, "mover");
        expect(travels(commands), tweens).toHaveLength(1);
        // It never shows behind the portal it went into.
        expect(track.filter(({ x, z }) => x < 10 * M && z > 0), tweens).toEqual([]);
        end = { position: { ...actor("mover").transform.position }, forward: forward(actor("mover")) };
      });
      return end!;
    };
    const near = (value: Vec3, [x, y, z]: Triple) => { expect(value.x).toBeCloseTo(x, 3); expect(value.y).toBeCloseTo(y, 3); expect(value.z).toBeCloseTo(z, 3); };
    const FROM = `{ x: 0, y: ${1.5 * M}, z: -100 }`, TO = `{ x: 0, y: ${1.5 * M}, z: 100 }`;
    // Turned half a turn by its own tween, on top of the portal's quarter.
    const both = await ends(`ctx.tweenProperty(ctx.self, "actor.position", "vec3", ${FROM}, ${TO}, 0.5, "linear", "world");
      ctx.tweenProperty(ctx.self, "actor.rotation", "rotator", { pitch: 0, yaw: 0, roll: 0 }, { pitch: 0, yaw: 180, roll: 0 }, 0.5, "linear", "local");`);
    near(both.position, [21 * M, 1.5 * M, 0]);
    near(both.forward, [-1, 0, 0]);
    const whole = await ends(`const scale = { x: 1, y: 1, z: 1 }, rotation = { x: 0, y: 0, z: 0, w: 1 };
      ctx.tweenProperty(ctx.self, "actor.transform", "transform", { position: ${FROM}, rotation, scale }, { position: ${TO}, rotation, scale }, 0.5, "linear", "world");`);
    near(whole.position, [21 * M, 1.5 * M, 0]);
    near(whole.forward, [1, 0, 0]);
  });

  it("takes in who stands in the way of a portal that moves", async () => {
    const sweeper = script("Sweeper", `export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y, z: p.z - 10 }); }`, ["onTick"]);
    const moving = { ...portal("one", [0, 1.5 * M, M], "two"), classId: "Sweeper" };
    await play([floor("a", 0), floor("b", 20 * M), moving, portal("two", [20 * M, 1.5 * M, 0], null), walker([0, STAND, 0])],
      { scripts: [WALKER, sweeper], input: { x: 0, y: 0, z: 0 } }, ({ run, heard }) => {
        run(30, "walker", () => heard.length > 0);
        expect(heard[0]!.slice(0, 2)).toEqual(["one", "two"]);
      });
  });

  it("rights a character that comes out turned over, facing as its Yaw Change says", async () => {
    // Out of a wall: 1 lies face up in the floor, 2 stands.
    await play([portal("one", [0, 0, 0], "two", [90, 0, 0]), portal("two", [20 * M, 10 * M, 0], null), walker([0, 2 * M, 0])], { input: { x: 0, y: 0, z: 0 } }, ({ run, heard, actor }) => {
      run(120, "walker", () => heard.length > 0);
      const upOf = () => quatRotateVector(actor("walker").transform.rotation, { x: 0, y: 1, z: 0 });
      expect(Math.abs(upOf().y)).toBeLessThan(0.5);
      const track = run(45, "walker");
      expect(upOf().y).toBeCloseTo(1, 5);
      const { x, z } = forward(actor("walker"));
      expect(((Math.atan2(x, z) * 180 / Math.PI - heard[0]![2]) % 360 + 540) % 360 - 180).toBeCloseTo(0, 2);
      // It fell two metres (about 600 cm/s), and flies out of the wall as fast.
      expect((track[0]!.z - track[1]!.z) * 60).toBeGreaterThan(5 * M);
    });
  });
});

describe("a portal that leads to itself", () => {
  it("turns who walks in back out of the same opening, as often as they do", async () => {
    await play([floor("a", 0), portal("one", [0, 1.5 * M, 0], "one"), walker([0.4 * M, STAND, -2 * M])], {}, ({ run, heard, actor }) => {
      run(100, "walker", () => heard.length > 0);
      expect(heard).toEqual([["one", "one", expect.any(Number)]]);
      expect(Math.abs(heard[0]![2])).toBeCloseTo(180, 3);
      // In 40 cm to one side of its middle, out as far to the other, walking away from it.
      expect(actor("walker").transform.position.x).toBeCloseTo(-0.4 * M, 0);
      const track = run(30, "walker");
      expect(track.at(-1)!.z).toBeLessThan(-2 * M);
      expect(heard).toHaveLength(1);
    });
  });
});

describe("what scripts switch", () => {
  const openingOf = (actor: Actor) => actor.components.find((component) => component.classId === "PortalComponent")!;
  const call = (session: Session, id: string, name: string, args: Record<string, unknown> = {}) =>
    composition(session.runtime).scriptHost.createContext(session.actor(id), 1 / 60, 0).callComponentFunction(openingOf(session.actor(id)), name, args);

  it("closes and opens a portal, and its teleport apart", async () => {
    await play([...chain(), walker([0, STAND, -M])], { input: { x: 0, y: 0, z: 0 } }, (session) => {
      const { run, commands, actor } = session;
      run(3, "walker");
      const drawn = () => commands.filter((command) => command.type === "assignMesh").flatMap((command) => command.parts ?? [])
        .filter((part) => part.portal?.key === "one/opening").at(-1)!.portal!.properties;
      const leads = () => commands.filter((command) => command.type === "portalLinks").at(-1)!.links.find(([key]) => key === "one/opening");
      call(session, "one", "disablePortalTeleport");
      actor("one").transform.position.z = -2 * M;
      run(3, "walker");
      expect(actor("walker").transform.position.x).toBeCloseTo(0, 3);
      expect(leads()).toEqual(["one/opening", "two/opening"]);
      expect(openingOf(actor("one")).getVariable("teleportEnabled")).toBe(false);
      call(session, "one", "disablePortal");
      run(2, "walker");
      expect(drawn().enabled).toBe(false);
      // Where it leads is known while it is closed, and changes there: it opens on that, not on nothing or the old one.
      expect(leads()).toEqual(["one/opening", "two/opening"]);
      call(session, "one", "linkPortal", { linkTo: openingOf(actor("three")) });
      run(1, "walker");
      expect(leads()).toEqual(["one/opening", "three/opening"]);
      call(session, "one", "linkPortal", { linkTo: openingOf(actor("two")) });
      call(session, "one", "enablePortal");
      call(session, "one", "enablePortalTeleport");
      run(2, "walker");
      expect(drawn().enabled).toBe(true);
      expect(leads()).toEqual(["one/opening", "two/opening"]);
      // It sweeps back over the walker, back first: that takes no one in. Then front first.
      actor("one").transform.position.z = 0;
      run(2, "walker");
      expect(actor("walker").transform.position.x).toBeCloseTo(0, 3);
      actor("one").transform.position.z = -2 * M;
      run(2, "walker");
      expect(actor("walker").transform.position.x).toBeCloseTo(20 * M, 0);
    });
  });

  it("links a portal anew, to itself or to none, and refuses what is no live portal", async () => {
    await play([...chain(), createActor("plain", "plain", { components: [part("body", "ColliderComponent", {})] })], { scripts: [] }, (session) => {
      const { run, commands, actor, runtime } = session;
      run(2, "one");
      const leads = () => Object.fromEntries(commands.filter((command) => command.type === "portalLinks").at(-1)!.links);
      const link = (to: unknown) => { const result = call(session, "one", "linkPortal", { linkTo: to }); run(1, "one"); return result; };
      expect(link(openingOf(actor("three")))).toEqual({ success: true });
      expect(leads()["one/opening"]).toBe("three/opening");
      expect(link(openingOf(actor("one")))).toEqual({ success: true });
      expect(leads()["one/opening"]).toBe("one/opening");
      expect(link(actor("plain").components[0])).toEqual({ success: false });
      expect(link(actor("three"))).toEqual({ success: false });
      expect(leads()["one/opening"]).toBe("one/opening");
      expect(link(undefined)).toEqual({ success: true });
      expect(leads()["one/opening"]).toBeNull();
      const gone = openingOf(actor("three"));
      runtime.getWorld().destroyActor("three");
      run(1, "one");
      expect(link(gone)).toEqual({ success: false });
      expect(leads()["two/opening"]).toBeNull();
    });
  });
});

describe("what the renderer hears", () => {
  it("gets where each portal leads before the first tick, and again when a script links one anew", async () => {
    await play(chain(), { scripts: [] }, ({ run, commands, actor }) => {
      const links = () => commands.filter((command) => command.type === "portalLinks").map((command) => command.links);
      const [one, two, three] = ["one/opening", "two/opening", "three/opening"];
      // The renderer prepares what they show behind the loading screen.
      expect(links()).toEqual([[[one, two], [two, three], [three, two]]]);
      run(2, "one");
      expect(links()).toHaveLength(1);
      const opening = (id: string) => actor(id).components.find((component) => component.classId === "PortalComponent")!;
      opening("one").setVariable("linkTo", opening("three"));
      opening("two").setVariable("linkTo", null);
      run(2, "one");
      expect(links().slice(1)).toEqual([[[one, three], [two, null], [three, two]]]);
    });
  });
});

describe("a Kinematic body that a script moves through a Portal", () => {
  const door = createActor("door", "door", { classId: "Door", transform: at([0, 1.5 * M, -1 * M]), components: [
    part("body", "RigidBodyComponent", { motionType: "kinematic" }), part("shape", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 20, y: 20, z: 20 } } }),
  ] });
  const moves = (teleport: boolean) => [script("Door", `export function onTick(ctx) { ctx.addActorLocalOffset(ctx.self, { x: 0, y: 0, z: 300 * ctx.deltaSeconds }, ${teleport}); }`, ["onTick"])];

  it.each([30, 60, 90, 144])("comes out of the other one with its body, on its way as before, at %s frames a second", async (fps) => {
    await play([...chain(), door], { scripts: moves(false), gravity: [0, 0, 0] }, ({ runtime, actor, commands }) => {
      const backend = runtime.getPhysicsSync()!.getBackend(), poses: { shown: Vec3; body: Vec3 }[] = [];
      for (let frame = 0; frame < fps * 0.6; frame++) {
        runtime.frame(1 / fps);
        poses.push({ shown: { ...actor("door").transform.position }, body: backend.getBodyTransform("body:door")!.position });
      }
      expect(travels(commands)).toHaveLength(1);
      const across = poses.findIndex(({ shown }) => shown.x > 10 * M);
      expect(across).toBeGreaterThan(0);
      for (const { shown, body } of poses.slice(across)) {
        expect(shown.x).toBeCloseTo(20 * M, 1);
        // The body is at most one step behind, and never on its way between the rooms.
        expect(body.x).toBeCloseTo(20 * M, 1);
        expect(Math.abs(body.z - shown.z)).toBeLessThan(300 / 60 + 300 / fps + 0.1);
      }
      for (let i = across + 1; i < poses.length; i++) expect(poses[i]!.shown.z - poses[i - 1]!.shown.z).toBeCloseTo(-300 / fps, 1);
    });
  });

  it("passes the opening by with the node's Teleport on", async () => {
    await play([...chain(), door], { scripts: moves(true), gravity: [0, 0, 0] }, ({ run, commands }) => {
      expect(run(60, "door").at(-1)!.z).toBeCloseTo(2 * M, 0);
      expect(travels(commands)).toEqual([]);
    });
  });
});
