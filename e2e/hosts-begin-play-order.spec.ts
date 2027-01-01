import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const CAVE = "20000000-0000-4000-8000-000000000001";
const component = { id: "head", classId: "Head", properties: {} };
const body = (id: string, parentId?: string) => createActor(id, id, { classId: "Body", parentId, components: [{ ...component, id: `${id}-head`, sourceId: "head" }] });

/** Adds a word to the order that the game shows as one line. */
const note = (word: string) => `(globalThis.__begun ??= []).push("${word}"); say("begun", globalThis.__begun.join(" "));`;
const MAKE = `
${note("| spawned")}
await ctx.spawnActorAsync("Body");
${note("| deferred")}
const made = await ctx.beginDeferredSpawnActorAsync("Body");
${note("prepared")}
ctx.finishDeferredSpawnActor(made);
${note("| streamed")}
await ctx.loadSceneBlocking(ctx.getAllActorsOfClass("SceneStreamingActor")[0]);
await ctx.delayOneTick();
${note("| changed")}
ctx.changeScene("Cave");`;

test("an actor's components begin play before it at the start, attached, spawned, streamed in and after Change Scene, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(240_000);
  const found = await inEveryHost(page, {
    classes: {
      Body: { guid: "30000000-0000-4000-8000-000000000001", graph: { ...onEvent("flow.event.beginPlay", note("body")), components: [component] } },
      Head: { guid: "30000000-0000-4000-8000-000000000002", parentClass: "ActorComponent", graph: onEvent("flow.event.beginPlay", note("head")) },
      Maker: { guid: "30000000-0000-4000-8000-000000000003", graph: onEvent("flow.event.beginPlay", MAKE) },
    },
    actors: [body("one"), body("child", "one"), createSceneStreamingActor("door", CAVE, "Cave", { ...identitySerializedTransform(), position: [1_000_000, 0, 0] }), createActor("maker", "Maker", { classId: "Maker" })],
    files: async (versions) => {
      const cave = createDefaultScene();
      cave.actors = [...cave.actors, body("late")];
      return { "assets/Cave.scene.hasset": await encodeAssetDocument({ guid: CAVE, type: "Scene", name: "Cave", version: versions.currentVersion("Scene"), payload: cave as unknown as Record<string, unknown> }) };
    },
  }, async ({ said }) => {
    await expect(said("begun")).toHaveText(/changed (head body|body head)$/, { timeout: 60_000 });
    return said("begun").innerText();
  });
  expect(found.Play).toBe("begun: head body head body | spawned head body | deferred prepared head body | streamed head body | changed head body");
  expectAlike(found);
});
