import { describe, expect, it } from "vitest";
import {
  enumMemberId,
  enumValueForDocument,
  enumValueForRuntime,
  mapTypedValuesInSlot,
  missingDataEntryIn,
  missingEnumMemberIn,
  slotValueForDocument,
  slotValueForRuntime,
  structFieldKey,
} from "./type-member-values";
import { firstEnumMember, hydrateStructInstance, mergeEngineTypeSchemas, type TypeSchemas } from "./type-defaults";
import { structFieldDefaultLiteral } from "./type-default-literal";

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

describe("Data Tree Entry values", () => {
  const REF = "engine:DataTreeEntry";
  const typed = mergeEngineTypeSchemas({
    structs: { loadout: { name: "Loadout", fields: [{ id: "f-main", name: "Main", typeId: "struct", typeClassId: REF }] } },
    dataEntryPaths: { items: { name: "Items", paths: { "e-sword": "Weapons/Blade", "e-axe": "Weapons/Axe" } } },
  });
  const single = { typeId: "struct", typeClassId: REF };
  const stored = { Tree: "items", Entry: "Weapons/Sword", EntryId: "e-sword" };
  const now = { Tree: "items", Entry: "Weapons/Blade" };

  it.each([
    ["the entry with the id, wherever it is now", stored, now],
    ["the stored path when no entry has the id", { ...stored, Entry: "Weapons/Axe", EntryId: "gone" }, { Tree: "items", Entry: "Weapons/Axe" }],
    ["the stored path without an id", { Tree: "items", Entry: "Weapons/Axe" }, { Tree: "items", Entry: "Weapons/Axe" }],
    ["the stored path of an entry that is gone", { Tree: "items", Entry: "Weapons/Old", EntryId: "gone" }, { Tree: "items", Entry: "Weapons/Old" }],
    ["the stored path in a tree nobody knows", { ...stored, Tree: "elsewhere" }, { Tree: "elsewhere", Entry: "Weapons/Sword" }],
  ])("hands the game %s", (_name, value, expected) => {
    expect(slotValueForRuntime(single, value, typed)).toEqual(expected);
  });

  it("never hands the game the id, also without knowing the project's Data Trees", () => {
    expect(slotValueForRuntime(single, stored, { enums: {}, structs: typed.structs })).toEqual({ Tree: "items", Entry: "Weapons/Sword" });
  });

  it("hands the game an empty value for one whose deleted tree was cleared alone", () => {
    expect(slotValueForRuntime(single, { ...stored, Tree: null }, typed)).toEqual({ Tree: "", Entry: "" });
  });

  it("follows the entry inside a Structure, an Array and a Map's keys and values", () => {
    expect(slotValueForRuntime({ typeId: "struct", typeClassId: "loadout" }, { "f-main": stored }, typed)).toEqual({ Main: now });
    expect(slotValueForRuntime({ ...single, container: "array" }, [stored], typed)).toEqual([now]);
    expect(slotValueForRuntime({ ...single, container: "map", keyTypeId: "struct", keyTypeClassId: REF }, [{ key: stored, value: stored }], typed))
      .toEqual([{ key: now, value: now }]);
  });

  it("stores what the game wrote with the id of the entry at that path, never with one it came with", () => {
    expect(slotValueForDocument(single, { Tree: "items", Entry: "Weapons/Axe" }, typed)).toEqual({ Tree: "items", Entry: "Weapons/Axe", EntryId: "e-axe" });
    expect(slotValueForDocument(single, { Tree: "items", Entry: "Weapons/Old", EntryId: "e-axe" }, typed)).toEqual({ Tree: "items", Entry: "Weapons/Old" });
  });

  it("finds an entry its tree has neither by id nor by path, at any depth, and says nothing of an unknown tree or no entry", () => {
    const gone = { Tree: "items", Entry: "Weapons/Old", EntryId: "gone" };
    expect(missingDataEntryIn({ typeId: "struct", typeClassId: "loadout", container: "array" }, [{ "f-main": stored }, { "f-main": gone }], typed))
      .toEqual({ treeGuid: "items", treeName: "Items", path: "Weapons/Old" });
    for (const fine of [stored, { Tree: "items", Entry: "" }, { Tree: "elsewhere", Entry: "X" }, { Tree: "", Entry: "" }]) {
      expect(missingDataEntryIn(single, fine, typed)).toBeNull();
    }
  });

  it("does not look into a value whose type cannot hold one", () => {
    const structs = { ...typed.structs, plain: { name: "Plain", fields: [{ id: "f", name: "Self", typeId: "struct", typeClassId: "plain" }] } };
    const unread = { get f(): unknown { throw new Error("read"); } };
    expect(missingDataEntryIn({ typeId: "struct", typeClassId: "plain" }, unread, { ...typed, structs })).toBeNull();
    expect(missingDataEntryIn({ typeId: "struct", typeClassId: "loadout" }, { "f-main": { Tree: "items", Entry: "Gone" } }, { ...typed, structs })).not.toBeNull();
  });

  it("completes a Structure holding the value with its id and its current path, which an edit of another field then stores", () => {
    expect(hydrateStructInstance(typed.structs.loadout!.fields, { "f-main": stored }, typed)).toEqual({ "f-main": { ...now, EntryId: "e-sword" } });
    expect(hydrateStructInstance(typed.structs.loadout!.fields, { "f-main": stored }, { enums: {}, structs: typed.structs })).toEqual({ "f-main": stored });
  });

  it("writes a Structure field's default into compiled code with the entry's current path and no id", () => {
    const schemas = { ...typed, structs: { ...typed.structs, kit: { name: "Kit", fields: [{ id: "f-item", name: "Item", typeId: "struct", typeClassId: REF, defaultValue: stored }] } } };
    expect(structFieldDefaultLiteral("kit", "Item", schemas)).toBe('{ "Tree": "items", "Entry": "Weapons/Blade" }');
  });
});
