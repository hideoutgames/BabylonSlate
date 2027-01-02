import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { encodeGlbJsonBin } from "../packages/assets/src/importers/glb-parse";
import { normalizeModelPayload } from "../packages/assets/src/model-payload";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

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
ctx.moveTo(ctx.self, to);
while (Number(ctx.self.getVariable("steps") ?? 0) < 400) await ctx.delayOneTick();
say("walk", ctx.self.getVariable("places"));
await ctx.unloadSceneBlocking(room);
await built();
say("left", ctx.isPathValid(from, to));`;

/** Notes every 20th place from the first step on. Counted here, since several ticks can pass between two awaits when a frame catches up. */
const NOTE = `
const at = ctx.getActorWorldLocation(ctx.self), steps = Number(ctx.self.getVariable("steps") ?? 0);
if (steps > 0 || at.x > -599) {
  ctx.self.setVariable("steps", steps + 1);
  if (steps % 20 === 0 && steps < 400) ctx.self.setVariable("places", (steps ? ctx.self.getVariable("places") + ", " : "") + Math.round(at.x) + " " + Math.round(at.z));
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
        "assets/Floor.model.hasset": await encodeAssetDocument({ guid: MODEL, type: "Model", name: "Floor", version: versions.currentVersion("Model"), payload: {} }, {
          headerPayload: { ...normalizeModelPayload({}) }, extraChunks: [{ id: "source", kind: "geometry", mime: "model/gltf-binary", data: floorGlb() }],
        }),
        "assets/Room.scene.hasset": await encodeAssetDocument({ guid: ROOM, type: "Scene", name: "Room", version: versions.currentVersion("Scene"), payload: room as unknown as Record<string, unknown> }),
      };
    },
  }, async ({ said }) => {
    await expect(said("left")).toBeVisible({ timeout: 90_000 });
    return Promise.all(["alone", "joined", "walk", "left"].map((key) => said(key).innerText()));
  });
  const [alone, joined, walk, left] = found.Play;
  expect([alone, left]).toEqual(["alone: false", "left: false"]);
  expect(joined).toMatch(/^joined: true, corners [2-9]/);
  // Over the seam at 1,000 and on to where it was sent.
  const [x, z] = walk!.split(", ").at(-1)!.split(" ").map(Number);
  expect(Math.hypot(x! - 1500, z! + 200)).toBeLessThan(80);
  expectAlike(found);
});
