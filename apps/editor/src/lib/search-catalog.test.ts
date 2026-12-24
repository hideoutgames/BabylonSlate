import { describe, expect, it } from "vitest";
import { searchNodeTitle } from "./search-catalog";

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
