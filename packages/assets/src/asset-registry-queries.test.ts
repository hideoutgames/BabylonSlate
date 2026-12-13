import { describe, expect, it } from "vitest";
import { collectAssetDependencyMetadata } from "./asset-dependencies";
import { encodeAssetDocument } from "./asset-document";
import { readHassetHeader } from "./hasset";

type Node = { id: string; type: string; data: Record<string, unknown> };
type Edge = { source: string; target: string; targetHandle: string };

const queriesOf = (nodes: Node[], edges: Edge[] = [], type = "Class") =>
  collectAssetDependencyMetadata(type, { nodes, edges }).packageQueries;

/** The Make Structure node the editor places for an Asset Filter: its field snapshot and defaults. */
const makeFilter = (id: string, data: Record<string, unknown> = {}): Node => ({
  id, type: "struct.make", data: {
    structGuid: "engine:AssetFilter",
    fields: [
      { name: "Folders", typeId: "string", container: "array", defaultValue: [] },
      { name: "Recursive", typeId: "bool", defaultValue: true },
      { name: "Types", typeId: "enum", typeClassId: "engine:AssetType", container: "array", defaultValue: [] },
      { name: "Classes", typeId: "class", typeClassId: "Object", container: "array", defaultValue: [] },
      { name: "IncludeSubclasses", typeId: "bool", defaultValue: true },
      { name: "NameContains", typeId: "string", defaultValue: "" },
    ],
    ...data,
  },
});

describe("Asset Registry package queries", () => {
  it("records each folder query's literal arguments with the node's own defaults", () => {
    expect(queriesOf([
      { id: "path", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "/assets//Weapons/" } },
      { id: "type", type: "assetRegistry.getAssetsByType", data: { "default:type": "Texture", "default:folder": "assets/UI", "default:recursive": false } },
      { id: "class", type: "assetRegistry.getAssetsByClass", data: { "default:class": "Weapon" } },
      { id: "one", type: "assetRegistry.getAssetByPath", data: { "default:path": "assets/Logo.texture.hasset" } },
      { id: "has", type: "assetRegistry.folderHasAssets", data: { "default:folder": "assets/Levels" } },
      { id: "sub", type: "assetRegistry.getSubFolders", data: { "default:folder": "assets/Maps" } },
      // The same query twice is stored once.
      { id: "again", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "assets/Weapons" } },
    ])).toEqual([
      { classes: ["Weapon"], folders: [""], recursive: true },
      { folders: ["assets/Levels"], recursive: true },
      // Sub-folders come from the assets below a folder at any depth.
      { folders: ["assets/Maps"], recursive: true },
      { folders: ["assets/UI"], recursive: false, types: ["Texture"] },
      { folders: ["assets/Weapons"], recursive: false },
      { path: "assets/Logo.texture.hasset" },
    ]);
  });

  it("records nothing for a query whose folder or path is wired, and widens a wired flag, type or class within a literal folder", () => {
    expect(queriesOf([
      { id: "name", type: "string.literal", data: {} },
      { id: "path", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "assets/Ignored" } },
      { id: "one", type: "assetRegistry.getAssetByPath", data: { "default:path": "assets/Ignored.texture.hasset" } },
      { id: "byType", type: "assetRegistry.getAssetsByType", data: { "default:folder": "assets/Mixed", "default:recursive": false } },
      { id: "anyType", type: "assetRegistry.getAssetsByType", data: {} },
      { id: "byClass", type: "assetRegistry.getAssetsByClass", data: { "default:folder": "assets/Enemies", "default:class": "Boss", "default:includeSubclasses": false } },
    ], [
      { source: "name", target: "path", targetHandle: "folder" },
      { source: "name", target: "one", targetHandle: "path" },
      { source: "name", target: "byType", targetHandle: "type" },
      { source: "name", target: "byType", targetHandle: "recursive" },
      // A computed type over every root would ship the whole project, so it records nothing.
      { source: "name", target: "anyType", targetHandle: "type" },
      { source: "name", target: "byClass", targetHandle: "includeSubclasses" },
    ])).toEqual([
      { classes: ["Boss"], folders: ["assets/Enemies"], recursive: true },
      { folders: ["assets/Mixed"], recursive: true },
    ]);
  });

  it("reads Find Assets' filter from its literal or from a Make Structure fed by a literal Make Array", () => {
    expect(queriesOf([
      { id: "literal", type: "assetRegistry.findAssets", data: { "default:filter": { Folders: ["assets/Props"], Types: ["Model"], Recursive: false } } },
      { id: "find", type: "assetRegistry.findAssets", data: {} },
      makeFilter("filter", { "default:NameContains": "Rock", "default:Recursive": false }),
      { id: "folders", type: "array.make", data: { count: 2, "default:item0": "assets/Rocks", "default:item1": "Cliffs" } },
    ], [
      { source: "filter", target: "find", targetHandle: "filter" },
      { source: "folders", target: "filter", targetHandle: "Folders" },
    ])).toEqual([
      { folders: ["Cliffs", "assets/Rocks"], nameContains: "Rock", recursive: false },
      { folders: ["assets/Props"], recursive: false, types: ["Model"] },
    ]);
  });

  it("reads a folder typed on a Make String wired in, as a user builds Find Assets' Folders (Make Array items take no typed value)", () => {
    expect(queriesOf([
      { id: "find", type: "assetRegistry.findAssets", data: {} },
      makeFilter("filter"),
      { id: "folders", type: "array.make", data: { count: 1 } },
      { id: "loot", type: "literal.makeString", data: { "default:in": "assets/Loot" } },
      { id: "byPath", type: "assetRegistry.getAssetsByPath", data: {} },
      { id: "gems", type: "literal.makeString", data: { "default:in": "assets/Gems" } },
    ], [
      { source: "filter", target: "find", targetHandle: "filter" },
      { source: "folders", target: "filter", targetHandle: "Folders" },
      { source: "loot", target: "folders", targetHandle: "item0" },
      { source: "gems", target: "byPath", targetHandle: "folder" },
    ])).toEqual([
      { folders: ["assets/Gems"], recursive: false },
      { folders: ["assets/Loot"], recursive: true },
    ]);
  });

  it("records nothing for Find Assets when its Folders are computed, or a constraint is computed over every root", () => {
    expect(queriesOf([
      { id: "name", type: "string.literal", data: {} },
      { id: "find", type: "assetRegistry.findAssets", data: {} },
      makeFilter("filter"),
      { id: "folders", type: "array.make", data: { count: 1 } },
      { id: "everyRoot", type: "assetRegistry.findAssets", data: {} },
      makeFilter("anyRoot"),
    ], [
      { source: "filter", target: "find", targetHandle: "filter" },
      { source: "folders", target: "filter", targetHandle: "Folders" },
      { source: "name", target: "folders", targetHandle: "item0" },
      { source: "anyRoot", target: "everyRoot", targetHandle: "filter" },
      { source: "name", target: "anyRoot", targetHandle: "Types" },
    ])).toBeUndefined();
  });

  it("reads queries in a Scene's script and in function graphs, and keeps them in the saved header", async () => {
    const scene = collectAssetDependencyMetadata("Scene", {
      actors: [],
      script: { nodes: [], edges: [], functionGraphs: {
        listLoot: { nodes: [{ id: "q", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "assets/Loot", "default:recursive": true } }], edges: [] },
      } },
    });
    expect(scene.packageQueries).toEqual([{ folders: ["assets/Loot"], recursive: true }]);
    const bytes = await encodeAssetDocument({ type: "Scene", name: "Main", guid: "main", version: 1, payload: {
      actors: [], script: { nodes: [{ id: "q", type: "assetRegistry.getAssetsByPath", data: { "default:folder": "assets/Loot" } }], edges: [] },
    } });
    expect(readHassetHeader(bytes).packageQueries).toEqual([{ folders: ["assets/Loot"], recursive: false }]);
  });
});
