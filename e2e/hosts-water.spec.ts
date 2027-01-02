import { expect, test, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultWaterDefinition, createMeshComponent, createSkyboxComponent } from "../packages/core/src/index";
import { createWaterMaterialDocument } from "../packages/shader-graph/src/index";
import { inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { component, put, shape, sun } from "./host-game-parts";
import { expectSameShown, showStages, STAGES } from "./host-pictures";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `52000000-0000-4000-8000-00000000000${index}`;
const SEA = guid(1), CUSTOM = guid(2), MATERIAL = guid(3), DIRECTOR = guid(4);

const DIRECT = `
await frozenAt(1.505);
say("time", ctx.getGameTimeSeconds().toFixed(4));
say("starts", JSON.stringify(ctx.getScalability().effective?.render?.quality?.water ?? null));
await stage("stopped");
for (const preset of ["low", "medium", "high"]) { await quality({ kind: "preset", preset }); await stage(preset); }
const camera = named("camera"), above = ctx.getActorWorldLocation(camera);
ctx.setActorWorldLocation(camera, { x: 0, y: -120, z: -900 });
await quality({ kind: "preset", preset: "medium" });
await stage("below");
ctx.setActorWorldLocation(camera, above);
const highest = () => Math.max(...Array.from({ length: 60 }, (_, index) => Math.abs(ctx.sampleWater({ x: index * 20 - 600, y: 0, z: 700 }).height))), calm = highest();
await quality({ kind: "preset", preset: "low" });
await quality({ kind: "patch", render: { water: { style: "storm" } } });
// The waves of another style rise over 2.4 seconds of the water's time.
await frozenAt(4.505);
await stage("stopped again");
await quality({ kind: "preset", preset: "medium" });
say("storm", highest() > 2 * calm ? "waves of its own" : "the waves before it: " + [calm, highest()]);
await stage("storm");
await quality({ kind: "reset" });
ctx.setTimeDilation(1);
const crate = named("crate");
let steps = 0;
globalThis.__step = () => { steps += 1; };
while (steps < 120) await ctx.delayOneTick();
const at = ctx.getActorWorldLocation(crate), water = ctx.sampleWater({ x: at.x, y: 0, z: at.z });
say("crate", "floats " + (Math.abs(at.y - water.height) < 60) + ", stays " + (Math.hypot(at.x, at.z + 4000) < 100));
say("dry", ctx.sampleWater({ x: -250, y: -50, z: 100 }).found + " in the hull, " + ctx.sampleWater({ x: 0, y: 500, z: 2400 }).found + " beside the lake");
say("stage", "done");`;

/**
 * Counts the grids of waves a page has drawn, which alone get mip levels for a stack of layers. Each level draws its waves
 * into another one, which is worked out over several frames in which the sea lies flat; and as time stands still it is drawn
 * once, so its foam does not hang on the frames a host drew before. Before the page is opened.
 */
const countWaveGrids = (page: Page) => page.addInitScript(() => {
  const counting = window as typeof window & { __waveGrids?: number }, context = WebGL2RenderingContext.prototype, grids = new WeakSet<WebGLTexture>(), build = context.generateMipmap;
  counting.__waveGrids = 0;
  context.generateMipmap = function (target) {
    const grid = target === this.TEXTURE_2D_ARRAY ? this.getParameter(this.TEXTURE_BINDING_2D_ARRAY) as WebGLTexture | null : null;
    if (grid && !grids.has(grid)) { grids.add(grid); counting.__waveGrids! += 1; }
    build.call(this, target);
  };
});

const game: TestGame = {
  classes: {
    Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", `${STAGES}${DIRECT}`) },
    Stepper: { guid: guid(5), graph: onEvent("flow.event.physicsTick", "globalThis.__step?.();") },
  },
  actors: [
    createActor("director", "Director", { classId: "Director" }), createActor("stepper", "Stepper", { classId: "Stepper" }),
    sun(),
    put("sky", [0, 0, 0], [createSkyboxComponent("sky-box")]),
    shape("bed", "box", [0, -420, 800], [30, 1, 40]),
    put("lake", [0, 0, 300], [component("lake-water", "WaterLakeComponent", { assetGuid: SEA, width: 2400, length: 2000, depth: 350 })]),
    put("river", [1700, 0, 300], [component("river-water", "WaterRiverComponent", { assetGuid: CUSTOM, width: 500, depth: 200, points: [[0, 0, -900], [150, 0, 0], [0, 0, 1200]] })]),
    put("puddle", [-1700, 20, 0], [component("puddle-water", "WaterPuddleComponent", { width: 500, length: 400 })]),
    shape("post", "box", [-50, 0, 500], [0.6, 4, 0.6]),
    put("hull", [-250, 0, 100], [component("hull-dry", "WaterRemovalVolumeComponent", { shape: "box", width: 250, height: 300, length: 250 })]),
    // In a pond behind the camera, out of every picture: how many physics steps it has made by then is the host's own, as physics starts when it has loaded.
    put("pond", [0, 0, -4000], [component("pond-water", "WaterLakeComponent", { assetGuid: SEA, width: 1000, length: 1000, depth: 300 })]),
    put("crate", [0, 40, -4000], [
      createMeshComponent("crate-mesh", "box"), component("crate-body", "RigidBodyComponent", { motionType: "dynamic", mass: 60 }),
      component("crate-shape", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 75, y: 75, z: 75 } } }), component("crate-float", "WaterBuoyancyComponent", { width: 150, length: 150, height: 150, waterActorId: null }),
    ], [0.6, 0.6, 0.6]),
  ],
  scene: (scene) => {
    scene.settings.environmentSource = "skybox";
    const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
    camera.name = "camera";
    camera.transform = { position: [0, 320, -1100], rotation: [0.14, 0, 0, 0.99], scale: [1, 1, 1] };
  },
  files: async (versions) => ({
    "assets/Sea.hasset": await encodeAssetDocument({ guid: SEA, type: "Water", name: "Sea", version: 1, payload: { ...createDefaultWaterDefinition(), surfaceFoam: 0.3 } }),
    "assets/Custom.hasset": await encodeAssetDocument({ guid: CUSTOM, type: "Water", name: "Custom", version: 1, payload: { ...createDefaultWaterDefinition(), materialGuid: MATERIAL } }, { dependencies: [MATERIAL] }),
    "assets/CustomWater.hasset": await encodeAssetDocument({ guid: MATERIAL, type: "Material", name: "CustomWater", version: versions.currentVersion("Material"), payload: createWaterMaterialDocument("CustomWater") as unknown as Record<string, unknown> }),
  }),
};

test("water looks and carries alike in Play, a Preview Build and both packages: at each level, in another style, from below, in a Custom Material and where a volume removes it", async ({ page }, info) => {
  test.setTimeout(600_000);
  await countWaveGrids(page);
  const found = await inEveryHost(page, game, (host) => showStages(host, ["stopped", "low", "medium", "high", "below", "stopped again", "storm"], {
    keys: ["time", "starts", "storm", "crate", "dry", "refused"], sizes: [[640, 360]], unseen: ["stopped", "stopped again"],
    made: () => host.canvas.evaluate(() => (window as typeof window & { __waveGrids?: number }).__waveGrids!),
  }));
  await expectSameShown(page, info, found);
  expect(new Set(Object.values(found.Play.pictures).map((picture) => picture.toString("base64"))).size).toBe(5);
  expect(found.Play.lines).toEqual(expect.arrayContaining(["storm: waves of its own", "crate: floats true, stays true", "dry: false in the hull, false beside the lake"]));
});
