import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultSceneLayer, DEFAULT_RENDER_EFFECTS, type RenderEffectsSettings } from "../packages/core/src/index";
import { createDefaultMaterialInstanceDocument } from "../packages/shader-graph/src/index";
import { inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { component, graph, materialFile, put, shape, sun, textureFile } from "./host-game-parts";
import { expectSameShown, showStages, STAGES } from "./host-pictures";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `54000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`;
const TINT = guid(1), LINES = guid(2), FACES = guid(3), COLD = guid(4), BLOCKS = guid(5), METAL = guid(6), LAMP = guid(7), LUT = guid(8), HUD = guid(9), DIRECTOR = guid(10), GREEN = guid(11);
const SIZES = [[640, 360], [450, 350]] as const;
/** What these draw depends on the picture's size: blocks of the screen, and lower resolutions. */
const RESIZED = ["passes", "registered", "low", "fsr"];
const STAGE_NAMES = ["passes", "parameters", "registered", "taken off", "low", "fsr", "no effects", "cel"] as const;

const DIRECT = `
say("starts", JSON.stringify(ctx.getScalability().requested.render.effects));
await stage("passes");
const scene = ctx.getSceneReference(), entry = ctx.getPostProcessEntry(scene, "tint");
ctx.setMaterialVector3Parameter(entry, "Tint", { x: 0.3, y: 1, z: 0.4 });
say("entry", [entry !== null, ctx.getPostProcessEntry(scene, "nobody") === null].join());
await stage("parameters");
// As the nodes' pins do: nothing else of the game names this Material.
await ctx.waitForAssetLoad(ctx.requestAssetLoad(["${BLOCKS}"]));
ctx.registerScenePostProcess("${BLOCKS}");
ctx.registerSceneLayerPostProcess("${BLOCKS}");
await stage("registered");
ctx.unregisterScenePostProcess("${BLOCKS}");
ctx.unregisterSceneLayerPostProcess("${BLOCKS}");
await stage("taken off");
await quality({ kind: "preset", preset: "low", group: "postprocessing" });
await stage("low");
await quality({ kind: "reset" });
await quality({ kind: "patch", render: { effects: { upscaling: { enabled: true, renderScale: 0.5 } } } });
await stage("fsr");
await quality({ kind: "patch", render: { effects: { upscaling: { enabled: false }, bloom: { enabled: false }, vignette: { enabled: false }, ambientOcclusion: { enabled: false }, reflections: { enabled: false }, colorPipeline: { mode: "displaySpace" } } } });
await stage("no effects");
await quality({ kind: "patch", render: { mode: "cel" } });
await stage("cel");
say("stage", "done");`;

const effects: RenderEffectsSettings = {
  ...structuredClone(DEFAULT_RENDER_EFFECTS),
  colorPipeline: { mode: "sceneLinear" }, toneMapping: "aces", exposure: 1.2, contrast: 1.15, whiteBalance: { enabled: true, temperature: 5000, tint: 10 },
  vignette: { enabled: true, weight: 2, color: [0.1, 0, 0.2] }, bloom: { enabled: true, threshold: 1, weight: 0.4, kernel: 48, scale: 0.5 }, colorGrading: { enabled: true, lutTextureGuid: LUT },
  ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true, strength: 2 }, reflections: { ...DEFAULT_RENDER_EFFECTS.reflections, enabled: true },
};

const game: TestGame = {
  classes: { Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", `${STAGES}${DIRECT}`), dependencies: [BLOCKS] } },
  actors: [
    createActor("director", "Director", { classId: "Director" }), sun(),
    shape("floor", "ground", [0, 0, 0], [3, 1, 3], METAL), shape("ball", "sphere", [-150, 75, 60], [1, 1, 1]), shape("crate", "box", [130, 60, 120], [0.8, 0.8, 0.8], null, [0, 0.38, 0, 0.92]), shape("lamp", "sphere", [10, 130, 0], [0.3, 0.3, 0.3], LAMP),
  ],
  settings: (settings) => {
    settings.render = { ...settings.render, effects };
    settings.sceneLayerPostProcessStack = [{ id: "layers", materialGuid: GREEN, enabled: true }] as typeof settings.sceneLayerPostProcessStack;
  },
  scene: (scene) => {
    scene.settings.environmentColor = [0.35, 0.5, 0.7];
    scene.settings.sceneLayers = [{ assetGuid: HUD, zOrder: 0, enabled: true }];
    // In order: a tint, the depth as lines at a lower resolution where the level says so, one that is off, and an Instance that shows the normals on one side.
    scene.settings.postProcessStack = [
      { id: "tint", materialGuid: TINT, enabled: true, parameters: { Tint: { kind: "vec3", value: [1, 0.8, 0.6] } } }, { id: "lines", materialGuid: LINES, enabled: true, scalable: true },
      { id: "off", materialGuid: GREEN, enabled: false }, { id: "faces", materialGuid: COLD, enabled: true },
    ];
    const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
    camera.transform = { position: [0, 190, -480], rotation: [0.12, 0.02, 0, 0.99], scale: [1, 1, 1] };
  },
  files: async (versions) => {
    const post = (id: string, name: string, nodes: Parameters<typeof graph>[2], wires: string[]) => materialFile(versions, id, graph(name, () => {}, { scene: ["input.sceneColor"], ...nodes }, wires, "postProcess"));
    const layer = createDefaultSceneLayer();
    // A 2D Texture without a Texture draws its Tint.
    layer.actors = [{ ...put("bar", [-600, 380, 0], [component("bar-texture", "2DTextureComponent", { tint: [0.9, 0.4, 0.9, 1] })], [3, 1, 1]), classId: "SceneLayerActor" }];
    const instance = { ...createDefaultMaterialInstanceDocument("Cold"), parentGuid: FACES, domain: "postProcess", overrides: { Amount: { kind: "float", value: 0.6 } } };
    return {
      "assets/Tint.hasset": await post(TINT, "Tint", { tint: ["param.vec3", { name: "Tint", value: [1, 1, 1] }], times: ["math.multiply"] }, ["scene.rgb > times.a", "tint.out > times.b", "times.out > output.color"]),
      "assets/Lines.hasset": await post(LINES, "Lines", { depth: ["input.sceneDepth"], far: ["math.multiply", { "default:b": [0.02] }], band: ["math.fract"], dark: ["math.multiply", { "default:b": [0.25] }], less: ["math.subtract"] },
        ["depth.distance > far.a", "far.out > band.value", "band.out > dark.a", "scene.rgb > less.a", "dark.out > less.b", "less.out > output.color"]),
      "assets/Faces.hasset": await post(FACES, "Faces", { normal: ["input.sceneNormal"], amount: ["param.float", { name: "Amount", value: 0 }], mix: ["math.mix"] }, ["scene.rgb > mix.a", "normal.normal > mix.b", "amount.out > mix.alpha", "mix.out > output.color"]),
      "assets/Cold.hasset": await encodeAssetDocument({ guid: COLD, type: "MaterialInstance", name: "Cold", version: versions.currentVersion("MaterialInstance"), payload: instance as unknown as Record<string, unknown> }, { dependencies: [FACES] }),
      "assets/Blocks.hasset": await post(BLOCKS, "Blocks", { uv: ["input.screenUv"], more: ["math.multiply", { "default:b": [20] }], whole: ["math.floor"], back: ["math.multiply", { "default:b": [0.05] }], dark: ["math.multiply", { "default:b": [0.6] }] }, ["uv.uv > more.a", "more.out > whole.value", "whole.out > back.a", "back.out > scene.uv", "scene.color > dark.a", "dark.out > output.color"]),
      "assets/Green.hasset": await post(GREEN, "Green", { green: ["const.vec4", { value: [0.4, 1, 0.6, 1] }], times: ["math.multiply"] }, ["scene.color > times.a", "green.out > times.b", "times.out > output.color"]),
      "assets/Metal.hasset": await materialFile(versions, METAL, graph("Metal", ({ nodes }) => { Object.assign(nodes[0]!.properties, { "default:baseColor": [0.7, 0.7, 0.75], "default:metallic": [1], "default:roughness": [0.15] }); }, {}, [])),
      "assets/Lamp.hasset": await materialFile(versions, LAMP, graph("Lamp", (document) => { document.shadingModel = "unlit"; Object.assign(document.nodes[0]!.properties, { "default:baseColor": [0, 0, 0], "default:emissive": [6, 4, 2] }); }, {}, [])),
      // Warmer in the lights, as a strip of sixteen slices.
      "assets/Lut.hasset": await textureFile(LUT, "Lut", "colorGrading", [256, 16], (x, y) => [Math.min(255, (x % 16) * 17 + 12), y * 17, Math.floor(x / 16) * 15, 255]),
      "assets/Hud.scenelayer.hasset": await encodeAssetDocument({ guid: HUD, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }),
    };
  },
};

test("a Scene's post-process passes and effects look alike in Play, a Preview Build and both packages: in order, by their parameters, added and taken off by a script, and at a lower level", async ({ page }, info) => {
  test.setTimeout(600_000);
  const found = await inEveryHost(page, game, (host) => showStages(host, STAGE_NAMES, { keys: ["starts", "entry", "refused"], sizes: SIZES, resized: RESIZED }));
  await expectSameShown(page, info, found);
  const shown = (name: string) => found.Play.pictures[`${name} 640x360`]!.toString("base64");
  expect(new Set(["passes", "parameters", "registered", "fsr", "no effects", "cel"].map(shown)).size).toBe(6);
  expect(shown("taken off") === shown("parameters")).toBe(true);
  expect(found.Play.lines).toContain("entry: true,true");
});
