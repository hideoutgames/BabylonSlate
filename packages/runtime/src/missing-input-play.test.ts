import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { compileGraph, validateGraphs, type GraphNode, type LogicGraph, type NodeRegistry } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";

function node(registry: NodeRegistry, id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}
const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
  ({ id: `${sourceNodeId}.${sourcePinId}->${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });

/**
 * Plays `subject` (one node with every required input left empty) from Tick for three frames, followed by a Print
 * through `then`: what Compiler Results says about the empty input, the Output Log lines and the prints.
 */
async function playEmpty(typeId: string, then = "execOut") {
  const registry = createDefaultNodeRegistry();
  const graph: LogicGraph = {
    id: "event-graph",
    kind: "event",
    nodes: [
      node(registry, "tick", "flow.event.tick"),
      node(registry, "subject", typeId),
      node(registry, "print", "debug.print", { "default:value": "after" }),
    ],
    edges: [edge("tick", "execOut", "subject", "execIn"), edge("subject", then, "print", "execIn")],
  };
  const missing = validateGraphs([graph], { assetGuid: "hero-asset" }, { registry })
    .filter((entry) => entry.code === "pin.missing_input")
    .map((entry) => [entry.severity, entry.message]);
  const compiled = compileGraph(graph, { assetGuid: "hero-asset", registry, className: "Hero" });
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command) });
  try {
    await runtime.loadScripts([{ assetGuid: "hero-asset", classId: "Hero", source: compiled.source,
      anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
    runtime.spawnScriptedActor({ classId: "Hero" });
    runtime.start();
    for (let frame = 0; frame < 3; frame++) {
      runtime.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return {
      missing,
      /** Output Log errors. */
      errors: commands.flatMap((command) => command.type === "log" && command.severity === "error" ? [command.message] : []),
      /** What reaches the Session Report, one entry per frame (the report counts them). */
      reported: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []),
      prints: commands.filter((command) => command.type === "print").length,
    };
  } finally {
    runtime.stop();
  }
}

describe("an empty required input in Play", () => {
  it("skips a node whose Target is empty where Self does not apply, reports it once, and Play continues: a warning", async () => {
    const result = await playEmpty("actor.finishDeferredSpawn");
    expect(result.missing).toEqual([[
      "warning", "\"Actor\" on Finish Deferred Spawn Actor is not connected, so the node does nothing. Wire an object into it.",
    ]]);
    const report = "Hero: \"Actor\" on Finish Deferred Spawn Actor is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.";
    // One Output Log line; each frame reaches the Session Report, which counts them in one entry.
    expect(result.errors).toEqual([report]);
    expect(result.reported).toEqual([report, report, report]);
    expect(result.prints).toBe(3);
  });

  it.each([
    ["Attach Actor with no Parent", "actor.attach", "execOut",
      "\"Parent\" on Attach Actor is not connected, so the node reads None. Wire an object into it."],
    ["Spawn Actor with no Class", "actor.spawn", "execOut",
      "\"Class ID\" on Spawn Actor has no Class chosen, so the node uses Actor. Choose one or wire one in."],
    ["Play Sound with no Sound", "audio.play", "execOut",
      "\"Asset\" on Play Sound has no asset chosen, so the node runs without one. Choose one or wire one in."],
    ["For Each with no Array", "flow.forEach", "completed",
      "\"Array\" on For Each is not connected, so the node reads an empty Array. Wire a value into it."],
  ])("runs %s without an error, and Play continues: a warning", async (_name, typeId, then, message) => {
    const result = await playEmpty(typeId, then);
    expect(result.missing).toEqual([["warning", message]]);
    expect(result.errors).toEqual([]);
    expect(result.reported).toEqual([]);
    expect(result.prints).toBe(3);
  });

  it("stops the event of Create Scene Layer with no asset: an error", async () => {
    const result = await playEmpty("scene-layer.create");
    expect(result.missing).toEqual([[
      "error", "\"Asset\" on Create Scene Layer has no asset chosen, so the node fails when it runs and stops its event. Choose one or wire one in.",
    ]]);
    // The node throws each frame, so the Print after it never runs.
    expect(result.reported).toEqual(Array(3).fill("Scene Layer  could not be prepared"));
    expect(result.prints).toBe(0);
  });
});
