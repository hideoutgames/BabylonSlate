import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, type InputAssetDefinition, type SerializedActor } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const LOOK = { Name: "Look", Asset: "look" };
const move = (dx: number, dy = 0) => ({ kind: "mouseMove", tick: 0, dx, dy }) as RawInputEvent;

/**
 * An actor that adds Look (Mouse X) to its Turn every Event Tick, copies Is Mouse Locked to Locked, and on custom events
 * LayersOnly, Both, LockOff and LockOn changes the input mode and Set Mouse Lock.
 */
async function play(code = "x", device = "mouseAxis") {
  const commands: CommandMessage[] = [];
  const event = (name: string, node: ReturnType<typeof n>) => ({
    nodes: [n(`on-${name}`, "flow.event.custom", { name }), node], edges: [wire(`on-${name}`, "execOut", node.id, "execIn")],
  });
  const events = [
    event("LayersOnly", n("layers", "input.setInputMode", { "default:mode": "Layers Only" })),
    event("Both", n("both", "input.setInputMode", { "default:mode": "Scene & Layers" })),
    event("LockOff", n("off", "input.setMouseLock", { "default:enabled": false })),
    event("LockOn", n("on", "input.setMouseLock")),
  ];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60,
    inputAssets: [{ guid: "look", name: "Look", type: "InputAxis", valueType: "1d", bindings: [{ id: "control", device, code, scale: 0.5 }] }] as unknown as InputAssetDefinition[],
    playScene: { name: "Look", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [createActor("player", "Player", { classId: "Player" }) as SerializedActor] },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([compileClassScript({
    registry, classId: "Player",
    variables: [{ name: "Turn", type: "float", defaultValue: 0 }, { name: "Locked", type: "bool", defaultValue: false }] as never,
    graph: {
      id: "event-graph", kind: "event",
      nodes: [
        n("tick", "flow.event.tick"),
        n("get", "variables.get", { variableName: "Turn", typeId: "float", implicitSelf: true }),
        n("axis", "input.getAxisValue", { "default:input": LOOK, valueType: "1d" }),
        n("add", "math.add"),
        n("set", "variables.set", { variableName: "Turn", typeId: "float", implicitSelf: true }),
        n("is-locked", "input.isMouseLocked"),
        n("set-locked", "variables.set", { variableName: "Locked", typeId: "bool", implicitSelf: true }),
        ...events.flatMap((entry) => entry.nodes),
      ],
      edges: [
        wire("tick", "execOut", "set", "execIn"), wire("get", "value", "add", "a"), wire("axis", "value", "add", "b"), wire("add", "out", "set", "value"),
        wire("set", "execOut", "set-locked", "execIn"), wire("is-locked", "locked", "set-locked", "value"),
        ...events.flatMap((entry) => entry.edges),
      ],
    },
  })]);
  await runtime.realizePlayWorld();
  runtime.start();
  const player = runtime.getWorld().findActor("player")!;
  return {
    runtime,
    call: (name: string) => runtime.invokeScriptEvent("Player", name, player),
    turn: () => player.getVariable("$Turn"),
    locked: () => player.getVariable("$Locked"),
    /** What the host was told, in order: `ask` for a script's request. */
    allowed: () => commands.flatMap((command) => command.type === "setMouseLock" ? [command.ask ? "ask" : command.allowed] : []),
  };
}

describe("mouse look", () => {
  it("turns as far for the same travel in one long frame as in many short ones", async () => {
    const slow = await play();
    const fast = await play();
    try {
      slow.runtime.pushInput([move(60), move(60)]);
      slow.runtime.frame(1 / 30);
      for (let index = 0; index < 4; index++) {
        fast.runtime.pushInput([move(30)]);
        fast.runtime.frame(1 / 120);
      }
      fast.runtime.frame(1 / 120);
      expect([slow.turn(), fast.turn()]).toEqual([60, 60]);
    } finally {
      slow.runtime.stop();
      fast.runtime.stop();
    }
  });

  it("stops for the Scene in Layers Only and goes on with the next movement after, keeping none from between", async () => {
    const { runtime, call, turn } = await play();
    try {
      runtime.pushInput([move(10)]);
      runtime.tick();
      call("LayersOnly");
      runtime.pushInput([move(100)]);
      runtime.tick();
      runtime.pushInput([move(100)]);
      runtime.tick();
      expect(turn()).toBe(5);
      call("Both");
      runtime.tick();
      expect(turn()).toBe(5);
      runtime.pushInput([move(-4)]);
      runtime.tick();
      expect(turn()).toBe(3);
    } finally { runtime.stop(); }
  });

  it("keeps no movement made while no frame runs, so a view does not whip round after a compile hold", async () => {
    const { runtime, turn } = await play();
    try {
      runtime.pause("rendering");
      runtime.pushInput([move(5000)]);
      runtime.resume("rendering");
      runtime.pushInput([move(2)]);
      runtime.tick();
      expect(turn()).toBe(1);
    } finally { runtime.stop(); }
  });

  it("tells the host on a change whether the mouse may lock: a Mouse Axis control and Set Mouse Lock", async () => {
    const { runtime, call, allowed } = await play();
    try {
      runtime.tick();
      runtime.tick();
      expect(allowed()).toEqual([true]);
      call("LockOff");
      runtime.tick();
      call("LockOn");
      runtime.tick();
      expect(allowed()).toEqual([true, false, "ask"]);
      // Asking again asks the host again: the player may have let the mouse go since.
      call("LockOn");
      expect(allowed()).toEqual([true, false, "ask", "ask"]);
    } finally { runtime.stop(); }
  });

  it("follows the bindings until a script chooses, then the script's choice", async () => {
    const { runtime, call, allowed } = await play();
    try {
      runtime.tick();
      const [binding] = runtime.inputBindings.getInputBindings!(LOOK);
      runtime.inputBindings.setInputAxisBinding!(binding!, "Gamepad1Axis2");
      runtime.tick();
      expect(allowed()).toEqual([true, false]);
      // A script may ask for the lock without a Mouse Axis control.
      call("LockOn");
      runtime.tick();
      expect(allowed()).toEqual([true, false, "ask"]);
      call("LockOff");
      runtime.inputBindings.setInputAxisBinding!(binding!, "MouseX");
      runtime.tick();
      expect(allowed()).toEqual([true, false, "ask", false]);
    } finally { runtime.stop(); }
  });

  it("never asks for the lock in a game without a Mouse Axis control, until one is bound", async () => {
    const { runtime, allowed } = await play("0:2", "gamepadAxis");
    try {
      runtime.pushInput([move(50)]);
      runtime.tick();
      expect(allowed()).toEqual([]);
      const [binding] = runtime.inputBindings.getInputBindings!(LOOK);
      runtime.inputBindings.setInputAxisBinding!(binding!, "MouseX");
      runtime.tick();
      expect(allowed()).toEqual([true]);
    } finally { runtime.stop(); }
  });

  it("reads whether the mouse is locked, in Layers Only too", async () => {
    const { runtime, call, locked } = await play();
    try {
      runtime.pushInput([{ kind: "mouseLock", tick: 0, locked: true }]);
      runtime.tick();
      expect(locked()).toBe(true);
      call("LayersOnly");
      runtime.pushInput([{ kind: "mouseLock", tick: 0, locked: false }]);
      runtime.tick();
      expect(locked()).toBe(false);
    } finally { runtime.stop(); }
  });
});
