import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import type { SerializedGraph } from "../../packages/core/src/index.ts";
import { openAssetFromBrowser, openTestProject } from "../../e2e/open-test-project";

/**
 * The pictures of the keyboard wiring prototype, each a capture of the running editor at 1280 by 720, driven by the
 * keyboard alone once the graph is open.
 */
const GRAPH_PATH = "assets/Mannequin.class.hasset";
const picture = (name: string) => fileURLToPath(new URL(`./${name}.png`, import.meta.url));

/** Begin Play runs the first Print String; a Delay, a second Print String and two value nodes stand unwired. */
const GRAPH: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 60 }, data: {} },
    { id: "print", type: "debug.printString", position: { x: 460, y: 60 }, data: {} },
    { id: "delay", type: "timers.delay", position: { x: 900, y: 60 }, data: {} },
    { id: "print-again", type: "debug.printString", position: { x: 900, y: 280 }, data: {} },
    { id: "time", type: "time.getGameTimeSeconds", position: { x: 80, y: 360 }, data: {} },
    { id: "concat", type: "string.concat", position: { x: 80, y: 500 }, data: {} },
  ],
  edges: [{ id: "run", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" }],
};

async function openGraph(page: Page) {
  await openTestProject(page);
  const installed = await page.evaluate(
    (graph) => (globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } })
      .__hapticTest.setMainGraphContent(graph),
    GRAPH,
  );
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator(".react-flow__node")).toHaveCount(GRAPH.nodes.length);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(1);
  return editor;
}

/** Tab from the graph's first button until the node named `name` has the focus. */
async function tabToNode(page: Page, name: string) {
  const node = page.getByTestId("graph-editor").getByRole("group", { name, exact: true }).first();
  await page.getByTestId("graph-add-node").focus();
  for (let presses = 0; presses < 40 && !(await node.evaluate((element) => element === document.activeElement)); presses++)
    await page.keyboard.press("Tab");
  await expect(node).toBeFocused();
  return node;
}

async function arrowToMenuItem(page: Page, name: RegExp) {
  const item = page.getByRole("menuitem", { name });
  for (let presses = 0; presses < 20 && !(await item.evaluate((element) => element === document.activeElement)); presses++)
    await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
}

/** The screen once it has stopped changing: tooltips of the buttons Tab passed are gone and the popup has drawn. */
async function capture(page: Page, name: string) {
  await page.waitForTimeout(700);
  await page.screenshot({ path: picture(name) });
}

test("the dark theme: focus, the node's menu, Connect to, Disconnect", async ({ page }) => {
  const editor = await openGraph(page);
  const links = editor.locator(".react-flow__edge");
  const menu = page.getByTestId("graph-link-menu");
  const search = page.getByTestId("graph-link-menu-search");
  const notice = page.getByTestId("graph-notice");

  const print = await tabToNode(page, "Print String");
  await capture(page, "01-node-with-keyboard-focus");

  await page.keyboard.press("Shift+F10");
  await arrowToMenuItem(page, /^Connect to…/);
  await capture(page, "02-node-menu-connect-to-and-disconnect");

  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  await expect(search).toBeFocused();
  await capture(page, "03-connect-to-step-one-pins-of-the-node");

  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Connect to" })).toBeVisible();
  await capture(page, "04-connect-to-step-two-compatible-pins");

  await page.keyboard.type("delay");
  await expect(menu.getByRole("treeitem", { level: 2 })).toHaveCount(1);
  await capture(page, "05-connect-to-step-two-filtered-by-typing");

  await page.keyboard.press("Enter");
  await expect(links).toHaveCount(2);
  await expect(print).toBeFocused();
  await expect(notice).toBeVisible();
  await capture(page, "06-graph-after-the-connection");

  // The message has gone before the next list opens.
  await expect(notice).toHaveCount(0, { timeout: 10_000 });
  await page.keyboard.press("Shift+F10");
  await arrowToMenuItem(page, /^Disconnect…/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Disconnect" })).toBeVisible();
  await expect(search).toBeFocused();
  await capture(page, "07-disconnect-list-of-the-node-links");

  await page.keyboard.press("Enter");
  await expect(links).toHaveCount(1);
  await expect(print).toBeFocused();
  await expect(notice).toBeVisible();
  await capture(page, "08-graph-after-the-disconnection");

  // One more of step two, for a pin that connects through a conversion node.
  await expect(notice).toHaveCount(0, { timeout: 10_000 });
  await page.keyboard.press("Alt+k");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  await page.keyboard.type("in string");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("graph-link-menu-subject")).toHaveText("Print String › In String");
  await capture(page, "10-connect-to-step-two-with-a-conversion");
});

test("Haptic White: Connect to, step two", async ({ page }) => {
  await page.addInitScript((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, editorTheme: "haptic-white" }));
    } catch {
      // Frames without storage keep their defaults.
    }
  }, "haptic:engine-settings");
  await openGraph(page);
  await tabToNode(page, "Print String");
  await page.keyboard.press("Alt+k");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  await page.keyboard.type("in string");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("graph-link-menu-subject")).toHaveText("Print String › In String");
  await capture(page, "09-connect-to-step-two-haptic-white");
});

test("Add Node at the end of Connect to", async ({ page }) => {
  await openGraph(page);
  const editor = page.getByTestId("graph-editor");
  const row = page.getByTestId("graph-link-menu-item-add-node");
  await tabToNode(page, "Concat");
  await page.keyboard.press("Alt+k");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  // The first pin listed is the output.
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("graph-link-menu-subject")).toHaveText("Concat › Out");
  await expect(row).toBeVisible();
  await capture(page, "11-step-two-ends-with-add-node");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // No node here takes or gives a Color.
  await tabToNode(page, "Print String");
  await page.keyboard.press("Alt+k");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  await page.keyboard.type("color");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("graph-link-menu-subject")).toHaveText("Print String › Color");
  await expect(page.getByTestId("graph-link-menu").getByRole("treeitem")).toHaveCount(1);
  await capture(page, "12-step-two-where-no-pin-fits");

  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-palette-search")).toBeFocused();
  await capture(page, "13-add-node-for-the-chosen-pin");
  await page.keyboard.type("Make Color");
  await expect(page.getByRole("treeitem", { name: /^Make Color/, selected: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(editor.getByRole("group", { name: "Make Color", exact: true })).toBeFocused();
  await expect(page.getByTestId("graph-notice")).toBeVisible();
  await capture(page, "14-graph-after-a-node-was-added");
});
