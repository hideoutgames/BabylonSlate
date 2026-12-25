import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { connectEndSnapPx } from "../packages/graph-ui/src/graph-distance-scale.ts";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";

/** A Float variable Speed, an Event Dispatcher On Fired and an Abs node whose Float input is free. */
const GRAPH: SerializedGraph = {
  nodes: [{ id: "abs", type: "math.abs", position: { x: 560, y: 160 }, data: {} }],
  edges: [],
  members: [
    { id: "var-speed", kind: "variable", name: "Speed", typeId: "float" },
    { id: "disp-fired", kind: "dispatcher", name: "On Fired" },
  ],
};

async function openValueGraph(page: Page): Promise<Locator> {
  await openTestProject(page);
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), GRAPH);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-panel").getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="abs"]')).toBeVisible({ timeout: 15_000 });
  return editor;
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/** A point left of the Abs input, half the zoom-scaled snap radius away, and the row to drag from. */
async function dragGeometry(page: Page, editor: Locator) {
  const input = await center(editor.locator('.react-flow__node[data-id="abs"] [data-handleid="in"]'));
  const zoom = await editor.locator(".react-flow__viewport").evaluate((viewport) =>
    Number(/scale\(([\d.]+)\)/.exec((viewport as HTMLElement).style.transform)?.[1]),
  );
  const reach = connectEndSnapPx(zoom);
  const from = await center(page.getByTestId("tree-row-var-speed"));
  return { input, from: { x: from.x - 20, y: from.y }, near: { x: input.x - reach / 2, y: input.y }, far: { x: input.x - reach * 2, y: input.y + reach } };
}

/** The choice a drop at `drop` asked for is there, whole inside the window. */
async function expectChooserAt(page: Page, testId: string, drop: { x: number; y: number }): Promise<void> {
  const chooser = page.getByTestId(testId);
  await expect(chooser).toBeVisible();
  const view = page.viewportSize()!;
  await expect.poll(async () => {
    const box = (await chooser.boundingBox())!;
    return {
      touchesDrop: drop.x > box.x - 2 && drop.x < box.x + box.width + 2 && drop.y > box.y - 2 && drop.y < box.y + box.height + 2,
      inWindow: Math.min(box.x, box.y, view.width - box.x - box.width, view.height - box.y - box.height) >= 0,
    };
  }).toEqual({ touchesDrop: true, inWindow: true });
}

async function expectSnapped(page: Page, editor: Locator) {
  await expect(page.getByTestId("graph-member-drop-hint")).toHaveText("+Get Speed");
  await expect(editor.getByTestId("graph-value-drop-preview")).toHaveCount(1);
  await expect(editor.locator("[data-pin-drop-target]")).toHaveCount(1);
}

type DropWatch = typeof globalThis & {
  __dropWatch?: { node: string[]; wire: string[]; sampled: (() => void) | null };
};

/** From here on, notes on every frame where the dropped Get and its wire are drawn. Started just before the release. */
async function watchDrop(editor: Locator) {
  await editor.evaluate((root) => {
    const watch: NonNullable<DropWatch["__dropWatch"]> = { node: [], wire: [], sampled: null };
    (globalThis as DropWatch).__dropWatch = watch;
    const note = (places: string[], place: string) => {
      if (places.at(-1) !== place) places.push(place);
    };
    const drawn = (element: Element) => getComputedStyle(element).visibility === "visible";
    const sample = () => {
      const node = root.querySelector<HTMLElement>('.react-flow__node:has([data-node-kind="variable-get"])');
      if (node && drawn(node) && node.offsetWidth > 0 && node.offsetHeight > 0) note(watch.node, node.style.transform);
      const wire = root.querySelector(".react-flow__edge-path");
      if (wire && drawn(wire)) note(watch.wire, wire.getAttribute("d") ?? "");
      if (watch.sampled) watch.sampled();
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

/** Every place the Get and its wire were drawn at since `watchDrop`, in order, up to the next frame. */
async function dropSightings(page: Page): Promise<{ node: string[]; wire: string[] }> {
  return page.evaluate(async () => {
    const watch = (globalThis as DropWatch).__dropWatch!;
    await new Promise<void>((resolve) => {
      watch.sampled = resolve;
    });
    return { node: watch.node, wire: watch.wire };
  });
}

async function expectDropped(page: Page, editor: Locator) {
  await expect(page.getByTestId("member-access-chooser")).toHaveCount(0);
  await expect(editor.locator(".react-flow__node")).toHaveCount(2);
  const getNode = editor.locator('.react-flow__node:has([data-node-kind="variable-get"])');
  await expect(getNode.locator('[data-pin-label="Speed"]')).toBeVisible();
  await expect(getNode).toHaveClass(/\bselected\b/);
  const edge = editor.locator(".react-flow__edge");
  await expect(edge).toHaveCount(1);
  // Placed to the left of the input, its output level with it.
  const output = await center(getNode.locator('[data-handleid="value"]'));
  const input = await center(editor.locator('.react-flow__node[data-id="abs"] [data-handleid="in"]'));
  expect(output.x).toBeLessThan(input.x);
  expect(Math.abs(output.y - input.y)).toBeLessThan(2);
  // No frame showed either anywhere else on the way.
  expect(await dropSightings(page)).toEqual({
    node: [await getNode.evaluate((node) => (node as HTMLElement).style.transform)],
    wire: [await edge.locator(".react-flow__edge-path").getAttribute("d")],
  });
}

test("a Class variable dragged onto a compatible input previews the wire, then drops its Get wired there as one undo step", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openValueGraph(page);
  const { from, near, far } = await dragGeometry(page, editor);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(far.x, far.y, { steps: 16 });
  // Away from the input: the usual hint and no preview.
  await expect(page.getByTestId("graph-member-drop-hint")).toHaveText("+Add Node");
  await expect(editor.getByTestId("graph-value-drop-preview")).toHaveCount(0);
  await page.mouse.move(near.x, near.y, { steps: 16 });
  await expectSnapped(page, editor);
  await watchDrop(editor);
  await page.mouse.up();
  await expect(editor.getByTestId("graph-value-drop-preview")).toHaveCount(0);
  await expectDropped(page, editor);

  // One Undo takes back the node and its wire; Redo brings both back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor.locator(".react-flow__node")).toHaveCount(1);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor.locator(".react-flow__node")).toHaveCount(2);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(1);

  // Released away from any input, the Get / Set choice still opens.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(far.x, far.y, { steps: 16 });
  await page.mouse.up();
  await expectChooserAt(page, "member-access-chooser", far);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("member-access-chooser")).toHaveCount(0);

  // So does the choice of an Event Dispatcher's nodes.
  const dispatcher = await center(page.getByTestId("tree-row-disp-fired"));
  await page.mouse.move(dispatcher.x - 20, dispatcher.y);
  await page.mouse.down();
  await page.mouse.move(far.x, far.y, { steps: 16 });
  await page.mouse.up();
  await expectChooserAt(page, "dispatcher-action-chooser", far);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dispatcher-action-chooser")).toHaveCount(0);

  // Shift adds a clicked node to the selection, and draws the selection box from a plain drag.
  const nodes = editor.locator(".react-flow__node"), selected = editor.locator(".react-flow__node.selected");
  await nodes.nth(0).locator("[data-node-title]").first().click();
  await expect(selected).toHaveCount(1);
  await page.keyboard.down("Shift");
  await nodes.nth(1).locator('[data-pin-label="Speed"]').click();
  await expect(selected).toHaveCount(2);
  const canvas = (await editor.boundingBox())!;
  const corner = { x: canvas.x + canvas.width - 60, y: canvas.y + canvas.height - 60 };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x - 40, corner.y - 40, { steps: 4 });
  await expect(editor.getByTestId("graph-marquee")).toBeVisible();
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(selected).toHaveCount(0);
});

test("on touch, a held Class variable dragged onto a compatible input drops its Get wired there", {
  tag: IPAD_TEST_TAG,
}, async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "Touch drags need a touch screen.");
  test.setTimeout(120_000);
  const editor = await openValueGraph(page);
  const { from, near } = await dragGeometry(page, editor);
  const session = await page.context().newCDPSession(page);
  const touch = (type: string, point?: { x: number; y: number }) =>
    session.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: point ? [point] : [] });
  // A row drags after a short hold, so the first moves still scroll the list.
  await touch("touchStart", from);
  await page.waitForTimeout(400);
  for (let step = 1; step <= 20; step++) {
    await touch("touchMove", { x: from.x + ((near.x - from.x) * step) / 20, y: from.y + ((near.y - from.y) * step) / 20 });
  }
  await expectSnapped(page, editor);
  await watchDrop(editor);
  await touch("touchEnd");
  await expectDropped(page, editor);
});
