/**
 * Component events in Code: a Code Actor (and a Code Component, for its owner's components) reacts to the events of
 * its components with one overridable method per event, whose last parameter is the sending component. Each run case
 * plays the Code class and the equivalent graph Class (the component-bound event node wired to a Log) in the same
 * setup, and compares what both observe.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createDefaultSceneSettings, UNITS_PER_METRE,
  type SerializedActor, type SerializedComponent,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { compileGraph, type GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { codeHeaderMeta } from "./code-compile";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

async function compile(docs: readonly CodeDoc[]) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })),
    { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
}

/** Compiles `docs` without errors, each entry's asset guid its class id (as a Code Component names it). */
async function compiled(docs: readonly CodeDoc[]): Promise<ScriptBundleEntry[]> {
  const { bundles, diagnostics } = await compile(docs);
  expect(diagnostics).toEqual([]);
  return bundles.map((bundle) => ({ ...bundle, assetGuid: bundle.classId }));
}

const registry = createDefaultNodeRegistry();

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}

/** What a graph handler logs: an event pin's value (through Get Display Name for an actor), or a literal. */
type GraphHandler = { eventType: string; componentId: string } & ({ pin: string; name?: boolean } | { literal: string });

/** A graph Class whose component-bound events each Log (category Code) one value, as a Code class's `this.log` does. */
function graphClass(classId: string, parentClassId: string, handlers: readonly GraphHandler[]): ScriptBundleEntry {
  const nodes: GraphNode[] = [];
  const edges: Array<{ id: string; sourceNodeId: string; sourcePinId: string; targetNodeId: string; targetPinId: string }> = [];
  handlers.forEach((handler, index) => {
    const event = `event${index}`;
    const log = `log${index}`;
    nodes.push(node(event, handler.eventType, { componentId: handler.componentId }));
    nodes.push(node(log, "debug.log", { category: "Code", ...("literal" in handler ? { "default:message": handler.literal } : {}) }));
    edges.push({ id: `exec${index}`, sourceNodeId: event, sourcePinId: "execOut", targetNodeId: log, targetPinId: "execIn" });
    if ("literal" in handler) return;
    if (handler.name) {
      const name = `name${index}`;
      nodes.push(node(name, "object.getDisplayName"));
      edges.push({ id: `object${index}`, sourceNodeId: event, sourcePinId: handler.pin, targetNodeId: name, targetPinId: "object" });
      edges.push({ id: `value${index}`, sourceNodeId: name, sourcePinId: "name", targetNodeId: log, targetPinId: "message" });
    } else {
      edges.push({ id: `value${index}`, sourceNodeId: event, sourcePinId: handler.pin, targetNodeId: log, targetPinId: "message" });
    }
  });
  const result = compileGraph({ id: classId, kind: "event", nodes, edges }, { assetGuid: `graph:${classId}`, registry });
  return { assetGuid: `graph:${classId}`, classId, parentClassId, source: result.source, anchors: result.anchors, entryPoints: result.entryPoints } as ScriptBundleEntry;
}

/** What a session observed: the Code category's lines (both kinds of class) and the Component lines a Code class adds. */
function observations(commands: readonly CommandMessage[]) {
  const lines = (category: string) => commands.flatMap((command) => command.type === "log" && command.category === category ? [command.message] : []);
  return { values: lines("Code"), components: lines("Component"), errors: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []) };
}

const pose = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

/** A kinematic body with one box collider per id (`guid`, matched by graph nodes through `sourceId`). */
function attachBoxes(runtime: RuntimeDriver, actor: Actor, colliders: ReadonlyArray<{ guid: string; sourceId: string; isTrigger: boolean }>) {
  const world = runtime.getWorld();
  actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "kinematic", mass: 1, gravityScale: 0 } }));
  for (const collider of colliders) {
    actor.attachComponent(world.createComponent({ guid: collider.guid, sourceId: collider.sourceId, classId: "ColliderComponent",
      variables: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } }, isTrigger: collider.isTrigger } }));
  }
}

/**
 * Two Sensors overlapping on the software physics world (`A` solid, `B` a trigger, as the runtime collision test's
 * pair), one tick, then `then` (move, destroy, …) and one more tick.
 */
async function sensorPair(
  scripts: ScriptBundleEntry[],
  options: { secondColliderOnA?: boolean; setup?: (a: Actor, b: Actor) => void; then?: (a: Actor, b: Actor, runtime: RuntimeDriver) => void } = {},
) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 4, preferSoftwarePhysics: true, physicsWorld: "3d", dt: 1 / 60, onCommand: (command) => commands.push(command) });
  try {
    await runtime.loadScripts(scripts);
    const a = runtime.spawnScriptedActor({ classId: "Sensor", transform: pose(0) })!;
    const b = runtime.spawnScriptedActor({ classId: "Sensor", transform: pose(0.4) })!;
    a.setVariable("name", "A");
    b.setVariable("name", "B");
    attachBoxes(runtime, a, [{ guid: "a-col", sourceId: "col", isTrigger: false },
      ...options.secondColliderOnA ? [{ guid: "a-second", sourceId: "second", isTrigger: false }] : []]);
    attachBoxes(runtime, b, [{ guid: "b-col", sourceId: "col", isTrigger: true }]);
    options.setup?.(a, b);
    runtime.start();
    runtime.tick();
    options.then?.(a, b, runtime);
    runtime.tick();
    return observations(commands);
  } finally {
    runtime.stop();
  }
}

/** A scene played from `actors` with `scripts`, ticked `ticks` times, then `act` and one more tick. */
async function scene(
  scripts: ScriptBundleEntry[],
  actors: SerializedActor[],
  act: (runtime: RuntimeDriver, commands: CommandMessage[]) => void = () => {},
  options: { ticks?: number; physicsWorld?: "3d" } = {},
) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    ...(options.physicsWorld ? { physicsWorld: options.physicsWorld } : {}),
    playScene: { ...createDefaultScene(), ...(options.physicsWorld ? { settings: { ...createDefaultSceneSettings(), physicsWorld: options.physicsWorld } } : {}), actors },
  });
  try {
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    for (let index = 0; index < (options.ticks ?? 1); index++) runtime.tick();
    act(runtime, commands);
    runtime.tick();
    return observations(commands);
  } finally {
    runtime.stop();
  }
}

const SENSOR = `export default class Sensor extends Actor {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    super.beginOverlap(instigator, component);
    this.log(this.ctx.getDisplayName(instigator));
    this.ctx.log("log", "Component", \`begin \${this.ctx.getDisplayName(this.self)} \${component.guid}\`);
  }

  override endOverlap(instigator: Actor, component: ActorComponent) {
    this.log(this.ctx.getDisplayName(instigator));
    this.ctx.log("log", "Component", \`end \${this.ctx.getDisplayName(this.self)} \${component.guid}\`);
  }

  override hit(hitResult: HitResult, otherActor: Actor, location: Vector3, normal: Vector3, component: ActorComponent) {
    this.log(this.ctx.getDisplayName(otherActor));
    this.ctx.log("log", "Component", \`hit \${this.ctx.getDisplayName(this.self)} \${component.guid}\`);
  }
}
`;

const GRAPH_SENSOR_OVERLAPS: readonly GraphHandler[] = [
  { eventType: "flow.event.beginOverlap", componentId: "col", pin: "instigator", name: true },
  { eventType: "flow.event.endOverlap", componentId: "col", pin: "instigator", name: true },
];

describe("component events in Code: compile", () => {
  it("compiles an Actor's override of beginOverlap to an entry point that runs for any of its components", async () => {
    const { bundles, diagnostics } = await compile([{ name: "Sensor", parent: "Actor", source: SENSOR }]);
    expect(diagnostics).toEqual([]);
    expect(bundles[0]!.entryPoints.filter((point) => point.event)).toEqual([
      { name: "onHit", event: "onHit", isAsync: false, title: "On Hit", anyComponent: true },
      { name: "onBeginOverlap", event: "onBeginOverlap", isAsync: false, title: "On Begin Overlap", anyComponent: true },
      { name: "onEndOverlap", event: "onEndOverlap", isAsync: false, title: "On End Overlap", anyComponent: true },
    ]);
    // An event method is no function a graph calls.
    expect(codeHeaderMeta((await loadCodeTools()).analyze(SENSOR, "Actor"), undefined, "Actor").functions).toEqual([]);
  });

  it("refuses an event method without override on an Actor Component, as any other override", async () => {
    const { diagnostics } = await compile([{ name: "Watcher", parent: "ActorComponent", source: `export default class Watcher extends ActorComponent {
  click(component: ActorComponent) {}
}
` }]);
    expect(diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
      ["error", "Line 2: click overrides Actor Component's click; mark it override."],
    ]);
  });

  it("keeps a Game Instance's own click an ordinary function graphs call, and refuses an event override there", async () => {
    const source = `export default class Game extends GameInstance {
  click(times: number): number { return times; }
}
`;
    const { bundles, diagnostics } = await compile([{ name: "Game", parent: "GameInstance", source }]);
    expect(diagnostics).toEqual([]);
    expect(bundles[0]!.entryPoints.filter((point) => point.name === "Click")).toEqual([{ name: "Click", isAsync: false, title: "Click", inputs: ["Times"], outputs: ["Return Value"] }]);
    expect(codeHeaderMeta((await loadCodeTools()).analyze(source, "GameInstance"), undefined, "GameInstance").functions.map((fn) => fn.name)).toEqual(["Click"]);

    const refused = await compile([{ name: "Game", parent: "GameInstance", source: `export default class Game extends GameInstance {
  override beginOverlap(instigator: Actor, component: ActorComponent) {}
}
` }]);
    expect(refused.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([["error", "Line 2: Game Instance has no Begin Overlap. Remove override, or rename the member."]]);
    expect(refused.bundles).toEqual([]);
  });
});

describe("component events in Code: collider events at run time, beside a graph Class", () => {
  it("runs begin and end overlap for the sending collider, as a graph Class's component-bound events do", async () => {
    const leave = (_a: Actor, b: Actor) => { b.transform.position.x = 10; };
    const graph = await sensorPair([graphClass("Sensor", "Actor", GRAPH_SENSOR_OVERLAPS)], { then: leave });
    const code = await sensorPair(await compiled([{ name: "Sensor", parent: "Actor", source: SENSOR }]), { then: leave });
    expect(graph.errors).toEqual([]);
    expect(code.errors).toEqual([]);
    expect(graph.values).toEqual(["B", "A", "B", "A"]);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["begin A a-col", "begin B b-col", "end A a-col", "end B b-col"]);
  });

  it("runs hit for each solid collider's contact, as a graph Class's Event On Hit does", async () => {
    const solidPair = (a: Actor, b: Actor) => {
      for (const actor of [a, b]) actor.components.find((component) => component.classId === "ColliderComponent")!.setVariable("isTrigger", false);
    };
    const graph = await sensorPair([graphClass("Sensor", "Actor", [{ eventType: "flow.event.hit", componentId: "col", pin: "otherActor", name: true }])], { setup: solidPair });
    const code = await sensorPair(await compiled([{ name: "Sensor", parent: "Actor", source: SENSOR }]), { setup: solidPair });
    expect(graph.values.length).toBeGreaterThanOrEqual(2);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(graph.values.map((name) => `hit ${name === "B" ? "A a-col" : "B b-col"}`));
  });

  it("runs once per sending collider of an actor with two, each time with that collider", async () => {
    const graph = await sensorPair([graphClass("Sensor", "Actor", [
      ...GRAPH_SENSOR_OVERLAPS, { eventType: "flow.event.beginOverlap", componentId: "second", pin: "instigator", name: true },
    ])], { secondColliderOnA: true });
    const code = await sensorPair(await compiled([{ name: "Sensor", parent: "Actor", source: SENSOR }]), { secondColliderOnA: true });
    expect(code.values).toEqual(graph.values);
    // B has one collider, which begins with A once however many of A's enter it.
    expect([...code.components].sort()).toEqual(["begin A a-col", "begin A a-second", "begin B b-col"]);
  });

  it("runs nothing for an actor whose Generate Overlap Events is off, or once it is destroyed", async () => {
    const deaf = (a: Actor) => { a.generateOverlapEvents = false; };
    const destroy = (a: Actor, b: Actor, runtime: RuntimeDriver) => { runtime.getWorld().destroyActor(a.guid); b.transform.position.x = 10; };
    const sensor = await compiled([{ name: "Sensor", parent: "Actor", source: SENSOR }]);
    const graphDeaf = await sensorPair([graphClass("Sensor", "Actor", GRAPH_SENSOR_OVERLAPS)], { setup: deaf });
    const codeDeaf = await sensorPair(sensor, { setup: deaf });
    expect(graphDeaf.values).toEqual(["A"]);
    expect(codeDeaf.values).toEqual(graphDeaf.values);
    expect(codeDeaf.components).toEqual(["begin B b-col"]);
    const graphGone = await sensorPair([graphClass("Sensor", "Actor", GRAPH_SENSOR_OVERLAPS)], { then: destroy });
    const codeGone = await sensorPair(sensor, { then: destroy });
    // B's End Overlap names the destroyed A, which is no longer valid, so its name reads empty.
    expect(graphGone.values).toEqual(["B", "A", ""]);
    expect(codeGone.values).toEqual(graphGone.values);
    // A runs nothing once destroyed; B, which survives, ends its overlap with A.
    expect(codeGone.components).toEqual(["begin A a-col", "begin B b-col", "end B b-col"]);
  });

  it("inherits a Code parent's handler in a Code child, whose super reaches it", async () => {
    const base = `export default class BaseSensor extends Actor {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    this.log(\`base \${this.ctx.getDisplayName(instigator)}\`);
  }
}
`;
    const child = `export default class Sensor extends BaseSensor {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    super.beginOverlap(instigator, component);
    this.log(\`child \${component.guid}\`);
  }
}
`;
    const inherited = await sensorPair(await compiled([{ name: "BaseSensor", parent: "Actor", source: base }, { name: "Sensor", parent: "BaseSensor", source: "export default class Sensor extends BaseSensor {}\n" }]));
    expect(inherited.values).toEqual(["base B", "base A"]);
    const overridden = await sensorPair(await compiled([{ name: "BaseSensor", parent: "Actor", source: base }, { name: "Sensor", parent: "BaseSensor", source: child }]));
    expect(overridden.values).toEqual(["base B", "child a-col", "base A", "child b-col"]);
  });

  it("runs the Classes in Code page's example as it says", async () => {
    const example = docsCodeBlock("scripting/code.md › Component events › 1");
    const { values } = await sensorPair(await compiled([{ name: "Sensor", parent: "Actor", source: example }]));
    // The colliders have no names, so each shows its class.
    expect(values).toEqual(["B entered ColliderComponent", "A entered ColliderComponent"]);
  });

  it("lets a graph child of a Code parent inherit its handler, and replace it for a collider it handles itself, as of a graph parent", async () => {
    const codeParent = await compiled([{ name: "BaseSensor", parent: "Actor", source: `export default class BaseSensor extends Actor {
  override beginOverlap(instigator: Actor, component: ActorComponent) { this.log("parent"); }
}
` }]);
    const graphParent = graphClass("BaseSensor", "Actor", [{ eventType: "flow.event.beginOverlap", componentId: "col", literal: "parent" }]);
    const emptyChild = graphClass("Sensor", "BaseSensor", []);
    const handlingChild = graphClass("Sensor", "BaseSensor", [{ eventType: "flow.event.beginOverlap", componentId: "col", literal: "child" }]);
    expect((await sensorPair([graphParent, emptyChild])).values).toEqual(["parent", "parent"]);
    expect((await sensorPair([...codeParent, emptyChild])).values).toEqual(["parent", "parent"]);
    expect((await sensorPair([graphParent, handlingChild])).values).toEqual(["child", "child"]);
    expect((await sensorPair([...codeParent, handlingChild])).values).toEqual(["child", "child"]);
  });
});

describe("component events in Code: a Code Component hears its owner's components", () => {
  const WATCHER = `export default class Watcher extends ActorComponent {
  override beginOverlap(instigator: Actor, component: ActorComponent) {
    this.log(\`\${this.ctx.getDisplayName(this.owner)} met \${this.ctx.getDisplayName(instigator)} at \${component.guid}\`);
  }

  override hit(hitResult: HitResult, otherActor: Actor, location: Vector3, normal: Vector3, component: ActorComponent) {
    this.log(\`\${this.ctx.getDisplayName(this.owner)} was hit by \${this.ctx.getDisplayName(otherActor)} at \${component.guid}\`);
  }
}
`;

  /** A ball pushed into a static gate (a trigger, or solid) on Havok, the gate's only script a Code Component. */
  async function gate(isTrigger: boolean) {
    const M = UNITS_PER_METRE;
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 4, physicsWorld: "3d", gravity: [0, 0, 0], dt: 1 / 60, onCommand: (command) => commands.push(command) });
    try {
      // A class with no script of its own: only the Code Component hears the collider.
      await runtime.loadScripts([...await compiled([{ name: "Watcher", parent: "ActorComponent", source: WATCHER }]), graphClass("Plain", "Actor", [])]);
      const world = runtime.getWorld();
      const sensor = runtime.spawnScriptedActor({ classId: "Plain" })!;
      const moving = runtime.spawnScriptedActor({ classId: "Plain", transform: pose(-2 * M) })!;
      sensor.setVariable("name", "Gate");
      moving.setVariable("name", "Ball");
      const box = { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } };
      sensor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
      sensor.attachComponent(world.createComponent({ guid: "gate-collider", classId: "ColliderComponent", variables: { shape: box, isTrigger } }));
      sensor.attachComponent(world.createComponent({ classId: "CodeComponent", variables: { codeGuid: "Watcher" } }));
      moving.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "dynamic", mass: 1, gravityScale: 0 } }));
      moving.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: box } }));
      await runtime.loadPhysics();
      runtime.getPhysicsSync()!.addImpulse(moving.guid, { x: 3 * M, y: 0, z: 0 });
      runtime.start();
      for (let tick = 0; tick < 100; tick++) runtime.tick();
      return observations(commands);
    } finally {
      runtime.stop();
    }
  }

  it("runs a Code Component's beginOverlap for its actor's trigger, with this.owner the actor", async () => {
    expect((await gate(true)).values).toEqual(["Gate met Ball at gate-collider"]);
  });

  it("runs a Code Component's hit for its actor's solid collider, which Havok reports only for an actor something hears", async () => {
    const { values } = await gate(false);
    expect(values.length).toBeGreaterThanOrEqual(1);
    expect(new Set(values)).toEqual(new Set(["Gate was hit by Ball at gate-collider"]));
  });
});

describe("component events in Code: other families through their engine paths, beside a graph Class", () => {
  it("runs textChanged through Set Text, as Event On Text Changed", async () => {
    const writer = `export default class Writer extends Actor {
  override beginPlay() {
    const board = this.ctx.getActorOfClass("Board");
    this.ctx.callComponentFunction(this.ctx.getComponent(board, "Text3DComponent"), "setText", { text: "hello" });
  }
}
`;
    const board = `export default class Board extends Actor {
  override textChanged(text: string, component: ActorComponent) {
    this.log(text);
    this.ctx.log("log", "Component", component.guid);
  }
}
`;
    const actors = [
      createActor("board", "Board", { classId: "Board", components: [{ id: "label", classId: "Text3DComponent", properties: { text: "" } }] }),
      createActor("writer", "Writer", { classId: "Writer" }),
    ];
    const writerScripts = await compiled([{ name: "Writer", parent: "Actor", source: writer }]);
    const graph = await scene([...writerScripts, graphClass("Board", "Actor", [{ eventType: "flow.event.textChanged", componentId: "label", pin: "text" }])], actors);
    const code = await scene(await compiled([{ name: "Writer", parent: "Actor", source: writer }, { name: "Board", parent: "Actor", source: board }]), actors);
    expect(graph.values).toEqual(["hello"]);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["label"]);
  });

  it("runs audioFinished when the host reports the component's voice ended", async () => {
    const actors = [createActor("speaker", "Speaker", { classId: "Speaker", components: [
      { id: "audio-1", classId: "AudioComponent", properties: { audioAssetGuid: "jump", playOnStart: false } },
    ] })];
    const ended = (runtime: RuntimeDriver) => runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "audio-1" });
    const graph = await scene([graphClass("Speaker", "Actor", [{ eventType: "flow.event.audioFinished", componentId: "audio-1", literal: "finished" }])], actors, ended);
    const code = await scene(await compiled([{ name: "Speaker", parent: "Actor", source: `export default class Speaker extends Actor {
  override audioFinished(component: ActorComponent) {
    this.log("finished");
    this.ctx.log("log", "Component", component.guid);
  }
}
` }]), actors, ended);
    expect(graph.values).toEqual(["finished"]);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["audio-1"]);
  });

  it("runs particlesFinished with its reason when the host reports the playback ended", async () => {
    const actors = [createActor("emitter", "Emitter", { classId: "Emitter", components: [
      { id: "sparks", classId: "ParticleComponent", properties: { particleSystemGuid: "system", playOnStart: true } },
    ] })];
    const ended = (runtime: RuntimeDriver, commands: CommandMessage[]) => {
      const generation = commands.flatMap((command) =>
        (command.type === "assignParticle" && command.play) || (command.type === "setParticlePlaying" && command.playing) ? [command.generation!] : []).at(-1)!;
      runtime.applyParticlePlaybackEnded({ type: "particlePlaybackEnded", actorGuid: "emitter", componentId: "sparks", generation, reason: "stopped" });
    };
    const graph = await scene([graphClass("Emitter", "Actor", [{ eventType: "flow.event.particlesFinished", componentId: "sparks", pin: "reason" }])], actors, ended);
    const code = await scene(await compiled([{ name: "Emitter", parent: "Actor", source: `export default class Emitter extends Actor {
  override particlesFinished(reason: ParticlesFinishedReason, component: ActorComponent) {
    this.log(reason);
    this.ctx.log("log", "Component", component.guid);
  }
}
` }]), actors, ended);
    expect(graph.values).toEqual(["Stopped"]);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["sparks"]);
  });

  it("runs movementLanded when its Movement lands on the floor", async () => {
    const M = UNITS_PER_METRE;
    const actors = [
      createActor("hero", "Hero", { classId: "Hero", transform: { position: [0, 0.9 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "motor", classId: "MovementComponent", properties: {} }] }),
      createActor("floor", "Floor", { transform: { position: [0, -0.5 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
        { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 100 * M, y: 0.5 * M, z: 100 * M } } } },
      ] }),
    ];
    const graph = await scene([graphClass("Hero", "Actor", [{ eventType: "flow.event.movementLanded", componentId: "motor", pin: "speed" }])], actors, undefined, { ticks: 3, physicsWorld: "3d" });
    const code = await scene(await compiled([{ name: "Hero", parent: "Actor", source: `export default class Hero extends Actor {
  override movementLanded(velocity: Vector3, speed: number, component: ActorComponent) {
    this.log(speed);
    this.ctx.log("log", "Component", component.guid);
  }
}
` }]), actors, undefined, { ticks: 3, physicsWorld: "3d" });
    expect(graph.values).toHaveLength(1);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["motor"]);
  });

  it("runs uiValueChanged when a Scene Layer slider is changed, as Event On Value Changed", async () => {
    const run = async (scripts: ScriptBundleEntry[]) => {
      const layer = createDefaultSceneLayer();
      const components: SerializedComponent[] = [{ id: "slider", classId: "2DSliderComponent", properties: { min: 0, max: 10, step: 2 } }];
      layer.actors = [createActor("controls", "Controls", { classId: "Controls", components })];
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(),
        sceneLayerLibrary: { controls: layer }, onCommand: (command) => commands.push(command) });
      try {
        await runtime.loadScripts(scripts);
        runtime.realizePlayWorld();
        const live = runtime.createSceneLayer("controls")!;
        runtime.start();
        const actor = runtime.getWorld().findActor(`${live.guid}:controls`)!;
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: actor.guid, componentId: "slider", action: "change", value: 3 });
        return observations(commands);
      } finally {
        runtime.stop();
      }
    };
    const graph = await run([graphClass("Controls", "SceneLayerActor", [{ eventType: "flow.event.uiValueChanged", componentId: "slider", pin: "value" }])]);
    const code = await run(await compiled([{ name: "Controls", parent: "SceneLayerActor", source: `export default class Controls extends SceneLayerActor {
  override uiValueChanged(value: number, component: ActorComponent) {
    this.log(value);
    this.ctx.log("log", "Component", component.guid);
  }
}
` }]));
    expect(graph.values).toEqual(["4"]);
    expect(code.values).toEqual(graph.values);
    expect(code.components).toEqual(["slider"]);
  });

  it("keeps the object a Code Component holds in a public field through a garbage collection, as a Code Actor's field does", async () => {
    const holder = (parent: string) => `export default class ${parent === "Actor" ? "HolderActor" : "Holder"} extends ${parent} {
  weapon: Weapon | null = null;
  override beginPlay() {
    this.weapon = Engine.Object.createObject(Weapon) as Weapon;
    Engine.Object.collectGarbage();
  }
  override tick() {
    this.log(\`${parent} \${Engine.Actor.isValid(this.weapon!)}\`);
  }
}
`;
    const scripts = await compiled([
      { name: "Weapon", parent: "Object", source: "export default class Weapon extends Object {}\n" },
      { name: "Holder", parent: "ActorComponent", source: holder("ActorComponent") },
      { name: "HolderActor", parent: "Actor", source: holder("Actor") },
    ]);
    const { values, errors } = await scene(scripts, [
      createActor("a", "A", { classId: "HolderActor" }),
      createActor("b", "B", { components: [{ id: "holder", classId: "CodeComponent", properties: { codeGuid: "Holder" } }] }),
    ]);
    expect(errors).toEqual([]);
    // Begin Play's collection ran at the end of the first tick: the second tick reads both fields.
    expect(values.slice(-2)).toEqual(["Actor true", "ActorComponent true"]);
  });

  it("runs click with no component when a pointer names none of a Scene Layer actor's buttons, as an unbound Event On Click", async () => {
    const run = async (scripts: ScriptBundleEntry[]) => {
      const layer = createDefaultSceneLayer();
      // Two buttons and a pointer that names neither: the overlay sends the actor its click without a component.
      const components: SerializedComponent[] = [
        { id: "ok", classId: "2DButtonComponent", properties: {} },
        { id: "cancel", classId: "2DButtonComponent", properties: {} },
        { id: "watcher", classId: "CodeComponent", properties: { codeGuid: "Watcher" } },
      ];
      layer.actors = [createActor("panel", "Panel", { classId: "Panel", components })];
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(),
        sceneLayerLibrary: { panel: layer }, onCommand: (command) => commands.push(command) });
      try {
        await runtime.loadScripts(scripts);
        runtime.realizePlayWorld();
        const live = runtime.createSceneLayer("panel")!;
        runtime.start();
        const actorGuid = runtime.getWorld().findActor(`${live.guid}:panel`)!.guid;
        runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: live.guid, actorGuid, event: "onClick" });
        // A pointer that names a button still sends it as that component.
        runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: live.guid, actorGuid, event: "onClick", componentId: "ok" });
        return observations(commands);
      } finally {
        runtime.stop();
      }
    };
    // A Code Component on the actor hears its owner's buttons, never an invoke that names no component.
    const watcher = await compiled([{ name: "Watcher", parent: "ActorComponent", source: `export default class Watcher extends ActorComponent {
  override click(component: ActorComponent | null) {
    this.ctx.log("log", "Component", \`watcher \${component === null ? "none" : component.guid}\`);
  }
}
` }]);
    const graph = await run([...watcher, graphClass("Panel", "SceneLayerActor", [
      { eventType: "flow.event.onClick", componentId: "", literal: "clicked" },
      { eventType: "flow.event.onClick", componentId: "ok", literal: "clicked" },
    ])]);
    const code = await run([...watcher, ...await compiled([{ name: "Panel", parent: "SceneLayerActor", source: `export default class Panel extends SceneLayerActor {
  override click(component: ActorComponent | null) {
    this.log("clicked");
    this.ctx.log("log", "Component", \`panel \${component === null ? "none" : component.guid}\`);
  }
}
` }])]);
    expect(graph.errors).toEqual([]);
    expect(code.errors).toEqual([]);
    expect(graph.values).toEqual(["clicked", "clicked"]);
    expect(code.values).toEqual(graph.values);
    expect(graph.components).toEqual(["watcher ok"]);
    expect(code.components).toEqual(["panel none", "panel ok", "watcher ok"]);
  });

  it("never runs a component event method for a host invoke of another event that names no component", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playScene: { ...createDefaultScene(), actors: [createActor("board", "Board", { classId: "Board" })] } });
    try {
      await runtime.loadScripts(await compiled([{ name: "Board", parent: "Actor", source: `export default class Board extends Actor {
  override textChanged(text: string, component: ActorComponent) { this.log("text", text); }
  override beginOverlap(instigator: Actor, component: ActorComponent) { this.log("overlap"); }
}
` }]));
      await runtime.realizePlayWorld();
      runtime.start();
      const board = runtime.getWorld().findActor("board")!;
      runtime.invokeScriptEvent("Board", "onTextChanged", board, { text: "x" });
      runtime.invokeScriptEvent("Board", "onBeginOverlap", board, { instigator: board });
      expect(observations(commands).values).toEqual([]);
    } finally {
      runtime.stop();
    }
  });
});
