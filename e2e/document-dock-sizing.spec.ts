import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ viewport: { width: 1600, height: 900 } });

/** Optional folder for the proof screenshots. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";

const LAYER_PATH = "assets/Hud.scenelayer.hasset";
const LAYER_ID = `scene-layer:${LAYER_PATH}`;

async function projectFiles(layout?: Record<string, unknown>) {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  files.set(LAYER_PATH, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000071", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: createDefaultSceneLayer() as unknown as Record<string, unknown> }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  if (layout) files.set("layout.json", new TextEncoder().encode(JSON.stringify(layout)));
  return files;
}

/** The shown Viewport's share of its document workspace, across and down. */
async function viewportShare(page: Page, kind: "scene" | "scene-layer") {
  const workspace = page.getByTestId(`document-workspace-${kind}`);
  await expect(workspace).toBeVisible();
  const [box, viewport] = await Promise.all([workspace.boundingBox(), workspace.getByTestId("viewport-panel").boundingBox()]);
  return { width: viewport!.width / box!.width, height: viewport!.height / box!.height };
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function selectTab(page: Page, kind: "scene" | "scene-layer" | "content-browser") {
  await page.locator(`[data-testid="document-tab"][data-document-kind="${kind}"]`).getByTestId("document-tab-select").click();
  await expect(page.getByTestId(`document-workspace-${kind}`)).toBeVisible();
}

/**
 * The default Scene layout keeps 260 px for the Outliner and 300 px for the Inspector, so the Viewport takes about
 * two thirds of a 1600 px workspace and most of its height. A dock built while its tab was hidden shared both out
 * equally: a third of the width and half the height.
 */
function expectDefaultViewport(share: { width: number; height: number }) {
  expect(share.width).toBeGreaterThan(0.6);
  expect(share.height).toBeGreaterThan(0.65);
}

test("a Scene opened while another tab is chosen gets the default Viewport size when it is shown", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page, await projectFiles());
  await openAssetFromBrowser(page, MAIN_SCENE_FILE);
  // Choosing the Content Browser while the Scene loads leaves it behind that tab; a Scene tab stays mounted there.
  await page.evaluate(() => {
    const tab = document.querySelector('[data-testid="document-tab"][data-document-kind="content-browser"] .chrome-tab-label');
    (tab as HTMLElement).click();
  });
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="scene"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId("document-workspace-content-browser")).toBeVisible();

  await selectTab(page, "scene");
  await waitForSceneViewportReady(page);
  await shot(page, "scene-opened-behind-another-tab");
  expectDefaultViewport(await viewportShare(page, "scene"));
});

test("a Scene Layer keeps the default Viewport size when opened, after a window resize while hidden, and over a saved layout captured while hidden", async ({ page }) => {
  test.setTimeout(180_000);
  // Saved by a Scene Layer tab whose dock was laid out at 0 × 0: every window at its 100 px minimum.
  const leaf = (views: string[], id: string) => ({ type: "leaf", data: { views, activeView: views.at(-1), id }, size: 100 });
  const hiddenCapture = {
    grid: {
      root: { type: "branch", size: 100, data: [
        { type: "branch", size: 100, data: [leaf(["scene-outliner"], "2"), leaf(["scene-assets"], "3")] },
        { type: "branch", size: 100, data: [leaf(["viewport"], "1"), leaf(["output-log", "compiler-results"], "5")] },
        leaf(["scene-details"], "4"),
      ] },
      width: 100, height: 100, orientation: "HORIZONTAL",
    },
    panels: Object.fromEntries([
      ["viewport", "Viewport"], ["scene-outliner", "Outliner"], ["scene-assets", "Assets"], ["scene-details", "Inspector"],
      ["output-log", "Output Log"], ["compiler-results", "Compiler Results"],
    ].map(([id, title]) => [id, { id, contentComponent: id, title }])),
    activeGroup: "1",
  };
  await openMinimalTestProject(page, await projectFiles({
    tabOrder: [LAYER_ID], activeDocumentId: null, panelPlacements: {},
    documents: { [LAYER_ID]: { sceneMode: "design", design: hiddenCapture } },
  }));

  // The restored tab reads its asset, and builds its dock, when first chosen.
  await selectTab(page, "scene-layer");
  await waitForSceneViewportReady(page);
  await shot(page, "scene-layer-over-hidden-capture");
  expectDefaultViewport(await viewportShare(page, "scene-layer"));

  await selectTab(page, "content-browser");
  await page.setViewportSize({ width: 1100, height: 700 });
  await expect(page.getByTestId("document-workspace-content-browser")).toBeVisible();
  await page.setViewportSize({ width: 1600, height: 900 });
  await selectTab(page, "scene-layer");
  await expect.poll(async () => (await viewportShare(page, "scene-layer")).width).toBeGreaterThan(0.6);
  expectDefaultViewport(await viewportShare(page, "scene-layer"));
});

/** The Scene's Outliner, Viewport and Inspector widths, in whole pixels. */
async function sceneWindowWidths(page: Page) {
  return Promise.all(["scene-outliner-panel", "viewport-panel", "scene-details-panel"].map(async (id) =>
    Math.round((await page.getByTestId(id).boundingBox())?.width ?? 0)));
}

test("a Scene's side docks return to their widths after the window was phone sized", async ({ page }) => {
  test.setTimeout(180_000);
  const desktop = { width: 1600, height: 900 }, phone = { width: 390, height: 844 };
  const switcher = page.getByTestId("document-workspace-scene").getByTestId("phone-window-switcher");
  const selectMode = async (label: string) => {
    await page.getByTestId("scene-mode-select").click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(page.getByTestId("scene-mode-select")).toContainText(label);
  };
  await openMinimalTestProject(page, await projectFiles());
  await openAssetFromBrowser(page, MAIN_SCENE_FILE);
  await waitForSceneViewportReady(page);
  const before = await sceneWindowWidths(page);
  expectDefaultViewport(await viewportShare(page, "scene"));

  await page.setViewportSize(phone);
  await expect(switcher).toBeVisible();
  await page.setViewportSize(desktop);
  await expect.poll(() => sceneWindowWidths(page)).toEqual(before);

  // Behind another tab the dock has no size of its own while the window changes.
  await selectTab(page, "content-browser");
  await page.setViewportSize(phone);
  await expect(switcher).toHaveCount(1);
  await page.setViewportSize(desktop);
  await expect(switcher).toHaveCount(0);
  await selectTab(page, "scene");
  await expect.poll(() => sceneWindowWidths(page)).toEqual(before);

  // A mode change on the phone relays the dock there, for the phone's width and for the return.
  await page.setViewportSize(phone);
  await expect(switcher).toBeVisible();
  await selectMode("Landscape");
  await selectMode("Design");
  await expect.poll(async () => (await page.getByTestId("viewport-panel").boundingBox())?.width ?? 0).toBeGreaterThan(300);
  expect((await page.getByTestId("viewport-panel").boundingBox())!.width).toBeLessThanOrEqual(phone.width);
  await page.setViewportSize(desktop);
  await expect.poll(() => sceneWindowWidths(page)).toEqual(before);
});
