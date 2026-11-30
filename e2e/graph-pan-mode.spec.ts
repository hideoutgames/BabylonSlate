import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

// The before / after shots are reviewed by eye, so they are taken at the iPad's pixel ratio.
test.use({ deviceScaleFactor: 2 });

const GRAPH_PATH = "assets/Mannequin.class.hasset";
/** Where the review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

const GRAPH: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: {} },
    { id: "print", type: "debug.print", position: { x: 560, y: 120 }, data: {} },
  ],
  edges: [{ id: "x", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" }],
};

async function openPanGraph(page: Page): Promise<Locator> {
  await openTestProject(page);
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), GRAPH);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="print"]')).toBeVisible({ timeout: 15_000 });
  await editor.getByTestId("graph-tool-pan").click();
  await expect(editor).toHaveAttribute("data-graph-mode", "pan");
  return editor;
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/** The canvas pan offset (screen pixels), from React Flow's viewport transform. */
function viewportOffset(editor: Locator): Promise<{ x: number; y: number }> {
  return editor.locator(".react-flow__viewport").evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f };
  });
}

/** A node's graph position (flow units), from its own transform inside the viewport. */
function nodePosition(editor: Locator, nodeId: string): Promise<{ x: number; y: number }> {
  return editor.locator(`.react-flow__node[data-id="${nodeId}"]`).evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f };
  });
}

async function shot(editor: Locator, name: string, testInfo: TestInfo) {
  await editor.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
  if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
}

test("in Pan, a mouse drag that starts on a node or a pin pans the canvas and leaves the graph alone", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const editor = await openPanGraph(page);
  const print = editor.locator('.react-flow__node[data-id="print"]');
  const edges = editor.locator(".react-flow__edge");
  await expect(edges).toHaveCount(1);
  const nodeBefore = await nodePosition(editor, "print");
  const viewBefore = await viewportOffset(editor);
  await shot(editor, "pan-mode-before", testInfo);

  // A drag on the node's title pans by the drag; the node keeps its graph position and stays unselected.
  const start = await center(print.getByText("Print", { exact: true }));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 120, start.y + 90, { steps: 12 });
  await page.mouse.up();
  const viewAfter = await viewportOffset(editor);
  expect(Math.round(viewAfter.x - viewBefore.x)).toBe(-120);
  expect(Math.round(viewAfter.y - viewBefore.y)).toBe(90);
  expect(await nodePosition(editor, "print")).toEqual(nodeBefore);
  await expect(print).not.toHaveClass(/\bselected\b/);
  await expect(editor.getByTestId("graph-marquee")).toHaveCount(0);
  await shot(editor, "pan-mode-after-node-drag", testInfo);

  // A drag on a pin pans too and draws no wire.
  const pin = await center(editor.locator('.react-flow__node[data-id="begin"] [data-handleid="execOut"]'));
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.down();
  await page.mouse.move(pin.x + 80, pin.y + 40, { steps: 10 });
  await expect(editor.locator(".react-flow__connectionline")).toHaveCount(0);
  await page.mouse.up();
  const viewAfterPin = await viewportOffset(editor);
  expect(Math.round(viewAfterPin.x - viewAfter.x)).toBe(80);
  expect(Math.round(viewAfterPin.y - viewAfter.y)).toBe(40);
  await expect(edges).toHaveCount(1);
  await expect(page.getByTestId("node-palette")).toHaveCount(0);

  // A plain click still selects the node.
  const title = await center(print.getByText("Print", { exact: true }));
  await page.mouse.click(title.x, title.y);
  await expect(print).toHaveClass(/\bselected\b/);
});

test("in Pan, a one-finger drag that starts on a node or a pin pans the canvas and leaves the graph alone", {
  tag: IPAD_TEST_TAG,
}, async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "One-finger drags need a touch screen.");
  test.setTimeout(120_000);
  const editor = await openPanGraph(page);
  const print = editor.locator('.react-flow__node[data-id="print"]');
  const session = await page.context().newCDPSession(page);
  const swipe = async (from: { x: number; y: number }, delta: { x: number; y: number }) => {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let step = 1; step <= 8; step++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from.x + (delta.x * step) / 8, y: from.y + (delta.y * step) / 8 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const nodeBefore = await nodePosition(editor, "print");
  const viewBefore = await viewportOffset(editor);
  await swipe(await center(print.getByText("Print", { exact: true })), { x: -100, y: 60 });
  const viewAfter = await viewportOffset(editor);
  expect(Math.round(viewAfter.x - viewBefore.x)).toBe(-100);
  expect(Math.round(viewAfter.y - viewBefore.y)).toBe(60);
  expect(await nodePosition(editor, "print")).toEqual(nodeBefore);
  await expect(print).not.toHaveClass(/\bselected\b/);

  await swipe(await center(editor.locator('.react-flow__node[data-id="begin"] [data-handleid="execOut"]')), { x: 80, y: 40 });
  const viewAfterPin = await viewportOffset(editor);
  expect(Math.round(viewAfterPin.x - viewAfter.x)).toBe(80);
  expect(Math.round(viewAfterPin.y - viewAfter.y)).toBe(40);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
});
