import { expect, test, type Locator } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent } from "../packages/core/src/index.ts";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";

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
