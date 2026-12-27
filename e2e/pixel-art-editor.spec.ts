import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, MAIN_SCENE_FILE, normalizePixelArtSettings, PROJECT_FILE,
  type ProjectDocument, type SerializedGraph,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";

/**
 * What a canvas shows, held against a Pixel Art grid of `rows` game pixels down it: the game pixel's size, how many
 * whole blocks of that size it has, how many of them hold more than one color (none in a Pixel Art picture, every
 * shaded or slanting edge without), and how many pixels are the outline's magenta.
 */
async function picture(canvas: Locator, rows: number) {
  return canvas.evaluate((node: HTMLCanvasElement, rows) => {
    if (!node.width || !node.height) return { pixel: 0, blocks: 0, mixed: -1, magenta: 0 };
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const data = context.getImageData(0, 0, copy.width, copy.height).data;
    const pixel = Math.max(1, Math.round(copy.height / rows));
    const at = (x: number, y: number) => (y * copy.width + x) * 4;
    let blocks = 0, mixed = 0, magenta = 0;
    for (let top = 0; top + pixel <= copy.height; top += pixel) for (let left = 0; left + pixel <= copy.width; left += pixel) {
      blocks++;
      const first = at(left, top);
      let flat = true;
      for (let y = 0; y < pixel && flat; y++) for (let x = 0; x < pixel; x++) {
        const here = at(left + x, top + y);
        if (data[here] !== data[first] || data[here + 1] !== data[first + 1] || data[here + 2] !== data[first + 2]) { flat = false; break; }
      }
      if (!flat) mixed++;
    }
    for (let index = 0; index < data.length; index += 4) if (data[index]! > 200 && data[index + 1]! < 60 && data[index + 2]! > 200) magenta++;
    return { pixel, blocks, mixed, magenta };
  }, rows);
}

test("a Scene's Pixel Art shows in the Scene viewport, in Play and in a Preview Build, and the View menu shows the viewport without it", async ({ page }, testInfo) => {
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /shader|ERROR: 0:|VALIDATE_STATUS|GL_INVALID/i.test(message.text())) errors.push(message.text());
  });
  await openMinimalTestProject(page);
  const scene = createDefaultScene();
  scene.settings.environmentColor = [0.1, 0.15, 0.3];
  scene.settings.environmentSource = "none";
  scene.settings.grid.showGrid = false;
  // One scene of a game can be pixel art: the Scene's own override, with outlines in a color nothing else has.
  scene.settings.pixelArt = { enabled: true, height: 96, outlinesEnabled: true, outlineColor: [1, 0, 1], outlineWidth: 1 };
  scene.actors = [
    createActor("ball", "Ball", {
      transform: { position: [-150, 0, 0], rotation: [0, 0, 0, 1], scale: [2.5, 2.5, 2.5] },
      components: [createMeshComponent("ball-mesh", "sphere")],
    }),
    createActor("crate", "Crate", {
      transform: { position: [150, 0, 0], rotation: [0, 0.38, 0, 0.92], scale: [2, 2, 2] },
      components: [createMeshComponent("crate-mesh", "box")],
    }),
    createActor("fill", "Fill", {
      components: [{ id: "fill-light", classId: "HemisphericFillLightComponent", properties: { color: [1, 1, 1], groundColor: [0.15, 0.15, 0.2], intensity: 1 } }],
    }),
  ];
  await openMainScene(page);
  await setPreviewScene(page, scene);
  const viewport = page.getByTestId("viewport-canvas");
  // Game pixels are flat squares of the canvas's own pixels, and the shapes have their hard outline.
  await expect.poll(async () => (await picture(viewport, 96)).magenta, { timeout: 60_000 }).toBeGreaterThan(40);
  const shown = await picture(viewport, 96);
  await viewport.screenshot({ path: testInfo.outputPath("viewport-pixel-art.png") });
  await testInfo.attach("viewport-pixel-art", { body: JSON.stringify(shown), contentType: "application/json" });
  expect(shown.pixel).toBeGreaterThan(1);
  // The view's own gizmos, drawn over the picture at the canvas's resolution, are the only blocks of more than one color.
  expect(shown.mixed).toBeLessThanOrEqual(shown.blocks * 0.02);
  // Fixed to the world, the viewport shows the same outlines on squares of its own pixels that lie where the objects do.
  await setPreviewScene(page, { ...scene, settings: { ...scene.settings, pixelArt: { ...scene.settings.pixelArt, style: "world" } } });
  await expect.poll(async () => (await picture(viewport, 96)).mixed, { timeout: 60_000 }).toBeGreaterThan(shown.blocks * 0.02);
  await expect.poll(async () => (await picture(viewport, 96)).magenta, { timeout: 60_000 }).toBeGreaterThan(20);
  await viewport.screenshot({ path: testInfo.outputPath("viewport-pixel-art-world.png") });
  await setPreviewScene(page, scene);
  await expect.poll(async () => (await picture(viewport, 96)).mixed, { timeout: 60_000 }).toBeLessThanOrEqual(shown.blocks * 0.02);
  // The View menu shows the same Scene at the screen's resolution, to edit by: shaded and slanting edges cross blocks,
  // and the mode's outlines are gone with it.
  await page.getByTestId("viewport-view").click();
  await page.getByTestId("viewport-show-pixel-art-toggle").click();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await picture(viewport, 96)).magenta, { timeout: 60_000 }).toBe(0);
  const plain = await picture(viewport, 96);
  await testInfo.attach("viewport-plain", { body: JSON.stringify(plain), contentType: "application/json" });
  expect(plain.mixed).toBeGreaterThan(Math.max(50, shown.mixed * 4));
  // Play draws as the game does, whatever the viewport shows.
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  const play = page.getByTestId("play-canvas");
  await expect.poll(async () => (await picture(play, 96)).magenta, { timeout: 60_000 }).toBeGreaterThan(40);
  const played = await picture(play, 96);
  await play.screenshot({ path: testInfo.outputPath("play-pixel-art.png") });
  await testInfo.attach("play-pixel-art", { body: JSON.stringify(played), contentType: "application/json" });
  expect(played.pixel).toBeGreaterThan(1);
  expect(played.mixed).toBeLessThanOrEqual(played.blocks * 0.02);
  await page.getByTestId("play-overlay-close").click();
  // The packaged player, as an exported game runs it.
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  const packaged = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
  await expect.poll(async () => (await picture(packaged, 96)).magenta, { timeout: 60_000 }).toBeGreaterThan(40);
  const built = await picture(packaged, 96);
  await page.screenshot({ path: testInfo.outputPath("preview-build-pixel-art.png") });
  await testInfo.attach("preview-build-pixel-art", { body: JSON.stringify(built), contentType: "application/json" });
  expect(built.pixel).toBeGreaterThan(1);
  expect(built.mixed).toBeLessThanOrEqual(built.blocks * 0.02);
  expect(errors).toEqual([]);
});

const HUD_GUID = "00000000-0000-4000-8000-000000000091";

/**
 * A project whose design size is 1280 x 720 with Black Bars and Upscaling Smooth, without Pixel Art but with its
 * Picture Height at 240 (three output pixels a game pixel, which 1280 is no multiple of), and console commands,
 * each a Class Graph that sets Pixel Art Enabled or its style, as a game's own settings menu does. Over the world a Scene Layer
 * shows a white square tilted 30 degrees, 120 design pixels wide, left of the world's shapes.
 */
async function switchingProject() {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  project.settings.render = {
    ...project.settings.render, customResolution: true, width: 1280, height: 720, blackBars: true, upscaling: "smooth",
    pixelArt: normalizePixelArtSettings({ enabled: false, height: 240 }),
  };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const command = (commandName: string, type: string, value: Record<string, unknown>): SerializedGraph => ({
    nodes: [
      { id: "run", type: "flow.event.commandRun", data: { commandName }, position: { x: 0, y: 0 } },
      { id: "set", type, data: value, position: { x: 300, y: 0 } },
    ],
    edges: [{ id: "run-set", source: "run", sourceHandle: "execOut", target: "set", targetHandle: "execIn" }],
  });
  const classes: Array<[string, string, SerializedGraph]> = [
    ["PixelArtOn", "DebugCommand", command("px_on", "scalability.setPixelArtEnabled", { "default:enabled": true })],
    ["PixelArtOff", "DebugCommand", command("px_off", "scalability.setPixelArtEnabled", { "default:enabled": false })],
    ["PixelArtWorld", "DebugCommand", command("px_world", "scalability.setPixelArtStyle", { "default:style": "world" })],
    // An Actor of the Scene that refers to them, so Play loads them.
    ["PixelSwitch", "Actor", {
      nodes: [{ id: "begin", type: "flow.event.beginPlay", data: {}, position: { x: 0, y: 0 } }], edges: [], components: [],
      members: ["PixelArtOn", "PixelArtOff", "PixelArtWorld"].map((name) => ({ id: name, kind: "variable", name, typeId: "class", typeClassId: "DebugCommand", defaultValue: name })),
    } as SerializedGraph],
  ];
  for (const [index, [name, parentClass, graph]] of classes.entries()) {
    files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
      guid: `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, type: "Class", name, version: versions.currentVersion("Class"),
      payload: graph as unknown as Record<string, unknown>,
    }, { parentClass }));
  }
  const scene = createDefaultScene();
  scene.settings.environmentColor = [0.1, 0.15, 0.3];
  scene.settings.environmentSource = "none";
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("ball", "Ball", {
      transform: { position: [-150, 0, 0], rotation: [0, 0, 0, 1], scale: [2.5, 2.5, 2.5] },
      components: [createMeshComponent("ball-mesh", "sphere")],
    }),
    createActor("crate", "Crate", {
      transform: { position: [150, 0, 0], rotation: [0, 0.38, 0, 0.92], scale: [2, 2, 2] },
      components: [createMeshComponent("crate-mesh", "box")],
    }),
    createActor("fill", "Fill", {
      components: [{ id: "fill-light", classId: "HemisphericFillLightComponent", properties: { color: [1, 1, 1], groundColor: [0.15, 0.15, 0.2], intensity: 1 } }],
    }),
    createActor("switch", "Switch", { classId: "PixelSwitch" }),
  ];
  const layer = createDefaultSceneLayer();
  const half = Math.PI / 12;
  layer.actors = [createActor("tilted", "Tilted", {
    classId: "SceneLayerActor",
    transform: { position: [-400, 150, 0], rotation: [0, 0, Math.sin(half), Math.cos(half)], scale: [1.2, 1.2, 1] },
    components: [{ id: "tilted-texture", classId: "2DTextureComponent", parentId: null, properties: { tint: [1, 1, 1, 1] } }],
  })];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({
    guid: HUD_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }));
  scene.settings.sceneLayers = [{ assetGuid: HUD_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [HUD_GUID] }));
  return files;
}

/**
 * The Scene Layer's white square as a canvas shows it: how many pixels it covers, a sum over where they lie, and how
 * many blocks of `pixel` by `pixel` it covers only in part (none if it were drawn as game pixels of that size).
 */
async function layerSquare(canvas: Locator, pixel: number) {
  return canvas.evaluate((node: HTMLCanvasElement, pixel) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const data = context.getImageData(0, 0, copy.width, copy.height).data;
    const white = (x: number, y: number) => { const at = (y * copy.width + x) * 4; return data[at]! > 250 && data[at + 1]! > 250 && data[at + 2]! > 250; };
    let count = 0, where = 0, split = 0;
    for (let y = 0; y < copy.height; y++) for (let x = 0; x < copy.width; x++) if (white(x, y)) { count++; where = (where + x * 31 + y * 17) % 1_000_000_007; }
    for (let top = 0; top + pixel <= copy.height; top += pixel) for (let left = 0; left + pixel <= copy.width; left += pixel) {
      let covered = 0;
      for (let y = 0; y < pixel; y++) for (let x = 0; x < pixel; x++) if (white(left + x, top + y)) covered++;
      if (covered > 0 && covered < pixel * pixel) split++;
    }
    return { count, where, split };
  }, pixel);
}

type Repeats = { repeated: number; holding: boolean; ended: string | null };
const repeats = (page: Page) => page.evaluate(() => {
  const host = globalThis as unknown as { __hapticPlayTest: { rendering(): { presentation: { drawn: number }; repeatedFrames: Repeats } } };
  const { presentation, repeatedFrames } = host.__hapticPlayTest.rendering();
  return { drawn: presentation.drawn, ...repeatedFrames };
});
/** WebGL draws and clears the page makes over `ms`. */
const submitted = (page: Page, ms: number) => page.evaluate(async (duration) => {
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const names = ["clear", "drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "blitFramebuffer", "bufferSubData"];
  const originals = names.map((name) => proto[name]!);
  let calls = 0;
  names.forEach((name, index) => { proto[name] = function (this: unknown, ...args: unknown[]) { calls += 1; return originals[index]!.apply(this, args); }; });
  await new Promise((resolve) => setTimeout(resolve, duration));
  names.forEach((name, index) => { proto[name] = originals[index]!; });
  return calls;
}, ms);

test("a script turns Pixel Art on and off in the middle of Play: a Scene Layer over the world draws as without it, Black Bars fit the picture with hard pixels, and a game at rest holds its frames", async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /shader|ERROR: 0:|VALIDATE_STATUS|GL_INVALID/i.test(message.text())) errors.push(message.text());
  });
  await openMinimalTestProject(page, await switchingProject());
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  const play = page.getByTestId("play-canvas");
  const fitting = () => play.evaluate((node: HTMLCanvasElement) => ({ width: node.width, height: node.height, fit: getComputedStyle(node).imageRendering }));
  // Without the mode the locked design size is fitted smoothly, and shaded and slanting edges cross the grid's blocks.
  await expect.poll(async () => (await picture(play, 240)).mixed, { timeout: 60_000 }).toBeGreaterThan(200);
  const plain = await picture(play, 240);
  expect(await fitting()).toEqual({ width: 1280, height: 720, fit: "auto" });
  // The Scene Layer's tilted square, at the canvas's own pixels: its slanting edges cross the grid's blocks.
  await expect.poll(async () => (await layerSquare(play, 3)).count, { timeout: 60_000 }).toBeGreaterThan(10_000);
  const square = await layerSquare(play, 3);
  expect(square.split).toBeGreaterThan(100);
  // The game's script turns the mode on: the same canvas shows game pixels, three of its own a side, fitted hard.
  await runConsoleCommand(page, "px_on");
  await expect.poll(async () => (await picture(play, 240)).mixed, { timeout: 60_000 }).toBeLessThanOrEqual(plain.blocks * 0.02);
  const shown = await picture(play, 240);
  await play.screenshot({ path: testInfo.outputPath("play-switched-on.png") });
  await testInfo.attach("play-switched-on", { body: JSON.stringify({ plain, shown }), contentType: "application/json" });
  expect(shown.pixel).toBe(3);
  expect(await fitting()).toEqual({ width: 1280, height: 720, fit: "pixelated" });
  // The Scene Layer is no part of the picture: every pixel of its square is where it was, at the canvas's resolution.
  expect(await layerSquare(play, 3)).toEqual(square);
  // 1280 is no multiple of 3: the picture reaches past the output and the camera's projection is widened for it every
  // frame. A game at rest still repeats its frames, so none is submitted.
  await expect.poll(async () => (await repeats(page)).holding, { timeout: 120_000, intervals: [250] }).toBe(true);
  const before = await repeats(page);
  expect(await submitted(page, 1500)).toBe(0);
  const after = await repeats(page);
  expect(after.drawn).toBeGreaterThan(before.drawn + 5);
  expect(after.repeated - before.repeated).toBe(after.drawn - before.drawn);
  // Fixed to the world: the canvas, its fit and the Scene Layer stay, the squares lie where the objects do, between the
  // blocks of the screen's grid, and a game at rest holds its frames as before.
  await runConsoleCommand(page, "px_world");
  await expect.poll(async () => (await picture(play, 240)).mixed, { timeout: 60_000 }).toBeGreaterThan(plain.blocks * 0.02);
  await play.screenshot({ path: testInfo.outputPath("play-fixed-to-world.png") });
  expect(await fitting()).toEqual({ width: 1280, height: 720, fit: "pixelated" });
  expect(await layerSquare(play, 3)).toEqual(square);
  await expect.poll(async () => (await repeats(page)).holding, { timeout: 120_000, intervals: [250] }).toBe(true);
  expect(await submitted(page, 1500)).toBe(0);
  // And off again: the world's own size, fitted as the project says.
  await runConsoleCommand(page, "px_off");
  await expect.poll(fitting, { timeout: 60_000 }).toEqual({ width: 1280, height: 720, fit: "auto" });
  await expect.poll(async () => (await picture(play, 240)).mixed, { timeout: 60_000 }).toBeGreaterThan(200);
  expect(await layerSquare(play, 3)).toEqual(square);
  expect(errors).toEqual([]);
});
