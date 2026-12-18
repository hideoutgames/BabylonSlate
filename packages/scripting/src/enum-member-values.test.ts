import { describe, expect, it } from "vitest";
import {
  enumMemberId,
  enumValueForDocument,
  enumValueForRuntime,
  missingEnumMemberIn,
  slotValueForDocument,
  slotValueForRuntime,
} from "./enum-member-values";
import { firstEnumMember, type TypeSchemas } from "./type-defaults";

const TEAM = "team-guid";
const schemas: Pick<TypeSchemas, "enums" | "structs"> = {
  enums: {
    [TEAM]: { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] },
  },
  structs: {
    squad: { name: "Squad", fields: [
      { id: "f-team", name: "Side", typeId: "enum", typeClassId: TEAM },
      { id: "f-list", name: "Allies", typeId: "enum", typeClassId: TEAM, container: "array" },
    ] },
  },
};

describe("enum member ids", () => {
  it("is the stored id, else the name (engine members, id-less members, runtime schemas)", () => {
    expect(enumMemberId({ id: "m-red", name: "Red" })).toBe("m-red");
    expect(enumMemberId({ name: "Red" })).toBe("Red");
    expect(enumMemberId({ id: "", name: "Red" })).toBe("Red");
  });

  it("makes the first member a value by id in documents and by name in the runtime's id-less schemas", () => {
    expect(firstEnumMember(TEAM, schemas.enums)).toBe("m-red");
    expect(firstEnumMember(TEAM, { [TEAM]: { name: "Team", members: [{ name: "Red", value: 0 }] } })).toBe("Red");
  });
});

describe("enum values for the runtime", () => {
  it("reads a stored member id as the member's name", () => {
    expect(enumValueForRuntime("m-blue", TEAM, schemas.enums)).toBe("Blue");
  });

  it("reads an id no member has as the Enum's first member, the default", () => {
    expect(enumValueForRuntime("m-gone", TEAM, schemas.enums)).toBe("Red");
  });

  it("leaves engine Enum values, unknown Enums and non-strings as they are", () => {
    expect(enumValueForRuntime("Linear", "engine:EasingCurve", schemas.enums)).toBe("Linear");
    expect(enumValueForRuntime("m-blue", "other-guid", schemas.enums)).toBe("m-blue");
    expect(enumValueForRuntime(3, TEAM, schemas.enums)).toBe(3);
  });

  it("translates inside Arrays, Map keys and values, and Structure fields", () => {
    expect(slotValueForRuntime({ typeId: "enum", typeClassId: TEAM, container: "array" }, ["m-blue", "m-red"], schemas))
      .toEqual(["Blue", "Red"]);
    expect(slotValueForRuntime({ typeId: "enum", typeClassId: TEAM, container: "map", keyTypeId: "enum", keyTypeClassId: TEAM },
      [{ key: "m-red", value: "m-blue" }], schemas)).toEqual([{ key: "Red", value: "Blue" }]);
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: "squad" }, { Side: "m-blue", Allies: ["m-red"], Other: "m-red" }, schemas))
      .toEqual({ Side: "Blue", Allies: ["Red"], Other: "m-red" });
  });

  it("returns the value itself when nothing in it is an Enum value", () => {
    const value = { Side: undefined };
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: "squad" }, value, schemas)).toBe(value);
    expect(slotValueForRuntime({ typeId: "string" }, "m-red", schemas)).toBe("m-red");
  });
});

describe("enum values for documents", () => {
  it("stores a runtime member name as the member's id, and keeps a name no member has", () => {
    expect(enumValueForDocument("Blue", TEAM, schemas.enums)).toBe("m-blue");
    expect(enumValueForDocument("Green", TEAM, schemas.enums)).toBe("Green");
    expect(slotValueForDocument({ typeId: "enum", typeClassId: TEAM, container: "array" }, ["Red"], schemas)).toEqual(["m-red"]);
  });
});

describe("missing enum members", () => {
  it("finds a stored id whose member is gone, at any depth", () => {
    expect(missingEnumMemberIn({ typeId: "struct", typeClassId: "squad" }, { Allies: ["m-red", "m-gone"] }, schemas))
      .toEqual({ enumGuid: TEAM, value: "m-gone" });
    expect(missingEnumMemberIn({ typeId: "enum", typeClassId: TEAM }, "m-blue", schemas)).toBeNull();
    expect(missingEnumMemberIn({ typeId: "enum", typeClassId: "engine:EasingCurve" }, "Nope", schemas)).toBeNull();
  });
});
