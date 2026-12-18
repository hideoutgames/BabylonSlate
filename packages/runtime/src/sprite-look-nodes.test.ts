import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** Begin Play runs `steps` in order, then prints each `[nodeId, pinId]` output. */
function beginPlay(steps: GraphNode[], prints: [string, string][], sources: GraphNode[] = [], wires: GraphEdge[] = []): LogicGraph {
  const nodes: GraphNode[] = [graphNode(registry, "begin", "flow.event.beginPlay"), ...steps, ...sources];
  const edges: GraphEdge[] = [...wires];
  let previous = "begin";
  for (const step of steps) {
    edges.push(wire(previous, "execOut", step.id, "execIn"));
    previous = step.id;
  }
  prints.forEach(([nodeId, pinId], index) => {
    const print = graphNode(registry, `print${index}`, "debug.print");
    nodes.push(print);
    edges.push(wire(previous, "execOut", print.id, "execIn"), wire(nodeId, pinId, print.id, "value"));
    previous = print.id;
  });
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function run(logic: LogicGraph, actor: SerializedActor) {
  const scenario = await startGraphScenario({ scripts: [compileClassScript({ registry, classId: "Probe", graph: logic })], actors: [actor] });
  scenario.stop();
  return {
    commands: scenario.commands,
    prints: scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []),
    warnings: scenario.diagnostics().map((diagnostic) => diagnostic.message),
  };
}

const sprite = (properties: Record<string, unknown> = {}) =>
  createActor("probe", "Probe", { classId: "Probe", components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "sprite-a", ...properties } }] });
const looks = (commands: CommandMessage[]) => commands.flatMap((command) => command.type === "setSpriteLook" ? [command.look] : []);
const assignedLook = (commands: CommandMessage[]) => commands.find((command) => command.type === "assignMesh" && command.meshKind === "sprite");

describe("Sprite Tint and Flip nodes", () => {
  it("set the Sprite's Tint and flips, send them to the renderer without a rebuild and read them back", async () => {
    const logic = beginPlay([
      graphNode(registry, "tint", "sprite.setTint", { "default:tint": { x: 1, y: 0.5, z: 0.25, w: 1 } }),
      graphNode(registry, "flip", "sprite.setFlip", { "default:flipX": true }),
      graphNode(registry, "again", "sprite.setFlip", { "default:flipX": true }),
    ], [["getTint", "tint"], ["getFlip", "flipX"], ["getFlip", "flipY"]], [
      graphNode(registry, "sprite", "component.get", { "default:classId": "SpriteComponent" }),
      graphNode(registry, "getTint", "sprite.getTint"),
      graphNode(registry, "getFlip", "sprite.getFlip"),
    ], ["tint", "flip", "again", "getTint", "getFlip"].map((id) => wire("sprite", "out", id, "target")));
    const { commands, prints } = await run(logic, sprite());
    expect(prints).toEqual(["{w: 1, x: 1, y: 0.5, z: 0.25}", "true", "false"]);
    // White and unflipped when placed, so the first assignment carries no look; an unchanged write sends nothing.
    expect(assignedLook(commands)).not.toHaveProperty("spriteLook");
    expect(looks(commands)).toEqual([
      { tint: [1, 0.5, 0.25, 1], flipX: false, flipY: false },
      { tint: [1, 0.5, 0.25, 1], flipX: true, flipY: false },
    ]);
    expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(1);
  });

  it("assign an authored Tint and flips with the Sprite", async () => {
    const { commands } = await run(beginPlay([], []), sprite({ tint: [0, 1, 0, 0.5], flipY: true }));
    expect(assignedLook(commands)).toMatchObject({ spriteLook: { tint: [0, 1, 0, 0.5], flipX: false, flipY: true } });
  });

  it("report an actor with no Sprite once per node and read white and unflipped from it", async () => {
    const logic = beginPlay([graphNode(registry, "tint", "sprite.setTint")], [["getTint", "tint"], ["getFlip", "flipY"]], [
      graphNode(registry, "self", "actor.getSelf"),
      graphNode(registry, "getTint", "sprite.getTint"),
      graphNode(registry, "getFlip", "sprite.getFlip"),
    ], [wire("self", "out", "tint", "target"), wire("self", "out", "getTint", "target"), wire("self", "out", "getFlip", "target")]);
    const { prints, warnings } = await run(logic, createActor("probe", "Probe", { classId: "Probe" }));
    expect(prints).toEqual(["{w: 1, x: 1, y: 1, z: 1}", "false"]);
    expect(warnings).toEqual([
      'Set Sprite Tint has no effect on "Probe": it has no Sprite component.',
      'Get Sprite Tint reads nothing from "Probe": it has no Sprite component.',
      'Get Sprite Flip reads nothing from "Probe": it has no Sprite component.',
    ]);
  });
});
