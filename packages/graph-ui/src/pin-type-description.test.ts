import { describe, expect, it } from "vitest";
import { describePin, describePinType } from "./pin-type-description";

const names = { "guid-hit": "Hit Result", "guid-team": "Team", "Scene:guid-level": "Level One" };

describe("describePinType", () => {
  it.each([
    ["exec", { kind: "exec" }, "Exec"],
    ["a primitive", { kind: "float" }, "Float"],
    ["a vector", { kind: "vec3" }, "Vector3"],
    ["a boolean", { kind: "bool" }, "Bool"],
    ["an object reference", { kind: "objectRef", classId: "Door" }, "Object Reference (Door)"],
    ["an object reference without a Class", { kind: "objectRef", classId: "" }, "Object Reference"],
    ["an engine Class", { kind: "objectRef", classId: "engine:Actor" }, "Object Reference (Actor)"],
    ["a Scene's Class by its Scene name", { kind: "objectRef", classId: "Scene:guid-level" }, "Object Reference (Level One)"],
    ["a class reference", { kind: "classRef", classId: "Door" }, "Class Reference (Door)"],
    ["a class reference without a Class", { kind: "classRef" }, "Class Reference"],
    ["an asset reference", { kind: "assetRef", assetType: "Texture" }, "Asset Reference (Texture)"],
    ["a multi-word asset type in words", { kind: "assetRef", assetType: "SpriteAnimation" }, "Asset Reference (Sprite Animation)"],
    ["any asset", { kind: "assetRef", assetType: "" }, "Asset Reference"],
    ["a named structure", { kind: "structRef", guid: "guid-hit" }, "Structure (Hit Result)"],
    ["an engine structure", { kind: "structRef", guid: "engine:TagContainer" }, "Structure (TagContainer)"],
    ["a structure missing from the names", { kind: "structRef", guid: "guid-gone" }, "Structure (guid-gone)"],
    ["a named enum", { kind: "enumRef", guid: "guid-team" }, "Enum (Team)"],
    ["an enum without a guid", { kind: "enumRef", guid: "" }, "Enum"],
    ["an array", { kind: "array", element: { kind: "objectRef", classId: "Actor" } }, "Array of Object Reference (Actor)"],
    [
      "a map",
      { kind: "map", key: { kind: "string" }, value: { kind: "enumRef", guid: "guid-team" } },
      "Map of String to Enum (Team)",
    ],
    [
      "nested containers",
      { kind: "array", element: { kind: "map", key: { kind: "int" }, value: { kind: "structRef", guid: "guid-hit" } } },
      "Array of Map of Int to Structure (Hit Result)",
    ],
    ["a delegate", { kind: "delegate", inputs: [{ kind: "float" }], outputs: [] }, "Delegate (Float)"],
    ["an unresolved wildcard", { kind: "resolvingWildcard" }, "Wildcard"],
    ["a boxed wildcard", { kind: "boxedWildcard" }, "Wildcard"],
  ])("words %s", (_, type, expected) => {
    expect(describePinType(type, names)).toBe(expected);
  });
});

describe("describePin", () => {
  it("uses the shown type over the declared one", () => {
    expect(describePin({ type: { kind: "resolvingWildcard" } }, { kind: "enumRef", guid: "guid-team" }, names)).toBe("Enum (Team)");
    expect(describePin({ type: { kind: "resolvingWildcard" } }, undefined, names)).toBe("Wildcard");
  });

  it("reads a typed graph's own kinds from the pin's label, else its kind", () => {
    // A Material Numeric input that takes any width, and a Texture.
    expect(describePin({ type: { kind: "generic" }, typeLabel: "Numeric" })).toBe("Numeric");
    expect(describePin({ type: { kind: "texture" }, typeLabel: "Texture" })).toBe("Texture");
    // A Material Vector2 pin's short label gives way to the full name.
    expect(describePin({ type: { kind: "vec2" }, typeLabel: "V2" })).toBe("Vector2");
    // An Animation Graph pose pin has no label.
    expect(describePin({ type: { kind: "pose" } })).toBe("Pose");
  });
});
