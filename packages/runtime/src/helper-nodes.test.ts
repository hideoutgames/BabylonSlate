import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

/** `event` prints each `[nodeId, pinId]` output in order. */
function printing(event: string, outputs: [string, string][], sources: GraphNode[], wires: GraphEdge[] = []): LogicGraph {
  const nodes: GraphNode[] = [graphNode(registry, "event", event), ...sources];
  const edges: GraphEdge[] = [...wires];
  let previous = "event";
  outputs.forEach(([nodeId, pinId], index) => {
    const print = graphNode(registry, `print${index}`, "debug.print");
    nodes.push(print);
    edges.push(wire(previous, "execOut", print.id, "execIn"), wire(nodeId, pinId, print.id, "value"));
    previous = print.id;
  });
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function printed(logic: LogicGraph, options: { actors?: SerializedActor[]; ticks?: number; dt?: number } = {}): Promise<string[]> {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Probe", graph: logic })],
    actors: options.actors ?? [createActor("probe", "Probe", { classId: "Probe" })],
    ...(options.dt === undefined ? {} : { dt: options.dt }),
  });
  await scenario.tick(options.ticks ?? 0);
  scenario.stop();
  return scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
}

const at = (x: number, y: number, z: number) => ({ position: [x, y, z] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });

describe("Format Time", () => {
  it.each([
    [0, "0:00"], [5.9, "0:05"], [61, "1:01"], [3599.99, "59:59"], [3600, "1:00:00"], [3723, "1:02:03"],
    [90000, "25:00:00"], [-61.5, "-1:01"], [-0.5, "0:00"], [Number.NaN, "0:00"],
  ])("shows %s seconds as %s", async (seconds, expected) => {
    expect(await printed(printing("flow.event.beginPlay", [["format", "out"]], [
      graphNode(registry, "format", "time.formatTime", { "default:seconds": seconds }),
    ]))).toEqual([expected]);
  });
});

describe("Date arithmetic", () => {
  it("adds days across months, a leap day and years, and counts the days between dates", async () => {
    const date = (Year: number, Month: number, Day: number) => ({ Year, Month, Day, DayOfWeek: 0, DayOfYear: 0 });
    expect(await printed(printing("flow.event.beginPlay", [
      ["leap", "out"], ["back", "out"], ["overflow", "out"], ["between", "days"], ["before", "days"], ["unset", "days"],
    ], [
      graphNode(registry, "leap", "time.addDaysToDate", { "default:date": date(2024, 2, 28), "default:days": 2 }),
      graphNode(registry, "back", "time.addDaysToDate", { "default:date": date(2025, 1, 1), "default:days": -1 }),
      // Month 13 is January of the next year.
      graphNode(registry, "overflow", "time.addDaysToDate", { "default:date": date(2025, 13, 1), "default:days": 0 }),
      graphNode(registry, "between", "time.daysBetweenDates", { "default:from": date(2024, 1, 1), "default:to": date(2025, 1, 1) }),
      graphNode(registry, "before", "time.daysBetweenDates", { "default:from": date(2024, 3, 1), "default:to": date(2024, 2, 28) }),
      graphNode(registry, "unset", "time.daysBetweenDates"),
    ]))).toEqual([
      "{Day: 1, DayOfWeek: 5, DayOfYear: 61, Month: 3, Year: 2024}",
      "{Day: 31, DayOfWeek: 2, DayOfYear: 366, Month: 12, Year: 2024}",
      "{Day: 1, DayOfWeek: 4, DayOfYear: 1, Month: 1, Year: 2026}",
      "366", "-2", "0",
    ]);
  });
});

describe("Get Frames per Second and Get PI", () => {
  it("averages the frames of the last second of real time, and gives PI", async () => {
    expect(await printed(printing("flow.event.tick", [["fps", "framesPerSecond"], ["pi", "out"]], [
      graphNode(registry, "fps", "time.getFramesPerSecond"),
      graphNode(registry, "pi", "math.pi"),
    ]), { ticks: 2, dt: 0.02 })).toEqual(["50", "3.14159", "50", "3.14159"]);
  });
});

describe("Color to HSV and HSV to Color", () => {
  it("converts both ways, wrapping Hue and holding Saturation and Value to 0..1", async () => {
    expect(await printed(printing("flow.event.beginPlay", [
      ["orange", "hue"], ["orange", "saturation"], ["orange", "value"], ["orange", "alpha"], ["grey", "hue"], ["grey", "saturation"],
      ["back", "color"], ["wrapped", "color"], ["held", "color"],
    ], [
      graphNode(registry, "orange", "color.toHsv", { "default:color": { x: 1, y: 0.5, z: 0, w: 0.25 } }),
      graphNode(registry, "grey", "color.toHsv", { "default:color": { x: 0.5, y: 0.5, z: 0.5, w: 1 } }),
      graphNode(registry, "back", "color.fromHsv", { "default:hue": 30, "default:saturation": 1, "default:value": 1, "default:alpha": 0.25 }),
      graphNode(registry, "wrapped", "color.fromHsv", { "default:hue": -120 }),
      graphNode(registry, "held", "color.fromHsv", { "default:hue": 0, "default:saturation": 2, "default:value": -1 }),
    ]))).toEqual([
      "30", "1", "1", "0.25", "0", "0",
      "{w: 0.25, x: 1, y: 0.5, z: 0}",
      "{w: 1, x: 0, y: 0, z: 1}",
      "{w: 1, x: 0, y: 0, z: 0}",
    ]);
  });
});

describe("Find Nearest Actor and Get Direction to Actor", () => {
  const actors = [
    createActor("probe", "Probe", { classId: "Probe" }),
    createActor("far", "Far", { classId: "Rock", transform: at(0, 0, 500) }),
    createActor("near", "Near", { classId: "Rock", transform: at(300, 0, 400) }),
  ];

  it("finds the nearest of the actors and the unit direction toward another actor", async () => {
    expect(await printed(printing("flow.event.beginPlay", [
      ["nameOfNearest", "out"], ["nearest", "distance"], ["direction", "direction"], ["self", "direction"],
    ], [
      graphNode(registry, "rocks", "actor.getAllOfClass", { "default:classId": "Rock" }),
      graphNode(registry, "nearest", "actor.findNearest", { "default:origin": { x: 300, y: 0, z: 0 } }),
      graphNode(registry, "nameOfNearest", "actor.getName"),
      graphNode(registry, "near", "actor.getOfClass", { "default:classId": "Rock" }),
      graphNode(registry, "direction", "actor.getDirectionTo"),
      graphNode(registry, "selfActor", "actor.getSelf"),
      graphNode(registry, "self", "actor.getDirectionTo"),
    ], [
      wire("rocks", "out", "nearest", "actors"),
      wire("nearest", "actor", "nameOfNearest", "target"),
      wire("near", "out", "direction", "other"),
      wire("selfActor", "out", "self", "other"),
    ]), { actors })).toEqual(["Near", "400", "{x: 0, y: 0, z: 1}", "{x: 0, y: 0, z: 0}"]);
  });

  it("finds no actor in an empty list and gives no direction toward an empty reference", async () => {
    expect(await printed(printing("flow.event.beginPlay", [["validNearest", "out"], ["nearest", "distance"], ["direction", "direction"]], [
      graphNode(registry, "nearest", "actor.findNearest"),
      graphNode(registry, "validNearest", "actor.isValid"),
      graphNode(registry, "direction", "actor.getDirectionTo"),
    ], [wire("nearest", "actor", "validNearest", "target")]), { actors })).toEqual(["false", "0", "{x: 0, y: 0, z: 0}"]);
  });
});
