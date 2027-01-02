import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { encodeGlbJsonBin } from "../packages/assets/src/importers/glb-parse";
import type { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { normalizeModelPayload } from "../packages/assets/src/model-payload";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform, isDynamicNavMeshFile, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, projectFiles } from "./four-hosts";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";

const MODEL = "5a7e0000-0000-4000-8000-0000000000e1", ROOM = "5a7e0000-0000-4000-8000-0000000000e2";

/** A Model that is one quad 20 m wide and faces up. */
function floorGlb(): Uint8Array {
  const bin = new Uint8Array(60);
  bin.set(new Uint8Array(new Float32Array([-10, 0, -10, -10, 0, 10, 10, 0, 10, 10, 0, -10]).buffer));
  bin.set(new Uint8Array(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer), 48);
  return encodeGlbJsonBin({
    asset: { version: "2.0" }, buffers: [{ byteLength: 60 }], bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-10, 0, -10], max: [10, 0, 10] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
  }, bin);
}

const floorModel = (versions: ReturnType<typeof createDefaultMigrationRegistry>) => encodeAssetDocument({ guid: MODEL, type: "Model", name: "Floor", version: versions.currentVersion("Model"), payload: {} }, {
  headerPayload: { ...normalizeModelPayload({}) }, extraChunks: [{ id: "source", kind: "geometry", mime: "model/gltf-binary", data: floorGlb() }],
});

/**
 * The guard asks for a way into a room that is not there yet, has it stream in, walks over the seam of the two Scenes
 * and says where it is every third of a second, and asks again once the room has gone.
 */
const GUARD = `
const from = { x: -600, y: 0, z: 300 }, to = { x: 1500, y: 0, z: -200 };
const room = ctx.getActorOfClass("SceneStreamingActor");
const built = async () => { do { for (let tick = 0; tick < 5; tick++) await ctx.delayOneTick(); } while (ctx.isNavigationBeingBuilt()); };
await built();
say("alone", ctx.isPathValid(from, to));
await ctx.loadSceneBlocking(room);
await built();
say("joined", ctx.isPathValid(from, to) + ", corners " + ctx.findPathTo(from, to).length);
// A frame that took long as the room came is one long step for the walk too: it sets out once frames are even.
for (let even = 0, waited = 0; even < 20 && waited < 300; waited++) { await ctx.delayOneTick(); even = ctx.getDeltaSeconds() < 0.025 ? even + 1 : 0; }
// This frame's step of the walk is still to come.
ctx.self.setVariable("from", ctx.getGameTimeSeconds() - ctx.getDeltaSeconds());
ctx.moveTo(ctx.self, to);
while (ctx.getGameTimeSeconds() - Number(ctx.self.getVariable("from")) < 7.2) await ctx.delayOneTick();
say("walk", ctx.self.getVariable("places"));
await ctx.unloadSceneBlocking(room);
await built();
say("left", ctx.isPathValid(from, to));`;

/** The files of a package that build a Dynamic NavMesh. */
const builders = (files: ReadonlyMap<string, Uint8Array>) => [...files.keys()].filter(isDynamicNavMeshFile);

/** Notes where the guard is at each third of a second of game time since it was sent, between the frames before and after. */
const NOTE = `
const from = ctx.self.getVariable("from");
if (typeof from === "number") {
  // The agents have not moved yet in this tick: it stands where the time before this frame left it.
  const at = ctx.getActorWorldLocation(ctx.self), time = ctx.getGameTimeSeconds() - ctx.getDeltaSeconds() - from, last = ctx.self.getVariable("last") ?? { x: at.x, z: at.z, time: 0 };
  let places = ctx.self.getVariable("places") ?? "";
  for (let third = Math.floor(last.time * 3) + 1; third <= time * 3 && third <= 20; third++) {
    const part = (third / 3 - last.time) / (time - last.time);
    places += (places ? ", " : "") + Math.round(last.x + (at.x - last.x) * part) + " " + Math.round(last.z + (at.z - last.z) * part);
  }
  ctx.self.setVariable("places", places);
  ctx.self.setVariable("last", { x: at.x, z: at.z, time });
}`;

function guard(): SerializedGraph {
  const begin = onEvent("flow.event.beginPlay", GUARD);
  return {
    nodes: [...begin.nodes, { id: "tick", type: "flow.event.tick", position: { x: 0, y: 400 }, data: {} },
      { id: "note", type: "debug.executeScript", position: { x: 300, y: 400 }, data: { async: false, body: NOTE } }],
    edges: [...begin.edges, { id: "tick-note", source: "tick", sourceHandle: "execOut", target: "note", targetHandle: "execIn" }],
  };
}

test("an agent walks over floors that no one baked, its Scene's and a streamed room's, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const transform = identitySerializedTransform();
  const floor = (id: string) => createActor(id, id, { components: [{ id: `${id}-mesh`, classId: "MeshComponent", properties: { assetGuid: MODEL }, parentId: null, transform }] });
  const found = await inEveryHost(page, {
    classes: { Guard: { guid: "5a7e0000-0000-4000-8000-0000000000e0", graph: guard() } },
    actors: [
      createActor("navmesh", "NavMesh", { components: [{ id: "navmesh-c", classId: "NavMeshComponent", properties: { type: "dynamic" }, parentId: null, transform }] }),
      floor("floor"),
      createActor("guard", "Guard One", { classId: "Guard", transform: { ...transform, position: [-600, 0, 300] },
        components: [{ id: "guard-nav", classId: "NavAgentComponent", properties: { maxSpeed: 400 }, parentId: null, transform }] }),
      createSceneStreamingActor("door", ROOM, "Room", { ...transform, position: [2000, 0, 0] }),
    ],
    files: async (versions) => {
      const room = createDefaultScene();
      room.settings.defaultCameraActorId = null;
      room.actors = [floor("room-floor")];
      return {
        "assets/Floor.model.hasset": await floorModel(versions),
        "assets/Room.scene.hasset": await encodeAssetDocument({ guid: ROOM, type: "Scene", name: "Room", version: versions.currentVersion("Scene"), payload: room as unknown as Record<string, unknown> }),
      };
    },
  }, async ({ said, files }) => {
    if (files) expect(builders(files)).toHaveLength(1);
    await expect(said("left")).toBeVisible({ timeout: 90_000 });
    return Promise.all(["alone", "joined", "walk", "left"].map((key) => said(key).innerText()));
  });
  const places = (walk: string) => walk.replace("walk: ", "").split(", ").map((place) => place.split(" ").map(Number) as [number, number]);
  const play = places(found.Play[2]!);
  expect([found.Play[0], found.Play[3]]).toEqual(["alone: false", "left: false"]);
  expect(found.Play[1]).toMatch(/^joined: true, corners [2-9]/);
  // Over the seam at 1,000 and on to where it was sent.
  expect(play).toHaveLength(20);
  expect(Math.hypot(play.at(-1)![0] - 1500, play.at(-1)![1] + 200)).toBeLessThan(80);
  for (const [name, answers] of Object.entries(found)) {
    // A longer frame speeds the guard up in longer steps, so the places agree to less than a frame's walk.
    const apart = places(answers[2]!).map(([x, z], index) => Math.hypot(x - play[index]![0], z - play[index]![1]));
    expect(Math.max(...apart), `${name} ${answers[2]}, Play ${found.Play[2]}`).toBeLessThan(10);
    answers[2] = "the same walk";
  }
  expectAlike(found);
});

test("a game without a Dynamic NavMesh ships nothing that builds one, and plays", async ({ page }) => {
  test.setTimeout(240_000);
  const transform = identitySerializedTransform();
  await inEveryHost(page, {
    classes: { Guard: { guid: "5a7e0000-0000-4000-8000-0000000000e0", graph: onEvent("flow.event.beginPlay", `for (let tick = 0; tick < 5; tick++) await ctx.delayOneTick();\nsay("built", ctx.isNavigationBeingBuilt());`) } },
    actors: [createActor("navmesh", "NavMesh", { components: [{ id: "navmesh-c", classId: "NavMeshComponent", properties: {}, parentId: null, transform }] }), createActor("guard", "Guard One", { classId: "Guard" })],
  }, async ({ said, files }) => {
    await expect(said("built")).toHaveText("built: false", { timeout: 60_000 });
    if (files) expect(builders(files)).toEqual([]);
  });
});

test("the Inspector offers Dynamic, which has nothing to bake and is drawn by Show Navmesh at once", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const transform = identitySerializedTransform();
  await openMinimalTestProject(page, await projectFiles({ classes: {}, actors: [
    createActor("floor", "Floor", { components: [{ id: "floor-mesh", classId: "MeshComponent", properties: { assetGuid: MODEL }, parentId: null, transform }] }),
    createActor("navmesh", "Level NavMesh", { components: [{ id: "navmesh-c", classId: "NavMeshComponent", properties: {}, parentId: null, transform }] }),
  ], files: async (versions) => ({ "assets/Floor.model.hasset": await floorModel(versions) }) }, false));
  await openMainScene(page);
  await page.getByTestId("outliner-tree").getByText("Level NavMesh", { exact: true }).click();
  const bake = page.getByRole("button", { name: "Bake NavMesh" }), type = page.locator('button[data-testid^="property-"][data-testid$="-type"]');
  await expect(bake).toBeVisible();
  await type.click();
  await page.getByRole("option", { name: "Dynamic", exact: true }).click();
  await expect(type).toHaveText(/^Dynamic(?! )/);
  await expect(bake).toHaveCount(0);
  const canvas = page.getByTestId("viewport-canvas");
  /** How much of the Viewport is the green of the navmesh. */
  const green = async () => {
    const shot = (await canvas.screenshot()).toString("base64");
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let at = 0; at < pixels.length; at += 4) if (pixels[at + 1]! > pixels[at]! + 15 && pixels[at + 1]! > pixels[at + 2]! + 15) count += 1;
      return count / (pixels.length / 4);
    }, shot);
  };
  expect(await green()).toBeLessThan(0.02);
  await page.getByTestId("viewport-view").click();
  await page.getByTestId("viewport-show-navmesh-toggle").click();
  await page.keyboard.press("Escape");
  await expect.poll(green, { timeout: 30_000 }).toBeGreaterThan(0.05).catch(async (error: unknown) => {
    await canvas.screenshot({ path: testInfo.outputPath("viewport.png") });
    throw error;
  });
});
