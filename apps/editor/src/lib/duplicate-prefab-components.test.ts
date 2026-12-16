import { describe, expect, it } from "vitest";
import type { SerializedComponent } from "@haptic/core";
import { duplicatePrefabComponents } from "./duplicate-prefab-components";

const text = (id: string, parentId: string | null, properties: Record<string, unknown> = {}): SerializedComponent => ({
  id,
  classId: "2DTextComponent",
  properties,
  parentId,
});

describe("duplicatePrefabComponents", () => {
  it("copies a root nested in another selected root only once, with its ancestor", () => {
    const components = [text("panel", null), text("label", "panel")];
    const result = duplicatePrefabComponents(components, ["label", "panel"]);
    expect(result.components.map((component) => [component.id, component.parentId])).toEqual([
      ["panel", null],
      ["label", "panel"],
      ["prefab-component-3", null],
      ["prefab-component-4", "prefab-component-3"],
    ]);
    expect(result.copyIds).toEqual(["prefab-component-3"]);
  });

  it("gives a copy in a Uniform Grid the grid's next free cell", () => {
    const components: SerializedComponent[] = [
      { id: "grid", classId: "2DUniformGridComponent", properties: {}, parentId: null },
      text("first", "grid", { layoutSlot: { column: 0 } }),
    ];
    const result = duplicatePrefabComponents(components, ["first"]);
    expect(result.components[2]).toMatchObject({ parentId: "grid", properties: { layoutSlot: { column: 1 } } });
    expect(components[1]!.properties.layoutSlot).toEqual({ column: 0 });
  });

  it("changes nothing for an id it does not know", () => {
    const components = [text("panel", null)];
    expect(duplicatePrefabComponents(components, ["missing"])).toEqual({ components, copyIds: [] });
  });
});
