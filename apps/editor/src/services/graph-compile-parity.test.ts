import { afterEach, expect, it, vi } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import type { ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, type ProjectDocument, type SerializedActor, type SerializedGraph } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { createProjectAsset } from "../lib/create-project-asset";
import { chain, node, wire } from "../testing/class-model-kit";
import { compileBothWays } from "../testing/compile-both-ways";
import { ProjectService } from "./project-service";
import { classIdForGraphPath } from "./script-compiler";

/*
 * Play and an exported game generate the same code from the same project. The Feature Test project's scripts are compared
 * whole in `project-service.feature-test.test.ts`; these are the cases it does not hold.
 */

let project: ProjectService;
afterEach(() => project.dispose());

type AssetType = Parameters<typeof createProjectAsset>[0]["type"];

async function newProject() {
  project = new ProjectService(new MemoryStorageAdapter("documents"));
  const { document } = await project.createEmptyProject("Parity", { kind: "empty" }) as { document: ProjectDocument };
  const add = async (type: AssetType, name: string, kind: Parameters<ProjectService["saveDocument"]>[0] | null, content?: unknown, parentClass?: string) => {
    const asset = await createProjectAsset({ registry: project.registry!, rootId: "project", folderRelative: "", type, name, ...(parentClass ? { parentClass } : {}) });
    if (kind) await project.saveDocument(kind, asset.path, content as never);
    return asset;
  };
  const addClass = (name: string, graph: Partial<SerializedGraph>, parentClass = "Actor") => add("Class", name, "graph", { nodes: [], edges: [], ...graph }, parentClass);
  /** Both compiles of the game that starts in a Scene with `actors`, as the scripts of `classId`. */
  const compiled = async (actors: SerializedActor[], classId: (scripts: ScriptBundleEntry) => boolean) => {
    const scene = await add("Scene", "Start", "scene", { ...createDefaultScene(), actors });
    document.settings.startupSceneGuid = scene.header.guid;
    const { play, exported } = await compileBothWays(project, document);
    return { play: play.find(classId)!, exported: exported.find(classId)! };
  };
  return { document, add, addClass, compiled, actorOf: (path: string) => createActor("hero", "Hero", { classId: classIdForGraphPath(path) }) };
}
const begin = () => node("begin", "flow.event.beginPlay");

it("refuses a game that calls a Class it leaves out, so no exported graph compiles against a Class that is not there", async () => {
  const { addClass, compiled, actorOf } = await newProject();
  await addClass("Tool", { members: [{ id: "fn", kind: "function", name: "Sweep" }], functionGraphs: { fn: { nodes: [], edges: [] } } }, "EditorUtilityObject");
  const start = begin(), call = node("call", "functions.call", { classId: "Tool", memberId: "fn", functionName: "Sweep" });
  const hero = await addClass("Hero", { nodes: [start, call], edges: chain(start, call) });
  await expect(compiled([actorOf(hero.path)], () => true)).rejects.toThrow('Class "Hero" requires Class "Tool"');
});

it("compiles for the Code the game ships, so Code it leaves out costs its graphs nothing", async () => {
  const { add, addClass, compiled, actorOf } = await newProject();
  await add("Code", "Unused", null);
  const members = [{ id: "from", kind: "variable" as const, name: "From", typeId: "vec3" }, { id: "to", kind: "variable" as const, name: "To", typeId: "vec3" }];
  const start = begin(), get = node("get", "variables.get", { variableId: "from", variableName: "From", implicitSelf: true, typeId: "vec3" });
  const set = node("set", "variables.set", { variableId: "to", variableName: "To", implicitSelf: true, typeId: "vec3" });
  const hero = await addClass("Hero", { members, nodes: [start, get, set], edges: [...chain(start, set), wire("get", "value", "set", "value")] });
  const { play, exported } = await compiled([actorOf(hero.path)], (script) => script.classId === "Hero");
  // Play may load the Code later, and Code can change a vector it was handed, so Play hands out a kept value.
  expect(play.source).toContain('ctx.$keepVariable("$From")');
  expect(exported.source).toContain('ctx.$getVariable("$From")');
  expect(exported.source.replace("getVariable", "keepVariable")).toBe(play.source);
});

it("calls an interface function by its current name from an Animation Object", async () => {
  const { add, compiled } = await newProject();
  const talks = await add("ScriptInterface", "Talks", null);
  await project.saveDocument("script-interface", talks.path, {
    ...await project.loadDocument("script-interface", talks.path) as object, methods: [{ id: "say", name: "Speak Up", pins: [] }],
  } as never);
  const graph = createDefaultAnimGraph("Loco", { dimension: "3d" });
  const call = node("call", "interface.call", { interfaceGuid: talks.header.guid, methodId: "say", method: "Speak", pins: [] });
  graph.animationObject.edges.push(...chain(graph.animationObject.nodes[0]!, call));
  graph.animationObject.nodes.push(call);
  const loco = await add("AnimationGraph3D", "Loco", "anim-graph-3d", graph);
  const actor = createActor("hero", "Hero", { components: [{ id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid: loco.header.guid } }] });
  const { play, exported } = await compiled([actor], (script) => script.classId === `AnimGraph:${loco.header.guid}`);
  expect(play.source).toContain('"Speak Up"');
  expect(exported).toEqual(play);
});

it.each([["never edited", null], ["renamed before its first edit", "Gate"]])("ships a Code class that other Code names by the class its source declares, %s", async (_state, renamed) => {
  const { document, add, compiled, actorOf } = await newProject();
  // A game with Code packs the Default Font, whose file only the app serves.
  document.settings.fonts.defaultFontGuid = null;
  // The author's own project: Workspace Trust, which Code needs, is asked for in the app.
  vi.spyOn(project.extensions, "assertTrustGatedNodesAllowed").mockImplementation(() => {});
  // The file's name starts with a digit, so New Asset declares `_2D_Door` in it.
  const door = await add("Code", "2D Door", null);
  if (renamed) await project.registry!.renameAsset(door.header.guid, renamed);
  const spawner = await add("Code", "Spawner", "code", { kind: "code", source: `export default class Spawner extends Actor {
  async onBeginPlay() {
    await Engine.Actor.spawnActor(_2D_Door);
  }
}
` });
  const { play, exported } = await compiled([actorOf(spawner.path)], (script) => script.classId === (renamed ?? "2D_Door"));
  expect(exported?.source).toContain("class _2D_Door");
  expect(exported.source).toBe(play.source);
});
