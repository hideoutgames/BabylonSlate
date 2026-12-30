import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { type InputAssetDefinition } from "@haptic/core";
import { encodeInputEvents } from "@haptic/input";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";

type LogCommand = Extract<CommandMessage, { type: "log" }>;

const assets: InputAssetDefinition[] = [
  {
    guid: "jump",
    name: "Jump",
    type: "InputAction",
    valueType: "button",
    bindings: [{ id: "jump-key", device: "key", code: "Space" }],
  },
  {
    guid: "confirm",
    name: "Confirm",
    type: "InputAction",
    valueType: "button",
    bindings: [{ id: "confirm-key", device: "key", code: "Enter" }],
  },
  {
    guid: "move",
    name: "Move",
    type: "InputAxis",
    valueType: "2d",
    bindings: [
      {
        id: "forward",
        device: "key",
        code: "KeyW",
        component: "y",
        digitalValue: 1,
      },
    ],
  },
];
const jump = { Name: "Jump", Asset: "jump" };
const confirm = { Name: "Confirm", Asset: "confirm" };
const move = { Name: "Move", Asset: "move" };
const registry = createDefaultNodeRegistry();
const node = (
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode => ({
  id,
  typeId,
  properties,
  position: { x: 0, y: 0 },
  pins: registry.get(typeId)!.pins(properties),
});
const edge = (
  sourceNodeId: string,
  sourcePinId: string,
  targetNodeId: string,
  targetPinId: string,
) => ({
  id: `${sourceNodeId}-${sourcePinId}-${targetNodeId}-${targetPinId}`,
  sourceNodeId,
  sourcePinId,
  targetNodeId,
  targetPinId,
});
async function load(
  runtime: ReturnType<typeof createInProcessRuntime>,
  nodes: GraphNode[],
  edges: LogicGraph["edges"],
) {
  const compiled = compileGraph(
    { id: "input", kind: "event", nodes, edges },
    { assetGuid: "rebinder", registry },
  );
  await runtime.loadScripts([
    { assetGuid: "rebinder", classId: "Rebinder", ...compiled },
  ]);
  runtime.spawnScriptedActor({ classId: "Rebinder" });
}

describe("compiled runtime input rebinding", () => {
  it.each([
    ["input.resetInput", { "default:input": jump }, "Space", "KeyC"],
    ["input.resetAllBindings", {}, "Space", "Enter"],
  ])(
    "executes %s against the selected player bindings",
    async (typeId, properties, jumpKey, confirmKey) => {
      const runtime = createInProcessRuntime({
        seed: 1,
        inputAssets: assets,
      });
      runtime.inputBindings.setInputActionBinding!(
        runtime.inputBindings.getInputBindings!(jump)[0]!,
        "KeyJ",
      );
      runtime.inputBindings.setInputActionBinding!(
        runtime.inputBindings.getInputBindings!(confirm)[0]!,
        "KeyC",
      );
      await load(
        runtime,
        [
          node("begin", "flow.event.beginPlay"),
          node("reset", typeId, properties),
        ],
        [edge("begin", "execOut", "reset", "execIn")],
      );
      runtime.start();
      expect(runtime.inputBindings.getInputBindings!(jump)[0].Key).toBe(
        jumpKey,
      );
      expect(runtime.inputBindings.getInputBindings!(confirm)[0].Key).toBe(
        confirmKey,
      );
      runtime.stop();
    },
  );

  it("uses every Any Key edge to rebind and executes once per press across worker input transport", async () => {
    const logs: LogCommand[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      inputAssets: assets,
      onCommand: (command) => {
        if (command.type === "log") logs.push(command);
      },
    });
    const binding = runtime.inputBindings.getInputBindings!(jump)[0]!;
    await load(
      runtime,
      [
        node("any", "input.onAnyKeyPressed"),
        node("set", "input.setActionBinding", { "default:binding": binding }),
        node("log", "debug.log"),
      ],
      [
        edge("any", "execOut", "set", "execIn"),
        edge("any", "key", "set", "key"),
        edge("set", "execOut", "log", "execIn"),
        edge("any", "key", "log", "message"),
      ],
    );
    runtime.start();
    runtime.pushInputBuffer(
      encodeInputEvents([
        { kind: "key", tick: 0, phase: "down", code: "KeyJ" },
        { kind: "key", tick: 0, phase: "down", code: "KeyJ" },
        { kind: "key", tick: 0, phase: "up", code: "KeyJ" },
        {
          kind: "pointer",
          tick: 0,
          pointerId: 1,
          phase: "down",
          x: 10,
          y: 20,
          button: 0,
        },
      ]),
    );
    runtime.tick();
    expect(logs.map((entry) => entry.message)).toEqual(["KeyJ", "MouseLeft"]);
    expect(runtime.inputBindings.getInputBindings!(jump)[0]).toMatchObject({
      Id: binding.Id,
      Key: "MouseLeft",
    });
    runtime.tick();
    expect(runtime.getResolvedInput().inputs.jump.held).toBe(true);
    expect(logs).toHaveLength(2);
    runtime.pushInput([
      { kind: "gamepad", tick: 2, gamepadIndex: 2, axes: [], buttons: [1] },
    ]);
    runtime.tick();
    expect(runtime.inputBindings.getInputBindings!(jump)[0].Key).toBe(
      "Gamepad3Button0",
    );
    expect(logs.at(-1)?.message).toBe("Gamepad3Button0");
    runtime.stop();
  });

  it("adds axis options from a graph and restores exported modifications in another session", async () => {
    const logs: LogCommand[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      inputAssets: assets,
      onCommand: (command) => {
        if (command.type === "log") logs.push(command);
      },
    });
    await load(
      runtime,
      [
        node("begin", "flow.event.beginPlay"),
        node("add", "input.addAxisBinding", {
          "default:input": move,
          "default:key": "KeyS",
          "default:binding": { Component: "Y", DigitalValue: -1, Scale: 0.5 },
        }),
        node("remove", "input.removeAxisBinding", { "default:input": move, "default:key": "KeyW" }),
        node("export", "input.exportBindings"),
        node("log", "debug.log"),
      ],
      [
        edge("begin", "execOut", "add", "execIn"),
        edge("add", "execOut", "remove", "execIn"),
        edge("remove", "execOut", "log", "execIn"),
        edge("export", "data", "log", "message"),
      ],
    );
    runtime.start();
    runtime.pushInput([{ kind: "key", tick: 0, phase: "down", code: "KeyS" }]);
    runtime.tick();
    expect(runtime.getResolvedInput().inputs.move.value).toEqual({
      x: 0,
      y: -0.5,
    });
    const saved = logs.at(-1)!.message;
    runtime.stop();
    const restored = createInProcessRuntime({
      seed: 2,
      inputAssets: assets,
    });
    await load(
      restored,
      [
        node("begin", "flow.event.beginPlay"),
        node("import", "input.importBindings", { "default:data": saved }),
      ],
      [edge("begin", "execOut", "import", "execIn")],
    );
    restored.start();
    restored.pushInputBuffer(
      encodeInputEvents([
        { kind: "key", tick: 0, phase: "down", code: "KeyS" },
        { kind: "key", tick: 0, phase: "down", code: "KeyW" },
      ]),
    );
    restored.tick();
    expect(restored.getResolvedInput().inputs.move.value).toEqual({
      x: 0,
      y: -0.5,
    });
    restored.stop();
  });

  it("says once in the log how many changes of an Import Input Bindings the game has no place for", async () => {
    const logs: LogCommand[] = [];
    const before = createInProcessRuntime({ seed: 1, inputAssets: assets });
    before.inputBindings.setInputActionBinding!(before.inputBindings.getInputBindings!(jump)[0]!, "KeyJ");
    before.inputBindings.setInputActionBinding!(before.inputBindings.getInputBindings!(confirm)[0]!, "KeyC");
    const saved = before.inputBindings.exportBindings();
    const runtime = createInProcessRuntime({
      seed: 1,
      inputAssets: assets.filter((asset) => asset.guid !== confirm.Asset),
      onCommand: (command) => { if (command.type === "log") logs.push(command); },
    });
    await load(
      runtime,
      [node("begin", "flow.event.beginPlay"), node("import", "input.importBindings", { "default:data": saved })],
      [edge("begin", "execOut", "import", "execIn")],
    );
    runtime.start();
    expect(runtime.inputBindings.getInputBindings!(jump)[0]!.Key).toBe("KeyJ");
    expect(logs).toMatchObject([{ severity: "warning", category: "Input",
      message: "Import Input Bindings skipped 1 saved change: the game no longer has its action, axis or binding." }]);
    runtime.stop();
  });

  it("removes a key with its chords once, and moves a binding of Get Input Bindings to another key while it is held", async () => {
    const logs: LogCommand[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      inputAssets: assets.map((asset) => asset.guid !== "jump" ? asset : { ...asset, bindings: [
        { id: "jump-key", device: "key", code: "Space" },
        { id: "jump-chord", device: "key", code: "Space", modifiers: { ctrl: true } },
        { id: "jump-pad", device: "gamepadButton", code: "0:0" },
      ] }),
      onCommand: (command) => { if (command.type === "log") logs.push(command); },
    });
    const removal = { "default:input": jump, "default:key": "Space" };
    await load(
      runtime,
      [
        node("any", "input.onAnyKeyPressed"),
        node("remove", "input.removeActionBinding", removal),
        node("again", "input.removeActionBinding", removal),
        node("bindings", "input.bindings", { "default:input": move }),
        node("first", "array.get", { "default:index": 0 }),
        node("set", "input.setAxisBinding", { "default:key": "KeyT" }),
        ...["removed", "repeated", "moved"].map((id) => node(id, "debug.log", { category: id })),
      ],
      [
        edge("any", "execOut", "remove", "execIn"), edge("remove", "execOut", "removed", "execIn"), edge("remove", "success", "removed", "message"),
        edge("removed", "execOut", "again", "execIn"), edge("again", "execOut", "repeated", "execIn"), edge("again", "success", "repeated", "message"),
        edge("repeated", "execOut", "set", "execIn"), edge("bindings", "bindings", "first", "array"), edge("first", "out", "set", "binding"),
        edge("set", "execOut", "moved", "execIn"), edge("set", "success", "moved", "message"),
      ],
    );
    runtime.start();
    runtime.pushInput([{ kind: "key", tick: 0, phase: "down", code: "KeyW" }]);
    runtime.tick();
    expect(logs.map((entry) => [entry.category, entry.message])).toEqual([["removed", "true"], ["repeated", "false"], ["moved", "true"]]);
    expect(runtime.inputBindings.getInputBindings!(jump).map((binding) => binding.Key)).toEqual(["Gamepad1Button0"]);
    // W is still down but no longer moves; T takes its direction.
    runtime.tick();
    expect(runtime.getResolvedInput().inputs.move).toMatchObject({ released: true, value: { x: 0, y: 0 } });
    runtime.pushInput([{ kind: "key", tick: 2, phase: "down", code: "KeyT" }]);
    runtime.tick();
    expect(runtime.getResolvedInput().inputs.move.value).toEqual({ x: 0, y: 1 });
    runtime.stop();
  });
});

describe("compiled gamepad connection events", () => {
  it("runs Event On Gamepad Disconnected once with the index of the pad that disappeared", async () => {
    const logs: LogCommand[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => {
        if (command.type === "log") logs.push(command);
      },
    });
    await load(
      runtime,
      [
        node("connected", "input.onGamepadConnected"),
        node("disconnected", "input.onGamepadDisconnected"),
        node("logConnected", "debug.log", { category: "Connected" }),
        node("logDisconnected", "debug.log", { category: "Disconnected" }),
      ],
      [
        edge("connected", "execOut", "logConnected", "execIn"),
        edge("connected", "index", "logConnected", "message"),
        edge("disconnected", "execOut", "logDisconnected", "execIn"),
        edge("disconnected", "index", "logDisconnected", "message"),
      ],
    );
    runtime.start();
    runtime.pushInputBuffer(
      encodeInputEvents([
        { kind: "gamepad", tick: 0, gamepadIndex: 2, axes: [], buttons: [] },
      ]),
    );
    runtime.tick();
    runtime.pushInputBuffer(
      encodeInputEvents([
        { kind: "gamepadDisconnect", tick: 1, gamepadIndex: 2 },
      ]),
    );
    runtime.tick();
    runtime.tick();
    expect(
      logs
        .filter((entry) => entry.category !== "input")
        .map((entry) => [entry.category, entry.message]),
    ).toEqual([
      ["Connected", "2"],
      ["Disconnected", "2"],
    ]);
    runtime.stop();
  });
});
