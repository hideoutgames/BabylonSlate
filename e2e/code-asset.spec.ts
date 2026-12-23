import { expect, test, type Page } from "@playwright/test";
import { guidForPath } from "./material-graph";
import { createContentBrowserAsset, openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { saveAllIfEnabled } from "./save-all";

const CODE_PATH = "assets/Greeter.code.hasset";

/** The Code tab's CodeMirror text. */
function codeSource(page: Page) {
  return page.getByTestId("code-asset-editor").locator(".cm-content");
}

test.describe("Code assets", () => {
  test("a new Code class prints in Play, calls an engine function, and its parent is what its code's extends names", async ({ page }) => {
    test.setTimeout(240_000);
    await openTestProject(page);

    // New Asset: Code with a Class Name and Parent Actor. It opens, unsaved until Save All (or Auto-Save, minutes later).
    await createContentBrowserAsset(page, "Code", "Greeter", "Actor", { save: false });
    await expect(page.locator(`[data-asset-path="${CODE_PATH}"]`).getByTestId("content-item-unsaved")).toBeVisible();
    await page.locator('[data-testid="document-tab"][data-document-kind="code"]').getByTestId("document-tab-select").click();
    await expect(codeSource(page)).toContainText("export default class Greeter extends Actor {");
    // The tab is the editor itself: no inner dock or Code window, and the editor fills the tab's content.
    const workspace = page.getByTestId("document-workspace-code");
    await expect(workspace.locator(".dv-dockview, .dv-tab")).toHaveCount(0);
    await expect(workspace.getByRole("tab", { name: "Code" })).toHaveCount(0);
    const tabBox = (await workspace.boundingBox())!;
    const editorBox = (await page.getByTestId("code-asset-editor").boundingBox())!;
    for (const edge of ["x", "y", "width", "height"] as const) expect(Math.abs(editorBox[edge] - tabBox[edge]), edge).toBeLessThanOrEqual(1);

    // Type a print into beginPlay, under its super call (line 8 of the template, after the constructor).
    await codeSource(page).locator(".cm-line").nth(7).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText('this.print("Hello from Code", 30);');
    await expect(codeSource(page)).toContainText('this.print("Hello from Code", 30);');
    // Typing a name offers Engine (its namespaces build later); Escape leaves the text as typed.
    await page.keyboard.press("Enter");
    await page.keyboard.type("Eng");
    await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("Engine");
    await page.keyboard.press("Escape");
    for (let index = 0; index < "Eng".length; index++) await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    // An engine function, called as Engine.<Category>.<function>.
    await page.keyboard.press("Enter");
    await page.keyboard.insertText('this.print(Engine.String.toUpper("engine says hi"), 30);');
    await expect(codeSource(page)).toContainText("Engine.String.toUpper");
    await saveAllIfEnabled(page);
    await expect(page.locator(`[data-asset-path="${CODE_PATH}"]`).getByTestId("content-item-unsaved")).toHaveCount(0);

    // Place it in the main scene and Play.
    await openMainScene(page);
    await page.getByTestId("outliner-add-actor").click();
    await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
    await page.getByTestId("place-actors-catalog-search").fill("Greeter");
    await page.getByTestId(`place-actors-item-asset-${await guidForPath(page, CODE_PATH)}`).click();
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("print-overlay")).toContainText("Hello from Code", { timeout: 30_000 });
    await expect(page.getByTestId("print-overlay")).toContainText("ENGINE SAYS HI");
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    // Everything about the class is in its code: no Inspector.
    await page.locator('[data-testid="document-tab"][data-document-kind="code"]').getByTestId("document-tab-select").click();
    await expect(page.getByTestId("code-inspector-panel")).toHaveCount(0);
    await expect(codeSource(page)).toContainText("this.tickEnabled = true;");
    // Its parent is what extends names: an unknown name is a problem, a known one clears it.
    const extendsLine = codeSource(page).locator(".cm-line").first();
    await extendsLine.click();
    await page.keyboard.press("End");
    for (let index = 0; index < " Actor {".length; index++) await page.keyboard.press("Backspace");
    await page.keyboard.insertText(" Nowhere {");
    await expect(page.getByTestId("code-problems")).toContainText("Unknown parent Nowhere.");
    for (let index = 0; index < " Nowhere {".length; index++) await page.keyboard.press("Backspace");
    await page.keyboard.insertText(" Actor {");
    await expect(page.getByTestId("code-problems")).toHaveCount(0);
    await expect(codeSource(page)).toContainText("export default class Greeter extends Actor {");
    await expect(codeSource(page)).toContainText('this.print("Hello from Code", 30);');

    // A later edit of the saved asset saves too, and is there after the project opens again.
    await codeSource(page).locator(".cm-line").first().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("  saved = 2;");
    const codeTab = page.locator('[data-testid="document-tab"][data-document-kind="code"]');
    await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toBeVisible();
    await saveAllIfEnabled(page);
    await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toHaveCount(0);
    await page.reload();
    await openTestProject(page);
    await openAssetFromBrowser(page, CODE_PATH);
    await expect(codeSource(page)).toContainText("saved = 2;");
    await expect(codeSource(page)).toContainText('this.print("Hello from Code", 30);');
  });

  test("Save All's key right after typing in a Code tab saves the text when nothing else is unsaved", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await createContentBrowserAsset(page, "Code", "Greeter", "Actor");
    const codeTab = page.locator('[data-testid="document-tab"][data-document-kind="code"]');
    await codeTab.getByTestId("document-tab-select").click();
    await expect(codeSource(page)).toContainText("export default class Greeter extends Actor {");
    const saveAll = page.getByTestId("save-all-project");
    await saveAllIfEnabled(page);
    await expect(saveAll).toBeDisabled();

    // The typed line is still the editor's own draft (it commits after a pause) when the key arrives.
    await codeSource(page).locator(".cm-line").first().click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("  quick = 7;");
    await page.keyboard.press("ControlOrMeta+s");
    // Longer than the editor's own pause: nothing is left to commit and nothing is unsaved.
    await page.waitForTimeout(1_500);
    await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toHaveCount(0);
    await expect(saveAll).toBeDisabled();

    await page.reload();
    await openTestProject(page);
    await openAssetFromBrowser(page, CODE_PATH);
    await expect(codeSource(page)).toContainText("quick = 7;");
  });
});
