import { describe, expect, it } from "vitest";
import { createActor, type ColorPalette } from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

const PALETTES: ColorPalette[] = [
  { id: "brand", name: "Brand", swatches: [
    { id: "primary", name: "Primary", color: [1, 0.5, 0.25, 1] },
    { id: "ink", name: "Ink", color: [0, 0, 0, 0.5] },
  ] },
  { id: "ui", name: "UI", swatches: [{ id: "danger", name: "Danger", color: [0.75, 0, 0, 1] }] },
];

/** Begin Play prints each `[nodeId, pinId]` output in order. */
function printing(outputs: [string, string][], sources: GraphNode[]): LogicGraph {
  const nodes: GraphNode[] = [graphNode(registry, "event", "flow.event.beginPlay"), ...sources];
  const edges: GraphEdge[] = [];
  let previous = "event";
  outputs.forEach(([nodeId, pinId], index) => {
    const print = graphNode(registry, `print${index}`, "debug.print");
    nodes.push(print);
    edges.push(wire(previous, "execOut", print.id, "execIn"), wire(nodeId, pinId, print.id, "value"));
    previous = print.id;
  });
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function printed(logic: LogicGraph, colorPalettes?: ColorPalette[]): Promise<string[]> {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Probe", graph: logic })],
    actors: [createActor("probe", "Probe", { classId: "Probe" })],
    ...(colorPalettes ? { runtime: { colorPalettes } } : {}),
  });
  scenario.stop();
  return scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
}

const value = (paletteId: string, swatchId: string) => ({ "default:value": { paletteId, swatchId } });

describe("Color Palettes nodes", () => {
  it("resolve a Palette Color to its swatch's color, and an unset or deleted one to opaque white that is not valid", async () => {
    const logic = printing([
      ["set", "color"], ["set", "isValid"],
      ["unset", "color"], ["unset", "isValid"],
      ["deletedSwatch", "color"], ["deletedSwatch", "isValid"],
      ["deletedPalette", "isValid"],
    ], [
      graphNode(registry, "set", "colorPalettes.getColor", value("brand", "primary")),
      graphNode(registry, "unset", "colorPalettes.getColor"),
      graphNode(registry, "deletedSwatch", "colorPalettes.getColor", value("brand", "gone")),
      graphNode(registry, "deletedPalette", "colorPalettes.getColor", value("gone", "primary")),
    ]);
    expect(await printed(logic, PALETTES)).toEqual([
      "{w: 1, x: 1, y: 0.5, z: 0.25}", "true",
      "{w: 1, x: 1, y: 1, z: 1}", "false",
      "{w: 1, x: 1, y: 1, z: 1}", "false",
      "false",
    ]);
  });

  it("resolve nothing when the session has no palettes", async () => {
    const logic = printing([["set", "isValid"]], [graphNode(registry, "set", "colorPalettes.getColor", value("brand", "primary"))]);
    expect(await printed(logic)).toEqual(["false"]);
  });

  it("find palettes and colors by name without case, and make the reference a stored value equals", async () => {
    const names = { "default:paletteName": " brand ", "default:colorName": "INK" };
    const logic: LogicGraph = printing([
      ["byName", "color"], ["byName", "isValid"],
      ["missing", "isValid"],
      ["same", "out"], ["different", "out"], ["unsetMake", "out"],
    ], [
      graphNode(registry, "byName", "colorPalettes.getColorByName", names),
      graphNode(registry, "missing", "colorPalettes.getColorByName", { "default:paletteName": "Brand", "default:colorName": "Danger" }),
      graphNode(registry, "make", "colorPalettes.make", names),
      graphNode(registry, "makeMissing", "colorPalettes.make", { "default:paletteName": "UI", "default:colorName": "Ink" }),
      graphNode(registry, "same", "colorPalettes.equals", { "default:b": { paletteId: "brand", swatchId: "ink" } }),
      graphNode(registry, "different", "colorPalettes.notEquals", { "default:b": { paletteId: "brand", swatchId: "primary" } }),
      graphNode(registry, "unsetMake", "colorPalettes.equals", { "default:b": { paletteId: "", swatchId: "" } }),
    ]);
    logic.edges.push(
      wire("make", "out", "same", "a"),
      wire("make", "out", "different", "a"),
      wire("makeMissing", "out", "unsetMake", "a"),
    );
    expect(await printed(logic, PALETTES)).toEqual([
      "{w: 0.5, x: 0, y: 0, z: 0}", "true",
      "false",
      "true", "true", "true",
    ]);
  });

  it("list the palette names and one palette's color names in Project Settings order", async () => {
    const logic = printing([["palettes", "names"], ["colors", "names"], ["none", "names"]], [
      graphNode(registry, "palettes", "colorPalettes.getPaletteNames"),
      graphNode(registry, "colors", "colorPalettes.getColorNames", { "default:paletteName": "brand" }),
      graphNode(registry, "none", "colorPalettes.getColorNames", { "default:paletteName": "Missing" }),
    ]);
    expect(await printed(logic, PALETTES)).toEqual(["[Brand, UI]", "[Primary, Ink]", "[]"]);
  });
});
