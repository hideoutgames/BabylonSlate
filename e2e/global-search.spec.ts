import { expect, test, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultScene, type SerializedScene } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, openTestProject } from "./open-test-project";

type TestHost = {
  __hapticTest: {
    activeSceneContent: () => SerializedScene | null;
    setActiveSceneContent: (scene: SerializedScene) => Promise<boolean>;
  };
};

async function openGlobalSearch(page: Page): Promise<void> {
  await page.getByTestId("global-search").click();
  await expect(page.getByTestId("global-search-dialog")).toBeVisible();
  await expect(page.getByTestId("global-search-pending")).toHaveCount(0);
}

test.describe("Global project search", () => {
  test("toolbar search opens a dialog and focuses a scene actor", async ({
    page,
  }) => {
    await openTestProject(page);

    const searchButton = page.getByTestId("global-search");
    await expect(searchButton).toBeVisible();
    const box = await searchButton.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(28);
    expect(box!.width).toBeGreaterThanOrEqual(28);

    await openGlobalSearch(page);
    await expect(page.getByTestId("global-search-empty")).toBeVisible();

    await page.getByTestId("global-search-query").fill("Mannequin");
    await expect(page.getByTestId("global-search-group-actor")).toBeVisible();
    await page.locator('[data-testid^="global-search-item-actor:"]').first().click();
    await expect(page.getByTestId("global-search-dialog")).toHaveCount(0);
    await expect(page.getByTestId("document-workspace-scene")).toBeVisible();
    await expect(page.getByTestId("tree-row-actor:actor-1")).toHaveAttribute(
      "aria-selected",
      "true",
      { timeout: 10_000 },
    );
  });

  test("searching a graph node property opens the graph and focuses the node", async ({
    page,
  }) => {
    await openTestProject(page);
    await openGlobalSearch(page);
    await page.getByTestId("global-search-query").fill("Event Begin Play");
    await expect(page.getByTestId("global-search-group-graph-node")).toBeVisible();
    await page
      .locator('[data-testid^="global-search-item-graph-node:"]')
      .first()
      .click();
    await expect(page.getByTestId("document-workspace-graph")).toBeVisible();
    await expect(
      page.locator('.react-flow__node.selected[data-id="event-begin-play"]'),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("finds what the script of a Scene that is not open holds, and opens it in Script mode there, once an unsaved Scene is dealt with", async ({ page }) => {
    const files = await minimalProjectFiles();
    const node = (id: string, type: string, x: number, data: Record<string, unknown>) => ({ id, type, position: { x, y: 0 }, data });
    const level: SerializedScene = {
      ...createDefaultScene(),
      name: "Level",
      script: {
        nodes: [node("begin", "flow.event.beginPlay", 0, {})],
        edges: [],
        members: [
          { id: "fn", kind: "function", name: "GateProgress" },
          { id: "lives", kind: "variable", name: "Lives", typeId: "int" },
        ],
        functionGraphs: {
          fn: {
            nodes: [
              node("fn-in", "flow.function.input", 0, { title: "Input" }),
              node("fn-out", "flow.function.output", 900, { title: "Output" }),
              node("set", "variables.set", 400, { title: "Set Lives", variableName: "Lives", variableId: "lives", scope: "member", implicitSelf: true }),
            ],
            edges: [],
          },
        },
      },
    };
    files.set("assets/Level.scene.hasset", await encodeAssetDocument({
      guid: "00000000-0000-4000-8000-000000000071", type: "Scene", name: "Level",
      version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: level as unknown as Record<string, unknown>,
    }));
    await openMinimalTestProject(page, files);
    await openMainScene(page);
    // Main is unsaved, so opening Level asks first.
    expect(await page.evaluate(() => {
      const host = (globalThis as unknown as TestHost).__hapticTest;
      return host.setActiveSceneContent({ ...host.activeSceneContent()!, name: "Edited" });
    })).toBe(true);
    const mode = page.getByTestId("scene-mode-select"), prompt = page.getByTestId("dirty-close-dialog");
    const choose = async (query: string, group: string, row: string) => {
      await openGlobalSearch(page);
      await page.getByTestId("global-search-query").fill(query);
      await page.getByTestId(`global-search-group-${group}`).getByRole("option").filter({ hasText: row }).click();
      await expect(page.getByTestId("global-search-dialog")).toHaveCount(0);
    };
    await choose("GateProgress", "function", "GateProgress");
    await prompt.getByTestId("dirty-cancel").click();
    await expect(prompt).toHaveCount(0);
    await expect(mode).toContainText("Design");

    // A variable opens the Scene in Script mode with the variable selected.
    await choose("Lives", "variable", "Lives");
    await prompt.getByTestId("dirty-discard").click();
    await expect(mode).toContainText("Script", { timeout: 30_000 });
    await expect(page.getByTestId("my-class-panel")).toContainText("Level Scene Script");
    await expect(page.getByTestId("my-blueprint-tree").getByRole("treeitem", { selected: true })).toContainText("Lives");
    // A function opens its own graph; a node says which function holds it, and is listed once.
    await choose("GateProgress", "function", "GateProgress");
    await expect(page.locator(".dv-active-tab").filter({ hasText: "GateProgress" })).toBeVisible();
    await expect(page.locator('.react-flow__node.selected[data-id="fn-in"]')).toBeVisible();
    await openGlobalSearch(page);
    await page.getByTestId("global-search-query").fill("Lives");
    await expect(page.getByTestId("global-search-results").getByRole("option")).toHaveText([/^Lives/, /^Set LivesGateProgress, /]);
    await page.getByRole("option", { name: /Set Lives/ }).click();
    await expect(page.locator('.react-flow__node.selected[data-id="set"]')).toBeVisible();
  });
});
