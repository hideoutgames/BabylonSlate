import { expect, it } from "vitest";
import { defaultNodeRegistry } from "./graph-hydration";
import { scriptGraphTakesNode, scriptPaletteNodes } from "./script-palette";
import type { ScriptPaletteOptions } from "./script-palette-members";

it.each<[string, Partial<ScriptPaletteOptions>]>([
  ["a transition rule", { animationGraphHost: "rule" }],
  ["a 3D state's graph", { animationGraphHost: "pose", animPose: { dimension: "3d" } }],
  ["a 2D state's graph", { animationGraphHost: "pose", animPose: { dimension: "2d" } }],
])("offers no node with an execution pin in %s, where nothing runs one, and takes none by paste", (_graph, host) => {
  const options: ScriptPaletteOptions = { parentClass: "Object", graph: { nodes: [], edges: [], members: [] }, ...host };
  const registry = defaultNodeRegistry();
  const rows = scriptPaletteNodes(registry, options, { injectors: true });
  expect(rows.length).toBeGreaterThan(100);
  expect(rows.filter((row) => row.pins?.some((pin) => pin.kind === "exec")).map((row) => row.title)).toEqual([]);
  for (const event of ["flow.event.init", "flow.event.uiTextSubmitted", "flow.event.tick", "flow.event.custom"]) expect(scriptGraphTakesNode(event, {}, options, registry), event).toBe(false);
});

it("offers the Animation Object only the events it is sent: its own two, and custom events", () => {
  const options: ScriptPaletteOptions = { parentClass: "Object", graph: { nodes: [], edges: [], members: [] }, animationGraphHost: "object" };
  const registry = defaultNodeRegistry();
  const events = scriptPaletteNodes(registry, options, { injectors: true }).filter((row) => /^(flow\.event\.|anim\.event\.|saveGame\.event)/.test(row.nodeType ?? row.id));
  expect(events.map((row) => row.title)).toEqual(["Create New Custom Event…", "Event Initialize Animation", "Event Update Animation"]);
  expect(scriptGraphTakesNode("flow.event.init", {}, options, registry)).toBe(false);
  expect(scriptGraphTakesNode("flow.event.custom", {}, options, registry)).toBe(true);
});
