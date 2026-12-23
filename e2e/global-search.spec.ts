import { expect, test, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { MAIN_CLASS_FILE, MAIN_SCENE_FILE } from "../packages/core/src/project";
import { openMinimalTestProject } from "./minimal-project";
import { openTestProject } from "./open-test-project";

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

  test("finds what a Class and a Scene Script declare, and opens each where it is", async ({ page }) => {
    test.setTimeout(120_000);
    const files = await minimalProjectFiles();
    const node = (id: string, type: string, x: number, data: Record<string, unknown> = {}) => ({ id, type, position: { x, y: 0 }, data });
    /** A variable and a function whose graph logs a message. */
    const script = (word: string) => ({
      nodes: [], edges: [],
      members: [
        { id: `${word}-variable`, kind: "variable", name: `${word} Speed`, typeId: "float", defaultValue: 4 },
        { id: `${word}-function`, kind: "function", name: `${word} Word`, pins: [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }] },
      ],
      functionGraphs: {
        [`${word}-function`]: { nodes: [node(`${word}-input`, "flow.function.input", 0), node(`${word}-log`, "debug.log", 400, { "default:message": `${word} message` })], edges: [] },
      },
    });
    for (const [path, change] of [
      [MAIN_CLASS_FILE, (payload: Record<string, unknown>) => ({ ...payload, ...script("Class") })],
      [MAIN_SCENE_FILE, (payload: Record<string, unknown>) => ({ ...payload, script: script("Scene") })],
    ] as const) {
      const document = await decodeAssetDocument(files.get(path)!);
      files.set(path, await encodeAssetDocument({ ...document, payload: change(document.payload) }, { parentClass: path === MAIN_CLASS_FILE ? "Actor" : null }));
    }
    // A second Scene with a script of its own.
    const main = await decodeAssetDocument(files.get(MAIN_SCENE_FILE)!);
    const cave = { ...main, guid: "00000000-0000-4000-8000-0000000000ca", name: "Cave", payload: { ...main.payload, script: script("Cave") } };
    files.set("assets/Cave.scene.hasset", await encodeAssetDocument(cave));
    await openMinimalTestProject(page, files);
    const search = async (text: string, group: string) => {
      await openGlobalSearch(page);
      await page.getByTestId("global-search-query").fill(text);
      await page.getByTestId(`global-search-group-${group}`).getByRole("option").first().click();
      await expect(page.getByTestId("global-search-dialog")).toHaveCount(0);
    };
    const selectedNode = (id: string) => page.locator(`.react-flow__node.selected[data-id="${id}"]`);
    const member = (id: string) => page.getByTestId("my-class-panel").locator(`[role="treeitem"][data-testid="tree-row-${id}"]`);

    // A Scene Script's: the Scene opens in Script mode, with the variable selected or the function's graph in front.
    await search("Scene Speed", "variable");
    await expect(page.getByTestId("scene-mode-select")).toContainText("Script", { timeout: 20_000 });
    await expect(member("Scene-variable")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
    await search("Scene Word", "function");
    await expect(selectedNode("Scene-input")).toBeVisible({ timeout: 10_000 });
    await search("Scene message", "graph-node");
    await expect(selectedNode("Scene-log")).toBeVisible({ timeout: 10_000 });
    // An actor of it shows in Design, as Script mode has none, and a variable after it in Script mode again, not the node
    // opened before.
    const openActor = async () => {
      await openGlobalSearch(page);
      await page.getByTestId("global-search-query").fill("main.scene");
      await page.getByTestId("global-search-item-actor:00000000-0000-4000-8000-000000000001:actor-1").click();
      await expect(page.getByTestId("scene-mode-select")).toContainText("Design", { timeout: 10_000 });
      await expect(page.getByTestId("tree-row-actor:actor-1")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
    };
    await openActor();
    await search("Scene Speed", "variable");
    await expect(page.getByTestId("scene-mode-select")).toContainText("Script", { timeout: 10_000 });
    await expect(selectedNode("Scene-log")).toHaveCount(0);
    await expect(member("Scene-variable")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
    await openActor();

    // With unsaved changes the open Scene asks first: Cancel stays there and forgets the result, and the other Scene
    // still opens in Script mode at the variable.
    await page.getByTestId("tree-row-actor:actor-1").hover();
    await page.getByTestId("outliner-menu-actor-1").click();
    await page.getByTestId("outliner-duplicate-actor-1").click();
    await search("Cave Word", "function");
    await page.getByTestId("dirty-cancel").click();
    await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
    await expect(page.getByTestId("scene-mode-select")).toContainText("Design");
    await search("Cave Speed", "variable");
    await page.getByTestId("dirty-discard").click();
    await expect(page.getByTestId("scene-mode-select")).toContainText("Script", { timeout: 20_000 });
    await expect(member("Cave-variable")).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });

    // A Class's, opened from there.
    await search("Class Speed", "variable");
    await expect(page.getByTestId("document-workspace-graph")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("document-workspace-graph").getByTestId("my-class-panel").locator('[data-testid="tree-row-Class-variable"]')).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
    await search("Class Word", "function");
    await expect(selectedNode("Class-input")).toBeVisible({ timeout: 10_000 });
  });
});
