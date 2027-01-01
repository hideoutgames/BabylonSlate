import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const CAVE = "20000000-0000-4000-8000-000000000001";

/** Pauses a game at half speed and goes to the Cave, where an actor that does not tick on pause says how it finds the game. */
const LEAVE = `
ctx.setTimeDilation(0.5);
ctx.setGamePaused(true);
say("left", "paused " + ctx.isGamePaused());
ctx.changeScene("Cave");`;
const ARRIVE = `
say("arrived", "paused " + ctx.isGamePaused() + ", speed " + ctx.getTimeDilation());
for (let tick = 0; tick < 10; tick++) await ctx.delayOneTick();
say("runs", "ten ticks");`;

test("a paused game runs again in the next Scene, at the speed it had, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(240_000);
  const found = await inEveryHost(page, {
    classes: {
      Arriver: { guid: "30000000-0000-4000-8000-000000000002", graph: onEvent("flow.event.beginPlay", ARRIVE) },
      Leaver: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", LEAVE) },
    },
    trusts: ["Leaver"],
    // A package holds only the Scenes the game names: the far streamed one brings the Cave along.
    actors: [createActor("leaver", "Leaver", { classId: "Leaver" }), createSceneStreamingActor("door", CAVE, "Cave", { ...identitySerializedTransform(), position: [1_000_000, 0, 0] })],
    files: async (versions) => {
      const cave = createDefaultScene();
      cave.actors = [...cave.actors, createActor("arriver", "Arriver", { classId: "Arriver" })];
      return { "assets/Cave.scene.hasset": await encodeAssetDocument({ guid: CAVE, type: "Scene", name: "Cave", version: versions.currentVersion("Scene"), payload: cave as unknown as Record<string, unknown> }) };
    },
  }, async ({ said }) => {
    await expect(said("runs")).toBeVisible({ timeout: 60_000 });
    return [await said("left").innerText(), await said("arrived").innerText()];
  });
  expect(found.Play).toEqual(["left: paused true", "arrived: paused false, speed 0.5"]);
  expectAlike(found);
});
