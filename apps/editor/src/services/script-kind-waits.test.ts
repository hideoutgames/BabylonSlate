/**
 * Every host compiles the same waits for every kind of script: Play, which has loaded only what calls, compiles each
 * caller to the code a package holds, whatever kind of script waits behind the call.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { installMinimalProject } from "@haptic/assets/test-support/minimal-project";
import { createDefaultScene, createDefaultSceneLayer, type GraphClassMember, type ProjectDocument, type SerializedGraph } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { newAssetFileName } from "../lib/class-asset-lookup";
import { callFn, customEvent, exec, fnGraph, fnMember, node, wire, type KitNode } from "../testing/class-model-kit";
import { compileBothWays } from "../testing/compile-both-ways";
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
const animation: Save = async (project, name, script) => {
  const made = createDefaultAnimGraph(name);
  await project.saveDocument("anim-graph-3d", `assets/${name}.animgraph.hasset`, { ...made, animationObject: { nodes: [...made.animationObject.nodes, ...script.nodes], edges: script.edges } } as never);
};

const CALLERS: ReadonlyArray<readonly [kind: string, save: Save]> = [
  ["an actor Class", graphClass("Actor")],
  ["a component Class", graphClass("ActorComponent")],
  ["a Game Instance", graphClass("GameInstance")],
  ["a Behaviour Tree task", graphClass("BTTask")],
  ["a Scene", scene],
  ["a Scene Layer", layer],
  ["an Animation Graph", animation],
];
const CODE = (name: string) => `export default class ${name} extends Actor implements Talks {\n  async ask(): Promise<void> { await Engine.Timers.delay(1); }\n}\n`;
const WAITERS: ReadonlyArray<readonly [kind: string, save: Save]> = [
  ["an actor Class", graphClass("Actor")],
  ["a Game Instance", graphClass("GameInstance")],
  ["Code", (project, name) => project.saveDocument("code", `assets/${name}.code.hasset`, { source: CODE(name) }, { parentClass: "Actor" })],
  ["a Scene", scene],
  ["a Scene Layer", layer],
];

/** A project that packages everything under assets, with the interface Talks. */
async function makeProject(): Promise<{ project: ProjectService; document: ProjectDocument; talks: string }> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("TestProject");
  await installMinimalProject(storage);
  const project = new ProjectService(storage), { document } = await project.loadCurrentProject();
  document.settings.alwaysPackageFolders = ["assets"];
  await project.saveDocument("script-interface" as never, `assets/${newAssetFileName("ScriptInterface", "Talks")}`, TALKS, { type: "ScriptInterface" });
  // Packaging runs as for a project the user trusts: one of the scripts is Code.
  const trusted = Object.create(project, { extensions: { value: Object.create(project.extensions, { assertTrustGatedNodesAllowed: { value: () => {} } }) } }) as ProjectService;
  return { project: trusted, document, talks: guidOf(project, "Talks") };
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
    await saveWaiter(project, "Waiter", waiting(talks));
    const guids = CALLERS.map((_, index) => guidOf(project, `Caller${index}`));
    const { play, exported } = await compileBothWays(project, document, guids);
    const of = (scripts: typeof play, guid: string) => scripts.find((script) => script.assetGuid === guid && script.source.includes("callInterface"))?.source;
    sources = new Map(CALLERS.map(([kind], index) => [kind, [of(play, guids[index]!), of(exported, guids[index]!)] as const]));
    expect(play.some((script) => script.assetGuid === guidOf(project, "Waiter"))).toBe(false);
  });

  it.each(CALLERS)("%s waits for it in Play as in a package", (kind) => {
    const [play, exported] = sources.get(kind)!;
    expect(exported).toContain("__latent");
    expect(play).toBe(exported);
  });
});

it("a Call of a Scene Layer's function waits for it while Play has not loaded the layer", async () => {
  const { project, document, talks } = await makeProject();
  await layer(project, "Waiter", waiting(talks));
  const classId = `SceneLayer:${guidOf(project, "Waiter")}`;
  await graphClass("Actor")(project, "Caller", calling(callFn("call", WORK, classId, { implicitSelf: false })));
  const caller = guidOf(project, "Caller"), { play, exported } = await compileBothWays(project, document, [caller]);
  const [played, packaged] = [play, exported].map((scripts) => scripts.find((script) => script.assetGuid === caller)!.source);
  expect(packaged).toContain("(yield ctx.invokeFunction(");
  expect(played).toBe(packaged);
});
