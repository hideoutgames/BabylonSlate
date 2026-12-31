import { beforeAll, describe, expect, it } from "vitest";
import { createActor, UNITS_PER_METRE } from "@haptic/core";
import { initNavigation } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import type { GraphEdge, GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const M = UNITS_PER_METRE;
const registry = createDefaultNodeRegistry();
const at = (x: number, y = 0, z = 0) => ({ x, y, z });

/** Runs `steps` in a row on Begin Play, and returns what each output in `log` held right after its step. */
async function runSteps(
  steps: Array<{ id: string; type: string; inputs?: Record<string, unknown>; from?: [string, string, string]; log?: string }>, navmesh: Uint8Array | null,
): Promise<{ values: Record<string, string>; warnings: string[] }> {
  const nodes: GraphNode[] = [graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "delay", "timers.delay", { "default:duration": 0.01 })];
  const edges: GraphEdge[] = [wire("begin", "execOut", "delay", "execIn")];
  let last = "delay";
  const then = (id: string) => { edges.push(wire(last, "execOut", id, "execIn")); last = id; };
  for (const { id, type, inputs = {}, from, log } of steps) {
    nodes.push(graphNode(registry, id, type, Object.fromEntries(Object.entries(inputs).map(([pin, value]) => [`default:${pin}`, value]))));
    then(id);
    if (from) edges.push(wire(from[0], from[1], id, from[2]));
    if (!log) continue;
    nodes.push(graphNode(registry, `${id}-log`, "debug.log", { category: id }));
    then(`${id}-log`);
    edges.push(wire(id, log, `${id}-log`, "message"));
  }
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Asker", graph: { id: "ask", kind: "event", nodes, edges } })],
    actors: [createActor("asker", "Asker", { classId: "Asker" })],
  });
  try {
    if (navmesh) await scenario.runtime.loadNavMesh(navmesh);
    await scenario.tick(4);
    return {
      values: Object.fromEntries(steps.filter((step) => step.log).map(({ id }) => [id, scenario.logs(id).join()])),
      warnings: scenario.diagnostics().map((entry) => entry.code),
    };
  } finally { scenario.stop(); }
}

describe("Navigation nodes in a graph", () => {
  let floor: Uint8Array;
  beforeAll(async () => {
    await initNavigation();
    floor = await generateNavMesh({
      positions: [-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10].map((value) => value * M), indices: [0, 3, 2, 0, 2, 1],
      settings: { supportDynamicObstacles: true },
    });
  });
  const across = { from: at(-5 * M), to: at(5 * M) };

  it("Add Obstacle closes the way that Is Path Valid and Find Path to ask for, and Remove Obstacle opens it, once or twice", async () => {
    const { values, warnings } = await runSteps([
      { id: "open", type: "navigation.isPathValid", inputs: across, log: "valid" },
      { id: "wall", type: "navigation.addObstacle", inputs: { pose: at(0), size: at(M, 2 * M, 30 * M) }, log: "id" },
      { id: "shut", type: "navigation.isPathValid", inputs: across, log: "valid" },
      { id: "none", type: "navigation.findPathTo", inputs: across, log: "path" },
      { id: "remove", type: "navigation.removeObstacle", from: ["wall", "id", "id"] },
      { id: "again", type: "navigation.removeObstacle", from: ["wall", "id", "id"] },
      { id: "unknown", type: "navigation.removeObstacle", inputs: { id: "nothing" } },
      { id: "reopened", type: "navigation.isPathValid", inputs: across, log: "valid" },
      { id: "flat", type: "navigation.addObstacle", inputs: { pose: at(0), size: at(M, 0, M) }, log: "id" },
    ], floor);
    expect(values).toEqual({ open: "true", wall: expect.stringMatching(/./), shut: "false", none: "[]", reopened: "true", flat: "" });
    expect(warnings).toEqual(["nav.obstacle_size"]);
  });

  it("Get Closest Navigable Point and Get Random Point in Radius answer Found and a zero vector on a miss", async () => {
    const zero = "{x: 0, y: 0, z: 0}";
    const steps = (point: { x: number; y: number; z: number }) => [
      { id: "closest", type: "navigation.getClosestNavigablePoint", inputs: { point }, log: "closest" },
      { id: "found", type: "navigation.getClosestNavigablePoint", inputs: { point }, log: "found" },
      { id: "random", type: "navigation.getRandomPointInRadius", inputs: { center: point, radius: 0 }, log: "point" },
      { id: "picked", type: "navigation.getRandomPointInRadius", inputs: { center: point, radius: 0 }, log: "found" },
    ];
    // The bake rounds the floor up to one Cell Height.
    const over = "{x: 100, y: 20, z: 0}";
    expect((await runSteps(steps(at(M, 3 * M)), floor)).values).toEqual({ closest: over, found: "true", random: over, picked: "true" });
    const miss = { closest: zero, found: "false", random: zero, picked: "false" };
    expect((await runSteps(steps(at(20 * M)), floor)).values).toEqual(miss);
    expect((await runSteps(steps(at(M)), null)).values).toEqual(miss);
  });
});
