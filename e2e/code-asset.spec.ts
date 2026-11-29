import { expect, test, type Page } from "@playwright/test";
import { guidForPath } from "./material-graph";
import { createContentBrowserAsset, openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { saveAllIfEnabled } from "./save-all";

const CODE_PATH = "assets/Greeter.code.hasset";

/** The Code window's CodeMirror text. */
function codeSource(page: Page) {
  return page.getByTestId("code-source-panel").locator(".cm-content");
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

    // Type a print into beginPlay, under its super call (line 8 of the template, after the constructor).
    await codeSource(page).locator(".cm-line").nth(7).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText('this.print("Hello from Code", 30);');
    await expect(codeSource(page)).toContainText('this.print("Hello from Code", 30);');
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

    // Everything about the class is in its code: one Code window, with no Inspector.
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
  });
});
