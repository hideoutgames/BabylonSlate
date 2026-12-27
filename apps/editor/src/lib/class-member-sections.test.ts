import { describe, expect, it } from "vitest";
import { variableFieldsForPickerType } from "./class-member-sections";

describe("variableFieldsForPickerType", () => {
  it("starts a new Color variable opaque, so a color picked for it shows", () => {
    expect(variableFieldsForPickerType("color")).toEqual({ typeId: "color", defaultValue: { x: 0, y: 0, z: 0, w: 1 } });
  });
});
