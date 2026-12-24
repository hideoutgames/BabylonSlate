import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene } from "../packages/core/src/index.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool, waitForPlayLoaded } from "./play";
import { setPreviewScene } from "./preview-parity";

test("D780: Inspector switches cameras and destroys only the live actor while paused", async ({ page }) => {
  await openTestProject(page);
  await openMainScene(page);
  const scene = createDefaultScene();
  scene.actors = ["camera-a", "camera-b"].map((id, index) => createActor(id, "Camera", {
    transform: { position: [index * 500, 200, -1000], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: `${id}-lens`, classId: "CameraComponent", properties: {} }],
  }));
  scene.settings.defaultCameraActorId = "camera-a";
  await setPreviewScene(page, scene);
  await expect(page.getByTestId("tree-row-actor:camera-a")).toContainText("Camera (camera-a)");
  await expect(page.getByTestId("tree-row-actor:camera-b")).toContainText("Camera (camera-b)");
  await clickPlayAndWaitForOverlay(page);
  await page.getByTestId("play-overlay-pause").click();
  await openPlayTool(page, "inspector");
  const dialog = page.getByTestId("debug-inspect");
  await dialog.getByTestId("tree-row-camera-b").click();
  await dialog.getByRole("button", { name: "Use Camera", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("camera-b");
  await dialog.getByRole("button", { name: "Destroy Actor", exact: true }).click();
  await expect(dialog.getByTestId("tree-row-camera-b")).toHaveCount(0);
  await expect(dialog.getByTestId("tree-row-camera-a")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("tree-row-actor:camera-b")).toContainText("Camera (camera-b)");
  await clickPlayAndWaitForOverlay(page);
  await openPlayTool(page, "inspector");
  await expect(dialog.getByTestId("tree-row-camera-b")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("play-overlay-close").click();
});

test("With Play Toolbar off, nothing stands over the game, and Esc or a double tap of a finger stops Play", { tag: IPAD_TEST_TAG }, async ({ page, hasTouch }) => {
  await openTestProject(page);
  await openMainScene(page);
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-debugger").click();
  await page.getByRole("switch", { name: "Play Toolbar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();

  const overlay = page.getByTestId("play-overlay");
  const playButton = page.getByTestId("play-preview");
  const at = await playButton.evaluate((button) => {
    const { left, top, width, height } = button.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  const play = async () => {
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page);
    await expect(page.getByRole("toolbar", { name: "Play Controls" })).toHaveCount(0);
  };
  await play();
  await page.getByTestId("play-canvas").focus();
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);

  await play();
  await playButton.evaluate((button) => {
    const presses = globalThis as unknown as { __underTap: string[] };
    presses.__underTap = [];
    for (const type of ["pointerdown", "mousedown", "click"]) button.addEventListener(type, () => presses.__underTap.push(type));
  });
  if (!hasTouch) {
    // A mouse double-click is the game's.
    await page.mouse.dblclick(at.x, at.y);
    await expect(overlay).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    // Where the editor's Play button is: the tap that closes Play must not press what is under it. The taps carry their
    // own times, 80 ms apart: a slow frame of the software renderer would hold Playwright's own past the Double-Tap Time.
    const input = await page.context().newCDPSession(page);
    const start = Date.now() / 1000;
    await Promise.all([0, 0.04, 0.12, 0.16].map((after, index) => input.send("Input.dispatchTouchEvent", {
      type: index % 2 ? "touchEnd" : "touchStart", touchPoints: index % 2 ? [] : [at], timestamp: start + after,
    })));
  }
  await expect(overlay).toHaveCount(0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  expect(await page.evaluate(() => (globalThis as unknown as { __underTap: string[] }).__underTap)).toEqual([]);
  await expect(overlay).toHaveCount(0);
});
