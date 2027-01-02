import { describe, expect, it } from "vitest";
import { clearDeletedAssetRefs } from "@haptic/assets";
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
  /** The output the Print after the node shows, through `via` (Is Valid, Array Length) or as it is, instead of "after". */
  show?: { pin: string; via?: string };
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
      ...(options.show?.via ? [node(registry, "show", options.show.via)] : []),
      ...(options.wire ? [node(registry, "source", options.wire.typeId)] : []),
    ],
    // A pure subject is pulled by the Print it feeds.
    edges: [
      ...(registry.get(typeId)!.pure
        ? [edge("tick", "execOut", "print", "execIn")]
        : [edge("tick", "execOut", "subject", "execIn"), edge("subject", then, "print", "execIn")]),
      ...(options.show?.via ? [edge("subject", options.show.pin, "show", options.show.via === "array.length" ? "array" : "target"), edge("show", "out", "print", "value")] : []),
      ...(options.show && !options.show.via ? [edge("subject", options.show.pin, "print", "value")] : []),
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
      /** Output Log warnings. */
      warnings: commands.flatMap((command) => command.type === "log" && command.severity === "warning" ? [command.message] : []),
      /** The type of every other command Play sent. */
      sent: commands.flatMap((command) => ["log", "diagnostic", "print", "stats"].includes(command.type) ? [] : [command.type]),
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
      "warning", "\"Target\" on Finish Deferred Spawn Actor is not connected, so the node does nothing. Wire an object into it.",
    ]]);
    const report = "Hero: \"Target\" on Finish Deferred Spawn Actor is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.";
    // One Output Log line; each frame reaches the Session Report, which counts them in one entry.
    expect(result.errors).toEqual([report]);
    expect(result.reported).toEqual([report, report, report]);
    expect(result.prints).toHaveLength(3);
  });

  it.each([
    ["Attach Actor with no Parent", "actor.attach", "execOut",
      "\"Parent\" on Attach Actor is not connected, so the node reads None. Wire an object into it."],
    ["Play Sound Attached with no Sound", "audio.playAttached", "execOut",
      "\"Sound\" on Play Sound Attached has no asset chosen, so the node plays nothing. Choose one or wire one in."],
    ["For Each with no Array", "flow.forEach", "completed",
      "\"Array\" on For Each is not connected, so the node reads an empty Array. Wire a value into it."],
  ])("runs %s without an error, and Play continues: a warning", async (_name, typeId, then, message) => {
    const result = await playEmpty(typeId, then);
    expect(result.missing).toEqual([["warning", message]]);
    expect(result.errors).toEqual([]);
    expect(result.reported).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  it.each([
    ["Get Float Curve Object", "curveObject.getFloat", "curveAsset", { show: { pin: "object", via: "actor.isValid" } },
      ["warning", "\"Curve Asset\" on Get Float Curve Object has no asset chosen, so the node outputs None. Choose one or wire one in."]],
    ["Play Sound Attached", "audio.playAttached", "asset", {},
      ["warning", "\"Sound\" on Play Sound Attached has no asset chosen, so the node plays nothing. Choose one or wire one in."]],
    ["Create Scene Layer", "scene-layer.create", "asset", { show: { pin: "out", via: "actor.isValid" } },
      ["error", "\"Asset\" on Create Scene Layer has no asset chosen, so the node cannot create a Scene Layer. Choose one or wire one in."]],
  ] as const)("reports %s whose asset was deleted exactly as one with no asset chosen", async (_name, typeId, pinId, options, report) => {
    // What deleting the asset leaves on the node that used it.
    const used = { [`default:${pinId}`]: "11111111-1111-4111-8111-111111111111" };
    const cleared = clearDeletedAssetRefs(used, new Set(["11111111-1111-4111-8111-111111111111"])).value;
    expect((await playEmpty(typeId, "execOut", used, options)).missing).toEqual([]);
    const neverChosen = await playEmpty(typeId, "execOut", {}, options);
    expect(neverChosen.missing).toEqual([report]);
    // Compiler Results, and what Play logs, reports and prints.
    expect(await playEmpty(typeId, "execOut", cleared, options)).toEqual(neverChosen);
  });

  it("warns about a Play Sound Attached pick cleared to nothing exactly as about one never chosen", async () => {
    const result = await playEmpty("audio.playAttached", "execOut", { "default:asset": "" });
    expect(result.missing).toEqual([[
      "warning", "\"Sound\" on Play Sound Attached has no asset chosen, so the node plays nothing. Choose one or wire one in.",
    ]]);
    expect(result.errors).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  const spawnedNothing = "Hero: \"Class\" on Spawn Actor has no Class, so the node spawned nothing and its Out is None. Choose a Class, or check the Class wired into it.";

  it.each([
    ["never chosen", {}],
    ["cleared", { "default:classId": "" }],
  ])("refuses Spawn Actor with a Class %s: an error, and in Play it spawns nothing, outputs None and reports it once", async (_name, properties) => {
    const result = await playEmpty("actor.spawn", "execOut", properties, { show: { pin: "out", via: "actor.isValid" } });
    expect(result.missing).toEqual([[
      "error", "\"Class\" on Spawn Actor has no Class chosen, so the node cannot spawn anything. Choose a Class.",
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

  it("finds nothing with Get All Actors of Class and no Class: a warning, never every Actor", async () => {
    const result = await playEmpty("actor.getAllOfClass", undefined, {}, { show: { pin: "out", via: "array.length" } });
    expect(result.missing).toEqual([[
      "warning", "\"Class\" on Get All Actors of Class has no Class chosen, so the node finds nothing. Choose a Class.",
    ]]);
    // The running Hero is an Actor, so a fallback to the base Class would find it.
    expect(result.prints).toEqual(["0", "0", "0"]);
    expect(result.errors).toEqual([]);
  });

  const classReport = (pin: string, title: string, did: string) =>
    `Hero: "${pin}" on ${title} has no Class, so the node ${did}. Check the Class wired into it.`;

  it.each([
    ["Get All Actors of Class", "actor.getAllOfClass", "classId", "Class", { pin: "out", via: "array.length" }, "0", "found nothing and its Out is an empty Array"],
    ["Get Actor of Class", "actor.getOfClass", "classId", "Class", { pin: "out", via: "actor.isValid" }, "false", "found nothing and its Out is None"],
    ["Get First Component of Type", "component.getFirstOfType", "classId", "Class", { pin: "out", via: "actor.isValid" }, "false", "found nothing and its Out is None"],
    ["Get All Components of Type", "component.getAllOfType", "classId", "Class", { pin: "out", via: "array.length" }, "0", "found nothing and its Out is an empty Array"],
    ["Get Component", "component.get", "classId", "Class", { pin: "out", via: "actor.isValid" }, "false", "found nothing and its Out is None"],
    ["Has Component", "component.has", "classId", "Class", { pin: "out" }, "false", "found nothing and its Out is false"],
    ["Class Is Child of (Test Class)", "object.classIsChildOf", "testClass", "Test Class", { pin: "out" }, "false", "answered false"],
    ["Class Is Child of (Parent Class)", "object.classIsChildOf", "parentClass", "Parent Class", { pin: "out" }, "false", "answered false"],
    ["Get Assets by Class", "assetRegistry.getAssetsByClass", "class", "Class", { pin: "assets", via: "array.length" }, "0", "found nothing and its Assets and Classes are empty"],
  ] as const)("%s with a wired Class that is None finds what it finds with none, and reports it once", async (name, typeId, pinId, pin, show, printed, did) => {
    const properties = typeId === "object.classIsChildOf" ? { [`default:${pinId === "testClass" ? "parentClass" : "testClass"}`]: "Actor" } : {};
    const result = await playEmpty(typeId, undefined, properties, { show, wire: { pin: pinId, typeId: "select.class" } });
    const message = classReport(pin, name.replace(/ \(.*\)$/, ""), did);
    expect(result.prints).toEqual([printed, printed, printed]);
    expect(result.errors).toEqual([message]);
    expect(result.reported).toEqual([message, message, message]);
  });

  it("runs Cast to's Failed for a wired Class that is None, and reports it once", async () => {
    const result = await playEmpty("casting.cast", "failed", {}, { wire: { pin: "class", typeId: "select.class" } });
    const message = classReport("Class", "Cast to Object", "cast nothing and ran Failed");
    expect(result.prints).toEqual(["after", "after", "after"]);
    expect(result.errors).toEqual([message]);
    expect(result.reported).toEqual([message, message, message]);
  });

  const createdNothing = "Hero: \"Asset\" on Create Scene Layer has no asset, so the node created nothing and its Layer is None. Choose an asset, or check the asset wired into it.";

  it("refuses Create Scene Layer with no asset: an error, and in Play it creates nothing, the event goes on and it reports once", async () => {
    const result = await playEmpty("scene-layer.create", "execOut", {}, { show: { pin: "out", via: "actor.isValid" } });
    expect(result.missing).toEqual([[
      "error", "\"Asset\" on Create Scene Layer has no asset chosen, so the node cannot create a Scene Layer. Choose one or wire one in.",
    ]]);
    expect(result.prints).toEqual(["false", "false", "false"]);
    expect(result.errors).toEqual([createdNothing]);
    expect(result.warnings).toEqual([]);
  });

  const particlesNothing = "Hero: \"System\" on Spawn Particles at Location has no asset, so the node spawned nothing and its Effect is None. Choose an asset, or check the asset wired into it.";

  it.each([
    ["never chosen", {}],
    ["cleared", { "default:system": "" }],
  ])("refuses Spawn Particles with a Particle System %s: an error, and in Play it spawns nothing, outputs None and reports it once", async (_name, properties) => {
    const result = await playEmpty("particles.spawnAtLocation", "execOut", properties, { show: { pin: "effect", via: "actor.isValid" } });
    expect(result.missing).toEqual([[
      "error", "\"System\" on Spawn Particles at Location has no asset chosen, so the node cannot spawn an effect. Choose one or wire one in.",
    ]]);
    expect(result.prints).toEqual(["false", "false", "false"]);
    expect(result.errors).toEqual([particlesNothing]);
    expect(result.reported).toEqual([particlesNothing, particlesNothing, particlesNothing]);
    // Never the host's own note about a missing Particle System.
    expect(result.warnings).toEqual([]);
  });

  it("spawns no particles from a wired Particle System that is None as the node runs, and reports it once", async () => {
    const result = await playEmpty("particles.spawnAtLocation", "execOut", {},
      { show: { pin: "effect", via: "actor.isValid" }, wire: { pin: "system", typeId: "select.asset" } });
    expect(result.missing).toEqual([]);
    expect(result.prints).toEqual(["false", "false", "false"]);
    expect(result.errors).toEqual([particlesNothing]);
  });

  it("refuses Spawn Particles Attached and Spawn Decal with no asset: errors", async () => {
    expect((await playEmpty("particles.spawnAttached")).missing).toContainEqual([
      "error", "\"System\" on Spawn Particles Attached has no asset chosen, so the node cannot spawn an effect. Choose one or wire one in.",
    ]);
    const decal = await playEmpty("decals.spawn");
    expect(decal.missing).toEqual([[
      "error", "\"Material\" on Spawn Decal has no asset chosen, so the node cannot spawn a decal. Choose one or wire one in.",
    ]]);
    expect(decal.errors).toEqual([
      "Hero: \"Material\" on Spawn Decal has no asset, so the node spawned nothing. Choose an asset, or check the asset wired into it.",
    ]);
    expect(decal.prints).toHaveLength(3);
  });

  it("refuses Change Scene with no Scene: an error, and in Play it changes nothing and reports once", async () => {
    const result = await playEmpty("scene.change");
    expect(result.missing).toEqual([[
      "error", "\"Scene\" on Change Scene has no asset chosen, so the node cannot change the Scene. Choose one or wire one in.",
    ]]);
    expect(result.errors).toEqual([
      "Hero: \"Scene\" on Change Scene has no asset, so the node changed nothing. Choose an asset, or check the asset wired into it.",
    ]);
    // Not the host's "no scene asset loaded" note.
    expect(result.warnings).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  it.each([
    ["Load Class (Async)", "assets.asyncLoadClass", "Class"],
    ["Load Class (Blocking)", "assets.loadClassBlocking", "Class"],
    ["Load Asset (Async)", "assets.asyncLoad", "Asset"],
    ["Load Asset (Blocking)", "assets.loadBlocking", "Asset"],
  ])("runs Failed from %s with nothing to load: a warning", async (title, typeId, pinLabel) => {
    expect((await playEmpty(typeId, "completed")).prints).toEqual([]);
    const failed = await playEmpty(typeId, "failed");
    expect(failed.prints).toHaveLength(3);
    expect(failed.errors).toEqual([]);
    const empty = pinLabel === "Class" ? "has no Class chosen" : "has no asset chosen";
    const fix = pinLabel === "Class" ? "Choose a Class." : "Choose one or wire one in.";
    expect(failed.missing).toEqual([["warning", `"${pinLabel}" on ${title} ${empty}, so the node loads nothing and runs Failed. ${fix}`]]);
  });

  it("changes no channel with Set Channel Volume and no Channel: a warning, and it reports once", async () => {
    const result = await playEmpty("audio.setChannelVolume");
    expect(result.missing).toEqual([[
      "warning", "\"Channel\" on Set Channel Volume has no asset chosen, so the node changes nothing. Choose one or wire one in.",
    ]]);
    expect(result.sent).not.toContain("setChannelVolume");
    expect(result.errors).toEqual([
      "Hero: \"Channel\" on Set Channel Volume has no asset, so the node changed nothing. Choose an asset, or check the asset wired into it.",
    ]);
    expect(result.prints).toHaveLength(3);
  });

  it("plays no sound with Play Sound Attached and no asset: nothing reaches the audio host", async () => {
    expect((await playEmpty("audio.playAttached")).sent).not.toContain("playSound");
  });

  it("unloads nothing with Unload Asset and no asset: a warning that says so", async () => {
    const result = await playEmpty("assets.unload");
    expect(result.missing).toEqual([[
      "warning", "\"Asset\" on Unload Asset has no asset chosen, so the node unloads nothing. Choose one or wire one in.",
    ]]);
    expect(result.errors).toEqual([]);
    expect(result.prints).toHaveLength(3);
  });

  it.each([
    ["Set Material Texture Parameter", "material.setTextureParameter", "value"],
    ["Set Material Instance", "material.setMaterialInstance", "instance"],
    ["Set Capture Render Target", "render-target.setRenderTarget", "value"],
  ])("reports nothing about an empty asset on %s, which clears it", async (_title, typeId, pinId) => {
    for (const properties of [{}, { [`default:${pinId}`]: "" }]) {
      const registry = createDefaultNodeRegistry();
      const graph: LogicGraph = { id: "event-graph", kind: "event",
        nodes: [node(registry, "tick", "flow.event.tick"), node(registry, "subject", typeId, properties)],
        edges: [edge("tick", "execOut", "subject", "execIn")] };
      const diagnostics = validateGraphs([graph], { assetGuid: "hero-asset" }, { registry });
      expect(diagnostics.filter((entry) => entry.pinId === pinId)).toEqual([]);
    }
  });
});
