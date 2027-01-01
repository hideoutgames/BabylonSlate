import { describe, expect, it } from "vitest";
import { codeHeaderWithSourceReferences } from "./code-asset-references";
import type { HassetHeader } from "./hasset";

const header = (payload: Record<string, unknown>, type = "Code") => ({ type, dependencies: [], requiredDependencies: [], payload }) as unknown as HassetHeader;

describe("the names a Code header lists", () => {
  it("are made from the source's names whenever it is indexed, never the ones it was saved with", () => {
    const take = { id: "code:takeHP", name: "Take Hp", overridable: true, pins: [
      { id: "code:takeHP:byHP", name: "By Hp", typeId: "float", direction: "in" }, { name: "Return Value", typeId: "float", direction: "out" },
    ] };
    // What an interface's function and its pins are called is the interface's to say.
    const shown = { id: "code:showHUD", name: "Show Hud", implementsInterface: { assetGuid: "i", methodId: "m" }, pins: [{ id: "p", name: "atXY", direction: "in" }] };
    const stored = header({
      functions: [take, shown],
      variables: [{ id: "code:maxHP", name: "Max Hp", defaultValue: 100 }],
      dispatchers: [{ id: "code:onHit", name: "On hit", pins: [{ id: "code:onHit:newHP", name: "New Hp" }, { id: "code:onHit:1", name: "New Input" }] }],
      codeFields: [{ name: "maxHP" }],
    });
    // With its `.ts` missing as well: the ids are the source's names.
    for (const source of ["export default class Fighter extends Actor {}", null]) {
      expect(codeHeaderWithSourceReferences(stored, source).payload).toEqual({
        functions: [{ ...take, name: "Take HP", pins: [{ ...take.pins[0], name: "By HP" }, take.pins[1]] }, shown],
        variables: [{ id: "code:maxHP", name: "Max HP", defaultValue: 100 }],
        dispatchers: [{ id: "code:onHit", name: "On Hit", pins: [{ id: "code:onHit:newHP", name: "New HP" }, { id: "code:onHit:1", name: "New Input" }] }],
        codeFields: [{ name: "maxHP" }],
      });
    }
  });

  it("leave a header alone whose names are right, and every other asset's", () => {
    const right = header({ functions: [{ id: "code:takeHP", name: "Take HP", pins: [] }], variables: [] });
    expect(codeHeaderWithSourceReferences(right, null)).toBe(right);
    const graph = header({ functions: [{ id: "code:takeHP", name: "Take Hp", pins: [] }] }, "Class");
    expect(codeHeaderWithSourceReferences(graph, null)).toBe(graph);
  });
});
