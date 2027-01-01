import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { compileGraph, type GraphNode, type LogicGraph, type NodeRegistry } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { SessionDiagnosticAggregator } from "./diagnostics";
import { createOutputHostBindings } from "./runtime-host-output";

function node(registry: NodeRegistry, id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}
const edge = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
  ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });

// The worker clones a queued command when the batch is flushed, after the pump has
// run on; these tests keep the emitted object and look at it afterwards to see what
// that clone would carry.
describe("output commands are detached from script state at emit", () => {
  it("sends a Draw Debug Line start read from Get Actor Location as it was before Set Actor Location moved the Actor", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "location", "transform.getLocation"),
        node(registry, "draw", "debug.drawLine"),
        node(registry, "move", "transform.setLocation", { "default:location": { x: 50, y: 0, z: 0 } }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "draw", "execIn"),
        edge("e2", "draw", "execOut", "move", "execIn"),
        edge("e3", "self", "out", "location", "target"),
        edge("e4", "location", "out", "draw", "start"),
        edge("e5", "self", "out", "move", "target"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "painter-asset", registry });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "painter-asset", classId: "Painter", source: compiled.source,
        anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
      const actor = runtime.spawnScriptedActor({ classId: "Painter" })!;
      runtime.start();
      runtime.tick();
      expect(actor.transform.position.x).toBe(50);
      const draw = commands.find((command) => command.type === "debugDraw");
      expect(draw).toMatchObject({ kind: "line", start: { x: 0, y: 0, z: 0 } });
    } finally {
      runtime.stop();
    }
  });

  it("reports a wired empty reference once, at the node that met it, counts each later tick in one Session Report entry, and skips the node", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "find", "actor.getOfClass", { "default:classId": "Ghost" }),
        node(registry, "destroy", "actor.destroy", { title: "Destroy Actor" }),
      ],
      edges: [
        edge("e1", "tick", "execOut", "destroy", "execIn"),
        edge("e2", "find", "out", "destroy", "target"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "painter-asset", registry, className: "Painter" });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "painter-asset", classId: "Painter", source: compiled.source,
        anchors: compiled.anchors, entryPoints: compiled.entryPoints }]);
      const actor = runtime.spawnScriptedActor({ classId: "Painter" })!;
      runtime.start();
      runtime.tick();
      runtime.tick();
      runtime.tick();
      const message = "Painter: \"Target\" on Destroy Actor is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.";
      // Not Self: the running actor survives. The Output Log gets one line; every tick still reaches the diagnostics,
      // so the editor's Session Report entry counts it.
      expect(actor.destroyed).toBe(false);
      expect(commands.filter((command) => command.type === "log")).toEqual([
        expect.objectContaining({ severity: "error", category: "Script", message }),
      ]);
      const reports = commands.flatMap((command) => command.type === "diagnostic" ? [command] : []);
      expect(reports.map((command) => [command.code, command.nodeId, command.message])).toEqual([
        ["runtime.nullAccess", "destroy", message],
        ["runtime.nullAccess", "destroy", message],
        ["runtime.nullAccess", "destroy", message],
      ]);
      // The editor's Session Report merges the reports it receives as the runtime's does.
      const report = new SessionDiagnosticAggregator();
      for (const { code, assetGuid, nodeId, severity, frameId } of reports) {
        report.push({ code, message, assetGuid, nodeId, severity: severity ?? "error", frameId: frameId ?? 0 });
      }
      expect(report.entries().map((entry) => [entry.code, entry.nodeId, entry.count])).toEqual([["runtime.nullAccess", "destroy", 3]]);
      expect(runtime.getDiagnostics().entries().map((entry) => [entry.code, entry.nodeId, entry.count]))
        .toEqual([["runtime.nullAccess", "destroy", 3]]);
    } finally {
      runtime.stop();
    }
  });

  it("sends whatever Code prints or logs as text: a number as a key ended the editor's page, and an object cannot cross to it", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "talker-asset", classId: "Talker", anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
        source: `export function begin(ctx) {
          ctx.print(5, 6000); ctx.print("plain", "score", 1); ctx.print(ctx.self, undefined, 1); ctx.print([1, 2], null, 1);
          ctx.log("log", 7, 42); ctx.log("log", "Kit", { self: ctx.self });
        }` }]);
      runtime.spawnScriptedActor({ classId: "Talker" });
      const prints = commands.flatMap((command) => command.type === "print" ? [[command.message, command.key]] : []);
      const logs = commands.flatMap((command) => command.type === "log" ? [[command.category, command.message]] : []);
      expect([prints.length, prints[0], prints[1], prints[3]]).toEqual([4, ["5", "6000"], ["plain", "score"], ["[1, 2]", ""]]);
      expect([logs.length, logs[0]]).toEqual([2, ["7", "42"]]);
      expect([...prints, ...logs].flat().filter((value) => typeof value !== "string")).toEqual([]);
      // As a worker sends them.
      expect(() => structuredClone(commands)).not.toThrow();
    } finally { runtime.stop(); }
  });

  it("sends a Print String color as it was when printed", () => {
    const emitted: CommandMessage[] = [];
    const bindings = createOutputHostBindings({ frameId: () => 1, tickIndex: () => 1, anchors: new Map(),
      recordDiagnostic: () => {}, recordPrint: () => {}, emit: (command) => emitted.push(command), stopped: () => false });
    const color = { x: 1, y: 0.5, z: 0.25, w: 1 };
    bindings.print("hello", "key", 2, color);
    color.x = 0;
    expect(emitted[0]).toMatchObject({ type: "print", color: { x: 1, y: 0.5, z: 0.25, w: 1 } });
  });
});
