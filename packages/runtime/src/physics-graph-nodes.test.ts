import type { CommandMessage } from "@haptic/bridge";
import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const M = UNITS_PER_METRE;
const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const keep = (id: string, name: string, typeId: string, extra: Record<string, unknown> = {}) =>
  n(id, "variables.set", { variableName: name, typeId, implicitSelf: true, ...extra });
const vec = (x: number, y: number, z: number) => ({ x, y, z });
const IDENTITY = [0, 0, 0, 1] as [number, number, number, number];
const SPHERE = { kind: "sphere", radius: 0.5 * M };
const WALL = { kind: "box", halfExtents: { x: 0.5 * M, y: 3 * M, z: 3 * M } };

function bodyComponents(id: string, motionType: string, extra: Record<string, unknown> = {}, shape: Record<string, unknown> = SPHERE): SerializedComponent[] {
  return [
    { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType, gravityScale: 0, ...extra } },
    { id: `${id}-collider`, classId: "ColliderComponent", properties: { shape } },
  ] as SerializedComponent[];
}

/** A placed actor with a Rigid Body (no gravity) and one collider. */
function body(id: string, position: [number, number, number], classId: string | undefined, motionType: string, extra: Record<string, unknown> = {}, shape: Record<string, unknown> = SPHERE): SerializedActor {
  return createActor(id, id, {
    ...(classId ? { classId } : {}),
    transform: { position, rotation: IDENTITY, scale: [1, 1, 1] },
    components: bodyComponents(id, motionType, extra, shape),
  });
}

/** A chain of exec nodes from the first to the last, in order. */
const chain = (ids: string[]): GraphEdge[] => ids.slice(1).map((to, index) => wire(ids[index]!, "execOut", to, "execIn"));

async function play(scripts: CompiledScript[], actors: SerializedActor[], kind: "2d" | "3d" = "3d", native = false) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: !native, dt: 1 / 60, physicsWorld: kind, playSceneGuid: "scenario-scene",
    onCommand: (command) => commands.push(command),
    playScene: { name: "Physics", viewportMode: kind, settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, folders: [], actors },
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  if (native) await runtime.loadPhysics();
  runtime.start();
  return {
    runtime,
    actor: (id: string) => runtime.getWorld().findActor(id)!,
    tick: (count = 1) => { for (let i = 0; i < count; i++) runtime.tick(); },
    diagnostics: () => commands.flatMap((command) => command.type === "diagnostic" ? [command] : []),
  };
}

const xOf = (value: unknown) => (value as { x: number }).x;

describe("physics nodes run from Event Begin Play", () => {
  it("Add Impulse, Set Physics Linear Velocity and Line Trace act on placed bodies the first time Begin Play runs", async () => {
    // Kicked: Begin Play > Add Impulse (1000, 0, 0) on 2 kg; Tick stores the velocity.
    const kicked: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("begin", "flow.event.beginPlay"),
        n("impulse", "physics.addImpulse", { "default:impulse": vec(1000, 0, 0) }),
        n("tick", "flow.event.tick"),
        n("get", "physics.getLinearVelocity"),
        keep("keep", "Velocity", "vec3"),
      ],
      edges: [...chain(["begin", "impulse"]), ...chain(["tick", "keep"]), wire("get", "velocity", "keep", "value")],
    };
    // Probe: Begin Play > Set Physics Linear Velocity (100, 0, 0) > Get > store, at once.
    const probe: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("begin", "flow.event.beginPlay"),
        n("set", "physics.setLinearVelocity", { "default:velocity": vec(100, 0, 0) }),
        n("get", "physics.getLinearVelocity"),
        keep("keep", "Velocity", "vec3"),
      ],
      edges: [...chain(["begin", "set", "keep"]), wire("get", "velocity", "keep", "value")],
    };
    // Shooter (5 m above the origin): Begin Play > Line Trace +X toward the wall at x = 5 m > store Hit and Distance.
    const shooter: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("begin", "flow.event.beginPlay"),
        n("trace", "physics.lineTrace", { "default:start": vec(0, 0, 0), "default:end": vec(10 * M, 0, 0), "default:drawDebug": false }),
        keep("hit", "Hit", "bool"),
        keep("distance", "Distance", "float"),
      ],
      edges: [...chain(["begin", "trace", "hit", "distance"]), wire("trace", "hit", "hit", "value"), wire("trace", "distance", "distance", "value")],
    };
    const variables = (entries: Array<[string, string, unknown]>) =>
      entries.map(([name, type, defaultValue]) => ({ name, type, defaultValue })) as CompiledScript["variables"];
    const game = await play([
      compileClassScript({ registry, classId: "Kicked", graph: kicked, variables: variables([["Velocity", "vec3", vec(-1, -1, -1)]]) }),
      compileClassScript({ registry, classId: "Probe", graph: probe, variables: variables([["Velocity", "vec3", vec(-1, -1, -1)]]) }),
      compileClassScript({ registry, classId: "Shooter", graph: shooter, variables: variables([["Hit", "bool", false], ["Distance", "float", -1]]) }),
    ], [
      body("kicked", [0, 0, -5 * M], "Kicked", "dynamic", { mass: 2, linearDamping: 0 }),
      body("probe", [0, 0, 5 * M], "Probe", "dynamic", { mass: 1, linearDamping: 0 }),
      createActor("shooter", "shooter", { classId: "Shooter" }),
      body("wall", [5 * M, 0, 0], undefined, "static", {}, WALL),
    ]);
    try {
      // Begin Play has run; the Probe read its velocity back in the same chain.
      expect(xOf(game.actor("probe").getVariable("Velocity"))).toBeCloseTo(100);
      expect(game.actor("shooter").getVariable("Hit")).toBe(true);
      expect(game.actor("shooter").getVariable("Distance") as number).toBeCloseTo(4.5 * M, 0);
      game.tick(2);
      // Impulse 1000 kg·cm/s on 2 kg: 500 cm/s.
      expect(xOf(game.actor("kicked").getVariable("Velocity"))).toBeCloseTo(500, -1);
      expect(game.diagnostics()).toEqual([]);
    } finally { game.runtime.stop(); }
  });

  it("an actor spawned mid-game takes an impulse in the same event, from its own Begin Play and from the spawner", async () => {
    // Ball: Begin Play > Add Impulse (0, 0, 1000) on itself; Tick stores the velocity.
    const ball: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("begin", "flow.event.beginPlay"),
        n("impulse", "physics.addImpulse", { "default:impulse": vec(0, 0, 1000) }),
        n("tick", "flow.event.tick"),
        n("get", "physics.getLinearVelocity"),
        keep("keep", "Velocity", "vec3"),
      ],
      edges: [...chain(["begin", "impulse"]), ...chain(["tick", "keep"]), wire("get", "velocity", "keep", "value")],
    };
    // Spawner: custom Go > Spawn Actor (Ball) > Add Impulse (1000, 0, 0) on the new Ball.
    const spawner: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("go", "flow.event.custom", { name: "Go", pins: [] }),
        n("spawn", "actor.spawn", { "default:classId": "Ball" }),
        n("impulse", "physics.addImpulse", { "default:impulse": vec(1000, 0, 0) }),
      ],
      edges: [...chain(["go", "spawn", "impulse"]), wire("spawn", "out", "impulse", "target")],
    };
    const game = await play([
      { ...compileClassScript({ registry, classId: "Ball", graph: ball, variables: [{ name: "Velocity", type: "vec3", defaultValue: vec(-1, -1, -1) }] as CompiledScript["variables"] }),
        components: bodyComponents("ball", "dynamic", { mass: 2, linearDamping: 0 }) },
      compileClassScript({ registry, classId: "Spawner", graph: spawner }),
    ], [createActor("spawner", "spawner", { classId: "Spawner" })]);
    try {
      game.tick(3);
      game.runtime.invokeScriptEvent("Spawner", "Go", game.actor("spawner"), {});
      game.tick(2);
      const spawned = game.runtime.getWorld().getActors().find((actor) => actor.classId === "Ball")!;
      expect(spawned).toBeDefined();
      // 1000 kg·cm/s on 2 kg along each axis: 500 cm/s.
      const velocity = spawned.getVariable("Velocity") as { x: number; z: number };
      expect(velocity.x).toBeCloseTo(500, -1);
      expect(velocity.z).toBeCloseTo(500, -1);
    } finally { game.runtime.stop(); }
  });
});

/**
 * The shooter at the origin, with its own 50 cm collider, traces +X toward walls at x = 5 m and 8 m with every trace
 * node, each storing the actor it hit (multi traces store how many). `properties` adds pin defaults to every trace.
 */
function traceGraph(properties: Record<string, unknown> = {}, sweepIgnoresWall = false): LogicGraph {
  const ray = { "default:start": vec(0, 0, 0), "default:end": vec(10 * M, 0, 0), ...properties };
  const nodes: GraphNode[] = [
    n("begin", "flow.event.beginPlay"),
    n("line", "physics.lineTrace", { ...ray, "default:drawDebug": false }), keep("lineActor", "Line", "object", { typeClassId: "Actor" }),
    n("box", "physics.boxTrace", ray), keep("boxActor", "Box", "object", { typeClassId: "Actor" }),
    n("capsule", "physics.capsuleTrace", ray), keep("capsuleActor", "Capsule", "object", { typeClassId: "Actor" }),
    n("sweep", "physics.shapeSweep", ray), keep("sweepActor", "Sweep", "object", { typeClassId: "Actor" }),
    n("multi", "physics.multiLineTrace", ray), n("multiLength", "array.length"), keep("multiCount", "MultiCount", "int"),
    n("multiSphere", "physics.multiSphereTrace", ray), n("multiSphereLength", "array.length"), keep("multiSphereCount", "MultiSphereCount", "int"),
    n("ignore", "array.make", { count: 1 }),
  ];
  const edges: GraphEdge[] = [
    ...chain(["begin", "line", "lineActor", "box", "boxActor", "capsule", "capsuleActor", "sweep", "sweepActor", "multi", "multiCount", "multiSphere", "multiSphereCount"]),
    wire("line", "actor", "lineActor", "value"), wire("box", "actor", "boxActor", "value"), wire("capsule", "actor", "capsuleActor", "value"),
    wire("sweep", "actor", "sweepActor", "value"),
    wire("multi", "hits", "multiLength", "array"), wire("multiLength", "out", "multiCount", "value"),
    wire("multiSphere", "hits", "multiSphereLength", "array"), wire("multiSphereLength", "out", "multiSphereCount", "value"),
    // The actor the Line Trace hit (the first wall) is the sweep's only Actors to Ignore.
    ...(sweepIgnoresWall ? [wire("line", "actor", "ignore", "item0"), wire("ignore", "out", "sweep", "actorsToIgnore")] : []),
  ];
  return { id: "event-graph", kind: "event", nodes, edges };
}
const TRACE_VARIABLES = [
  ...["Line", "Box", "Capsule", "Sweep"].map((name) => ({ name, type: "object", typeClassId: "Actor", defaultValue: null })),
  { name: "MultiCount", type: "int", defaultValue: -1 }, { name: "MultiSphereCount", type: "int", defaultValue: -1 },
] as CompiledScript["variables"];

async function shoot(graph: LogicGraph, kind: "2d" | "3d" = "3d") {
  const own = kind === "2d" ? { kind: "circle", radius: 0.5 * M } : SPHERE;
  const wall = kind === "2d" ? { kind: "box2d", halfExtents: { x: 0.5 * M, y: 3 * M } } : WALL;
  const shooter = body("shooter", [0, 0, 0], "Shooter", "kinematic", {}, own);
  const game = await play([compileClassScript({ registry, classId: "Shooter", graph, variables: TRACE_VARIABLES })], [
    shooter,
    body("wall", [5 * M, 0, 0], undefined, "static", {}, wall),
    body("wall2", [8 * M, 0, 0], undefined, "static", {}, wall),
  ], kind);
  const shooterActor = game.actor("shooter");
  const hit = (name: string) => (shooterActor.getVariable(name) as { guid?: string } | null)?.guid ?? null;
  return { game, hit, count: (name: string) => shooterActor.getVariable(name) };
}

describe("trace and sweep nodes: Ignore Self and Actors to Ignore", () => {
  it.each(["3d", "2d"] as const)("in %s, every trace and sweep started inside the caller's own collider passes through it by default", async (kind) => {
    const { game, hit, count } = await shoot(traceGraph(), kind);
    try {
      for (const name of ["Line", "Box", "Capsule", "Sweep"]) expect([name, hit(name)]).toEqual([name, "wall"]);
      expect(count("MultiCount")).toBe(2);
      expect(count("MultiSphereCount")).toBe(2);
    } finally { game.runtime.stop(); }
  });

  it("with Ignore Self off, a trace started inside the caller's own collider hits the caller", async () => {
    const { game, hit, count } = await shoot(traceGraph({ "default:ignoreSelf": false }));
    try {
      for (const name of ["Line", "Box", "Capsule", "Sweep"]) expect([name, hit(name)]).toEqual([name, "shooter"]);
      expect(count("MultiCount")).toBe(3);
      expect(count("MultiSphereCount")).toBe(3);
    } finally { game.runtime.stop(); }
  });

  it("Sphere Shape Sweep passes through the actors in Actors to Ignore", async () => {
    const { game, hit } = await shoot(traceGraph({}, true));
    try {
      expect(hit("Sweep")).toBe("wall2");
      expect(hit("Line")).toBe("wall");
    } finally { game.runtime.stop(); }
  });
});

/** Begin Play and every Tick: Set Physics Linear Velocity, Set Physics Angular Velocity in Degrees, Add Impulse, Add Force and Add Torque on Self. */
function driveGraph(): LogicGraph {
  const drives = (prefix: string): GraphNode[] => [
    n(`${prefix}linear`, "physics.setLinearVelocity", { "default:velocity": vec(100, 0, 0) }),
    n(`${prefix}angular`, "physics.setAngularVelocity", { "default:velocity": vec(0, 90, 0) }),
    n(`${prefix}impulse`, "physics.addImpulse", { "default:impulse": vec(1000, 0, 0) }),
    n(`${prefix}force`, "physics.addForce", { "default:force": vec(1000, 0, 0) }),
    n(`${prefix}torque`, "physics.addTorque", { "default:torque": vec(0, 1000, 0) }),
  ];
  const ids = (prefix: string) => ["linear", "angular", "impulse", "force", "torque"].map((id) => `${prefix}${id}`);
  return {
    id: "event-graph", kind: "event",
    nodes: [n("begin", "flow.event.beginPlay"), ...drives("b-"), n("tick", "flow.event.tick"), ...drives("t-")],
    edges: [...chain(["begin", ...ids("b-")]), ...chain(["tick", ...ids("t-")])],
  };
}

describe("driving a body that cannot move", () => {
  it("each velocity, impulse, force and torque node on a Static body warns once per actor in the Session Report, naming the node and the actor", async () => {
    const game = await play([compileClassScript({ registry, classId: "Crate", graph: driveGraph() })], [
      { ...body("crate", [0, 0, 0], "Crate", "static"), name: "Crate" },
      { ...body("crate2", [0, 0, 3 * M], "Crate", "static"), name: "Other Crate" },
    ]);
    try {
      game.tick(10);
      expect(game.actor("crate").transform.position).toEqual({ x: 0, y: 0, z: 0 });
      const warnings = game.diagnostics().map(({ code, message, severity, assetGuid }) => ({ code, message, severity, assetGuid }));
      const expected = (name: string) => [
        "Set Physics Linear Velocity", "Set Physics Angular Velocity in Degrees", "Add Impulse", "Add Force", "Add Torque",
      ].map((node) => ({
        code: "physics.static_body",
        message: `${node} on "${name}" has no effect: its Rigid Body is Static.`,
        severity: "warning",
        assetGuid: "scenario-scene",
      }));
      expect(warnings).toEqual([...expected("Crate"), ...expected("Other Crate")]);
    } finally { game.runtime.stop(); }
  });

  it("on a Kinematic Rigid Body the same nodes leave it where its location puts it and warn once per node", async () => {
    const game = await play([compileClassScript({ registry, classId: "Crate", graph: driveGraph() })], [
      { ...body("crate", [0, 0, 0], "Crate", "kinematic"), name: "Lift" },
    ]);
    try {
      game.tick(30);
      expect(game.actor("crate").transform.position).toEqual({ x: 0, y: 0, z: 0 });
      expect(game.diagnostics().map(({ code, message }) => [code, message])).toEqual([
        "Set Physics Linear Velocity", "Set Physics Angular Velocity in Degrees", "Add Impulse", "Add Force", "Add Torque",
      ].map((node) => ["physics.kinematic_body", `${node} on "Lift" has no effect: its Rigid Body is Kinematic, so it moves only where its location is set.`]));
    } finally { game.runtime.stop(); }
  });
});

describe("Rigid Body axis locks from a graph", () => {
  it.each(["3d", "2d"] as const)("in %s, Set Lock Position holds a body against gravity, Get Lock Position reads it, and unlocking lets it fall", async (kind) => {
    // Begin Play: Set Lock Position (Y) > Get Lock Position > store Y. Custom Unlock: Set Lock Position (none).
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("begin", "flow.event.beginPlay"),
        n("lock", "physics.setLockPosition", { "default:y": true }),
        n("read", "physics.getLockPosition"),
        keep("keepY", "LockedY", "bool"),
        n("unlockEvent", "flow.event.custom", { name: "Unlock", pins: [] }),
        n("unlock", "physics.setLockPosition"),
      ],
      edges: [...chain(["begin", "lock", "keepY"]), wire("read", "y", "keepY", "value"), ...chain(["unlockEvent", "unlock"])],
    };
    const box = kind === "3d" ? { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } };
    const crate = body("crate", [0, 3 * M, 0], "Crate", "dynamic", { gravityScale: 1 }, box);
    const game = await play([compileClassScript({ registry, classId: "Crate", graph, variables: [{ name: "LockedY", type: "bool", defaultValue: false }] as CompiledScript["variables"] })], [crate], kind, true);
    try {
      game.tick(60);
      expect(game.actor("crate").getVariable("LockedY")).toBe(true);
      expect(game.actor("crate").transform.position.y).toBeCloseTo(3 * M, 0);
      game.runtime.invokeScriptEvent("Crate", "Unlock", game.actor("crate"), {});
      game.tick(30);
      expect(game.actor("crate").transform.position.y).toBeLessThan(2 * M);
    } finally { game.runtime.stop(); }
  });

  it("an authored Lock Rotation keeps a body from turning when a push would spin it", async () => {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [n("begin", "flow.event.beginPlay"), n("spin", "physics.setAngularVelocity", { "default:velocity": vec(0, 0, 180) })],
      edges: chain(["begin", "spin"]),
    };
    const crate = body("crate", [0, 0, 0], "Crate", "dynamic", { lockRotationZ: true });
    const game = await play([compileClassScript({ registry, classId: "Crate", graph })], [crate], "3d", true);
    try {
      game.tick(30);
      const q = game.actor("crate").transform.rotation;
      expect(2 * Math.atan2(q.z, q.w)).toBeCloseTo(0, 3);
    } finally { game.runtime.stop(); }
  });
});
