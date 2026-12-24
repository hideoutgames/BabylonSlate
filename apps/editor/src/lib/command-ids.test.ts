import { describe, expect, it } from "vitest";
import { applyImportGuidRemap, remapClassMemberIds, textureSpriteId } from "@haptic/assets";
import { customEasingCurve, variableOverrideKey } from "@haptic/core";
import { LinkedAssetDocumentCommand, SetAssetDocumentCommand } from "@haptic/edit";
import { sceneAssetClassId, sceneLayerAssetClassId, timelineClassId, timelineClipClassId } from "@haptic/object-model";
import { enumSwitchCasePinId, pinDefaultPropertyKey } from "@haptic/scripting";
import { selectOptionPinId } from "@haptic/scripting-nodes";
import { commandHoldsId } from "./command-ids";

// Every form in which a document stores an id inside a longer one, made by the code that stores it. A new form joins
// this list and `WRAPPERS` in `packages/assets/src/wrapped-ids.ts`.
const MEMBER_FORMS: Array<[string, (id: string) => string]> = [
  ["a pin's value", pinDefaultPropertyKey],
  ["a Switch on Enum case", enumSwitchCasePinId],
  ["a Select option", selectOptionPinId],
  ["a Select option's value", (id) => pinDefaultPropertyKey(selectOptionPinId(id))],
  ["a component's own value of a Class variable", variableOverrideKey],
];
const ASSET_FORMS: Array<[string, (guid: string) => string]> = [
  ["a Timeline's class", timelineClassId],
  ["a Timeline Clip's class", (guid) => timelineClipClassId(guid, "clip-1")],
  ["a Scene's class", sceneAssetClassId],
  ["a Scene Layer's class", sceneLayerAssetClassId],
  ["a component placed in another Scene", (guid) => `scene:${guid}:component:body`],
  ["a Sprite made from a Texture", textureSpriteId],
];
const CLASS_FORMS: Array<[string, (classId: string) => string]> = [
  ["a custom easing curve", customEasingCurve],
  ["a custom easing curve's Switch case", (id) => enumSwitchCasePinId(customEasingCurve(id))],
  ["a custom easing curve's Select value", (id) => pinDefaultPropertyKey(selectOptionPinId(customEasingCurve(id)))],
];

describe("ids inside longer ids", () => {
  it("reads what a linked edit puts back in other assets, not which assets those are", () => {
    const linked = new LinkedAssetDocumentCommand({}, {}, { documents: {
      hero: { file: [{ path: ["members", { id: "tint" }], key: "defaultValue", before: { value: "m-blue" }, after: { value: "m-red" } }], tab: [] },
    } });
    const holds = (id: string) => commandHoldsId(linked, new Set([id]), new WeakSet());
    expect([holds("m-blue"), holds("tint"), holds("hero"), holds("other")]).toEqual([true, true, false, false]);
    expect(commandHoldsId(new LinkedAssetDocumentCommand({}, {}, null), new Set(["hero"]), new WeakSet())).toBe(false);
  });

  it.each([...MEMBER_FORMS, ...ASSET_FORMS, ...CLASS_FORMS])("finds the id %s holds in an edit's history, as a value or a key", (_what, form) => {
    const holds = (before: Record<string, unknown>, id: string) => commandHoldsId(new SetAssetDocumentCommand(before, {}), new Set([id]), new WeakSet());
    expect(holds({ held: form("gone 1") }, "gone 1")).toBe(true);
    expect(holds({ nested: [{ [form("gone 1")]: 5 }] }, "gone 1")).toBe(true);
    expect(holds({ held: form("other"), [form("other")]: 5 }, "gone 1")).toBe(false);
  });

  it.each(MEMBER_FORMS)("gives %s the new id of a copied member", (_what, form) => {
    const graph = (id: string) => ({ edges: [{ sourceHandle: form(id) }], data: { [form(id)]: 5, note: form("kept") } });
    expect(remapClassMemberIds(graph("old 1"), new Map([["old 1", "new 1"]]))).toEqual(graph("new 1"));
  });

  it.each(ASSET_FORMS)("gives %s the new id of a copied asset", (_what, form) => {
    const graph = (guid: string) => ({ members: [{ id: "m", typeId: "object", typeClassId: form(guid) }], nodes: [{ data: { value: form(guid), kept: form("kept") } }] });
    const [result] = applyImportGuidRemap([{ type: "Class", guid: "hero", name: "Hero", version: 1, dependencies: [], classReferences: [form("old-guid")], chunks: [], payload: graph("old-guid") }],
      new Map([["old-guid", "new-guid"]]));
    expect(result!.payload).toEqual(graph("new-guid"));
    expect(result!.classReferences).toEqual([form("new-guid")]);
  });
});
