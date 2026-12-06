import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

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

type Point = { x: number; y: number };

async function openGraph(page: Page): Promise<Locator> {
  await openTestProject(page);
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), GRAPH);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="print"]')).toBeVisible({ timeout: 15_000 });
  await expect(editor).toHaveAttribute("data-graph-mode", "pointer");
  return editor;
}

async function center(locator: Locator): Promise<Point> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/** The screen point a quarter of the way along a wire's path. */
async function onWire(editor: Locator, edgeId: string): Promise<Point> {
  const path = editor.locator(`.react-flow__edge[data-id="${edgeId}"] path.react-flow__edge-path`);
  await expect(path).toHaveCount(1);
  return path.evaluate((element: SVGPathElement) => {
    const at = element.getPointAtLength(element.getTotalLength() / 4);
    const matrix = element.getScreenCTM()!;
    return { x: at.x * matrix.a + at.y * matrix.c + matrix.e, y: at.x * matrix.b + at.y * matrix.d + matrix.f };
  });
}

/** React Flow's viewport transform: pan offset (screen pixels) and zoom. */
function viewport(editor: Locator): Promise<{ x: number; y: number; zoom: number }> {
  return editor.locator(".react-flow__viewport").evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });
}

/** A node's graph position (flow units), from its own transform inside the viewport. */
function nodePosition(editor: Locator, nodeId: string): Promise<Point> {
  return editor.locator(`.react-flow__node[data-id="${nodeId}"]`).evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.e, y: matrix.f };
  });
}

/** The graph point under a screen point, from the viewport's transform and the pane's origin. */
async function flowPointAt(editor: Locator, screen: Point): Promise<Point> {
  const view = await viewport(editor);
  const pane = await editor.locator(".react-flow").boundingBox();
  expect(pane).not.toBeNull();
  return {
    x: (screen.x - pane!.x - view.x) / view.zoom,
    y: (screen.y - pane!.y - view.y) / view.zoom,
  };
}

/**
 * Two fingers: the first lands, optionally drags a little on its own, then the second lands and
 * both move apart (`spread` > 1) or together about their midpoint, and both lift.
 */
async function pinch(
  session: CDPSession,
  first: Point,
  second: Point,
  { spread, firstDrag = { x: 0, y: 0 } }: { spread: number; firstDrag?: Point },
) {
  const touch = (id: number, at: Point) => ({ id, x: at.x, y: at.y, radiusX: 1, radiusY: 1, force: 1 });
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touch(0, first)] });
  let a = first;
  const dragSteps = 4;
  if (firstDrag.x !== 0 || firstDrag.y !== 0) {
    for (let step = 1; step <= dragSteps; step++) {
      a = { x: first.x + (firstDrag.x * step) / dragSteps, y: first.y + (firstDrag.y * step) / dragSteps };
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touch(0, a)] });
    }
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [touch(0, a), touch(1, second)],
  });
  const mid = { x: (a.x + second.x) / 2, y: (a.y + second.y) / 2 };
  const steps = 10;
  for (let step = 1; step <= steps; step++) {
    const scale = 1 + ((spread - 1) * step) / steps;
    const at = (p: Point) => ({ x: mid.x + (p.x - mid.x) * scale, y: mid.y + (p.y - mid.y) * scale });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [touch(0, at(a)), touch(1, at(second))],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  return mid;
}

/** Nothing but the viewport changed: no node moved or got selected, no wire, menu or palette opened. */
async function expectGraphUntouched(
  page: Page,
  editor: Locator,
  before: { begin: Point; print: Point },
  selected = 0,
) {
  expect(await nodePosition(editor, "begin")).toEqual(before.begin);
  expect(await nodePosition(editor, "print")).toEqual(before.print);
  await expect(editor.locator(".react-flow__node.selected")).toHaveCount(selected);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(1);
  await expect(editor.locator(".react-flow__connectionline")).toHaveCount(0);
  await expect(editor.getByTestId("graph-marquee")).toHaveCount(0);
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
}

test.describe("graph pinch zoom", { tag: IPAD_TEST_TAG }, () => {
  test.use({ deviceScaleFactor: 2 });

  test("a pinch zooms about the fingers wherever they land: nodes, pins, wires or empty canvas", async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Pinches need a touch screen.");
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    const session = await page.context().newCDPSession(page);
    const print = editor.locator('.react-flow__node[data-id="print"]');
    const begin = editor.locator('.react-flow__node[data-id="begin"]');
    const positions = { begin: await nodePosition(editor, "begin"), print: await nodePosition(editor, "print") };

    // Both fingers on empty canvas (React Flow's own pinch): zooms once, about the fingers.
    const pane = (await editor.locator(".react-flow").boundingBox())!;
    const paneLeft = { x: pane.x + pane.width * 0.4, y: pane.y + pane.height - 60 };
    const paneRight = { x: pane.x + pane.width * 0.6, y: pane.y + pane.height - 60 };
    const paneMid = { x: pane.x + pane.width * 0.5, y: pane.y + pane.height - 60 };
    const paneAnchor = await flowPointAt(editor, paneMid);
    const zoomBeforePane = (await viewport(editor)).zoom;
    await pinch(session, paneLeft, paneRight, { spread: 1.5 });
    const zoomAfterPane = (await viewport(editor)).zoom;
    expect(zoomAfterPane / zoomBeforePane).toBeGreaterThan(1.35);
    expect(zoomAfterPane / zoomBeforePane).toBeLessThan(1.65);
    const paneAnchorAfter = await flowPointAt(editor, paneMid);
    expect(Math.abs(paneAnchorAfter.x - paneAnchor.x)).toBeLessThan(2);
    expect(Math.abs(paneAnchorAfter.y - paneAnchor.y)).toBeLessThan(2);
    await pinch(session, paneLeft, paneRight, { spread: 1 / 1.5 });
    await expectGraphUntouched(page, editor, positions);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/pinch-before.png`, animations: "disabled" });

    // Both fingers on one node: a pinch out zooms in by the spread, and the graph point under the
    // midpoint stays put.
    const printBox = (await print.boundingBox())!;
    const printMid = await center(print);
    const leftOnPrint = { x: printBox.x + printBox.width * 0.3, y: printMid.y };
    const rightOnPrint = { x: printBox.x + printBox.width * 0.7, y: printMid.y };
    const anchor = await flowPointAt(editor, printMid);
    const zoomBefore = (await viewport(editor)).zoom;
    await pinch(session, leftOnPrint, rightOnPrint, { spread: 1.6 });
    const zoomAfterOneNode = (await viewport(editor)).zoom;
    expect(zoomAfterOneNode / zoomBefore).toBeGreaterThan(1.45);
    expect(zoomAfterOneNode / zoomBefore).toBeLessThan(1.75);
    const anchorAfter = await flowPointAt(editor, printMid);
    expect(Math.abs(anchorAfter.x - anchor.x)).toBeLessThan(2);
    expect(Math.abs(anchorAfter.y - anchor.y)).toBeLessThan(2);
    await expectGraphUntouched(page, editor, positions);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/pinch-after-on-node.png`, animations: "disabled" });

    // One finger on each node: a pinch in zooms out.
    await pinch(session, await center(begin), await center(print), { spread: 0.6 });
    const zoomAfterTwoNodes = (await viewport(editor)).zoom;
    expect(zoomAfterTwoNodes).toBeLessThan(zoomAfterOneNode * 0.8);
    await expectGraphUntouched(page, editor, positions);

    // A finger on a pin and one on empty canvas: zooms, and draws no wire.
    const pin = await center(begin.locator('[data-handleid="execOut"]'));
    const zoomBeforePin = (await viewport(editor)).zoom;
    await pinch(session, pin, { x: pin.x + 40, y: pin.y + 160 }, { spread: 1.5 });
    const zoomAfterPin = (await viewport(editor)).zoom;
    expect(zoomAfterPin).toBeGreaterThan(zoomBeforePin * 1.2);
    await expectGraphUntouched(page, editor, positions);

    // A finger on a wire and one on a node.
    const zoomBeforeWire = (await viewport(editor)).zoom;
    await pinch(session, await onWire(editor, "x"), await center(print), { spread: 0.7 });
    const zoomAfterWire = (await viewport(editor)).zoom;
    expect(zoomAfterWire).toBeLessThan(zoomBeforeWire * 0.85);
    await expectGraphUntouched(page, editor, positions);
  });

  test("a second finger ends a node drag the first started: the node goes back and the pinch zooms", async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Pinches need a touch screen.");
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    const session = await page.context().newCDPSession(page);
    const print = editor.locator('.react-flow__node[data-id="print"]');
    const undo = page.getByTestId("undo-document");
    await expect(undo).toBeDisabled();
    const positions = { begin: await nodePosition(editor, "begin"), print: await nodePosition(editor, "print") };
    const title = await center(print.getByText("Print", { exact: true }));
    const zoomBefore = (await viewport(editor)).zoom;
    await pinch(session, title, { x: title.x + 120, y: title.y + 80 }, { spread: 1.5, firstDrag: { x: 30, y: 30 } });
    expect((await viewport(editor)).zoom).toBeGreaterThan(zoomBefore * 1.2);
    // The node is back where it began, and nothing was saved; the drag's start selected it, as any drag does.
    await expectGraphUntouched(page, editor, positions, 1);
    await expect(print).toHaveClass(/\bselected\b/);
    await expect(undo).toBeDisabled();

    // A wire the first finger is drawing ends with no action.
    const pin = await center(editor.locator('.react-flow__node[data-id="begin"] [data-handleid="execOut"]'));
    const zoomBeforeWire = (await viewport(editor)).zoom;
    await pinch(session, pin, { x: pin.x + 60, y: pin.y + 200 }, { spread: 0.7, firstDrag: { x: 40, y: 50 } });
    expect((await viewport(editor)).zoom).toBeLessThan(zoomBeforeWire * 0.85);
    await expectGraphUntouched(page, editor, positions, 1);
    await expect(undo).toBeDisabled();

    // A one-finger drag on the node still moves it.
    const titleNow = await center(print.getByText("Print", { exact: true }));
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [titleNow] });
    for (let step = 1; step <= 8; step++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: titleNow.x + 5 * step, y: titleNow.y + 5 * step }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => (await nodePosition(editor, "print")).x - positions.print.x).toBeGreaterThan(10);
    await expect(undo).toBeEnabled();
  });
});
