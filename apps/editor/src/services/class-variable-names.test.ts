/**
 * A Class variable may have any name: what the engine keeps for the same object (an actor's name and Visible, a Scene
 * Layer actor's Enabled, a Scene's gravity) stays the engine's, and the variable keeps its own value, in Play, in a
 * release export and under the debugger's trace.
 */
import { describe, expect, it } from "vitest";
import type { ScriptBundleEntry } from "@haptic/bridge";
import {
  classVariableKey, classVariableNameOf, createActor, createDefaultScene, createDefaultSceneLayer, createTimelineClip,
  type GraphClassMember, type SaveGameDefinition, type SaveGameStorage, type SerializedActor, type SerializedScene,
} from "@haptic/core";
import { sceneAssetClassId, type EngineObject } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriverOptions } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { documentValuesForRuntime, runtimeValueContextFromAssets } from "../lib/runtime-document-values";
import { beginPlay, chain, compileDocs, exec, FLOAT, getVar, link, node, say, setVar, type ClassDoc } from "../testing/class-model-kit";
import { compileCodeDocumentsWith } from "./code-compiler";

const ACTOR_NAMES = ["name", "visible", "locked", "parentId", "actorTags", "ownerId"];
const LAYER_NAMES = [...ACTOR_NAMES, "enabled", "visibility"];

/** A Float variable of each name, 1, 2, 3 and so on by default. */
const variables = (names: readonly string[]): GraphClassMember[] =>
  names.map((name, index) => ({ id: `v-${name}`, kind: "variable", name, typeId: "float", defaultValue: index + 1 }));

/**
 * `parent`'s Class Base declares the variables. Its child Hero says them on Begin Play, sets each to ten times its
 * number, sets its owner and says them again. Plain has the same parent and no variable, and sets its owner too.
 */
function classes(parent: string, names: readonly string[]): ClassDoc[] {
  const members = variables(names), own = `if (ctx.getActorOfClass) ctx.setOwner(ctx.self, ctx.getActorOfClass("Holder"));`;
  const begin = beginPlay(), inputs = names.map((name): [string, typeof FLOAT] => [name, FLOAT]);
  const first = say("first", "first", inputs), last = say("last", "last", inputs), owner = node("owner", "debug.executeScript", { inputs: [], outputs: [], body: own });
  const sets = members.map((member, index) => setVar(`set-${member.id}`, member, "Base", { "default:value": (index + 1) * 10 }));
  const reads = [first, last].flatMap((target) => members.map((member) => ({ target, member, read: getVar(`${target.id}-${member.id}`, member, "Base") })));
  return [
    { name: "Base", parent, graph: { nodes: [], edges: [], members } },
    { name: "Hero", parent: "Base", graph: {
      nodes: [begin, first, ...sets, owner, last, ...reads.map((entry) => entry.read)],
      edges: [...chain(begin, first, ...sets, owner, last), ...reads.map(({ target, member, read }) => link(read, "value", target, member.name))],
    } },
    { name: "Plain", parent, graph: { nodes: [begin, owner], edges: chain(begin, owner) } },
  ];
}
const DEFAULTS = (names: readonly string[]) => `first=${JSON.stringify(names.map((_, index) => index + 1))}`;
const SET = (names: readonly string[]) => `last=${JSON.stringify(names.map((_, index) => (index + 1) * 10))}`;

const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

async function session(scripts: readonly ScriptBundleEntry[], actors: SerializedActor[], options: Partial<RuntimeDriverOptions> = {}) {
  const logs: string[] = [], problems: string[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "names", playScene: { ...createDefaultScene(), actors }, ...options,
    onCommand: (command) => {
      if (command.type === "log" && command.category !== "Engine") logs.push(command.message);
      if (command.type === "diagnostic") problems.push(command.message);
    },
  });
  await runtime.loadScripts([...scripts]);
  return {
    runtime, logs, problems,
    async start() { await runtime.realizePlayWorld(); runtime.start(); await settle(); },
    async tick(count = 1) { for (let index = 0; index < count; index++) { runtime.tick(); await settle(); } },
    actor: (id: string) => runtime.getWorld().getActors().find((actor) => actor.guid === id || actor.guid.endsWith(`:${id}`))!,
  };
}

/** What the engine keeps for an object under the names the variables have. */
const engineValues = (object: EngineObject) => Object.fromEntries(LAYER_NAMES.map((name) => [name, object.getVariable(name)]));

const COMPILES = [
  ["Play", {}], ["a release export", { stripDevelopmentOnly: true }], ["the debugger's trace", { instrumentExecutionTrace: true }],
] as const;

describe("Class variables named like a value the engine keeps", () => {
  it.each(COMPILES)("keep their own default and value on an actor and leave the engine's alone, read by a child Class: %s", async (_mode, compile) => {
    const play = await session(compileDocs([...classes("Actor", ACTOR_NAMES), { name: "Holder", parent: "Actor", graph: { nodes: [], edges: [] } }], compile), [
      createActor("holder", "Holder", { classId: "Holder" }), createActor("parent", "Parent"),
      ...["Hero", "Plain"].map((classId) => createActor(classId, "Same", { classId, parentId: "parent", visible: false, properties: { actorTags: { Tags: [7] } } })),
    ]);
    try {
      await play.start();
      expect(play.logs).toEqual([DEFAULTS(ACTOR_NAMES), SET(ACTOR_NAMES)]);
      const kept = engineValues(play.actor("Plain"));
      expect(kept).toMatchObject({ name: "Same", visible: false, parentId: "parent", ownerId: "holder", actorTags: { Tags: [7] } });
      expect(engineValues(play.actor("Hero"))).toEqual(kept);
      expect(play.problems).toEqual([]);
    } finally { play.runtime.stop(); }
  });

  it.each(COMPILES)("do so on a Scene Layer actor: %s", async (_mode, compile) => {
    const layer = createDefaultSceneLayer();
    layer.actors = ["Hero", "Plain"].map((classId) => createActor(classId, "Same", { classId, properties: { enabled: false, visibility: "hidden" } }));
    const play = await session(compileDocs(classes("SceneLayerActor", LAYER_NAMES), compile), [], { sceneLayerLibrary: { menu: layer } });
    try {
      await play.start();
      play.runtime.createSceneLayer("menu");
      await play.tick();
      expect(play.logs).toEqual([DEFAULTS(LAYER_NAMES), SET(LAYER_NAMES)]);
      const kept = engineValues(play.actor("Plain"));
      expect(kept).toMatchObject({ name: "Same", enabled: false, visibility: "hidden" });
      expect(engineValues(play.actor("Hero"))).toEqual(kept);
      expect(play.problems).toEqual([]);
    } finally { play.runtime.stop(); }
  });

  it.each(COMPILES)("do so on a Scene, whose gravity stays the world's: %s", async (_mode, compile) => {
    const [base, hero] = classes("Scene", ["gravity"]), classId = sceneAssetClassId("names");
    const level: ClassDoc = { name: classId, parent: "Scene", graph: { ...hero!.graph, members: base!.graph.members } };
    const play = await session(compileDocs([level], compile).map((script) => ({ ...script, classId, parentClassId: "Scene", assetGuid: "names" })), []);
    try {
      await play.start();
      expect(play.logs).toEqual([DEFAULTS(["gravity"]), SET(["gravity"])]);
      expect(play.runtime.getWorld().currentScene!.getVariable("gravity")).toEqual({ x: 0, y: -981, z: 0 });
      expect(play.problems).toEqual([]);
    } finally { play.runtime.stop(); }
  });

  it.each(COMPILES)("are what a Tween moves through a reference: %s", async (_mode, compile) => {
    const members = variables(["visible", "name"]), begin = beginPlay(), done = say("done", "done", [["visible", FLOAT], ["name", FLOAT]]);
    const tween = node("tween", "tween.float", { "default:a": 2, "default:b": 8, "default:duration": 0.05 });
    const reads = ["tween", "done"].flatMap((target) => members.map((member) => getVar(`${target}-${member.name}`, member, "Hero")));
    const hero: ClassDoc = { name: "Hero", parent: "Actor", graph: { members, nodes: [begin, tween, done, ...reads], edges: [
      exec(begin, tween), exec(tween, done, "Completed"), link(reads[0]!, "value", tween, "Target"), link(reads[2]!, "value", done, "visible"), link(reads[3]!, "value", done, "name"),
    ] } };
    const play = await session(compileDocs([hero], compile), [createActor("a", "Hero", { classId: "Hero" })]);
    try {
      await play.start();
      for (let frame = 0; frame < 30 && play.logs.length === 0; frame++) await play.tick();
      expect(play.logs).toEqual(["done=[8,2]"]);
      expect(engineValues(play.actor("a"))).toMatchObject({ name: "Hero", visible: true });
      expect(play.problems).toEqual([]);
    } finally { play.runtime.stop(); }
  });

  it("take the value placed in the Inspector, and a Timeline track's", async () => {
    const docs = classes("Actor", ACTOR_NAMES), base = docs[0]!;
    const scene: SerializedScene = { ...createDefaultScene(), actors: [createActor("Hero", "Hero", { classId: "Hero", variables: { "v-name": 41, "v-locked": 43 } })] };
    scene.timelineClips = [{ ...createTimelineClip("clip", "Clip"), length: 1, autoPlay: true, objects: [{ id: "o", actorId: "Hero", tracks: [
      { id: "t", target: { kind: "variable", property: "v-visible" }, valueType: "float", keys: [{ id: "k", Time: 0, Value: 0, Interpolation: "constant", ArriveTangent: 0, LeaveTangent: 0 }] },
    ] }] }];
    const context = runtimeValueContextFromAssets(docs.map((doc) => ({
      guid: doc.name, type: "Class", path: `assets/${doc.name}.class.hasset`, parentClass: doc.parent, payload: doc.graph as unknown as Record<string, unknown>,
    })), classGraphFromHeaderPayload);
    const play = await session(compileDocs([base, { name: "Hero", parent: "Base", graph: { nodes: [], edges: [] } }]), [], {
      playScene: documentValuesForRuntime("Scene", scene, context) as SerializedScene,
    });
    try {
      await play.start();
      const values = () => Object.fromEntries([...play.actor("Hero").variables].flatMap(([key, value]) => classVariableNameOf(key) === null ? [] : [[classVariableNameOf(key), value]]));
      expect(values()).toMatchObject({ name: 41, locked: 43, parentId: 4 });
      for (let frame = 0; frame < 10 && values().visible !== 0; frame++) await play.tick();
      expect(values().visible).toBe(0);
      expect(engineValues(play.actor("Hero"))).toMatchObject({ name: "Hero", visible: true });
    } finally { play.runtime.stop(); }
  });

  it("are saved and loaded as their own", async () => {
    const files = new Map<string, string>();
    const storage: SaveGameStorage = {
      read: async (key) => files.get(key) ?? null, write: async (key, value) => { files.set(key, value); }, remove: async (key) => { files.delete(key); },
      list: async () => [...files.keys()], withLock: (_key, operation) => operation(),
    };
    const definition: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [] };
    const base = classes("Actor", ACTOR_NAMES)[0]!;
    const save = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: false, persistDestruction: true, componentVariables: {}, actorVariables: ACTOR_NAMES.map((name) => `v-${name}`) } };
    const start = async () => {
      const play = await session(compileDocs([base]), [createActor("a", "Base", { classId: "Base", components: [structuredClone(save)] })]);
      const service = play.runtime.configureSaveGame({ projectId: "names", definition, storage });
      await play.start();
      return { ...play, service };
    };
    const first = await start();
    try {
      for (const [index, name] of ACTOR_NAMES.entries()) first.actor("a").setVariable(classVariableKey(name), 70 + index);
      expect((await first.service.saveGame()).ok).toBe(true);
    } finally { first.runtime.stop(); }
    const next = await start();
    try {
      const kept = engineValues(next.actor("a"));
      expect((await next.service.loadGame()).ok).toBe(true);
      expect(ACTOR_NAMES.map((name) => next.actor("a").getVariable(classVariableKey(name)))).toEqual([70, 71, 72, 73, 74, 75]);
      expect(engineValues(next.actor("a"))).toEqual(kept);
    } finally { next.runtime.stop(); }
  });

  it("are read and set by Code on another object, and a Code class's own fields share nothing with the engine's values", async () => {
    const names = ["visible", "locked", "ownerId"], base = classes("Actor", names)[0]!;
    const { bundles, diagnostics } = await compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Reader.code.hasset", parentClassId: "Actor", content: { source: `export default class Reader extends Actor {
  visible = 5;
  target: any = null;
  override beginPlay() {
    const other = this.target;
    this.log(other.visible, other.locked, other.ownerId, this.visible);
    other.visible = 0; other.locked += 40; other.ownerId = 9; this.visible = 0;
    this.log(other.visible, other.locked, other.ownerId, this.visible);
  }
}
` } }], {
      parentOf: () => "Actor", codeClassIds: new Set(["Reader"]),
      parentCatalog: { codeClasses: new Map([["Reader", [{ classId: "Reader", path: "assets/Reader.code.hasset" }]]]), graphClasses: new Set(["Base"]) },
    });
    expect(diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const play = await session([...compileDocs([base]), ...bundles], []);
    try {
      await play.start();
      play.runtime.spawnScriptedActor({ classId: "Reader", variables: { [classVariableKey("Target")]: play.runtime.spawnScriptedActor({ classId: "Base" }) } });
      await play.tick();
      expect(play.problems).toEqual([]);
      expect(play.logs).toEqual(["1 2 3 5", "0 42 9 0"]);
      const plain = engineValues(play.runtime.spawnScriptedActor({ classId: "Actor" })!);
      const played = play.runtime.getWorld().getActors().filter((entry) => ["Reader", "Base"].includes(entry.classId));
      expect(played.map(engineValues)).toEqual([plain, plain]);
    } finally { play.runtime.stop(); }
  });
});
