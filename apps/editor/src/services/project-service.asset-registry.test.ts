import { afterEach, describe, expect, it, vi } from "vitest";
import { readAssetDocumentHeader } from "@haptic/assets";
import { createActor, type ProjectDocument, type SerializedGraph, type SerializedScene } from "@haptic/core";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { runProjectScene } from "../testing/run-project-scene";
import { ProjectService } from "./project-service";

/*
 * Asset Registry queries end to end, as a user builds them: eight Enum assets nothing references in assets/Loot, and an
 * Actor Class whose Begin Play lists them with Get Assets by Path and logs the count and each name from a For Each.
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

async function playLooter(service: ProjectService, document: ProjectDocument, graph: SerializedGraph, ticks = 2) {
  await service.saveDocument("graph", "assets/Looter.class.hasset", graph, { parentClass: "Actor" });
  const scenePath = document.scenes[0]!;
  const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
  await service.saveDocument("scene", scenePath, { ...scene, actors: [...scene.actors, {
    id: "looter", name: "Looter", classId: "Looter", parentId: null, folderId: null, visible: true, locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [],
  }] });
  return runProjectScene({ project: service, document, scenePath, ticks });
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

  it("loads each listed asset within the ticks of a headless run, however slow the project is to read", async () => {
    const { service, document } = await lootProject();
    const graph = looterGraph({ literal: "assets/Loot" });
    // Break Asset Data → Load Asset (Async) → Log Name: nothing but the query names the assets, so each loads only then.
    graph.nodes.push({ id: "load", type: "assets.asyncLoad", position: { x: 0, y: 0 }, data: { __nodeType: "assets.asyncLoad" } });
    const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
    graph.edges = [...graph.edges.filter((edge) => edge.target !== "name" || edge.targetHandle !== "execIn"),
      wire("each", "loopBody", "load", "execIn"), wire("data", "Asset", "load", "asset"), wire("load", "completed", "name", "execIn")];
    const registry = service.registry!, locate = registry.getAssetLocator.bind(registry);
    vi.spyOn(registry, "getAssetLocator").mockImplementation(async (...asked) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return locate(...asked);
    });
    const run = await playLooter(service, document, graph, 20);
    expect(run.problems).toEqual([]);
    expect(run.logs.filter((line) => line.startsWith("Item"))).toEqual(["Item0", "Item1", "Item2", "Item3", "Item4", "Item5", "Item6", "Item7"]);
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

describe("a graph Class that Code names", () => {
  const flowerGraph = (message: string) => ({
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: { __nodeType: "flow.event.beginPlay" } },
      { id: "log", type: "debug.log", position: { x: 0, y: 0 }, data: { __nodeType: "debug.log", "default:message": message } },
    ],
    edges: [{ id: "exec", source: "begin", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }],
    members: [],
  });
  const spawner = (name: string, before = "") =>
    `export default class Spawner extends Actor {\n  // Flower\n  override async beginPlay(): Promise<void> {\n    ${before}await Engine.Actor.spawnActor(${name});\n  }\n}\n`;

  /** A graph Class Flower that logs "bloom", and a Code Actor in the scene whose `source` spawns it. */
  async function gardenProject(source: string) {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Garden");
    const service = new ProjectService(storage);
    open = service;
    const { document } = await service.loadCurrentProject();
    await service.extensions.refresh({}, true);
    await service.saveDocument("graph", "assets/Flower.class.hasset", flowerGraph("bloom"), { parentClass: "Actor" });
    await service.saveDocument("code", "assets/Spawner.code.hasset", { source }, { parentClass: "Actor" });
    const scenePath = document.scenes[0]!;
    const scene = (await service.loadDocument("scene", scenePath)) as SerializedScene;
    await service.saveDocument("scene", scenePath, { ...scene, actors: [...scene.actors, createActor("spawner", "Spawner", { classId: "Spawner" })] });
    const guidOf = (path: string) => service.registry!.getByPath(path)!.header.guid;
    return { service, storage, document, scenePath, guidOf };
  }

  it("stores none of a Code class's shown names, and lists them all", async () => {
    const { service, storage } = await gardenProject(`export default class Spawner extends Actor {
  maxHP = 100;
  onHit = new EventDispatcher<[newHP: number, number]>();
  takeHP(byHP: number): number { return byHP; }
}
`);
    const path = "assets/Spawner.code.hasset";
    const names = (payload: Record<string, unknown> | undefined) => [...payload!.functions as Row[], ...payload!.variables as Row[], ...payload!.dispatchers as Row[]]
      .flatMap((row) => [row.name, ...(row.pins ?? []).map((pin) => pin.name)]);
    type Row = { name?: string; pins?: Array<{ name?: string }> };
    // Only what no id gives: the Return Value, and the value without a label.
    expect(names(readAssetDocumentHeader(await storage.readBinary(path)).payload)).toEqual([undefined, undefined, "Return Value", undefined, undefined, undefined, "NewInput"]);
    expect(names(service.registry!.getByPath(path)!.header.payload)).toEqual(["Take HP", "By HP", "Return Value", "Max HP", "On Hit", "New HP", "NewInput"]);
  });

  it("keeps being the class Code spawns after a rename, which rewrites its name in the source", async () => {
    const { service, document, scenePath, guidOf } = await gardenProject(spawner("Flower"));

    await service.renameAsset(guidOf("assets/Flower.class.hasset"), "Rose");

    expect(await service.loadDocument("code", "assets/Spawner.code.hasset")).toMatchObject({ source: spawner("Rose") });
    const run = await runProjectScene({ project: service, document, scenePath, ticks: 3, extensions: true });
    expect(run.problems).toEqual([]);
    expect(run.logs).toContain("bloom");
  });

  it("refuses a rename to a name the code already uses, before any file changes", async () => {
    const source = spawner("Flower", "const Rose = 1;\n    ");
    const { service, guidOf } = await gardenProject(source);
    const guid = guidOf("assets/Flower.class.hasset");

    await expect(service.renameAsset(guid, "Rose")).rejects.toThrow(
      "assets/Spawner.code.hasset names Flower in its code, which cannot become Rose",
    );

    expect(service.registry!.getByGuid(guid)!.path).toBe("assets/Flower.class.hasset");
    expect(await service.loadDocument("code", "assets/Spawner.code.hasset")).toMatchObject({ source });
  });

  it("names the Class chosen under Replace Class when its own is deleted", async () => {
    const { service, document, scenePath, guidOf } = await gardenProject(spawner("Flower"));
    await service.saveDocument("graph", "assets/Rose.class.hasset", flowerGraph("rose"), { parentClass: "Actor" });
    const flower = guidOf("assets/Flower.class.hasset");

    await service.replaceClassReferencesBeforeDelete(
      [{ guid: flower, classId: "Flower", replacement: { guid: guidOf("assets/Rose.class.hasset"), classId: "Rose" } }],
      new Set([flower]),
    );
    await service.registry!.deleteAsset(flower);

    expect(await service.loadDocument("code", "assets/Spawner.code.hasset")).toMatchObject({ source: spawner("Rose") });
    const run = await runProjectScene({ project: service, document, scenePath, ticks: 3, extensions: true });
    expect(run.problems).toEqual([]);
    expect(run.logs).toContain("rose");
  });
});
