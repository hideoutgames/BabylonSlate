import { describe, expect, it } from "vitest";
import type { AssetRegistry, FolderNode, IndexedAsset } from "@haptic/assets";
import type { SerializedGraph } from "@haptic/core";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { assetLocations } from "../lib/asset-locations";
import { validateSerializedGraph } from "./graph-validation";

const asset = (path: string, rootId = "project") => ({ path, rootId, header: { guid: path, type: "Texture" } }) as unknown as IndexedAsset;
const folder = (path: string, children: FolderNode[] = []): FolderNode => ({ name: path.split("/").pop()!, path, children, assets: [] });

/** A project root holding assets/Loot (two textures) and the empty folder assets/Drafts, and a plugin root. */
const locations = assetLocations({
  generation: 1,
  list: () => [asset("assets/Loot/Coin.texture.hasset"), asset("assets/Loot/Gems/Ruby.texture.hasset"), asset("plugins/Pack/assets/Props/Crate.texture.hasset", "plugin:pack")],
  listRoots: () => [{ id: "project" }, { id: "plugin:pack" }],
  folderTree: (rootId: string) => rootId === "project"
    ? folder("assets", [folder("assets/Loot", [folder("assets/Loot/Gems")]), folder("assets/Drafts")])
    : folder("plugins/Pack/assets", [folder("plugins/Pack/assets/Props")]),
} as unknown as Pick<AssetRegistry, "list" | "listRoots" | "folderTree" | "generation">);

type Node = SerializedGraph["nodes"][number];
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data });

/** The `assetRegistry.missing_path` rows for `nodes`, as [node, pin, message]. */
function warnings(nodes: Node[], edges: SerializedGraph["edges"] = []) {
  return validateSerializedGraph({ nodes: [node("begin", "flow.event.beginPlay"), ...nodes], edges }, {
    assetGuid: "looter", graphId: "main", classId: "Looter", assetLocations: locations,
  }).filter((entry) => entry.code === "assetRegistry.missing_path").map((entry) => {
    expect(entry.severity).toBe("warning");
    return [entry.nodeId, entry.pinId, entry.message];
  });
}

describe("Asset Registry literal paths", () => {
  it("suggests the root prefix a folder lacks, and the casing of one that differs only in case", () => {
    expect(warnings([
      node("noRoot", "assetRegistry.getAssetsByPath", { "default:folder": "Loot" }),
      node("pluginRoot", "assetRegistry.getAssetsByType", { "default:folder": "Props", "default:type": "Texture" }),
      node("wrongCase", "assetRegistry.folderHasAssets", { "default:folder": "assets/loot/gems" }),
      node("path", "assetRegistry.getAssetByPath", { "default:path": "Loot/Coin.texture.hasset" }),
    ])).toEqual([
      ["noRoot", "folder", 'Folder "Loot" does not exist. Did you mean "assets/Loot"?'],
      ["pluginRoot", "folder", 'Folder "Props" does not exist. Did you mean "plugins/Pack/assets/Props"?'],
      ["wrongCase", "folder", 'Folder "assets/loot/gems" does not exist. Did you mean "assets/Loot/Gems"?'],
      ["path", "path", 'Asset path "Loot/Coin.texture.hasset" does not exist. Did you mean "assets/Loot/Coin.texture.hasset"?'],
    ]);
  });

  it("names an unknown folder without a suggestion when nothing close exists", () => {
    expect(warnings([node("q", "assetRegistry.getSubFolders", { "default:folder": "assets/Treasure" })])).toEqual([
      ["q", "folder", 'Folder "assets/Treasure" does not exist. Paths are full storage paths that start with their root, such as "assets/Weapons".'],
    ]);
  });

  it("accepts an existing folder, an empty one the registry knows, the empty folder (every folder) and a wired pin", () => {
    expect(warnings([
      node("exists", "assetRegistry.getAssetsByPath", { "default:folder": "/assets/Loot/" }),
      node("empty", "assetRegistry.getAssetsByPath", { "default:folder": "assets/Drafts" }),
      node("everyFolder", "assetRegistry.getAssetsByClass", { "default:folder": "", "default:class": "Actor" }),
      node("wired", "assetRegistry.getAssetsByPath", { "default:folder": "Loot" }),
      node("join", "string.concat", { "default:a": "Lo", "default:b": "ot" }),
    ], [{ id: "w", source: "join", sourceHandle: "out", target: "wired", targetHandle: "folder" }])).toEqual([]);
  });

  it("checks a folder typed on a Make String wired into a Make Array or a folder pin", () => {
    const fields = mergeEngineTypeSchemas().structs["engine:AssetFilter"]!.fields;
    expect(warnings([
      node("find", "assetRegistry.findAssets"),
      node("filter", "struct.make", { structGuid: "engine:AssetFilter", fields }),
      node("folders", "array.make", { count: 1 }),
      node("loot", "literal.makeString", { "default:in": "Loot" }),
      node("byPath", "assetRegistry.getAssetsByPath"),
      node("gems", "literal.makeString", { "default:in": "assets/loot/gems" }),
    ], [
      { id: "a", source: "filter", sourceHandle: "out", target: "find", targetHandle: "filter" },
      { id: "b", source: "folders", sourceHandle: "out", target: "filter", targetHandle: "Folders" },
      { id: "c", source: "loot", sourceHandle: "out", target: "folders", targetHandle: "item0" },
      { id: "d", source: "gems", sourceHandle: "out", target: "byPath", targetHandle: "folder" },
    ])).toEqual([
      ["loot", "in", 'Folder "Loot" does not exist. Did you mean "assets/Loot"?'],
      ["gems", "in", 'Folder "assets/loot/gems" does not exist. Did you mean "assets/Loot/Gems"?'],
    ]);
  });

  it("checks Find Assets' folders on its own filter and on a Make Asset Filter's Make Array", () => {
    const fields = mergeEngineTypeSchemas().structs["engine:AssetFilter"]!.fields;
    expect(warnings([
      node("own", "assetRegistry.findAssets", { "default:filter": { Folders: ["assets/Loot", "Loot"] } }),
      node("find", "assetRegistry.findAssets"),
      node("filter", "struct.make", { structGuid: "engine:AssetFilter", fields }),
      node("folders", "array.make", { count: 2, "default:item0": "Loot", "default:item1": "assets/Loot/Gems" }),
    ], [
      { id: "a", source: "filter", sourceHandle: "out", target: "find", targetHandle: "filter" },
      { id: "b", source: "folders", sourceHandle: "out", target: "filter", targetHandle: "Folders" },
    ])).toEqual([
      ["own", "filter", 'Folder "Loot" does not exist. Did you mean "assets/Loot"?'],
      ["folders", "item0", 'Folder "Loot" does not exist. Did you mean "assets/Loot"?'],
    ]);
  });
});
