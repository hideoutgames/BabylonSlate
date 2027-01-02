import { expect, type Page } from "@playwright/test";
import { defaultEngineSettings } from "../packages/vfs/src/app-settings";
import { openAssetFromBrowser } from "./open-test-project";
import { waitForIsolation } from "./snapshot-transport";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/** Homepage starter id and the project name FeatureTest routes create. */
const FEATURE_TEST_STARTER_ID = "feature-test";
const FEATURE_TEST_PROJECT = "FeatureTest";

/** FeatureTest scene documents that perf routes can open by name. */
export const FEATURE_TEST_SCENES = {
  main: "assets/main.scene.hasset",
  stress: "assets/FeatureTest/Scenes/FT_Stress.scene.hasset",
  lights: "assets/FeatureTest/Scenes/FT_Lights.scene.hasset",
  "2d": "assets/FeatureTest/Scenes/FT_2D.scene.hasset",
  sprites: "assets/FeatureTest/Scenes/FT_Sprites.scene.hasset",
  world: "assets/FeatureTest/Scenes/FT_World.scene.hasset",
  occlusion: "assets/FeatureTest/Scenes/FT_Occlusion.scene.hasset",
  portals: "assets/FeatureTest/Scenes/FT_Portals.scene.hasset",
  navigation: "assets/FeatureTest/Scenes/FT_Navigation.scene.hasset",
  animation: "assets/FeatureTest/Scenes/FT_Animation.scene.hasset",
} as const;

export type FeatureTestSceneName = keyof typeof FEATURE_TEST_SCENES;

/** FeatureTest imports and bakes much more than the shared 30 s helpers allow. */
const LONG_MS = 180_000;
/** A cold open of FT_World compiles its Water shaders: about 210 s on a D3D11 RTX 2060 (the driver builds them one after another). */
const SCENE_OPEN_MS = 300_000;

type EngineSettings = ReturnType<typeof defaultEngineSettings>;

/** Seed Engine Settings on the test origin before the editor boots. */
export async function seedEngineSettings(
  page: Page,
  patch: (settings: EngineSettings) => void = () => {},
): Promise<void> {
  const response = await page.goto("/__test_identity");
  expect(response?.ok()).toBe(true);
  const settings = defaultEngineSettings();
  // The Feature Test starter is listed only in Debug Mode.
  settings.debugMode = true;
  patch(settings);
  await page.evaluate(
    (value) => localStorage.setItem("haptic:engine-settings", JSON.stringify(value)),
    settings,
  );
}

async function waitForInteractive(page: Page, timeout: number): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await expect(page.getByTestId("editor-chrome-bar")).toBeVisible({ timeout });
  await expect(page.locator(".haptic-loading")).toHaveCount(0, { timeout });
}

/** Homepage → Create Project → Feature Test → editor interactive. */
export async function createFeatureTestProject(page: Page, timeout = LONG_MS): Promise<number> {
  await page.goto("/?test=1");
  await waitForIsolation(page);
  await expect(page.getByTestId("homepage")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("create-project").click();
  await expect(page.getByTestId("create-project-dialog")).toBeVisible();
  await page.getByTestId(`create-project-${FEATURE_TEST_STARTER_ID}`).click();
  await page.getByTestId("create-project-name").fill(FEATURE_TEST_PROJECT);
  const started = Date.now();
  await page.getByTestId("create-project-submit").click();
  await waitForInteractive(page, timeout);
  return Date.now() - started;
}

/** Reload and reopen FeatureTest from the Homepage list (OPFS persists in the context). */
export async function reopenFeatureTestProject(page: Page, timeout = LONG_MS): Promise<number> {
  await page.reload();
  await waitForIsolation(page);
  const listed = page.getByTestId(`open-listed-project-${FEATURE_TEST_PROJECT}`);
  await expect(listed).toBeVisible({ timeout: 30_000 });
  // The boot intro holds clicks for its own 2.6 s, which is no part of opening a project.
  await expect(page.locator(".haptic-loading")).toHaveCount(0, { timeout: 30_000 });
  const started = Date.now();
  await listed.click();
  await waitForInteractive(page, timeout);
  return Date.now() - started;
}

/**
 * Opening a Scene while another one has unsaved edits raises the Unsaved
 * Documents prompt before anything loads. Fresh FeatureTest scenes are clean,
 * so a prompt is an unexpected state and fails the route with the dirty names;
 * a route that leaves edits behind on purpose (a fly-through) discards them.
 *
 * The answer is a plain click, never `page.addLocatorHandler`: while the next
 * Scene realizes, the main thread is busy for about a second, and Playwright
 * runs the handler a second time on the dialog as it unmounts. That second run
 * waits forever for a Discard button that no longer exists and stalls every
 * later assertion until the test times out, although the editor opened the
 * Scene in seconds.
 *
 * The workspace check relies on opening through `openAssetFromBrowser`: its
 * Content Browser tab is active, which hides the previous Scene's workspace,
 * so a visible Scene workspace means the new Scene is the active one.
 */
async function awaitSceneOpenPrompt(
  page: Page,
  scene: FeatureTestSceneName,
  discardUnsaved: boolean,
  deadline: number,
): Promise<void> {
  const workspace = page.getByTestId("document-workspace-scene");
  const prompt = page.getByTestId("dirty-close-dialog");
  for (;;) {
    if (await prompt.isVisible()) {
      if (!discardUnsaved) {
        throw new Error(`Opening ${scene} asked to Save or Discard unsaved documents: ${await prompt.innerText()}`);
      }
      await page.getByTestId("dirty-discard").click();
      await expect(prompt).toHaveCount(0, { timeout: Math.max(1_000, deadline - Date.now()) });
      return;
    }
    if (await workspace.isVisible()) return;
    if (Date.now() > deadline) return;
    await page.waitForTimeout(100);
  }
}

/**
 * Open a FeatureTest scene and wait for its viewport to finish loading. A
 * loading-deadline miss on a slow software-GL runner is retried once and
 * counted; a second failure fails the route. `discardUnsaved` answers the
 * Unsaved Documents prompt with Discard instead of failing on it.
 */
export async function openFeatureTestScene(
  page: Page,
  scene: FeatureTestSceneName,
  timeout = SCENE_OPEN_MS,
  options: { discardUnsaved?: boolean } = {},
): Promise<{ readyMs: number; loadRetries: number }> {
  const started = Date.now();
  await openAssetFromBrowser(page, FEATURE_TEST_SCENES[scene]);
  await awaitSceneOpenPrompt(page, scene, options.discardUnsaved === true, started + timeout);
  await expect(page.getByTestId("document-workspace-scene")).toBeVisible({
    timeout: Math.max(1_000, started + timeout - Date.now()),
  });
  const panel = page.getByTestId("viewport-panel");
  await expect(page.getByTestId("viewport-canvas")).toBeVisible({ timeout });
  const retry = page.getByTestId("scene-loading-dialog").getByRole("button", { name: "Retry" });
  let loadRetries = 0;
  for (;;) {
    if ((await panel.getAttribute("data-scene-ready")) === "true" && (await panel.getAttribute("aria-busy")) === "false") break;
    if (await retry.isVisible()) {
      expect(loadRetries, `${scene} failed to load after a retry`).toBe(0);
      loadRetries += 1;
      await retry.click();
    }
    expect(Date.now() - started, `${scene} did not load within ${timeout} ms`).toBeLessThan(timeout);
    await page.waitForTimeout(250);
  }
  return { readyMs: Date.now() - started, loadRetries };
}

/** Wait until background KTX2 encodes finish so measurements see final GPU textures. */
export async function waitForTextureEncodes(page: Page, timeout = LONG_MS): Promise<number> {
  const started = Date.now();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (globalThis as unknown as { __hapticTest?: { pendingTextureEncodes: () => string[] } })
              .__hapticTest?.pendingTextureEncodes().length ?? -1,
        ),
      { timeout, intervals: [500, 1000, 2000] },
    )
    .toBe(0);
  return Date.now() - started;
}

/** Waits until no Content Browser thumbnail capture is queued or running on the shared Engine; returns the wait. */
export async function waitForThumbnails(page: Page, timeout = LONG_MS): Promise<number> {
  const started = Date.now();
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (globalThis as unknown as { __hapticTest?: { thumbnailsBusy: () => boolean } }).__hapticTest?.thumbnailsBusy() ?? null,
        ),
      { timeout, intervals: [500, 1000, 2000] },
    )
    .toBe(false);
  return Date.now() - started;
}
