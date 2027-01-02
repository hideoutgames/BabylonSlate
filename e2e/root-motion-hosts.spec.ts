import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createDefaultAnimGraph, createStateGraph, ANIM_POSE_OUTPUT_NODE_ID } from "../packages/anim-graph/src/index";
import { animationHeaderSummary, normalizeAnimationPayload } from "../packages/assets/src/animation-payload";
import { extractAnimationRootMotion } from "../packages/assets/src/animation-root-motion";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { importModel } from "../packages/assets/src/importers/model";
import { modelHeaderSummary, normalizeModelPayload } from "../packages/assets/src/model-payload";
import { createActor, identitySerializedTransform, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `57000000-0000-4000-8000-00000000000${index}`;
const RIG = guid(1), ADULT = guid(2), CHILD = guid(3), CLIPS = guid(4), FALL = guid(5), LATER = guid(6), FALLS = guid(7), WAITS = guid(8), TELLER = guid(9), ASKER = "57000000-0000-4000-8000-000000000010";
const RIG_FILES = "engine-content/kaykit-assets/Adventurers";

/** Says how far each of the three has fallen back, once all lie still. */
const TELL = `
say("asked", ctx.getAssetLoadState("${LATER}"));
const all = ["adult", "child", "asked"].map((name) => ctx.getAllActorsOfClass("Actor").find((actor) => actor.getVariable("name") === name));
const far = () => all.map((actor) => Math.round(ctx.getActorWorldLocation(actor).z * 100) / 100).join(" ");
for (let last = "", same = 0; same < 40 || last.includes(" 0"); ) { await ctx.delayOneTick(); const now = far(); same = now === last ? same + 1 : 0; last = now; }
say("fell", far());`;

/** Begin Play to Play Slot Animation, whose pin names the clip as a Soft reference: nothing loads it before. */
const ASK: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
    { id: "graph", type: "component.getNamed", position: { x: 0, y: 200 }, data: { componentClassId: "AnimationGraphComponent", implicitSelf: true } },
    { id: "play", type: "anim.actor.playSlotAnimation", position: { x: 300, y: 0 }, data: { "default:animation": LATER, "default:blendInTime": 0, "default:blendOutTime": 0 } },
  ],
  edges: [
    { id: "run", source: "begin", sourceHandle: "execOut", target: "play", targetHandle: "execIn" },
    { id: "on", source: "graph", sourceHandle: "out", target: "play", targetHandle: "target" },
  ],
};

const hero = (name: string, x: number, model: string, graph: string, classId = "Actor") => createActor(name, name, {
  classId, transform: { ...identitySerializedTransform(), position: [x, 0, 0] },
  components: [{ id: `${name}-mesh`, classId: "MeshComponent", properties: { assetGuid: model } }, { id: `${name}-anim`, classId: "AnimationGraphComponent", properties: { graphGuid: graph } }],
});

const game: TestGame = {
  // The Asker has no script of its own to trust.
  trusts: ["Teller"],
  classes: { Asker: { guid: ASKER, graph: ASK, dependencies: [LATER] }, Teller: { guid: TELLER, graph: onEvent("flow.event.beginPlay", TELL) } },
  actors: [createActor("teller", "Teller", { classId: "Teller" }), hero("adult", -150, ADULT, FALLS), hero("child", 0, CHILD, FALLS), hero("asked", 150, CHILD, WAITS, "Asker")],
  scene: (scene) => {
    const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
    camera.transform = { ...identitySerializedTransform(), position: [0, 120, -600] };
    scene.settings.environmentColor = [0.6, 0.6, 0.6];
  },
  files: async (versions) => {
    const files: Record<string, Uint8Array> = {};
    const [body, moves] = await Promise.all(["Rogue_Hooded.glb", "Rig_Medium_General.glb"].map(async (file) => new Uint8Array(await readFile(`${RIG_FILES}/${file}`))));
    const put = async (type: string, id: string, name: string, payload: object, options: Parameters<typeof encodeAssetDocument>[1] = {}) => {
      files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type, name, version: versions.currentVersion(type), payload: payload as Record<string, unknown> }, options);
    };
    // One file for the character at two sizes, and one of animations alone, as imported.
    for (const [id, name, bytes, importScale] of [[ADULT, "Adult", body!, 100], [CHILD, "Child", body!, 50], [CLIPS, "Clips", moves!, 100]] as const) {
      const imported = await importModel(bytes, { fileName: `${name}.glb`, existingGuids: new Set(), modelImportScale: importScale });
      const model = imported.find(({ type }) => type === "Model")!, stored = normalizeModelPayload(model.payload);
      const payload = { ...stored, skeletonGuid: RIG, materialSlots: stored.materialSlots.map((slot) => ({ ...slot, materialGuid: null })) };
      await put("Model", id, name, payload, { dependencies: [RIG], headerMeta: modelHeaderSummary(payload), extraChunks: model.chunks });
      if (id === ADULT) await put("Skeleton", RIG, "Rig", { ...imported.find(({ type }) => type === "Skeleton")!.payload, modelGuid: ADULT }, { dependencies: [ADULT] });
    }
    const rootMotion = extractAnimationRootMotion(moves!, "Death_A", "hips")!;
    const fall = normalizeAnimationPayload({ clipName: "Death_A", modelGuid: CLIPS, skeletonGuid: RIG, durationMs: rootMotion.track.durationMs, clipDurationMs: rootMotion.track.durationMs, rootMotion });
    for (const [id, name] of [[FALL, "Fall"], [LATER, "Later"]] as const) await put("Animation", id, name, fall, { dependencies: [CLIPS, RIG], headerMeta: animationHeaderSummary(fall) });
    const falls = { ...createDefaultAnimGraph(), skeletonGuid: RIG }, waits = { ...createDefaultAnimGraph(), skeletonGuid: RIG };
    falls.stateMachine.states[0]!.stateGraph = createStateGraph("3d", { assetGuid: FALL, clipName: "Death_A", durationMs: fall.durationMs, loop: false });
    const { nodes, edges } = waits.stateMachine.states[0]!.stateGraph, output = edges.find(({ target }) => target === ANIM_POSE_OUTPUT_NODE_ID)!;
    nodes.push({ id: "slot", type: "anim.pose.slot", position: { x: 0, y: 0 }, data: {} });
    edges.push({ ...output, id: "slot-in", target: "slot", targetHandle: "source" });
    Object.assign(output, { source: "slot", sourceHandle: "pose" });
    await put("AnimationGraph3D", FALLS, "Falls", falls, { dependencies: [FALL, RIG] });
    await put("AnimationGraph3D", WAITS, "Waits", waits, { dependencies: [RIG] });
    return files;
  },
};

test("a clip moves a character as far as its own Model is large, in Play, a Preview Build and both packages, also one that loads as it is asked for", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, game, async (host) => {
    await expect(host.said("fell")).toBeVisible({ timeout: 60_000 });
    let look = "";
    await expect.poll(async () => { const now = createHash("sha1").update(await host.canvas.screenshot({ style: "*:not(canvas):not(iframe):not(:has(canvas, iframe)) { visibility: hidden !important; }" })).digest("hex"), same = now === look; look = now; return same; }, { timeout: 30_000 }).toBe(true);
    return { asked: await host.said("asked").innerText(), fell: await host.said("fell").innerText(), look };
  });
  // The hips of Death_A fall back by 0.45 m in the file: by 45 cm for the Model at 100, by half of it for the one at 50.
  expect(found.Play).toMatchObject({ asked: "asked: Unloaded", fell: "fell: -44.96 -22.48 -22.48" });
  expectAlike(found);
});
