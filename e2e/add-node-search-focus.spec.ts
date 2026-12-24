import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";
/** Where the review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

async function openGraph(page: Page): Promise<Locator> {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: {} }],
    edges: [],
  };
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="begin"]')).toBeVisible({ timeout: 15_000 });
  return editor;
}

/** A point on the empty canvas, below and left of Begin Play, which the graph centres. */
async function emptyCanvasPoint(editor: Locator): Promise<{ x: number; y: number }> {
  const box = (await editor.boundingBox())!;
  return { x: box.x + box.width * 0.3, y: box.y + box.height * 0.75 };
}

async function closeMenu(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
}

test("the Add Node menu focuses its search however it opens on a desktop pointer", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openGraph(page);
  const search = page.getByTestId("node-palette-search");

  // The full menu from the Add Node button.
  await editor.getByTestId("graph-add-node").click();
  await expect(page.getByTestId("node-palette")).toHaveAttribute("data-presentation", "panel");
  await expect(search).toBeFocused();
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/add-node-full-focused.png` });
  await page.keyboard.type("Print");
  await expect(search).toHaveValue("Print");
  await closeMenu(page);

  // The context menu from a right-click on the empty canvas.
  let point = await emptyCanvasPoint(editor);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(page.getByTestId("node-palette")).toHaveAttribute("data-presentation", "popup");
  await expect(search).toBeFocused();
  // Outside the docks the menu follows the page: the default theme declares itself dark, or the browser draws the
  // list's scrollbar and its other native parts light.
  await expect(page.getByTestId("node-palette-body")).toHaveCSS("color-scheme", "dark");
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/add-node-context-focused.png` });
  await closeMenu(page);

  // A double-click on the empty canvas.
  point = await emptyCanvasPoint(editor);
  await page.mouse.dblclick(point.x, point.y);
  await expect(page.getByTestId("node-palette")).toHaveAttribute("data-presentation", "popup");
  await expect(search).toBeFocused();
  await closeMenu(page);

  // A wire released on the empty canvas.
  const handle = editor.locator('.react-flow__node[data-id="begin"] [data-handleid="execOut"]');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  point = await emptyCanvasPoint(editor);
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("node-palette")).toHaveAttribute("data-presentation", "popup");
  await expect(search).toBeFocused();
  await closeMenu(page);
});

test("the graph has the focus back once the Add Node menu it opened closes, and its keys act on the added node", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openGraph(page);
  const nodes = editor.locator(".react-flow__node");
  await expect(nodes).toHaveCount(1);
  const point = await emptyCanvasPoint(editor);
  await page.mouse.dblclick(point.x, point.y);
  await expect(page.getByTestId("node-palette-search")).toBeFocused();
  await closeMenu(page);
  await expect(editor).toBeFocused();

  // Picked with the mouse, so the last press was in the menu and not on the canvas.
  await page.mouse.dblclick(point.x, point.y);
  await expect(page.getByTestId("node-palette-search")).toBeFocused();
  await page.keyboard.type("Delay");
  await page.getByTestId("node-palette-item-timers.delay").click();
  await expect(nodes).toHaveCount(2);
  await expect(editor).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(nodes).toHaveCount(1);

  // The button that opened the full menu keeps the focus.
  await editor.getByTestId("graph-add-node").click();
  await closeMenu(page);
  await expect(editor.getByTestId("graph-add-node")).toBeFocused();
});

/** Compact Mode on every load: a touch screen keeps the desktop density. */
async function setCompactMode(page: Page, compactMode: boolean): Promise<void> {
  await page.addInitScript(([key, value]) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, compactMode: value }));
    } catch {
      // Frames without storage (about:blank) keep their defaults.
    }
  }, ["haptic:engine-settings", compactMode] as const);
}

for (const compactMode of [true, false]) {
  test(`on a touch screen ${compactMode ? "in Compact Mode the Add Node menu focuses its search" : "in the touch layout the Add Node menu leaves its search unfocused"}`, {
    tag: IPAD_TEST_TAG,
  }, async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Taps need a touch screen.");
    test.setTimeout(120_000);
    await setCompactMode(page, compactMode);
    const editor = await openGraph(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("touch-ui"))).toBe(!compactMode);
    const search = page.getByTestId("node-palette-search");
    const menu = page.getByTestId("node-palette");
    const expectFocus = async () => {
      if (compactMode) {
        await expect(search).toBeFocused();
      } else {
        await expect(menu).toBeVisible();
        await expect(search).not.toBeFocused();
      }
    };

    // The full menu from a tap on Add Node.
    const button = (await editor.getByTestId("graph-add-node").boundingBox())!;
    await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
    await expect(menu).toHaveAttribute("data-presentation", "panel");
    await expectFocus();
    await closeMenu(page);

    // The context menu from a double-tap on the empty canvas.
    const point = await emptyCanvasPoint(editor);
    await page.touchscreen.tap(point.x, point.y);
    await page.touchscreen.tap(point.x, point.y);
    await expect(menu).toHaveAttribute("data-presentation", "popup");
    await expectFocus();
  });
}
