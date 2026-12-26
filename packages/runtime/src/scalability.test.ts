import { describe, expect, it } from "vitest";
import { applyScalabilityPatch, defaultScalabilitySettings, normalizeRenderProjectSettings, qualityPresetPatch, resolveRenderSettings } from "@haptic/core";
import { compileGraph, validateGraphs, ENGINE_ENUMS, ENGINE_STRUCTS, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CommandMessage } from "@haptic/bridge";

const registry = createDefaultNodeRegistry();
function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties) };
}
const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
  ({ id: `${sourceNodeId}:${sourcePinId}:${targetNodeId}:${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
async function run(graph: LogicGraph) {
  expect(validateGraphs([graph], { assetGuid: "scalability-class", knownGuids: new Set([...ENGINE_ENUMS, ...ENGINE_STRUCTS].map((type) => type.id)) }, { registry }).filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    // The session starts at Medium, as a device whose Engine Settings chose it starts Play.
    renderSettings: resolveRenderSettings(normalizeRenderProjectSettings({ mode: "cel" }), applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("medium"))),
    frameCap: 30, onCommand: (command) => commands.push(command) });
  const compiled = compileGraph(graph, { registry, assetGuid: "scalability-class" });
  // A Game Subsystem hears Scalability Changed; its On Init runs when the session starts.
  await runtime.loadScripts([{ assetGuid: "scalability-class", classId: "SettingsSubsystem", parentClassId: "GameSubsystem",
    source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
  runtime.start(); runtime.tick();
  const subsystem = runtime.getWorld().getGameSubsystems().find((entry) => entry.classId === "SettingsSubsystem")!;
  return { runtime, commands, subsystem };
}
describe("compiled Class Graph scalability", () => {
  it.each([
    ["CEL", "cel", "CelShading", "scalability.setCelOutlines", "scalability.setCelShading", 3],
    ["Pixel Art", "pixelArt", "PixelArt", "scalability.setPixelArtOutlines", "scalability.setPixelArt", 2],
  ] as const)("applies native Color outline controls and round-trips effective %s through typed structures", async (_name, key, type, outlines, setter, width) => {
    const struct = (id: string, guid: string, name: string, type: string) => node(id, "struct.break", {
      structGuid: `engine:${guid}`, fields: [{ name, typeId: "struct", typeClassId: `engine:${type}` }],
    });
    const { runtime } = await run({ id: "outline-settings", kind: "event", nodes: [
      node("init", "flow.event.init"), node("outline", outlines, { "default:enabled": true, "default:color": { x: 0.2, y: 0.4, z: 0.6, w: 1 }, "default:width": width }),
      node("changed", "flow.event.scalabilityChanged"), node("effective", "scalability.getEffective"),
      struct("snapshot", "ScalabilitySnapshot", "effective", "RuntimeRenderingSettings"),
      struct("runtime", "RuntimeRenderingSettings", "render", "RenderSettings"),
      struct("render", "RenderSettings", key, type), node("roundtrip", setter),
      node("color", "struct.break", { structGuid: `engine:${type}`, fields: [{ name: "outlineColor", typeId: "color" }] }),
      node("colorRoundtrip", outlines, { "default:enabled": true, "default:width": width }),
    ], edges: [edge("init", "execOut", "outline", "execIn"), edge("changed", "execOut", "roundtrip", "execIn"),
      edge("effective", "settings", "snapshot", "in"), edge("snapshot", "effective", "runtime", "in"),
      edge("runtime", "render", "render", "in"), edge("render", key, "roundtrip", "settings"),
      edge("render", key, "color", "in"), edge("color", "outlineColor", "colorRoundtrip", "color"),
      edge("roundtrip", "execOut", "colorRoundtrip", "execIn")] });
    try {
      const snapshot = runtime.getScalability();
      expect(snapshot.requested.render[key]).toMatchObject({ outlinesEnabled: true, outlineColor: [0.2, 0.4, 0.6], outlineWidth: width });
      runtime.applyScalabilityStatus({ revision: snapshot.result.revision, status: "applied", message: "Ready", effective: snapshot.requested });
      const roundtrip = runtime.getScalability();
      expect(roundtrip.result.status).not.toBe("failed");
      expect(roundtrip.requested).toEqual(snapshot.requested);
      runtime.applyScalabilityStatus({ revision: roundtrip.result.revision, status: "applied", message: "Ready", effective: roundtrip.requested });
      expect(runtime.getScalability().result.status).toBe("applied");
      expect(runtime.getScalability().result.revision).toBe(roundtrip.result.revision);
      expect(runtime.getScalability().effective?.render[key]?.outlineColor).toEqual([0.2, 0.4, 0.6]);
    } finally { runtime.stop(); }
  });
  it.each(["low", "medium", "high", "ultra"])("executes the %s enum preset without changing artistic mode or frame cap", async (preset) => {
    const { runtime } = await run({ id: "settings", kind: "event", nodes: [node("init", "flow.event.init"), node("preset", "scalability.setPreset", { "default:preset": preset })],
      edges: [edge("init", "execOut", "preset", "execIn")] });
    try {
      expect(runtime.getScalability().requested.render.quality?.lighting.profile).toBe(preset);
      expect(runtime.getScalability().requested.render.mode).toBe("cel");
      expect(runtime.getScalability().requested.frameCap).toBe(30);
      expect(runtime.getScalability().effective).toBeNull();
    } finally { runtime.stop(); }
  });
  it("executes typed setters, emits confirmed readback through the event and shares reset with console commands", async () => {
    const { runtime, commands, subsystem } = await run({ id: "settings", kind: "event", nodes: [
      node("init", "flow.event.init"), node("cap", "scalability.setFrameCap", { "default:fps": 20 }),
      node("scale", "scalability.setRenderScale", { "default:scale": 0.5 }), node("aa", "scalability.setAntiAliasingQuality", { "default:quality": "low" }),
      node("method", "scalability.setAntiAliasingMethod", { "default:method": "fxaa" }),
      node("changed", "flow.event.scalabilityChanged"), node("log", "debug.log"),
      node("revision", "struct.break", { structGuid: "engine:ScalabilitySnapshot", fields: [{ name: "appliedRevision", typeId: "float" }] }),
      node("revisionText", "literal.toStringFloat"),
      node("resetEvent", "flow.event.custom", { name: "Restore" }), node("reset", "scalability.reset"),
    ], edges: [edge("init", "execOut", "cap", "execIn"), edge("cap", "execOut", "scale", "execIn"), edge("scale", "execOut", "aa", "execIn"), edge("aa", "execOut", "method", "execIn"),
      edge("changed", "execOut", "log", "execIn"), edge("changed", "settings", "revision", "in"), edge("revision", "appliedRevision", "revisionText", "in"), edge("revisionText", "out", "log", "message"), edge("resetEvent", "execOut", "reset", "execIn")] });
    try {
      const snapshot = runtime.getScalability();
      expect(snapshot.requested).toMatchObject({ frameCap: 20, render: { antiAliasing: { method: "fxaa" }, quality: { resolution: { scale: 0.5 }, postprocessing: { antiAliasingQuality: "low" } } } });
      runtime.applyScalabilityStatus({ revision: snapshot.result.revision, status: "applied", message: "Ready", effective: snapshot.requested });
      const logs = commands.filter((command) => command.type === "log");
      expect(logs).toHaveLength(1);
      expect(logs[0]?.message).toBe("4");
      runtime.applyScalabilityStatus({ revision: 1, status: "failed", message: "Stale failure" });
      expect(commands.filter((command) => command.type === "log")).toHaveLength(1);
      runtime.executeConsoleCommand("quality lighting budget 3");
      expect(runtime.getScalability().requested.render.quality?.lighting.maxLocalLights).toBe(3);
      runtime.invokeScriptEvent("SettingsSubsystem", "Restore", subsystem);
      expect(runtime.getScalability().requested.frameCap).toBe(30);
      // The Medium tier the session started with, not Set Render Scale's 0.5.
      expect(runtime.getScalability().requested.render.quality?.resolution.scale).toBe(0.85);
      // The project's Anti-Aliasing Method and the Medium tier's Anti-Aliasing Quality.
      expect(runtime.getScalability().requested.render.antiAliasing?.method).toBe("msaa");
      expect(runtime.getScalability().requested.render.quality?.postprocessing.antiAliasingQuality).toBe("medium");
    } finally { runtime.stop(); }
  });
  it("returns validation failures from a graph instead of changing requested settings", async () => {
    const { runtime, commands } = await run({ id: "settings", kind: "event", nodes: [node("init", "flow.event.init"),
      node("cap", "scalability.setFrameCap", { "default:fps": -10 }), node("log", "debug.log"),
      node("result", "struct.break", { structGuid: "engine:ScalabilityResult", fields: [{ name: "status", typeId: "enum", typeClassId: "engine:ScalabilityStatus" }] }),
      node("status", "enum.toString", { enumGuid: "engine:ScalabilityStatus" })],
      edges: [edge("init", "execOut", "cap", "execIn"), edge("cap", "execOut", "log", "execIn"), edge("cap", "result", "result", "in"), edge("result", "status", "status", "in"), edge("status", "out", "log", "message")] });
    try {
      expect(commands.filter((command) => command.type === "setScalability")).toHaveLength(0);
      expect(commands.find((command) => command.type === "log")?.message).toBe("failed");
      expect(runtime.getScalability().requested.frameCap).toBe(30);
    } finally { runtime.stop(); }
  });
});
