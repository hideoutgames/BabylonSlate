import { compileGraph } from "./compile";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { guidForPath } from "./material-graph";
import { createContentBrowserAsset, enableTapToConnect, openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { saveAllIfEnabled } from "./save-all";

const CLASS_PATH = "assets/Knocked.class.hasset";

/** Begin Play prints what its own this.knock(2) returns; title() is sealed. */
const KNOCKER_SOURCE = `export default class Knocker extends Actor {
  override beginPlay() {
    super.beginPlay();
    this.print("Answer " + this.knock(2), 30);
  }

  knock(times: number): string {
    return "knock x" + times;
  }

  /** @sealed */
  title(): string {
    return "Knocker";
  }
}
`;

/** The Code tab's CodeMirror text. */
function codeSource(page: Page) {
  return page.getByTestId("code-asset-editor").locator(".cm-content");
}

async function selectCodeTab(page: Page): Promise<void> {
  const tab = page.locator('[data-testid="document-tab"][data-document-kind="code"]');
  // An active tab's label is `document-tab-active`, not `document-tab-select`.
  if ((await tab.getAttribute("data-active")) !== "true") await tab.getByTestId("document-tab-select").click();
  await expect(codeSource(page)).toBeVisible();
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

/** Clicks the canvas where no node or tool is, which focuses the graph and clears its selection. */
async function clickBlankCanvas(graph: Locator): Promise<void> {
  const pane = graph.locator(".react-flow__pane");
  const box = (await pane.boundingBox())!;
  await pane.click({ position: { x: box.width - 60, y: box.height - 60 }, force: true });
}

const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

async function shot(page: Page, name: string, testInfo: TestInfo): Promise<void> {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
}

test.describe("Overriding a Code method in a graph Class", () => {
  test.use({ deviceScaleFactor: 2 });
  test.beforeEach(async ({ page }) => {
    await enableTapToConnect(page);
  });

  test("the override menu lists a Code method but not a sealed one, the Code's own call runs the graph override, whose Call Parent runs the Code method, and sealing the method reports the override", async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await openTestProject(page);

    const codeTab = page.locator('[data-testid="document-tab"][data-document-kind="code"]');
    const saveCode = async () => {
      // The edit reaches the document before Save All writes it and its header.
      await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toBeVisible();
      await saveAllIfEnabled(page);
      await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toHaveCount(0);
    };

    // A Code class with an overridable knock and a sealed title.
    await createContentBrowserAsset(page, "Code", "Knocker", "Actor", { save: false });
    await selectCodeTab(page);
    await codeSource(page).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(KNOCKER_SOURCE);
    await expect(codeSource(page)).toContainText("/** @sealed */");
    await saveCode();

    // A graph Class extending it. Functions + lists Knock from the Code parent, but not the sealed Title.
    await createContentBrowserAsset(page, "Class", "Knocked", "Knocker");
    await openAssetFromBrowser(page, CLASS_PATH);
    const workspace = page.getByTestId("document-workspace-graph");
    await workspace.getByTestId("class-add-functions").click();
    const menu = page.getByTestId("add-function-menu");
    await expect(menu).toBeVisible();
    const knock = menu.getByTestId("search-item-function:Knocker:Knock");
    await expect(knock).toBeVisible();
    await expect(menu).toContainText("Parent: Knocker");
    await expect(menu.getByTestId("search-item-function:Knocker:Title")).toHaveCount(0);
    await shot(page, "override-picker", testInfo);
    await knock.click();

    // The override starts with Call Knock Parent between its Input and Output; Concat adds to the Code method's answer.
    const graph = workspace.getByTestId("graph-panel");
    const parent = graph.locator(".react-flow__node").filter({ hasText: "Call Knock Parent" });
    await expect(parent).toHaveCount(1, { timeout: 15_000 });
    const output = graph.locator(".react-flow__node").filter({ has: page.locator('[data-handleid="Return Value"][data-handlepos="left"]') }).filter({ hasNotText: "Call Knock Parent" });
    await expect(output).toHaveCount(1);
    await workspace.getByTestId("graph-add-node").click();
    await page.getByTestId("node-palette-search").fill("Concat");
    await page.getByTestId("node-palette-item-string.concat").click();
    await expect(page.getByTestId("node-palette")).toHaveCount(0);
    const append = graph.locator(".react-flow__node").filter({ hasText: "Concat" });
    await expect(append).toHaveCount(1);
    await connect(parent, "Return Value", append, "a");
    await connect(append, "out", output, "Return Value");
    const suffix = append.getByRole("textbox", { name: "B" });
    await suffix.fill(" from graph");
    await suffix.press("Enter");
    await expect(graph.locator(".react-flow__edge")).toHaveCount(5);
    // Nothing selected: Format lays the whole override out.
    await clickBlankCanvas(graph);
    await expect(graph.locator(".react-flow__node.selected")).toHaveCount(0);
    await workspace.getByTestId("graph-format").click();
    await workspace.getByRole("button", { name: "Size Graph to Fit" }).click();
    await shot(page, "override-graph", testInfo);
    await saveAllIfEnabled(page);

    // Placed and played: the Code's this.knock(2) ran the graph override, which ran the Code version first.
    await openMainScene(page);
    await page.getByTestId("outliner-add-actor").click();
    await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
    await page.getByTestId("place-actors-catalog-search").fill("Knocked");
    await page.getByTestId(`place-actors-item-asset-${await guidForPath(page, CLASS_PATH)}`).click();
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("print-overlay")).toContainText("Answer knock x2 from graph", { timeout: 30_000 });
    await shot(page, "override-play", testInfo);
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    // Sealing knock in the code makes the override an error the graph Class reports.
    await selectCodeTab(page);
    await codeSource(page).locator(".cm-line").nth(6).click();
    await page.keyboard.press("Home");
    await page.keyboard.insertText("/** @sealed */ ");
    await expect(codeSource(page)).toContainText(/\/\*\* @sealed \*\/\s+knock\(times: number\)/);
    await expect(codeTab.getByLabel("Unsaved Changes", { exact: true })).toBeVisible();
    await openAssetFromBrowser(page, CLASS_PATH);
    await clickBlankCanvas(graph);
    await compileGraph(page);
    // The open Code tab's text reports it before it is saved, and the saved header after.
    const sealed = workspace.getByTestId("compiler-result-row").filter({ hasText: "is sealed" });
    const message = "Knocker's Knock is sealed (@sealed in its code), so it cannot be overridden.";
    await expect(sealed).toContainText(message, { timeout: 20_000 });
    await selectCodeTab(page);
    await saveCode();
    await openAssetFromBrowser(page, CLASS_PATH);
    await clickBlankCanvas(graph);
    await expect(sealed).toContainText(message, { timeout: 20_000 });
    await shot(page, "override-sealed-diagnostic", testInfo);
  });
});
