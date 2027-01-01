/**
 * Every host compiles the same waits for every kind of script: Play, which has loaded only what calls, compiles each
 * caller to the code a package holds, whatever kind of script waits behind the call.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { createExtensionSettings, normalizeExtensionContributions, writeProjectExtension } from "@haptic/assets";
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { createDefaultScene, createDefaultSceneLayer, extensionGeneratedGuid, type GraphClassMember, type ProjectDocument, type SerializedGraph } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { newAssetFileName } from "../lib/class-asset-lookup";
import { callFn, customEvent, exec, fnGraph, fnMember, node, wire, type KitNode } from "../testing/class-model-kit";
import { compileBothWays } from "../testing/compile-both-ways";
import { DocumentService } from "./document-service";
import { createPlayContentService } from "./play-content-service";
import { ProjectService } from "./project-service";

const TALKS = { name: "Talks", methods: [{ id: "m-ask", name: "Ask", pins: [] }] };
const WORK = fnMember("work", "Work", [], { overridable: true } as never);

/** A script whose Ask, of the interface `talks`, and whose Work wait. */
function waiting(talks: string): SerializedGraph {
  const ASK = fnMember("ask", "Ask", [], { implementsInterface: { assetGuid: talks, methodId: "m-ask" } } as never);
  const waits = (member: GraphClassMember) => {
    const fn = fnGraph(member), delay = node(`${member.id}-wait`, "timers.delay", { "default:duration": 1 });
    return { nodes: [fn.input, delay, fn.output], edges: [exec(fn.input, delay), exec(delay, fn.output)] };
  };
  return { nodes: [], edges: [], members: [{ id: "talks", kind: "interface", name: "Talks", assetGuid: talks } as GraphClassMember, ASK, WORK], functionGraphs: { ask: waits(ASK), work: waits(WORK) } };
}
/** A script that calls `call` on some object in an event, and logs after it. */
function calling(call: KitNode): SerializedGraph {
  const go = customEvent("go", "Go"), target = node("target", "actor.getOfClass", { "default:classId": "Actor" }), log = node("log", "debug.log", { "default:message": "after" });
  return { nodes: [go, call, target, log], edges: [exec(go, call), exec(call, log), wire("target", "out", "call", "target")], members: [] };
}
const askAny = (talks: string) => node("call", "interface.call", { interfaceGuid: talks, methodId: "m-ask", method: "Ask", implicitSelf: false, pins: [] });

type Save = (project: ProjectService, name: string, script: SerializedGraph, parent?: string) => Promise<void>;
const scene: Save = (project, name, script) => project.saveDocument("scene", `assets/${name}.scene.hasset`, { ...createDefaultScene(), script });
const layer: Save = (project, name, script) => project.saveDocument("scene-layer", `assets/${name}.scenelayer.hasset`, { ...createDefaultSceneLayer(), script });
const graphClass = (parent: string): Save => (project, name, script) => project.saveDocument("graph", `assets/${name}.class.hasset`, script, { parentClass: parent });
const animation = (dimension: "3d" | "2d"): Save => async (project, name, script) => {
  const made = createDefaultAnimGraph(name, { dimension });
  await project.saveDocument(`anim-graph-${dimension}`, `assets/${newAssetFileName(dimension === "2d" ? "AnimationGraph2D" : "AnimationGraph3D", name)}`, { ...made, animationObject: { nodes: [...made.animationObject.nodes, ...script.nodes], edges: script.edges } } as never);
};

const CALLERS: ReadonlyArray<readonly [kind: string, save: Save]> = [
  ["an actor Class", graphClass("Actor")],
  ["a component Class", graphClass("ActorComponent")],
  ["a Game Instance", graphClass("GameInstance")],
  ["a Game Subsystem", graphClass("GameSubsystem")],
  ["a Scene Subsystem", graphClass("SceneSubsystem")],
  ["a plain Object", graphClass("Object")],
  ["a Behaviour Tree task", graphClass("BTTask")],
  ["a Behaviour Tree decorator", graphClass("BTDecorator")],
  ["a Behaviour Tree service", graphClass("BTService")],
  ["a Scene", scene],
  ["a Scene Layer", layer],
  ["an Animation Graph", animation("3d")],
  ["a 2D Animation Graph", animation("2d")],
  ["a Debug Command", graphClass("DebugCommand")],
  ["a Timeline Clip", graphClass("TimelineClip")],
];
/** Code that calls Ask on some actor. What it calls decides at run time whether it gets a Promise. */
const CODE_CALLER = `export default class CodeCaller extends Actor {\n  async go(): Promise<void> { await (Engine.Interfaces.call(Engine.Actor.getActorOfClass(Actor)!, Talks, "ask") as any); this.ctx.log("log", "Kit", "after"); }\n}\n`;
const CODE = (name: string) => `export default class ${name} extends Actor implements Talks {\n  async ask(): Promise<void> { await Engine.Timers.delay(1); }\n}\n`;
const WAITERS: ReadonlyArray<readonly [kind: string, save: Save]> = [
  ["an actor Class", graphClass("Actor")],
  ["a component Class", graphClass("ActorComponent")],
  ["a Game Instance", graphClass("GameInstance")],
  ["a Game Subsystem", graphClass("GameSubsystem")],
  ["a Scene Subsystem", graphClass("SceneSubsystem")],
  ["a plain Object", graphClass("Object")],
  ["a Behaviour Tree task", graphClass("BTTask")],
  ["a Behaviour Tree decorator", graphClass("BTDecorator")],
  ["a Behaviour Tree service", graphClass("BTService")],
  ["Code", (project, name) => project.saveDocument("code", `assets/${name}.code.hasset`, { source: CODE(name) }, { parentClass: "Actor" })],
  ["a Scene", scene],
  ["a Scene Layer", layer],
];

/** A project that packages everything under assets, with the interface Talks. */
async function makeProject(): Promise<{ storage: MemoryStorageAdapter; project: ProjectService; document: ProjectDocument; talks: string }> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("TestProject");
  await installMinimalProject(storage);
  const project = new ProjectService(storage), { document } = await project.loadCurrentProject();
  document.settings.alwaysPackageFolders = ["assets"];
  await project.saveDocument("script-interface" as never, `assets/${newAssetFileName("ScriptInterface", "Talks")}`, TALKS, { type: "ScriptInterface" });
  // Packaging runs as for a project the user trusts: one of the scripts is Code.
  const trusted = Object.create(project, { extensions: { value: Object.create(project.extensions, { assertTrustGatedNodesAllowed: { value: () => {} } }) } }) as ProjectService;
  return { storage, project: trusted, document, talks: guidOf(project, "Talks") };
}
const guidOf = (project: ProjectService, name: string) => {
  const found = project.registry!.list().find((asset) => asset.path.startsWith(`assets/${name}.`));
  if (!found) throw new Error(`no asset ${name} among ${project.registry!.list().map((asset) => asset.path).join(", ")}`);
  return found.header.guid;
};

describe.each(WAITERS)("with a method that waits in %s, which Play has not loaded", (_kind, saveWaiter) => {
  let sources: Map<string, readonly [play: string | undefined, exported: string | undefined]>;
  beforeAll(async () => {
    const { project, document, talks } = await makeProject();
    for (const [index, [, save]] of CALLERS.entries()) await save(project, `Caller${index}`, calling(askAny(talks)));
    await project.saveDocument("code", "assets/CodeCaller.code.hasset", { source: CODE_CALLER }, { parentClass: "Actor" });
    await saveWaiter(project, "Waiter", waiting(talks));
    const guids = CALLERS.map((_, index) => guidOf(project, `Caller${index}`)), code = guidOf(project, "CodeCaller");
    const { play, exported } = await compileBothWays(project, document, [...guids, code]);
    const of = (scripts: typeof play, guid: string, calls: string) => scripts.find((script) => script.assetGuid === guid && script.source.includes(calls))?.source;
    sources = new Map(CALLERS.map(([kind], index) => [kind, [of(play, guids[index]!, "callInterface"), of(exported, guids[index]!, "callInterface")] as const]));
    sources.set("Code", [of(play, code, "Interfaces.call"), of(exported, code, "Interfaces.call")]);
    expect(play.some((script) => script.assetGuid === guidOf(project, "Waiter"))).toBe(false);
  });

  it.each(CALLERS)("%s waits for it in Play as in a package", (kind) => {
    const [play, exported] = sources.get(kind)!;
    expect(exported).toContain("__latent");
    expect(play).toBe(exported);
  });

  it("Code is the same script in Play as in a package", () => {
    const [play, exported] = sources.get("Code")!;
    expect(exported).toContain("await ");
    expect(play).toBe(exported);
  });
});

it.each([["Scene Layer", layer, "SceneLayer"], ["Scene", scene, "Scene"]] as const)("a Call of a %s's function waits for it while Play has not loaded that", async (_kind, save, prefix) => {
  const { project, document, talks } = await makeProject();
  await save(project, "Waiter", waiting(talks));
  const classId = `${prefix}:${guidOf(project, "Waiter")}`;
  await graphClass("Actor")(project, "Caller", calling(callFn("call", WORK, classId, { implicitSelf: false })));
  const caller = guidOf(project, "Caller"), { play, exported } = await compileBothWays(project, document, [caller]);
  const [played, packaged] = [play, exported].map((scripts) => scripts.find((script) => script.assetGuid === caller)!.source);
  expect(packaged).toContain("(yield ctx.invokeFunction(");
  expect(played).toBe(packaged);
});

it("a Call of a Function Library's function waits for it", async () => {
  const { project, document, talks } = await makeProject(), { members, functionGraphs } = waiting(talks);
  await graphClass("FunctionLibrary")(project, "Waiter", { nodes: [], edges: [], members: members!.filter((member) => member.id === WORK.id), functionGraphs: { work: functionGraphs!.work! } });
  const go = customEvent("go", "Go"), call = callFn("call", WORK, "Waiter", { static: true }), log = node("log", "debug.log", { "default:message": "after" });
  await graphClass("Actor")(project, "Caller", { nodes: [go, call, log], edges: [exec(go, call), exec(call, log)], members: [] });
  const caller = guidOf(project, "Caller"), { play, exported } = await compileBothWays(project, document, [caller]);
  const [played, packaged] = [play, exported].map((scripts) => scripts.find((script) => script.assetGuid === caller)!.source);
  expect(packaged).toContain("(yield ctx.invokeFunction(");
  expect(played).toBe(packaged);
});

describe("with an extension's Class whose function waits", () => {
  const TALKER = extensionGeneratedGuid("talk", "class", "Talker");
  let caller: readonly [play: string, exported: string], own: readonly [play: string, exported: string];
  beforeAll(async () => {
    const { storage, project, document } = await makeProject();
    const entry = await writeProjectExtension(storage, "talk", {
      ...createExtensionSettings("Talk", "talk"), editorOnly: false, libraryName: "talk",
      contributes: normalizeExtensionContributions({ classes: [{ id: "Talker", displayName: "Talker", functions: [{ id: "listen", displayName: "Listen", call: "listen", latent: true }] }] }),
    }, "export function activate() {}");
    await storage.writeText("extensions/talk/game.ts", "export async function listen(self) {}");
    await project.extensions.refresh({ [entry.extensionGuid]: { enabled: true } }, true);
    await graphClass("Actor")(project, "Caller", calling(callFn("call", fnMember("ext-Talker-function-listen", "Listen"), "Talker", { implicitSelf: false })));
    const guid = guidOf(project, "Caller");
    const without = await compileBothWays(project, document, [guid]), loaded = await compileBothWays(project, document);
    expect(without.play.some((script) => script.classId === "Talker")).toBe(false);
    const pick = (scripts: typeof loaded.play, of: string) => scripts.find((script) => script.assetGuid === of)!.source;
    caller = [pick(without.play, guid), pick(without.exported, guid)];
    own = [pick(loaded.play, TALKER), pick(loaded.exported, TALKER)];
  });

  it("a Call of it waits while Play has not loaded that Class", () => {
    expect(caller[1]).toContain("(yield ctx.invokeFunction(");
    expect(caller[0]).toBe(caller[1]);
  });

  it("the Class itself waits for its game library in Play as in a package", () => {
    expect(own[1]).toContain('(yield __extensionCall("talk", "listen")(');
    expect(own[0]).toBe(own[1]);
  });
});

it("an editor tool waits for a method of another tool, whether or not that one runs in the editor too", async () => {
  const { project, document, talks } = await makeProject(), tool = graphClass("EditorUtilityObject");
  await tool(project, "Caller", calling(askAny(talks)));
  await tool(project, "Waiter", waiting(talks));
  const sources: string[] = [];
  for (const editorUtilityObjects of [["Caller"], ["Caller", "Waiter"]]) {
    const { compileEditorUtilityScripts } = createPlayContentService({
      documents: new DocumentService(), project, readAssetChunk: async () => null, onGameScriptsCompiled: () => {},
      projectDocument: () => ({ ...document, settings: { ...document.settings, editorUtilityObjects } }),
    });
    const { scripts } = await compileEditorUtilityScripts();
    expect(scripts.map((script) => script.classId).sort()).toEqual(editorUtilityObjects);
    sources.push(scripts.find((script) => script.classId === "Caller")!.source);
  }
  expect(sources[0]).toContain("(yield ctx.callInterface(");
  expect(sources[0]).toBe(sources[1]);
});
