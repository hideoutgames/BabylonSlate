import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, type InputAssetDefinition } from "@haptic/core";
import { decodeInputEvents, encodeInputEvents } from "@haptic/input";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

describe("a gamepad's trigger in a game", () => {
  it("reaches Get Input Axis Value as far as it is pulled, and its button only past half way", async () => {
    const registry = createDefaultNodeRegistry();
    const n = (id: string, type: string, data: Record<string, unknown> = {}) => graphNode(registry, id, type, data);
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      inputAssets: [
        { guid: "gas", name: "Gas", type: "InputAxis", valueType: "1d", bindings: [{ id: "axis", device: "gamepadAxis", code: "0:5" }] },
        { guid: "fire", name: "Fire", type: "InputAction", bindings: [{ id: "button", device: "gamepadButton", code: "0:7" }] },
      ] as unknown as InputAssetDefinition[],
      playScene: { name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [createActor("car", "Car", { classId: "Car" })] },
    });
    try {
      await runtime.loadScripts([compileClassScript({
        registry, classId: "Car", variables: [{ name: "Gas", type: "float", defaultValue: 0 }] as never,
        graph: { id: "event-graph", kind: "event",
          nodes: [n("tick", "flow.event.tick"), n("axis", "input.getAxisValue", { "default:input": { Name: "Gas", Asset: "gas" }, valueType: "1d" }),
            n("set", "variables.set", { variableName: "Gas", typeId: "float", implicitSelf: true })],
          edges: [wire("tick", "execOut", "set", "execIn"), wire("axis", "value", "set", "value")] },
      })]);
      await runtime.realizePlayWorld();
      runtime.start();
      const pull = (value: number) => {
        // Over the wire to the game's worker, as every host sends a pad.
        runtime.pushInput(decodeInputEvents(encodeInputEvents([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0, 0, 0, 0], buttons: [0, 0, 0, 0, 0, 0, 0, value] }])));
        runtime.tick();
        return [runtime.getWorld().findActor("car")!.getVariable("$Gas"), runtime.getResolvedInput().actions.Fire!.held];
      };
      expect(pull(0.3)).toEqual([expect.closeTo(0.3, 6), false]);
      expect(pull(0.7)).toEqual([expect.closeTo(0.7, 6), true]);
      expect(pull(0)).toEqual([0, false]);
    } finally { runtime.stop(); }
  });
});
