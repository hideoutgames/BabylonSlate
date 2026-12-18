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

type PlayOptions = {
  /** The output the Print after the node shows, through `via` (Is Valid, Array Length), instead of "after". */
  show?: { pin: string; via: string };
  /** A node wired into `pin` of the subject, from its `out`. */
  wire?: { pin: string; typeId: string };
};

/**
 * Plays `subject` (one node with every required input left empty unless `properties` sets it) from Tick for three
 * frames, followed by a Print through `then`: what Compiler Results says about the empty input, the Output Log lines,
 * the Session Report diagnostics and the prints.
 */
async function playEmpty(typeId: string, then = "execOut", properties: Record<string, unknown> = {}, options: PlayOptions = {}) {
  const registry = createDefaultNodeRegistry();
  const graph: LogicGraph = {
    id: "event-graph",
    kind: "event",
    nodes: [
      node(registry, "tick", "flow.event.tick"),
      node(registry, "subject", typeId, properties),
      node(registry, "print", "debug.print", options.show ? {} : { "default:value": "after" }),
      ...(options.show ? [node(registry, "show", options.show.via)] : []),
      ...(options.wire ? [node(registry, "source", options.wire.typeId)] : []),
    ],
    // A pure subject is pulled by the Print it feeds.
    edges: [
      ...(registry.get(typeId)!.pure
        ? [edge("tick", "execOut", "print", "execIn")]
        : [edge("tick", "execOut", "subject", "execIn"), edge("subject", then, "print", "execIn")]),
      ...(options.show ? [edge("subject", options.show.pin, "show", options.show.via === "array.length" ? "array" : "target"), edge("show", "out", "print", "value")] : []),
      ...(options.wire ? [edge("source", "out", "subject", options.wire.pin)] : []),
    ],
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
      prints: commands.flatMap((command) => command.type === "print" ? [command.message] : []),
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
    expect(result.prints).toHaveLength(3);
  });

  it.each([
    ["Attach Actor with no Parent", "actor.attach", "execOut",
      "\"Parent\" on Attach Actor is not connected, so the node reads None. Wire an object into it."],
    ["Play Sound with no Sound", "audio.play", "execOut",
      "\"Asset\" on Play Sound has no asset chosen, so the node plays nothing. Choose one or wire one in."],
    ["For Each with no Array", "flow.forEach", "completed",
      "\"Array\" on For Each is not connected, so the node reads an empty Array. Wire a value into it."],
  ])("runs %s without an error, and Play continues: a warning", async (_name, typeId, then, message) => {
    const result = await playEmpty(typeId, then);
    expect(result.missing).toEqual([["warning", message]]);
    expect(result.errors).toEqual([]);
    expect(result.reported).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  it("stops the event of Create Scene Layer with no asset: an error", async () => {
    const result = await playEmpty("scene-layer.create");
    expect(result.missing).toEqual([[
      "error", "\"Asset\" on Create Scene Layer has no asset chosen, so the node cannot create a Scene Layer: it fails and stops its event. Choose one or wire one in.",
    ]]);
    // The node throws each frame, so the Print after it never runs.
    expect(result.reported).toEqual(Array(3).fill("Scene Layer  could not be prepared"));
    expect(result.prints).toEqual([]);
  });

  it("warns about a Play Sound pick cleared to nothing exactly as about one never chosen", async () => {
    const result = await playEmpty("audio.play", "execOut", { "default:asset": "" });
    expect(result.missing).toEqual([[
      "warning", "\"Asset\" on Play Sound has no asset chosen, so the node plays nothing. Choose one or wire one in.",
    ]]);
    expect(result.errors).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  const spawnedNothing = "Hero: \"Class ID\" on Spawn Actor has no Class, so the node spawned nothing and its Out is None. Choose a Class, or check the Class wired into it.";

  it.each([
    ["never chosen", {}],
    ["cleared", { "default:classId": "" }],
  ])("refuses Spawn Actor with a Class %s: an error, and in Play it spawns nothing, outputs None and reports it once", async (_name, properties) => {
    const result = await playEmpty("actor.spawn", "execOut", properties, { show: { pin: "out", via: "actor.isValid" } });
    expect(result.missing).toEqual([[
      "error", "\"Class ID\" on Spawn Actor has no Class chosen, so the node cannot spawn anything. Choose a Class.",
    ]]);
    expect(result.prints).toEqual(["false", "false", "false"]);
    expect(result.errors).toEqual([spawnedNothing]);
    expect(result.reported).toEqual([spawnedNothing, spawnedNothing, spawnedNothing]);
  });

  it("spawns nothing from a wired Class that is None as the node runs, and reports it once", async () => {
    const result = await playEmpty("actor.spawn", "execOut", {}, { show: { pin: "out", via: "actor.isValid" }, wire: { pin: "classId", typeId: "select.class" } });
    expect(result.prints).toEqual(["false", "false", "false"]);
    expect(result.errors).toEqual([spawnedNothing]);
  });

  it("finds nothing with Get All Actors Of Class and no Class: a warning, never every Actor", async () => {
    const result = await playEmpty("actor.getAllOfClass", undefined, {}, { show: { pin: "out", via: "array.length" } });
    expect(result.missing).toEqual([[
      "warning", "\"Class\" on Get All Actors Of Class has no Class chosen, so the node finds nothing. Choose a Class.",
    ]]);
    // The running Hero is an Actor, so a fallback to the base Class would find it.
    expect(result.prints).toEqual(["0", "0", "0"]);
    expect(result.errors).toEqual([]);
  });
});
