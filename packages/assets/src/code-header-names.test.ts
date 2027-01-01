import { describe, expect, it } from "vitest";
import { codeHeaderWithSourceReferences } from "./code-asset-references";
import { codeHeaderMembersToStore } from "./code-header-names";
import type { HassetHeader } from "./hasset";

const header = (payload: Record<string, unknown>, type = "Code") => ({ type, dependencies: [], requiredDependencies: [], payload }) as unknown as HassetHeader;

// What an interface's function and its pins are called is the interface's to say, and the engine names a Return Value and
// a value without a label.
const shown = { id: "code:showHUD", name: "Show Hud", implementsInterface: { assetGuid: "i", methodId: "m" }, pins: [{ id: "p", name: "atXY", direction: "in" }] };
const returned = { name: "Return Value", typeId: "float", direction: "out" };
const unlabelled = { id: "code:onHit:1", name: "NewInput", typeId: "float" };
/** A header's members as they are indexed, with the names graphs show, and as the file holds them, without any an id gives. */
const indexed = {
  functions: [{ id: "code:takeHP", name: "Take HP", overridable: true, pins: [{ id: "code:takeHP:byHP", name: "By HP", typeId: "float", direction: "in" }, returned] }, shown],
  variables: [{ id: "code:maxHP", name: "Max HP", defaultValue: 100 }],
  dispatchers: [{ id: "code:onHit", name: "On Hit", pins: [{ id: "code:onHit:newHP", name: "New HP" }, unlabelled] }],
  codeFields: [{ name: "maxHP" }],
};
const stored = {
  functions: [{ id: "code:takeHP", overridable: true, pins: [{ id: "code:takeHP:byHP", typeId: "float", direction: "in" }, returned] }, shown],
  variables: [{ id: "code:maxHP", defaultValue: 100 }],
  dispatchers: [{ id: "code:onHit", pins: [{ id: "code:onHit:newHP" }, unlabelled] }],
  codeFields: [{ name: "maxHP" }],
};

describe("the names a Code header lists", () => {
  it("are left out of what a save stores wherever an id gives them", () => {
    expect(codeHeaderMembersToStore(indexed)).toEqual(stored);
  });

  it("are made from the source's names when the header is indexed, also while its `.ts` is missing", () => {
    for (const source of ["export default class Fighter extends Actor {}", null]) expect(codeHeaderWithSourceReferences(header(stored), source).payload).toEqual(indexed);
  });

  it("change no header that has nothing to name, and no other asset's", () => {
    const bare = header({ functions: [], variables: [] });
    expect(codeHeaderWithSourceReferences(bare, null)).toBe(bare);
    const graph = header({ functions: [{ id: "code:takeHP", name: "Take Hp", pins: [] }] }, "Class");
    expect(codeHeaderWithSourceReferences(graph, null)).toBe(graph);
  });
});
