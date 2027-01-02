import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { SceneStreamStates } from "./scene-stream-state";
import type { SceneStreams } from "./scene-streams";
import type { RuntimeDriverOptions } from "./driver-types";
import type { CompiledScript } from "./script-host";

/** Persistent State of a Scene Streaming component: a streamed Scene comes back as it was when it unloaded. */
const say = (text: string) => `ctx.print(${text}, "", 1, { x: 1, y: 1, z: 1, w: 1 });`;
const variable = (id: string, name: string, type = "int", defaultValue: unknown = 0, extra: Record<string, unknown> = {}) => ({ id, name, type, defaultValue, ...extra });
type Handlers = Record<string, string>;
function script(classId: string, handlers: Handlers, extra: Partial<CompiledScript> = {}): CompiledScript {
  const entries = Object.entries(handlers);
  return { classId, parentClassId: "Actor", assetGuid: `${classId}.class`, anchors: [],
    source: entries.map(([event, body]) => `export ${body.includes("await ") ? "async " : ""}function ${event}(ctx) { const self = ctx.self, find = (id) => ctx.getAllActorsOfClass(id)[0]; ${body} }`).join("\n"),
    entryPoints: entries.map(([event, body]) => ({ name: event, event, isAsync: body.includes("await ") })), ...extra } as CompiledScript;
}
const tells = (name: string, when: string) => say(`"${name} ${when} " + ctx.isLoading()`);

/** A Chest with gold; its Begin Play fills it up again and puts a Rat beside it. */
const CHEST = script("Chest", {
  onBeginPlay: `${say(`"Chest begins with " + self.getVariable("$gold") + " " + ctx.isLoading()`)} self.setVariable("$gold", 100); ctx.spawnActor("Rat");`,
  onStateRestored: tells("Chest", "restored"), onDestroyed: say(`"Chest destroyed"`),
}, { variables: [variable("m-gold", "gold", "int", 5), variable("m-friend", "friend", "object", null, { typeClassId: "Actor" }), variable("m-player", "player", "object", null, { typeClassId: "Actor" })] } as never);
const RAT = script("Rat", { onBeginPlay: tells("Rat", "begins"), onDestroyed: say(`"Rat destroyed"`) }, { variables: [variable("m-age", "age")], components: [createMeshComponent("rat-mesh", "box")] } as never);
const PLAYER = script("Player", { onStateRestored: say(`"never"`) });
const ROOM_SCRIPT = script("Scene:room", { onBeginPlay: tells("Room", "begins"), onStateRestored: tells("Room", "restored") }, { parentClassId: "Scene", variables: [variable("m-visits", "visits")] } as never);
const WATCH = script("Watch", { onStreamedSceneLoaded: tells("Watch", "loaded") }, { parentClassId: "SceneSubsystem" });

const at = (id: string, x: number, extra: Partial<SerializedActor> = {}) => ({ ...createActor(id, id, { components: [createMeshComponent(`${id}-mesh`, "box"), createMeshComponent(`${id}-lid`, "box")] }),
  transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as SerializedActor["transform"], ...extra });
const room = (...actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene(), name: "Room", actors });
const ROOM = () => room(at("chest", 1, { classId: "Chest" }), at("crate", 2), at("barrel", 3, { parentId: "crate" }), at("lamp", 4));
function door(id: string, scene = "room", persistentState = true, x = 10): SerializedActor {
  const actor = createSceneStreamingActor(id, scene, "Room");
  Object.assign(actor.components[0]!.properties, { persistentState });
  return { ...actor, transform: { ...actor.transform, position: [x, 0, 0] } };
}

async function play({ doors = [door("door")], scenes = { room: ROOM() }, scripts = [CHEST, RAT, PLAYER, ROOM_SCRIPT, WATCH], options = {} }: { doors?: SerializedActor[]; scenes?: Record<string, SerializedScene>; scripts?: CompiledScript[]; options?: Partial<RuntimeDriverOptions> } = {}) {
  const commands: CommandMessage[] = [];
  /** The driver in the same process, with what `RuntimeDriver` does not show. */
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.02, sessionGeneration: 1, playSceneGuid: "main", playScene: { ...createDefaultScene(), actors: [createActor("player", "Player", { classId: "Player" }), ...doors] },
    sceneLibrary: { ...scenes, main: { ...createDefaultScene(), actors: doors } }, onCommand: (command) => commands.push(command), ...options }) as ReturnType<typeof createInProcessRuntime> & { streams: SceneStreams; streamStates: SceneStreamStates };
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const world = runtime.getWorld();
  const tick = async (count = 2) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  let seen = 0;
  const said = () => commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []);
  const warnings = () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []);
  const target = (id = "door") => world.findActor(id)!;
  const load = async (id = "door") => { await runtime.loadSceneStream(target(id)); await tick(); };
  const unload = async (id = "door") => { await runtime.unloadSceneStream(target(id)); await tick(); };
  /** The actors of this door's Scene by their name in it, and spawned ones by their Class. */
  const inside = (id = "door") => world.getActors().filter((actor) => !actor.destroyed && runtime.streams.actorInstance(actor)?.actor.guid === id);
  const find = (name: string, id = "door") => inside(id).find((actor) => actor.getVariable("name") === name || actor.classId === name)!;
  const call = (body: (actor: Actor) => void, name: string, id = "door") => body(find(name, id));
  await tick();
  said();
  return { runtime, commands, world, tick, said, warnings, load, unload, inside, find, call, target, reload: async (id = "door") => { await unload(id); await load(id); } };
}
const x = (actor: Actor) => actor.transform.position.x;

describe("Persistent State of a streamed Scene", () => {
  it("is off unless turned on: a reload is fresh, and its actors have other ids", async () => {
    const game = await play({ doors: [door("door", "room", false)] });
    try {
      await game.load();
      const ids = game.inside().map((actor) => actor.guid);
      expect(game.said()).toEqual(["Chest begins with 5 false", "Rat begins false", "Room begins false", "Watch loaded false"]);
      game.find("Chest").setVariable("$gold", 40);
      game.find("crate").transform.position.x = 50;
      game.world.destroyActor(game.find("lamp").guid);
      await game.tick();
      await game.reload();
expect(game.said()).toEqual(["Chest destroyed", "Rat destroyed", "Chest begins with 5 false", "Rat begins false", "Room begins false", "Watch loaded false"]);
      expect([game.find("Chest").getVariable("$gold"), x(game.find("crate")), Boolean(game.find("lamp"))]).toEqual([100, 2, true]);
      expect(game.inside().map((actor) => actor.guid).filter((id) => ids.includes(id))).toEqual([]);
      expect(game.runtime.streamStates.bytes).toBe(0);
    } finally { game.runtime.stop(); }
  });

  it("keeps places, variables, settings, what is gone and what was spawned, after one reload and after two", async () => {
    const game = await play();
    try {
      await game.load();
      const crate = game.find("crate"), chest = game.find("Chest"), rat = game.find("Rat"), ids = game.inside().map((actor) => actor.guid).filter((id) => id !== game.find("lamp").guid).sort();
      crate.transform = { position: { x: 7, y: 8, z: 9 }, rotation: { x: 0, y: 1, z: 0, w: 0 }, scale: { x: 2, y: 2, z: 2 } };
      chest.setVariable("$gold", 40);
      chest.setVariable("$friend", rat);
      chest.setVariable("$player", game.world.findActor("player")!);
      rat.setVariable("$age", 3);
      rat.transform.position.x = 30;
      crate.components[1]!.setVariable("visible", false);
      crate.components[0]!.transform.position.y = 4;
      crate.tickEnabled = false;
      game.runtime.streams.sceneFor(crate)!.setVariable("$visits", 2);
      game.runtime.getWorld().destroyActor(game.find("lamp").guid);
      const barrel = game.find("barrel");
      barrel.components.splice(1, 1)[0]!.destroyed = true;
      await game.tick();
      for (let round = 0; round < 2; round++) {
        await game.reload();
        const now = { crate: game.find("crate"), chest: game.find("Chest"), rat: game.find("Rat"), barrel: game.find("barrel") };
        expect(now.crate).not.toBe(crate);
        expect(now.crate.transform).toEqual({ position: { x: 7, y: 8, z: 9 }, rotation: { x: 0, y: 1, z: 0, w: 0 }, scale: { x: 2, y: 2, z: 2 } });
        expect([now.chest.getVariable("$gold"), now.chest.getVariable("$friend"), now.chest.getVariable("$player")]).toEqual([40, now.rat, game.world.findActor("player")]);
        expect([now.rat.getVariable("$age"), x(now.rat), now.rat.components.length]).toEqual([3, 30, 1]);
        expect([now.crate.components[1]!.getVariable("visible"), now.crate.components[0]!.transform.position.y, now.crate.tickEnabled]).toEqual([false, 4, false]);
        expect([now.barrel.getVariable("parentId"), now.barrel.components.length, game.find("lamp")]).toEqual([now.crate.guid, 1, undefined]);
        expect(game.runtime.streams.sceneFor(now.crate)!.getVariable("$visits")).toBe(2);
        // One Rat: the one that Begin Play spawned anew is gone. The same ids after every load.
        expect(game.inside().map((actor) => actor.guid).sort()).toEqual(ids);
      }
      expect(game.warnings()).toEqual([]);
    } finally { game.runtime.stop(); }
  });

  it("runs Begin Play with the kept state, puts it back, runs Event On State Restored, and then Event On Streamed Scene Loaded", async () => {
    const late = script("Late", { onBeginPlay: `await ctx.delay(0.02); ${tells("Late", "later")}` });
    const game = await play({ scenes: { room: room(at("chest", 1, { classId: "Chest" }), at("late", 2, { classId: "Late" })) }, scripts: [CHEST, RAT, PLAYER, ROOM_SCRIPT, WATCH, late] });
    try {
      await game.load();
      await game.tick(4);
      expect(game.said()).toEqual(["Chest begins with 5 false", "Rat begins false", "Room begins false", "Watch loaded false", "Late later false"]);
      game.find("Chest").setVariable("$gold", 40);
      await game.unload();
      expect(game.said().sort()).toEqual(["Chest destroyed", "Rat destroyed"]);
      await game.load();
      await game.tick(4);
      // The Rat of the new Begin Play is taken out without its Event On Actor Destroyed.
      expect(game.said()).toEqual(["Chest begins with 40 true", "Rat begins false", "Rat begins true", "Room begins true", "Chest restored true", "Room restored true", "Watch loaded false", "Late later false"]);
    } finally { game.runtime.stop(); }
  });

  it("works for the blocking nodes and for two doors to the same Scene, each with a state of its own", async () => {
    const game = await play({ doors: [door("left"), door("right", "room", true, 100)] });
    try {
      for (const [id, gold] of [["left", 1], ["right", 2]] as const) {
        await game.runtime.loadSceneStream(game.target(id), true);
        await game.tick();
        game.find("Chest", id).setVariable("$gold", gold);
        await game.runtime.unloadSceneStream(game.target(id), true);
      }
      for (const id of ["left", "right"]) await game.runtime.loadSceneStream(game.target(id), true);
      await game.tick();
      expect(["left", "right"].map((id) => game.find("Chest", id).getVariable("$gold"))).toEqual([1, 2]);
    } finally { game.runtime.stop(); }
  });

  it("keeps a Scene inside a kept one, and not inside one that is not", async () => {
    for (const outer of [true, false]) {
      const game = await play({ doors: [door("door", "hall", outer)], scenes: { hall: room(door("inner")), room: ROOM() } });
      try {
        const inner = () => game.inside().find((actor) => actor.classId === "SceneStreamingActor")!.guid;
        await game.load();
        await game.load(inner());
        game.find("Chest", inner()).setVariable("$gold", 40);
        await game.reload();
        await game.load(inner());
        expect(game.find("Chest", inner()).getVariable("$gold")).toBe(outer ? 40 : 100);
      } finally { game.runtime.stop(); }
    }
  });

  it("places an actor that stands outside its Scene from the Scene Streaming actor, which may have moved", async () => {
    const game = await play();
    try {
      await game.load();
      const crate = game.find("crate"), barrel = game.find("barrel");
      crate.setVariable("parentId", null);
      crate.transform.position.x = 60;
      barrel.setVariable("parentId", "player");
      barrel.transform.position.x = 5;
      await game.unload();
      game.target().transform.position.x = 110;
      await game.load();
      expect([x(game.find("crate")), game.find("crate").getVariable("parentId") ?? null]).toEqual([160, null]);
      expect([x(game.find("barrel")), game.find("barrel").getVariable("parentId")]).toEqual([5, "player"]);
    } finally { game.runtime.stop(); }
  });

  it("brings a falling body back where it was, at rest", async () => {
    const body = at("crate", 2, { components: [createMeshComponent("mesh", "box"), { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 5, y: 5, z: 5 } } } }] as never });
    const game = await play({ scenes: { room: room(body) } });
    try {
      await game.load();
      await game.tick(40);
      const fell = game.find("crate").transform.position.y;
      expect(fell).toBeLessThan(-20);
      await game.unload();
      await game.runtime.loadSceneStream(game.target());
      const back = game.find("crate").transform.position.y;
      expect(Math.abs(back - fell)).toBeLessThan(25);
      await game.tick(1);
      // From rest, and not with the speed it had: about a fifth of a unit in the first step.
      expect(game.find("crate").transform.position.y - back).toBeGreaterThan(-3);
    } finally { game.runtime.stop(); }
  });

  it("waits with all of it while the host holds the game", async () => {
    const game = await play();
    try {
      await game.load();
      game.find("Chest").setVariable("$gold", 40);
      await game.unload();
      game.said();
      const pause = (paused: boolean, requestId: number) => game.runtime.requestSessionBoundary({ sessionGeneration: 1, requestId, action: { kind: "pause", reason: "user", paused } });
      await pause(true, 1);
      await game.runtime.loadSceneStream(game.target());
      expect(game.said()).toEqual([]);
      // Unloaded before it began play: what was kept stays as it is.
      await game.runtime.unloadSceneStream(game.target());
      await game.runtime.loadSceneStream(game.target());
      await pause(false, 2);
      await game.tick();
      expect(game.said()).toEqual(["Chest begins with 40 true", "Rat begins false", "Rat begins true", "Room begins true", "Chest restored true", "Room restored true", "Watch loaded false"]);
      expect(game.find("Chest").getVariable("$gold")).toBe(40);
    } finally { game.runtime.stop(); }
  });

  it("forgets it with Clear Persistent State, the setting off, New Game, Change Scene, another Target Scene and a door that goes", async () => {
    type Game = Awaited<ReturnType<typeof play>>;
    const component = (game: Game) => game.target().components[0]!;
    const ways: Array<[string, (game: Game) => Promise<unknown> | void]> = [
      ["Clear Persistent State", (game) => game.runtime.streams.clearPersistentState(game.target())],
      ["the setting off", async (game) => { component(game).setVariable("persistentState", false); await game.tick(); component(game).setVariable("persistentState", true); }],
      ["New Game", async (game) => { expect(await game.runtime.configureSaveGame({ projectId: "p", definition: { id: "d", schemaVersion: 1, fields: [] }, storage: { read: async () => null, write: async () => {}, remove: async () => {}, list: async () => [], withLock: async (_key, run) => run() } }).newGame()).toMatchObject({ ok: true }); }],
      ["Change Scene", async (game) => { await game.runtime.changeSceneAsync("main"); await game.tick(); }],
      ["a door that goes", async (game) => { game.world.destroyActor("door"); await game.tick(); }],
    ];
    for (const [name, forget] of ways) {
      const game = await play();
      try {
        await game.load();
        game.find("Chest").setVariable("$gold", 40);
        await game.unload();
        expect(game.runtime.streamStates.bytes, name).toBeGreaterThan(100);
        await forget(game);
        expect(game.runtime.streamStates.bytes, name).toBe(0);
        if (!game.target()) continue;
        await game.load();
        expect(game.find("Chest").getVariable("$gold"), name).toBe(100);
      } finally { game.runtime.stop(); }
    }
    const game = await play({ scenes: { room: ROOM(), other: ROOM() } });
    try {
      await game.load();
      game.find("Chest").setVariable("$gold", 40);
      await game.unload();
      component(game).setVariable("sceneGuid", "other");
      await game.load();
      expect(game.find("Chest").getVariable("$gold")).toBe(100);
      await game.unload();
      component(game).setVariable("sceneGuid", "room");
      await game.load();
      expect(game.find("Chest").getVariable("$gold")).toBe(40);
    } finally { game.runtime.stop(); }
  });

  it("keeps nothing of a Scene in which nothing happened, and only what did otherwise", async () => {
    const quiet = script("Quiet", { onBeginPlay: "" }, { variables: [variable("m-n", "n"), variable("m-list", "list", "int", [1, 2], { container: "array" })] } as never);
    const crates = Array.from({ length: 40 }, (_, index) => at(`crate-${index}`, index, { classId: "Quiet", variables: { "m-n": index } }));
    const game = await play({ scenes: { room: room(...crates, at("lid", 1, { parentId: "crate-3" })) }, scripts: [quiet, PLAYER] });
    try {
      await game.load();
      await game.unload();
      const nothing = game.runtime.streamStates.bytes;
      expect(nothing).toBeLessThan(100);
      await game.load();
      game.find("crate-7").transform.position.x = 70;
      (game.find("crate-8").getVariable("$list") as number[]).push(3);
      await game.unload();
      expect(game.runtime.streamStates.bytes - nothing).toBeLessThan(800);
      await game.load();
      expect([x(game.find("crate-7")), game.find("crate-7").getVariable("$n"), game.find("crate-8").getVariable("$list"), game.find("crate-9").getVariable("$list"), x(game.find("crate-9"))]).toEqual([70, 7, [1, 2, 3], [1, 2], 9]);
    } finally { game.runtime.stop(); }
  });

  /** A game whose unloads wait in front of each step while `hold` is set, as on a slow device; `go` lets all of them run on. */
  async function slow(options: Parameters<typeof play>[0]) {
    const waiting: Array<() => void> = [], state = { hold: false };
    const game = await play({ ...options, options: { cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: () => state.hold ? new Promise<void>((next) => { waiting.push(next); }) : Promise.resolve() } } });
    return { ...game, hold: () => { state.hold = true; }, next: async () => { await vi.waitFor(() => expect(waiting).toHaveLength(1)); waiting.pop()!(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); },
      go: async (unloading: Promise<unknown>) => { await vi.waitFor(() => expect(waiting).toHaveLength(1)); state.hold = false; waiting.pop()!(); await unloading; } };
  }
  const QUIET = script("Quiet", { onBeginPlay: "", onDestroyed: say(`"gone"`) }, { variables: [variable("m-list", "list", "int", [1], { container: "array" }), variable("m-friend", "friend", "object", null, { typeClassId: "Actor" })] } as never);

  it("keeps a Scene as it was when Unload Scene ran, however long it takes to write it down", async () => {
    const crates = Array.from({ length: 6 }, (_, index) => at(`crate-${index}`, index, { classId: "Quiet" }));
    for (const steps of [0, 1, 4]) {
      const game = await slow({ scenes: { room: room(...crates) }, scripts: [QUIET, PLAYER] });
      try {
        await game.load();
        const [first, second, third, , fifth] = crates.map(({ id }) => game.find(id));
        fifth!.setVariable("$friend", second!);
        first!.transform.position.x = 40;
        game.hold();
        const unloading = game.runtime.unloadSceneStream(game.target());
        for (let step = 0; step < steps; step++) await game.next();
        // Scripts of the main Scene go on. What they do to the Scene now is not kept, on no device.
        expect(game.runtime.getSceneState(game.target())).toBe("Unloading");
        first!.transform.position.x = 50;
        (first!.getVariable("$list") as number[]).push(2);
        third!.components[0]!.setVariable("visible", false);
        fifth!.transform.position.x = 60;
        game.world.destroyActor(second!.guid);
        await game.tick();
        await game.go(unloading);
        await game.load();
        expect(game.inside().map((actor) => [actor.getVariable("name"), x(actor)]), `after ${steps} steps`).toEqual([["crate-0", 40], ["crate-1", 1], ["crate-2", 2], ["crate-3", 3], ["crate-4", 4], ["crate-5", 5]]);
        expect([game.find("crate-0").getVariable("$list"), game.find("crate-2").components[0]!.getVariable("visible") !== false, game.find("crate-4").getVariable("$friend")]).toEqual([[1], true, game.find("crate-1")]);
      } finally { game.runtime.stop(); }
    }
  });

  it("keeps a Scene inside the unloading one as it was at the same moment", async () => {
    const game = await slow({ scenes: { room: room(at("crate", 2, { classId: "Quiet" }), at("box", 3, { classId: "Quiet" }), door("hatch", "cellar")), cellar: room(at("barrel", 3, { classId: "Quiet" }), at("jar", 4, { classId: "Quiet" })) }, scripts: [QUIET, PLAYER] });
    try {
      await game.load();
      const hatch = game.inside().find(({ classId }) => classId === "SceneStreamingActor")!.guid;
      await game.load(hatch);
      game.find("jar", hatch).transform.position.x = 44;
      const jar = game.find("jar", hatch), crate = game.find("crate");
      game.hold();
      const unloading = game.runtime.unloadSceneStream(game.target());
      await game.next();
      jar.transform.position.x = 55;
      crate.transform.position.x = 55;
      await game.go(unloading);
      await game.load();
      await game.load(hatch);
      expect([x(game.find("jar", hatch)), x(game.find("crate"))]).toEqual([44, 2]);
    } finally { game.runtime.stop(); }
  });

  it.each([0, 1, 2])("keeps a Scene that is already unloading as the one around it begins to, whichever is written down first (%i steps ahead)", async (ahead) => {
    // Each unload waits in front of its steps by itself, so the small outer Scene can be done long before the inner one.
    const waiting: Array<{ signal: AbortSignal; next: () => void }> = [];
    let hold = false;
    const game = await play({ scenes: { room: room(at("crate", 2, { classId: "Quiet" }), door("hatch", "cellar")), cellar: room(...Array.from({ length: 5 }, (_, index) => at(`jar-${index}`, index, { classId: "Quiet" }))) }, scripts: [QUIET, PLAYER],
      options: { cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: (signal) => hold ? new Promise<void>((next) => { waiting.push({ signal, next }); }) : Promise.resolve() } } });
    try {
      await game.load();
      const hatch = game.inside().find(({ classId }) => classId === "SceneStreamingActor")!.guid;
      await game.load(hatch);
      game.find("jar-4", hatch).transform.position.x = 44;
      game.find("crate").transform.position.x = 20;
      hold = true;
      const inner = game.runtime.unloadSceneStream(game.target(hatch));
      for (let step = 0; step < ahead; step++) { await vi.waitFor(() => expect(waiting).toHaveLength(1)); waiting.pop()!.next(); }
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      const { signal } = waiting[0]!;
      // What a script does to it now is later than its own unload, so that does not count.
      game.find("jar-4", hatch).transform.position.x = 55;
      const outer = game.runtime.unloadSceneStream(game.target());
      let done = false;
      void outer.then(() => { done = true; });
      await vi.waitFor(() => {
        const mine = waiting.findIndex((entry) => entry.signal !== signal);
        if (mine >= 0) waiting.splice(mine, 1)[0]!.next();
        expect(done).toBe(true);
      }, { interval: 1 });
      hold = false;
      waiting.splice(0).forEach(({ next }) => next());
      await inner.catch(() => {});
      await game.load();
      await game.load(hatch);
      expect([x(game.find("crate")), x(game.find("jar-4", hatch))]).toEqual([20, 44]);
    } finally { game.runtime.stop(); }
  });

  it.each(["Clear Persistent State", "Clear Persistent State of the Scene inside", "New Game", "the setting turned off"])("does not keep what is still being written down when %s comes", async (what) => {
    const game = await slow({ scenes: { room: room(at("crate", 2, { classId: "Quiet" }), door("hatch", "cellar")), cellar: room(at("barrel", 3, { classId: "Quiet" })) }, scripts: [QUIET, PLAYER] });
    try {
      await game.load();
      const hatch = game.inside().find(({ classId }) => classId === "SceneStreamingActor")!;
      await game.load(hatch.guid);
      game.find("crate").transform.position.x = 20;
      game.find("barrel", hatch.guid).transform.position.x = 30;
      game.hold();
      const unloading = game.runtime.unloadSceneStream(game.target());
      await game.next();
      if (what === "New Game") game.runtime.streams.clearStates();
      else if (what === "the setting turned off") game.target().components[0]!.setVariable("persistentState", false);
      else game.runtime.streams.clearPersistentState(what.endsWith("inside") ? hatch : game.target());
      await game.go(unloading);
      if (what === "the setting turned off") {
        await game.tick();
        expect(game.runtime.streamStates.bytes).toBe(0);
        return;
      }
      await game.load();
      await game.load(hatch.guid);
      expect([x(game.find("crate")), x(game.find("barrel", hatch.guid))]).toEqual(what.endsWith("inside") ? [20, 3] : [2, 3]);
    } finally { game.runtime.stop(); }
  });

  it("puts back only what a Begin Play changed", async () => {
    const quiet = script("Quiet", { onBeginPlay: "" }), busy = script("Busy", { onBeginPlay: `self.getVariable("$list").push(9); self.components[0].setVariable("visible", false); find("Quiet").setVariable("$mark", 1);` }, { variables: [variable("m-list", "list", "int", [1], { container: "array" })] } as never);
    const marked = { ...quiet, variables: [variable("m-mark", "mark")] } as never as CompiledScript;
    const game = await play({ scenes: { room: room(at("busy", 1, { classId: "Busy" }), at("quiet", 2, { classId: "Quiet" }), at("still", 3), at("there", 4)) }, scripts: [marked, busy, PLAYER] });
    try {
      await game.load();
      game.find("quiet").setVariable("$mark", 0);
      (game.find("busy").getVariable("$list") as number[]).length = 1;
      game.find("busy").components[0]!.setVariable("visible", true);
      game.find("still").transform.position.x = 30;
      await game.unload();
      const { boundaries } = game.runtime as unknown as { boundaries: { synchronizeRestored(...args: unknown[]): void } }, touched = vi.spyOn(boundaries, "synchronizeRestored");
      await game.load();
      expect(touched.mock.calls.map(([actors, changed, placed]) => [(actors as Actor[]).map((actor) => actor.getVariable("name")), (changed as Array<[unknown, string]>).map(([, name]) => name), (placed as Set<Actor>).size])).toEqual([[["busy", "quiet"], ["visible"], 0]]);
      expect([game.find("busy").getVariable("$list"), game.find("busy").components[0]!.getVariable("visible"), game.find("quiet").getVariable("$mark"), x(game.find("still"))]).toEqual([[1], true, 0, 30]);
    } finally { game.runtime.stop(); }
  });

  it("begins play on each actor as its Scene first loads, and as it comes back only where Begin Play on Load is on", async () => {
    const begins = (name: string) => ({ onBeginPlay: `${say(`"${name} begins with " + self.getVariable("$gold") + " " + ctx.isLoading()`)} self.setVariable("$gold", 100);`, onStateRestored: say(`"${name} restored"`), onTick: say(`"${name} ticks"`) });
    const gold = { variables: [variable("m-gold", "gold", "int", 5)] };
    const off = { beginPlayOnLoad: false } as CompiledScript["actorDefaults"];
    // Its component begins with it, or not at all. One in code turns the setting off itself.
    const part = script("Part", { onBeginPlay: say(`"Part begins"`) }, { parentClassId: "ActorComponent" });
    const withPart = at("still", 2, { classId: "Still" });
    withPart.components.push({ ...createMeshComponent("part", "box"), classId: "Part", properties: {} });
    const game = await play({ scenes: { room: room(at("busy", 1, { classId: "Busy" }), withPart) }, scripts: [script("Busy", begins("Busy"), gold as never), script("Still", begins("Still"), { ...gold, actorDefaults: off } as never), script("Made", begins("Made"), { ...gold, actorDefaults: off } as never), part, PLAYER] });
    try {
      const told = () => game.said().filter((line) => !line.endsWith("ticks"));
      await game.load();
      expect(told()).toEqual(["Busy begins with 5 false", "Part begins", "Still begins with 5 false"]);
      (game.runtime as unknown as { scriptHost: { services: { spawnActor(classId: string, transform: undefined, owner: Actor): unknown } } }).scriptHost.services.spawnActor("Made", undefined, game.find("busy"));
      await game.tick();
      expect(told()).toEqual(["Made begins with 5 false"]);
      for (const name of ["busy", "still", "Made"]) game.find(name).setVariable("$gold", 40);
      for (let visit = 0; visit < 2; visit++) {
        await game.reload();
        const lines = game.said();
        expect(lines.filter((line) => !line.endsWith("ticks"))).toEqual(["Busy begins with 40 true", "Busy restored", "Still restored", "Made restored"]);
        // It is in the game all the same.
        for (const name of ["Busy", "Still", "Made"]) expect(lines).toContain(`${name} ticks`);
        expect(["busy", "still", "Made"].map((name) => game.find(name).getVariable("$gold"))).toEqual([40, 40, 40]);
      }
      await game.unload();
      game.runtime.streams.clearPersistentState(game.target());
      game.said();
      await game.load();
      expect(told()).toEqual(["Busy begins with 5 false", "Part begins", "Still begins with 5 false"]);
    } finally { game.runtime.stop(); }
  });

  it("leaves out a component added in play and an object made in play, with one warning for the Scene", async () => {
    const keeper = script("Keeper", { onBeginPlay: `self.setVariable("$bag", ctx.createObject("Bag")); self.setVariable("$loose", 5);` }, { variables: [variable("m-bag", "bag", "object", null, { typeClassId: "Bag" }), variable("m-n", "n")] } as never);
    const bag = script("Bag", {}, { parentClassId: "Object" });
    const game = await play({ scenes: { room: room(at("keeper", 1, { classId: "Keeper" })) }, scripts: [keeper, bag, PLAYER] });
    try {
      await game.load();
      const actor = game.find("Keeper");
      actor.setVariable("$n", 7);
      (game.runtime as unknown as { scriptHost: { services: { addComponent(actor: Actor, classId: string, properties: object): unknown } } }).scriptHost.services.addComponent(actor, "MeshComponent", {});
      for (let round = 0; round < 2; round++) {
        await game.reload();
        const held = game.find("Keeper").getVariable("$bag") as { classId: string; destroyed: boolean } | null;
        // Begin Play made another one, which nothing kept stands against.
        expect([held?.classId, held?.destroyed]).toEqual(["Bag", false]);
        // The same for what a script left on the actor under a name that its Class does not have.
        expect(game.find("Keeper").getVariable("$loose")).toBe(5);
      }
      expect([game.find("Keeper").getVariable("$n"), game.find("Keeper").components.length]).toEqual([7, 2]);
      expect(game.warnings()).toEqual(["Persistent State of Room (Room) does not keep: keeper (Keeper)'s bag; MeshComponent of keeper (Keeper), which was added in play."]);
    } finally { game.runtime.stop(); }
  });

  it("keeps a Scene that Auto Load unloads as the player goes, and brings it back as the player returns", async () => {
    for (const persistentState of [true, false]) {
      const near = door("door", "room", persistentState, 0);
      Object.assign(near.components[0]!.properties, { autoLoad: true, boundsSize: [100, 100, 100], loadDistance: 200, unloadDistance: 300, unloadDelay: 0.1 });
      const player = createActor("walker", "walker", { components: [{ id: "camera", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] });
      const game = await play({ doors: [near, player] });
      try {
        const walk = async (to: number, state: string) => {
          game.world.findActor("walker")!.transform.position.x = to;
          await vi.waitFor(async () => { await game.tick(); expect(game.runtime.getSceneState(game.target())).toBe(state); });
        };
        await walk(0, "Loaded");
        game.find("Chest").setVariable("$gold", 40);
        await walk(5000, "Unloaded");
        expect(game.inside()).toEqual([]);
        await walk(0, "Loaded");
        await game.tick();
        expect(game.find("Chest").getVariable("$gold")).toBe(persistentState ? 40 : 100);
      } finally { game.runtime.stop(); }
    }
  });

  it("loads the Class of a spawned actor first, and says so when it cannot make the actor again", async () => {
    for (const success of [true, false]) {
      const game = await play({ scenes: { room: room(at("crate", 1)) }, options: { classAssetGuids: { Rat: "Rat.class", Player: "Player.class" } } });
      try {
        const answer = (from: number, result: boolean) => game.commands.slice(from).forEach((command) => { if (command.type === "assetPreload") game.runtime.notifyAssetPreloadResult({ preloadId: command.preloadId, success: result }); });
        await game.load();
        const rat = (game.runtime as unknown as { spawnScriptedActor(options: object): Actor }).spawnScriptedActor({ classId: "Rat", streamOwner: game.find("crate") });
        rat.setVariable("$age", 3);
        await game.unload();
        const from = game.commands.length, loading = game.runtime.loadSceneStream(game.target());
        await vi.waitFor(() => expect(game.commands.slice(from).some((command) => command.type === "assetPreload" && command.assetGuids.includes("Rat.class"))).toBe(true));
        expect(game.runtime.getSceneState(game.target())).toBe("Loading");
        answer(from, success);
        await loading;
        await game.tick();
        expect(game.find("Rat")?.getVariable("$age")).toBe(success ? 3 : undefined);
        expect(game.warnings()).toEqual(success ? [] : ["Persistent State of Room cannot make an actor of Class Rat again: its Class could not load."]);
      } finally { game.runtime.stop(); }
    }
  });

  it("does nothing with a late message of the load before", async () => {
    const game = await play({ options: { deferSceneModelsReady: true } });
    try {
      const realized = async (after: number) => {
        await vi.waitFor(() => expect(game.commands.slice(after).some((command) => command.type === "sceneStreamRealized")).toBe(true));
        return (game.commands.slice(after).find((command) => command.type === "sceneStreamRealized") as { streamLoadId: number }).streamLoadId;
      };
      game.runtime.notifySceneModelsReady("main", 1);
      await game.tick();
      void game.runtime.loadSceneStream(game.target()).catch(() => {});
      const first = await realized(0);
      await game.runtime.unloadSceneStream(game.target());
      const from = game.commands.length;
      void game.runtime.loadSceneStream(game.target()).catch(() => {});
      const second = await realized(from);
      game.runtime.notifySceneStreamReady("door", first);
      expect(game.runtime.getSceneState(game.target())).toBe("Loading");
      game.runtime.notifySceneStreamReady("door", second);
      expect(game.runtime.getSceneState(game.target())).toBe("Loaded");
    } finally { game.runtime.stop(); }
  });
});
