import { describe, expect, it } from "vitest";
import {
  Actor,
  ClassRegistry,
  GameInstance,
} from "@haptic/object-model";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function toScript(
  graph: LogicGraph,
  registry: NodeRegistry,
  classId: string,
): CompiledScript {
  const compiled = compileGraph(graph, { assetGuid: "cast-asset", registry });
  return {
    assetGuid: "cast-asset",
    classId,
    source: compiled.source,
    anchors: compiled.anchors,
    entryPoints: compiled.entryPoints,
  };
}

function stubServices(
  extras: Partial<ScriptHostServices> = {},
): ScriptHostServices {
  return {
    log: () => {},
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {},
    reportError: () => {},
    ...extras,
  };
}

describe("ScriptContext.isA", () => {
  it("compiled Cast runs Success for Actor ancestry and Failed for other kinds", async () => {
    const nodeRegistry = createDefaultNodeRegistry();
    const classRegistry = new ClassRegistry();
    classRegistry.register({
      id: "Hero",
      parentClassId: "Actor",
      kind: "actor",
      variables: [],
      implementedInterfaces: [],
    });
    const messages: string[] = [];
    const host = new ScriptHost(
      stubServices({
        classRegistry,
        log: (_severity, _category, message) => {
          messages.push(message);
        },
      }),
    );
    const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) => ({
      id: `${sourceNodeId}.${sourcePinId}>${targetNodeId}.${targetPinId}`,
      sourceNodeId,
      sourcePinId,
      targetNodeId,
      targetPinId,
    });
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(nodeRegistry, "begin", "flow.event.beginPlay"),
        node(nodeRegistry, "self", "actor.getSelf"),
        node(nodeRegistry, "cast", "casting.cast", {
          "default:class": "Actor",
        }),
        node(nodeRegistry, "succeeded", "debug.log", { "default:message": "succeeded" }),
        node(nodeRegistry, "failed", "debug.log", { "default:message": "failed" }),
      ],
      edges: [
        wire("begin", "execOut", "cast", "execIn"),
        wire("self", "out", "cast", "object"),
        wire("cast", "success", "succeeded", "execIn"),
        wire("cast", "failed", "failed", "execIn"),
      ],
    };
    await host.load(toScript(graph, nodeRegistry, "Hero"));
    host.invokeEvent("Hero", "onBeginPlay", new Actor({ classId: "Hero" }));
    expect(messages).toEqual(["succeeded"]);

    messages.length = 0;
    await host.load(toScript(graph, nodeRegistry, "GameInstance"));
    host.invokeEvent(
      "GameInstance",
      "onBeginPlay",
      new GameInstance({ classId: "GameInstance" }) as never,
    );
    expect(messages).toEqual(["failed"]);
  });
});
