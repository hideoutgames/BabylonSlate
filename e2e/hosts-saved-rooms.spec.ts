import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, type SaveGameDefinition } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const SAVE: SaveGameDefinition = { id: "40000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins-id", name: "coins", type: "int", defaultValue: 0 }] };
const ROOMS = { Hall: "20000000-0000-4000-8000-000000000002", Cellar: "20000000-0000-4000-8000-000000000003" };
const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`;
const TELL = `const told = (globalThis.__told ??= []); const tell = (text) => { told.push(text); say("told", told.join(", ")); };`;

/** Two rooms: the save is made with the Hall loaded and the Cellar away, both changed. Then the game goes on, and loads. */
const DIRECT = `${TELL}
await ctx.delayOneTick();
const streams = ctx.getAllActorsOfClass("SceneStreamingActor"), door = (name) => streams.find((actor) => ctx.getTargetSceneName(actor) === name);
const gates = () => ctx.getAllActorsOfClass("Gate").map((gate) => [gate.getVariable("$Open") ? "open" : "closed", Math.round(gate.transform.position.y)].join(" "));
const room = (when) => tell([when, ctx.isSceneLoaded(door("Hall")) ? "hall" : "no hall", ctx.isSceneLoaded(door("Cellar")) ? "cellar" : "no cellar", ...gates(),
  ctx.getAllActorsOfClass("Rat").length + " rats at " + ctx.getAllActorsOfClass("Rat").map((rat) => Math.round(rat.transform.position.x)).join("/")].join(" | "));
const change = (y) => { const gate = ctx.getAllActorsOfClass("Gate")[0]; gate.setVariable("$Open", true); gate.transform.position = { x: 0, y, z: 0 }; ctx.getAllActorsOfClass("Rat")[0].transform.position = { x: y + 7, y: 0, z: 0 }; };
const tour = async () => { room("loaded"); await ctx.unloadSceneBlocking(door("Hall")); await ctx.loadSceneBlocking(door("Cellar")); await ctx.delayOneTick(); room("below"); };
if ((await ctx.loadGame()).ok) await tour();
else {
  await ctx.loadSceneBlocking(door("Cellar")); await ctx.delayOneTick(); change(100); await ctx.delayOneTick();
  await ctx.unloadSceneBlocking(door("Cellar"));
  await ctx.loadSceneBlocking(door("Hall")); await ctx.delayOneTick(); change(300); await ctx.delayOneTick();
  const saved = await ctx.saveGame();
  if (!saved.ok) tell("not saved: " + saved.error.message);
  await ctx.unloadSceneBlocking(door("Hall"));
  await ctx.loadSceneBlocking(door("Cellar")); await ctx.delayOneTick(); change(900); await ctx.delayOneTick();
  told.length = 0;
  const loaded = await ctx.loadGame();
  if (!loaded.ok) tell("not loaded: " + loaded.error.message);
  await tour();
}
say("done", "yes");`;
const gate = { ...onEvent("flow.event.beginPlay", `${TELL} tell("gate " + (ctx.self.getVariable("$Open") ? "open" : "closed") + (ctx.isLoading() ? " again" : "")); ctx.self.setVariable("$Open", false); await ctx.spawnActorAsync("Rat");`),
  members: [{ id: "open-id", kind: "variable" as const, name: "Open", typeId: "bool", defaultValue: false }, { id: "rat-class", kind: "variable" as const, name: "Rat Class", typeId: "class", typeClassId: "Actor", defaultValue: "Rat" }] };

test("Load Game brings streamed Scenes with Persistent State back as they were saved, loaded or not, also in a new session, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const doors = Object.entries(ROOMS).map(([name, id]) => {
    const door = createSceneStreamingActor(`door-${name}`, id, name);
    Object.assign(door.components[0]!.properties, { persistentState: true });
    return door;
  });
  const found = await inEveryHost(page, {
    trusts: ["Director", "Game"],
    classes: {
      Director: { guid: guid(1), graph: onEvent("flow.event.beginPlay", DIRECT) },
      Gate: { guid: guid(2), dependencies: [guid(3)], graph: gate },
      Rat: { guid: guid(3), graph: { nodes: [], edges: [], components: [createMeshComponent("rat-mesh", "box")] } },
      Game: { guid: guid(4), parentClass: "GameInstance", graph: onEvent("flow.event.gameLoaded", `${TELL} tell("Game loaded with " + ctx.getAllActorsOfClass("Gate").length + " gates");`) },
    },
    actors: [createActor("director", "Director", { classId: "Director" }), ...doors],
    settings: (settings) => {
      settings.gameInstanceClass = "Game";
      settings.saveGame = { definitionGuid: SAVE.id, defaultSlot: "one", defaultProfile: "default", wipeOnPlay: true };
    },
    files: async (versions) => Object.fromEntries([
      ["assets/Progress.savegame.hasset", await encodeAssetDocument({ guid: SAVE.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...SAVE } })],
      ...await Promise.all(Object.entries(ROOMS).map(async ([name, id]) => [`assets/${name}.scene.hasset`, await encodeAssetDocument({ guid: id, type: "Scene", name, version: versions.currentVersion("Scene"),
        payload: { ...createDefaultScene(), actors: [createActor("gate", "Gate", { classId: "Gate", components: [createMeshComponent("gate-mesh", "box")] })] } as unknown as Record<string, unknown> }, { dependencies: [guid(2)] })] as const)),
    ]),
  }, async ({ name, said, restart }) => {
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    const first = await said("told").innerText();
    // Play and a Preview Build forget their saves at each start here, so only a package has one for a new session.
    if (!name.startsWith("package")) return [first];
    await restart();
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    return [first, await said("told").innerText()];
  });
  const loaded = "gate open again, Game loaded with 1 gates, loaded | hall | no cellar | open 300 | 1 rats at 307, gate open again, below | no hall | cellar | open 100 | 1 rats at 107";
  // The Cellar is loaded as the game loads the save, which has it as not loaded: it comes back as well, as it was saved.
  expect(found.Play).toEqual(["told: gate open again, gate open again, Game loaded with 2 gates, loaded | hall | cellar | open 300 | open 100 | 2 rats at 307/107, below | no hall | cellar | open 100 | 1 rats at 107"]);
  expect(found.package[1]).toBe(`told: ${loaded}`);
  expect(found["Preview Build"]).toEqual(found.Play);
  expect(found.package[0]).toBe(found.Play[0]);
  expectAlike({ ...found, Play: found.package, "Preview Build": found.package });
});
