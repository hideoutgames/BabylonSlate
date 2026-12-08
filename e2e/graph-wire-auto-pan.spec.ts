import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";
/** Where review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

/** Begin Play on the left and a Print far to its right, out of view until the canvas pans. */
const GRAPH: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 200 }, data: {} },
    { id: "print", type: "debug.print", position: { x: 3200, y: 160 }, data: {} },
  ],
  edges: [],
};

async function openGraph(page: Page): Promise<Locator> {
  await openTestProject(page);
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), GRAPH);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="begin"]')).toBeVisible({ timeout: 15_000 });
  return editor;
}

async function centre(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

function viewportTransform(editor: Locator): Promise<string> {
  return editor.locator(".react-flow__viewport").evaluate((element) => (element as HTMLElement).style.transform);
}

/** Polls until the canvas transform reads the same twice, 300 ms apart, and returns it. */
async function settledTransform(editor: Locator): Promise<string> {
  let last = await viewportTransform(editor);
  await expect
    .poll(async () => {
      const next = await viewportTransform(editor);
      const same = next === last;
      last = next;
      return same;
    }, { intervals: [300], timeout: 10_000 })
    .toBe(true);
  return last;
}

/** The client point where the dragged wire ends. */
function wireEnd(page: Page): Promise<Point | null> {
  return page.evaluate(() => {
    const path = document.querySelector<SVGPathElement>(".react-flow__connection-path");
    if (!path) return null;
    const end = path.getPointAtLength(path.getTotalLength());
    const matrix = path.getScreenCTM()!;
    return { x: end.x * matrix.a + end.y * matrix.c + matrix.e, y: end.x * matrix.b + end.y * matrix.d + matrix.f };
  });
}

async function expectWireEndAt(page: Page, pointer: Point) {
  await expect.poll(async () => {
    const end = await wireEnd(page);
    return end ? Math.round(Math.hypot(end.x - pointer.x, end.y - pointer.y)) : null;
  }).toBeLessThanOrEqual(2);
}

/** For review: a ring drawn at the pointer, so a screenshot shows whether the wire ends under it. */
async function screenshotWithPointerMark(page: Page, editor: Locator, pointer: Point, name: string) {
  if (!SHOT_DIR) return;
  await page.evaluate(({ x, y }) => {
    const mark = document.createElement("div");
    mark.id = "e2e-pointer-mark";
    mark.style.cssText = `position:fixed;left:${x - 9}px;top:${y - 9}px;width:18px;height:18px;border:2px solid #f0f;border-radius:50%;pointer-events:none;z-index:2147483647`;
    document.body.append(mark);
  }, pointer);
  await editor.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
  await page.evaluate(() => document.getElementById("e2e-pointer-mark")?.remove());
}

/** Waits, with the pointer held at the edge, until Print's input has panned into the middle of the canvas. */
async function panUntilPrintInView(editor: Locator, pane: Box) {
  const printIn = editor.locator('[data-id="print"] [data-handleid="execIn"]');
  await expect
    .poll(async () => {
      if ((await printIn.count()) === 0) return "unmounted";
      const box = await printIn.boundingBox();
      return box && box.x < pane.x + pane.width - 300 ? "in view" : "right of view";
    }, { intervals: [50], timeout: 30_000 })
    .toBe("in view");
  return printIn;
}

test.describe("a wire dragged to the canvas edge", () => {
  test.use({ deviceScaleFactor: 2 });

  test("pans while the pointer is at the edge, stops when it comes back, and connects to a pin that was out of view", async ({ page }) => {
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    await expect(editor.locator('.react-flow__node[data-id="print"]')).toHaveCount(0);
    const pane = (await editor.locator(".react-flow").boundingBox())!;
    const start = await centre(editor.locator('[data-id="begin"] [data-handleid="execOut"]'));
    const before = await viewportTransform(editor);

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const edge = { x: pane.x + pane.width - 4, y: start.y };
    await page.mouse.move(edge.x, edge.y, { steps: 20 });
    // The pointer rests at the edge; the canvas keeps panning until Print comes into view.
    await panUntilPrintInView(editor, pane);
    expect(await viewportTransform(editor)).not.toBe(before);

    const back = { x: pane.x + pane.width / 2, y: pane.y + pane.height - 60 };
    await page.mouse.move(back.x, back.y, { steps: 10 });
    const settled = await settledTransform(editor);
    await expectWireEndAt(page, back);
    await screenshotWithPointerMark(page, editor, back, "wire-auto-pan-mouse");

    const target = await centre(editor.locator('[data-id="print"] [data-handleid="execIn"]'));
    await page.mouse.move(target.x, target.y, { steps: 10 });
    expect(await viewportTransform(editor)).toBe(settled);
    await page.mouse.up();
    await expect(editor.locator(".react-flow__edge")).toHaveCount(1);
    const wire = await editor.locator(".react-flow__edge").evaluate((element) => element.getAttribute("aria-label") ?? element.getAttribute("data-id"));
    expect(wire).toContain("begin");
    expect(wire).toContain("print");
  });

  test("on touch, keeps following the finger after panning its pin out of view and ends on release", {
    tag: IPAD_TEST_TAG,
  }, async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Touch drags need a touch screen.");
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    const pane = (await editor.locator(".react-flow").boundingBox())!;
    const start = await centre(editor.locator('[data-id="begin"] [data-handleid="execOut"]'));
    const cdp: CDPSession = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", point: Point) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: point.x, y: point.y, id: 1 }] });
    const slide = async (from: Point, to: Point, steps: number) => {
      for (let step = 1; step <= steps; step += 1) {
        await touch("touchMove", { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps });
      }
    };

    await touch("touchStart", start);
    const edge = { x: pane.x + pane.width - 4, y: start.y };
    await slide(start, edge, 20);
    // By the time Print is in view, Begin Play is far out of view to the left; it stays mounted for the drag.
    await panUntilPrintInView(editor, pane);
    await expect(editor.locator('.react-flow__node[data-id="begin"]')).toHaveCount(1);

    const back = { x: pane.x + pane.width / 2, y: pane.y + pane.height - 60 };
    await slide(edge, back, 10);
    await settledTransform(editor);
    await expectWireEndAt(page, back);
    await screenshotWithPointerMark(page, editor, back, "wire-auto-pan-touch");

    const target = await centre(editor.locator('[data-id="print"] [data-handleid="execIn"]'));
    await slide(back, target, 10);
    await touch("touchEnd", target);
    await expect(page.locator(".react-flow__connection-path")).toHaveCount(0);
    await expect(editor.locator(".react-flow__edge")).toHaveCount(1);
    await settledTransform(editor);
  });
});
