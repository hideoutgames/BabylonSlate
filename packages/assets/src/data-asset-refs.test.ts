import { describe, expect, it } from "vitest";
import { clearDeletedAssetRefs } from "./clear-asset-refs";
import { replaceClassAssetReferences } from "./class-asset-refs";
import { dataAssetDependencies, dataGraphAssetDependencies } from "./data-asset-refs";
import { remapImportResultGuids } from "./importers/guid-remap";
import type { ImportResult } from "./importers/types";

function tree() {
  return { kind: "dataTree", defaultDefinitionGuid: "weapon", entries: [{
    id: "texture", parentId: null, name: "hero", values: {
      Label: "texture", assetGuid: "texture", ClassText: "Hero", ClassGuidText: "hero",
      Icon: "texture", Spawn: "Hero", Stats: { Portrait: "texture", Caption: "texture", Grade: "Common" },
    }, schema: [
      { id: "Label", name: "Label", typeId: "string" }, { id: "assetGuid", name: "assetGuid", typeId: "string" },
      { id: "ClassText", name: "ClassText", typeId: "string" }, { id: "ClassGuidText", name: "ClassGuidText", typeId: "string" },
      { id: "Icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
      { id: "Spawn", name: "Spawn", typeId: "class", typeClassId: "Hero" },
      { id: "Stats", name: "Stats", typeId: "struct", typeClassId: "stats", fields: [
        { id: "Portrait", name: "Portrait", typeId: "asset", typeClassId: "Texture" },
        { id: "Caption", name: "Caption", typeId: "string" }, { id: "Grade", name: "Grade", typeId: "enum", typeClassId: "grade" },
      ] },
    ],
  }] };
}
function imported(type: string, guid: string, payload: Record<string, unknown>): ImportResult {
  return { type, guid, name: guid, version: 1, dependencies: [], payload: {}, chunks: [
    { id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify(payload)) },
  ] };
}
function body(asset: ImportResult): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(asset.chunks[0]!.data));
}

describe("Data Definition and owned entry reference lifecycle", () => {
  it("collects typed values and definition defaults without inferring references from entry identity or text", () => {
    expect(dataAssetDependencies("DataTree", tree(), [{ guid: "hero", classId: "Hero" }]))
      .toEqual(["grade", "hero", "stats", "texture", "weapon"]);
    expect(dataAssetDependencies("DataTree", { ...tree(), entries: [{ id: "texture", parentId: null, name: "hero", values: { Icon: "texture" } }] }))
      .toEqual(["weapon"]);
    const definition = { kind: "dataDefinition", fields: [
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", defaultValue: "texture", description: "unrelated" },
      { id: "label", name: "Label", typeId: "string", defaultValue: "unrelated", category: "unrelated" },
      { id: "grade", name: "Grade", typeId: "enum", typeClassId: "grade" },
    ] };
    expect(dataAssetDependencies("DataDefinition", definition)).toEqual(["grade", "texture"]);
  });

  it("remaps bundled schemas and typed values without changing the tree's entry IDs or names", () => {
    const source = tree();
    const results = [
      imported("DataTree", "weapons", source),
      imported("DataDefinition", "weapon", { kind: "dataDefinition", fields: [
        { id: "stats", name: "Stats", typeId: "struct", typeClassId: "stats" },
        { id: "title", name: "Title", typeId: "string", defaultValue: "stats" },
      ] }),
      imported("Structure", "stats", { kind: "structure", guid: "stats", fields: [{ id: "Grade", name: "Grade", typeId: "enum", typeClassId: "grade" }] }),
      imported("Enum", "grade", { kind: "enum", guid: "grade", name: "grade", members: [{ name: "Common", value: 0 }] }),
      imported("Texture", "texture", {}),
    ];
    const [weapons, definition, stats, grade, texture] = remapImportResultGuids(results, new Set(["weapons", "weapon", "stats", "grade", "texture"]));
    expect(body(weapons!)).toMatchObject({ defaultDefinitionGuid: definition!.guid, entries: [{ id: "texture", parentId: null, name: "hero", values: {
      Icon: texture!.guid, Label: "texture", assetGuid: "texture", Stats: { Portrait: texture!.guid, Caption: "texture", Grade: "Common" },
    } }] });
    expect(body(definition!)).toMatchObject({ fields: [{ id: "stats", typeClassId: stats!.guid }, { defaultValue: "stats" }] });
    expect(body(stats!)).toMatchObject({ guid: stats!.guid, fields: [{ typeClassId: grade!.guid }] });
    expect(body(grade!)).toMatchObject({ guid: grade!.guid, name: "grade" });
    expect(body(results[0]!)).toEqual(source);
  });

  it("uses a definition for external entries without snapshots during import, reference discovery, and deletion", () => {
    const fields = [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }, { id: "label", name: "Label", typeId: "string" }];
    const payload = { kind: "dataTree", defaultDefinitionGuid: "weapon", entries: [{ id: "texture", parentId: null, name: "texture", values: { icon: "texture", label: "texture" } }] };
    const resolve = (guid: string) => guid === "weapon" ? fields : undefined;
    expect(dataAssetDependencies("DataTree", payload, [], resolve)).toEqual(["texture", "weapon"]);
    const results = remapImportResultGuids([
      imported("DataTree", "tree", payload), imported("DataDefinition", "weapon", { kind: "dataDefinition", fields }), imported("Texture", "texture", {}),
    ], new Set(["texture"]));
    expect(body(results[0]!)).toMatchObject({ entries: [{ id: "texture", parentId: null, name: "texture", values: { icon: results[2]!.guid, label: "texture" } }] });
    expect(clearDeletedAssetRefs(payload, new Set(["texture"]), new Set(), resolve).value.entries)
      .toEqual([{ id: "texture", parentId: null, name: "texture", values: { icon: "", label: "texture" } }]);
  });

  it("follows inherited Definition overrides without remapping parent identities or treating untyped values as references", () => {
    const fields = [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }, { id: "label", name: "Label", typeId: "string" }];
    const resolve = (guid: string) => ["default-def", "override-def"].includes(guid) ? fields : undefined;
    const source = { kind: "dataTree", defaultDefinitionGuid: "default-def", entries: [
      { id: "default-def", parentId: "default-texture", name: "Inherited", values: { icon: "default-texture", label: "override-texture" } },
      { id: "default-texture", parentId: null, name: "default-def", values: {} },
      { id: "override-root", parentId: "default-texture", name: "Override", definitionGuid: "override-def", values: {} },
      { id: "override-child", parentId: "override-root", name: "Child", values: { icon: "override-texture" } },
      { id: "group", parentId: "default-texture", name: "Group", definitionGuid: null, values: { icon: "untyped-texture" } },
      { id: "group-child", parentId: "group", name: "Past Group", values: { icon: "group-child-texture" } },
      { id: "retired", parentId: "group", name: "Retired", values: { icon: "retired-texture" }, schema: fields },
    ] };
    expect(dataAssetDependencies("DataTree", source, [], resolve))
      .toEqual(["default-def", "default-texture", "group-child-texture", "override-def", "override-texture", "retired-texture"]);
    const results = remapImportResultGuids([
      imported("DataTree", "tree", source), imported("DataDefinition", "default-def", { kind: "dataDefinition", fields }),
      imported("DataDefinition", "override-def", { kind: "dataDefinition", fields }), imported("Texture", "default-texture", {}),
      imported("Texture", "override-texture", {}),
    ], new Set(["default-def", "override-def", "default-texture", "override-texture"]));
    expect(body(results[0]!)).toMatchObject({ defaultDefinitionGuid: results[1]!.guid, entries: [
      { id: "default-def", parentId: "default-texture", name: "Inherited", values: { icon: results[3]!.guid, label: "override-texture" } },
      { id: "default-texture", parentId: null, name: "default-def" },
      { definitionGuid: results[2]!.guid }, { values: { icon: results[4]!.guid } },
      { definitionGuid: null, values: { icon: "untyped-texture" } }, { values: { icon: "group-child-texture" } },
      { values: { icon: "retired-texture" } },
    ] });
    const cleared = clearDeletedAssetRefs(source, new Set(["default-def", "override-def", "default-texture", "override-texture", "retired-texture", "untyped-texture", "group-child-texture"]), new Set(), resolve).value;
    expect(cleared).toMatchObject({ defaultDefinitionGuid: null, entries: [
      { id: "default-def", parentId: "default-texture", values: { icon: "", label: "override-texture" } },
      { id: "default-texture", parentId: null }, { definitionGuid: null }, { values: { icon: "" } },
      { definitionGuid: null, values: { icon: "untyped-texture" } }, { values: { icon: "" } },
      { values: { icon: "" } },
    ] });
  });

  it("retains explicit schema references on damaged hierarchies without guessing inherited schemas", () => {
    const fields = [{ id: "Icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }];
    const source = { kind: "dataTree", defaultDefinitionGuid: "weapon", entries: [
      { id: "explicit", parentId: "missing", name: "Explicit", definitionGuid: "weapon", values: { Icon: "explicit-texture" } },
      { id: "saved", parentId: "missing", name: "Saved", values: { Icon: "saved-texture" }, schema: fields },
      { id: "inherited", parentId: "missing", name: "Inherited", values: { Icon: "unknown-texture" } },
    ] };
    const resolve = (guid: string) => guid === "weapon" ? fields : undefined;
    expect(dataAssetDependencies("DataTree", source, [], resolve)).toEqual(["explicit-texture", "saved-texture", "weapon"]);
    expect(clearDeletedAssetRefs(source, new Set(["explicit-texture", "saved-texture", "unknown-texture", "missing"]), new Set(), resolve).value.entries)
      .toMatchObject([{ parentId: "missing", values: { Icon: "" } }, { parentId: "missing", values: { Icon: "" } }, { parentId: "missing", values: { Icon: "unknown-texture" } }]);
  });

  it("resolves nested definitions for defaults, owned entries, and map keys without embedded snapshots", () => {
    const child = { kind: "dataDefinition", fields: [
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", defaultValue: "" },
      { id: "caption", name: "Caption", typeId: "string", defaultValue: "" },
    ] };
    const value = { icon: "texture", caption: "texture" };
    const parent = { kind: "dataDefinition", fields: [
      { id: "child", name: "Child", typeId: "struct", typeClassId: "child", defaultValue: value },
      { id: "keys", name: "Keys", typeId: "string", container: "map", keyTypeId: "struct", keyTypeClassId: "child", defaultValue: [{ key: value, value: "texture" }] },
    ] };
    const payload = { kind: "dataTree", defaultDefinitionGuid: "parent", entries: [{ id: "texture", parentId: null, name: "texture", values: { child: value, keys: [{ key: value, value: "texture" }] } }] };
    const resolve = (guid: string) => guid === "parent" ? parent.fields : guid === "child" ? child.fields : undefined;
    expect(dataAssetDependencies("DataDefinition", parent, [], resolve)).toEqual(["child", "texture"]);
    expect(dataAssetDependencies("DataTree", payload, [], resolve)).toEqual(["parent", "texture"]);
    const results = remapImportResultGuids([
      imported("DataDefinition", "parent", parent), imported("DataDefinition", "child", child),
      imported("DataTree", "tree", payload), imported("Texture", "texture", {}),
    ], new Set(["child", "texture"]));
    const mapped = { icon: results[3]!.guid, caption: "texture" };
    expect(body(results[0]!)).toMatchObject({ fields: [
      { typeClassId: results[1]!.guid, defaultValue: mapped },
      { keyTypeClassId: results[1]!.guid, defaultValue: [{ key: mapped, value: "texture" }] },
    ] });
    expect(body(results[2]!)).toMatchObject({ entries: [{ id: "texture", parentId: null, name: "texture", values: { child: mapped, keys: [{ key: mapped, value: "texture" }] } }] });
    const cleared = { icon: "", caption: "texture" };
    expect(clearDeletedAssetRefs(parent, new Set(["texture"]), new Set(), resolve).value.fields)
      .toMatchObject([{ defaultValue: cleared }, { defaultValue: [{ key: cleared, value: "texture" }] }]);
    expect(clearDeletedAssetRefs(payload, new Set(["texture"]), new Set(), resolve).value.entries)
      .toMatchObject([{ id: "texture", parentId: null, name: "texture", values: { child: cleared, keys: [{ key: cleared, value: "texture" }] } }]);
  });

  it.each(["Icon", "Portrait"])("retains nested default references whether the saved snapshot has the field's old or new name (%s)", (authoredName) => {
    const child = { kind: "dataDefinition", fields: [
      { id: "icon", name: "Portrait", typeId: "asset", typeClassId: "Texture" },
      { id: "caption", name: "Caption", typeId: "string" },
    ] };
    // Persisted snapshots before/after default reconciliation retain the removed
    // field and keep the stable identity of Icon when it becomes Portrait; values are keyed by that id either way.
    const savedFields = [
      { id: "icon", name: authoredName, typeId: "asset", typeClassId: "Texture" },
      { id: "caption", name: "Caption", typeId: "string" },
      { id: "retired", name: "Retired", typeId: "asset", typeClassId: "Texture" },
    ];
    const value = { icon: "texture", caption: "retired-texture", retired: "retired-texture" };
    const parent = { kind: "dataDefinition", fields: [
      { id: "child", name: "Child", typeId: "struct", typeClassId: "child", fields: savedFields, defaultValue: value },
      { id: "items", name: "Items", typeId: "struct", typeClassId: "child", container: "array", fields: savedFields, defaultValue: [value] },
      { id: "map", name: "Map", typeId: "struct", typeClassId: "child", container: "map", keyTypeId: "struct", keyTypeClassId: "child", fields: savedFields, keyFields: savedFields, defaultValue: [{ key: value, value }] },
    ] };
    const resolve = (guid: string) => guid === "child" ? child.fields : undefined;
    expect(dataAssetDependencies("DataDefinition", parent, [], resolve)).toEqual(["child", "retired-texture", "texture"]);

    const results = remapImportResultGuids([
      imported("DataDefinition", "parent", parent), imported("DataDefinition", "child", child),
      imported("Texture", "texture", {}), imported("Texture", "retired-texture", {}),
    ], new Set(["child", "texture", "retired-texture"]));
    const mapped = { icon: results[2]!.guid, caption: "retired-texture", retired: results[3]!.guid };
    expect(body(results[0]!)).toMatchObject({ fields: [
      { id: "child", typeClassId: results[1]!.guid, fields: savedFields, defaultValue: mapped },
      { id: "items", typeClassId: results[1]!.guid, fields: savedFields, defaultValue: [mapped] },
      { id: "map", typeClassId: results[1]!.guid, keyTypeClassId: results[1]!.guid, fields: savedFields, keyFields: savedFields, defaultValue: [{ key: mapped, value: mapped }] },
    ] });

    const cleared = { icon: "", caption: "retired-texture", retired: "" };
    expect(clearDeletedAssetRefs(parent, new Set(["texture", "retired-texture"]), new Set(), resolve).value.fields)
      .toMatchObject([{ defaultValue: cleared }, { defaultValue: [cleared] }, { defaultValue: [{ key: cleared, value: cleared }] }]);
    expect(parent.fields[0]!.defaultValue).toEqual(value);
  });

  it("clears typed references and Class values while preserving every owned entry and ordinary string", () => {
    const source = tree();
    const cleared = clearDeletedAssetRefs(source, new Set(["texture", "weapon", "stats", "grade"]));
    expect(cleared.value).toMatchObject({ defaultDefinitionGuid: null, entries: [{ id: "texture", parentId: null, name: "hero", values: {
      Label: "texture", assetGuid: "texture", Icon: "", Stats: { Portrait: "", Caption: "texture", Grade: "Common" },
    } }] });
    expect(cleared.value.entries[0]!.schema[6]).not.toHaveProperty("typeClassId");
    const hero = { guid: "hero", classId: "Hero" };
    const replaced = replaceClassAssetReferences(source, [{ ...hero, replacement: { guid: "npc", classId: "NPC" } }]);
    expect(replaced.value.entries[0]).toMatchObject({ id: "texture", parentId: null, name: "hero", values: { Spawn: "NPC", ClassText: "Hero", ClassGuidText: "hero" } });
    expect(replaced.value.entries[0]!.schema[5]!.typeClassId).toBe("NPC");
    expect(clearDeletedAssetRefs(source, new Set(["hero"]), new Set(["Hero"])).value.entries[0]!.values)
      .toMatchObject({ Spawn: "", ClassText: "Hero", ClassGuidText: "hero" });
    expect(source.entries[0]!.values.Icon).toBe("texture");
    expect(clearDeletedAssetRefs(source, new Set(["unrelated"])).value).toBe(source);
  });

  it("traverses typed containers and nested map keys while preserving text, tags, and array positions", () => {
    const row = { id: "row", parentId: null, name: "Entry", values: {
      Icons: ["texture", "keep", "texture"],
      ByAsset: [{ key: "texture", value: "Delete Pair" }, { key: "keep", value: "texture" }],
      ByStats: [{ key: { Icon: "texture", Caption: "texture" }, value: "texture" }],
      Actors: ["Hero", "Keep"], Tags: ["texture", "hero"],
      ByClass: [{ key: "Hero", value: "Hero" }, { key: "Keep", value: "Hero" }],
    }, schema: [
      { id: "Icons", name: "Icons", typeId: "asset", container: "array" },
      { id: "ByAsset", name: "ByAsset", typeId: "string", container: "map", keyTypeId: "asset" },
      { id: "ByStats", name: "ByStats", typeId: "string", container: "map", keyTypeId: "struct", keyTypeClassId: "stats", keyFields: [
        { id: "Icon", name: "Icon", typeId: "asset", typeClassId: "Texture" }, { id: "Caption", name: "Caption", typeId: "string" },
      ] },
      { name: "Actors", typeId: "class", container: "array" }, { name: "Tags", typeId: "tag", container: "array" },
      { name: "ByClass", typeId: "class", container: "map", keyTypeId: "class", keyTypeClassId: "Hero" },
    ] };
    const payload = { kind: "dataTree", defaultDefinitionGuid: "inventory", entries: [row] };
    expect(dataAssetDependencies("DataTree", payload, [{ guid: "hero", classId: "Hero" }])).toEqual(["hero", "inventory", "keep", "stats", "texture"]);
    const mapped = remapImportResultGuids([imported("DataTree", "inventory-tree", payload), imported("Texture", "texture", {}), imported("Structure", "stats", {})], new Set(["texture", "stats"]));
    expect(body(mapped[0]!).entries).toMatchObject([{ values: { Icons: [mapped[1]!.guid, "keep", mapped[1]!.guid], ByStats: [{ key: { Icon: mapped[1]!.guid, Caption: "texture" }, value: "texture" }], Tags: ["texture", "hero"] }, schema: [{}, {}, { keyTypeClassId: mapped[2]!.guid }, {}, {}, {}] }]);
    expect(clearDeletedAssetRefs(payload, new Set(["texture"]), new Set(["Hero"])).value.entries[0]!.values).toEqual({
      Icons: ["", "keep", ""], ByAsset: [{ key: "keep", value: "texture" }],
      ByStats: [{ key: { Icon: "", Caption: "texture" }, value: "texture" }],
      Actors: ["", "Keep"], Tags: ["texture", "hero"], ByClass: [{ key: "Keep", value: "" }],
    });
  });

  it("tracks graph assets and typed literals without treating entry paths as assets", () => {
    const props = { definitionGuid: "weapon", "default:tree": "tree", "default:entryPath": "texture", "default:name": "texture", dataSchema: [
      { id: "Icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
      { id: "Metadata", name: "Metadata", typeId: "struct", typeClassId: "metadata", fields: [{ id: "Name", name: "Name", typeId: "string" }, { id: "Asset", name: "Asset", typeId: "string" }] },
    ], "default:values": { Icon: "texture", Metadata: { Name: "Label", Asset: "texture" } } };
    const graph = { nodes: [
      { type: "editorData.updateEntry", data: { properties: props } },
      { type: "data.readEntry", data: { properties: { definitionGuid: "weapon", "default:tree": "tree", "default:entryPath": "unused" } } },
      { type: "editorData.reorderChildren", data: { properties: { "default:tree": "tree", "default:entryPaths": ["texture", "unused"] } } },
      { type: "editorData.moveEntry", data: { properties: { "default:tree": "tree", "default:entryPath": "Branch/texture", "default:newParentPath": "texture" } } },
    ] };
    expect(dataGraphAssetDependencies(graph)).toEqual(["metadata", "texture", "tree", "weapon"]);
    const mapped = remapImportResultGuids([imported("Class", "class", graph), imported("Texture", "texture", {})], new Set(["texture"]));
    expect(body(mapped[0]!).nodes).toMatchObject([{ data: { properties: { "default:entryPath": "texture", "default:name": "texture", "default:values": { Icon: mapped[1]!.guid, Metadata: { Name: "Label", Asset: "texture" } } } } }, {}, { data: { properties: { "default:entryPaths": ["texture", "unused"] } } }, { data: { properties: { "default:entryPath": "Branch/texture", "default:newParentPath": "texture" } } }]);
    const cleared = clearDeletedAssetRefs(graph, new Set(["texture"])).value;
    expect(cleared.nodes[0]!.data.properties).toMatchObject({ "default:entryPath": "texture", "default:name": "texture", "default:values": { Icon: "", Metadata: { Name: "Label", Asset: "texture" } } });
    expect(cleared.nodes[2]!.data.properties).toMatchObject({ "default:entryPaths": ["texture", "unused"] });
    expect(cleared.nodes[3]!.data.properties).toMatchObject({ "default:entryPath": "Branch/texture", "default:newParentPath": "texture" });
    const replaced = replaceClassAssetReferences(graph, [{ guid: "texture", classId: "Legacy", replacement: null }]).value;
    expect(replaced.nodes[0]!.data.properties)
      .toMatchObject({ "default:entryPath": "texture", "default:name": "texture", "default:values": { Icon: "" } });
    expect(replaced.nodes[2]!.data.properties).toMatchObject({ "default:entryPaths": ["texture", "unused"] });
  });

  it("follows an Unknown read's Data Definition pin through import, deletion and dependencies", () => {
    const graph = { nodes: [{ type: "data.readUnknownEntry", data: { properties: { "default:definition": "weapon", "default:entryPath": "weapon" } } }] };
    expect(dataGraphAssetDependencies(graph)).toEqual(["weapon"]);
    const mapped = remapImportResultGuids([imported("Class", "class", graph), imported("DataDefinition", "weapon", {})], new Set(["weapon"]));
    expect(mapped[1]!.guid).not.toBe("weapon");
    expect(body(mapped[0]!).nodes).toMatchObject([{ data: { properties: { "default:definition": mapped[1]!.guid, "default:entryPath": "weapon" } } }]);
    expect(clearDeletedAssetRefs(graph, new Set(["weapon"])).value.nodes[0]!.data.properties)
      .toEqual({ "default:definition": "", "default:entryPath": "weapon" });
  });
});

it("lists a Data Tree Entry's tree, follows it through an import and clears the whole value with a deleted tree", () => {
  const value = { Tree: "items", Entry: "Weapons/Sword", EntryId: "e-sword" };
  const quiver = { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "bow", parentId: null, name: "Bow",
    schema: [{ id: "f-ammo", name: "Ammo", typeId: "struct", typeClassId: "engine:DataTreeEntry" }], values: { "f-ammo": value } }] };
  expect(dataAssetDependencies("DataTree", quiver)).toEqual(["items"]);
  const [mapped, items] = remapImportResultGuids([imported("DataTree", "quiver", quiver), imported("DataTree", "items", {})], new Set(["items"]));
  expect(items!.guid).not.toBe("items");
  expect(body(mapped!)).toMatchObject({ entries: [{ values: { "f-ammo": { ...value, Tree: items!.guid } } }] });
  expect(clearDeletedAssetRefs(quiver, new Set(["items"])).value.entries[0]!.values).toEqual({ "f-ammo": { Tree: "", Entry: "" } });
  expect(clearDeletedAssetRefs(quiver, new Set(["other"])).changed).toBe(false);
});
