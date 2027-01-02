import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const CAVE = "20000000-0000-4000-8000-000000000001", ROOM = "20000000-0000-4000-8000-000000000002", CRATE = "30000000-0000-4000-8000-000000000003";

/** What the game says, in order, once each however long a load takes. */
const TELL = `const told = (globalThis.__told ??= []); const tell = (text) => { if (told.at(-1) !== text) told.push(text); say("told", told.join(", ")); };
const count = (id) => ctx.getAllActorsOfClass(id).length;`;
const START = `${TELL}
tell("start " + (globalThis.__visits = (globalThis.__visits ?? 0) + 1));
if (globalThis.__visits > 1) { tell("end"); return; }
// A Class that loads on demand.
tell("crate " + ctx.getAssetLoadState("${CRATE}"));
const handle = ctx.requestClassLoad("Crate");
tell("handle " + ctx.getAssetLoadHandleState(handle));
const loaded = await ctx.waitForAssetLoad(handle);
tell("crate loaded " + loaded.success + " " + ctx.getAssetLoadHandleState(handle));
await ctx.spawnActorAsync("Crate");
tell("crates " + count("Crate"));
const missing = await ctx.waitForAssetLoad(ctx.requestClassLoad("Nobody"));
tell("nobody " + missing.success);
// A level that streams in and out.
const door = ctx.getAllActorsOfClass("SceneStreamingActor").find((actor) => actor.getVariable("name") === "Room");
tell("room " + ctx.getSceneState(door));
ctx.loadSceneAsync(door);
while (!ctx.isSceneLoaded(door)) { tell("room " + ctx.getSceneState(door)); await ctx.delayOneTick(); }
tell("room " + ctx.getSceneState(door) + ", lamps " + count("Lamp") + ", progress " + ctx.getSceneLoadProgress(door));
await ctx.unloadSceneBlocking(door);
await ctx.delayOneTick();
tell("room " + ctx.getSceneState(door) + ", lamps " + count("Lamp"));
ctx.changeScene("Nowhere");
await ctx.delayOneTick();
tell("still here");
ctx.changeScene("Cave");`;
const CAVERN = `${TELL}
tell("cave, crates " + count("Crate") + ", progress " + ctx.getSceneLoadingProgress());
await ctx.delayOneTick();
ctx.changeScene("Main");`;

test("Classes load on demand, a level streams in and out, and the Scene changes and comes back alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const far = { ...identitySerializedTransform(), position: [1_000_000, 0, 0] as [number, number, number] };
  const found = await inEveryHost(page, {
    trusts: ["Starter"],
    classes: {
      Starter: { guid: "30000000-0000-4000-8000-000000000001", dependencies: [CRATE], graph: { ...onEvent("flow.event.beginPlay", START), members: [
        { id: "crate-class", kind: "variable", name: "Crate Class", typeId: "class", typeClassId: "Actor", defaultValue: "Crate", loading: "soft" }] } },
      Caver: { guid: "30000000-0000-4000-8000-000000000002", graph: onEvent("flow.event.beginPlay", CAVERN) },
      Crate: { guid: CRATE, graph: { nodes: [], edges: [] } },
      Lamp: { guid: "30000000-0000-4000-8000-000000000004", graph: { nodes: [], edges: [] } },
    },
    actors: [createActor("starter", "Starter", { classId: "Starter" }), createSceneStreamingActor("cave-door", CAVE, "Cave", far), createSceneStreamingActor("room-door", ROOM, "Room", far)],
    files: async (versions) => {
      const put = async (guid: string, name: string, classId: string) => encodeAssetDocument({ guid, type: "Scene", name, version: versions.currentVersion("Scene"),
        payload: { ...createDefaultScene(), actors: [createActor(classId.toLowerCase(), classId, { classId })] } as unknown as Record<string, unknown> });
      return { "assets/Cave.scene.hasset": await put(CAVE, "Cave", "Caver"), "assets/Room.scene.hasset": await put(ROOM, "Room", "Lamp") };
    },
  }, async ({ said }) => {
    await expect(said("told")).toHaveText(/, end$/, { timeout: 60_000 });
    return said("told").innerText();
  });
  expect(found.Play).toBe("told: " + ["start 1", "crate Unloaded", "handle Loading", "crate loaded true Loaded", "crates 1", "nobody false",
    "room Unloaded", "room Loading", "room Loaded, lamps 1, progress 1", "room Unloaded, lamps 0", "still here", "cave, crates 0, progress 1", "start 2", "end"].join(", "));
  expectAlike(found);
});
