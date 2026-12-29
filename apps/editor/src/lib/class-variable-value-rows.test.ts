import { describe, expect, it } from "vitest";
import type { PropertyRow } from "@haptic/editor-kit";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { classVariableValueRows, type LineageVariable } from "./class-variable-value-rows";
import type { ValuePickRequest } from "./typed-value-rows";

const MOOD = [{ id: "calm", name: "Calm", value: 0 }, { id: "angry", name: "Angry", value: 1 }];
const STATS = [
  { id: "f-speed", name: "Speed", typeId: "float", defaultValue: 4 },
  { id: "f-icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
];

/** The rows of one variable's value, what they last wrote (null for nothing yet) and the picks they asked for. */
function rowsOf(variable: Omit<LineageVariable, "id" | "classId">, stored?: unknown, inherited?: unknown) {
  const written: unknown[] = [];
  const picks: ValuePickRequest[] = [];
  const rows = classVariableValueRows({
    idPrefix: "a0", ownerLabel: "Hero 1", className: "Base",
    variables: [{ id: "v", classId: "Base", ...variable }],
    stored: stored === undefined ? undefined : { v: stored }, showAll: true,
    ...(inherited === undefined ? {} : { inherited: { v: inherited } }),
    update: (_, value) => written.push(value),
    editors: {
      schemas: mergeEngineTypeSchemas({ enums: { mood: { name: "Mood", members: MOOD } }, structs: { stats: { name: "Stats", fields: STATS } },
        dataEntryPaths: { items: { name: "Items", paths: { "e-sword": "Blade", "e-axe": "Axe" } } } }),
      enumMembers: { mood: MOOD },
      assetEntries: [{ id: "tex-1", name: "Atlas", type: "Texture" }],
      classEntries: [{ id: "Sword", name: "Sword" }],
      onPick: (request) => picks.push(request),
    },
  });
  const row = <K extends PropertyRow["kind"]>(kind: K, label: string) =>
    rows.find((entry): entry is Extract<PropertyRow, { kind: K }> => entry.kind === kind && entry.label === label)!;
  return { rows, row, written, picks };
}

describe("Class variable value rows", () => {
  it("shows a placed Data Tree Entry that names its Class's renamed entry as following, and stores nothing for a Reset to it", () => {
    const variable = { name: "Weapon", typeId: "struct", typeClassId: "engine:DataTreeEntry", defaultValue: { Tree: "items", Entry: "Sword", EntryId: "e-sword" } };
    const { row, written } = rowsOf(variable, { Tree: "items", Entry: "Axe", EntryId: "e-axe" });
    const entry = row("custom", "Weapon Entry");
    expect(entry.defaultValue).toEqual({ Entry: "Blade", EntryId: "e-sword" });
    entry.onChange!(entry.defaultValue);
    expect(written).toEqual([undefined]);
    const same = rowsOf(variable, { Tree: "items", Entry: "Blade", EntryId: "e-sword" }).row("custom", "Weapon Entry");
    expect(same.value).toEqual(same.defaultValue);
  });

  it("lists an Enum's members, reads an unset one as the first, and stores nothing for it", () => {
    const { row, written } = rowsOf({ name: "Mood", typeId: "enum", typeClassId: "mood" }, "angry");
    expect(row("enum", "Mood")).toMatchObject({
      value: "angry", defaultValue: "calm", options: [{ value: "calm", label: "Calm" }, { value: "angry", label: "Angry" }],
    });
    expect(row("enum", "Mood").error).toBeUndefined();
    row("enum", "Mood").onChange("calm");
    expect(written).toEqual([undefined]);
  });

  it("edits a Structure by field, each resetting to its own default, and stores nothing once all match", () => {
    const stats = { name: "Stats", typeId: "struct", typeClassId: "stats", defaultValue: { "f-speed": 9 } };
    const inherited = rowsOf(stats);
    expect(inherited.row("number", "Stats Speed")).toMatchObject({ value: 9, defaultValue: 9 });
    inherited.row("number", "Stats Speed").onChange(12);
    expect(inherited.written).toEqual([{ "f-speed": 12, "f-icon": "" }]);

    const own = rowsOf(stats, { "f-speed": 12, "f-icon": "" });
    expect(own.row("number", "Stats Speed")).toMatchObject({ value: 12, defaultValue: 9 });
    own.row("number", "Stats Speed").onChange(9);
    expect(own.written).toEqual([undefined]);
  });

  it("resets a component's value to the one its Prefab gives it, and writes that back rather than the Class's", () => {
    const speed = { name: "Speed", typeId: "float", defaultValue: 1 };
    const changed = rowsOf(speed, 9, 5);
    expect(changed.row("number", "Speed")).toMatchObject({ value: 9, defaultValue: 5 });
    changed.row("number", "Speed").onChange(5);
    // The Class's own default stays a choice of its own: the copy then holds no value.
    changed.row("number", "Speed").onChange(1);
    changed.row("number", "Speed").onChange(7);
    expect(changed.written).toEqual([5, undefined, 7]);
    // A Structure resets field by field to the Prefab's, whole again once every field matches.
    const stats = rowsOf({ name: "Stats", typeId: "struct", typeClassId: "stats" }, { "f-speed": 7, "f-icon": "" }, { "f-speed": 6 });
    expect(stats.row("number", "Stats Speed")).toMatchObject({ value: 7, defaultValue: 6 });
    stats.row("number", "Stats Speed").onChange(6);
    expect(stats.written).toEqual([{ "f-speed": 6 }]);
    // A Prefab value the variable no longer takes is no default.
    expect(rowsOf(speed, 9, "fast").row("number", "Speed")).toMatchObject({ defaultValue: 1 });
  });

  it("offers Reset on a stored value that reads as the Class's: an equal one, or one the variable no longer takes", () => {
    const speed = { name: "Speed", typeId: "float", defaultValue: 1 };
    for (const stored of [1, "fast"]) {
      const { row, written } = rowsOf(speed, stored);
      expect(row("number", "Speed")).toMatchObject({ value: 1, inherits: true, overridden: true });
      row("number", "Speed").onReset!();
      expect(written).toEqual([undefined]);
    }
    // One a component only holds as its Prefab's copy is not its own.
    for (const copy of [1, "fast"]) expect(rowsOf(speed, copy, copy).row("number", "Speed").overridden).toBeUndefined();
    expect(rowsOf(speed).row("number", "Speed").overridden).toBeUndefined();
  });

  it("asks for an Asset of the field's type and writes the pick into that field alone", () => {
    const { row, written, picks } = rowsOf({ name: "Stats", typeId: "struct", typeClassId: "stats" }, { "f-speed": 7, "f-icon": "" });
    row("asset", "Stats Icon").onPick();
    expect(picks).toMatchObject([{ kind: "asset", constraint: "Texture" }]);
    picks[0]!.write("tex-1");
    expect(written).toEqual([{ "f-speed": 7, "f-icon": "tex-1" }]);
  });

  it("shows a Class value, asks for a Class of its base, and stores nothing when Reset clears it", () => {
    const { row, written, picks } = rowsOf({ name: "Weapon", typeId: "class", typeClassId: "Item" }, "Sword");
    const weapon = row("asset", "Weapon");
    expect(weapon).toMatchObject({ value: "Sword", displayLabel: "Sword", defaultValue: null });
    weapon.onPick();
    expect(picks).toMatchObject([{ kind: "class", constraint: "Item" }]);
    weapon.onChange(null);
    expect(written).toEqual([undefined]);
  });

  it("resets a Vector to the variable's default in the row's own form", () => {
    const { row, written } = rowsOf({ name: "Offset", typeId: "vec3", defaultValue: { x: 1, y: 2, z: 3 } }, { x: 0, y: 0, z: 0 });
    const offset = row("vector3", "Offset");
    expect(offset.defaultValue).toEqual([1, 2, 3]);
    offset.onChange(offset.defaultValue!);
    expect(written).toEqual([undefined]);
  });
});
