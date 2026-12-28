import { describe, expect, it } from "vitest";
import { createDataTreeEntry, type DataFieldSnapshot } from "@haptic/core";
import { validateDataDefinition, validateDataEntry, type DataValidationIssue } from "./data-values";
import type { StructField } from "./type-assets";
import { mergeEngineTypeSchemas, type TypeSchemas } from "./type-defaults";

type Rules = { required?: unknown; min?: number; max?: number };
const field = (typeId: string, extra: Partial<StructField> & Rules = {}): StructField =>
  ({ id: "f", name: "Field", typeId, ...extra }) as StructField;
const schemasOf = (fields: StructField[], definitions: TypeSchemas["dataDefinitions"] = {}): TypeSchemas => mergeEngineTypeSchemas({
  structs: {},
  enums: { team: { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }] } },
  dataDefinitions: { stats: { name: "Stats", fields }, ...definitions },
});
const ASSETS: Record<string, string> = {
  tex: "Texture", rtt: "RenderTargetTexture", mat: "Material", inst: "MaterialInstance", anim: "Animation", sprite: "SpriteAnimation", snd: "Audio",
};
const coded = (issues: readonly DataValidationIssue[]) => issues.map((entry) => `data.${entry.code} ${entry.severity} ${entry.path}`.trim());

/** An entry of Definition Stats, whose one field is `spec`, holding `value`. */
function entry(spec: StructField, value: unknown, schema?: DataFieldSnapshot[], guid = "stats"): string[] {
  const row = createDataTreeEntry({ id: "e", name: "Row", values: { f: value }, schema });
  return coded(validateDataEntry(row, guid, schemasOf([spec]), { assetTypeForGuid: (asset) => ASSETS[asset] }));
}
/** An entry of no Definition holding `value` under Field. */
const untyped = (value: unknown): string[] =>
  coded(validateDataEntry(createDataTreeEntry({ id: "e", name: "Row", values: { Field: value } }), null, schemasOf([])));
const definition = (fields: StructField[], definitions?: TypeSchemas["dataDefinitions"]): string[] =>
  coded(validateDataDefinition({ kind: "dataDefinition", fields }, schemasOf(fields, definitions), "stats"));

describe("each rule for Data assets finds its fault and leaves correct data alone", () => {
  const nested = (typeClassId: string) => field("struct", { typeClassId });
  const child = { child: { name: "Child", fields: [{ id: "c", name: "Count", typeId: "int" }] } };
  const icons = field("int", { container: "map", keyTypeId: "string" });
  const pair = (first: string, second: string) => [{ key: first, value: 1 }, { key: second, value: 2 }];
  const texture = field("asset", { typeClassId: "Texture" });
  const team = field("enum", { typeClassId: "team" });
  const stored = (typeId: string, id = "f", name = "Field"): DataFieldSnapshot => ({ id, name, typeId });

  const rows: Array<[id: string, severity: "error" | "warning", path: string, faulty: () => string[], correct: () => string[]]> = [
    ["data.missing-definition", "error", "", () => entry(field("int"), 1, undefined, "gone"), () => entry(field("int"), 1)],
    ["data.required", "error", "Field", () => entry(field("string", { required: true }), " "), () => entry(field("string", { required: true }), "Sword")],
    ["data.required", "error", "Field", () => entry(field("int", { required: true, container: "array" }), []), () => entry(field("int", { required: true, container: "array" }), [0])],
    ["data.out-of-range", "error", "Field", () => entry(field("float", { min: 1, max: 3 }), 3.5), () => entry(field("float", { min: 1, max: 3 }), 3)],
    ["data.invalid-range", "error", "Field", () => definition([field("float", { min: 3, max: 1 })]), () => definition([field("float", { min: 1, max: 1 })])],
    ["data.invalid-range", "error", "Field", () => definition([field("string", { min: 1 })]), () => definition([field("int", { min: 1, defaultValue: 1 })])],
    ["data.invalid-rule", "error", "Field", () => definition([field("string", { required: "yes" })]), () => definition([field("string", { required: true })])],
    ["data.invalid-value", "error", "Field", () => untyped(new Date(0)), () => untyped({ any: [1, "two", null] })],
    ["data.asset-type", "error", "Field", () => entry(texture, "snd"), () => entry(texture, "tex")],
    ["data.missing-asset", "error", "Field", () => entry(texture, "gone"), () => entry(texture, "")],
    ["data.missing-enum", "error", "Field", () => definition([field("enum", { typeClassId: "gone" })]), () => definition([team])],
    ["data.missing-enum-member", "warning", "Field", () => entry(team, "m-gone"), () => entry(team, "m-red")],
    ["data.missing-structure", "error", "Field", () => definition([nested("gone")], child), () => definition([nested("child")], child)],
    ["data.unsupported-type", "error", "Field", () => definition([field("delegate")]), () => definition([field("transform")])],
    ["data.duplicate-key", "error", "Field.1.key", () => entry(icons, pair("a", "a")), () => entry(icons, pair("a", "b"))],
    ["data.recursive-schema", "error", "Field", () => definition([nested("stats")]), () => definition([nested("child")], child)],
    ["data.invalid-schema", "error", "Field", () => definition([field("int"), field("int", { id: "g" })]), () => definition([field("int"), field("int", { id: "g", name: "Other" })])],
    ["data.ambiguous-schema", "error", "", () => entry(field("int"), 1, [stored("int"), stored("int")]), () => entry(field("int"), 1, [stored("int")])],
    ["data.unknown-field", "warning", "Old", () => entry(field("int", { id: "g" }), 1, [stored("int", "f", "Old")]), () => entry(field("int"), 1, [stored("int", "f", "Old")])],
    ["data.type-changed", "warning", "Field", () => entry(field("float"), 1, [stored("int")]), () => entry(field("float"), 1, [stored("float")])],
  ];

  it.each(rows)("%s (%s, at %j)", (id, severity, path, faulty, correct) => {
    // The one that names the fault is the only one of its id, whatever else the fault leads to.
    expect(faulty().filter((line) => line.startsWith(`${id} `) || line === id)).toEqual([`${id} ${severity} ${path}`.trim()]);
    expect(correct()).toEqual([]);
  });

  it("data.asset-type takes every asset the field's picker offers", () => {
    const issues = (typeClassId: string | undefined, asset: string) => entry(field("asset", { typeClassId }), asset);
    for (const [type, asset] of [["Texture", "rtt"], ["Material", "inst"], ["Animation", "sprite"], ["Animation", "anim"], [undefined, "snd"]] as const) {
      expect(issues(type, asset), `${type} ${asset}`).toEqual([]);
    }
    for (const [type, asset] of [["RenderTargetTexture", "tex"], ["MaterialInstance", "mat"], ["SpriteAnimation", "anim"]] as const) {
      expect(issues(type, asset), `${type} ${asset}`).toEqual(["data.asset-type error Field"]);
    }
  });
});
