import { describe, expect, it } from "vitest";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import {
  createDefaultNodeRegistry,
} from "./index";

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

describe("rotator nodes", () => {
  it("compiles Combine Rotators through ctx.combineRotators", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "combine", "rotator.combine"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "combine",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.combineRotators");
  });

  it.each([
    [{ pitch: 0, yaw: 360, roll: -180 }, { pitch: 720, yaw: 0, roll: 180 }, undefined, "true"],
    // Within the default Tolerance of 0.0001 degrees, and outside it.
    [{ pitch: 0, yaw: 359.99995, roll: 0 }, { pitch: 0, yaw: 0, roll: 0 }, undefined, "true"],
    [{ pitch: 0, yaw: 359.9995, roll: 0 }, { pitch: 0, yaw: 0, roll: 0 }, undefined, "false"],
    // A wider Tolerance accepts it.
    [{ pitch: 0, yaw: 359.9995, roll: 0 }, { pitch: 0, yaw: 0, roll: 0 }, 0.001, "true"],
    [{ pitch: 0, yaw: 10, roll: 0 }, { pitch: 0, yaw: 370.1, roll: 0 }, undefined, "false"],
  ])("Nearly Equal Rotator compares %o and %o with wrapped axes (Tolerance %s)", (a, b, tolerance, expected) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "eq", "rotator.nearlyEqual", { "default:a": a, "default:b": b, ...(tolerance === undefined ? {} : { "default:tolerance": tolerance }) }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "eq", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    const logged: string[] = [];
    onBeginPlay({
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logged.push(message),
    });
    expect(logged).toEqual([expected]);
  });

  // A boxed A read through a nullish default must stay one operand of `A - B` when B is unboxed.
  it.each([
    [{ pitch: 10, yaw: 20, roll: 30 }, "true"],
    [{ pitch: 0, yaw: 0, roll: 0 }, "false"],
  ])("Nearly Equal Rotator compares a boxed A with an unboxed Make Rotator B (B %o)", (b, expected) => {
    const registry = createDefaultNodeRegistry();
    const rotatorVar = { variableName: "Aim", typeId: "rotator", implicitSelf: true };
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "getA", "variables.get", rotatorVar),
        node(registry, "makeB", "struct.makeRotator", { "default:pitch": b.pitch, "default:yaw": b.yaw, "default:roll": b.roll }),
        node(registry, "eq", "rotator.nearlyEqual"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "log", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "getA", sourcePinId: "value", targetNodeId: "eq", targetPinId: "a" },
        { id: "e3", sourceNodeId: "makeB", sourcePinId: "out", targetNodeId: "eq", targetPinId: "b" },
        { id: "e4", sourceNodeId: "eq", sourcePinId: "out", targetNodeId: "log", targetPinId: "message" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    // The unboxed comparison, not the boxed `__rot_nearlyEqual` helper.
    expect(compiled.source).not.toContain("__rot_nearlyEqual");
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    const logged: string[] = [];
    onBeginPlay({
      $getVariable: () => ({ pitch: 10, yaw: 20, roll: 30 }),
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logged.push(message),
    });
    expect(logged).toEqual([expected]);
  });
});
