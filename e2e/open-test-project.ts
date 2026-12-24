import { expect, type Page } from "@playwright/test";
import { applyScalabilityPatch, defaultScalabilitySettings, qualityPresetPatch, type QualityLevel } from "../packages/core/src/index";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";
import { saveAllIfEnabled } from "./save-all";

const PROJECT_BOOT_TIMEOUT_MS = 30_000;

/**
 * Phone specs run on the desktop user agent, where Compact Mode defaults on.
 * Turn it off on every load so they exercise the touch layout a phone gets.
 */
export async function enableTouchLayout(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, compactMode: false }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, "haptic:engine-settings");
}

/**
 * Tap to Connect Pins is off by default. Specs that wire graphs by tapping
 * one pin and then another turn it on for every load.
 */
export async function enableTapToConnect(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, graphTapToConnect: true }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, "haptic:engine-settings");
}

/**
 * The editor and Play draw with this device's Scalability at `level` on every load, for specs that measure what one
 * level draws, or need Play's images to come quickly on a software GPU (Low).
 */
export async function setDeviceScalability(page: Page, level: QualityLevel): Promise<void> {
  const chosen = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch(level));
  await page.addInitScript(({ key, scalability }) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, scalability }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, { key: "haptic:engine-settings", scalability: chosen });
}

/** The editor mounts beneath the splash before it accepts input. */
export async function waitForEditorInteractive(page: Page): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await expect(page.getByTestId("editor-chrome-bar")).toBeVisible({
    timeout: PROJECT_BOOT_TIMEOUT_MS,
  });
  await expect(page.locator(".haptic-loading")).toHaveCount(0, {
    timeout: PROJECT_BOOT_TIMEOUT_MS,
  });
}

/** Click the Homepage TestProject row. */
export async function clickListedTestProject(page: Page): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("open-listed-project-TestProject").click();
}

/** Homepage → Create Project dialog (named TestProject) → editor chrome.
 *  If TestProject is already listed (shared OPFS), open it instead of Create.
 */
export async function openTestProject(
  page: Page,
  path = "/?test=1",
): Promise<void> {
  await page.goto(path);
  // COI bootstrap can reload twice; wait before starting project creation.
  await page.waitForFunction(() => window.crossOriginIsolated, undefined, {
    timeout: 15_000,
  });
  await expect(page.getByTestId("homepage")).toBeVisible();
  const listed = page.getByTestId("open-listed-project-TestProject");
  if ((await listed.count()) > 0) {
    await listed.click();
    await waitForEditorInteractive(page);
    return;
  }
  await page.getByTestId("create-project").click();
  await expect(page.getByTestId("create-project-dialog")).toBeVisible();
  await page.getByTestId("create-project-empty").click();
  await page.getByTestId("create-project-name").fill("TestProject");
  await page.getByTestId("create-project-submit").click();
  await waitForEditorInteractive(page);
}

/** Click the homepage TestProject row after Close / reload, then wait for chrome. */
export async function openListedTestProject(page: Page): Promise<void> {
  await clickListedTestProject(page);
  await waitForEditorInteractive(page);
}

/** Submit Create when the name is free; otherwise dismiss and open the listed project. */
export async function submitCreateOrOpenListed(
  page: Page,
  listedName = "TestProject",
): Promise<void> {
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("create-project-name").fill(listedName);
  const submit = page.getByTestId("create-project-submit");
  if (await submit.isEnabled()) {
    await submit.click();
    return;
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("create-project-dialog")).toHaveCount(0);
  await page.getByTestId(`open-listed-project-${listedName}`).click();
}

/** Open the toolbar Windows menu; a no-op while it is open. */
export async function openWindowsMenu(page: Page): Promise<void> {
  const content = page.getByTestId("windows-menu-content");
  if (await content.isVisible()) return;
  await page.getByTestId("windows-menu").click();
  await expect(content).toBeVisible();
}

/** Close the toolbar Windows menu (Escape, then a click outside if a submenu kept it open). */
export async function closeWindowsMenu(page: Page): Promise<void> {
  const content = page.getByTestId("windows-menu-content");
  if (!(await content.isVisible())) return;
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  if (await content.isVisible()) {
    await page.mouse.click(12, 12);
  }
  await expect(content).toHaveCount(0);
}

/** Pick `guid` in an open asset picker and wait for the picker to close. */
export async function pickAsset(page: Page, pickerTestId: string, guid: string): Promise<void> {
  await expect(page.getByTestId(pickerTestId)).toBeVisible();
  await page.getByTestId(`search-item-${guid}`).click();
  await expect(page.getByTestId(pickerTestId)).toHaveCount(0);
}

/** Close a settings dialog with its Close button. */
export async function closeSettings(page: Page, testId = "settings-modal"): Promise<void> {
  await page
    .getByTestId(testId)
    .locator('[data-slot="dialog-close"]')
    .click();
  await expect(page.getByTestId(testId)).toHaveCount(0);
}

export async function openContentBrowser(page: Page): Promise<void> {
  const tab = page.locator(
    '[data-testid="document-tab"][data-document-kind="content-browser"]',
  );
  const select = tab.getByTestId("document-tab-select");
  if ((await select.count()) > 0) {
    await select.click();
  }
  await expect(
    page.getByTestId("document-workspace-content-browser"),
  ).toBeVisible();
}

/** Grid search is the current folder only; click the project assets root. */
export async function selectContentBrowserAssetsFolder(
  page: Page,
): Promise<void> {
  const tree = page.getByTestId("content-browser-folder-tree");
  // A phone-width editor has no folder tree: its Content Browser opens on the project's assets folder.
  if (await page.getByTestId("content-browser-browse-folders").isVisible()) return;
  await expect(tree).toBeVisible();
  await tree.evaluate((element) => {
    element.scrollTop = 0;
  });
  const assetsRow = page.getByTestId("tree-row-assets");
  await expect(assetsRow).toBeVisible();
  await assetsRow.click();
}

/**
 * New Asset closes and the asset opens in a tab of its own. Waits until that tab is the active one, so that it cannot
 * take the place of what a test opens next.
 */
export async function expectNewAssetOpened(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId("content-browser-new-asset-dialog")).toHaveCount(0);
  await expect(
    page.locator('[data-testid="document-tab"][data-active="true"]').filter({ hasText: name }),
  ).toBeVisible({ timeout: 30_000 });
}

/**
 * Create an authored asset from the Content Browser New Asset dialog.
 * `parentClass` picks the Class or Code parent (default Object for a Class, Actor for Code).
 *
 * A new asset stays unsaved until Save All or Auto-Save (2 minutes after
 * it was created, longer than a spec's next steps). When nothing else was unsaved
 * before it (Save All disabled), the helper saves it, so specs get a file on
 * disk as they would from an import; a spec with unsaved edits of its own
 * keeps them, and the new asset, unsaved. `save: false` always leaves the new
 * asset unsaved.
 */
export async function createContentBrowserAsset(
  page: Page,
  type: string,
  name: string,
  parentClass?: string,
  options: { save?: boolean } = {},
): Promise<void> {
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  const saveAll = page.getByTestId("save-all-project");
  await expect(saveAll).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  const saveAfter = options.save !== false && await saveAll.isDisabled();
  await page.getByTestId("content-browser-new-asset").click();
  await expect(page.getByTestId("new-asset-type-menu")).toBeVisible();
  await page.getByTestId("new-asset-type-menu-query").fill(type);
  await page.getByTestId(`search-item-${type}`).click();
  await page.getByTestId("new-asset-name").fill(name);
  if (parentClass) {
    await page
      // A Class's tree is Parent Class; a Code asset's is Parent.
      .getByRole("tree", { name: /^Parent( Class)?$/ })
      .getByTestId(`tree-row-${parentClass}`)
      .click();
  }
  await page.getByTestId("content-browser-new-asset-create").click();
  await expectNewAssetOpened(page, name);
  if (type === "Scene") {
    await expect(page.getByTestId("document-workspace-scene")).toBeVisible({
      timeout: 30_000,
    });
  }
  await expect(async () => {
    await openContentBrowser(page);
    await expect(page.getByTestId("content-browser-search")).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  await revealAssetTile(page, `[data-asset-path*="${name}."]`, name);
  await page.getByTestId("content-browser-search").fill("");
  if (saveAfter) await saveAllIfEnabled(page);
}

/**
 * New Asset → Folder in the Content folder, then the new tile's inline name
 * field (New Folder has no dialog). Leaves the Content folder open.
 */
export async function createContentBrowserFolder(
  page: Page,
  name: string,
): Promise<void> {
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  await page.getByTestId("content-browser-new-asset").click();
  await expect(page.getByTestId("new-asset-type-menu")).toBeVisible();
  await page.getByTestId("search-item-folder").click();
  const field = page.locator('[data-testid^="content-folder-rename-"]');
  await expect(field).toBeFocused();
  await field.fill(name);
  await field.press("Enter");
  await expect(field).toHaveCount(0);
  await expect(page.getByTestId(`content-folder-assets/${name}`)).toBeVisible({
    timeout: 15_000,
  });
}

/**
 * Grid search is the current folder only, and the windowed grid omits
 * off-screen tiles. Fill search until the tile is actually mounted (registry
 * refresh / virtualization races). Do not change the selected folder — nested
 * paths already navigated there.
 */
async function revealAssetTile(
  page: Page,
  selector: string,
  searchNeedle: string,
): Promise<void> {
  const tile = page.locator(selector).first();
  await expect(async () => {
    if (!(await tile.isVisible())) {
      await page.getByTestId("content-browser-search").fill(searchNeedle);
    }
    await expect(tile).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 15_000 });
}

/** Open an asset from Content Browser, activating the browser tab if it is hidden. */
export async function openAssetFromBrowser(
  page: Page,
  assetPath: string,
): Promise<void> {
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  const segments = assetPath.split("/");
  for (let index = 1; index < segments.length - 1; index += 1) {
    const folderPath = segments.slice(0, index + 1).join("/");
    const folderTile = page.getByTestId(`content-folder-${folderPath}`);
    if ((await folderTile.count()) > 0) {
      await folderTile.dblclick();
    }
  }
  const fileName = assetPath.split("/").pop() ?? assetPath;
  const searchNeedle = fileName.replace(/\.hasset$/, "").split(".")[0];
  const tile = page.locator(`[data-asset-path="${assetPath}"]`);
  await revealAssetTile(page, `[data-asset-path="${assetPath}"]`, searchNeedle);
  await tile.dblclick();
}

/**
 * The scene is ready and its Loading Scene dialog has gone. The dialog lets input through as soon as the scene is
 * ready, but it is drawn for about 0.2 s more while it fades, which a screenshot or a probe for dialogs would catch.
 */
export async function waitForSceneViewportReady(page: Page): Promise<void> {
  await expect(page.getByTestId("viewport-canvas")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute(
    "data-scene-ready",
    "true",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("scene-loading-dialog")).toHaveCount(0);
}

export async function openMainScene(page: Page): Promise<void> {
  const sceneTab = page.locator(
    '[data-testid="document-tab"][data-document-kind="scene"]',
  );
  if ((await sceneTab.count()) > 0) {
    const select = sceneTab.getByTestId("document-tab-select");
    if ((await select.count()) > 0) {
      await select.click();
    }
  } else {
    await openAssetFromBrowser(page, "assets/main.scene.hasset");
  }
  await expect(page.getByTestId("document-workspace-scene")).toBeVisible();
  await waitForSceneViewportReady(page);
}
