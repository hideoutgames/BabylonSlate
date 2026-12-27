import { describe, expect, it } from "vitest";
import { defaultValueForVariableType, seedVariableEntry } from "../panels/inspector-member-rows";
import { variableFieldsForPickerType } from "./class-member-sections";

describe("variableFieldsForPickerType", () => {
  it("starts a new Color variable opaque, so a color picked for it shows", () => {
    expect(variableFieldsForPickerType("color")).toEqual({ typeId: "color", defaultValue: { x: 0, y: 0, z: 0, w: 1 } });
  });

  it("makes a Color as opaque when a variable changes to Color or its list gets an item", () => {
    const schemas = { enums: {}, structs: {} };
    expect(defaultValueForVariableType({ typeId: "color", container: "single" }, schemas)).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(seedVariableEntry("color", undefined, schemas)).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });
});
