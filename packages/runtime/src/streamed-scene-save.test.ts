import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, type SaveGameStorage, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { SceneStreams } from "./scene-streams";
import type { CompiledScript } from "./script-host";
import { renameActors, restoreNames, validStreamedScenes } from "./streamed-scene-save";

/** A save holds every streamed Scene with Persistent State, loaded or not. */
class MemoryStorage implements SaveGameStorage {
  readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}
const say = (text: string) => `ctx.print(${text}, "", 1, { x: 1, y: 1, z: 1, w: 1 });`;
const variable = (id: string, name: string, type = "int", defaultValue: unknown = 0, extra: Record<string, unknown> = {}) => ({ id, name, type, defaultValue, ...extra });
function script(classId: string, handlers: Record<string, string>, extra: Partial<CompiledScript> = {}): CompiledScript {
  const entries = Object.entries(handlers);
  return { classId, parentClassId: "Actor", assetGuid: `${classId}.class`, anchors: [], source: entries.map(([event, body]) => `export function ${event}(ctx) { const self = ctx.self; ${body} }`).join("\n"),
    entryPoints: entries.map(([event]) => ({ name: event, event, isAsync: false })), ...extra } as CompiledScript;
}
const saver = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, persistDestruction: true, actorVariables: [] } };
/** Its Begin Play fills it up and puts a Rat beside it, as in a game that does not ask Is Loading. */
const CHEST = script("Chest", { onBeginPlay: `${say(`"Chest " + self.getVariable("$gold") + " " + ctx.isLoading()`)} self.setVariable("$gold", 100); ctx.spawnActor("Rat");`, onStateRestored: say(`"restored"`), onDestroyed: say(`"Chest destroyed"`) },
  { variables: [variable("m-gold", "gold", "int", 5), variable("m-ally", "ally", "object", null, { typeClassId: "Actor" })] } as never);
const RAT = script("Rat", { onBeginPlay: "" }, { variables: [variable("m-age", "age")] } as never);
const ALLY = script("Ally", { onBeginPlay: "" }, { components: [saver] } as never);
const PLAYER = script("Player", { onBeginPlay: "" });
const GAME = script("Game", { onGameLoaded: `const chest = ctx.getAllActorsOfClass("Chest")[0]; ${say(`"Game loaded with " + (chest ? chest.getVariable("$gold") : "no chest")`)}` }, { parentClassId: "GameInstance" });
const SCRIPTS = [CHEST, RAT, ALLY, PLAYER, GAME];

const at = (id: string, x: number, extra: Partial<SerializedActor> = {}) => ({ ...createActor(id, id, { components: [createMeshComponent(`${id}-mesh`, "box")] }), transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as SerializedActor["transform"], ...extra });
const room = (...actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene(), name: "Room", actors });
const ROOM = () => room(at("chest", 1, { classId: "Chest" }), at("crate", 2), at("lamp", 4));
function door(id: string, scene = "room", persistentState = true): SerializedActor {
  const actor = createSceneStreamingActor(id, scene, "Room");
  Object.assign(actor.components[0]!.properties, { persistentState });
  return actor;
}
const player = () => at("player", 0, { classId: "Player", components: [saver as never] });

async function play({ actors = [door("door"), player()], scenes = { room: ROOM() }, scripts = SCRIPTS, storage = new MemoryStorage(), options = {}, main = "main" }: {
  actors?: SerializedActor[]; scenes?: Record<string, SerializedScene>; scripts?: CompiledScript[]; storage?: MemoryStorage; options?: Partial<RuntimeDriverOptions>; main?: string } = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.02, sessionGeneration: 1, gameInstanceClass: "Game", playSceneGuid: main, playScene: { ...createDefaultScene(), actors },
    sceneLibrary: scenes, onCommand: (command) => commands.push(command), ...options }) as ReturnType<typeof createInProcessRuntime> & { streams: SceneStreams };
  const service = runtime.configureSaveGame({ projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [] }, storage });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const world = runtime.getWorld();
  const tick = async (count = 2) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  let seen = 0;
  const said = () => commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []);
  const warnings = () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
  const target = (id = "door") => world.findActor(id)!;
  const inside = (id = "door") => world.getActors().filter((actor) => !actor.destroyed && runtime.streams.actorInstance(actor)?.actor.guid === id);
  const find = (name: string, id = "door") => inside(id).find((actor) => actor.getVariable("name") === name || actor.classId === name)!;
  await tick();
  return { runtime, service, storage, world, tick, said, warnings, target, inside, find,
    enter: async (id = "door") => { await runtime.loadSceneStream(target(id)); await tick(); }, leave: async (id = "door") => { await runtime.unloadSceneStream(target(id)); await tick(); },
    save: async () => { expect(await service.saveGame()).toMatchObject({ ok: true }); }, load: async () => { expect(await service.loadGame()).toMatchObject({ ok: true }); } };
}
type Game = Awaited<ReturnType<typeof play>>;
const x = (actor: Actor | undefined) => actor?.transform.position.x;
/** What the tests change in the room, and what they find of it. */
async function change(game: Game) {
  game.find("Chest").setVariable("$gold", 40);
  game.find("crate").transform.position.x = 70;
  game.find("Rat").setVariable("$age", 3);
  game.world.destroyActor(game.find("lamp").guid);
  await game.tick();
}
const found = (game: Game, id = "door") => [game.find("Chest", id)?.getVariable("$gold"), x(game.find("crate", id)), game.inside(id).filter(({ classId }) => classId === "Rat").map((rat) => rat.getVariable("$age")), Boolean(game.find("lamp", id))];
const LEFT = [40, 70, [3], false], FRESH = [100, 2, [0], true];

describe("streamed Scenes in a save", () => {
  it("holds a loaded room: a new session finds it loaded and as it was, before On Game Loaded and with the player in place", async () => {
    const first = await play();
    await first.enter();
    await change(first);
    first.target("player").transform.position.x = 8;
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      game.said();
      await game.load();
      expect([game.runtime.getSceneState(game.target()), found(game), x(game.target("player"))]).toEqual(["Loaded", LEFT, 8]);
      expect(game.said()).toEqual(["Chest 40 true", "restored", "Game loaded with 40"]);
      expect(game.warnings()).toEqual([]);
      // What is kept of it goes on from there.
      game.find("Chest").setVariable("$gold", 41);
      await game.leave();
      await game.enter();
      expect(found(game)).toEqual([41, 70, [3], false]);
    } finally { game.runtime.stop(); }
  });

  it("holds a room that is not loaded, which stays away until the game loads it", async () => {
    const first = await play();
    await first.enter();
    await change(first);
    await first.leave();
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      game.said();
      await game.load();
      expect([game.runtime.getSceneState(game.target()), game.said()]).toEqual(["Unloaded", ["Game loaded with no chest"]]);
      // Saved again without a visit, it is still there.
      await game.save();
      await game.load();
      await game.enter();
      expect(found(game)).toEqual(LEFT);
    } finally { game.runtime.stop(); }
  });

  it("gives the rooms back as they were saved in the same session, and a room that the save knows nothing of fresh", async () => {
    const game = await play({ actors: [door("door"), door("other"), player()] });
    try {
      await game.enter();
      await change(game);
      await game.save();
      game.find("Chest").setVariable("$gold", 1);
      game.find("crate").transform.position.x = 5;
      const old = game.find("crate");
      await game.enter("other");
      await change({ ...game, find: (name: string) => game.find(name, "other") });
      game.said();
      await game.load();
      expect(old.destroyed).toBe(true);
      expect([found(game), found(game, "other")]).toEqual([LEFT, FRESH]);
      expect(game.said()).toEqual(["Chest 40 true", "restored", "Chest 5 false", "Game loaded with 40"]);
    } finally { game.runtime.stop(); }
  });

  it("holds the state that a room is being built from, and the one of a room that is being unloaded", async () => {
    const first = await play();
    await first.enter();
    await change(first);
    await first.leave();
    const loading = first.runtime.loadSceneStream(first.target());
    await first.save();
    await loading;
    first.runtime.stop();
    const second = await play({ storage: first.storage });
    await second.load();
    expect(found(second)).toEqual(LEFT);
    second.find("Chest").setVariable("$gold", 30);
    const release: Array<() => void> = [];
    const unloading = second.runtime.unloadSceneStream(second.target());
    await second.save();
    release.forEach((next) => next());
    await unloading;
    second.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      await game.load();
      expect(game.runtime.getSceneState(game.target())).toBe("Unloaded");
      await game.enter();
      expect(found(game)).toEqual([30, 70, [3], false]);
    } finally { game.runtime.stop(); }
  });

  it("leaves rooms without Persistent State out of the save, and as they are when it loads", async () => {
    const game = await play({ actors: [door("door", "room", false), player()] });
    try {
      await game.enter();
      await change(game);
      await game.save();
      expect([...game.storage.files.values()].join()).not.toContain("crate");
      game.find("Chest").setVariable("$gold", 1);
      const crate = game.find("crate");
      game.said();
      await game.load();
      expect([crate.destroyed, found(game)]).toEqual([false, [1, 70, [3], false]]);
      expect(game.said()).toEqual(["Game loaded with 1"]);
    } finally { game.runtime.stop(); }
  });

  it("loads a room inside a room, each as it was", async () => {
    const scenes = { room: room(at("crate", 2), door("hatch", "cellar")), cellar: { ...room(at("barrel", 3)), name: "Cellar" } };
    const first = await play({ scenes });
    await first.enter();
    const hatch = first.inside().find(({ classId }) => classId === "SceneStreamingActor")!;
    await first.enter(hatch.guid);
    first.find("barrel", hatch.guid).transform.position.x = 33;
    await first.save();
    first.runtime.stop();
    const game = await play({ scenes, storage: first.storage });
    try {
      await game.load();
      expect(x(game.find("barrel", hatch.guid))).toBe(33);
      await game.leave();
      await game.save();
      await game.load();
      expect(game.runtime.getSceneState(game.target())).toBe("Unloaded");
      await game.enter();
      await game.enter(hatch.guid);
      expect(x(game.find("barrel", hatch.guid))).toBe(33);
    } finally { game.runtime.stop(); }
  });

  it("keeps what a room names of the main Scene, also an actor that the load makes again", async () => {
    const first = await play();
    await first.enter();
    const ally = first.runtime.spawnScriptedActor({ classId: "Ally" })!;
    await first.tick();
    first.find("Chest").setVariable("$ally", ally);
    await first.save();
    // In the same session it is still there.
    await first.load();
    expect(first.find("Chest").getVariable("$ally")).toBe(ally);
    first.world.destroyActor(ally.guid);
    await first.tick();
    await first.load();
    const again = first.world.getActors().filter(({ classId, destroyed }) => classId === "Ally" && !destroyed);
    expect(again).toHaveLength(1);
    expect(again[0]).not.toBe(ally);
    expect(first.find("Chest").getVariable("$ally")).toBe(again[0]);
    first.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      await game.load();
      expect((game.find("Chest").getVariable("$ally") as Actor).classId).toBe("Ally");
      expect(game.warnings()).toEqual([]);
    } finally { game.runtime.stop(); }
  });

  it("loads the Scene that a script had chosen for the actor", async () => {
    const scenes = { room: ROOM(), attic: { ...room(at("trunk", 3)), name: "Attic" } };
    const first = await play({ scenes });
    first.target().components[0]!.setVariable("sceneGuid", "attic");
    await first.enter();
    first.find("trunk").transform.position.x = 44;
    await first.save();
    first.runtime.stop();
    const game = await play({ scenes, storage: first.storage });
    try {
      await game.load();
      expect(x(game.find("trunk"))).toBe(44);
    } finally { game.runtime.stop(); }
  });

  it.each([true, false])("brings a room back whose Persistent State and Target Scene a script had set (loaded at the save: %s)", async (loaded) => {
    const scenes = { room: ROOM(), attic: { ...room(at("trunk", 3)), name: "Attic" } }, actors = [door("door", "room", false), player()];
    const first = await play({ scenes, actors });
    const part = (game: Game) => game.target().components[0]!;
    part(first).setVariable("persistentState", true);
    part(first).setVariable("sceneGuid", "attic");
    await first.enter();
    first.find("trunk").transform.position.x = 44;
    if (!loaded) await first.leave();
    await first.save();
    first.runtime.stop();
    const game = await play({ scenes, actors, storage: first.storage });
    try {
      await game.load();
      await game.tick();
      expect(game.runtime.getSceneState(game.target())).toBe(loaded ? "Loaded" : "Unloaded");
      if (!loaded) await game.enter();
      expect(x(game.find("trunk"))).toBe(44);
      // Turned off since, in the same session: the save has it on.
      part(game).setVariable("persistentState", false);
      game.find("trunk").transform.position.x = 1;
      await game.tick();
      await game.load();
      if (!loaded) { await game.leave(); await game.enter(); }
      expect([x(game.find("trunk")), part(game).getVariable("persistentState"), game.warnings()]).toEqual([44, true, []]);
    } finally { game.runtime.stop(); }
  });

  describe("with a room inside a room, of which one has Persistent State", () => {
    const house = (outer: boolean, inner: boolean) => ({ actors: [door("door", "room", outer), player()], scenes: { room: room(at("crate", 2), door("hatch", "cellar", inner)), cellar: { ...room(at("barrel", 3)), name: "Cellar" } } });
    async function inside(game: Game) {
      await game.enter();
      const hatch = () => game.inside().find(({ classId }) => classId === "SceneStreamingActor")!.guid;
      await game.enter(hatch());
      game.find("crate").transform.position.x = 20;
      game.find("barrel", hatch()).transform.position.x = 30;
      return hatch;
    }

    it("leaves both alone when the outer one has it off, as the save holds neither", async () => {
      const game = await play(house(false, true));
      try {
        const hatch = await inside(game), crate = game.find("crate"), barrel = game.find("barrel", hatch());
        await game.save();
        crate.transform.position.x = 21;
        barrel.transform.position.x = 31;
        await game.load();
        expect([crate.destroyed, barrel.destroyed, x(crate), x(barrel)]).toEqual([false, false, 21, 31]);
      } finally { game.runtime.stop(); }
    });

    it("loads the inner one again, fresh, when it goes with the outer one and has it off itself", async () => {
      const game = await play(house(true, false));
      try {
        const hatch = await inside(game), barrel = game.find("barrel", hatch());
        await game.save();
        await game.load();
        expect(barrel.destroyed).toBe(true);
        expect([x(game.find("crate")), game.runtime.getSceneState(game.target(hatch())), x(game.find("barrel", hatch()))]).toEqual([20, "Loaded", 3]);
      } finally { game.runtime.stop(); }
    });
  });

  it.each(["loaded", "away"])("leads a room's Portal where it led at the save, and not where a script linked it since (the room %s)", async (where) => {
    const portal = (id: string, px: number) => ({ ...createActor(id, id, { components: [{ id: `${id}-portal`, classId: "PortalComponent", properties: {}, parentId: null }] as never }), transform: { position: [px, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as SerializedActor["transform"] });
    const game = await play({ actors: [door("door"), portal("one", 100), portal("two", 200), player()], scenes: { room: room(portal("gate", 1)) } });
    try {
      const exit = (id: string) => game.target(id).components[0]!, gate = () => game.find("gate").components[0]!;
      const link = (to: string) => { (game.runtime as unknown as { scriptHost: { createContext(self: Actor, dt: number, tick: number): { callComponentFunction(component: unknown, name: string, args: object): void } } }).scriptHost.createContext(game.find("gate"), 1 / 60, 0).callComponentFunction(gate(), "linkPortal", { linkTo: exit(to) }); };
      await game.enter();
      link("one");
      if (where === "away") await game.leave();
      await game.save();
      if (where === "away") await game.enter();
      link("two");
      if (where === "away") await game.leave();
      await game.load();
      if (where === "away") await game.enter();
      await game.tick();
      expect(gate().getVariable("linkTo")).toBe(exit("one"));
      await game.leave();
      await game.enter();
      expect(gate().getVariable("linkTo")).toBe(exit("one"));
    } finally { game.runtime.stop(); }
  });

  it("restores no room from a save that was made in another main Scene", async () => {
    const first = await play();
    await first.enter();
    await change(first);
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage, main: "elsewhere" });
    try {
      await game.enter();
      game.find("crate").transform.position.x = 6;
      const crate = game.find("crate");
      await game.load();
      expect([crate.destroyed, x(crate), game.find("Chest").getVariable("$gold")]).toEqual([false, 6, 100]);
      await game.leave();
      await game.load();
      expect(game.runtime.getSceneState(game.target())).toBe("Unloaded");
    } finally { game.runtime.stop(); }
  });

  it("passes no game time until the rooms have loaded: what stood in one does not fall, and Load Game completes after them", async () => {
    let arrive: (() => void) | null = null;
    const library = { room: ROOM() } as Record<string, SerializedScene>;
    const acquireScene: RuntimeDriverOptions["acquireScene"] = async (guid) => ({ scene: library[guid]!, release: () => {} });
    const first = await play({ options: { acquireScene } });
    await first.enter();
    await change(first);
    await first.save();
    first.runtime.stop();
    let asked = 0;
    const game = await play({ storage: first.storage, options: { acquireScene: async (guid) => {
      // The first time for the files, and then for the load itself.
      if (++asked === 2) await new Promise<void>((resolve) => { arrive = resolve; });
      return { scene: library[guid]!, release: () => {} };
    } } });
    try {
      game.said();
      let completed = false;
      const loading = game.load().then(() => { completed = true; });
      await game.tick();
      while (!arrive) await new Promise((next) => setTimeout(next));
      const before = game.world.clock.tickIndex;
      await game.tick(5);
      expect([completed, game.world.clock.tickIndex - before, game.said()]).toEqual([false, 0, []]);
      (arrive as () => void)();
      await loading;
      expect([completed, found(game), game.said()]).toEqual([true, LEFT, ["Chest 40 true", "restored", "Game loaded with 40"]]);
    } finally { game.runtime.stop(); }
  });

  it("fails and leaves the game as it was when the files of a room do not come", async () => {
    const library = { room: ROOM() } as Record<string, SerializedScene>;
    let offline = false, held = 0;
    const game = await play({ options: { acquireScene: async (guid) => {
      if (offline) throw new Error("No connection.");
      held++;
      return { scene: library[guid]!, release: () => { held--; } };
    } } });
    try {
      await game.enter();
      await change(game);
      await game.save();
      game.find("Chest").setVariable("$gold", 1);
      game.target("player").transform.position.x = 20;
      const chest = game.find("Chest");
      offline = true;
      game.said();
      expect(await game.service.loadGame()).toMatchObject({ ok: false, error: { message: expect.stringContaining("No connection.") } });
      await game.tick();
      expect([chest.destroyed, chest.getVariable("$gold"), x(game.target("player")), game.said()]).toEqual([false, 1, 20, []]);
      offline = false;
      await game.load();
      expect(found(game)).toEqual(LEFT);
      await game.leave();
      expect(held).toBe(0);
    } finally { game.runtime.stop(); }
  });

  it("reports a room that fails once the load is under way, and goes on with the rest", async () => {
    const library = { room: ROOM(), attic: { ...ROOM(), name: "Attic" } } as Record<string, SerializedScene>;
    let asked: Record<string, number> | null = null;
    const actors = [door("door"), door("hatch", "attic"), player()];
    const game = await play({ actors, options: { acquireScene: async (guid) => {
      if (asked && (asked[guid] = (asked[guid] ?? 0) + 1) === 2 && guid === "room") throw new Error("The file is damaged.");
      return { scene: library[guid]!, release: () => {} };
    } } });
    try {
      await game.enter();
      await game.enter("hatch");
      await change({ ...game, find: (name: string) => game.find(name, "hatch") });
      await game.save();
      asked = {};
      game.said();
      await game.load();
      expect([game.runtime.getSceneState(game.target()), found(game, "hatch"), game.said().at(-1)]).toEqual(["Unloaded", LEFT, "Game loaded with 40"]);
      expect(game.warnings().filter((warning) => warning.includes("did not come back"))).toEqual([expect.stringContaining("The file is damaged.")]);
    } finally { game.runtime.stop(); }
  });

  it("waits with all of it while the host holds the game, in the same order", async () => {
    const first = await play();
    await first.enter();
    await change(first);
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      game.said();
      const pause = (paused: boolean, requestId: number) => game.runtime.requestSessionBoundary({ sessionGeneration: 1, requestId, action: { kind: "pause", reason: "user", paused } });
      await pause(true, 1);
      await game.load();
      expect(game.said()).toEqual([]);
      await pause(false, 2);
      await game.tick();
      expect([found(game), game.said()]).toEqual([LEFT, ["Chest 40 true", "restored", "Game loaded with 40"]]);
    } finally { game.runtime.stop(); }
  });

  it("skips what the game no longer has, with one warning for the room, and loads the rest", async () => {
    const first = await play({ scenes: { room: room(at("chest", 1, { classId: "Chest" }), at("crate", 2), at("lamp", 4), at("shelf", 5), at("vase", 6, { classId: "Rat" })) } });
    await first.enter();
    await change(first);
    first.find("shelf").transform.position.x = 50;
    first.find("vase").setVariable("$age", 9);
    first.find("vase").tickEnabled = false;
    await first.save();
    first.runtime.stop();
    // The Chest lost its gold, the shelf is gone, and no Class Rat is left: the vase is of another one.
    const chest = { ...CHEST, variables: [variable("m-ally", "ally", "object", null, { typeClassId: "Actor" })], source: CHEST.source.replace('ctx.spawnActor("Rat");', "") } as never as CompiledScript;
    const game = await play({ storage: first.storage, scenes: { room: room(at("chest", 1, { classId: "Chest" }), at("crate", 2), at("lamp", 4), at("vase", 6)) }, scripts: [chest, ALLY, PLAYER, GAME] });
    try {
      await game.load();
      expect([x(game.find("crate")), Boolean(game.find("lamp")), x(game.find("vase")), game.find("vase").tickEnabled, game.inside().length]).toEqual([70, false, 6, true, 3]);
      const warnings = game.warnings();
      expect(warnings).toHaveLength(1);
      for (const part of ["the Scene Room", "m-gold", "no longer has the actor shelf", "no actors of Class Rat", "is of another Class than in the save (Rat)"]) expect(warnings[0]).toContain(part);
    } finally { game.runtime.stop(); }
  });

  it("says which room did not come back when its actor, its Scene or its Persistent State is gone", async () => {
    const actors = [door("door"), door("gone"), door("off"), door("deleted", "attic"), player()], scenes = { room: ROOM(), attic: { ...ROOM(), name: "Attic" } };
    const first = await play({ actors, scenes });
    for (const id of ["door", "gone", "off", "deleted"]) await first.enter(id);
    first.find("Chest").setVariable("$gold", 40);
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage, actors: [door("door"), door("off", "room", false), door("deleted", "attic"), player()], scenes: { room: ROOM() } });
    try {
      await game.load();
      expect([game.find("Chest").getVariable("$gold"), game.runtime.getSceneState(game.target("off")), game.runtime.getSceneState(game.target("deleted"))]).toEqual([40, "Unloaded", "Unloaded"]);
      const told = game.warnings().join("\n");
      for (const part of ["no longer has the streamed Scene attic", "no longer has the Scene Streaming actor gone", "no longer has Persistent State on"]) expect(told).toContain(part);
    } finally { game.runtime.stop(); }
  });

  it("marks spawned actors, which have another id in the next session, and only whole ids", () => {
    const scene = { actor: "door", scene: "room", outer: null, loaded: true, chosen: false, turnedOn: false, head: "{}", rows: ['{"id":"spawned:rt-7","a":"world:rt-1","b":"world:rt-12","c":"start-1","d":"rt-7:mesh"}'] };
    const { streamedScenes, names } = renameActors([scene], new Map([["rt-1", "spawn:x"]]));
    const [spawned, ...others] = names;
    expect([streamedScenes[0]!.rows, others]).toEqual([['{"id":"spawned:saved-actor:0;","a":"world:saved-actor:1;","b":"world:gone","c":"start-1","d":"saved-actor:0;:mesh"}'], ["spawn:x"]]);
    expect(spawned).toMatch(/^spawn:/);
    expect(restoreNames(streamedScenes, ["spawn:new", "rt-3"])[0]!.rows).toEqual(['{"id":"spawned:spawn:new","a":"world:rt-3","b":"world:gone","c":"start-1","d":"spawn:new:mesh"}']);
  });

  it("names no other actor that has the id of a spawned one in the next session", async () => {
    const first = await play();
    await first.enter();
    const loose = first.runtime.spawnScriptedActor({ classId: "Rat" })!;
    await first.tick();
    first.find("Chest").setVariable("$ally", loose);
    await first.save();
    first.runtime.stop();
    const game = await play({ storage: first.storage });
    try {
      for (let made = 0; made < 5; made++) game.runtime.spawnScriptedActor({ classId: "Rat" });
      await game.tick();
      expect(game.world.findActor(loose.guid)).toBeTruthy();
      await game.load();
      expect(game.find("Chest").getVariable("$ally")).toBeNull();
    } finally { game.runtime.stop(); }
  });

  it("takes no damaged Scene", () => {
    const scene = { actor: "door", scene: "room", outer: null, loaded: true, chosen: false, turnedOn: false, head: '{"destroyed":[],"script":{},"classes":[]}', rows: ['{"id":"placed:a","classId":"Actor","spawned":false,"destroyed":false,"variables":{},"components":{}}'] };
    expect(validStreamedScenes([scene])).toBe(true);
    for (const damage of [{ rows: ["{"] }, { rows: ['{"id":1}'] }, { head: "[]" }, { head: null }, { loaded: 1 }, { outer: 3 }]) expect(validStreamedScenes([{ ...scene, ...damage }])).toBe(false);
  });
});
