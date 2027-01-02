import { expect, test } from "@playwright/test";
import { createActor, DEFAULT_RENDER_EFFECTS } from "../packages/core/src/index";
import { inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { graph, materialFile, shape, sun, textureFile } from "./host-game-parts";
import { expectSameShown, showStages, STAGES } from "./host-pictures";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `53000000-0000-4000-8000-00000000000${index}`;
const TILES = guid(1), LEAVES = guid(2), FLOOR = guid(3), BUSH = guid(4), BALL = guid(5), DIRECTOR = guid(6);
/**
 * Each stage is drawn at another size first. Where two samples are as good as each other the picture keeps what it showed
 * last, and a new size has nothing to keep: what the frames of the load showed is another thing in every host.
 */
const SIZES = [[900, 700], [1280, 720]] as const;
const STAGE_NAMES = ["project", "world style", "scene height", "no outlines", "cel", "two samples", "off", "on again"] as const;

/** The project draws 120 game pixels with outlines, and the Scene as it starts says nothing of its own. */
const DIRECT = `
say("starts", JSON.stringify(ctx.getScalability().requested.render.pixelArt));
await stage("project");
await quality({ kind: "patch", render: { pixelArt: { style: "world" } } });
await stage("world style");
await quality({ kind: "patch", render: { pixelArt: { style: "screen", height: 90 } } });
await stage("scene height");
await quality({ kind: "patch", render: { pixelArt: { outlinesEnabled: false } } });
await stage("no outlines");
await quality({ kind: "patch", render: { mode: "cel", pixelArt: { outlinesEnabled: true } } });
await stage("cel");
await quality({ kind: "reset" });
await quality({ kind: "preset", preset: "low", group: "resolution" });
await stage("two samples");
await quality({ kind: "patch", render: { pixelArt: { enabled: false } } });
await stage("off");
await quality({ kind: "reset" });
await stage("on again");
say("ends", JSON.stringify(ctx.getScalability().effective.render.pixelArt));
say("stage", "done");`;

const game: TestGame = {
  classes: { Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", `${STAGES}${DIRECT}`) } },
  actors: [
    createActor("director", "Director", { classId: "Director" }), sun(),
    shape("floor", "ground", [0, 0, 0], [3, 1, 3], FLOOR), shape("ball", "sphere", [-140, 75, 0], [1, 1, 1], BALL), shape("crate", "box", [120, 60, 150], [0.8, 0.8, 0.8], FLOOR, [0, 0.38, 0, 0.92]),
    shape("bush", "quad", [30, 70, -60], [1, 1, 1], BUSH), shape("far", "box", [0, 75, 1800], [6, 1, 0.3], FLOOR), shape("wire", "cylinder", [230, 100, 0], [0.03, 2, 0.03]),
  ],
  settings: (settings) => {
    settings.render = { ...settings.render, effects: structuredClone(DEFAULT_RENDER_EFFECTS), pixelArt: {
      enabled: true, style: "screen", height: 120, outlinesEnabled: true, outlineColor: [0.05, 0.02, 0.2], outlineWidth: 1, outlineSurfaceTint: 0.3, outlineDistanceFadeEnabled: true, outlineFadeStart: 1000, outlineFadeEnd: 2500,
    } };
  },
  scene: (scene) => {
    scene.settings.environmentColor = [0.35, 0.5, 0.7];
    const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
    camera.transform = { position: [0, 190, -480], rotation: [0.12, 0.02, 0, 0.99], scale: [1, 1, 1] };
  },
  files: async (versions) => {
    const sample = (texture: string, scale: number) => ({ uv: ["input.uv", {}], more: ["math.multiply", { "default:b": [scale] }], read: ["texture.sample", { textureGuid: texture, filter: "nearest" }] }) as Record<string, [string, Record<string, unknown>]>;
    return {
      "assets/Tiles.hasset": await textureFile(TILES, "Tiles", "pixelArt", [16, 16], (x, y) => (x % 8 === 0 || y % 8 === 0) ? [60, 40, 30, 255] : (x + y) % 3 ? [190, 150, 90, 255] : [150, 110, 70, 255]),
      "assets/Leaves.hasset": await textureFile(LEAVES, "Leaves", "pixelArt", [16, 16], (x, y) => (Math.hypot(x - 7.5, y - 7.5) < 7.5 && (x * 7 + y * 5) % 4) ? [40, 150 - y * 4, 50, 255] : [40, 120, 50, 0]),
      "assets/Floor.hasset": await materialFile(versions, FLOOR, graph("Floor", () => {}, sample(TILES, 6), ["uv.uv > more.a", "more.out > read.uv", "read.rgb > output.baseColor"]), [TILES]),
      "assets/Bush.hasset": await materialFile(versions, BUSH, graph("Bush", (document) => { document.blendMode = "masked"; document.twoSided = true; }, sample(LEAVES, 1), ["uv.uv > more.a", "more.out > read.uv", "read.rgb > output.baseColor", "read.a > output.alphaClip"]), [LEAVES]),
      "assets/Ball.hasset": await materialFile(versions, BALL, graph("Ball", (document) => { Object.assign(document.nodes[0]!.properties, { "default:baseColor": [0.8, 0.2, 0.15], "default:roughness": [0.3] }); }, {}, [])),
    };
  },
};

test("Pixel Art looks alike in Play, a Preview Build and both packages: both styles, its outlines, in CEL, at other heights and samples, and turned off and on by a script", async ({ page }, info) => {
  test.setTimeout(600_000);
  const found = await inEveryHost(page, game, (host) => showStages(host, STAGE_NAMES, { keys: ["starts", "ends", "refused"], sizes: SIZES }));
  await expectSameShown(page, info, found);
  const shown = (name: string) => found.Play.pictures[`${name} 1280x720`]!.toString("base64");
  for (const name of ["scene height", "no outlines", "cel", "off"]) expect(shown(name) === shown("project"), name).toBe(false);
  expect(shown("on again") === shown("project")).toBe(true);
});
