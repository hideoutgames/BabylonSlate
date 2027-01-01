import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, joystick2DValue, parseJoystick2DProperties } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { createDefaultNodeRegistry, JOYSTICK_2D_MOVEMENT_VECTOR_NODE_ID } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

it("realizes a joystick with its component transform, independent materials, and axis configuration in the layer", () => {
  const hud = createDefaultSceneLayer();
  hud.actors = [createActor("controls", "Controls", { classId: "SceneLayerActor", components: [{
    id: "stick", classId: "2DJoystickComponent", parentId: null,
    transform: { position: [2, -3, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] },
    properties: { backgroundMaterialGuid: "base", joystickMaterialGuid: "thumb", horizontalControl: "dpad-x", radius: 300 },
  }] })];
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    playScene: createDefaultScene(), sceneLayerLibrary: { hud }, onCommand: command => commands.push(command) });
  try {
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const assignment = commands.find(command => command.type === "assignMesh" && command.actorGuid === `${layer?.guid}:controls`);
    expect(assignment).toMatchObject({ type: "assignMesh", sceneLayerId: layer?.guid, hitTest: "block", parts: [{
      componentId: "stick", meshKind: "2djoystick", position: [2, -3, 0], scale: [2, 2, 1],
      joystick: { backgroundMaterialGuid: "base", joystickMaterialGuid: "thumb", radius: 300, horizontalControl: "dpad-x", verticalControl: "joystick-y" },
    }] });
  } finally { runtime.stop(); }
});

describe("Movement Vector 2D", () => {
  const MOVE = { guid: "Move", type: "InputAxis" as const, name: "Move", valueType: "2d" as const, bindings: [
    { id: "touch-x", device: "touch" as const, code: "joystick-x", component: "x" as const },
    { id: "touch-y", device: "touch" as const, code: "joystick-y", component: "y" as const },
  ] };
  /** The stick's actor Class: each Event Tick logs the Movement Vector 2D it reads. */
  const reader: CompiledScript = {
    assetGuid: "stick-reader", classId: "StickReader", parentClassId: "SceneLayerActor", anchors: [],
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    source: `export function onTick(ctx) {
      const stick = ctx.self.components.find((component) => component.classId === "2DJoystickComponent");
      const value = ctx.$getVariableFrom(stick, "movementVector2D");
      ctx.self.setVariable("seen", [...(ctx.self.getVariable("seen") ?? []), [value.x, value.y]]);
    }`,
  };

  async function joystickRuntime(properties: Record<string, unknown> = {}, script: CompiledScript = reader) {
    const hud = createDefaultSceneLayer();
    hud.actors = [createActor("controls", "Controls", { classId: script.classId, components: [{
      id: "stick", classId: "2DJoystickComponent", parentId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, properties,
    }] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { hud }, inputAssets: [MOVE] });
    await runtime.loadScripts([script]);
    runtime.realizePlayWorld();
    runtime.start();
    const layer = runtime.createSceneLayer("hud", 0)!;
    const actor = runtime.getWorld().findActor(`${layer.guid}:controls`)!;
    const stick = actor.components.find((component) => component.classId === "2DJoystickComponent")!;
    let tick = 0;
    /** One tick whose input holds the two controls at these values, as the renderer sends them. */
    const push = (x: number, y: number, controls = ["joystick-x", "joystick-y"]) => {
      runtime.pushInput([{ kind: "touchAxis", tick, controlId: controls[0]!, value: x },
        { kind: "touchAxis", tick, controlId: controls[1]!, value: y }]);
      runtime.tick();
      tick++;
    };
    const vector = () => stick.getVariable("movementVector2D");
    const seen = () => (actor.getVariable("seen") as number[][] | undefined)?.at(-1);
    return { runtime, actor, stick, push, vector, seen };
  }

  it("is the stick's value in Event Tick of the same tick, equal to an Input Axis bound to its two controls", async () => {
    const { runtime, push, vector, seen } = await joystickRuntime();
    try {
      // The renderer's value for a push up and to the right, past the Dead Zone: layer units are y-up.
      const pushed = joystick2DValue(45, 60, parseJoystick2DProperties({}));
      expect(pushed.y).toBeGreaterThan(0);
      push(pushed.x, pushed.y);
      expect(vector()).toEqual({ x: pushed.x, y: pushed.y });
      expect(runtime.getResolvedInput().axes2D.Move).toEqual({ x: pushed.x, y: pushed.y });
      expect(seen()).toEqual([pushed.x, pushed.y]);
      // Inside the Dead Zone the renderer sends zero.
      const resting = joystick2DValue(5, 0, parseJoystick2DProperties({}));
      push(resting.x, resting.y);
      expect(vector()).toEqual({ x: 0, y: 0 });
      expect(seen()).toEqual([0, 0]);
    } finally { runtime.stop(); }
  });

  it("reads centred in Scene Only, whatever the renderer last sent, and the stick again once controls take input", async () => {
    const modes: CompiledScript = {
      ...reader,
      source: `${reader.source}
      export function sceneOnly(ctx) { ctx.setInputMode("Scene Only"); }
      export function both(ctx) { ctx.setInputMode("Scene & Layers"); }`,
      entryPoints: [...reader.entryPoints, { name: "sceneOnly", event: "SceneOnly", isAsync: false }, { name: "both", event: "Both", isAsync: false }],
    };
    const { runtime, actor, push, vector } = await joystickRuntime({}, modes);
    try {
      push(0.8, -0.2);
      expect(vector()).toEqual({ x: 0.8, y: -0.2 });
      runtime.invokeScriptEvent("StickReader", "SceneOnly", actor);
      runtime.tick();
      expect(vector()).toEqual({ x: 0, y: 0 });
      push(0.6, 0.6);
      expect(vector()).toEqual({ x: 0, y: 0 });
      runtime.invokeScriptEvent("StickReader", "Both", actor);
      push(0.6, 0.6);
      expect(vector()).toEqual({ x: 0.6, y: 0.6 });
    } finally { runtime.stop(); }
  });

  it("reads its own Horizontal and Vertical Axis and stays inside the unit circle", async () => {
    const { runtime, push, vector } = await joystickRuntime({ horizontalControl: "dpad-x", verticalControl: "dpad-y" });
    try {
      push(0.5, 0.5);
      expect(vector()).toEqual({ x: 0, y: 0 });
      // Two sticks sharing these controls can each hold one full axis.
      push(1, 1, ["dpad-x", "dpad-y"]);
      const shared = vector() as { x: number; y: number };
      expect(shared.x).toBeCloseTo(Math.SQRT1_2, 12);
      expect(shared.y).toBeCloseTo(Math.SQRT1_2, 12);
    } finally { runtime.stop(); }
  });

  it("returns to zero on release, while disabled or hidden, and keeps an unchanged value's object", async () => {
    const { runtime, actor, stick, push, vector } = await joystickRuntime();
    try {
      push(0.8, -0.2);
      const held = vector();
      expect(held).toEqual({ x: 0.8, y: -0.2 });
      runtime.tick();
      expect(vector()).toBe(held);
      push(0, 0);
      expect(vector()).toEqual({ x: 0, y: 0 });
      stick.setVariable("enabled", false);
      push(0.8, -0.2);
      expect(vector()).toEqual({ x: 0, y: 0 });
      stick.setVariable("enabled", true);
      runtime.tick();
      expect(vector()).toEqual({ x: 0.8, y: -0.2 });
      // A Collapsed actor (its Visibility) draws nothing and takes no input.
      actor.setVariable("visibility", "collapsed");
      runtime.tick();
      expect(vector()).toEqual({ x: 0, y: 0 });
    } finally { runtime.stop(); }
  });

  describe("read from the actor with Get 2D Joystick Movement Vector", () => {
    const registry = createDefaultNodeRegistry();
    const own = (name: string) => ({ variableName: name, typeId: "vec2", implicitSelf: true });
    /** Begin Play stores the stick in First; each Event Tick stores it in Direct, and an unwired Target's in Nobody. */
    const graphReader = compileClassScript({
      registry, classId: "GraphStickReader", parentClassId: "SceneLayerActor",
      variables: ["First", "Direct", "Nobody"].map((name) => ({ name, type: "vec2", defaultValue: { x: 9, y: 9 } })),
      graph: { id: "event-graph", kind: "event", nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "tick", "flow.event.tick"),
        graphNode(registry, "self", "actor.getSelf"),
        graphNode(registry, "read", JOYSTICK_2D_MOVEMENT_VECTOR_NODE_ID),
        graphNode(registry, "unwired", JOYSTICK_2D_MOVEMENT_VECTOR_NODE_ID),
        graphNode(registry, "first", "variables.set", own("First")),
        graphNode(registry, "direct", "variables.set", own("Direct")),
        graphNode(registry, "nobody", "variables.set", own("Nobody")),
      ], edges: [
        wire("self", "out", "read", "target"),
        wire("begin", "execOut", "first", "execIn"),
        wire("read", "out", "first", "value"),
        wire("tick", "execOut", "direct", "execIn"),
        wire("read", "out", "direct", "value"),
        wire("direct", "execOut", "nobody", "execIn"),
        wire("unwired", "out", "nobody", "value"),
      ] },
    });

    it("equals the component's Movement Vector 2D in Event Tick of the same tick, and is zero before its first tick and without a Target", async () => {
      const { runtime, actor, push, vector } = await joystickRuntime({}, graphReader);
      try {
        expect(actor.getVariable("$First")).toEqual({ x: 0, y: 0 });
        const pushed = joystick2DValue(45, 60, parseJoystick2DProperties({}));
        push(pushed.x, pushed.y);
        expect(vector()).toEqual({ x: pushed.x, y: pushed.y });
        expect(actor.getVariable("$Direct")).toEqual(vector());
        push(0.8, -0.2);
        expect(actor.getVariable("$Direct")).toEqual({ x: 0.8, y: -0.2 });
        expect(actor.getVariable("$Nobody")).toEqual({ x: 0, y: 0 });
      } finally { runtime.stop(); }
    });
  });
});
