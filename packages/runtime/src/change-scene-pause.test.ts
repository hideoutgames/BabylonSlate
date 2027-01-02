import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSceneStreamingActor, type InputAssetDefinition, type SerializedScene } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import type { RuntimeSceneSource } from "./scene-source";
import type { CompiledScript } from "./script-host";

/** Change Scene ends the pause of Set Game Paused as the next Scene takes the place of the last one; the time dilation stays. */
const say = (ctx: string, text: string) => `${ctx}.print(${text}, "", 1, { x: 1, y: 1, z: 1, w: 1 });`;

/** A Class that prints whether the game is paused on Begin Play, then each Tick, and runs `begin` and `tick` as well. */
function teller(classId: string, { parent = "Actor", begin = "", tick = "", onPause = false } = {}): CompiledScript {
  const defaults = { tickOnPause: onPause };
  return {
    classId, parentClassId: parent, assetGuid: `${classId}.class`, anchors: [],
    source: `export function begin(ctx) { ${say("ctx", `"${classId} begins " + (ctx.isGamePaused() ? "paused" : "running")`)} ${begin} }
export function tick(ctx) { ${say("ctx", `"${classId} ticks"`)} ${tick} }`,
    entryPoints: [{ name: "begin", event: parent === "GameInstance" ? "onInit" : "onBeginPlay", isAsync: false }, { name: "tick", event: "onTick", isAsync: false }],
    ...(parent === "GameInstance" ? { gameInstanceDefaults: defaults } : { actorDefaults: defaults }),
  } as CompiledScript;
}

const scene = (name: string, ...classes: string[]): SerializedScene => ({ ...createDefaultScene(), name, actors: classes.map((classId) => createActor(classId.toLowerCase(), classId, { classId })) });

async function play(scripts: CompiledScript[], options: Partial<RuntimeDriverOptions> = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.1, playSceneGuid: "first", gameInstanceClass: "Game", playScene: scene("First", "Player", "Menu"),
    sceneLibrary: { next: scene("Next", "Runner", "Watcher") }, onCommand: (command) => commands.push(command), ...options,
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  let seen = 0;
  /** What was printed since the last call, each line once. */
  const said = () => [...new Set(commands.slice(seen, seen = commands.length).flatMap((command) => command.type === "print" ? [command.message] : []))].sort();
  const tick = async (count = 2) => { for (let i = 0; i < count; i++) { runtime.tick(); for (let turn = 0; turn < 20; turn++) await Promise.resolve(); } };
  await tick();
  said();
  return { runtime, commands, tick, said };
}

const CAST = [teller("Player"), teller("Menu", { onPause: true }), teller("Runner"), teller("Watcher", { onPause: true }), teller("Game", { parent: "GameInstance" })];

describe("Change Scene while the game is paused", () => {
  it("runs the next Scene: what ticks on pause and what was held alike, and the Game Instance too", async () => {
    const { runtime, commands, tick, said } = await play(CAST);
    try {
      runtime.setTimeDilation(0.5);
      runtime.setGamePaused(true);
      await tick();
      expect(said()).toEqual(["Menu ticks"]);
      const from = commands.length;
      await runtime.changeSceneAsync("next");
      await tick();
      expect(said()).toEqual(["Game ticks", "Runner begins running", "Runner ticks", "Watcher begins running", "Watcher ticks"]);
      expect(runtime.isGamePaused()).toBe(false);
      // The view's particles go on at the game's own speed: a time dilation stays over a Change Scene.
      expect(commands.slice(from).flatMap((command) => command.type === "setSimulationTimeScale" ? [command.scale] : [])).toEqual([0.5]);
    } finally { runtime.stop(); }
  });

  it("ends a pause that the Game Instance began before it changed the Scene", async () => {
    const leave = `globalThis.__ticks = (globalThis.__ticks ?? 0) + 1; if (globalThis.__ticks === 4) { ctx.setGamePaused(true); ctx.changeScene("next"); }`;
    Reflect.deleteProperty(globalThis, "__ticks");
    const { runtime, tick, said } = await play([...CAST.slice(0, 4), teller("Game", { parent: "GameInstance", tick: leave, onPause: true })]);
    try {
      await tick(6);
      expect(said()).toEqual(expect.arrayContaining(["Game ticks", "Runner begins running", "Runner ticks", "Watcher ticks"]));
    } finally { runtime.stop(); Reflect.deleteProperty(globalThis, "__ticks"); }
  });

  it("leaves a Scene paused that pauses the game on its own Begin Play", async () => {
    const { runtime, tick, said } = await play([...CAST.filter(({ classId }) => classId !== "Watcher"), teller("Watcher", { onPause: true, begin: "ctx.setGamePaused(true);" })]);
    try {
      runtime.setGamePaused(true);
      await tick();
      said();
      await runtime.changeSceneAsync("next");
      await tick(1);
      said();
      await tick();
      expect(said()).toEqual(["Watcher ticks"]);
    } finally { runtime.stop(); }
  });

  it("keeps the last Scene paused while the next one's files load, and when they do not come", async () => {
    let answer!: { arrive(source: RuntimeSceneSource): void; fail(error: Error): void };
    const { runtime, tick, said } = await play(CAST, { sceneLibrary: undefined, acquireScene: () => new Promise((arrive, fail) => { answer = { arrive, fail }; }) });
    try {
      runtime.setGamePaused(true);
      await tick();
      said();
      const lost = runtime.changeSceneAsync("next");
      await tick();
      expect(said()).toEqual(["Menu ticks"]);
      answer.fail(new Error("offline"));
      await expect(lost).rejects.toThrow("offline");
      await tick();
      expect(said()).toEqual(["Menu ticks"]);
      const found = runtime.changeSceneAsync("next");
      await tick();
      answer.arrive({ scene: scene("Next", "Runner", "Watcher"), release: () => {} });
      await found;
      await tick();
      expect(said()).toEqual(expect.arrayContaining(["Runner ticks", "Watcher ticks"]));
    } finally { runtime.stop(); }
  });

  it("runs a Scene Layer that stays over the change, and lets go of its sound and the Game Instance's that the pause held", async () => {
    const hud = { ...createDefaultSceneLayer(), actors: [createActor("clock", "Clock", { classId: "Clock" })] };
    const sings = (asset: string) => `ctx.playSound2D("${asset}");`;
    const { runtime, commands, tick, said } = await play([...CAST.slice(0, 4), teller("Game", { parent: "GameInstance", begin: sings("song") }), teller("Clock", { parent: "SceneLayerActor", begin: sings("chime") })], { sceneLayerLibrary: { hud } });
    try {
      runtime.createSceneLayer("hud");
      await tick();
      const voice = (asset: string) => commands.flatMap((command) => command.type === "playSound" && command.assetGuid === asset ? [command.voiceId] : [])[0];
      const held = (from: number) => commands.slice(from).flatMap((command) => command.type === "setVoicePaused" ? [[command.voiceId, command.paused]] : []).sort();
      let from = commands.length;
      runtime.setGamePaused(true);
      await tick();
      expect(held(from)).toEqual([[voice("song"), true], [voice("chime"), true]].sort());
      said();
      from = commands.length;
      await runtime.changeSceneAsync("next");
      await tick();
      // The same Clock goes on: it does not begin again.
      expect(said()).toEqual(["Clock ticks", "Game ticks", "Runner begins running", "Runner ticks", "Watcher begins running", "Watcher ticks"]);
      expect(held(from)).toEqual([[voice("song"), false], [voice("chime"), false]].sort());
      expect(commands.slice(from).filter((command) => command.type === "stopSound")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("leaves a game still that a time dilation of 0 froze, though the pause ends", async () => {
    const { runtime, commands, tick, said } = await play([...CAST.filter(({ classId }) => classId !== "Runner"), teller("Runner", { tick: `globalThis.__dt = ctx.getDeltaSeconds();` })]);
    try {
      runtime.setTimeDilation(0);
      runtime.setGamePaused(true);
      await tick();
      said();
      const from = commands.length;
      await runtime.changeSceneAsync("next");
      await tick();
      // Event Tick runs again, with no time in it.
      expect(said()).toEqual(expect.arrayContaining(["Runner begins running", "Runner ticks"]));
      expect((globalThis as { __dt?: number }).__dt).toBe(0);
      expect(commands.slice(from).flatMap((command) => command.type === "setSimulationTimeScale" ? [command.scale] : []).every((scale) => scale === 0)).toBe(true);
      runtime.setTimeDilation(1);
      await tick();
      expect((globalThis as { __dt?: number }).__dt).toBeCloseTo(0.1);
    } finally { runtime.stop(); Reflect.deleteProperty(globalThis, "__dt"); }
  });

  it("stays paused as a level streams in and out", async () => {
    const first = scene("First", "Player", "Menu");
    first.actors.push(createSceneStreamingActor("door", "next", "Next"));
    const { runtime, tick, said } = await play(CAST, { playScene: first });
    try {
      const door = runtime.getWorld().findActor("door")!;
      runtime.setGamePaused(true);
      await tick();
      said();
      await runtime.loadSceneStream(door);
      await tick();
      expect(said()).toEqual(["Menu ticks", "Runner begins paused", "Watcher begins paused", "Watcher ticks"]);
      await runtime.unloadSceneStream(door);
      await tick();
      said();
      await tick();
      expect(said()).toEqual(["Menu ticks"]);
      expect(runtime.isGamePaused()).toBe(true);
    } finally { runtime.stop(); }
  });

  it("hears an input held since before the pause only once it is pressed anew, as at any resume", async () => {
    const inputAssets = [{ guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [{ id: "space", device: "key", code: "Space" }] }] as unknown as InputAssetDefinition[];
    const reads = (classId: string) => say("ctx", `"${classId} " + (ctx.isInputActionHeld({ Name: "Jump", Asset: "jump" }) ? "holds" : "waits")`);
    const { runtime, tick, said } = await play([...CAST.slice(0, 2), teller("Runner", { tick: reads("Runner") }), teller("Watcher", { onPause: true }), teller("Game", { parent: "GameInstance", tick: reads("Game") })], { inputAssets });
    const space = (phase: "down" | "up") => runtime.pushInput([{ tick: 0, kind: "key", code: "Space", phase }] as RawInputEvent[]);
    try {
      space("down");
      await tick();
      expect(said()).toContain("Game holds");
      runtime.setGamePaused(true);
      await tick();
      said();
      await runtime.changeSceneAsync("next");
      await tick(3);
      const after = said();
      expect(after).toEqual(expect.arrayContaining(["Runner waits", "Game waits"]));
      expect(after.filter((line) => line.endsWith("holds"))).toEqual([]);
      space("up");
      await tick();
      space("down");
      await tick();
      expect(said()).toEqual(expect.arrayContaining(["Runner holds", "Game holds"]));
    } finally { runtime.stop(); }
  });
});
