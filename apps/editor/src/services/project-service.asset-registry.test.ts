import { afterEach, describe, expect, it } from "vitest";
import type { ProjectDocument, SerializedGraph, SerializedScene } from "@haptic/core";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { runProjectScene } from "../testing/run-project-scene";
import { ProjectService } from "./project-service";

/*
 * Asset Registry queries end to end, as a user builds them: eight Enum assets nothing references in assets/Loot, and an
 * Actor Class whose Begin Play lists them with Get Assets By Path and logs the count and each name from a For Each.
 * The graph is saved, then played headlessly through the editor's own Play preparation, catalog and runtime.
 */

let open: ProjectService | null = null;
afterEach(async () => {
  await open?.closeProject();
  open = null;
});

async function lootProject(): Promise<{ service: ProjectService; document: ProjectDocument }> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Loot");
  const service = new ProjectService(storage);
  open = service;
  const { document } = await service.loadCurrentProject();
  for (let index = 0; index < 8; index++) {
    await service.saveDocument("enum", `assets/Loot/Item${index}.hasset`, { kind: "enum", members: [{ name: "Common", value: 0 }] });
  }
  return { service, document };
}

/** Begin Play → Print the result's length → For Each → Break Asset Data → Log Name; `folder` wires the query's Folder. */
function looterGraph(folder: { literal: string } | { built: [string, string] }): SerializedGraph {
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { __nodeType: type, ...data } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
  const fields = mergeEngineTypeSchemas().structs["engine:AssetData"]!.fields;
  const graph: SerializedGraph = {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      node("query", "assetRegistry.getAssetsByPath", "literal" in folder ? { "default:folder": folder.literal } : {}),
      node("length", "array.length"),
      node("count", "debug.print"),
      node("each", "flow.forEach"),
      node("data", "struct.break", { structGuid: "engine:AssetData", fields }),
      node("name", "debug.log", { category: "Loot" }),
    ],
    edges: [
      wire("begin", "execOut", "count", "execIn"), wire("query", "assets", "length", "array"), wire("length", "out", "count", "value"),
      wire("count", "execOut", "each", "execIn"), wire("query", "assets", "each", "array"), wire("each", "element", "data", "in"),
      wire("each", "loopBody", "name", "execIn"), wire("data", "Name", "name", "message"),
    ],
    members: [],
  };
  if ("built" in folder) {
    graph.nodes.push(node("join", "string.concat", { "default:a": folder.built[0], "default:b": folder.built[1] }));
    graph.edges.push(wire("join", "out", "query", "folder"));
  }
  return graph;
}

async function playLooter(service: ProjectService, document: ProjectDocument, graph: SerializedGraph) {
  await service.saveDocument("graph", "assets/Looter.class.hasset", graph, { parentClass: "Actor" });
  const scenePath = document.scenes[0]!;
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [...scene.actors, {
    id: "looter", name: "Looter", classId: "Looter", parentId: null, folderId: null, visible: true, locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [],
  }] });
  return runProjectScene({ project: service, document, scenePath, ticks: 2 });
}

describe("Asset Registry queries in Play", () => {
  it("lists every asset in a folder typed on the node, though nothing references them", async () => {
    const { service, document } = await lootProject();
    const run = await playLooter(service, document, looterGraph({ literal: "assets/Loot" }));
    expect(run.problems).toEqual([]);
    expect(run.logs.filter((line) => !line.includes("Always Package Folders"))).toEqual(
      ["8", "Item0", "Item1", "Item2", "Item3", "Item4", "Item5", "Item6", "Item7"],
    );
  });

  it("lists nothing for a folder built while the game runs, and says to add it to Always Package Folders", async () => {
    const { service, document } = await lootProject();
    const run = await playLooter(service, document, looterGraph({ built: ["assets/", "Loot"] }));
    expect(run.problems).toEqual([]);
    expect(run.logs.filter((line) => line === "0" || line.startsWith("Item"))).toEqual(["0"]);
    expect(run.logs.filter((line) => line.includes("Always Package Folders"))).toEqual([
      expect.stringContaining('"assets/Loot"'),
    ]);
  });
});
