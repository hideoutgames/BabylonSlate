import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneLayer, createDefaultSceneSettings, type SerializedActor, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { sceneAssetClassId, sceneLayerAssetClassId } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeVoices } from "./runtime-voices";
import type { CompiledScript } from "./script-host";

/** Change Scene stops a sound whose owner leaves with the Scene; one whose owner stays plays on. */
const scene = (name: string, actors: SerializedActor[] = [], sceneLayers: string[] = []): SerializedScene =>
  ({ name, viewportMode: "3d", settings: { ...createDefaultSceneSettings(), sceneLayers: sceneLayers.map((assetGuid) => ({ assetGuid, zOrder: 0, enabled: true })) }, folders: [], actors }) as SerializedScene;
/** A class that plays the sound of its own name as it begins. */
const plays = (classId: string, parentClassId: string, event = "onBeginPlay", extra = ""): CompiledScript => ({
  assetGuid: classId, classId, parentClassId, anchors: [], entryPoints: [{ name: event, event, isAsync: false }],
  source: `export function ${event}(ctx) { ctx.$setVariable("handle", ctx.playSound2D("${classId}", 1)); ${extra} }`,
});
const speaker = (id: string): SerializedComponent => ({ id: `${id}-speaker`, classId: "AudioComponent", properties: { audioAssetGuid: `${id}-component`, playOnStart: true } });

async function play() {
  const commands: CommandMessage[] = [], hud = createDefaultSceneLayer(), own = createDefaultSceneLayer();
  hud.actors = [createActor("badge", "Badge", { classId: "Badge", components: [speaker("badge")] })];
  own.actors = [createActor("title", "Title", { classId: "Title" })];
  const world = () => scene("Level", [
    createActor("engine", "Engine", { classId: "Engine", components: [speaker("engine"), { id: "part", classId: "Part", properties: {} }] as SerializedComponent[] }),
  ], ["own"]);
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.1, gameInstanceClass: "Game", playScene: world(), playSceneGuid: "level",
    sceneLibrary: { level: world(), empty: scene("Empty") }, sceneLayerLibrary: { hud, own }, onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([
    // What it makes and keeps, in a variable and in what that keeps, and one that it makes and lets go of.
    plays("Game", "GameInstance", "onInit", 'ctx.$setVariable("helper", ctx.createObject("Helper")); ctx.createObject("Loose");'), plays("Helper", "Object", "onInit", 'ctx.$setVariable("list", [ctx.createObject("Deputy")]);'),
    plays("Deputy", "Object", "onInit"), plays("Loose", "Object", "onInit"), plays("Crew", "Object", "onInit"), plays("Weather", "SceneSubsystem", "onInit"),
    { ...plays("LevelScript", "Scene"), classId: sceneAssetClassId("level") }, { ...plays("HudScript", "SceneLayer"), classId: sceneLayerAssetClassId("hud") }, { ...plays("OwnScript", "SceneLayer"), classId: sceneLayerAssetClassId("own") },
    plays("Radio", "GameSubsystem", "onInit"), plays("Engine", "Actor", "onBeginPlay", 'ctx.$setVariable("crew", ctx.createObject("Crew"));'), plays("Part", "ActorComponent"),
    plays("Badge", "SceneLayerActor"), plays("Title", "SceneLayerActor"),
  ]);
  runtime.start();
  await runtime.realizePlayWorld();
  runtime.createSceneLayer("hud");
  runtime.tick();
  /** The sounds started and not stopped since, by asset, with how many of each play. */
  const live = () => {
    const voices = new Map<string, string>(), counts = new Map<string, number>();
    for (const command of commands) {
      if (command.type === "playSound" && command.voiceId) voices.set(command.voiceId, command.assetGuid);
      else if (command.type === "stopSound") voices.delete(command.voiceId);
    }
    for (const name of voices.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts].map(([name, count]) => count > 1 ? `${name} x${count}` : name).sort();
  };
  return { runtime, commands, live };
}
const STAYS = ["Badge", "Deputy", "Game", "Helper", "HudScript", "Radio", "badge-component"], LEAVES = ["Crew", "Engine", "LevelScript", "OwnScript", "Part", "Title", "Weather", "engine-component"];

describe("sounds across Change Scene", () => {
  it("stops those whose owner leaves, and leaves those of the Game Instance, what it keeps, a Game Subsystem and a Scene Layer that stays playing", async () => {
    const { runtime, commands, live } = await play();
    try {
      expect(live()).toEqual([...STAYS, ...LEAVES, "Loose"].sort());
      runtime.executeConsoleCommand("changescene empty");
      // The new Scene has a Scene Subsystem of its own, which plays once more. Who still holds an object made with Create
      // Object is known at the end of the frame.
      expect(live()).toEqual([...STAYS, "Weather", "Crew", "Loose"].sort());
      // Each is stopped before the new Scene is the active one: what that plays is never among them.
      const active = commands.map((command) => command.type).lastIndexOf("activeScene");
      expect(commands.slice(active).filter((command) => command.type === "stopSound")).toEqual([]);
      runtime.tick();
      expect(live()).toEqual([...STAYS, "Weather"].sort());
      // Its Sound Handle still names it, so Is Sound Playing is true and Fade Out Sound fades it.
      const { Id } = runtime.getWorld().gameInstance!.getVariable("handle") as { Id: number };
      expect((runtime as unknown as { voices: RuntimeVoices }).voices.isLive(`script:${Id}`)).toBe(true);
    } finally { runtime.stop(); }
  });

  it("starts the sounds of a Scene that is loaded again, whose actors have the same ids, once more, and leaves the others alone", async () => {
    const { runtime, live } = await play();
    try {
      runtime.executeConsoleCommand("changescene level");
      expect(live()).toEqual([...STAYS, ...LEAVES.map((name) => name === "Crew" ? "Crew x2" : name), "Loose"].sort());
      runtime.tick();
      expect(live()).toEqual([...STAYS, ...LEAVES].sort());
    } finally { runtime.stop(); }
  });

  it("leaves the sound of an object that nothing holds any more playing while the Scene stays", async () => {
    const { runtime, live } = await play();
    try {
      runtime.executeConsoleCommand("gc");
      runtime.tick();
      expect(live()).toEqual([...STAYS, ...LEAVES, "Loose"].sort());
      // Gone by then, it leaves with the Scene.
      runtime.executeConsoleCommand("changescene empty");
      expect(live()).toEqual([...STAYS, "Weather", "Crew"].sort());
      runtime.tick();
      expect(live()).toEqual([...STAYS, "Weather"].sort());
      // What the Game Instance lets go of later keeps its sound too: no Scene changed.
      runtime.getWorld().gameInstance!.setVariable("helper", null);
      runtime.executeConsoleCommand("gc");
      runtime.tick();
      expect(live()).toEqual([...STAYS, "Weather"].sort());
    } finally { runtime.stop(); }
  });
});
