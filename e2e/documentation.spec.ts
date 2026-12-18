import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, waitForSceneViewportReady } from "./open-test-project";

async function shot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

function docsFrame(page: Page) {
  return page.frameLocator('[data-testid="documentation-frame"]');
}

test("Documentation opens the bundled site in a tab, follows the theme and opens a node's page", async ({ page }) => {
  await openMinimalTestProject(page);

  // Settings > Documentation opens the bundled home page in a Documentation tab.
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("documentation").click();
  const workspace = page.getByTestId("document-workspace-documentation");
  await expect(workspace).toBeVisible();
  const frame = page.getByTestId("documentation-frame");
  await expect(frame).toHaveAttribute("src", /\/docs\/index\.html$/);
  await expect(docsFrame(page).locator("html.haptic-embedded")).toHaveCount(1);
  await expect(docsFrame(page).locator(".haptic-home")).toBeVisible();
  await expect(page.getByTestId("documentation-title")).not.toBeEmpty();
  await expect(page.getByTestId("documentation-home")).toBeDisabled();

  // The page follows the editor's theme, and changes with it.
  const dark = await page.evaluate(
    () => getComputedStyle(document.documentElement).colorScheme.trim() !== "light",
  );
  await expect(docsFrame(page).locator("html")).toHaveClass(dark ? /\bdark\b/ : /^(?!.*\bdark\b)/);
  await shot(page, dark ? "docs-home-dark" : "docs-home-light");
  await page.evaluate((light) => {
    document.documentElement.style.colorScheme = light ? "light" : "dark";
  }, dark);
  await expect(docsFrame(page).locator("html")).toHaveClass(dark ? /^(?!.*\bdark\b)/ : /\bdark\b/);
  await shot(page, dark ? "docs-home-light" : "docs-home-dark");
  await page.evaluate(() => document.documentElement.style.removeProperty("color-scheme"));

  // A site link stays in the tab and joins its history.
  await docsFrame(page).locator('a[href*="/scripting/"]').first().click();
  await expect(docsFrame(page).locator(".VPDoc")).toBeVisible();
  await expect(page.getByTestId("documentation-back")).toBeEnabled();
  await page.getByTestId("documentation-back").click();
  await expect(docsFrame(page).locator(".haptic-home")).toBeVisible();

  // Add Node rows show the descriptions from the node pages.
  await page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').click();
  await page.locator('[data-asset-path="assets/main.class.hasset"]').dblclick();
  await page.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill("Branch");
  const item = page.locator('[data-testid^="node-palette-item-"]').filter({ hasText: /^Branch/ }).first();
  await expect(item).toBeVisible();
  await item.hover();
  await shot(page, "add-node-descriptions");
  await item.click();
  const node = page.getByTestId("graph-panel").locator(".react-flow__node").filter({ hasText: "Branch" }).first();
  await expect(node).toBeVisible();

  // The node's context menu offers Open Documentation.
  await node.click({ button: "right" });
  const menuItem = page.getByTestId("open-documentation");
  await expect(menuItem).toBeVisible();
  await shot(page, "node-context-menu");
  await page.keyboard.press("Escape");
  await expect(menuItem).toHaveCount(0);

  // Alt+Click opens the node's page in the Documentation tab.
  await node.click({ modifiers: ["Alt"] });
  await expect(workspace).toBeVisible();
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/Branch/);
  await expect(page.getByTestId("documentation-title")).toHaveText(/Branch/);
  await shot(page, "node-page-alt-click");

  // F1 in Add Node opens the highlighted row's page; the menu closes and the page takes focus.
  await page.locator('[data-testid="document-tab"][data-document-kind="graph"]').click();
  await page.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill("Make Array");
  await expect(page.locator('[data-testid^="node-palette-item-"]').first()).toBeVisible();
  await page.keyboard.press("F1");
  await expect(page.getByTestId("node-palette-search")).toHaveCount(0);
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/Make Array/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("documentation-frame");
  // A list pin's glyph, drawn with the editor's own pin components.
  await expect(docsFrame(page).locator(".haptic-node-preview [data-pin-shape='list']").first()).toBeVisible();
  await shot(page, "node-page-list-pin");
});

test("Open Documentation is offered on Inspector rows and assets, and its click shortcut is in Keybinds", async ({ page }) => {
  await openMinimalTestProject(page);
  await openMainScene(page);
  await page.getByTestId("scene-outliner-panel").getByRole("treeitem", { name: /^Actor/ }).first().click();
  const row = page.locator("[data-testid^='component-card-'] [data-property-row-id]").first();
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "inspector-row-menu");
  await page.getByTestId("open-documentation").click();
  await expect(page.getByTestId("document-workspace-documentation")).toBeVisible();
  await expect(docsFrame(page).locator(".VPDoc h1").first()).toBeVisible();

  await page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').click();
  await page.locator('[data-asset-path="assets/main.scene.hasset"]').click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "content-browser-asset-menu");
  await page.keyboard.press("Escape");

  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-keybinds").click();
  const record = page.getByTestId("keybind-record-help.openDocumentation");
  await record.scrollIntoViewIfNeeded();
  // The page reports the host's platform (playwright.config.ts): Alt is labelled Option on a Mac.
  await expect(record).toContainText(process.platform === "darwin" ? "Option+Click" : "Alt+Click");
  await expect(page.getByTestId("keybind-record-help.openDocumentationForSelection")).toContainText("F1");
  await shot(page, "keybinds-open-documentation");

  // Open Documentation from a Settings heading closes Settings and leaves focus with the page.
  // Scrolled into view first: a scroll under an open menu closes it.
  const title = page.getByTestId("settings-category-title");
  await title.scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
  await title.click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "settings-heading-menu");
  await page.getByTestId("open-documentation").click();
  await expect(page.getByTestId("engine-settings-modal")).toHaveCount(0);
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/Keyboard Shortcuts/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("documentation-frame");
  await shot(page, "settings-heading-page");
});

test("Timeline Inspector, Class settings and node settings rows open the sections that document them", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  const workspace = page.getByTestId("document-workspace-documentation");
  const sceneTab = page.locator('[data-testid="document-tab"][data-document-kind="scene"]');

  // A Timeline Inspector row opens the Timeline page's Inspector section from its menu.
  await page.keyboard.press("Shift+5");
  await waitForSceneViewportReady(page);
  await page.getByTestId("timeline-clips-new").click();
  await page.getByTestId("timeline-clips-list").getByRole("textbox").press("Enter");
  const loopMode = page.getByTestId("timeline-inspector-clip").locator('[data-property-row-id="timeline-clip-loop-mode"]');
  await loopMode.getByText("Loop Mode").click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "timeline-inspector-row-menu");
  await page.getByTestId("open-documentation").click();
  await expect(workspace).toBeVisible();
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/Timeline/);
  await expect(docsFrame(page).locator("h2#inspector")).toBeInViewport();
  await shot(page, "timeline-inspector-row-page");

  // With nothing selected, a Class's Actor Defaults rows open the Class page's Settings.
  await sceneTab.click();
  await page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').click();
  await page.locator('[data-asset-path="assets/main.class.hasset"]').dblclick();
  const hitEvents = page.getByTestId("inspector-actor-defaults").locator('[data-property-row-id="generateHitEvents"]');
  await hitEvents.getByText("Generate Hit Events").click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "class-defaults-row-menu");
  await page.getByTestId("open-documentation").click();
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/^Class/);
  await expect(docsFrame(page).locator("h2#settings")).toBeInViewport();
  await shot(page, "class-defaults-row-page");

  // A selected node's setting opens its page's Settings with the Open Documentation click.
  await page.locator('[data-testid="document-tab"][data-document-kind="graph"]').click();
  await page.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill("Print");
  await page.locator('[data-testid^="node-palette-item-"]').filter({ hasText: /^Print/ }).first().click();
  const node = page.getByTestId("graph-panel").locator(".react-flow__node").filter({ hasText: "Print" }).first();
  await node.click();
  const nodeState = page.getByTestId("inspector-node-state").getByText("Node State");
  await nodeState.click({ button: "right" });
  await expect(page.getByTestId("open-documentation")).toBeVisible();
  await shot(page, "node-settings-row-menu");
  await page.keyboard.press("Escape");
  await nodeState.click({ modifiers: ["Alt"] });
  await expect(workspace).toBeVisible();
  await expect(docsFrame(page).locator("h1").first()).toHaveText(/^Print/);
  await expect(docsFrame(page).locator("h2#settings")).toBeInViewport();
  await shot(page, "node-settings-row-page");
});
