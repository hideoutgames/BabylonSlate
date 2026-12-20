import { describe, expect, it, vi } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { getTile, TERRAIN_E, TERRAIN_W } from "@haptic/assets";
import { createActor, createDefaultScene, type DocumentRef, type ProjectDocument, type SaveGameDefinition, type SerializedGraph } from "@haptic/core";
import { EXEC, pin } from "@haptic/scripting";
import { defaultNodeRegistry } from "./graph-validation";
import { DocumentService } from "./document-service";
import { createPlayContentService } from "./play-content-service";
import { GraphScriptCompileCache } from "./script-compiler";
import type { ProjectService } from "./project-service";
import { CURRENT_PAYLOAD, CURRENT_RECEIVER, runStaleGlobalEventScripts, STALE_CALLER, STALE_DELIVERY, STALE_GLOBAL_EVENT_GUID, STALE_RECEIVER } from "../testing/global-event-stale-fixture";

/** A loaded document, as read back from its JSON file. */
function fromDisk<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function logGraph(message: string): SerializedGraph {
  return {
    nodes: [
      { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
      { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: { "default:message": message } },
    ],
    edges: [{ id: "e1", source: "tick", target: "log", sourceHandle: "execOut", targetHandle: "execIn" }],
  };
}

type Asset = { guid: string; type: string; name: string; path: string; content: unknown; header?: Record<string, unknown>; parentClass?: string };

/** A project with the given saved assets and an editor that can open them in tabs. */
function createPlayContent(assets: readonly Asset[], readAssetChunk: (path: string, chunkId: string) => Promise<Uint8Array | null> = async () => null,
  projectDocument: ProjectDocument | null = null) {
  const documents = new DocumentService();
  const files = new Map(assets.map((asset) => [asset.path, asset.content]));
  const indexed = assets.map((asset) => ({
    path: asset.path, rootId: "project",
    header: { guid: asset.guid, type: asset.type, name: asset.name, payload: asset.header ?? {}, ...(asset.parentClass ? { parentClass: asset.parentClass } : {}) },
  }));
  const project = {
    guid: "project-guid",
    plugins: [],
    // The project root's folder tree as the registry builds it: the Asset Registry checks read its folders and roots.
    registry: { generation: 0, list: () => indexed, getRoot: () => undefined, getByPath: (path: string) => indexed.find((entry) => entry.path === path),
      listRoots: () => [{ id: "project" }], folderTree: () => ({ name: "assets", path: "assets", children: [], assets: [] }) },
    loadDocument: vi.fn(async (_kind: string, path: string) => fromDisk(files.get(path))),
    documentContentFromStored: (_kind: string, stored: { payload: unknown }) => fromDisk(stored.payload),
    guidForPath: (path: string) => assets.find((asset) => asset.path === path)?.guid ?? null,
  } as unknown as ProjectService;
  const compiled: string[] = [];
  const playContent = createPlayContentService({
    documents,
    project,
    readAssetChunk,
    projectDocument: () => projectDocument,
    onPreviewScriptsCompiled: (signature) => compiled.push(signature),
  });
  const open = (ref: DocumentRef) => documents.openDocument(project, ref, null, true);
  return { documents, project, playContent, compiled, open };
}

describe("createPlayContentService", () => {
  it("records a whole-project compile under the open graphs' signature until a Class changes", async () => {
    const { documents, playContent, compiled, open } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
    ]);
    const id = await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });

    await playContent.collectPlayPreviewScripts(new Set(["hero"]));
    expect(compiled).toEqual([]);

    const { bundles } = await playContent.collectPlayPreviewScripts();
    expect(bundles.map((bundle) => bundle.classId)).toContain("Hero");
    expect(compiled).toEqual([playContent.graphSignature(undefined)]);

    documents.updateGraph(id, logGraph("edited"));
    expect(playContent.graphSignature(undefined)).not.toBe(compiled[0]);
  });

  it("makes the compiled signature stale when a Global Event's fields change, as a graph using it compiles differently", async () => {
    const score = { name: "Score", fields: [{ id: "f-points", name: "Points", typeId: "int" }] };
    const { documents, playContent, open } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
      { guid: "ge-score", type: "GlobalEvent", name: "Score", path: "Score.globalevent.hasset", content: score, header: score },
    ]);
    await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });
    const id = await open({ kind: "global-event", path: "Score.globalevent.hasset", label: "Score" });
    const compiledSignature = await playContent.compileOpenGraphs(undefined);
    expect(playContent.graphSignature(undefined)).toBe(compiledSignature);

    documents.updateAssetDocument(id, { ...score, fields: [{ id: "f-points", name: "Points", typeId: "float" }] });
    expect(playContent.graphSignature(undefined)).not.toBe(compiledSignature);
  });

  it("reports a Get Save node whose field the closed default Save Game no longer has, and recompiles once a field is retyped", async () => {
    const progress: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "gold", name: "Gold", type: "int", defaultValue: 0 }] };
    const hero: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "get-coins", type: "saveGame.getField", position: { x: 0, y: 100 }, data: { fieldId: "coins", fieldName: "Coins", typeId: "int", title: "Get Save Coins" } },
        { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: "run", source: "begin", sourceHandle: "execOut", target: "log", targetHandle: "execIn" },
        { id: "value", source: "get-coins", sourceHandle: "value", target: "log", targetHandle: "message" },
      ],
    };
    const project = { settings: { saveGame: { definitionGuid: "save-progress", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false } } } as unknown as ProjectDocument;
    const { documents, playContent, open } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: hero },
      { guid: "save-progress", type: "SaveGame", name: "Progress", path: "Progress.savegame.hasset", content: progress },
    ], undefined, project);
    const { diagnostics } = await playContent.collectPlayPreviewScripts(new Set(["hero", "save-progress"]));
    expect(diagnostics.filter((entry) => entry.code === "saveGame.missing_field").map((entry) => [entry.severity, entry.nodeId, entry.message])).toEqual([
      ["error", "get-coins", "The Save Game field 'Coins' no longer exists. Delete the node or replace it with another field's"],
    ]);

    await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });
    const saveId = await open({ kind: "save-game", path: "Progress.savegame.hasset", label: "Progress" });
    const compiledSignature = await playContent.compileOpenGraphs(undefined);
    expect(playContent.graphSignature(undefined)).toBe(compiledSignature);
    // A default value is not compiled; a field's type is.
    documents.updateAssetDocument(saveId, { ...progress, fields: [{ ...progress.fields[0]!, defaultValue: 5 }] });
    expect(playContent.graphSignature(undefined)).toBe(compiledSignature);
    documents.updateAssetDocument(saveId, { ...progress, fields: [{ ...progress.fields[0]!, type: "float" }] });
    expect(playContent.graphSignature(undefined)).not.toBe(compiledSignature);
  });

  it("reports a saved wire to a missing pin and a node of an unknown type, opening the Class without changing it", async () => {
    const hero: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: { "default:message": "never" } },
        { id: "where", type: "transform.getActorLocation", position: { x: 0, y: 200 }, data: { title: "Get Actor Location" } },
      ],
      // Print's execution input is `execIn`: this wire names a pin it lacks, so Print never runs.
      edges: [{ id: "run", source: "begin", sourceHandle: "execOut", target: "log", targetHandle: "exec" }],
    };
    const saved = fromDisk(hero);
    const { documents, playContent, open } = createPlayContent([{ guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: hero }]);
    await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });
    // Opening shows the graph without the wire, but neither changes nor dirties the document.
    expect(documents.getDirtyDocuments()).toEqual([]);
    expect(hero).toEqual(saved);
    const { diagnostics } = await playContent.collectPlayPreviewScripts();
    expect(diagnostics.filter((entry) => entry.code === "ref.missing_pin" || entry.code === "node.unknown_type")
      .map(({ severity, code, nodeId, relatedNodeId }) => ({ severity, code, nodeId, relatedNodeId }))).toEqual([
      { severity: "error", code: "node.unknown_type", nodeId: "where", relatedNodeId: undefined },
      { severity: "error", code: "ref.missing_pin", nodeId: "log", relatedNodeId: "begin" },
    ]);
    expect(hero).toEqual(saved);
  });

  it("reports a Class whose code generation fails as a Play compile error naming the Class, instead of leaving it out", async () => {
    if (!defaultNodeRegistry().get("test.playCodegenFailure")) {
      defaultNodeRegistry().register({
        id: "test.playCodegenFailure",
        title: "Codegen Failure",
        category: "debug",
        pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
        codegen: () => { throw new Error("codegen exploded"); },
      });
    }
    const broken: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "broken", type: "test.playCodegenFailure", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [{ id: "exec", source: "begin", target: "broken", sourceHandle: "execOut", targetHandle: "execIn" }],
    };
    const { playContent } = createPlayContent([
      { guid: "broken", type: "Class", name: "Broken Door", path: "Broken.class.hasset", content: broken, header: { className: "Broken Door" } },
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.class.hasset", content: logGraph("hi") },
    ]);
    const { bundles, diagnostics } = await playContent.collectPlayPreviewScripts(new Set(["broken", "hero"]));
    expect(bundles.map((bundle) => bundle.classId)).toEqual(["Hero"]);
    expect(diagnostics.filter((entry) => entry.severity === "error").map(({ code, message, assetGuid, graphId }) => ({ code, message, assetGuid, graphId }))).toEqual([{
      code: "compile.codegen_failed",
      message: 'Class "Broken Door" could not be compiled: codegen exploded. Fix or remove the node that causes it, then Play again.',
      assetGuid: "Broken.class.hasset",
      graphId: "graph:Broken.class.hasset",
    }]);
  });

  it("warns at Play about stored Class variable values whose variable is gone or no longer takes them, by display names", async () => {
    const base: SerializedGraph = { ...logGraph("base"), members: [{ id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 }] };
    const child: SerializedGraph = { ...logGraph("child"), classDefaults: { "var-gone": 2, "var-health": "lots" } };
    const arena = { ...createDefaultScene(), actors: [createActor("a0", "Hero 1", { classId: "Base", variables: { "var-gone": 1, "var-health": true } })] };
    const { playContent } = createPlayContent([
      { guid: "base", type: "Class", name: "Base", path: "Base.hasset", content: base },
      { guid: "child", type: "Class", name: "Child", path: "Child.hasset", content: child, parentClass: "Base" },
      { guid: "arena", type: "Scene", name: "Arena", path: "Arena.hasset", content: arena },
    ]);
    const { diagnostics } = await playContent.collectPlayPreviewScripts(new Set(["base", "child", "arena"]));
    expect(diagnostics.filter((entry) => entry.code === "member.missing_variable" || entry.code === "member.value_type_mismatch")
      .map((entry) => [entry.severity, entry.assetGuid, entry.actorId ?? null, entry.message])).toEqual([
      ["warning", "Arena.hasset", "a0", "Hero 1 holds a value for a variable Base no longer has, so the game ignores it. Remove the value in the Inspector."],
      ["warning", "Arena.hasset", "a0", "Hero 1's Health value true is not a Float any more, so the game uses the variable's default. Set the value again."],
      ["warning", "Child.hasset", null, "Child holds a value for a variable Base no longer has, so the game ignores it. Remove the value in the Inspector."],
      ["warning", "Child.hasset", null, 'Child\'s Health value "lots" is not a Float any more, so the game uses the variable\'s default. Set the value again.'],
    ]);
  });

  it("compiles graphs saved before a Global Event changed against its fields now, with no diagnostics", async () => {
    const { playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: STALE_CALLER },
      { guid: "fan", type: "Class", name: "Fan", path: "Fan.hasset", content: STALE_RECEIVER },
      { guid: "bonus", type: "Class", name: "Bonus", path: "Bonus.hasset", content: CURRENT_RECEIVER },
      { guid: STALE_GLOBAL_EVENT_GUID, type: "GlobalEvent", name: "Ping", path: "Ping.globalevent.hasset", content: CURRENT_PAYLOAD, header: CURRENT_PAYLOAD },
    ]);
    const { bundles, diagnostics } = await playContent.collectPlayPreviewScripts();
    expect(diagnostics.filter((diagnostic) => diagnostic.severity !== "warning").map((diagnostic) => diagnostic.code)).toEqual([]);
    expect(await runStaleGlobalEventScripts(bundles)).toEqual(STALE_DELIVERY);
  });

  it("compiles Create Scene Layer of a Scene Layer without a script, its Layer typed as that layer's class", async () => {
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "create", type: "scene-layer.create", position: { x: 200, y: 0 }, data: { "default:asset": "hud" } },
        { id: "remove", type: "scene-layer.remove", position: { x: 400, y: 0 }, data: {} },
      ],
      edges: [
        { id: "x1", source: "begin", target: "create", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "x2", source: "create", target: "remove", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "d1", source: "create", target: "remove", sourceHandle: "out", targetHandle: "layer" },
      ],
    };
    const { playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: graph },
      { guid: "hud", type: "SceneLayer", name: "Hud", path: "Hud.scenelayer.hasset", content: { name: "Hud", actors: [] } },
    ]);
    const { bundles, diagnostics } = await playContent.collectPlayPreviewScripts();
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error").map((diagnostic) => diagnostic.message)).toEqual([]);
    expect(bundles.find((bundle) => bundle.classId === "Hero")?.source).toContain("ctx.createSceneLayerAsync(");
  });

  it("leaves a Class edit made while a whole-project compile loads closed Classes uncompiled", async () => {
    // Goblin loads from disk before the compile reaches the open Hero tab.
    const { documents, project, playContent, compiled, open } = createPlayContent([
      { guid: "goblin", type: "Class", name: "Goblin", path: "Goblin.hasset", content: logGraph("goblin") },
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
    ]);
    const id = await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });
    const beforeEdit = playContent.graphSignature(undefined);
    const load = vi.mocked(project.loadDocument).getMockImplementation()!;
    let finishLoad!: () => void;
    vi.mocked(project.loadDocument).mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => { finishLoad = resolve; });
      return load(...args);
    });

    const compiling = playContent.collectPlayPreviewScripts();
    documents.updateGraph(id, logGraph("edited"));
    finishLoad();
    const { bundles } = await compiling;

    const hero = bundles.find((bundle) => bundle.classId === "Hero")?.source;
    expect(hero).toContain("saved");
    expect(hero).not.toContain("edited");
    expect(compiled).toEqual([beforeEdit]);
    expect(playContent.graphSignature(undefined)).not.toBe(beforeEdit);
  });

  it("makes the compiled signature stale when an open Animation Graph's compiled graph changes", async () => {
    const graph = createDefaultAnimGraph();
    const { documents, playContent, open } = createPlayContent([
      { guid: "locomotion", type: "AnimationGraph3D", name: "Locomotion", path: "Locomotion.hasset", content: graph },
    ]);
    const id = await open({ kind: "anim-graph-3d", path: "Locomotion.hasset", label: "Locomotion" });
    const compiledSignature = await playContent.compileOpenGraphs(undefined);
    expect(playContent.graphSignature(undefined)).toBe(compiledSignature);

    documents.updateAssetDocument(id, {
      ...graph,
      animationObject: { ...graph.animationObject, nodes: [...graph.animationObject.nodes, ...logGraph("tick").nodes] },
    });
    expect(playContent.graphSignature(undefined)).not.toBe(compiledSignature);
  });

  it("fails a Play compile on an unreadable required Class and skips it in a whole-project compile", async () => {
    const { project, playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
    ]);
    vi.mocked(project.loadDocument).mockRejectedValue(new Error("disk read failed"));

    await expect(playContent.collectPlayPreviewScripts(new Set(["hero"]))).rejects.toThrow(
      "Could not load Class Hero.hasset: disk read failed",
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(playContent.collectPlayPreviewScripts()).resolves.toMatchObject({ bundles: [] });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("reuses the graphs Compile on Save compiled for a Play closure compile, and compiles nothing for the next Play", async () => {
    const { playContent, open } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
    ]);
    await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });
    const generated = vi.spyOn(GraphScriptCompileCache.prototype, "retainGraph");
    try {
      await playContent.compileOpenGraphs(undefined);
      expect(generated).toHaveBeenCalledOnce();
      const first = await playContent.collectPlayPreviewScripts(new Set(["hero"]), undefined, undefined, { traceExecution: true });
      const second = await playContent.collectPlayPreviewScripts(new Set(["hero"]), undefined, undefined, { traceExecution: true });
      expect(generated).toHaveBeenCalledOnce();
      expect(second.bundles.find((bundle) => bundle.classId === "Hero")).toBe(first.bundles.find((bundle) => bundle.classId === "Hero"));
    } finally { generated.mockRestore(); }
  });

  it("compiles a closed Class from the stored document Play preparation handed it, without reading it again", async () => {
    const { project, playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("on disk") },
    ]);
    vi.mocked(project.loadDocument).mockClear();
    const stored = new Map([["hero", { type: "Class", version: 1, payload: logGraph("prepared") as unknown as Record<string, unknown> }]]);
    const { bundles } = await playContent.collectPlayPreviewScripts(new Set(["hero"]), undefined, undefined, { storedDocuments: stored });
    expect(bundles.find((bundle) => bundle.classId === "Hero")?.source).toContain("prepared");
    expect(project.loadDocument).not.toHaveBeenCalled();
  });

  it("collects only requested Play assets and prefers an unsaved open tab over the saved file", async () => {
    const { documents, project, playContent, open } = createPlayContent([
      { guid: "lake", type: "Water", name: "Lake", path: "Lake.hasset", content: { opacity: 0.25 } },
      { guid: "sea", type: "Water", name: "Sea", path: "Sea.hasset", content: { opacity: 0.5 } },
    ]);
    const id = await open({ kind: "water", path: "Lake.hasset", label: "Lake" });
    documents.updateAssetDocument(id, { opacity: 0.75 });
    vi.mocked(project.loadDocument).mockClear();

    const waters = await playContent.collectPlayWaterContent(new Set(["lake"]));

    expect([...waters.keys()]).toEqual(["lake"]);
    expect(waters.get("lake")?.opacity).toBe(0.75);
    expect(project.loadDocument).not.toHaveBeenCalled();
  });

  it("maps every Input asset of the project for Play, also one only a later Scene's Class uses, as the packaged game does", async () => {
    const key = (code: string) => ({ valueType: "1d", bindings: [{ id: "key", device: "key", code }] });
    const { project, playContent } = createPlayContent([
      { guid: "start", type: "Scene", name: "Start", path: "Start.hasset", content: createDefaultScene() },
      { guid: "jump", type: "InputAction", name: "Jump", path: "Jump.hasset", content: { valueType: "button", bindings: [{ id: "key", device: "key", code: "Space" }] } },
      // Nothing in the startup Scene's closure names it: only a Class of a Scene a Change Scene reaches uses it.
      { guid: "steer", type: "InputAxis", name: "Steer", path: "Steer.hasset", content: key("KeyD") },
    ]);
    vi.mocked(project.loadDocument).mockClear();

    // Play's prepared closure: the startup Scene and the one Input asset it references, read already.
    const assets = await playContent.collectPlayInputAssets(new Map<string, unknown>([
      ["start", createDefaultScene()],
      ["jump", { valueType: "button", bindings: [{ id: "key", device: "key", code: "Space" }] }],
    ]));

    expect(assets.map((asset) => [asset.guid, asset.type, asset.bindings.map((binding) => binding.code)])).toEqual([
      ["jump", "InputAction", ["Space"]],
      ["steer", "InputAxis", ["KeyD"]],
    ]);
    // The prepared document is reused; only the Input asset outside the closure is read.
    expect(vi.mocked(project.loadDocument).mock.calls.map(([kind, path]) => [kind, path])).toEqual([["input-axis", "Steer.hasset"]]);
  });

  it("fails Play's Input asset collection on an Input asset it cannot read", async () => {
    const { project, playContent } = createPlayContent([
      { guid: "steer", type: "InputAxis", name: "Steer", path: "Steer.hasset", content: { valueType: "1d", bindings: [] } },
    ]);
    vi.mocked(project.loadDocument).mockRejectedValueOnce(new Error("unreadable"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(playContent.collectPlayInputAssets()).rejects.toThrow("Unable to load input asset Steer");
    } finally { error.mockRestore(); }
  });

  it("collects viewport Font fallbacks and families from an unsaved open tab, as Play does", async () => {
    const saved = { family: "Saved Title", fallbackGuids: [] };
    const { documents, playContent, open } = createPlayContent([
      { guid: "title", type: "Font", name: "Title", path: "Title.hasset", content: saved, header: saved },
      { guid: "symbols", type: "Font", name: "Symbols", path: "Symbols.hasset", content: {}, header: { family: "Symbols" } },
    ], async () => new Uint8Array([1]));
    const id = await open({ kind: "font", path: "Title.hasset", label: "Title" });
    documents.updateAssetDocument(id, { family: "Edited Title", fallbackGuids: ["symbols"] });
    const scene = { ...createDefaultScene(), actors: [createActor("label", "Label", {
      components: [{ id: "text", classId: "Text3DComponent", properties: { fontAssetGuid: "title" } }],
    })] };

    expect([...(await playContent.collectPlayFontFacetypeBytes(scene)).keys()]).toEqual(["title", "symbols"]);
    expect(playContent.collectPlayFontCssStacks().fontCssStackByGuid.get("title")).toContain("Edited Title");
  });

  it("collects viewport Tilemaps with their autotile cells as the Tileset now resolves them", async () => {
    // Ledge pieces: 1 single, 2 left end, 3 middle, 4 right end; the saved Tileset has only the single piece.
    const ledges = (masks: readonly number[]) => ({
      atlasWidth: 64,
      terrains: [{ id: "ledge", name: "Ledge", style: "sides" }],
      tiles: masks.map((mask, at) => ({ id: at + 1, terrain: { id: "ledge", mask } })),
    });
    const { documents, playContent, open } = createPlayContent([
      { guid: "ledges", type: "Tileset", name: "Ledges", path: "Ledges.hasset", content: ledges([0]) },
      {
        guid: "level", type: "Tilemap", name: "Level", path: "Level.hasset",
        content: {
          tilesets: [{ guid: "ledges", firstGid: 1, tileCount: 4 }],
          width: 5,
          height: 1,
          layers: [{ id: "layer-1", chunks: [{ cx: 0, cy: 0, tiles: [0, 1, 1, 1] }] }],
        },
      },
    ]);
    const scene = { ...createDefaultScene(), actors: [createActor("map", "Map", {
      components: [{ id: "tilemap", classId: "TilemapComponent", properties: { assetGuid: "level" } }],
    })] };
    const row = async () => {
      const { tilemaps } = await playContent.collectPlayTilemapContent(scene);
      return [1, 2, 3].map((x) => getTile(tilemaps.get("level")!, "layer-1", x, 0));
    };
    expect(await row()).toEqual([1, 1, 1]);

    // The Tileset gains its end and middle pieces in an unsaved tab; the closed map follows at once.
    const id = await open({ kind: "tileset", path: "Ledges.hasset", label: "Ledges" });
    documents.updateAssetDocument(id, ledges([0, TERRAIN_E, TERRAIN_E | TERRAIN_W, TERRAIN_W]));
    expect(await row()).toEqual([2, 3, 4]);
  });
});
