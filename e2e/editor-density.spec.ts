import { openMinimalTestProject as openTestProject } from "./minimal-project";
import { expect, test, type Page } from "@playwright/test";
import { closeProjectViaSettings } from "./close-project";
import { createContentBrowserAsset, createContentBrowserFolder, openMainScene } from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

/** Selects exactly `tiles` with the Content Browser's Select mode, starting it afresh. */
async function selectContentTiles(
  page: Page,
  ...tiles: ReturnType<Page["locator"]>[]
): Promise<void> {
  const mode = page.getByTestId("content-browser-select-mode");
  if ((await mode.getAttribute("aria-label")) === "Cancel Selection") await mode.click();
  await mode.click();
  await expect(mode).toHaveAttribute("aria-label", "Cancel Selection");
  // A tile can already be selected (a new asset is selected when created), and a click would then deselect it.
  for (const tile of tiles) {
    if ((await tile.getAttribute("data-selected")) !== "true") await tile.click();
    await expect(tile).toHaveAttribute("data-selected", "true");
  }
}

test.describe("Editor density and IA", () => {

  test("Content Browser Filter menu toggles asset types", async ({ page }) => {
    await openTestProject(page);
    await page.getByTestId("content-browser-filter").click();
    await expect(page.getByTestId("content-browser-filter-menu")).toBeVisible();
    await page.getByTestId("content-browser-filter-Scene").click();
    await expect(
      page.locator('[data-asset-path="assets/main.class.hasset"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-asset-path="assets/main.scene.hasset"]'),
    ).toBeVisible();
  });

  test("Content Browser Sort menu orders asset tiles", async ({ page }) => {
    await openTestProject(page);
    const grid = page.getByTestId("content-browser-asset-grid");
    const classPath = "assets/main.class.hasset";
    const scenePath = "assets/main.scene.hasset";
    await expect(
      grid.locator(`[data-asset-path="${classPath}"]`),
    ).toBeVisible();
    await expect(
      grid.locator(`[data-asset-path="${scenePath}"]`),
    ).toBeVisible();

    async function assetPaths(): Promise<string[]> {
      return grid
        .locator("[data-asset-path]")
        .evaluateAll((tiles) =>
          tiles.map((tile) => tile.getAttribute("data-asset-path") ?? ""),
        );
    }

    async function folderTilesStayFirst(): Promise<void> {
      const kinds = await grid
        .locator("[data-asset-path], [data-folder-path]")
        .evaluateAll((tiles) =>
          tiles.map((tile) =>
            tile.hasAttribute("data-folder-path") ? "folder" : "asset",
          ),
        );
      const firstAsset = kinds.indexOf("asset");
      const lastFolder = kinds.lastIndexOf("folder");
      if (firstAsset >= 0 && lastFolder >= 0) {
        expect(lastFolder).toBeLessThan(firstAsset);
      }
    }

    async function chooseSort(mode: string): Promise<void> {
      const menu = page.getByTestId("content-browser-sort-menu");
      if (!(await menu.isVisible())) {
        await page.getByTestId("content-browser-sort").click();
        await expect(menu).toBeVisible();
      }
      await page.getByTestId(`content-browser-sort-${mode}`).click();
    }

    await chooseSort("type-asc");
    await expect
      .poll(async () => {
        const order = await assetPaths();
        return order.indexOf(scenePath) - order.indexOf(classPath);
      })
      .toBeGreaterThan(0);
    await folderTilesStayFirst();

    await chooseSort("type-desc");
    await expect
      .poll(async () => {
        const order = await assetPaths();
        return order.indexOf(classPath) - order.indexOf(scenePath);
      })
      .toBeGreaterThan(0);
    await folderTilesStayFirst();
  });

  test(
    "Focus hides the Outliner; Place Actors searches as you type, without a touch keyboard covering it",
    async ({ page }) => {
      await openTestProject(page);
      await page
        .locator('[data-asset-path="assets/main.scene.hasset"]')
        .dblclick();
      await expect(page.getByTestId("scene-outliner-panel")).toBeVisible({
        timeout: 15_000,
      });

      const dockTab = page
        .locator(".dockview-theme-haptic .dv-tab")
        .first();
      await expect(dockTab).toBeVisible();
      const dockBox = await dockTab.boundingBox();
      expect(dockBox).not.toBeNull();
      const coarse = await page.evaluate(
        () => window.matchMedia("(pointer: coarse)").matches,
      );
      expect(dockBox!.height).toBeGreaterThanOrEqual(coarse ? 26 : 18);

      // The Viewport stays open in Focus, so leaving Focus keeps it mounted
      // rather than rebuilding its canvas and reloading the Scene.
      const viewportCanvas = page.getByTestId("viewport-canvas");
      await expect(viewportCanvas).toBeVisible();
      await viewportCanvas.evaluate((canvas) => {
        canvas.dataset.focusProbe = "kept";
      });

      const focus = page.getByTestId("focus-layout");
      await expect(focus).toBeEnabled();
      await focus.click();
      await expect(focus).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("scene-outliner-panel")).not.toBeVisible();

      await focus.click();
      await expect(focus).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("scene-outliner-panel")).toBeVisible();
      await expect(viewportCanvas).toHaveAttribute("data-focus-probe", "kept");

      await page.getByTestId("outliner-add-actor").click();
      await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
      const search = page.getByTestId("place-actors-catalog-search");
      if (coarse) await expect(search).not.toBeFocused();
      else await expect(search).toBeFocused();
      await expect(page.getByTestId("place-actors-catalog-body")).toBeVisible();
    },
  );

  test("homepage project cards edit their identity and keep it after reopening", async ({
    page,
  }) => {
    await openTestProject(page);
    await saveAllIfEnabled(page);
    // Settle launcher entrance motion so menu hit testing is deterministic.
    await page.addStyleTag({
      content:
        ".homepage-library-view, .homepage-gallery-item { animation: none !important; }",
    });
    await closeProjectViaSettings(page);
    await expect(page.getByTestId("homepage")).toBeVisible();

    const listed = page.getByTestId("open-listed-project-TestProject");
    await expect(listed).toContainText("TestProject");
    const listedBox = await listed.boundingBox();
    expect(listedBox).not.toBeNull();
    await listed.click({
      button: "right",
      position: { x: listedBox!.width - 64, y: listedBox!.height / 2 },
    });
    await expect(page.getByTestId("homepage-project-menu")).toBeVisible();
    await expect(page.getByTestId("homepage-project-menu")).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByTestId("homepage-project-open")).toBeVisible();
    await expect(page.getByTestId("homepage-project-rename")).toBeVisible();
    await expect(page.getByTestId("homepage-project-remove")).toBeVisible();

    await page.getByTestId("homepage-project-rename").click();
    await expect(page.getByTestId("homepage-rename-dialog")).toBeVisible();
    await expect(page.getByTestId("create-project-empty")).toHaveCount(0);
    await page.getByTestId("homepage-rename-input").fill("Renamed Game");
    await page.getByRole("button", { name: "Violet", exact: true }).click();
    await page.getByTestId("homepage-rename-confirm").click();
    await expect(listed).toContainText("Renamed Game");
    await expect(listed.locator(".homepage-project-cover")).toHaveAttribute(
      "data-color",
      "violet",
    );

    const openProject = listed.getByRole("button", {
      name: "Open Project Renamed Game",
      exact: true,
    });
    await openProject.focus();
    await page.keyboard.press("Shift+F10");
    await expect(page.getByTestId("homepage-project-open")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(openProject).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("editor-chrome-bar")).toBeVisible();
    await expect(page.locator("[data-haptic-home-styles]")).toHaveCount(0);
    await closeProjectViaSettings(page);
    await expect(listed).toContainText("Renamed Game");
    await expect(listed.locator(".homepage-project-cover")).toHaveAttribute(
      "data-color",
      "violet",
    );
  });

  test("homepage project card trash action confirms Delete for OPFS", async ({
    page,
  }) => {
    await openTestProject(page);
    await saveAllIfEnabled(page);
    await closeProjectViaSettings(page);
    await expect(page.getByTestId("homepage")).toBeVisible();

    const listed = page.getByTestId("open-listed-project-TestProject");
    await expect(listed).toBeVisible();
    await listed
      .getByRole("button", { name: "Project Actions for TestProject" })
      .click();
    await page.getByTestId("homepage-project-remove").click();
    await expect(page.getByTestId("homepage-remove-dialog")).toBeVisible();
    await expect(page.getByTestId("homepage-remove-dialog")).toContainText(
      "Delete TestProject?",
    );
    await page.getByTestId("homepage-remove-cancel").click();
    await expect(listed).toBeVisible();

    await listed
      .getByRole("button", { name: "Project Actions for TestProject" })
      .click();
    await page.getByTestId("homepage-project-remove").click();
    await page.getByTestId("homepage-remove-confirm").click();
    await expect(listed).toHaveCount(0);
  });

  test("Save All is disabled when clean and shows a dirty dot after an edit", async ({
    page,
  }) => {
    await openTestProject(page);

    const saveAll = page.getByTestId("save-all-project");
    await expect(saveAll).toBeDisabled();
    await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);

    await page
      .locator('[data-asset-path="assets/main.scene.hasset"]')
      .dblclick();
    await expect(page.getByTestId("scene-outliner-panel")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("outliner-add-actor").click();
    await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
    await page.getByTestId("place-actors-item-shape-box").click();

    await expect(page.getByTestId("undo-document")).toBeEnabled();
    await expect(saveAll).toBeEnabled();
    await expect(page.getByTestId("save-all-dirty")).toBeVisible();
    await expect(saveAll).toHaveAttribute(
      "aria-label",
      "Save All (unsaved changes)",
    );
  });

  test(
    "Delete confirm lists selected folder path and asset name",
    async ({ page }) => {
      await openTestProject(page);
      await createContentBrowserFolder(page, "qa_folder");
      const folderTile = page.getByTestId("content-folder-assets/qa_folder");
      const sceneTile = page.locator(
        '[data-asset-path="assets/main.scene.hasset"]',
      );
      await expect(folderTile).toBeVisible({ timeout: 15_000 });
      await folderTile.click();
      await sceneTile.click({ modifiers: ["ControlOrMeta"] });
      await sceneTile.click({ button: "right" });
      await expect(page.getByTestId("context-menu-panel")).toBeVisible();
      await page.getByTestId("context-menu-backdrop").dispatchEvent("click");
      await expect(page.getByTestId("context-menu-panel")).toHaveCount(0);
      const deleteSelected = page.getByTestId(
        "content-browser-delete-selected",
      );
      await expect(deleteSelected).toHaveText(/Delete \(2\)/);
      await deleteSelected.click();
      const list = page.getByTestId("content-browser-delete-list");
      await expect(list).toBeVisible();
      // Each row shows the item name, then its project path; folders come first.
      // The minimal fixture names its main Scene asset "Main".
      const rows = list.locator("li");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toHaveText(
        /^qa_folder\s*assets\/qa_folder\s*0 Assets$/,
      );
      await expect(rows.nth(1)).toHaveText(
        /^Main\s*assets\/main\.scene\.hasset$/,
      );
      await page.getByTestId("content-browser-delete-cancel").click();
    },
  );

  test("New Asset refuses a name that already exists; Duplicate names the copy after the shown name", async ({
    page,
  }) => {
    await openTestProject(page);
    await page.getByTestId("content-browser-new-asset").click();
    await expect(page.getByTestId("new-asset-type-menu")).toBeVisible();
    await page.getByTestId("search-item-Scene").click();
    await expect(
      page.getByTestId("content-browser-new-asset-dialog"),
    ).toBeVisible();
    await expect(page.getByTestId("new-asset-name")).toHaveValue("");
    await expect(
      page.getByTestId("content-browser-new-asset-create"),
    ).toBeDisabled();
    await page.getByTestId("new-asset-name").fill("main");
    await expect(page.getByTestId("new-asset-name-taken")).toBeVisible();
    await expect(
      page.getByTestId("content-browser-new-asset-create"),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();

    const sceneTile = page.locator(
      '[data-asset-path="assets/main.scene.hasset"]',
    );
    await sceneTile.click({ button: "right" });
    await page.getByTestId("context-menu-item-duplicate").click();
    // The minimal project's Scene shows "Main" (its file is main.scene.hasset): the copy is "Main 2" in Main_2.
    await expect(
      page.locator('[data-asset-path="assets/Main_2.scene.hasset"]'),
    ).toBeVisible();
  });

  test("a slider row's number field shows the largest value it takes", async ({ page }) => {
    await openTestProject(page);
    await openMainScene(page);
    await page.evaluate(async () => {
      const hooks = (globalThis as unknown as { __hapticTest: { activeSceneContent(): { actors: { components: unknown[] }[] }; setActiveSceneContent(scene: unknown): Promise<boolean> } }).__hapticTest;
      const scene = structuredClone(hooks.activeSceneContent());
      scene.actors[0]!.components.push({ id: "sky", classId: "SkyboxComponent", properties: { sky: "cubemap", size: 1_000_000 } });
      await hooks.setActiveSceneContent(scene);
    });
    await page.locator('[data-testid^="tree-row-actor:"]').first().click();
    const size = page.locator('input[data-testid$="-sky-size"]');
    await expect(size).toHaveValue("1000000");
    const { shown, text } = await size.evaluate((input) => ({ shown: input.clientWidth, text: input.scrollWidth }));
    expect(shown).toBeGreaterThanOrEqual(text);
    // The slider keeps a track to drag along.
    expect((await page.locator('[data-testid$="-sky-size-slider"]').boundingBox())!.width).toBeGreaterThan(24);
  });

  test("multi-select Duplicate copies every asset as Name 2; mixed menu hides Show References", async ({
    page,
  }) => {
    await openTestProject(page);

    await createContentBrowserAsset(page, "Enum", "Alpha");
    await expect(
      page.locator('[data-asset-path="assets/Alpha.hasset"]'),
    ).toBeVisible();

    await createContentBrowserAsset(page, "Enum", "Beta");
    await expect(
      page.locator('[data-asset-path="assets/Beta.hasset"]'),
    ).toBeVisible();

    await selectContentTiles(
      page,
      page.locator('[data-asset-path="assets/Alpha.hasset"]'),
      page.locator('[data-asset-path="assets/Beta.hasset"]'),
    );
    await page
      .locator('[data-asset-path="assets/Beta.hasset"]')
      .click({ button: "right" });
    await expect(
      page.getByTestId("context-menu-item-show-references"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("context-menu-item-copy-asset-reference"),
    ).toHaveCount(0);
    await page.getByTestId("context-menu-item-duplicate").click();
    await expect(
      page.locator('[data-asset-path="assets/Alpha_2.hasset"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-asset-path="assets/Beta_2.hasset"]'),
    ).toBeVisible();

    await createContentBrowserFolder(page, "fx");
    await selectContentTiles(
      page,
      page.getByTestId("content-folder-assets/fx"),
      page.locator('[data-asset-path="assets/Alpha.hasset"]'),
    );
    await page
      .getByTestId("content-folder-assets/fx")
      .click({ button: "right" });
    await expect(page.getByTestId("context-menu-item-duplicate")).toBeVisible();
    await expect(
      page.getByTestId("context-menu-item-show-references"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("context-menu-item-copy-asset-reference"),
    ).toHaveCount(0);
  });
});
