import { describe, expect, it } from "vitest";
import { nodeContextMembers } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

describe("nodeContextMembers", () => {
  const registry = createDefaultNodeRegistry();
  const members = (id: string) => [...nodeContextMembers(registry.get(id)!)].sort();

  it("reads every catalog node's code", () => {
    for (const def of registry.list()) expect(() => nodeContextMembers(def), def.id).not.toThrow();
  });

  it("names what a node uses however it writes it: a statement, an output, a condition or a chain it starts", () => {
    expect(members("input.setInputMode")).toEqual(["setInputMode"]);
    expect(members("time.getDeltaSeconds")).toEqual(["getDeltaSeconds"]);
    // Behind an input it needs wired.
    expect(members("decals.spawn")).toEqual(["spawnDecal"]);
    // The wait of On Finished, which only a wired output starts.
    expect(members("navigation.moveTo")).toEqual(expect.arrayContaining(["moveTo", "waitMoveTo"]));
    expect(members("vector.dot3")).toEqual([]);
  });
});
