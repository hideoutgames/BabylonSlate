import { compileGraph } from "./compile";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMinimalTestProject } from "./minimal-project";
import { createContentBrowserAsset, openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";
import { waitForPlayOverlay } from "./play";
import { expect, test } from "./profile-context";
import { saveAllIfEnabled } from "./save-all";

/** Event Tick's Delta Seconds (float) wired into Branch's Condition (bool): a type mismatch on `branch`. */
const MISMATCHED_BRANCH = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 40, y: 80 }, data: {} },
    { id: "branch", type: "flow.branch", position: { x: 320, y: 80 }, data: {} },
  ],
  edges: [
    { id: "e1", source: "tick", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
    { id: "e2", source: "tick", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
  ],
};

/** Event Tick into an Assert Equal with neither value wired: warnings, which never block Play. */
const UNWIRED_ASSERT = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 40, y: 80 }, data: {} },
    { id: "check", type: "debug.assertEqual", position: { x: 320, y: 80 }, data: {} },
  ],
  edges: [
    { id: "e1", source: "tick", target: "check", sourceHandle: "execOut", targetHandle: "execIn" },
  ],
};

async function setMannequinGraph(page: import("@playwright/test").Page, graph: unknown): Promise<void> {
  await page.evaluate(async (content) => {
    const host = globalThis as unknown as {
      __hapticTest?: { setMainGraphContent: (g: unknown) => Promise<boolean> };
    };
    await host.__hapticTest?.setMainGraphContent(content);
  }, graph);
}

test.describe("Compiler Results", () => {
  test("Open brings a covered Event Graph forward and selects the result's node", {
    tag: IPAD_TEST_TAG,
  }, async ({ page, hasTouch }) => {
    await openTestProject(page);
    await setMannequinGraph(page, MISMATCHED_BRANCH);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");

    await compileGraph(page);
    const row = page.getByTestId("compiler-result-row").first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    const graph = page.getByTestId("graph-panel").first();
    const branch = graph.locator('.react-flow__node.selected[data-id="branch"]');
    const coverGraph = async () => {
      await page.locator(".dv-tab", { hasText: "Prefab" }).first().click();
      await expect(graph).toBeHidden();
    };

    // The row menu's Open.
    await coverGraph();
    await row.click({ button: "right" });
    await page.getByTestId("diagnostic-menu-open").click();
    await expect(graph).toBeVisible();
    await expect(branch).toBeVisible();

    // Selecting nothing ends the focus; a double-tap or double-click opens the row again.
    await graph.locator(".react-flow__pane").click({ position: { x: 120, y: 24 } });
    await expect(branch).toHaveCount(0);
    await coverGraph();
    if (hasTouch) {
      await row.tap();
      await row.tap();
    } else {
      await row.dblclick();
    }
    await expect(graph).toBeVisible();
    await expect(branch).toBeVisible();
  });

  test("a node whose first error opens the window stays in view", async ({ page }) => {
    await openMinimalTestProject(page);
    await createContentBrowserAsset(page, "Material", "Sampled");
    await openAssetFromBrowser(page, "assets/Sampled.material.hasset");
    const graph = page.getByTestId("material-graph-editor");
    const toggle = page.getByTestId("document-workspace-material").getByTestId("results-drawer-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    // It lands below the Material Output, where the window opens for its unwired Texture.
    await graph.getByTestId("graph-add-node").click();
    await page.getByTestId("node-palette-search").fill("Texture Sample");
    await page.getByTestId("node-palette-item-texture.sample").click();
    await expect(graph.locator('.react-flow__node[data-id^="texture.sample-"]')).toBeVisible();
    await compileGraph(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const node = graph.locator('.react-flow__node[data-id^="texture.sample-"]');
    await expect
      .poll(async () => {
        const [box, view] = await Promise.all([node.boundingBox(), graph.boundingBox()]);
        return box !== null && view !== null && box.y >= view.y && box.y + box.height <= view.y + view.height;
      })
      .toBe(true);
  });

  test("a window that opened by itself closes when its results clear, after a drag ends, unless it was touched", async ({ page }) => {
    await openMinimalTestProject(page);
    await createContentBrowserAsset(page, "Material", "Cleared");
    await openAssetFromBrowser(page, "assets/Cleared.material.hasset");
    const workspace = page.getByTestId("document-workspace-material");
    const graph = page.getByTestId("material-graph-editor");
    const toggle = workspace.getByTestId("results-drawer-toggle");
    const node = graph.locator('.react-flow__node[data-id^="texture.sample-"]');
    const addUnwiredTexture = async () => {
      await graph.getByTestId("graph-add-node").click();
      await page.getByTestId("node-palette-search").fill("Texture Sample");
      await page.getByTestId("node-palette-item-texture.sample").click();
      await expect(node).toHaveCount(1);
      await compileGraph(page);
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
    };

    // Deleted while a button is down on the graph, as during a drag, the node's error clears and the window waits.
    await addUnwiredTexture();
    await node.click({ position: { x: 12, y: 8 } });
    const pane = (await graph.locator(".react-flow__pane").boundingBox())!;
    await page.mouse.move(pane.x + 120, pane.y + 24);
    await page.mouse.down();
    await page.keyboard.press("Delete");
    await expect(node).toHaveCount(0);
    await page.waitForTimeout(600);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.mouse.up();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // A row chosen in the window is a touch: it stays open over "No Issues".
    await addUnwiredTexture();
    await workspace.getByTestId("material-compiler-results").locator('[data-testid^="material-diagnostic-"]').first().click();
    await node.click({ position: { x: 12, y: 8 } });
    await page.keyboard.press("Delete");
    await expect(node).toHaveCount(0);
    await expect(workspace.getByText("No Issues")).toBeVisible();
    await page.waitForTimeout(600);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  test("the window keeps to its tabs while there is nothing to report; its arrow, its tab and a first result open it", async ({ page }) => {
    await openTestProject(page);
    await setMannequinGraph(page, MISMATCHED_BRANCH);
    await openMainScene(page);
    const drawer = (workspace: string) => {
      const group = page.getByTestId(workspace).locator(".dv-groupview", { has: page.getByTestId("results-drawer-toggle") });
      const toggle = group.getByTestId("results-drawer-toggle");
      return { toggle, group, height: async () => (await group.boundingBox())?.height ?? 0 };
    };
    const scene = drawer("document-workspace-scene");
    await expect(scene.toggle).toHaveAttribute("aria-expanded", "false");
    const tabs = await scene.group.locator(".dv-tabs-and-actions-container").boundingBox();
    expect(Math.abs(await scene.height() - tabs!.height)).toBeLessThan(1);

    await scene.toggle.click();
    await expect.poll(scene.height).toBeGreaterThan(120);
    await expect(scene.group.getByText("No Issues")).toBeVisible();
    await scene.toggle.click();
    await expect.poll(scene.height).toBeLessThan(40);
    await scene.group.locator(".dv-tab", { hasText: "Compiler Results" }).click();
    await expect.poll(scene.height).toBeGreaterThan(120);

    // The Class's broken wire is no result until it is compiled.
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    const graph = drawer("document-workspace-graph");
    const workspace = page.getByTestId("document-workspace-graph");
    const badge = workspace.locator('.react-flow__node[data-id="branch"]').getByRole("button", { name: "1 Error" });
    await expect(workspace.locator('.react-flow__node[data-id="branch"]')).toBeVisible({ timeout: 15_000 });
    await expect(graph.toggle).toHaveAttribute("aria-expanded", "false");
    await expect(badge).toHaveCount(0);
    await page.keyboard.press("F7");
    await expect(badge).toBeVisible({ timeout: 15_000 });
    await expect(graph.toggle).toHaveAttribute("aria-expanded", "true", { timeout: 15_000 });
    await expect(graph.group.getByTestId("compiler-result-row").first()).toBeVisible();
    await expect.poll(graph.height).toBeGreaterThan(120);
  });

  test("a minimised window stays so through a fix, Compile and a save, until it is opened by hand", async ({ page }) => {
    await openTestProject(page);
    await setMannequinGraph(page, MISMATCHED_BRANCH);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    const workspace = page.getByTestId("document-workspace-graph");
    const toggle = workspace.getByTestId("results-drawer-toggle");
    const branch = workspace.locator('.react-flow__node[data-id="branch"]');
    const badge = branch.getByRole("button", { name: "1 Error" });
    await expect(branch).toBeVisible({ timeout: 15_000 });
    await compileGraph(page);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Without the wire the Branch is fine, at once; the wire put back is a problem again for the next compile only.
    await setMannequinGraph(page, { ...MISMATCHED_BRANCH, edges: MISMATCHED_BRANCH.edges.slice(0, 1) });
    await expect(badge).toHaveCount(0);
    await setMannequinGraph(page, MISMATCHED_BRANCH);
    await expect(workspace.locator('.react-flow__edge[data-id="e2"]')).toHaveCount(1);
    await expect(page.getByTestId("compile-graph")).toBeEnabled();
    await page.waitForTimeout(600);
    await expect(badge).toHaveCount(0);
    await saveAllIfEnabled(page);
    await expect(badge).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("play-error-badge")).toHaveText("1");
    await page.waitForTimeout(600);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // The error mark beside Compile asks for the results.
    await page.getByTestId("compilation-error").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(workspace.getByTestId("compiler-result-row").first()).toBeVisible();
  });

  test("a window docked beside the graph offers no arrow and stays open when it is moved back below it", async ({ page }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    const workspace = page.getByTestId("document-workspace-graph");
    const toggle = workspace.getByTestId("results-drawer-toggle");
    const tab = workspace.locator(".dv-tab", { hasText: "Compiler Results" });
    const graph = workspace.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: "Event Graph" }) });
    const results = workspace.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: "Compiler Results" }) });
    const box = async (locator: typeof graph) => (await locator.boundingBox())!;
    /** Drops the results tab at a place of the graph's group, given as fractions of its size. */
    const dropOnGraph = async (x: number, y: number) => {
      const from = await box(tab), to = await box(graph);
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 40, from.y + from.height / 2 - 20, { steps: 4 });
      await page.mouse.move(to.x + to.width * x, to.y + to.height * y, { steps: 12 });
      await page.mouse.up();
    };
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Minimised by hand.
    await toggle.click();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await dropOnGraph(0.97, 0.5);
    await expect(toggle).toHaveCount(0);
    await expect.poll(async () => Math.abs((await box(results)).height - (await box(graph)).height)).toBeLessThan(2);
    await tab.click();
    await expect.poll(async () => (await box(results)).height).toBeGreaterThan(300);

    await dropOnGraph(0.5, 0.97);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.poll(async () => (await box(results)).y).toBeGreaterThan((await box(graph)).y + 100);
    await expect.poll(async () => (await box(results)).height).toBeGreaterThan(80);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => (await box(results)).height).toBeLessThan(40);
  });

  test("Open on a result Play reported for a Class opens that Class, and the Scene keeps its results", async ({ page }) => {
    await openTestProject(page);
    await setMannequinGraph(page, UNWIRED_ASSERT);
    await saveAllIfEnabled(page);
    await openMainScene(page);
    await page.getByTestId("play-preview").click();
    await waitForPlayOverlay(page);
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    // Play listed the Mannequin Class's warnings in the Scene's results, under the Class's name.
    const scene = page.getByTestId("document-workspace-scene");
    await scene.locator(".dv-tab", { hasText: "Compiler Results" }).click();
    const results = scene.getByTestId("compiler-results");
    await expect(results.getByText("Mannequin Class", { exact: true })).toBeVisible({ timeout: 15_000 });
    const row = results.getByTestId("compiler-result-row").first();
    await row.dblclick();

    const classTab = page.locator('[data-testid="document-tab"][data-document-kind="graph"]');
    await expect(classTab).toHaveAttribute("data-active", "true");
    await expect(
      page.getByTestId("document-workspace-graph").locator('.react-flow__node.selected[data-id="check"]'),
    ).toBeVisible();

    // Back in the Scene, the results Play reported are still there.
    await openMainScene(page);
    await scene.locator(".dv-tab", { hasText: "Compiler Results" }).click();
    await expect(results.getByText("Mannequin Class", { exact: true })).toBeVisible();
    await expect(results.getByTestId("compiler-result-row").first()).toBeVisible();
  });
});
