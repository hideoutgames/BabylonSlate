import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, type SaveGameStorage, type SerializedActor } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { CompiledScript } from "./script-host";

/** Every actor that Load Game makes runs Event Begin Play with its saved values, which are put back after it. */
class MemoryStorage implements SaveGameStorage {
  private readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}
const say = (text: string) => `ctx.print(${text}, "", 1, { x: 1, y: 1, z: 1, w: 1 });`;
const saver = (actorVariables: string[] = []) => ({ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, persistDestruction: true, actorVariables } });
const variable = (id: string, name: string, type = "int", defaultValue: unknown = 0) => ({ id, name, type, defaultValue });
function script(classId: string, begin: string, { parent = "Actor", event = "onBeginPlay", destroyed = "", ...extra }: Partial<CompiledScript> & { parent?: string; event?: string; destroyed?: string } = {}): CompiledScript {
  return { classId, parentClassId: parent, assetGuid: `${classId}.class`, anchors: [],
    source: `export function begin(ctx) { const self = ctx.self, find = (id) => ctx.getAllActorsOfClass(id)[0]; ${begin} }\nexport function gone(ctx) { ${destroyed} }`,
    entryPoints: [{ name: "begin", event, isAsync: false }, { name: "gone", event: "onDestroyed", isAsync: false }], ...extra } as CompiledScript;
}
const GAME = script("Game", say(`"Game " + ctx.isLoading()`), { parent: "GameInstance", event: "onGameLoaded" });

async function play(actors: SerializedActor[], scripts: CompiledScript[], storage = new MemoryStorage(), options: Partial<RuntimeDriverOptions> = {}, game = GAME) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.02, playSceneGuid: "level", playScene: { ...createDefaultScene(), actors },
    sessionGeneration: 1, gameInstanceClass: "Game", onCommand: (command) => commands.push(command), ...options });
  const service = runtime.configureSaveGame({ projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [{ id: "f-made", name: "Made", type: "int", defaultValue: 0 }] }, storage });
  await runtime.loadScripts([game, ...scripts]);
  await runtime.realizePlayWorld();
  runtime.start();
  const tick = async (count = 3) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  let seen = 0;
  const said = () => commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []);
  const problems = () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
  const all = (classId: string) => runtime.getWorld().getActors().filter((actor) => actor.classId === classId && !actor.destroyed);
  await tick();
  return { runtime, commands, service, tick, said, all, problems,
    load: async () => { expect(await service.loadGame()).toMatchObject({ ok: true }); }, save: async () => { expect(await service.saveGame()).toMatchObject({ ok: true }); } };
}

/** An Enemy that takes a colour from its Team, adds itself to the Camp's count and to the save's, and moves, in Begin Play. */
const TEAM = [variable("m-team", "team"), variable("m-health", "health", "int", 10), variable("m-look", "look", "string", "")];
const enemy = (extra: Partial<CompiledScript> = {}) => script("Enemy", `${say(`"Enemy " + self.getVariable("$team") + " " + ctx.isLoading()`)}
  self.setVariable("$look", "team " + self.getVariable("$team")); self.setVariable("$health", 10); self.transform.position = { x: 1, y: 2, z: 3 };
  const camp = find("Camp"); camp.setVariable("$enemies", camp.getVariable("$enemies") + 1); ctx.setSaveField("f-made", ctx.getSaveField("f-made", "int", "single") + 1, "int", "single");`,
{ variables: TEAM, components: [saver(["m-team", "m-health"])], ...extra } as never);
const CAMP = script("Camp", say(`"Camp"`), { variables: [variable("m-enemies", "enemies")] } as never);
const camp = () => createActor("camp", "Camp", { classId: "Camp", components: [saver(["m-enemies"])] });
const state = (actor: Actor | undefined) => actor && [actor.getVariable("$team"), actor.getVariable("$health"), actor.getVariable("$look"), actor.transform.position.x];

describe("Begin Play on Load", () => {
  /** A spawned Enemy of team 3 with 4 health at x 50, saved. */
  async function saved(scripts: CompiledScript[], storage = new MemoryStorage()) {
    const game = await play([camp()], scripts, storage);
    const made = game.runtime.spawnScriptedActor({ classId: "Enemy" })!;
    made.setVariable("$team", 3);
    made.setVariable("$health", 4);
    made.transform.position.x = 50;
    await game.tick();
    await game.save();
    game.said();
    return game;
  }

  it("runs it with the saved values, and puts them back after it, on every actor of the save and in the Save Game fields", async () => {
    const storage = new MemoryStorage(), first = await saved([enemy(), CAMP], storage);
    first.runtime.stop();
    const next = await play([camp()], [enemy(), CAMP], storage);
    try {
      expect(next.said()).toEqual(["Camp"]);
      await next.load();
      // The Camp is there already, so it does not begin again.
      expect(next.said()).toEqual(["Enemy 3 true", "Game true"]);
      // The look is not saved, so what Begin Play made of the saved team stays.
      expect(next.all("Enemy").map(state)).toEqual([[3, 4, "team 3", 50]]);
      expect([next.all("Camp")[0]!.getVariable("$enemies"), next.service.getField("f-made")]).toEqual([1, 1]);
      expect(next.problems()).toEqual([]);
    } finally { next.runtime.stop(); }
  });

  it("runs it for a placed actor that the load makes again, and not for one that is still there", async () => {
    const placed = (id: string) => createActor(id, id, { classId: "Enemy", components: [saver(["m-team", "m-health"])] });
    const game = await play([camp(), placed("one"), placed("two")], [enemy(), CAMP]);
    try {
      await game.save();
      game.runtime.getWorld().destroyActor("two");
      await game.tick();
      game.said();
      await game.load();
      expect(game.said()).toEqual(["Enemy 0 true", "Game true"]);
      expect(game.all("Enemy").map((actor) => actor.guid).sort()).toEqual(["one", "two"]);
      expect(game.all("Camp")[0]!.getVariable("$enemies")).toBe(2);
    } finally { game.runtime.stop(); }
  });

  it("does not run it for a Class that turned it off, nor for its child Classes, and gives the saved values alone", async () => {
    const child = script("Child", "", { parent: "Enemy", components: [saver(["m-team"])] } as never);
    for (const classId of ["Enemy", "Child"]) {
      const scripts = [enemy({ actorDefaults: { beginPlayOnLoad: false } }), CAMP, child], storage = new MemoryStorage();
      const first = await play([camp()], scripts, storage);
      const made = first.runtime.spawnScriptedActor({ classId })!;
      made.setVariable("$team", 3);
      await first.save();
      first.runtime.stop();
      const next = await play([camp()], scripts, storage);
      try {
        next.said();
        await next.load();
        expect(next.said()).toEqual(["Game true"]);
        expect(next.all(classId).map((actor) => [actor.getVariable("$team"), actor.getVariable("$look")])).toEqual([[3, ""]]);
      } finally { next.runtime.stop(); }
    }
  });

  it("begins its components first, with Is Loading on True", async () => {
    const part = script("Part", say(`"Part of team " + self.owner.getVariable("$team") + " " + ctx.isLoading()`), { parent: "ActorComponent" });
    const armed = enemy({ components: [saver(["m-team", "m-health"]), { id: "part", classId: "Part", properties: {} }] } as never);
    const game = await saved([armed, CAMP, part]);
    try {
      game.runtime.getWorld().destroyActor(game.all("Enemy")[0]!.guid);
      await game.tick();
      await game.load();
      expect(game.said()).toEqual(["Part of team 3 true", "Enemy 3 true", "Game true"]);
    } finally { game.runtime.stop(); }
  });

  it.each([["with a Save Game component is the saved one alone", true], ["without one is the new one", false]])("a helper %s, when a Begin Play spawns it without asking Is Loading", async (_what, saves) => {
    const sword = script("Sword", say(`"Sword"`), { destroyed: say(`"Sword destroyed"`), variables: [variable("m-edge", "edge")], ...(saves ? { components: [saver(["m-edge"])] } : {}) } as never);
    const knight = script("Knight", `self.setVariable("$sword", ctx.spawnActor("Sword"));`, { variables: [{ id: "m-sword", name: "sword", type: "object", typeClassId: "Sword" }], components: [saver(["m-sword"])] } as never);
    const storage = new MemoryStorage(), first = await play([], [sword, knight], storage);
    first.runtime.spawnScriptedActor({ classId: "Knight" });
    await first.tick();
    first.all("Sword")[0]!.setVariable("$edge", 7);
    await first.save();
    first.runtime.stop();
    const next = await play([], [sword, knight], storage);
    try {
      await next.load();
      await next.tick();
      expect(next.all("Sword").map((actor) => actor.getVariable("$edge"))).toEqual([saves ? 7 : 0]);
      // What the save gives the Knight: its Sword when the save holds it, else nothing, as a save cannot name that one.
      expect(next.all("Knight")[0]!.getVariable("$sword")).toBe(saves ? next.all("Sword")[0] : null);
      // The one too many leaves without a word.
      expect(next.said()).not.toContain("Sword destroyed");
    } finally { next.runtime.stop(); }
  });

  it("goes on when a Begin Play destroys an actor of the save, which stays gone", async () => {
    const duel = script("Enemy", `${say(`"Enemy"`)} if (ctx.isLoading()) { ctx.destroyActor(find("Camp")); ctx.destroyActor(self); }`, { variables: TEAM, components: [saver(["m-team"])] } as never);
    const storage = new MemoryStorage(), first = await saved([duel, CAMP], storage);
    first.runtime.stop();
    const next = await play([camp()], [duel, CAMP], storage);
    try {
      await next.load();
      await next.tick();
      expect([next.all("Enemy"), next.all("Camp"), next.problems()]).toEqual([[], [], []]);
      expect(next.said()).toEqual(["Camp", "Enemy", "Game true"]);
    } finally { next.runtime.stop(); }
  });

  it("waits with On Game Loaded while the host holds the game, and then does the same", async () => {
    const game = await saved([enemy(), CAMP]);
    try {
      game.runtime.getWorld().destroyActor(game.all("Enemy")[0]!.guid);
      await game.tick();
      const pause = (paused: boolean, requestId: number) => game.runtime.requestSessionBoundary({ sessionGeneration: 1, requestId, action: { kind: "pause", reason: "user", paused } });
      expect(await pause(true, 1)).toMatchObject({ success: true });
      await game.load();
      expect(game.said()).toEqual([]);
      expect(await pause(false, 2)).toMatchObject({ success: true });
      await game.tick();
      expect(game.said()).toEqual(["Enemy 3 true", "Game true"]);
      expect([game.all("Enemy").map(state), game.all("Camp")[0]!.getVariable("$enemies")]).toEqual([[[3, 4, "team 3", 50]], 1]);
    } finally { game.runtime.stop(); }
  });

  it.each(["the host holds the game", "a Begin Play of the load waits for a Class to load"])("runs On Game Loaded only once the saved values are back, when %s", async (why) => {
    const held = why.startsWith("the host");
    // What On Game Loaded sets stays, also in a saved variable and in a field, and so does the saved actor that it spawns.
    const game = script("Game", `const camp = find("Camp"); ${say(`"Game finds " + camp.getVariable("$enemies") + " and " + ctx.getSaveField("f-made", "int", "single")`)}
      camp.setVariable("$enemies", 50); ctx.setSaveField("f-made", 60, "int", "single"); ctx.spawnActor("Flag");`, { parent: "GameInstance", event: "onGameLoaded" });
    const flag = script("Flag", "", { components: [saver()] } as never), bat = script("Bat", say(`"Bat"`));
    const waits = { ...enemy(), ...(held ? {} : { source: enemy().source.replace("export function begin", "export async function begin").replace("find = (id) => ctx.getAllActorsOfClass(id)[0];", `$& if (ctx.isLoading()) ctx.spawnActorAsync("Bat");`) }) } as CompiledScript;
    const scripts = [waits, CAMP, flag], storage = new MemoryStorage();
    (await saved(scripts, storage)).runtime.stop();
    const next = await play([camp()], scripts, storage, held ? {} : { classAssetGuids: { Bat: "Bat.class" } }, game);
    try {
      next.said();
      const pause = (paused: boolean, requestId: number) => next.runtime.requestSessionBoundary({ sessionGeneration: 1, requestId, action: { kind: "pause", reason: "user", paused } });
      const answer = (bats: boolean) => next.commands.forEach((command) => {
        if (command.type === "assetPreload" && command.assetGuids.includes("Bat.class") === bats) next.runtime.notifyAssetPreloadResult({ preloadId: command.preloadId, success: true });
      });
      if (held) await pause(true, 1);
      const loading = next.load();
      // The Class of the saved Enemy comes at once, the Bat's only later.
      await vi.waitFor(() => { answer(false); expect(next.commands.some((command) => command.type === "assetPreload" && command.assetGuids.includes("Bat.class"))).toBe(!held); });
      await loading;
      expect(next.said()).toEqual(held ? [] : ["Enemy 3 true"]);
      if (held) await pause(false, 2);
      else {
        await next.runtime.loadScripts([game, ...scripts, bat]);
        next.runtime.setAssetLoadStates([{ guid: "Flag.class", state: "ready" }]);
        answer(true);
      }
      await next.tick();
      expect(next.said().filter((line) => line !== "Bat")).toEqual(held ? ["Enemy 3 true", "Game finds 1 and 1"] : ["Game finds 1 and 1"]);
      expect([next.all("Camp")[0]!.getVariable("$enemies"), next.service.getField("f-made"), next.all("Flag").length]).toEqual([50, 60, 1]);
    } finally { next.runtime.stop(); }
  });

  it.each(["another load", "a New Game", "a load that makes no actor"])("gives the fields of %s that came while the first load waited, and not those of the first", async (what) => {
    // The Enemy of the save counts itself in a field as it begins play.
    const game = await saved([enemy(), CAMP]);
    try {
      const made = () => game.all("Enemy");
      if (what !== "a New Game") {
        // A later save in a slot of its own, with the Enemy or without it.
        if (what === "a load that makes no actor") game.runtime.getWorld().destroyActor(made()[0]!.guid);
        await game.tick();
        game.service.setField("f-made", 7);
        expect(await game.service.saveGame({ slot: "later" })).toMatchObject({ ok: true });
      }
      game.service.setField("f-made", 99);
      for (const actor of made()) game.runtime.getWorld().destroyActor(actor.guid);
      await game.tick();
      const pause = (paused: boolean, requestId: number) => game.runtime.requestSessionBoundary({ sessionGeneration: 1, requestId, action: { kind: "pause", reason: "user", paused } });
      await pause(true, 1);
      await game.load();
      if (what === "a New Game") expect(await game.service.newGame()).toMatchObject({ ok: true });
      else expect(await game.service.loadGame({ slot: "later" })).toMatchObject({ ok: true });
      await pause(false, 2);
      await game.tick();
      expect(game.service.getField("f-made")).toBe(what === "a New Game" ? 0 : 7);
      // On Game Loaded runs for each load, in a game that is as the last one left it.
      expect(game.said().filter((line) => line.startsWith("Game"))).toEqual(what === "a New Game" ? ["Game true"] : ["Game true", "Game true"]);
    } finally { game.runtime.stop(); }
  });

  it("does not run it for what New Game makes again", async () => {
    const game = await play([camp(), createActor("one", "one", { classId: "Enemy", components: [saver(["m-team"])] })], [enemy(), CAMP]);
    try {
      game.runtime.getWorld().destroyActor("one");
      await game.tick();
      game.said();
      expect(await game.service.newGame()).toMatchObject({ ok: true });
      await game.tick();
      expect([game.said(), game.all("Enemy").length]).toEqual([[], 1]);
    } finally { game.runtime.stop(); }
  });
});
