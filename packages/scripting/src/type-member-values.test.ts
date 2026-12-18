import { describe, expect, it } from "vitest";
import {
  enumMemberId,
  enumValueForDocument,
  enumValueForRuntime,
  mapTypedValuesInSlot,
  missingEnumMemberIn,
  slotValueForDocument,
  slotValueForRuntime,
  structFieldKey,
} from "./type-member-values";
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
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: "squad" }, { "f-team": "m-blue", "f-list": ["m-red"] }, schemas))
      .toEqual({ Side: "Blue", Allies: ["Red"] });
  });

  it("returns the value itself when nothing in it is an Enum value or a Structure record", () => {
    const value = ["m-red"];
    expect(slotValueForRuntime({ typeId: "string", container: "array" }, value, schemas)).toBe(value);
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
    expect(missingEnumMemberIn({ typeId: "struct", typeClassId: "squad" }, { "f-list": ["m-red", "m-gone"] }, schemas))
      .toEqual({ enumGuid: TEAM, value: "m-gone" });
    expect(missingEnumMemberIn({ typeId: "enum", typeClassId: TEAM }, "m-blue", schemas)).toBeNull();
    expect(missingEnumMemberIn({ typeId: "enum", typeClassId: "engine:EasingCurve" }, "Nope", schemas)).toBeNull();
  });
});

const HIT = "hit-guid";
const POINT = "point-guid";
const fieldSchemas: Pick<TypeSchemas, "enums" | "structs"> = {
  enums: schemas.enums,
  structs: {
    [POINT]: { name: "Point", fields: [{ id: "f-x", name: "X", typeId: "float" }, { id: "f-side", name: "Side", typeId: "enum", typeClassId: TEAM }] },
    [HIT]: { name: "Hit", fields: [
      { id: "f-at", name: "At", typeId: "struct", typeClassId: POINT },
      { id: "f-path", name: "Path", typeId: "struct", typeClassId: POINT, container: "array" },
      { id: "f-marks", name: "Marks", typeId: "struct", typeClassId: POINT, container: "map", keyTypeId: "struct", keyTypeClassId: POINT },
      { id: "f-seed", name: "Seed", typeId: "struct", typeClassId: "engine:Seed" },
    ] },
    "engine:Seed": { name: "Seed", fields: [{ id: "engine:Seed.Seed", name: "Seed", typeId: "int" }] },
  },
};
const stored = {
  "f-at": { "f-x": 1, "f-side": "m-blue" },
  "f-path": [{ "f-x": 2 }, { "f-x": 3, "f-side": "m-red" }],
  "f-marks": [{ key: { "f-x": 4 }, value: { "f-x": 5 } }],
  "f-seed": { Seed: 9 },
};
const game = {
  At: { X: 1, Side: "Blue" },
  Path: [{ X: 2 }, { X: 3, Side: "Red" }],
  Marks: [{ key: { X: 4 }, value: { X: 5 } }],
  Seed: { Seed: 9 },
};

describe("Structure values by field id", () => {
  it("keys a project field by its id and an engine or id-less field by its name", () => {
    expect(structFieldKey({ id: "f-x", name: "X" })).toBe("f-x");
    expect(structFieldKey({ id: "engine:Seed.Seed", name: "Seed" })).toBe("Seed");
    expect(structFieldKey({ name: "X" })).toBe("X");
  });

  it("gives the game field names in nested Structures, Arrays and Map keys and values, and documents ids back", () => {
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: HIT }, stored, fieldSchemas)).toEqual(game);
    expect(slotValueForDocument({ typeId: "struct", typeClassId: HIT }, game, fieldSchemas)).toEqual(stored);
  });

  it("follows a renamed field: the same stored record reads under the new name", () => {
    const renamed = structuredClone(fieldSchemas) as typeof fieldSchemas;
    (renamed.structs[POINT]!.fields[0] as { name: string }).name = "Across";
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: POINT }, { "f-x": 7 }, renamed)).toEqual({ Across: 7 });
  });

  it("leaves a key no field has out of the game's value and reports it", () => {
    const unknown: string[] = [];
    const value = mapTypedValuesInSlot({ typeId: "struct", typeClassId: POINT }, { "f-x": 1, "f-gone": 2 }, (guid) => fieldSchemas.structs[guid]?.fields,
      (entry) => entry, { from: "id", to: "name", onUnknownKey: (key) => unknown.push(key) });
    expect(value).toEqual({ X: 1 });
    expect(unknown).toEqual(["f-gone"]);
  });

  it("adds a field the record lacks when asked to", () => {
    const value = mapTypedValuesInSlot({ typeId: "struct", typeClassId: POINT }, { "f-x": 1 }, (guid) => fieldSchemas.structs[guid]?.fields,
      (entry) => entry, { from: "id", to: "name", missingField: (field) => field.name === "Side" ? "Red" : null });
    expect(value).toEqual({ X: 1, Side: "Red" });
  });

  it("returns a document's value itself when the walk keeps document keys and changes nothing", () => {
    const value = structuredClone(stored);
    expect(mapTypedValuesInSlot({ typeId: "struct", typeClassId: HIT }, value, (guid) => fieldSchemas.structs[guid]?.fields, (entry) => entry)).toBe(value);
  });
});
