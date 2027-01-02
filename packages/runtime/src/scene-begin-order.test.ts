import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

/** Logs its Begin Play under its id, and `tick` runs in the Game Instance's Event Tick. */
const logs = (classId: string, parentClassId: string, tick = ""): CompiledScript => ({
  assetGuid: `${classId}-asset`, classId, parentClassId, anchors: [],
  entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, ...(tick ? [{ name: "tick", event: "onTick", isAsync: false }] : [])],
  source: `export function begin(ctx) { ctx.log("log", "Begin", ctx.self.guid); }${tick && `\nexport function tick(ctx) { ${tick} }`}`,
});

describe("Begin Play of a Scene", () => {
  it("runs on each actor's components and then the actor before the next actor's, at the start as after a script's Change Scene", async () => {
    const parts = (...ids: string[]) => ids.map((id) => ({ id, classId: "Part", properties: {} })) as SerializedComponent[];
    const scene = { ...createDefaultScene(), name: "Level", actors: [
      createActor("house", "House", { classId: "Thing", components: parts("door", "roof") }),
      createActor("lamp", "Lamp", { classId: "Thing", parentId: "house", components: parts("bulb") }),
      createActor("tree", "Tree", { classId: "Thing" }),
    ] };
    let begun: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level", sceneLibrary: { level: scene }, sceneGuidByKey: { level: "level" }, gameInstanceClass: "Game",
      onCommand: (command) => { if (command.type === "log" && command.category === "Begin") begun.push(command.message); },
    });
    await runtime.loadScripts([logs("Thing", "Actor"), logs("Part", "ActorComponent"),
      logs("Game", "GameInstance", `if (globalThis.__changeScene) { globalThis.__changeScene = false; ctx.changeScene("level"); }`)]);
    try {
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const order = ["door", "roof", "house", "bulb", "lamp", "tree"];
      expect(begun).toEqual(order);
      begun = [];
      (globalThis as { __changeScene?: boolean }).__changeScene = true;
      runtime.tick();
      runtime.tick();
      expect(begun).toEqual(order);
    } finally { runtime.stop(); }
  });
});
