import { expect, test, type Page } from "@playwright/test";
import { PROJECT_FILE, type ProjectDocument } from "../packages/core/src/index";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { createContentBrowserAsset, openAssetFromBrowser, openListedTestProject, openMainScene, waitForSceneViewportReady } from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

type Vec = { x: number; y: number; z: number };
type CameraPose = {
  mode: "2d" | "3d";
  pose3d: { target: Vec; alpha: number; beta: number; radius: number } | null;
  pose2d: { target: Vec; orthoHalfHeight: number; pixelZoom: number } | null;
};

async function editorCameraPose(page: Page): Promise<CameraPose | null> {
  return page.evaluate(() =>
    (globalThis as { __hapticViewportTest?: { editorCameraPose: () => CameraPose | null } })
      .__hapticViewportTest?.editorCameraPose() ?? null);
}

async function shownPose(page: Page, mode: "2d" | "3d"): Promise<CameraPose> {
  await expect.poll(async () => (await editorCameraPose(page))?.mode, { timeout: 30_000 }).toBe(mode);
  return (await editorCameraPose(page))!;
}

function expectClose(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThan(1e-4);
}

function expectSameVec(actual: Vec, expected: Vec) {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
  expectClose(actual.z, expected.z);
}

/**
 * Wheel and drag over the viewport's middle: zoom, then look (3D) or pan (2D). The drag's events carry their own times,
 * a frame apart. In 2D a drag that leaves the press within the hold time pans and a later one draws a selection box, and
 * Playwright's mouse waits until the page has handled the press before it sends a move: on a slow runner that wait alone
 * outlasts the hold time.
 */
async function moveEditorCamera(page: Page) {
  const box = (await page.getByTestId("viewport-canvas").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -400);
  const session = await page.context().newCDPSession(page);
  // Started a second ago, so no event is dated after the moment it is sent.
  let at = Date.now() / 1000 - 1;
  const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", dx: number, dy: number) => session.send("Input.dispatchMouseEvent", {
    type, x: x + dx, y: y + dy, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, timestamp: (at += 0.016),
  });
  await mouse("mousePressed", 0, 0);
  for (let step = 1; step <= 6; step++) await mouse("mouseMoved", step * 10, step * 5);
  for (let step = 1; step <= 6; step++) await mouse("mouseMoved", 60 + step * 10, 30 + step * 20 / 6);
  await mouse("mouseReleased", 120, 50);
  await session.detach();
}

/** From now on, records what a press at the viewport's middle would hit on each frame while the scene is ready. */
async function recordReadyViewportHits(page: Page) {
  await page.evaluate(() => {
    const hits: string[] = [];
    (globalThis as { __viewportHits?: string[] }).__viewportHits = hits;
    const sample = () => {
      requestAnimationFrame(sample);
      const canvas = document.querySelector('[data-testid="viewport-canvas"]');
      if (!canvas || !document.querySelector('[data-testid="viewport-panel"][data-scene-ready="true"]')) return;
      const box = canvas.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      hits.push(hit?.closest("[data-testid]")?.getAttribute("data-testid") ?? hit?.tagName ?? "nothing");
    };
    requestAnimationFrame(sample);
  });
}

/** What was hit since recording began, each once. Waits a frame, so a scene that is ready has been sampled. */
async function readyViewportHits(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    return [...new Set((globalThis as { __viewportHits?: string[] }).__viewportHits)];
  });
}

/** A scene setting edit, so Save All has something to save and writes the layout with it. */
async function toggleShowGrid(page: Page) {
  await page.getByTestId("viewport-view").click();
  await page.getByTestId("viewport-show-grid-toggle").click();
  await page.keyboard.press("Escape");
}

async function reloadAndReopenMainScene(page: Page) {
  await page.reload();
  await expect(page.getByTestId("homepage")).toBeVisible({ timeout: 30_000 });
  await openListedTestProject(page);
  await openMainScene(page);
}

async function resetEditorCamera(page: Page) {
  await page.getByTestId("viewport-view").click();
  await page.getByTestId("viewport-reset-editor-camera").click();
}

/** The radii of the 3D poses `layout.json` remembers, read from the project's OPFS folder. */
async function storedRadii(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
    const folder = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    try {
      const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
      const text = await (await (await project.getFileHandle("layout.json")).getFile()).text();
      const cameras = (JSON.parse(text) as { editorCameras?: Record<string, { pose3d?: { radius: number } | null }> }).editorCameras;
      return Object.values(cameras ?? {}).flatMap((pose) => pose.pose3d ? [pose.pose3d.radius] : []);
    } catch {
      return [];
    }
  });
}

test("a camera-only change is remembered without saving: after the camera rests", async ({ page }) => {
  await openMinimalTestProject(page);
  await recordReadyViewportHits(page);
  await openMainScene(page);
  await shownPose(page, "3d");
  // The Loading Scene dialog still fades out over a ready scene; input goes to the viewport from the first frame.
  expect(await readyViewportHits(page)).toEqual(["viewport-canvas"]);

  // Nothing but the camera changes, so Save All stays disabled; the camera is written a few seconds after it rests.
  await moveEditorCamera(page);
  const rested = (await shownPose(page, "3d")).pose3d!;
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);
  await expect(page.getByTestId("save-all-project")).toBeDisabled();
  await expect.poll(async () => (await storedRadii(page)).some((radius) => Math.abs(radius - rested.radius) < 1e-4),
    { timeout: 15_000 }).toBe(true);
  await reloadAndReopenMainScene(page);
  const afterRest = (await shownPose(page, "3d")).pose3d!;
  expectSameVec(afterRest.target, rested.target);
  expectClose(afterRest.radius, rested.radius);
  expectClose(afterRest.alpha, rested.alpha);

  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);
});

test("the editor camera is remembered per scene across Save All and a reload, and Reset Editor Camera returns it to the default", async ({ page }, testInfo) => {
  await openMinimalTestProject(page);
  await openMainScene(page);

  const opened = await shownPose(page, "3d");
  await moveEditorCamera(page);
  const moved = (await shownPose(page, "3d")).pose3d!;
  expect(Math.abs(moved.radius - opened.pose3d!.radius)).toBeGreaterThan(50);
  expect(Math.abs(moved.alpha - opened.pose3d!.alpha)).toBeGreaterThan(0.05);
  // Moving the camera alone leaves nothing to save.
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);

  await toggleShowGrid(page);
  await saveAllIfEnabled(page);
  await reloadAndReopenMainScene(page);

  const restored = (await shownPose(page, "3d")).pose3d!;
  expectSameVec(restored.target, moved.target);
  expectClose(restored.alpha, moved.alpha);
  expectClose(restored.beta, moved.beta);
  expectClose(restored.radius, moved.radius);

  await page.getByTestId("viewport-view").click();
  await expect(page.getByTestId("viewport-reset-editor-camera")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("view-menu-reset-editor-camera.png"), animations: "disabled" });
  await page.getByTestId("viewport-reset-editor-camera").click();
  const reset = (await shownPose(page, "3d")).pose3d!;
  expectSameVec(reset.target, { x: 0, y: 0, z: 0 });
  expectClose(reset.alpha, -Math.PI / 2);
  expectClose(reset.beta, Math.PI / 2.5);
  expectClose(reset.radius, 1200);
  // View state only: no unsaved change and nothing to undo.
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);

  // 2D: pan and zoom are remembered the same way, and reset returns to 0, 0 at the default zoom.
  await page.getByTestId("viewport-mode-toggle").click();
  await shownPose(page, "2d");
  await moveEditorCamera(page);
  const panned = (await shownPose(page, "2d")).pose2d!;
  expect(Math.abs(panned.target.x) + Math.abs(panned.target.y)).toBeGreaterThan(10);
  expect(panned.orthoHalfHeight).toBeLessThan(600);
  await saveAllIfEnabled(page);
  await reloadAndReopenMainScene(page);

  const restored2d = (await shownPose(page, "2d")).pose2d!;
  expectSameVec(restored2d.target, panned.target);
  expectClose(restored2d.orthoHalfHeight, panned.orthoHalfHeight);
  await resetEditorCamera(page);
  const reset2d = (await shownPose(page, "2d")).pose2d!;
  expectSameVec(reset2d.target, { x: 0, y: 0, z: 0 });
  expectClose(reset2d.orthoHalfHeight, 600);
  expectClose(reset2d.pixelZoom, 1);
});

for (const pixelPerfect of [false, true]) {
  test(`a new Scene Layer opens with its whole canvas in view${pixelPerfect ? " in a Pixel-Perfect project" : ""}`, async ({ page }) => {
    // Between the Outliner and the Inspector, the Viewport is then taller than it is wide.
    await page.setViewportSize({ width: 1100, height: 900 });
    const files = await minimalProjectFiles();
    const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
    project.settings.twoD.pixelPerfect = pixelPerfect;
    files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
    await openMinimalTestProject(page, files);
    await createContentBrowserAsset(page, "SceneLayer", "Hud");
    await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
    await waitForSceneViewportReady(page);
    const pose = (await shownPose(page, "2d")).pose2d!;
    const box = (await page.getByTestId("viewport-canvas").boundingBox())!;
    const halfWidth = pose.orthoHalfHeight * box.width / box.height;
    // The 1920 × 1080 canvas centred on the origin, close to filling the view.
    expectSameVec(pose.target, { x: 0, y: 0, z: 0 });
    expect(halfWidth).toBeGreaterThan(960);
    expect(pose.orthoHalfHeight).toBeGreaterThan(540);
    expect(Math.min(halfWidth / 960, pose.orthoHalfHeight / 540)).toBeLessThan(1.25);
  });
}
