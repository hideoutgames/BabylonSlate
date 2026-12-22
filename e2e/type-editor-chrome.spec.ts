import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import {
  openAssetFromBrowser,
  openMainScene,
  openTestProject,
} from "./open-test-project";
import { pickCatalogItem } from "./pick-catalog-item";

async function addClassVariable(page: Page, name: string, type = "float"): Promise<void> {
  await page.getByTestId("class-add-variables").click();
  await page.getByTestId("class-add-variables-menu").getByTestId(`search-item-${type}`).click();
  const rename = page.getByTestId("my-class-panel").getByRole("textbox", { name: "Rename NewVariable", exact: true });
  await expect(rename).toBeFocused();
  await rename.fill(name);
  await rename.press("Enter");
}

async function showContentBrowser(page: Page): Promise<void> {
  await page
    .locator(
      '[data-testid="document-tab"][data-document-kind="content-browser"]',
    )
    .click();
  await expect(
    page.getByTestId("document-workspace-content-browser"),
  ).toBeVisible();
}

async function createAsset(
  page: Page,
  type: "Enum" | "ScriptInterface" | "Class",
  name: string,
): Promise<void> {
  await showContentBrowser(page);
  await page.getByTestId("content-browser-new-asset").click();
  await expect(page.getByTestId("new-asset-type-menu")).toBeVisible();
  await page.getByTestId(`search-item-${type}`).click();
  await page.getByTestId("new-asset-name").fill(name);
  await page.getByTestId("content-browser-new-asset-create").click();
  await expect(
    page.getByTestId("content-browser-new-asset-dialog"),
  ).toHaveCount(0);
}

async function dragTreeRow(
  page: Page,
  fromId: string,
  toId: string,
): Promise<void> {
  const from = page.getByTestId(`tree-row-${fromId}`);
  const to = page.getByTestId(`tree-row-${toId}`);
  await expect(from).toBeVisible();
  await expect(to).toBeVisible();
  const fromBox = await from.boundingBox();
  const toBox = await to.boundingBox();
  expect(fromBox).not.toBeNull();
  expect(toBox).not.toBeNull();
  const fromX = fromBox!.x + Math.min(40, fromBox!.width / 2);
  const fromY = fromBox!.y + fromBox!.height / 2;
  const toX = toBox!.x + Math.min(40, toBox!.width / 2);
  const toY = toBox!.y + toBox!.height / 2;
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 16 });
  await page.mouse.up();
}

async function dragClassMemberOntoGraph(
  page: Page,
  memberLabel: string,
): Promise<void> {
  const row = page
    .getByTestId("my-blueprint-tree")
    .locator('[data-testid^="tree-row-"]')
    .filter({ hasText: memberLabel })
    .first();
  const pane = page.getByTestId("graph-panel").locator(".react-flow__pane");
  await expect(row).toBeVisible();
  await expect(pane).toBeVisible();
  const fromBox = await row.boundingBox();
  const toBox = await pane.boundingBox();
  expect(fromBox).not.toBeNull();
  expect(toBox).not.toBeNull();
  const fromX = fromBox!.x + Math.min(40, fromBox!.width / 2);
  const fromY = fromBox!.y + fromBox!.height / 2;
  const toX = toBox!.x + toBox!.width / 2;
  const toY = toBox!.y + toBox!.height / 2;
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 16 });
  await page.mouse.up();
}

async function classGraphNodeCount(page: import("@playwright/test").Page) {
  return page.getByTestId("graph-panel").locator(".react-flow__node").count();
}

/** The row of a component added in the test, whose id is a guid; the scaffolded Mannequin's rows have fixed ids. */
const ADDED_COMPONENT_ROW = /^tree-row-[0-9a-f]{8}-/;

test.describe("Type-asset editors and hierarchy chrome", () => {

  test("Enum add member appears in the Members table", async ({ page }) => {
    await openTestProject(page);
    await createAsset(page, "Enum", "Palette");
    await page
      .locator('[data-asset-path="assets/Palette.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-enum")).toBeVisible();
    await expect(page.getByTestId("tree-row-member:0")).toBeVisible();
    await page.getByTestId("enum-add-member").click();
    await expect(page.getByTestId("tree-row-member:1")).toBeVisible();
  });

  test("Class panel add variable opens PinTypePicker in Inspector", async ({
    page,
  }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("my-class-panel")).toBeVisible({
      timeout: 15_000,
    });
    await addClassVariable(page, "Health");
    await expect(page.getByTestId("inspector-member-type")).toBeVisible();
    await expect(page.getByTestId("class-add-local-variables")).toHaveCount(0);

    await page.getByTestId("class-add-functions").click();
    await page.getByTestId("add-function-menu").getByTestId("search-item-__new__").click();
    await page.getByRole("textbox", { name: "Rename NewFunction" }).fill("Jump");
    await page.getByRole("textbox", { name: "Rename NewFunction" }).press("Enter");
    await expect(page.getByTestId("class-add-local-variables")).toBeVisible();
    await page
      .getByTestId("my-class-panel")
      .getByText("Event Begin Play", { exact: true })
      .click();
    await expect(page.getByTestId("class-add-local-variables")).toHaveCount(0);
  });

  test("Object Reference variables show Class Type and drag opens Get/Set", async ({
    page,
  }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("my-class-panel")).toBeVisible({
      timeout: 15_000,
    });
    await addClassVariable(page, "Target");
    await expect(page.getByTestId("inspector-member-type")).toBeVisible();
    await page.getByTestId("inspector-member-type").click();
    await page.getByTestId("search-item-object").click();
    await expect(page.getByTestId("inspector-member-class-type")).toBeVisible();
    await expect(page.getByTestId("inspector-member-class-default")).toHaveCount(
      0,
    );

    const graph = page.getByTestId("graph-panel");
    const nodes = graph.locator(".react-flow__node");
    const baseline = await classGraphNodeCount(page);
    expect(baseline).toBeGreaterThan(0);
    await dragClassMemberOntoGraph(page, "Target");
    await expect(page.getByTestId("member-access-chooser")).toBeVisible();
    await expect(page.getByTestId("member-access-validated-get")).toBeVisible();
    await page.getByTestId("member-access-get").click();
    await expect(page.getByTestId("member-access-chooser")).toHaveCount(0);
    await expect(nodes).toHaveCount(baseline + 1);
    await expect(
      graph.locator('[data-node-kind="variable-get"] [data-pin-label="Target"]'),
    ).toBeVisible();
    await dragClassMemberOntoGraph(page, "Target");
    await page.getByTestId("member-access-validated-get").click();
    // Until the chooser has closed, its backdrop takes the next drag's raw mouse press.
    await expect(page.getByTestId("member-access-chooser")).toHaveCount(0);
    await expect(nodes).toHaveCount(baseline + 2);
    await expect(graph.getByText("Validated Get Target")).toBeVisible();
    await dragClassMemberOntoGraph(page, "Target");
    await page.getByTestId("member-access-set").click();
    await expect(page.getByTestId("member-access-chooser")).toHaveCount(0);
    await expect(nodes).toHaveCount(baseline + 3);
    await expect(graph.getByText("Set Target")).toBeVisible();
  });

  test("dragging a Class function onto the graph spawns Call Function", async ({
    page,
  }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("my-class-panel")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("class-add-functions").click();
    await page.getByTestId("add-function-menu").getByTestId("search-item-__new__").click();
    await page.getByRole("textbox", { name: "Rename NewFunction" }).fill("Jump");
    await page.getByRole("textbox", { name: "Rename NewFunction" }).press("Enter");
    await page
      .getByTestId("my-class-panel")
      .getByText("Event Begin Play", { exact: true })
      .click();
    const graph = page.getByTestId("graph-panel");
    // The new function opened in its own tab; let the Event Graph tab render.
    await expect(graph.getByText("Event Tick", { exact: true })).toBeVisible();
    const nodes = graph.locator(".react-flow__node");
    const baseline = await classGraphNodeCount(page);
    expect(baseline).toBeGreaterThan(0);
    await dragClassMemberOntoGraph(page, "Jump");
    await expect(nodes).toHaveCount(baseline + 1);
    await expect(nodes.getByText("Jump", { exact: true })).toBeVisible();
  });

  test("Outliner immediate drag parents an actor; row menu deletes", async ({
    page,
  }) => {
    await openTestProject(page);
    await openMainScene(page);
    await expect(page.getByTestId("scene-outliner-panel")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("outliner-add-actor").click();
    await page.getByTestId("place-actors-item-shape-box").click();
    await expect(page.getByTestId("place-actors-catalog")).toHaveCount(0);
    // The placed actor is the selection.
    const selected = page.locator('[data-testid^="tree-row-actor:"][aria-selected="true"]');
    await expect(selected).toHaveCount(1);
    const placedId = (await selected.getAttribute("data-testid"))!.slice("tree-row-actor:".length);
    const placed = page.getByTestId(`tree-row-actor:${placedId}`);
    await expect(placed).toHaveAttribute("data-depth", "0");
    await dragTreeRow(page, `actor:${placedId}`, "actor:actor-1");
    await expect(placed).toHaveAttribute("data-depth", "1");

    await page.getByTestId(`tree-row-actor:${placedId}`).hover();
    await page.getByTestId(`outliner-menu-${placedId}`).click();
    await page.getByTestId(`outliner-delete-${placedId}`).click();
    await expect(placed).toHaveCount(0);
  });

  test("Components drag-to-parent nests under another component", async ({
    page,
  }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("actor-prefab-panel")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("tree-row-prefab-mesh")).toBeVisible();
    await page.getByTestId("prefab-add-component").click();
    await pickCatalogItem(
      page,
      "prefab-add-component-catalog",
      "LightComponent",
      "Scene light",
    );
    await expect(page.getByTestId("prefab-add-component-catalog")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("save-all-dirty")).toBeVisible();
    const child = page.getByTestId("prefab-tree").getByTestId(ADDED_COMPONENT_ROW);
    await expect(child).toBeVisible();
    const childId = await child.getAttribute("data-testid");
    expect(childId).toBeTruthy();
    const id = childId!.replace("tree-row-", "");
    await expect(child).toHaveAttribute("data-depth", "1");
    await dragTreeRow(page, id, "prefab-mesh");
    await expect(child).toHaveAttribute("data-depth", "2");
  });

  test("Add Component binds a project Model onto MeshComponent", async ({
    page,
  }) => {
    await openTestProject(page);
    await showContentBrowser(page);
    const heroTile = page.locator('[data-asset-path="assets/hero.hasset"]');
    await page.getByTestId("content-browser-search").fill("hero");
    // The grid applies a search at low priority; count only once it has.
    await expect(
      page.getByTestId("content-browser-asset-grid"),
    ).not.toHaveAttribute("aria-busy", "true");
    if ((await heroTile.count()) === 0) {
      await page.getByTestId("content-browser-search").fill("");
      await page
        .getByTestId("content-browser-import-input")
        .setInputFiles([path.join(process.cwd(), "e2e/fixtures/hero.glb")]);
      await page.getByTestId("content-browser-search").fill("hero");
      await expect(heroTile).toBeVisible({ timeout: 15_000 });
    }
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("actor-prefab-panel")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("prefab-add-component").click();
    await page
      .getByTestId("prefab-add-component-catalog-search")
      .fill("hero");
    await page
      .locator('[data-testid^="prefab-add-component-catalog-item-asset-"]')
      .click();
    await expect(page.getByTestId("prefab-add-component-catalog")).toHaveCount(
      0,
    );
    await expect(
      page.getByTestId("prefab-tree").getByText("Mesh (hero)"),
    ).toBeVisible();
    await expect(page.getByTestId("inspector-prefab-component")).toContainText(
      "hero",
    );
  });

  test("dirty Class tab close prompts Save / Discard / Cancel", async ({
    page,
  }) => {
    const classTab = page.locator(
      '[data-testid="document-tab"][data-document-kind="graph"]',
    );
    const addedComponents = page.getByTestId("prefab-tree").getByTestId(ADDED_COMPONENT_ROW);
    const openClass = async () => {
      await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
      await expect(page.getByTestId("actor-prefab-panel")).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByTestId("tree-row-prefab-mesh")).toBeVisible();
    };
    const addLight = async () => {
      await page.getByTestId("prefab-add-component").click();
      await pickCatalogItem(
        page,
        "prefab-add-component-catalog",
        "LightComponent",
        "Scene light",
      );
      await expect(addedComponents).toHaveCount(1);
      await expect(page.getByTestId("save-all-dirty")).toBeVisible();
    };
    await openTestProject(page);
    await openClass();
    await addLight();
    await classTab.getByTestId("document-tab-close").click();
    await expect(page.getByTestId("dirty-close-dialog")).toBeVisible();
    await page.getByTestId("dirty-cancel").click();
    await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
    await expect(page.getByTestId("actor-prefab-panel")).toBeVisible();
    await expect(page.getByTestId("save-all-dirty")).toBeVisible();

    // Discard closes the tab and drops the unsaved Light.
    await classTab.getByTestId("document-tab-close").click();
    await page.getByTestId("dirty-discard").click();
    await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
    await expect(classTab).toHaveCount(0);
    await openClass();
    await expect(addedComponents).toHaveCount(0);

    // Save closes the tab and keeps the Light on disk.
    await addLight();
    await classTab.getByTestId("document-tab-close").click();
    await page.getByTestId("dirty-save").click();
    await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
    await expect(classTab).toHaveCount(0);
    await expect(page.getByTestId("save-all-dirty")).toBeHidden();
    await openClass();
    await expect(addedComponents).toHaveCount(1);
  });
});
