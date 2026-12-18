import { describe, expect, it } from "vitest";
import {
  asEnumAsset,
  asScriptInterfaceAsset,
  asStructureAsset,
  memberKey,
  parseMemberIndex,
  pinKey,
} from "./type-asset-payload";

describe("asEnumAsset", () => {
  it("loads member values as bytes: whole numbers from 0 to 255", () => {
    const members = asEnumAsset({ members: [{ name: "A", value: -3 }, { name: "B", value: 300 }, { name: "C", value: 2.6 }] }).members;
    expect(members.map((member) => member.value)).toEqual([0, 255, 3]);
  });

  it("fills defaults and coerces member rows", () => {
    expect(asEnumAsset({})).toEqual({
      kind: "enum",
      guid: "",
      name: "Enum",
      members: [],
    });
    expect(
      asEnumAsset({
        guid: "e1",
        name: "Colors",
        members: [
          { name: "Red", value: 1 },
          { name: 12, value: "x" },
          "skip",
        ],
      }),
    ).toEqual({
      kind: "enum",
      guid: "e1",
      name: "Colors",
      members: [
        { name: "Red", value: 1 },
        { name: "Member", value: 0 },
        { name: "Member", value: 0 },
      ],
    });
  });
});

describe("asStructureAsset", () => {
  it("drops a stored field without a stable identity instead of inventing one", () => {
    expect(asStructureAsset({ fields: [
      { name: "Legacy", typeId: "int" },
      { id: "  ", name: "Blank", typeId: "int" },
      { id: " health ", name: "Health", typeId: "int" },
    ] }).fields).toEqual([{ id: "health", name: "Health", typeId: "int" }]);
  });

  it("keeps typed collection metadata for Structure defaults and data editors", () => {
    expect(asStructureAsset({ fields: [
      { id: "materials", name: "Materials", typeId: "asset", typeClassId: "Material", container: "map", keyTypeId: " enum ", keyTypeClassId: " tiers " },
      { id: "tags", name: "Tags", typeId: "tag", container: "array" },
      { id: "invalid", name: "Invalid", container: "set", keyTypeId: 2, keyTypeClassId: " " },
    ] }).fields).toEqual([
      { id: "materials", name: "Materials", typeId: "asset", typeClassId: "Material", container: "map", keyTypeId: "enum", keyTypeClassId: "tiers" },
      { id: "tags", name: "Tags", typeId: "tag", container: "array" },
      { id: "invalid", name: "Invalid", typeId: "float" },
    ]);
  });

  it("keeps a Soft Loading policy across reopening and drops any other value", () => {
    const fields = asStructureAsset({ fields: [
      { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" },
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "hard" },
      { id: "boss", name: "Boss", typeId: "class", loading: 1 },
    ] }).fields;
    expect(fields).toEqual([
      { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" },
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
      { id: "boss", name: "Boss", typeId: "class" },
    ]);
    expect(asStructureAsset({ fields: JSON.parse(JSON.stringify(fields)) }).fields).toEqual(fields);
  });

  it("keeps a known unit on a field across reopening and drops an unknown one", () => {
    const fields = asStructureAsset({ fields: [
      { id: "width", name: "Width", typeId: "float", unit: "px" },
      { id: "delay", name: "Delay", typeId: "int", unit: "hours" },
    ] }).fields;
    expect(fields).toEqual([
      { id: "width", name: "Width", typeId: "float", unit: "px" },
      { id: "delay", name: "Delay", typeId: "int" },
    ]);
  });

  it("defaults field types and preserves defaultValue when present", () => {
    expect(
      asStructureAsset({
        guid: "s1",
        name: "Stats",
        fields: [
          { id: "health-field", name: "Health", typeId: "int", defaultValue: 100 },
          { id: "mana-field", name: "Mana" },
          null,
          { name: "No Identity" },
          { id: "team-field", name: "Team", typeId: "enum", typeClassId: " enum-team " },
        ],
      }),
    ).toEqual({
      kind: "structure",
      guid: "s1",
      name: "Stats",
      fields: [
        { id: "health-field", name: "Health", typeId: "int", defaultValue: 100 },
        { id: "mana-field", name: "Mana", typeId: "float" },
        { id: "team-field", name: "Team", typeId: "enum", typeClassId: "enum-team" },
      ],
    });
  });
});

describe("asScriptInterfaceAsset", () => {
  it("normalizes methods and pin directions", () => {
    expect(
      asScriptInterfaceAsset({
        guid: "i1",
        name: "Damageable",
        methods: [
          {
            name: "ApplyDamage",
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "amount", typeId: "float", direction: "out" },
              {
                name: "other",
                typeId: "object",
                direction: "in",
                typeClassId: "Actor",
              },
              { name: "bad" },
            ],
          },
          "nope",
        ],
      }),
    ).toEqual({
      kind: "scriptInterface",
      guid: "i1",
      name: "Damageable",
      methods: [
        {
          id: "ApplyDamage",
          name: "ApplyDamage",
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "amount", typeId: "float", direction: "out" },
            {
              name: "other",
              typeId: "object",
              direction: "in",
              typeClassId: "Actor",
            },
            { name: "bad", typeId: "float", direction: "in" },
          ],
        },
        { id: "Method", name: "Method", pins: [] },
      ],
    });
  });
});

describe("selection keys", () => {
  it("round-trips member keys and keeps pin keys out of member parsing", () => {
    expect(memberKey(3)).toBe("member:3");
    expect(parseMemberIndex("member:3")).toBe(3);
    expect(parseMemberIndex("member:1.5")).toBeNull();
    expect(parseMemberIndex("pin:0:1")).toBeNull();
    expect(parseMemberIndex(null)).toBeNull();

    expect(pinKey(1, 2)).toBe("pin:1:2");
  });
});
