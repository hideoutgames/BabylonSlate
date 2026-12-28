import { expect, test, type Locator } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

test("a node title's tooltip never takes a press, so the node still drags by its title", async ({ page }) => {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: [{ id: "progress", type: "assets.getHandleProgress", position: { x: 80, y: 160 }, data: {} }],
    edges: [],
  };
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const node = page.getByTestId("graph-editor").locator('.react-flow__node[data-id="progress"]');
  const title = node.locator("[data-node-title-hint]");
  const tooltip = page.locator('[data-slot="tooltip-content"][data-open]');
  await expect(title).toHaveText("Get Load Handle Progress");

  const grab = await box(title);
  await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
  await expect(tooltip).toHaveText(
    "Returns how much of a load has finished, from 0 to 1.",
  );

  // An opening tooltip slides over its label (on a zoomed-out canvas, over all of it), so a press
  // anywhere on the tooltip must reach the canvas under it.
  const tip = await box(tooltip);
  const underTip = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return { onTooltip: Boolean(hit?.closest('[data-slot="tooltip-content"]')), onCanvas: Boolean(hit?.closest(".react-flow")) };
  }, { x: tip.x + tip.width / 2, y: tip.y + tip.height / 2 });
  expect(underTip).toEqual({ onTooltip: false, onCanvas: true });

  // Dragging the node by its title still moves it while the tooltip is showing.
  const start = await box(node);
  await page.mouse.down();
  await page.mouse.move(grab.x + grab.width / 2 + 120, grab.y + grab.height / 2 + 60, { steps: 12 });
  await page.mouse.up();
  const moved = await box(node);
  // Grid snapping may round the drop; a node that did not move stays at 0.
  expect(moved.x - start.x).toBeGreaterThan(90);
  expect(moved.y - start.y).toBeGreaterThan(30);
});

test("a pin's tooltip names its type above its description, opens from its glyph too, and never takes a press", async ({ page }) => {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: [{ id: "force", type: "physics.addForce", position: { x: 80, y: 160 }, data: {} }],
    edges: [],
  };
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const node = page.getByTestId("graph-editor").locator('.react-flow__node[data-id="force"]');
  const tip = page.getByTestId("graph-pin-hint");
  const forceLabel = node.locator('[data-pin-label="Force"]');
  await expect(forceLabel).toBeVisible();
  // No dotted underline marks a pin name.
  expect(await forceLabel.evaluate((element) => getComputedStyle(element).textDecorationLine)).toBe("none");

  const label = await box(forceLabel);
  await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
  await expect(tip.locator("[data-pin-hint-type]")).toHaveText("Vector3");
  await expect(tip.locator("[data-pin-hint-description]")).toHaveText("The push in world directions. Its length is the strength.");

  // A press on the tooltip reaches the canvas under it.
  const bounds = await box(tip);
  const underTip = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return { onTooltip: Boolean(hit?.closest('[data-testid="graph-pin-hint"]')), onCanvas: Boolean(hit?.closest(".react-flow")) };
  }, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  expect(underTip).toEqual({ onTooltip: false, onCanvas: true });

  // An exec pin, which its page does not describe, names only its type, from its glyph.
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  const exec = await box(node.locator('.react-flow__handle[data-handleid="execOut"]'));
  await page.mouse.move(exec.x + exec.width / 2, exec.y + exec.height / 2);
  await expect(tip).toHaveText("Exec");
  await expect(tip.locator("[data-pin-hint-description]")).toHaveCount(0);

  // Pressing the pin closes the tooltip and still draws a wire from it.
  await page.mouse.down();
  await expect(tip).toHaveCount(0);
  await page.mouse.move(exec.x + 160, exec.y + 40, { steps: 8 });
  await expect(page.locator(".react-flow__connectionline")).toHaveCount(1);
  await page.mouse.up();
});

test("a node's error badge lists its errors on hover, stays up when clicked and closes when the pointer leaves", async ({ page }) => {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: ["first", "second"].map((id, index) => ({ id, type: "flow.event.beginPlay", position: { x: 80, y: 160 + index * 240 }, data: {} })),
    edges: [],
  };
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  // A graph's problems show once it is compiled.
  await page.getByRole("button", { name: "Compile", exact: true }).click();
  const badge = page.getByTestId("graph-editor").getByRole("button", { name: "1 Error", exact: true });
  await expect(badge).toBeVisible({ timeout: 15_000 });
  const message = "Event Begin Play appears more than once in this graph. Keep one; use a Sequence to run several things.";
  await expect(badge).toHaveAccessibleDescription(message);

  // The badge sits outside the node's box, where a clipped node would take no pointer.
  const tip = page.getByTestId("graph-node-errors-hint");
  const at = await box(badge);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await expect(tip).toHaveText(message);
  // Drawn at the editor's own size, whatever the canvas's zoom.
  expect(await tip.evaluate((element) => element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth)).toBeCloseTo(1, 2);
  await page.mouse.down();
  await page.mouse.up();
  await expect(tip).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
});
