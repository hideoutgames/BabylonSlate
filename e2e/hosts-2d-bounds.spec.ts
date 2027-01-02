import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, type ProjectSettings } from "../packages/core/src/index";
import { inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { component, put, textureFile } from "./host-game-parts";
import { expectSameShown, showStages, STAGES } from "./host-pictures";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `55000000-0000-4000-8000-00000000000${index}`;
const FRAME = guid(1), SPRITE = guid(2), DIRECTOR = guid(3);
/** Its own shape, wider than any of the windows is high and not in the middle of the Scene. */
const BOUNDS = { width: 480, height: 300 }, MIDDLE = [140, -60] as const;
const SIZES = [[1280, 720], [900, 900], [1400, 500]] as const;
const STAGE_NAMES = ["start", "moved", "zoomed out", "back"] as const;

const DIRECT = `
const camera = ctx.$getVariableFrom(ctx.getSceneCameraManager(), "layerCamera"), set = (name, value) => ctx.$setVariableOn(camera, name, value);
const tell = (key) => {
  const at = ctx.$getVariableFrom(camera, "location"), corner = ctx.projectWorldToScreen({ x: ${MIDDLE[0] - BOUNDS.width / 2}, y: ${MIDDLE[1] + BOUNDS.height / 2}, z: 0 }).screenPosition;
  say(key, [at.x, at.y, ctx.$getVariableFrom(camera, "rotation"), ctx.$getVariableFrom(camera, "zoom"), Math.round(corner.x * 10) / 10, Math.round(corner.y * 10) / 10].join(" "));
};
await ctx.delay(0.5);
tell("start");
await stage("start");
set("location", { x: 200, y: 30 }); set("rotation", 20); set("zoom", 1.5);
await ctx.delayOneTick(); tell("moved");
await stage("moved");
set("location", { x: ${MIDDLE[0]}, y: ${MIDDLE[1]} }); set("rotation", 0); set("zoom", 0.5);
await ctx.delayOneTick(); tell("zoomed");
await stage("zoomed out");
set("zoom", 1);
await stage("back");
say("stage", "done");`;

/** Frames at the corners and the middle of the bounds, and some outside them, which only a window of another shape shows. */
function game(settings: (settings: ProjectSettings) => void): TestGame {
  const [x, y] = MIDDLE, across = BOUNDS.width / 2, up = BOUNDS.height / 2;
  const places = [[x - across, y - up], [x + across, y - up], [x - across, y + up], [x + across, y + up], [x, y], [x - across - 60, y], [x + across + 60, y + 40], [x, y + up + 60], [x + 30, y - up - 50], [x + 77.3, y + 41.7]];
  return {
    classes: { Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", `${STAGES}${DIRECT}`) } },
    settings,
    actors: [createActor("director", "Director", { classId: "Director" }), ...places.map(([left, top], index) => put(`frame-${index}`, [left!, top!, 0], [component(`frame-${index}-sprite`, "SpriteComponent", { assetGuid: SPRITE })], [2, 2, 1]))],
    scene: (scene) => {
      scene.viewportMode = "2d";
      scene.actors = scene.actors.filter(({ id }) => id !== scene.settings.defaultCameraActorId);
      Object.assign(scene.settings, { physicsWorld: "2d", defaultCameraActorId: null, environmentColor: [0.15, 0.2, 0.3], cameraBounds2D: { ...BOUNDS }, cameraLocation2D: [...MIDDLE] });
    },
    files: async (versions) => ({
      "assets/Frame.hasset": await textureFile(FRAME, "Frame", "pixelArt", [16, 16], (px, py) => px === 0 || py === 0 || px === 15 || py === 15 ? [255, 255, 255, 255] : px < 8 ? [220, py * 12, 40, 255] : [40, py * 12, 220, 255]),
      "assets/Frame.sprite.hasset": await encodeAssetDocument({ guid: SPRITE, type: "Sprite", name: "FrameSprite", version: versions.currentVersion("Sprite"), payload: { textureGuid: FRAME, pixelsPerUnit: 1, width: 16, height: 16, pivot: { x: 0.5, y: 0.5 } } }, { dependencies: [FRAME] }),
    }),
  };
}

const pixelMatched = (settings: ProjectSettings) => { Object.assign(settings.twoD, { pixelPerfect: true, nearestTextures: true }); };
for (const [look, settings] of [
  ["that fills the window", (settings) => { settings.render.customResolution = false; }],
  ["of a pixel-matched design size with Black Bars", (settings) => { pixelMatched(settings); Object.assign(settings.render, { customResolution: true, width: 320, height: 180, blackBars: true, upscaling: "pixelated" }); }],
  ["of a pixel-matched design size without bars", (settings) => { pixelMatched(settings); Object.assign(settings.render, { customResolution: true, width: 320, height: 180, blackBars: false, upscaling: "smooth" }); }],
] as [string, (settings: ProjectSettings) => void][]) {
  test(`a 2D Scene ${look} shows its Layer Camera's bounds alike in Play, a Preview Build and both packages, at every window size and as a script moves the camera`, async ({ page }, info) => {
    test.setTimeout(400_000);
    // The window keeps a stage's last size, so each line after the first tells positions in a window resized since the start.
    const found = await inEveryHost(page, game(settings), (host) => showStages(host, STAGE_NAMES, { keys: ["start", "moved", "zoomed", "refused"], sizes: SIZES }));
    await expectSameShown(page, info, found);
    for (const [width, height] of SIZES) {
      const shown = (name: string) => found.Play.pictures[`${name} ${width}x${height}`]!.toString("base64");
      expect(new Set(["start", "moved", "zoomed out"].map(shown)).size).toBe(3);
      expect(shown("back") === shown("start")).toBe(true);
    }
    expect(found.Play.lines[0]).toMatch(/^start: 140 -60 0 1 /);
  });
}
