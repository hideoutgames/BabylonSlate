import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, type InputAssetDefinition } from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { compileGraph, type GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const inputAssets: InputAssetDefinition[] = [{
  guid: "move", name: "Move", type: "InputAxis", valueType: "2d",
  bindings: [{ id: "right", device: "key", code: "KeyD", component: "x", digitalValue: 0.6 }],
}];

function movementGraph() {
  const registry = createDefaultNodeRegistry();
  const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode => ({
    id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties),
  });
  const call = (id: string, name: string) => {
    const definition = engineScriptApiFor("MovementComponent")!.functions!.find((entry) => entry.name === name)!;
    return node(id, "functions.call", {
      classId: "MovementComponent", functionName: name, runtime: definition.runtime, pins: definition.pins,
    });
  };
  const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) => ({
    id: `${sourceNodeId}-${sourcePinId}-${targetNodeId}-${targetPinId}`,
    sourceNodeId, sourcePinId, targetNodeId, targetPinId,
  });
  return compileGraph({
    id: "input-movement", kind: "event",
    nodes: [
      node("axis", "input.axisEvent", { valueType: "2d", "default:binding": { Input: { Name: "Move", Asset: "move" } } }),
      node("motor", "variables.get", {
        variableName: "Movement", componentId: "motor", typeId: "object", typeClassId: "MovementComponent", implicitSelf: true,
      }),
      node("heading", "variables.set", {
        variableName: "Input Yaw", propertyKey: "inputYaw", classId: "MovementComponent", typeId: "float", "default:value": 90,
      }),
      call("convert", "Convert Input"),
      call("apply", "Set Movement Input"),
      call("release", "Set Movement Input"),
    ],
    edges: [
      edge("axis", "held", "heading", "execIn"),
      edge("heading", "execOut", "convert", "exec"),
      edge("axis", "value", "convert", "input"),
      edge("convert", "then", "apply", "exec"),
      edge("convert", "direction", "apply", "direction"),
      edge("axis", "released", "release", "exec"),
      ...["heading", "convert", "apply", "release"].map((id) => edge("motor", "value", id, "target")),
    ],
  }, { assetGuid: "hero-controls", registry });
}

describe("Movement input graphs", () => {
  it.each(["3d", "2d"] as const)("converts held input and clears it on release in %s, leaving unwired actors still", async (kind) => {
    const component = {
      id: "motor", classId: "MovementComponent",
      properties: { gravityScale: 0, maxSpeed: 400, acceleration: 60000, braking: 60000, airControl: 1, deadZone: 0.2, inputScale: 0.5 },
    };
    const commands: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, dt: 0.1,
      physicsWorld: kind, inputAssets, onCommand: (command) => commands.push(command.type),
      playScene: {
        name: "Graph Movement", viewportMode: kind,
        settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, folders: [],
        actors: [
          createActor("hero", "Hero", { classId: "Hero", components: [
            component,
            { id: "visual", classId: "MeshComponent", properties: { meshKind: "box", collisionMode: "none" } },
          ] }),
          createActor("unwired", "Unwired", {
            transform: { position: [1000, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            components: [{ ...component, id: "unwired-motor" }],
          }),
        ],
      },
    });
    try {
      await runtime.loadScripts([{ assetGuid: "hero-controls", classId: "Hero", parentClassId: "Actor", ...movementGraph() }]);
      runtime.realizePlayWorld();
      runtime.start();
      const hero = runtime.getWorld().findActor("hero")!;
      const unwired = runtime.getWorld().findActor("unwired")!;
      runtime.tick();
      expect(hero.transform.position).toEqual({ x: 0, y: 0, z: 0 });
      commands.length = 0;
      runtime.pushInput([{ kind: "key", tick: 1, code: "KeyD", phase: "down" }]);
      for (let i = 0; i < 3; i++) runtime.tick();
      // (0.6 - 0.2) / (1 - 0.2) * 0.5 * 4 m/s = 1 m/s, in centimetres.
      expect(hero.transform.position.x).toBeCloseTo(kind === "2d" ? 30 : 0);
      expect(hero.transform.position.z).toBeCloseTo(kind === "3d" ? -30 : 0);
      expect(unwired.transform.position).toEqual({ x: 1000, y: 0, z: 0 });
      // Per-tick steering property writes must not reassign the actor's visual mesh.
      expect(commands).not.toContain("assignMesh");
      runtime.pushInput([{ kind: "key", tick: 4, code: "KeyD", phase: "up" }]);
      const releasedAt = { ...hero.transform.position };
      for (let i = 0; i < 4; i++) runtime.tick();
      expect(hero.transform.position.x).toBeCloseTo(releasedAt.x);
      expect(hero.transform.position.z).toBeCloseTo(releasedAt.z);
      expect(hero.components[0]!.getVariable("speed")).toBe(0);
    } finally {
      runtime.stop();
    }
  });
});

describe("Movement event graphs", () => {
  /** Event On Movement Started, Stopped, Jumped, Left Ground and Landed, each logging its Velocity. */
  function eventsScript() {
    const registry = createDefaultNodeRegistry();
    const events = ["Started", "Stopped", "Jumped", "LeftGround", "Landed"];
    return compileClassScript({ registry, classId: "Hero", graph: {
      id: "movement-events", kind: "event",
      nodes: events.flatMap((event) => [
        graphNode(registry, event, `flow.event.movement${event}`, { componentId: "motor" }),
        graphNode(registry, `${event}-log`, "debug.log", { category: event }),
      ]),
      edges: events.flatMap((event) => [wire(event, "execOut", `${event}-log`, "execIn"), wire(event, "velocity", `${event}-log`, "message")]),
    } });
  }

  it.each([
    ["3d", "its own capsule"], ["2d", "its own capsule"], ["3d", "a dynamic Rigid Body"], ["2d", "a dynamic Rigid Body"],
  ] as const)("runs each event once as a %s actor moved by %s lands, runs, jumps, walks off a ledge and stops", async (kind, mover) => {
    const box = (hx: number, hy: number) => kind === "2d"
      ? { kind: "box2d", halfExtents: { x: hx, y: hy } } : { kind: "box", halfExtents: { x: hx, y: hy, z: 500 } };
    const block = (id: string, x: number, y: number, hx: number) => createActor(id, id, {
      transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [
        { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
        { id: `${id}-shape`, classId: "ColliderComponent", properties: { shape: box(hx, 50) } },
      ],
    });
    const seen: Array<{ category: string; message: string }> = [];
    const runtime = createInProcessRuntime({
      seed: 1, dt: 1 / 60, physicsWorld: kind,
      onCommand: (command) => { if (command.type === "log") seen.push({ category: command.category ?? "", message: command.message }); },
      playScene: {
        name: "Events", viewportMode: kind, folders: [], settings: { ...createDefaultSceneSettings(), physicsWorld: kind },
        actors: [
          block("ledge", 0, -50, 1000), block("low", 3000, -350, 4000),
          createActor("hero", "Hero", { classId: "Hero", transform: { position: [0, 92, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
            { id: "motor", classId: "MovementComponent", properties: {} },
            ...(mover === "a dynamic Rigid Body" ? [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } }] : []),
          ] }),
        ],
      },
    });
    try {
      await runtime.loadScripts([eventsScript()]);
      await runtime.realizePlayWorld();
      await runtime.loadPhysics();
      runtime.start();
      const hero = runtime.getWorld().findActor("hero")!;
      const motor = hero.components.find((component) => component.classId === "MovementComponent")!;
      const send = (name: string, args: Record<string, unknown> = {}) =>
        (runtime as unknown as { movement: { invoke(...call: unknown[]): unknown } }).movement.invoke(motor, name, args);
      const tick = (count: number) => { for (let i = 0; i < count; i++) runtime.tick(); };
      const events = () => seen.splice(0).filter((line) => /^(Started|Stopped|Jumped|LeftGround|Landed)$/.test(line.category)).map((line) => line.category);

      tick(20);
      // An actor that starts on the ground lands in the first moments of Play.
      expect(events()).toEqual(["Landed"]);
      send("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
      tick(20);
      expect(events()).toEqual(["Started"]);
      send("jumpMovement");
      tick(90);
      expect(events()).toEqual(["Jumped", "LeftGround", "Landed"]);
      // Off the ledge at x = 1000, 300 units down.
      tick(100);
      expect(hero.transform.position.y).toBeLessThan(-200);
      expect(events()).toEqual(["LeftGround", "Landed"]);
      send("setMovementInput", { direction: { x: 0, y: 0, z: 0 } });
      tick(30);
      expect(events()).toEqual(["Stopped"]);
    } finally {
      runtime.stop();
    }
  });
});
