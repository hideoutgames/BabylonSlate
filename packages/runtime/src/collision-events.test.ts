import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  UNITS_PER_METRE,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node definition ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function edge(
  id: string,
  sourceNodeId: string,
  sourcePinId: string,
  targetNodeId: string,
  targetPinId: string,
) {
  return { id, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

function toScript(
  graph: LogicGraph,
  registry: NodeRegistry,
  classId: string,
  assetGuid: string,
  extra?: Partial<CompiledScript>,
): CompiledScript {
  const compiled = compileGraph(graph, { assetGuid, registry });
  return {
    assetGuid,
    classId,
    source: compiled.source,
    anchors: compiled.anchors,
    entryPoints: compiled.entryPoints,
    ...extra,
  };
}

function hitLogGraph(registry: NodeRegistry): LogicGraph {
  return {
    id: "event-graph",
    kind: "event",
    nodes: [
      node(registry, "hit", "flow.event.hit", { componentId: "col" }),
      node(registry, "log", "debug.log", { category: "Hit" }),
    ],
    edges: [
      edge("e1", "hit", "execOut", "log", "execIn"),
      edge("e2", "hit", "otherActor", "log", "message"),
    ],
  };
}

function overlapLogGraph(registry: NodeRegistry): LogicGraph {
  return {
    id: "event-graph",
    kind: "event",
    nodes: [
      node(registry, "begin", "flow.event.beginOverlap", { componentId: "col" }),
      node(registry, "end", "flow.event.endOverlap", { componentId: "col" }),
      node(registry, "logBegin", "debug.log", { category: "OverlapBegin" }),
      node(registry, "logEnd", "debug.log", { category: "OverlapEnd" }),
    ],
    edges: [
      edge("e1", "begin", "execOut", "logBegin", "execIn"),
      edge("e2", "begin", "instigator", "logBegin", "message"),
      edge("e3", "end", "execOut", "logEnd", "execIn"),
      edge("e4", "end", "instigator", "logEnd", "message"),
    ],
  };
}

function attachKinematicBox(
  runtime: ReturnType<typeof createInProcessRuntime>,
  actor: Actor,
  isTrigger = false,
  colliderGuid?: string,
  half = 0.5,
) {
  const world = runtime.getWorld();
  actor.attachComponent(
    world.createComponent({
      classId: "RigidBodyComponent",
      variables: {
        motionType: "kinematic",
        mass: 1,
        gravityScale: 0,
      },
    }),
  );
  actor.attachComponent(
    world.createComponent({
      ...(colliderGuid ? { guid: colliderGuid } : {}),
      sourceId: colliderGuid ?? "col",
      classId: "ColliderComponent",
      variables: {
        shape: { kind: "box", halfExtents: { x: half, y: half, z: half } },
        isTrigger,
      },
    }),
  );
}

describe("runtime collision events", () => {
  it.each([
    { name: "single collider", startX: -2, mesh: false, leadingCollider: false },
    { name: "compound body entering", startX: -2, mesh: true, leadingCollider: false },
    { name: "compound body already intersecting", startX: 0, mesh: true, leadingCollider: false },
    { name: "trigger after a blocking collider", startX: -2, mesh: false, leadingCollider: true },
  ])("dispatches one Havok begin and end overlap for $name", async ({ startX, mesh, leadingCollider }) => {
    // Centimetres, as the 1.5 m primitive box this scene carries is: lengths below are written in metres.
    const M = UNITS_PER_METRE;
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 4,
      physicsWorld: "3d",
      gravity: [0, 0, 0],
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        toScript(overlapLogGraph(registry), registry, "Sensor", "sensor-asset"),
      ]);
      const sensor = runtime.spawnScriptedActor({ classId: "Sensor" })!;
      const moving = runtime.spawnScriptedActor({ classId: "Sensor" })!;
      if (leadingCollider) {
        const blocking = runtime.getWorld().createComponent({
          sourceId: "blocking",
          classId: "ColliderComponent",
          variables: { isTrigger: false },
        });
        blocking.transform.position.y = 10 * M;
        sensor.attachComponent(blocking);
      }
      attachKinematicBox(runtime, sensor, true, undefined, 0.5 * M);
      attachKinematicBox(runtime, moving, false, undefined, 0.5 * M);
      if (mesh) {
        moving.attachComponent(runtime.getWorld().createComponent({
          classId: "MeshComponent",
          variables: { meshKind: "box", collisionMode: "simple" },
        }));
      }
      sensor.components.find((component) => component.classId === "RigidBodyComponent")!
        .setVariable("motionType", "static");
      moving.components.find((component) => component.classId === "RigidBodyComponent")!
        .setVariable("motionType", "dynamic");
      moving.transform.position.x = startX * M;
      await runtime.loadPhysics();
      runtime.getPhysicsSync()!.addImpulse(moving.guid, { x: 3 * M, y: 0, z: 0 });
      runtime.start();
      for (let tick = 0; tick < 100; tick++) runtime.tick();
      expect(commands.filter((command) => command.type === "log" && command.category === "OverlapBegin"))
        .toHaveLength(2);
      expect(commands.filter((command) => command.type === "log" && command.category === "OverlapEnd"))
        .toHaveLength(2);
      expect(moving.transform.position.x).toBeGreaterThan(2 * M);
    } finally {
      runtime.stop();
    }
  });

  it("dispatches component-bound onHit for actors sharing a legacy collider ID", async () => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 3,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(hitLogGraph(registry), registry, "Bumper", "bumper-asset"),
    ]);
    const a = runtime.spawnScriptedActor({
      classId: "Bumper",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    const b = runtime.spawnScriptedActor({
      classId: "Bumper",
      transform: {
        position: { x: 0.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    attachKinematicBox(runtime, a!, false, "col");
    attachKinematicBox(runtime, b!, false, "col");

    runtime.start();
    runtime.tick();

    const hits = commands.filter((command) => command.type === "log" && command.category === "Hit");
    expect(hits.length).toBeGreaterThanOrEqual(2);
    runtime.stop();
  });

  it("dispatches component-bound begin and end overlap for a legacy duplicate pair", async () => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 4,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(overlapLogGraph(registry), registry, "Sensor", "sensor-asset"),
    ]);
    const a = runtime.spawnScriptedActor({
      classId: "Sensor",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    const b = runtime.spawnScriptedActor({
      classId: "Sensor",
      transform: {
        position: { x: 0.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    attachKinematicBox(runtime, a!, false, "col");
    attachKinematicBox(runtime, b!, true, "col");

    runtime.start();
    runtime.tick();
    const begins = commands.filter(
      (command) => command.type === "log" && command.category === "OverlapBegin",
    );
    expect(begins.length).toBeGreaterThanOrEqual(2);

    b!.transform.position.x = 10;
    runtime.tick();
    const ends = commands.filter(
      (command) => command.type === "log" && command.category === "OverlapEnd",
    );
    expect(ends.length).toBeGreaterThanOrEqual(2);
    runtime.stop();
  });

  it.each(["software", "havok"] as const)("with %s physics, destroying an actor while it overlaps runs End Overlap on the survivor once", async (backend) => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 5,
      preferSoftwarePhysics: backend === "software",
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    if (backend === "havok") await runtime.loadPhysics();
    await runtime.loadScripts([toScript(overlapLogGraph(registry), registry, "Sensor", "sensor-asset")]);
    const at = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
    const zone = runtime.spawnScriptedActor({ classId: "Sensor", transform: at(0) })!;
    const runner = runtime.spawnScriptedActor({ classId: "Sensor", transform: at(0.4) })!;
    attachKinematicBox(runtime, zone, true, "col");
    attachKinematicBox(runtime, runner, false, "col");
    const logged = (category: string) => commands.flatMap((command) =>
      command.type === "log" && command.category === category ? [command.message] : []);

    runtime.start();
    runtime.tick();
    runtime.tick();
    expect(logged("OverlapBegin")).toHaveLength(2);
    const beginOnZone = logged("OverlapBegin").find((message) => message.includes(runner.guid));
    expect(beginOnZone).toBeDefined();

    runtime.getWorld().destroyActorInstance(runner);
    for (let tick = 0; tick < 5; tick++) runtime.tick();
    expect(logged("OverlapEnd")).toEqual([beginOnZone]);
    runtime.stop();
  });

  it.each(["software", "havok"] as const)("with %s physics, unloading the streamed Scene of an actor that overlaps runs End Overlap on the one that stays, once", async (backend) => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const placed = (name: string, isTrigger: boolean) => createActor(name, name, { classId: "Sensor", components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic", mass: 1, gravityScale: 0 } },
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 40, y: 40, z: 40 } }, isTrigger } },
    ] });
    const streamer = createActor("streamer", "streamer", { classId: "SceneStreamingActor", components: [
      { id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "child", sceneName: "Child" } }] });
    const retiring: Array<() => void> = [];
    let hold = false;
    const runtime = createInProcessRuntime({
      seed: 5, preferSoftwarePhysics: backend === "software", physicsWorld: "3d", dt: 1 / 60, onCommand: (command) => commands.push(command),
      playSceneGuid: "main", playScene: { ...createDefaultScene(), actors: [streamer, placed("hero", false)] },
      sceneLibrary: { child: { ...createDefaultScene(), actors: [placed("zone", true)] } },
      cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: async () => { if (hold) await new Promise<void>((resolve) => retiring.push(resolve)); } },
    });
    await runtime.loadScripts([toScript(overlapLogGraph(registry), registry, "Sensor", "sensor-asset")]);
    await runtime.realizePlayWorld();
    if (backend === "havok") await runtime.loadPhysics();
    runtime.start();
    const logged = (category: string) => commands.flatMap((command) =>
      command.type === "log" && command.category === category ? [command.message] : []);
    try {
      const world = runtime.getWorld(), stream = world.findActor("streamer")!;
      await runtime.loadSceneStream(stream);
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      const zone = world.getActors().find((actor) => actor.classId === "Sensor" && actor.guid !== "hero")!;
      expect(logged("OverlapBegin")).toHaveLength(2);
      const beginOnHero = logged("OverlapBegin").find((message) => message.includes(zone.guid));
      expect(beginOnHero).toBeDefined();

      // The unload takes frames: the Scene's bodies leave the world before its actors are destroyed.
      hold = true;
      const unload = runtime.unloadSceneStream(stream);
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      hold = false;
      retiring.splice(0).forEach((resume) => resume());
      await unload;
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(zone.destroyed).toBe(true);
      expect(logged("OverlapEnd")).toEqual([beginOnHero]);
    } finally {
      runtime.stop();
    }
  });

  it.each(["software", "rapier"] as const)("with %s physics, destroying a Scene Layer actor while it overlaps runs End Overlap on the survivor once", async (backend) => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const placed = (name: string, x: number, isTrigger: boolean) => createActor(name, name, {
      classId: "Sensor", transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic", mass: 1, gravityScale: 0 } },
        { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 40, y: 40 } }, isTrigger } },
      ],
    });
    const layer = createDefaultSceneLayer();
    const runtime = createInProcessRuntime({
      seed: 5, preferSoftwarePhysics: backend === "software", physicsWorld: "2d", dt: 1 / 60, onCommand: (command) => commands.push(command),
      sceneLayerLibrary: { hud: { ...layer, settings: { ...layer.settings, physicsEnabled: true }, actors: [placed("zone", 0, true), placed("runner", 20, false)] } },
      playScene: { name: "Main", viewportMode: "2d", settings: createDefaultSceneSettings("2d"), folders: [], actors: [] },
    });
    await runtime.loadScripts([toScript(overlapLogGraph(registry), registry, "Sensor", "sensor-asset")]);
    await runtime.realizePlayWorld();
    await runtime.loadPhysics();
    runtime.start();
    const logged = (category: string) => commands.flatMap((command) =>
      command.type === "log" && command.category === category ? [command.message] : []);
    try {
      runtime.createSceneLayer("hud", 1);
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(logged("OverlapBegin")).toHaveLength(2);
      const runner = runtime.getWorld().getActors().find((actor) => actor.guid.endsWith("runner"))!;
      runtime.getWorld().destroyActorInstance(runner);
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(logged("OverlapEnd")).toEqual([logged("OverlapBegin").find((message) => message.includes(runner.guid))]);
    } finally {
      runtime.stop();
    }
  });

  it("skips hit dispatch when generateHitEvents is false", async () => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 5,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(hitLogGraph(registry), registry, "Quiet", "quiet-asset", {
        actorDefaults: { generateHitEvents: false },
      }),
    ]);
    const a = runtime.spawnScriptedActor({
      classId: "Quiet",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    const b = runtime.spawnScriptedActor({
      classId: "Quiet",
      transform: {
        position: { x: 0.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    expect(a?.generateHitEvents).toBe(false);
    expect(b?.generateHitEvents).toBe(false);
    attachKinematicBox(runtime, a!);
    attachKinematicBox(runtime, b!);
    runtime.start();
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "log" && command.category === "Hit"),
    ).toHaveLength(0);
    runtime.stop();
  });

  it("skips overlap dispatch when generateOverlapEvents is false", async () => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 6,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(overlapLogGraph(registry), registry, "Deaf", "deaf-asset", {
        actorDefaults: { generateOverlapEvents: false },
      }),
    ]);
    const a = runtime.spawnScriptedActor({
      classId: "Deaf",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    const b = runtime.spawnScriptedActor({
      classId: "Deaf",
      transform: {
        position: { x: 0.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    expect(a?.generateOverlapEvents).toBe(false);
    expect(b?.generateOverlapEvents).toBe(false);
    attachKinematicBox(runtime, a!);
    attachKinematicBox(runtime, b!, true);
    runtime.start();
    runtime.tick();
    expect(
      commands.filter(
        (command) => command.type === "log" && command.category === "OverlapBegin",
      ),
    ).toHaveLength(0);
    runtime.stop();
  });

  it("copies actorDefaults onto scene-realized actors", async () => {
    const registry = createDefaultNodeRegistry();
    const runtime = createInProcessRuntime({
      seed: 7,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      playScene: {
        name: "Placed",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [createActor("placed", "Placed", { classId: "PlacedHero" })],
      },
    });
    await runtime.loadScripts([
      toScript(hitLogGraph(registry), registry, "PlacedHero", "placed-asset", {
        actorDefaults: { generateHitEvents: false, generateOverlapEvents: false },
      }),
    ]);
    runtime.realizePlayWorld();
    const placed = runtime.getWorld().findActor("placed");
    expect(placed?.classId).toBe("PlacedHero");
    expect(placed?.generateHitEvents).toBe(false);
    expect(placed?.generateOverlapEvents).toBe(false);
    runtime.stop();
  });

  it("dispatches overlap only to the entry bound to that collider id", async () => {
    const registry = createDefaultNodeRegistry();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 6,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    const overlap = overlapLogGraph(registry);
    overlap.nodes = overlap.nodes.map((entry) =>
      entry.typeId === "flow.event.beginOverlap" ||
      entry.typeId === "flow.event.endOverlap"
        ? { ...entry, properties: { ...entry.properties, componentId: "col-a" } }
        : entry,
    );
    overlap.nodes.push(
      node(registry, "beginB", "flow.event.beginOverlap", {
        componentId: "col-b",
      }),
      node(registry, "logB", "debug.log", { category: "OverlapB" }),
    );
    overlap.edges.push(
      edge("eb1", "beginB", "execOut", "logB", "execIn"),
      edge("eb2", "beginB", "instigator", "logB", "message"),
    );
    await runtime.loadScripts([
      toScript(overlap, registry, "Sensor", "sensor-asset"),
    ]);
    const a = runtime.spawnScriptedActor({
      classId: "Sensor",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    const b = runtime.spawnScriptedActor({
      classId: "Sensor",
      transform: {
        position: { x: 0.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    attachKinematicBox(runtime, a!, true, "col-a");
    attachKinematicBox(runtime, b!, true, "col-b");
    runtime.start();
    runtime.tick();
    const begins = commands.filter(
      (command) =>
        command.type === "log" && command.category === "OverlapBegin",
    );
    const other = commands.filter(
      (command) => command.type === "log" && command.category === "OverlapB",
    );
    expect(begins).toHaveLength(1);
    expect(other).toHaveLength(1);
    runtime.stop();
  });

  /** A scripted static "Bumper" and a plain dynamic actor pressed into it by a steady push. */
  async function pressPlainActorIntoBumper(commands: CommandMessage[], bumperGraph: (registry: NodeRegistry) => LogicGraph) {
    const registry = createDefaultNodeRegistry();
    const runtime = createInProcessRuntime({
      seed: 8,
      physicsWorld: "3d",
      gravity: [0, 0, 0],
      dt: 1 / 60,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([toScript(bumperGraph(registry), registry, "Bumper", "bumper-asset")]);
    const bumper = runtime.spawnScriptedActor({ classId: "Bumper" })!;
    const world = runtime.getWorld();
    const plain = world.createActor({ classId: "Actor", guid: "plain" });
    attachKinematicBox(runtime, bumper);
    attachKinematicBox(runtime, plain);
    bumper.components.find((component) => component.classId === "RigidBodyComponent")!.setVariable("motionType", "static");
    plain.components.find((component) => component.classId === "RigidBodyComponent")!.setVariable("motionType", "dynamic");
    plain.transform.position.x = -0.9;
    world.spawnActorNow(plain);
    await runtime.loadPhysics();
    const physics = runtime.getPhysicsSync()!;
    const push = () => physics.getBackend().setBodyLinearVelocity(`body:${plain.guid}`, { x: 2 });
    return { runtime, registry, push };
  }

  const hitLogs = (commands: CommandMessage[]) =>
    commands.filter((command) => command.type === "log" && command.category === "Hit");

  it("dispatches a Havok hit to the only scripted actor of a pair", async () => {
    const commands: CommandMessage[] = [];
    const { runtime, push } = await pressPlainActorIntoBumper(commands, hitLogGraph);
    try {
      runtime.start();
      for (let tick = 0; tick < 60; tick++) {
        push();
        runtime.tick();
      }
      expect(hitLogs(commands).length).toBeGreaterThan(0);
    } finally {
      runtime.stop();
    }
  });

  it("starts dispatching hits when replaced scripts add a handler to a class mid-Play", async () => {
    const commands: CommandMessage[] = [];
    const tickOnlyGraph = (registry: NodeRegistry): LogicGraph => ({
      id: "event-graph",
      kind: "event",
      nodes: [node(registry, "tick", "flow.event.tick"), node(registry, "log", "debug.log", { category: "Tick" })],
      edges: [edge("e1", "tick", "execOut", "log", "execIn")],
    });
    const { runtime, registry, push } = await pressPlainActorIntoBumper(commands, tickOnlyGraph);
    try {
      runtime.start();
      for (let tick = 0; tick < 30; tick++) {
        push();
        runtime.tick();
      }
      expect(hitLogs(commands)).toHaveLength(0);
      await runtime.replaceScriptSources([toScript(hitLogGraph(registry), registry, "Bumper", "bumper-asset")]);
      for (let tick = 0; tick < 30; tick++) {
        push();
        runtime.tick();
      }
      expect(hitLogs(commands).length).toBeGreaterThan(0);
    } finally {
      runtime.stop();
    }
  });
});
