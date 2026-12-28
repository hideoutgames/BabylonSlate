import type { IndexedAsset } from "@haptic/assets";
import { describe, expect, it } from "vitest";
import { currentSearchScript, searchNodeTitle } from "./search-catalog";

describe("searchNodeTitle", () => {
  it("names a stored node as its canvas does", () => {
    const titles = [
      ["functions.call", { functionName: "SetGlow", title: "Call" }],
      ["variables.get", { variableName: "OrbitRadius" }],
      ["variables.set", { variableName: "OrbitRadius" }],
      ["flow.event.beginPlay", {}],
      ["flow.event.custom", { title: "Event Open Door" }],
      ["flow.branch", {}],
      ["removed.nodeType", {}],
    ] as const;
    expect(titles.map(([typeId, data]) => searchNodeTitle(typeId, data))).toEqual([
      "SetGlow", "Get OrbitRadius", "Set OrbitRadius", "Event Begin Play", "Event Open Door", "Branch", "Removed Node Type",
    ]);
  });
});

describe("currentSearchScript", () => {
  it("names a renamed event and Global Event as they are called now in the scripts that stored their old names", () => {
    const asset = (type: string, name: string, extension: string, payload: Record<string, unknown> = {}, parentClass?: string) =>
      ({ path: `assets/${name}.${extension}.hasset`, header: { guid: `${name}-guid`, type, name, payload, parentClass } }) as unknown as IndexedAsset;
    const player = asset("Class", "Player", "class", { events: [{ id: "gain", name: "Gain Points", pins: [] }] }, "Actor");
    const child = asset("Class", "Child", "class", {}, "Player");
    const current = currentSearchScript([player, child, asset("GlobalEvent", "Round Over", "globalevent")], []);
    const titles = (target: IndexedAsset, nodes: { id: string; type: string; data: Record<string, unknown> }[]) => {
      const script = current(target, { nodes, edges: [], functionGraphs: { fn: { nodes, edges: [] } } }) as { nodes: typeof nodes; functionGraphs: { fn: { nodes: typeof nodes } } };
      expect(script.functionGraphs.fn.nodes).toEqual(script.nodes);
      return script.nodes.map((node) => searchNodeTitle(node.type, node.data));
    };
    const call = { id: "call", type: "flow.event.call", data: { classId: "Player", memberId: "gain", name: "Add Score", title: "Call Add Score" } };
    expect(titles(asset("Scene", "Level", "scene"), [
      call,
      { id: "round", type: "globalEvent.call", data: { globalEventGuid: "Round Over-guid", globalEventName: "Game Over" } },
    ])).toEqual(["Call Gain Points", "Call Global Round Over"]);
    expect(titles(child, [
      { id: "up", type: "flow.event.callParent", data: { eventType: "flow.event.custom", eventId: "gain", eventName: "Add Score", title: "Call Add Score Parent" } },
    ])).toEqual(["Call Gain Points Parent"]);
  });
});
