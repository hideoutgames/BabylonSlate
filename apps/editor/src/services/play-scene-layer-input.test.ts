import { afterEach, describe, expect, it } from "vitest";
import { createDefaultSceneLayer, type ProjectDocument, type SerializedGraph, type SerializedScene } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { inputEventBindingRow } from "../lib/graph-inspector";
import { inputAssetCatalog } from "../lib/input-asset-catalog";
import { runProjectScene } from "../testing/run-project-scene";
import { defaultNodeRegistry } from "./graph-hydration";
import { ProjectService } from "./project-service";
import { scriptPaletteNodes } from "./script-palette";

/*
 * Event Input in a Scene Layer's Script, as a user builds it: an Input Action named Leap bound to L, and a Scene Layer whose
 * Script graph holds the Add Node row Event Leap wired to a Log. The layer is shown by the Scene's Scene Settings >
 * Scene Layers or made by Create Scene Layer, and the Scene plays headlessly through the editor's own Play
 * preparation, input asset collection and runtime while L is pressed and released.
 */

let open: ProjectService | null = null;
afterEach(async () => {
  await open?.closeProject();
  open = null;
});

const LAYER_PATH = "assets/Hud.scenelayer.hasset";

async function inputProject(): Promise<{ service: ProjectService; document: ProjectDocument }> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Layers");
  const service = new ProjectService(storage);
  open = service;
  const { document } = await service.loadCurrentProject();
  await service.saveDocument("input-action", "assets/Input/Leap.hasset", {
    valueType: "button",
    bindings: [{ id: "leap", device: "key", code: "KeyL" }],
  });
  // An empty layer first, so its script can be built under its own `SceneLayer:<guid>` class.
  await service.saveDocument("scene-layer", LAYER_PATH, { ...createDefaultSceneLayer(), name: "Hud" });
  return { service, document };
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { __nodeType: type, ...data } });
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

/**
 * How the Event Input node is authored: the Add Node row Event Leap, or the generic Event Input Action row with Leap
 * then picked in its Input Binding dropdown (the row the pin and the Inspector share).
 */
type Authoring = "Event Leap row" | "Event Input Action row and dropdown";

/** The layer's Script: the Event Input node, added as the canvas adds an Add Node row, logging Started and Released. */
function layerScript(service: ProjectService, layerGuid: string, authoring: Authoring): SerializedGraph {
  const graph: SerializedGraph = { nodes: [], edges: [], members: [] };
  const inputAssets = inputAssetCatalog(service.registry!.list());
  const rows = scriptPaletteNodes(defaultNodeRegistry(), {
    classId: `SceneLayer:${layerGuid}`,
    parentClass: "SceneLayer",
    graph,
    inputAssets,
  });
  const title = authoring === "Event Leap row" ? "Event Leap" : "Event Input Action";
  const row = rows.find((entry) => entry.title === title);
  if (!row) throw new Error(`Add Node offers no ${title} in a Scene Layer Script`);
  const type = row.nodeType ?? row.id;
  const data: Record<string, unknown> = { ...(row.defaultData ?? {}), title: row.nodeTitle ?? row.title, __nodeType: type };
  if (authoring === "Event Input Action row and dropdown") {
    const dropdown = inputEventBindingRow(type, data["default:binding"], (binding) => { data["default:binding"] = binding; },
      inputAssets.map((asset) => ({ id: asset.guid, name: asset.name, type: asset.type })));
    if (dropdown?.kind !== "enum") throw new Error("Event Input Action has no Input dropdown");
    dropdown.onChange(inputAssets.find((asset) => asset.name === "Leap")!.guid);
  }
  graph.nodes.push(
    { id: "leap", type, position: { x: 0, y: 0 }, data },
    node("started", "debug.log", { "default:message": "leap started" }),
    node("released", "debug.log", { "default:message": "leap released" }),
  );
  graph.edges.push(wire("leap", "started", "started", "execIn"), wire("leap", "released", "released", "execIn"));
  return graph;
}

async function saveLayerScript(service: ProjectService, authoring: Authoring): Promise<string> {
  const layerGuid = service.registry!.getByPath(LAYER_PATH)!.header.guid;
  await service.saveDocument("scene-layer", LAYER_PATH, { ...createDefaultSceneLayer(), name: "Hud", script: layerScript(service, layerGuid, authoring) });
  return layerGuid;
}

/** L down before tick 2 and up before tick 4. */
const pressL = (tick: number): RawInputEvent[] =>
  tick === 2 ? [{ kind: "key", tick, phase: "down", code: "KeyL" }]
    : tick === 4 ? [{ kind: "key", tick, phase: "up", code: "KeyL" }]
      : [];

const AUTHORING: Authoring[] = ["Event Leap row", "Event Input Action row and dropdown"];

describe.each(AUTHORING)("Event Input in a Scene Layer Script in Play, authored with the %s", (authoring) => {
  it("fires for a layer the Scene shows through Scene Settings > Scene Layers", async () => {
    const { service, document } = await inputProject();
    const layerGuid = await saveLayerScript(service, authoring);
    const scenePath = document.scenes[0]!;
    const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
    await service.saveDocument("scene", scenePath, {
      ...scene,
      settings: { ...scene.settings, sceneLayers: [{ assetGuid: layerGuid, zOrder: 0, enabled: true }] },
    });

    const run = await runProjectScene({ project: service, document, scenePath, ticks: 6, input: pressL });

    expect(run.problems).toEqual([]);
    expect(run.logs).toEqual(["leap started", "leap released"]);
  }, 120_000);

  it("fires for a layer the Scene's Begin Play makes with Create Scene Layer", async () => {
    const { service, document } = await inputProject();
    const layerGuid = await saveLayerScript(service, authoring);
    const scenePath = document.scenes[0]!;
    const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
    await service.saveDocument("scene", scenePath, {
      ...scene,
      script: {
        nodes: [node("begin", "flow.event.beginPlay"), node("create", "scene-layer.create", { "default:asset": layerGuid })],
        edges: [wire("begin", "execOut", "create", "execIn")],
        members: [],
      },
    });

    const run = await runProjectScene({ project: service, document, scenePath, ticks: 6, input: pressL });

    expect(run.problems).toEqual([]);
    expect(run.logs).toEqual(["leap started", "leap released"]);
  }, 120_000);
});
