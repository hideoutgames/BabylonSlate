import { expect, test, type Page } from "@playwright/test";
import {
  createContentBrowserAsset,
  openAssetFromBrowser,
  openTestProject,
} from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

const E2E_TIMEOUT_MS = 90_000;

async function openPatrolTree(page: Page): Promise<void> {
  await createContentBrowserAsset(page, "BehaviourTree", "Patrol");
  await page.locator('[data-asset-path="assets/Patrol.bt.hasset"]').dblclick();
  await expect(page.getByTestId("document-workspace-behaviour-tree")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("behaviour-tree-editor")).toBeVisible();
  await expect(page.getByTestId("bt-node-root")).toBeVisible();
}

async function flowNodeTransform(page: Page, id: string): Promise<string> {
  const node = page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(node).toBeVisible();
  return node.evaluate((el) => (el as HTMLElement).style.transform);
}

function parseTranslate(transform: string): { x: number; y: number } {
  const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(transform);
  return { x: Number(match?.[1] ?? 0), y: Number(match?.[2] ?? 0) };
}

/** Waits for the node to arrive: the canvas shows an Undo on the frame after the click, and a reopened tree once it mounts. */
async function expectNodeAt(
  page: Page,
  id: string,
  expected: { x: number; y: number },
): Promise<void> {
  await expect.poll(async () => {
    const shown = parseTranslate(await flowNodeTransform(page, id));
    return Math.max(Math.abs(shown.x - expected.x), Math.abs(shown.y - expected.y));
  }).toBeLessThan(8);
}

async function dragTreeNode(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const handle = page.getByTestId(testId);
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test.describe("Behaviour Tree editor UX", () => {

  test("free-moves a node, undoes each completed move, and restores after save/reopen", async ({
    page,
  }) => {
    test.setTimeout(E2E_TIMEOUT_MS);
    await openTestProject(page);
    await openPatrolTree(page);

    const before = parseTranslate(await flowNodeTransform(page, "task"));
    await dragTreeNode(page, "bt-node-task", 90, 50);
    const afterFirst = parseTranslate(await flowNodeTransform(page, "task"));
    expect(Math.abs(afterFirst.x - before.x) + Math.abs(afterFirst.y - before.y)).toBeGreaterThan(
      20,
    );

    await dragTreeNode(page, "bt-node-task", 40, 30);
    const afterSecond = parseTranslate(await flowNodeTransform(page, "task"));
    expect(Math.abs(afterSecond.x - afterFirst.x) + Math.abs(afterSecond.y - afterFirst.y)).toBeGreaterThan(
      10,
    );

    await expect(page.getByTestId("undo-document")).toBeEnabled();
    await page.getByTestId("undo-document").click();
    await expectNodeAt(page, "task", afterFirst);

    await page.getByTestId("undo-document").click();
    await expectNodeAt(page, "task", before);

    await dragTreeNode(page, "bt-node-task", 80, 40);
    const saved = parseTranslate(await flowNodeTransform(page, "task"));
    await expect(page.getByTestId("save-all-dirty")).toBeVisible();
    await saveAllIfEnabled(page);
    await page
      .locator('[data-testid="document-tab"][data-document-kind="behaviour-tree"]')
      .getByTestId("document-tab-close")
      .click();
    await expect(page.getByTestId("behaviour-tree-editor")).toHaveCount(0);
    await openAssetFromBrowser(page, "assets/Patrol.bt.hasset");
    await expect(page.getByTestId("behaviour-tree-editor")).toBeVisible();
    await expectNodeAt(page, "task", saved);
  });

  test("presses what a node draws outside its box: a pin's outer half starts a wire, and the breakpoint tab adds a breakpoint", async ({
    page,
  }) => {
    test.setTimeout(E2E_TIMEOUT_MS);
    await openTestProject(page);
    await openPatrolTree(page);

    const root = page.locator('.react-flow__node[data-id="root"]');
    const task = page.locator('.react-flow__node[data-id="task"]');
    const wires = page.locator(".react-flow__edge");
    await expect(wires).toHaveCount(2);
    const from = (await root.locator('[data-handleid="children"]').boundingBox())!;
    const to = (await task.locator('[data-handleid="parent"]').boundingBox())!;
    // Three quarters out: past the lower edge of the parent and the upper edge of the child.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height * 0.75);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.25, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.react-flow__edge[data-id="bt-root-task"]')).toHaveCount(1);

    await page.getByTestId("bt-node-root").click();
    await root.getByRole("button", { name: "Add Breakpoint" }).click();
    await expect(root.locator('[data-breakpoint="enabled"]')).toHaveCount(1);
  });
});
