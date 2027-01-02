import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultScene, createSceneStreamingActor, type SerializedActor } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";
import { colorFiles, COLORS, cube, expectThrough, linkPortal, materialGuid, placed, portal, type ColorName } from "./portal-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const ROOM = "20000000-0000-4000-8000-000000000001";
const as = (classId: string, actor: SerializedActor): SerializedActor => ({ ...actor, classId });
const empty = (index: number) => ({ guid: `30000000-0000-4000-8000-00000000000${index}`, graph: { nodes: [], edges: [] } });

/** Only the view of the door asks for the room. */
const WATCH = `
const opening = (actor) => actor.components.find((component) => component.classId === "PortalComponent");
const door = opening(ctx.getActorOfClass("Door")), room = ctx.getActorOfClass("SceneStreamingActor");
while (!ctx.isSceneLoaded(room)) await ctx.delay(0.05);
await ctx.delay(0.2);
const inner = opening(ctx.getActorOfClass("Inner"));
say("links", [door.getVariable("linkTo") === inner, inner.getVariable("linkTo") === door]);`;

test("a link that the Inspector made into a streamed Scene brings that Scene by sight, leads into it and back, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const streaming = { ...createSceneStreamingActor("room", ROOM, "Room", placed([9000, 0, 0])), name: "Room Stream" };
  Object.assign(streaming.components[0]!.properties, { autoLoad: true, boundsSize: [1000, 1000, 2000], loadDistance: 100, unloadDistance: 100 });
  const found = await inEveryHost(page, {
    classes: { Watcher: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", WATCH) }, Door: empty(2), Inner: empty(3) },
    trusts: ["Watcher"],
    actors: [as("Door", portal("door", "Door", [0, 200, 0], [0, 0, 0], null)), streaming, as("Watcher", cube("watcher", "Watcher", [0, 200, 3000], [10, 10, 10], "Grey"))],
    scene: (scene) => { scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!.transform = placed([0, 200, -500]); },
    files: async (versions) => {
      const room = Object.assign(createDefaultScene(), { name: "Room", actors: [
        as("Inner", portal("inner", "Inner Door", [0, 200, 0], [0, 0, 0], null)), cube("red", "Red Wall", [0, 200, -700], [1200, 1200, 20], "Red"),
      ] });
      room.settings.defaultCameraActorId = null;
      return { ...Object.fromEntries(await colorFiles()), "assets/Room.scene.hasset": await encodeAssetDocument({
        guid: ROOM, type: "Scene", name: "Room", version: versions.currentVersion("Scene"), payload: room as unknown as Record<string, unknown>,
      }, { dependencies: [...Object.keys(COLORS).map((color) => materialGuid(color as ColorName)), empty(3).guid] }) };
    },
    author: (editor) => linkPortal(editor, "door", /^Room Stream: Inner Door/),
  }, async ({ name, canvas, said }) => {
    await expect(said("links")).toBeVisible({ timeout: 60_000 });
    await expectThrough(canvas, "Red", name);
    return said("links").innerText();
  });
  expect(found.Play).toBe("links: [true,true]");
  expectAlike(found);
});
