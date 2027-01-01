import { describe, expect, it, vi } from "vitest";
import { createDefaultAnimGraph, createDefaultTransitionRuleGraph } from "@haptic/anim-graph";
import { getTile, TERRAIN_E, TERRAIN_W } from "@haptic/assets";
import { createActor, createDefaultScene, createTimelineClip, type DocumentRef, type ProjectDocument, type SaveGameDefinition, type SerializedGraph } from "@haptic/core";
import { ClassRegistry } from "@haptic/object-model";
import { ScriptHost } from "@haptic/runtime";
import { EXEC, pin } from "@haptic/scripting";
import { createEditorUtilityObjects, EDITOR_UTILITY_EVENTS, fireEditorUtilityEvent } from "../lib/editor-utility-scripts";
import { defaultNodeRegistry } from "./graph-validation";
import { runtimeValueContextFromAssets } from "../lib/runtime-document-values";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { DocumentService } from "./document-service";
import { openGraphDiagnostics } from "./open-graph-diagnostics";
import { createPlayContentService } from "./play-content-service";
import { GraphScriptCompileCache } from "./script-compiler";
import type { ProjectService } from "./project-service";
import { CURRENT_PAYLOAD, CURRENT_RECEIVER, runStaleGlobalEventScripts, STALE_CALLER, STALE_DELIVERY, STALE_GLOBAL_EVENT_GUID, STALE_RECEIVER } from "../testing/global-event-stale-fixture";

vi.mock("./open-graph-diagnostics", async (importOriginal) => {
  const original = await importOriginal<typeof import("./open-graph-diagnostics")>();
  return { ...original, openGraphDiagnostics: vi.fn(original.openGraphDiagnostics) };
});

/** A node type whose code generation throws, though it validates. */
function registerCodegenFailure(): void {
  if (defaultNodeRegistry().get("test.playCodegenFailure")) return;
  defaultNodeRegistry().register({
    id: "test.playCodegenFailure",
    title: "Codegen Failure",
    category: "debug",
    pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
    codegen: () => { throw new Error("codegen exploded"); },
  });
}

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
    registry: { generation: 0, isDeletedAfterWrites: async () => false, list: () => indexed, getRoot: () => undefined, getByPath: (path: string) => indexed.find((entry) => entry.path === path),
      getByGuid: (guid: string) => indexed.find((entry) => entry.header.guid === guid),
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
    onGameScriptsCompiled: (signature) => compiled.push(signature),
  });
  const open = (ref: DocumentRef) => documents.openDocument(project, ref, null, true);
  return { documents, project, playContent, compiled, open };
}

const TEAM = { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] };
const HERO_HEADER = { variables: [{ id: "var-side", name: "Side", typeId: "enum", typeClassId: "team" }] };
const HERO: SerializedGraph = { ...logGraph("hero"), members: [{ id: "var-side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-red" }] };
const KEY = { Interpolation: "constant", ArriveTangent: 0, LeaveTangent: 0 };
/** A Scene whose actor, Switcher entry, Timeline key and event-track value name a deleted Team member. */
const ARENA = {
  ...createDefaultScene(),
  actors: [
    createActor("a0", "Hero 1", { classId: "Hero", variables: { "var-side": "m-gone", "var-old": 1 } }),
    createActor("s0", "Switcher", { classId: "SceneLayerActorSwitcher", properties: { sceneLayerActors: [{ classId: "Hero", variables: { "var-side": "m-gone" } }] } }),
  ],
  timelineClips: [{
    ...createTimelineClip("intro", "Intro"),
    objects: [
      { id: "o1", actorId: "a0", tracks: [{ id: "t1", target: { kind: "variable", property: "var-side" }, valueType: "enum", keys: [{ id: "k1", Time: 0, Value: "m-gone", ...KEY }, { id: "k2", Time: 1, Value: "m-gone", ...KEY }] }] },
      { id: "o2", actorId: "removed", tracks: [{ id: "t2", target: { kind: "visible", property: "visible" }, valueType: "bool", keys: [] }] },
    ],
    eventTracks: [
      { id: "e1", name: "On Signal", inputs: [{ name: "To", typeId: "enum", typeClassId: "team", direction: "in" }], keys: [{ id: "ek", time: 0, values: { To: "m-gone" } }] },
      { id: "e2", name: "On Finished", inputs: [], keys: [] },
    ],
  }],
};
/** A Timeline Clip asset with no Timeline Asset, whose Hero proxy keys a deleted Team member. */
const CUT = { proxies: [{ id: "hero", name: "Hero", represents: "actor", classId: "Hero",
  tracks: [{ id: "t", target: { kind: "variable", property: "var-side" }, valueType: "enum", keys: [{ id: "k", Time: 0, Value: "m-gone", ...KEY }] }] }], eventTracks: [] };
const CONTENT_ASSETS: Asset[] = [
  { guid: "team", type: "Enum", name: "Team", path: "Team.hasset", content: TEAM, header: TEAM },
  { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: HERO, header: HERO_HEADER },
  { guid: "arena", type: "Scene", name: "Arena", path: "Arena.hasset", content: ARENA },
  { guid: "cut", type: "TimelineClip3D", name: "Cut", path: "Cut.hasset", content: CUT },
];
const CONTENT_DOCUMENTS = CONTENT_ASSETS.map((asset) => ({ guid: asset.guid, type: asset.type, name: asset.name, path: asset.path, payload: asset.content as Record<string, unknown> }));
/** Play's translation context for `CONTENT_ASSETS`, with the Team Enum as given. */
function contentValues(team: unknown = TEAM) {
  return runtimeValueContextFromAssets([
    { guid: "team", type: "Enum", name: "Team", payload: team },
    { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", payload: HERO_HEADER },
  ], classGraphFromHeaderPayload);
}

describe("createPlayContentService", () => {
  it("records a whole-project compile under the open graphs' signature until a Class changes", async () => {
    const { documents, playContent, compiled, open } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("saved") },
    ]);
    const id = await open({ kind: "graph", path: "Hero.hasset", label: "Hero" });

    await playContent.compileGameScripts(new Set(["hero"]));
    expect(compiled).toEqual([]);

    const { bundles } = await playContent.compileGameScripts();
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
    const { diagnostics } = await playContent.compileGameScripts(new Set(["hero", "save-progress"]));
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

  it("makes an Animation Object wait for the latent function it calls on another Class, as a Class does, and follows its latency", async () => {
    const guard = (latent: boolean): SerializedGraph => ({
      nodes: [], edges: [],
      members: [{ id: "fn-wait", kind: "function", name: "Wait" }],
      functionGraphs: { "fn-wait": {
        nodes: [
          { id: "in", type: "functions.entry", position: { x: 0, y: 0 }, data: {} },
          ...(latent ? [{ id: "delay", type: "timers.delay", position: { x: 100, y: 0 }, data: { duration: 0.25 } }] : []),
          { id: "out", type: "functions.result", position: { x: 200, y: 0 }, data: {} },
        ],
        edges: latent ? [
          { id: "e1", source: "in", target: "delay", sourceHandle: "exec", targetHandle: "execIn" },
          { id: "e2", source: "delay", target: "out", sourceHandle: "execOut", targetHandle: "then" },
        ] : [{ id: "e1", source: "in", target: "out", sourceHandle: "exec", targetHandle: "then" }],
      } },
    });
    const callsGuard = (event: string): SerializedGraph => ({
      nodes: [
        { id: "start", type: event, position: { x: 0, y: 0 }, data: {} },
        { id: "call", type: "functions.call", position: { x: 200, y: 0 }, data: { functionName: "Wait", classId: "Guard", implicitSelf: false,
          pins: [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }] } },
      ],
      edges: [{ id: "run", source: "start", target: "call", sourceHandle: "execOut", targetHandle: "exec" }],
    });
    const { documents, playContent, open } = createPlayContent([
      { guid: "guard", type: "Class", name: "Guard", path: "Guard.hasset", content: guard(false) },
      { guid: "caller", type: "Class", name: "Caller", path: "Caller.hasset", content: callsGuard("flow.event.beginPlay") },
      { guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "Loco.anim3d.hasset",
        content: { ...createDefaultAnimGraph(), animationObject: callsGuard("anim.event.initialize") } },
    ]);
    const id = await open({ kind: "graph", path: "Guard.hasset", label: "Guard" });
    const awaited = async () => {
      const { bundles } = await playContent.compileGameScripts(new Set(["guard", "caller", "loco"]));
      return ["Caller", "AnimGraph:loco"].map((classId) =>
        /\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/.test(bundles.find((bundle) => bundle.classId === classId)!.source));
    };
    expect(await awaited()).toEqual([false, false]);
    documents.updateGraph(id, guard(true));
    expect(await awaited()).toEqual([true, true]);
  });

  it("compiles a graph's Calls of one method name on two Code classes, whose methods share an id", async () => {
    const code = (name: string, method: string): Asset => ({
      guid: name, type: "Code", name, path: `${name}.code.hasset`, parentClass: "Actor",
      content: { source: `export default class ${name} extends Actor {\n  ${method}(): void {}\n}\n` },
      header: { codeClassName: name, functions: [{ id: `code:${method}`, name: "Open", pins: [] }] },
    });
    const call = (id: string, classId: string) => ({ id, type: "functions.call", position: { x: 0, y: 0 },
      data: { memberId: "code:open", functionName: "Open", classId, implicitSelf: false } });
    const opener: SerializedGraph = {
      nodes: [{ id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} }, call("door", "Door"), call("gate", "Gate"), call("wall", "Wall")],
      edges: [["tick", "door"], ["door", "gate"], ["gate", "wall"]].map(([source, target]) =>
        ({ id: `${source}-${target}`, source: source!, sourceHandle: "execOut", target: target!, targetHandle: "execIn" })),
    };
    const { playContent } = createPlayContent([code("Door", "open"), code("Gate", "open"), code("Wall", "crack"),
      { guid: "opener", type: "Class", name: "Opener", path: "Opener.class.hasset", parentClass: "Actor", content: opener }]);
    const { diagnostics } = await playContent.compileGameScripts();
    // Wall has no method with that id: only its Call dangles.
    expect(diagnostics.filter((entry) => entry.severity === "error").map(({ code: kind, nodeId }) => [kind, nodeId])).toEqual([["member.missing_function", "wall"]]);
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
    const { diagnostics } = await playContent.compileGameScripts();
    expect(diagnostics.filter((entry) => entry.code === "ref.missing_pin" || entry.code === "node.unknown_type")
      .map(({ severity, code, nodeId, relatedNodeId }) => ({ severity, code, nodeId, relatedNodeId }))).toEqual([
      { severity: "error", code: "node.unknown_type", nodeId: "where", relatedNodeId: undefined },
      { severity: "error", code: "ref.missing_pin", nodeId: "log", relatedNodeId: "begin" },
    ]);
    expect(hero).toEqual(saved);
  });

  it("reports a Class whose code generation fails as a Play compile error naming the Class, instead of leaving it out", async () => {
    registerCodegenFailure();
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
    const { bundles, diagnostics } = await playContent.compileGameScripts(new Set(["broken", "hero"]));
    expect(bundles.map((bundle) => bundle.classId)).toEqual(["Hero"]);
    expect(diagnostics.filter((entry) => entry.severity === "error").map(({ code, message, assetGuid, graphId }) => ({ code, message, assetGuid, graphId }))).toEqual([{
      code: "compile.codegen_failed",
      message: 'Class "Broken Door" could not be compiled: codegen exploded. Fix or remove the node that causes it, then Play again.',
      assetGuid: "Broken.class.hasset",
      graphId: "graph:Broken.class.hasset",
    }]);
  });

  it("warns at Play about Class Defaults whose variable is gone, no longer takes them or names a deleted Enum member, by display names", async () => {
    const base: SerializedGraph = { ...logGraph("base"), members: [
      { id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 },
      { id: "var-side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-red" },
    ] };
    const child: SerializedGraph = { ...logGraph("child"), classDefaults: { "var-gone": 2, "var-health": "lots", "var-side": "m-gone" } };
    const { playContent } = createPlayContent([
      { guid: "team", type: "Enum", name: "Team", path: "Team.hasset", content: TEAM, header: TEAM },
      { guid: "base", type: "Class", name: "Base", path: "Base.hasset", content: base },
      { guid: "child", type: "Class", name: "Child", path: "Child.hasset", content: child, parentClass: "Base" },
    ]);
    const { diagnostics } = await playContent.compileGameScripts(new Set(["base", "child"]));
    expect(diagnostics.filter((entry) => ["member.missing_variable", "member.value_type_mismatch", "enum.missing_member"].includes(entry.code))
      .map((entry) => [entry.severity, entry.assetGuid, entry.message])).toEqual([
      ["warning", "Child.hasset", "Child holds a value for a variable Base no longer has, so the game ignores it. Remove the value in the Inspector."],
      ["warning", "Child.hasset", 'Child\'s Health value "lots" is not a Float any more, so the game uses the variable\'s default. Set the value again.'],
      ["warning", "Child.hasset", "Child's Side: Team no longer has the member this value was for, so the game uses its first member, Red. Choose another member."],
    ]);
  });

  it("reads the project's assets as often for several Classes with Class Defaults as for one", async () => {
    const readsFor = async (names: readonly string[]) => {
      const { playContent, project } = createPlayContent(names.map((name) => (
        { guid: name, type: "Class", name, path: `${name}.hasset`, content: { ...logGraph(name), classDefaults: { "var-gone": 2 } }, parentClass: "Actor" })));
      const list = vi.spyOn(project.registry!, "list");
      const { diagnostics } = await playContent.compileGameScripts(new Set(names));
      expect(diagnostics.filter((entry) => entry.code === "member.missing_variable")).toHaveLength(names.length);
      return list.mock.calls.length;
    };
    // The names the rows give Classes are gathered once, not once per Class.
    expect(await readsFor(["One", "Two", "Three", "Four"])).toBe(await readsFor(["One"]));
  });

  it("names an open Class's parent by its asset's current name at the next Play, though the Class itself did not change", async () => {
    const child: SerializedGraph = { ...logGraph("child"), classDefaults: { "var-gone": 2 } };
    const { playContent, project, open } = createPlayContent([
      { guid: "base", type: "Class", name: "Base", path: "Base.hasset", content: logGraph("base") },
      { guid: "child", type: "Class", name: "Child", path: "Child.hasset", content: child, parentClass: "Base" },
    ]);
    await open({ kind: "graph", path: "Child.hasset", label: "Child" });
    const messages = async () => (await playContent.compileGameScripts(new Set(["base", "child"]))).diagnostics.map((entry) => entry.message);
    expect(await messages()).toEqual([expect.stringContaining("a variable Base no longer has")]);
    project.registry!.getByPath("Base.hasset")!.header.name = "Fighter";
    expect(await messages()).toEqual([expect.stringContaining("a variable Fighter no longer has")]);
  });

  it("checks a Play closure's Scenes and Timeline Clip assets as Compiler Results does: values, Timeline keys and tracks", async () => {
    const { playContent } = createPlayContent(CONTENT_ASSETS);
    const rows = (await playContent.checkPlayContent(CONTENT_DOCUMENTS, contentValues())).map((entry) => [entry.severity, entry.code, entry.assetGuid, entry.actorId ?? null, entry.message]);
    const gone = " no longer has the member this value was for, so the game uses its first member, Red. Choose another member.";
    expect(rows).toEqual([
      ["error", "timeline.event_name_collision", "Arena.hasset", null, 'Intro: "On Finished" is the name of a built-in Timeline Clip event.'],
      ["warning", "timeline.missing_target", "Arena.hasset", null, "Intro: the actor its track animates no longer exists. Play skips it."],
      ["warning", "enum.missing_member", "Arena.hasset", "a0", `Hero 1's Side: Team${gone}`],
      ["warning", "member.missing_variable", "Arena.hasset", "a0", "Hero 1 holds a value for a variable Hero no longer has, so the game ignores it. Remove the value in the Inspector."],
      ["warning", "enum.missing_member", "Arena.hasset", "s0", `Switcher's Actor 1's Side: Team${gone}`],
      ["warning", "enum.missing_member", "Arena.hasset", null, `Arena › Intro › Hero 1 › Side: Team${gone}`],
      ["warning", "enum.missing_member", "Arena.hasset", null, `Arena › Intro › On Signal › To: Team${gone}`],
      ["error", "timeline.clip_asset_unbound", "Cut.hasset", null, "It has no Timeline Asset. Pick one under Timeline Asset in the Inspector."],
      ["warning", "enum.missing_member", "Cut.hasset", null, `Cut › Hero › Side: Team${gone}`],
    ]);
  });

  it("checks a Play closure's document again only when it or what its checks read changes", async () => {
    const { playContent } = createPlayContent(CONTENT_ASSETS);
    const first = await playContent.checkPlayContent(CONTENT_DOCUMENTS, contentValues());
    // The same payloads under the same catalogs: the rows are reused.
    expect(await playContent.checkPlayContent(CONTENT_DOCUMENTS, contentValues())).toEqual(first);
    // The Enum gains the member back: nothing dangles any more.
    const restored = contentValues({ kind: "enum", members: [...TEAM.members, { id: "m-gone", name: "Blue", value: 1 }] });
    expect((await playContent.checkPlayContent(CONTENT_DOCUMENTS, restored)).filter((entry) => entry.code === "enum.missing_member")).toEqual([]);
  });

  it("keeps a document's rows when an entry of a Data Tree is renamed, unless it holds a Data Tree Entry value", async () => {
    const { playContent } = createPlayContent(CONTENT_ASSETS);
    const values = (sword: string) => runtimeValueContextFromAssets([{ guid: "items", type: "DataTree", name: "Items",
      payload: { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "e", parentId: null, name: sword, values: {} }] } }], classGraphFromHeaderPayload);
    const structure = (name: string, fields: unknown[]) => {
      const reads = { count: 0 };
      return { reads, document: { guid: name, type: "Structure", name, path: `${name}.hasset`, payload: { kind: "structure", get fields() { reads.count += 1; return fields; } } as Record<string, unknown> } };
    };
    const plain = structure("Plain", [{ id: "f", name: "Power", typeId: "int", defaultValue: 1 }]);
    const holder = structure("Holder", [{ id: "f", name: "Weapon", typeId: "struct", typeClassId: "engine:DataTreeEntry", defaultValue: { Tree: "items", Entry: "Sword" } }]);
    const check = async (sword: string) => (await playContent.checkPlayContent([plain.document, holder.document], values(sword))).map((entry) => entry.message);
    expect(await check("Sword")).toEqual([]);
    const [plainReads, holderReads] = [plain.reads.count, holder.reads.count];
    expect(await check("Sword")).toEqual([]);
    expect([plain.reads.count, holder.reads.count]).toEqual([plainReads, holderReads]);
    expect(await check("Blade")).toEqual(["Holder › Weapon: 'Items' has no entry at 'Sword'. Choose an existing entry."]);
    expect(plain.reads.count).toBe(plainReads);
  });

  describe("Animation Graphs of Play's closure", () => {
    const position = { x: 0, y: 0 };
    const LOCO_ID = "anim-graph-3d:Loco.hasset";
    /** A graph whose Idle to Run rule compares a number with a Bool input, or not, and whose Side default is no member. */
    const loco = (broken: boolean) => {
      const graph = createDefaultAnimGraph("Loco", { dimension: "3d" });
      const idle = graph.stateMachine.states[0]!;
      const ruleGraph = createDefaultTransitionRuleGraph();
      const enter = ruleGraph.nodes.find((node) => node.type === "anim.rule.enterState")!.id;
      if (broken) {
        ruleGraph.nodes.push({ id: "speed", type: "variables.get", position, data: { variableId: "speed", variableName: "Speed", implicitSelf: true, typeId: "float" } });
        ruleGraph.edges.push({ id: "wire", source: "speed", sourceHandle: "value", target: enter, targetHandle: "value" });
      }
      graph.variables = [
        { id: "side", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" },
        { id: "speed", name: "Speed", typeId: "float", defaultValue: 0 },
      ];
      graph.stateMachine.states.push({ ...structuredClone(idle), id: "run", name: "Run" });
      graph.stateMachine.transitions = [{ id: "go", fromStateId: idle.id, toStateId: "run", blendSeconds: 0, priority: 0, ruleGraph } as never];
      return graph;
    };
    const assets = (content: unknown): Asset[] => [
      { guid: "team", type: "Enum", name: "Team", path: "Team.hasset", content: TEAM, header: TEAM },
      { guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "Loco.hasset", content },
    ];
    const play = async (service: ReturnType<typeof createPlayContent>["playContent"]) =>
      (await service.compileGameScripts(new Set(["loco"]), undefined, undefined, { checkAnimGraphs: true })).diagnostics
        .filter((row) => ["type.mismatch", "enum.missing_member"].includes(row.code)).map((row) => [row.severity, row.code, row.assetGuid, row.graphId, row.nodeId]);
    const staleDefault = ["warning", "enum.missing_member", "Loco.hasset", `${LOCO_ID}:anim`, "side"];
    const mismatch = ["error", "type.mismatch", "Loco.hasset", `${LOCO_ID}:go`, expect.any(String)];

    it("reports a closed graph's rule error and stale default, each once, and its content check reports neither", async () => {
      const { playContent } = createPlayContent(assets(loco(true)));
      expect(await play(playContent)).toEqual([staleDefault, mismatch]);
      expect(await playContent.checkPlayContent([{ guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "Loco.hasset", payload: loco(true) as never }], contentValues())).toEqual([]);
    });

    it("lists a graph's warnings alone when it has no error", async () => {
      const { playContent } = createPlayContent(assets(loco(false)));
      expect(await play(playContent)).toEqual([staleDefault]);
    });

    it("checks an open graph's working content instead of its file", async () => {
      const { documents, playContent, open } = createPlayContent(assets(loco(false)));
      const ref: DocumentRef = { kind: "anim-graph-3d", path: "Loco.hasset", label: "Loco" };
      await open(ref);
      documents.updateAssetDocument(LOCO_ID, loco(true) as never);
      expect(await play(playContent)).toEqual([staleDefault, mismatch]);
    });

    it("checks a graph again only once its content or what the check reads changed, though its file is read anew", async () => {
      const checks = vi.mocked(openGraphDiagnostics).mockClear();
      const { playContent, project } = createPlayContent(assets(loco(true)));
      const first = await play(playContent);
      expect(await play(playContent)).toEqual(first);
      expect(checks).toHaveBeenCalledTimes(1);
      (project.registry as unknown as { generation: number }).generation += 1;
      expect(await play(playContent)).toEqual(first);
      expect(checks).toHaveBeenCalledTimes(2);
    });

    it("keeps the rows of the last closure's graphs only", async () => {
      const checks = vi.mocked(openGraphDiagnostics).mockClear();
      const { playContent } = createPlayContent([...assets(loco(true)), { guid: "other", type: "AnimationGraph3D", name: "Other", path: "Other.hasset", content: loco(false) }]);
      const checked = async (...guids: string[]) => {
        checks.mockClear();
        await playContent.compileGameScripts(new Set(guids), undefined, undefined, { checkAnimGraphs: true });
        return checks.mock.calls.flatMap(([documents]) => documents.map((doc) => doc.ref.path));
      };
      expect(await checked("loco", "other")).toEqual(["Loco.hasset", "Other.hasset"]);
      expect(await checked("loco")).toEqual([]);
      // Other left the closure, so its rows were dropped: it is checked when a Play uses it again.
      expect(await checked("loco", "other")).toEqual(["Other.hasset"]);
    });

    it("compiles an Animation Event node as its event is now, and reports the wire its old pin held", async () => {
      const graph = loco(false);
      graph.skeletonGuid = "rig";
      const at = { position: { x: 0, y: 0 } };
      graph.animationObject = {
        nodes: [
          { id: "step", type: "anim.event.notify", ...at, data: { eventName: "Step", window: false } },
          { id: "log", type: "debug.log", ...at, data: { "default:message": "stepped" } },
        ],
        edges: [{ id: "e", source: "step", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }],
      };
      const walk = (durationMs: number, guid = "walk"): Asset => {
        const payload = { skeletonGuid: "rig", clipName: guid, durationMs: 1000, events: [{ name: "Step", timeMs: 100, durationMs }] };
        return { guid, type: "Animation", name: guid, path: `${guid}.hasset`, content: payload, header: payload };
      };
      const compile = async (...clips: Asset[]) => {
        const { bundles, diagnostics } = await createPlayContent([...assets(graph), ...clips]).playContent
          .compileGameScripts(new Set(["loco"]), undefined, undefined, { checkAnimGraphs: true });
        const source = bundles.find((bundle) => bundle.classId === "AnimGraph:loco")!.source;
        return {
          phases: ["event", "begin", "end"].filter((phase) => source.includes(`ctx.args.phase === "${phase}"`)),
          rows: diagnostics.filter((row) => row.nodeId === "step").map((row) => [row.severity, row.code]),
        };
      };
      expect(await compile(walk(0))).toEqual({ phases: ["event"], rows: [] });
      expect(await compile(walk(200))).toEqual({ phases: ["begin", "end"], rows: [["warning", "anim.eventWires"]] });
      expect((await compile(walk(200), walk(0, "run"))).rows).toContainEqual(["warning", "anim.mixedEvent"]);
    });

    it("blocks on a graph whose code generation fails, as on a Class's", async () => {
      const graph = loco(false);
      graph.animationObject = {
        nodes: [
          { id: "update", type: "anim.event.update", position, data: {} },
          { id: "broken", type: "test.playCodegenFailure", position, data: {} },
        ],
        edges: [{ id: "exec", source: "update", target: "broken", sourceHandle: "execOut", targetHandle: "execIn" }],
      };
      registerCodegenFailure();
      const { playContent } = createPlayContent(assets(graph));
      const { diagnostics } = await playContent.compileGameScripts(new Set(["loco"]));
      expect(diagnostics.map(({ severity, code, message, graphId }) => ({ severity, code, message, graphId }))).toEqual([{
        severity: "error", code: "compile.codegen_failed", graphId: LOCO_ID,
        message: 'Animation Graph "Loco" could not be compiled: codegen exploded. Fix or remove the node that causes it, then Play again.',
      }]);
    });
  });

  it("compiles graphs saved before a Global Event changed against its fields now, with no diagnostics", async () => {
    const { playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: STALE_CALLER },
      { guid: "fan", type: "Class", name: "Fan", path: "Fan.hasset", content: STALE_RECEIVER },
      { guid: "bonus", type: "Class", name: "Bonus", path: "Bonus.hasset", content: CURRENT_RECEIVER },
      { guid: STALE_GLOBAL_EVENT_GUID, type: "GlobalEvent", name: "Ping", path: "Ping.globalevent.hasset", content: CURRENT_PAYLOAD, header: CURRENT_PAYLOAD },
    ]);
    const { bundles, diagnostics } = await playContent.compileGameScripts();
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
    const { bundles, diagnostics } = await playContent.compileGameScripts();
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

    const compiling = playContent.compileGameScripts();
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

    await expect(playContent.compileGameScripts(new Set(["hero"]))).rejects.toThrow(
      "Could not load Class Hero.hasset: disk read failed",
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(playContent.compileGameScripts()).resolves.toMatchObject({ bundles: [] });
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
      const first = await playContent.compileGameScripts(new Set(["hero"]), undefined, undefined, { traceExecution: true });
      const second = await playContent.compileGameScripts(new Set(["hero"]), undefined, undefined, { traceExecution: true });
      expect(generated).toHaveBeenCalledOnce();
      expect(second.bundles.find((bundle) => bundle.classId === "Hero")).toBe(first.bundles.find((bundle) => bundle.classId === "Hero"));
    } finally { generated.mockRestore(); }
  });

  it("reuses the Animation Graph Compile on Save compiled, whose Animation Object waits for an async Code method", async () => {
    const graph = createDefaultAnimGraph("Loco");
    const [start] = graph.animationObject.nodes;
    graph.animationObject.nodes.push({ id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: { classId: "Door", functionName: "Open", implicitSelf: false,
      pins: [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }] } });
    graph.animationObject.edges.push({ id: "e", source: start!.id, sourceHandle: "execOut", target: "call", targetHandle: "exec" });
    const { playContent, open } = createPlayContent([
      { guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "Loco.hasset", content: graph },
      { guid: "door", type: "Code", name: "Door", path: "Door.hasset", content: {}, parentClass: "Actor", header: { functions: [{ id: "code:open", name: "Open", async: true }] } },
    ]);
    await open({ kind: "anim-graph-3d", path: "Loco.hasset", label: "Loco" });
    const generated = vi.spyOn(GraphScriptCompileCache.prototype, "retainAnimation");
    try {
      await playContent.compileOpenGraphs(undefined);
      const { bundles } = await playContent.compileGameScripts(new Set(["loco"]), undefined, undefined, { traceExecution: true });
      expect(bundles.find((bundle) => bundle.classId === "AnimGraph:loco")!.source).toMatch(/\(yield ctx\.invokeFunction\([^,]+,\s*"Open"/);
      expect(generated).toHaveBeenCalledOnce();
    } finally { generated.mockRestore(); }
  });

  it("compiles a closed Class from the stored document Play preparation handed it, without reading it again", async () => {
    const { project, playContent } = createPlayContent([
      { guid: "hero", type: "Class", name: "Hero", path: "Hero.hasset", content: logGraph("on disk") },
    ]);
    vi.mocked(project.loadDocument).mockClear();
    const stored = new Map([["hero", { type: "Class", version: 1, payload: logGraph("prepared") as unknown as Record<string, unknown> }]]);
    const { bundles } = await playContent.compileGameScripts(new Set(["hero"]), undefined, undefined, { storedDocuments: stored });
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

    const waters = await playContent.collectEditorWaterContent(new Set(["lake"]));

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

    expect([...(await playContent.collectEditorFontFacetypeBytes(scene)).keys()]).toEqual(["title", "symbols"]);
    expect(playContent.collectEditorFontCssStacks().fontCssStackByGuid.get("title")).toContain("Edited Title");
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
      const { tilemaps } = await playContent.collectEditorTilemapContent(scene);
      return [1, 2, 3].map((x) => getTile(tilemaps.get("level")!, "layer-1", x, 0));
    };
    expect(await row()).toEqual([1, 1, 1]);

    // The Tileset gains its end and middle pieces in an unsaved tab; the closed map follows at once.
    const id = await open({ kind: "tileset", path: "Ledges.hasset", label: "Ledges" });
    documents.updateAssetDocument(id, ledges([0, TERRAIN_E, TERRAIN_E | TERRAIN_W, TERRAIN_W]));
    expect(await row()).toEqual([2, 3, 4]);
  });

  it("sizes viewport Tilesets from their Texture as it is now, not as it was when the Tileset was last open", async () => {
    const { playContent } = createPlayContent([
      { guid: "sheet", type: "Texture", name: "Sheet", path: "Sheet.hasset", content: {}, header: { width: 32, height: 32 } },
      { guid: "ground", type: "Tileset", name: "Ground", path: "Ground.hasset", content: { textureGuid: "sheet", atlasWidth: 32, atlasHeight: 16 } },
      { guid: "level", type: "Tilemap", name: "Level", path: "Level.hasset", content: { tilesets: [{ guid: "ground", firstGid: 1, tileCount: 2 }] } },
    ]);
    const scene = { ...createDefaultScene(), actors: [createActor("map", "Map", {
      components: [{ id: "tilemap", classId: "TilemapComponent", properties: { assetGuid: "level" } }],
    })] };
    const { tilesets } = await playContent.collectEditorTilemapContent(scene);
    expect(tilesets.get("ground")).toMatchObject({ atlasWidth: 32, atlasHeight: 32 });
  });
});

describe("compileEditorUtilityScripts", () => {
  const position = { x: 0, y: 0 };
  const pins = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
  const wire = (id: string, source: string, target: string, sourceHandle = "execOut", targetHandle = "execIn") => ({ id, source, target, sourceHandle, targetHandle });
  const utility = (name: string, parentClass: string, content: SerializedGraph): Asset =>
    ({ guid: `guid-${name}`, type: "Class", name, path: `assets/${name}.class.hasset`, content, parentClass });
  const ASSETS = [
    utility("EdLib", "EditorFunctionLibrary", { nodes: [], edges: [], members: [{ id: "fn-hello", kind: "function", name: "Hello", pins }], functionGraphs: { "fn-hello": {
      nodes: [
        { id: "in", type: "flow.function.input", position, data: { __protected: true, pins } },
        { id: "log", type: "debug.log", position, data: { "default:message": "from the library" } },
        { id: "out", type: "flow.function.output", position, data: { __protected: true, pins } },
      ],
      edges: [wire("e1", "in", "log", "exec"), wire("e2", "log", "out", "execOut", "then")],
    } } } as SerializedGraph),
    utility("ToolsBase", "EditorUtilityObject", {
      nodes: [{ id: "open", type: "flow.event.sceneOpen", position, data: {} }, { id: "log", type: "debug.log", position, data: { "default:message": "from the parent" } }],
      edges: [wire("e1", "open", "log")],
    }),
    utility("Tools", "ToolsBase", {
      nodes: [
        { id: "startup", type: "flow.event.editorStartup", position, data: {} },
        { id: "call", type: "functions.call", position, data: { title: "Hello", memberId: "fn-hello", functionName: "Hello", classId: "EdLib", implicitSelf: true, static: true, pins } },
      ],
      edges: [wire("e1", "startup", "call", "execOut", "exec")],
    }),
    utility("Unlisted", "EditorUtilityObject", logGraph("unlisted")),
    utility("Hero", "Actor", logGraph("game")),
  ];
  const collect = (editorUtilityObjects: string[]) =>
    createPlayContent(ASSETS, undefined, { settings: { editorUtilityObjects } } as unknown as ProjectDocument).playContent.compileEditorUtilityScripts();
  const named = (guids: readonly string[]) => guids.map((guid) => guid.replace(/^guid-/, "")).sort();

  it("loads a listed utility's graph parents and the Editor Function Libraries, and starts only the listed one", async () => {
    const { scripts, sources } = await collect(["Tools"]);
    expect(named(sources)).toEqual(["EdLib", "Tools", "ToolsBase"]);
    expect(scripts.map((script) => script.classId).sort()).toEqual(["EdLib", "Tools", "ToolsBase"]);
    const classes = new ClassRegistry();
    const logs: string[] = [];
    const host = new ScriptHost({
      classRegistry: classes, log: (_severity, _category, message) => logs.push(message), print: () => {}, destroyActor: () => {},
      executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => {}, reportError: (error) => { throw error; },
    });
    for (const script of scripts) await host.load(script);
    const objects = createEditorUtilityObjects(classes, scripts, ["Tools"]);
    expect([...objects.keys()]).toEqual(["Tools"]);
    fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.startup);
    fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.sceneOpen);
    expect(logs).toEqual(["from the library", "from the parent"]);
  });

  it("loads the Function Libraries its graphs and Code call, and those they call in turn, and no other", async () => {
    const library = (name: string, message: string, next?: string): Asset => utility(name, "FunctionLibrary", {
      nodes: [], edges: [], members: [{ id: `fn-${name}`, kind: "function", name: "Say", pins }], functionGraphs: { [`fn-${name}`]: {
        nodes: [
          { id: "in", type: "flow.function.input", position, data: { __protected: true, pins } },
          { id: "print", type: "debug.printString", position, data: { "default:inString": message } },
          ...next ? [{ id: "call", type: "functions.call", position, data: { functionName: "Say", classId: next, implicitSelf: true, static: true, pins } }] : [],
          { id: "out", type: "flow.function.output", position, data: { __protected: true, pins } },
        ],
        edges: [wire("e1", "in", "print", "exec"),
          ...next ? [wire("e2", "print", "call", "execOut", "exec"), wire("e3", "call", "out", "then", "then")] : [wire("e2", "print", "out", "execOut", "then")]],
      } },
    } as SerializedGraph);
    const code = (name: string, parentClass: string, source: string): Asset =>
      ({ guid: `guid-${name}`, type: "Code", name, path: `assets/${name}.code.hasset`, content: { source }, parentClass });
    const assets = [
      library("Outer", "from the library", "Inner"), library("Inner", "from the library it calls"), library("ForCode", "from the library Code calls"), library("Unused", "never"),
      utility("Caller", "EditorUtilityObject", {
        nodes: [
          { id: "startup", type: "flow.event.editorStartup", position, data: {} },
          { id: "call", type: "functions.call", position, data: { functionName: "Say", classId: "Outer", implicitSelf: true, static: true, pins } },
        ],
        edges: [wire("e1", "startup", "call", "execOut", "exec")],
      }),
      code("CodeCaller", "EditorUtilityObject", "export default class CodeCaller extends EditorUtilityObject {\n  override editorStartup() { ForCode.say(); }\n}\n"),
    ];
    const listed = ["Caller", "CodeCaller"];
    const { scripts, sources } = await createPlayContent(assets, undefined, { settings: { editorUtilityObjects: listed } } as unknown as ProjectDocument).playContent.compileEditorUtilityScripts();
    expect(named(sources)).toEqual(["Caller", "CodeCaller", "ForCode", "Inner", "Outer"]);
    expect(scripts.map((script) => script.classId).sort()).toEqual(["Caller", "CodeCaller", "ForCode", "Inner", "Outer"]);
    const classes = new ClassRegistry();
    const printed: string[] = [];
    const host = new ScriptHost({
      classRegistry: classes, log: () => {}, print: (message) => printed.push(message), destroyActor: () => {},
      executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => {}, reportError: (error) => { throw error; },
    });
    for (const script of scripts) await host.load(script);
    fireEditorUtilityEvent(host, createEditorUtilityObjects(classes, scripts, listed), EDITOR_UTILITY_EVENTS.startup);
    expect(printed).toEqual(["from the library", "from the library it calls", "from the library Code calls"]);
  });

  it("compiles a Function Library as Play does, so one that names a Global Event, a Save field or an Animation Graph's variable follows them", async () => {
    // Saved before the event gained Bonus, Coins became a Float and Stance an Enum.
    const library = utility("Shared", "FunctionLibrary", {
      nodes: [], edges: [], members: [{ id: "fn-report", kind: "function", name: "Report", pins }], functionGraphs: { "fn-report": {
        nodes: [
          { id: "in", type: "flow.function.input", position, data: { __protected: true, pins } },
          { id: "ping", type: "globalEvent.call", position, data: { globalEventGuid: "ping", globalEventName: "Ping", pins: [{ id: "points", name: "Points", typeId: "int", direction: "in" }] } },
          { id: "coins", type: "saveGame.getField", position, data: { fieldId: "coins", fieldName: "Coins", typeId: "int" } },
          { id: "log", type: "debug.log", position, data: {} },
          { id: "anim", type: "variables.get", position, data: { variableId: "component:anim", variableName: "Anim", componentId: "anim", typeId: "object", typeClassId: "AnimationGraphComponent", classId: "Walker" } },
          { id: "stance", type: "anim.actor.setVariable", position, data: { "default:name": "Stance", "default:value": "m-stand" } },
          { id: "out", type: "flow.function.output", position, data: { __protected: true, pins } },
        ],
        edges: [wire("e1", "in", "ping", "exec"), wire("e2", "ping", "log"), wire("e3", "coins", "log", "value", "message"),
          wire("e4", "log", "stance"), wire("e5", "anim", "stance", "value", "target"), wire("e6", "stance", "out", "execOut", "then")],
      } },
    } as SerializedGraph);
    const walker = { components: [{ id: "anim", name: "Anim", classId: "AnimationGraphComponent", parentId: null, properties: { graphGuid: "loco" } }] };
    const stance = { kind: "enum", members: [{ id: "m-stand", name: "Standing", value: 0 }] };
    const event = { name: "Ping", fields: [{ id: "points", name: "Points", typeId: "int" }, { id: "bonus", name: "Bonus", typeId: "int" }] };
    const loco = { variables: [{ name: "Stance", typeId: "enum", typeClassId: "stance" }] };
    const assets: Asset[] = [library,
      { ...utility("Walker", "Actor", { nodes: [], edges: [] }), header: walker },
      utility("Caller", "EditorUtilityObject", {
        nodes: [
          { id: "startup", type: "flow.event.editorStartup", position, data: {} },
          { id: "call", type: "functions.call", position, data: { functionName: "Report", memberId: "fn-report", classId: "Shared", implicitSelf: true, static: true, pins } },
        ],
        edges: [wire("e1", "startup", "call", "execOut", "exec")],
      }),
      { guid: "ping", type: "GlobalEvent", name: "Ping", path: "Ping.hasset", content: event, header: event },
      { guid: "stance", type: "Enum", name: "Stance", path: "Stance.hasset", content: stance, header: stance },
      { guid: "loco", type: "AnimationGraph3D", name: "Loco", path: "Loco.hasset", content: {}, header: loco },
      { guid: "save", type: "SaveGame", name: "Save", path: "Save.hasset", content: { id: "save", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "float", defaultValue: 0 }] } },
    ];
    const settings = { settings: { editorUtilityObjects: ["Caller"], saveGame: { definitionGuid: "save" } } } as unknown as ProjectDocument;
    const { playContent } = createPlayContent(assets, undefined, settings);
    const { bundles } = await playContent.compileGameScripts(new Set(["guid-Shared"]));
    const { scripts: utilityScripts, sources } = await createPlayContent(assets, undefined, settings).playContent.compileEditorUtilityScripts();
    // What a library's nodes compile from counts too: the Global Event it calls and the Save Game it reads.
    expect(named(sources)).toEqual(expect.arrayContaining(["Caller", "Shared", "ping", "save"]));
    const compiled = utilityScripts.find((script) => script.classId === "Shared")!;
    expect(compiled.source).toContain("points: 0, bonus: 0");
    expect(compiled.source).toContain('getSaveField("coins", "float"');
    expect(compiled.source).toContain('"Stance", "Standing"');
    expect(compiled).toEqual(bundles.find((script) => script.classId === "Shared"));
  });

  it("counts a graph with the errors its Compiler Results show among those that do not compile, when asked to check", async () => {
    // Made into code all the same: a call of a function no class has.
    const faulty = utility("Faulty", "EditorUtilityObject", {
      nodes: [
        { id: "startup", type: "flow.event.editorStartup", position, data: {} },
        { id: "call", type: "functions.call", position, data: { title: "Gone", memberId: "fn-gone", functionName: "Gone", classId: "EdLib", implicitSelf: true, static: true, pins } },
      ],
      edges: [wire("e1", "startup", "call", "execOut", "exec")],
    });
    const { playContent } = createPlayContent([...ASSETS, faulty], undefined, { settings: { editorUtilityObjects: ["ToolsBase", "Faulty"] } } as unknown as ProjectDocument);
    const looked = await playContent.compileEditorUtilityScripts();
    expect([...looked.failures.keys()]).toEqual([]);
    const checked = await playContent.compileEditorUtilityScripts({ check: true });
    expect([...checked.failures.keys()]).toEqual(["Faulty"]);
    expect(checked.failures.get("Faulty")).toContain("Gone");
    // What they would run is the same text either way, which Restart Tools compares.
    expect(checked.scripts.map((script) => script.classId)).toEqual(looked.scripts.map((script) => script.classId));
  });

  it("counts no error that would not stop Play, such as a wire to a pin that is gone, nor a warning", async () => {
    const odd = utility("Odd", "EditorUtilityObject", {
      nodes: [
        { id: "startup", type: "flow.event.editorStartup", position, data: {} }, { id: "log", type: "debug.log", position, data: { "default:message": "runs" } },
        // It runs the first one again: a warning.
        { id: "again", type: "debug.log", position, data: {} },
      ],
      edges: [wire("e1", "startup", "log"), wire("e2", "startup", "log", "execOut", "gonePin"), wire("e3", "log", "again"), wire("e4", "again", "log")],
    });
    const project = { settings: { editorUtilityObjects: ["Odd"] } } as unknown as ProjectDocument;
    const { failures, scripts } = await createPlayContent([...ASSETS, odd], undefined, project).playContent.compileEditorUtilityScripts({ check: true });
    expect([...failures]).toEqual([]);
    expect(scripts.map((script) => script.classId)).toContain("Odd");
  });

  it("says why a tool gave no script, a graph as well as Code", async () => {
    const broken = utility("Broken", "EditorUtilityObject", { nodes: [{ id: "startup", type: "flow.event.editorStartup", position, data: {} }], edges: [null] } as unknown as SerializedGraph);
    const code = { guid: "guid-Coded", type: "Code", name: "Coded", path: "assets/Coded.code.hasset", content: { source: "export default class Coded extends EditorUtilityObject { oops( }" }, parentClass: "EditorUtilityObject" };
    const { scripts, failures } = await createPlayContent([...ASSETS, broken, code], undefined, { settings: { editorUtilityObjects: ["Tools", "Broken", "Coded"] } } as unknown as ProjectDocument)
      .playContent.compileEditorUtilityScripts();
    expect(scripts.map((script) => script.classId)).toContain("Tools");
    expect([...failures.keys()].sort()).toEqual(["Broken", "Coded"]);
    for (const reason of failures.values()) expect(reason).toMatch(/\w/);
    expect(failures.get("Coded")).not.toBe("Its file could not be read.");
  });

  it("loads nothing for a project that lists no utility", async () => {
    expect(await collect([])).toEqual({ scripts: [], sources: [], failures: new Map() });
  });
});
