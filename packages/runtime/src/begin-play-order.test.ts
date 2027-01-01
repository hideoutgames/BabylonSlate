import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSceneStreamingActor, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { CompiledScript } from "./script-host";

/** An actor's components begin play before the actor does, and end before its Event On Actor Destroyed, as in Unreal Engine. */
const say = (text: string) => `ctx.print(${text}, "", 1, { x: 1, y: 1, z: 1, w: 1 });`;
const script = (classId: string, parentClassId: string, body: string, extra: Partial<CompiledScript> = {}): CompiledScript => ({
  classId, parentClassId, assetGuid: `${classId}.class`, anchors: [],
  entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "end", event: "onDestroyed", isAsync: false }],
  source: `export function begin(ctx) { ${body} }\nexport function end(ctx) { ${say(`"- " + (ctx.self.owner?.guid ?? ctx.self.guid) + (ctx.self.owner ? "." + ctx.self.classId : "")`)} }`, ...extra,
}) as CompiledScript;
const NAME = `(ctx.self.owner?.guid ?? ctx.self.guid) + (ctx.self.owner ? "." + ctx.self.classId : "")`;
const parts = (id: string) => ["Head", "Hand"].map((classId) => ({ id: `${id}-${classId}`, classId, properties: {} }));
const body = (id: string, extra: Partial<SerializedActor> = {}) => ({ ...createActor(id, id, { classId: "Body", components: parts(id) }), ...extra });
const SCRIPTS = [
  script("Head", "ActorComponent", say(NAME)), script("Hand", "ActorComponent", say(NAME)),
  script("Body", "Actor", say(NAME), { components: parts("prefab") } as Partial<CompiledScript>),
  script("Panel", "SceneLayerActor", say(NAME)),
];

async function play(actors: SerializedActor[], scripts: CompiledScript[] = SCRIPTS, options: Partial<RuntimeDriverOptions> = {}) {
  const commands: CommandMessage[] = [];
  const scene = { ...createDefaultScene(), actors };
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.1, playSceneGuid: "first", playScene: scene, onCommand: (command) => commands.push(command),
    sceneLibrary: { next: { ...createDefaultScene(), name: "Next", actors: [body("late"), body("later", { parentId: "late" })] } },
    sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [{ ...body("panel"), classId: "Panel" }] } }, ...options,
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  let seen = 0;
  /** Who began since the last call, or with `-` who was destroyed. */
  const said = () => commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []);
  const tick = async (count = 2) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  return { runtime, said, tick };
}
const order = (...ids: string[]) => ids.flatMap((id) => [`${id}.Head`, `${id}.Hand`, id]);

describe("the order of Begin Play", () => {
  it("is each actor's components, then the actor, then the next one, also for an actor attached to another", async () => {
    const { runtime, said } = await play([body("one"), body("child", { parentId: "one" }), body("two")]);
    try { expect(said()).toEqual(order("one", "child", "two")); } finally { runtime.stop(); }
  });

  it("is the same after Change Scene, and in a level that streams in", async () => {
    const { runtime, said, tick } = await play([body("one"), createSceneStreamingActor("door", "next", "Next")]);
    try {
      said();
      await runtime.loadSceneStream(runtime.getWorld().findActor("door")!);
      await tick();
      const streamed = said();
      expect(streamed.map((line) => line.split(".")[1] ?? "actor")).toEqual(["Head", "Hand", "actor", "Head", "Hand", "actor"]);
      await runtime.changeSceneAsync("next");
      await tick();
      expect(said().filter((line) => !line.startsWith("-"))).toEqual(order("late", "later"));
    } finally { runtime.stop(); }
  });

  it("is the same for a spawned actor, from a Begin Play, an Event Tick or outside both", async () => {
    const spawn = `globalThis.__spawns = (globalThis.__spawns ?? 0) + 1; ctx.spawnActor("Body");`;
    const maker = script("Maker", "Actor", spawn);
    maker.entryPoints.push({ name: "tick", event: "onTick", isAsync: false });
    maker.source += `\nexport function tick(ctx) { if (ctx.self.$spawned) return; ctx.self.$spawned = true; ${spawn} }`;
    const { runtime, said, tick } = await play([createActor("maker", "Maker", { classId: "Maker" })], [...SCRIPTS, maker]);
    try {
      const kinds = () => said().map((line) => line.split(".")[1] ?? "actor");
      expect(kinds()).toEqual(["Head", "Hand", "actor"]);
      await tick();
      expect(kinds()).toEqual(["Head", "Hand", "actor"]);
      runtime.spawnScriptedActor({ classId: "Body" });
      expect(kinds()).toEqual(["Head", "Hand", "actor"]);
    } finally { runtime.stop(); }
  });

  it("is the same for an actor spawned deferred, as the spawn is finished", async () => {
    const maker = script("Maker", "Actor", `const made = await ctx.beginDeferredSpawnActorAsync("Body"); ${say(`"made"`)} ctx.finishDeferredSpawnActor(made); ${say(`"finished"`)}`);
    maker.source = maker.source.replace("export function begin", "export async function begin");
    maker.entryPoints[0] = { ...maker.entryPoints[0]!, isAsync: true };
    const { runtime, said, tick } = await play([createActor("maker", "Maker", { classId: "Maker" })], [...SCRIPTS, maker]);
    try {
      await tick();
      expect(said().map((line) => line.split(".")[1] ?? (line.includes("made") || line === "finished" ? line : "actor"))).toEqual(["made", "Head", "Hand", "actor", "finished"]);
    } finally { runtime.stop(); }
  });

  it("is the same in a Scene Layer", async () => {
    const { runtime, said, tick } = await play([]);
    try {
      runtime.createSceneLayer("hud");
      await tick();
      expect(said().map((line) => line.split(".")[1] ?? "actor")).toEqual(["Head", "Hand", "actor"]);
    } finally { runtime.stop(); }
  });

  it("begins a component that another one adds or an actor's own Begin Play adds as it is added, and none that was removed first", async () => {
    const adds = script("Adds", "ActorComponent", `${say(NAME)} ctx.addComponent(ctx.self.owner, "Head", {});`);
    const removes = script("Removes", "ActorComponent", `${say(NAME)} ctx.removeComponent(ctx.self.owner.components.find((entry) => entry.classId === "Hand"));`);
    const { runtime, said } = await play([
      createActor("grows", "grows", { classId: "Body", components: [{ id: "a", classId: "Adds", properties: {} }, { id: "b", classId: "Hand", properties: {} }] }),
      createActor("shrinks", "shrinks", { classId: "Body", components: [{ id: "c", classId: "Removes", properties: {} }, { id: "d", classId: "Hand", properties: {} }] }),
    ], [...SCRIPTS, adds, removes]);
    try { expect(said()).toEqual(["grows.Adds", "grows.Head", "grows.Hand", "grows", "shrinks.Removes", "shrinks"]); } finally { runtime.stop(); }
  });

  it("lets an actor's components end before the actor's own Event On Actor Destroyed", async () => {
    const { runtime, said, tick } = await play([body("one")]);
    try {
      said();
      runtime.getWorld().destroyActor("one");
      await tick(1);
      expect(said()).toEqual(["- one.Hand", "- one.Head", "- one"]);
    } finally { runtime.stop(); }
  });
});
