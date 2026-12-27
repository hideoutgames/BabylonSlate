import { compileGraph } from "./compile";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MAIN_CLASS_FILE, type SerializedGraph } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { createContentBrowserAsset, enableTapToConnect, openAssetFromBrowser, openMainScene } from "./open-test-project";

type TestHost = {
  __hapticTest: {
    openDocumentContent: (path: string) => unknown;
    setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
    guidForPath: (path: string) => string | null;
  };
};


test.use({ deviceScaleFactor: 2, actionTimeout: 15_000 });

async function shot(target: Locator | Page, name: string, outputPath: (name: string) => string): Promise<void> {
  await target.screenshot({ path: outputPath(`${name}.png`) });
}

const host = (page: Page) => ({
  content: (path: string) => page.evaluate((file) => (globalThis as unknown as TestHost).__hapticTest.openDocumentContent(file), path),
  setGraph: (graph: SerializedGraph) => page.evaluate((next) => (globalThis as unknown as TestHost).__hapticTest.setMainGraphContent(next), graph),
  guid: (path: string) => page.evaluate((file) => (globalThis as unknown as TestHost).__hapticTest.guidForPath(file), path),
});

/** Adds a node from the graph's Add Node palette and returns it. */
async function addNode(page: Page, graph: Locator, search: string, typeId: string): Promise<Locator> {
  await page.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill(search);
  await page.getByTestId(`node-palette-item-${typeId}`).click();
  const node = graph.locator(`.react-flow__node[data-id^="${typeId}-"]`);
  await expect(node).toHaveCount(1);
  return node;
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

/** In the open Structure, the field row named `name` selected and its Details. */
async function selectField(page: Page, name: string): Promise<Locator> {
  const workspace = page.locator('[data-testid^="document-workspace-"]:visible').filter({ has: page.getByTestId("structure-members-panel") });
  await workspace.getByTestId("structure-members-panel").locator('[data-testid^="tree-row-"]').filter({ hasText: name }).first().click();
  return workspace;
}

test("Sort Array by Field and Find Array Item by Field pick a Structure field that follows renames and deletes", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const outputPath = (name: string) => testInfo.outputPath(name);
  await enableTapToConnect(page);
  await openMinimalTestProject(page);
  await openMainScene(page);

  // A Structure with two fields, made in its editor: Speed and HighestComboMultiplier (Float, the new field's type).
  await createContentBrowserAsset(page, "Structure", "PlayerStats");
  // New Asset may file it in a folder of its own: open it from wherever its tile is.
  await page.getByTestId("content-browser-search").fill("PlayerStats");
  const structTile = page.getByRole("button", { name: "PlayerStats Structure", exact: true });
  await expect(structTile).toBeVisible();
  const STRUCT_FILE = (await structTile.getAttribute("data-asset-path"))!;
  await structTile.dblclick();
  await expect(page.getByTestId("structure-members-panel")).toBeVisible();
  for (const name of ["Speed", "HighestComboMultiplier"]) {
    await page.getByTestId("structure-add-field").click();
    const details = page.locator('[data-testid^="document-workspace-"]:visible');
    const nameField = details.getByRole("textbox", { name: "Name", exact: true });
    await expect(nameField).toHaveValue(/^NewField/);
    await nameField.fill(name);
    await nameField.press("Enter");
    await expect(page.getByTestId("structure-members-panel")).toContainText(name);
  }
  const structGuid = await host(page).guid(STRUCT_FILE);
  expect(structGuid).toBeTruthy();
  const struct = await host(page).content(STRUCT_FILE) as { fields: Array<{ id: string; name: string }> };
  const speedId = struct.fields.find((field) => field.name === "Speed")!.id;
  const comboId = struct.fields.find((field) => field.name === "HighestComboMultiplier")!.id;

  // The Class holds an Array of it, read by a Get node that Begin Play's chain runs Sort from.
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  const graph = page.getByTestId("document-workspace-graph").getByTestId("graph-panel");
  await expect(graph).toBeVisible({ timeout: 15_000 });
  const content = await host(page).content(MAIN_CLASS_FILE) as SerializedGraph;
  const baseGraph: SerializedGraph = {
    ...content,
    members: [...(content.members ?? []), { id: "stats", kind: "variable", name: "Stats", typeId: "struct", typeClassId: structGuid!, container: "array" }],
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "stats-get", type: "variables.get", position: { x: 0, y: 200 }, data: {
        variableName: "Stats", variableId: "stats", scope: "member", implicitSelf: true, typeId: "struct", typeClassId: structGuid!, container: "array",
      } },
    ],
    edges: [],
  };
  expect(await host(page).setGraph(baseGraph)).toBe(true);
  const get = graph.locator('.react-flow__node[data-id="stats-get"]');
  await expect(get).toBeVisible({ timeout: 15_000 });

  // Both nodes come from Add Node; unwired, their field pickers are disabled with a placeholder.
  const find = await addNode(page, graph, "Find Array Item by Field", "array.findByField");
  const sort = await addNode(page, graph, "Sort Array by Field", "array.sortByField");
  // Add Node puts both at one spot: lay them out apart, as a user would drag them, and print Find's Index after Sort
  // so both run (and are checked) in Begin Play.
  const added = await host(page).content(MAIN_CLASS_FILE) as SerializedGraph;
  const place: Record<string, { x: number; y: number }> = { "array.findByField": { x: 420, y: 260 }, "array.sortByField": { x: 420, y: -40 } };
  const idOf = (type: string) => added.nodes.find((node) => node.type === type)!.id;
  expect(await host(page).setGraph({
    ...added,
    nodes: [
      ...added.nodes.map((node) => place[node.type] ? { ...node, position: place[node.type]! } : node),
      { id: "print", type: "debug.print", position: { x: 820, y: -40 }, data: {} },
    ],
    edges: [
      ...added.edges,
      { id: "sorted", source: idOf("array.sortByField"), sourceHandle: "execOut", target: "print", targetHandle: "execIn" },
      { id: "found", source: idOf("array.findByField"), sourceHandle: "index", target: "print", targetHandle: "value" },
    ],
  })).toBe(true);
  await graph.getByRole("button", { name: "Size Graph to Fit" }).click();
  const findPicker = find.locator('[data-testid^="struct-field-array.findByField-"]');
  const sortPicker = sort.locator('[data-testid^="struct-field-array.sortByField-"]');
  await expect(findPicker).toBeDisabled();
  await expect(findPicker).toHaveText("Connect an Array of a Structure");
  await expect(find.getByText("Find Array Item by Field", { exact: true })).toBeVisible();
  await shot(find, "field-picker-disabled", outputPath);

  // Wired to the Array, each lists the Structure's fields; picking one types Find's Value as the field.
  const edges = graph.locator(".react-flow__edge");
  await expect(edges).toHaveCount(2);
  await connect(get, "value", sort, "target");
  await expect(edges).toHaveCount(3);
  await connect(get, "value", find, "array");
  await expect(edges).toHaveCount(4);
  await connect(graph.locator('.react-flow__node[data-id="begin"]'), "execOut", sort, "execIn");
  await expect(edges).toHaveCount(5);
  await expect(findPicker).toBeEnabled();
  await expect(findPicker).toHaveText("Choose Field");
  await findPicker.click();
  const menu = page.locator('[data-testid^="struct-field-picker-array.findByField-"]');
  await expect(menu.getByTestId(`search-item-${speedId}`)).toContainText("Speed");
  await expect(menu.getByTestId(`search-item-${comboId}`)).toContainText("Highest Combo Multiplier");
  await shot(page, "field-picker-open", outputPath);
  await menu.getByTestId(`search-item-${speedId}`).click();
  await expect(findPicker).toHaveText("Speed");
  await expect(find.locator('[data-handleid="value"]')).toHaveAttribute("data-pin-type", "float");
  await sortPicker.click();
  await page.locator('[data-testid^="struct-field-picker-array.sortByField-"]').getByTestId(`search-item-${comboId}`).click();
  await expect(sortPicker).toHaveText("Highest Combo Multiplier");

  // The document stores the picked field by id, and nothing it derives from the wire.
  const findId = (await find.getAttribute("data-id"))!;
  const stored = () => host(page).content(MAIN_CLASS_FILE).then((graph) => (graph as SerializedGraph).nodes.find((node) => node.id === findId)!.data);
  await expect.poll(async () => (await stored()).fieldId).toBe(speedId);
  expect(await stored()).not.toHaveProperty("fields");
  expect(await stored()).not.toHaveProperty("structGuid");
  // With a field picked, neither node has an error left.
  await compileGraph(page);
  const errorBadge = (node: Locator) => node.getByRole("button", { name: /^\d+ Errors?$/ });
  for (const node of [find, sort]) await expect(errorBadge(node)).toHaveCount(0, { timeout: 15_000 });
  await shot(graph, "field-nodes-picked", outputPath);

  // Picking another field drops the Value typed for the old one.
  const typed = await host(page).content(MAIN_CLASS_FILE) as SerializedGraph;
  expect(await host(page).setGraph({
    ...typed,
    nodes: typed.nodes.map((node) => node.id === findId ? { ...node, data: { ...node.data, "default:value": 2.5 } } : node),
  })).toBe(true);
  await expect.poll(async () => (await stored())["default:value"]).toBe(2.5);
  await findPicker.click();
  await menu.getByTestId(`search-item-${comboId}`).click();
  await expect(findPicker).toHaveText("Highest Combo Multiplier");
  await expect.poll(async () => (await stored()).fieldId).toBe(comboId);
  expect(await stored()).not.toHaveProperty("default:value");

  // Renaming the field in the Structure shows the new name on both nodes; the stored id is unchanged.
  await openAssetFromBrowser(page, STRUCT_FILE);
  const structure = await selectField(page, "HighestComboMultiplier");
  const nameField = structure.getByRole("textbox", { name: "Name", exact: true });
  await nameField.fill("High Score");
  await nameField.press("Enter");
  await expect(page.getByTestId("structure-members-panel")).toContainText("High Score");
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(findPicker).toHaveText("High Score");
  await expect(sortPicker).toHaveText("High Score");
  expect((await stored()).fieldId).toBe(comboId);

  // Deleting it asks first (the nodes use it), then both read Missing Field and Compiler Results reports the error.
  await openAssetFromBrowser(page, STRUCT_FILE);
  await selectField(page, "High Score");
  await page.getByTestId("structure-remove-field").click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByTestId("structure-members-panel")).not.toContainText("High Score");
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(findPicker).toHaveText("Missing Field");
  await expect(sortPicker).toHaveText("Missing Field");
  await compileGraph(page);
  for (const node of [find, sort]) await expect(errorBadge(node)).toHaveText("1 Error", { timeout: 15_000 });
  await shot(find, "field-picker-missing", outputPath);
  const workspace = page.getByTestId("document-workspace-graph");
  await workspace.locator(".dv-tab", { hasText: "Compiler Results" }).click();
  const results = workspace.getByTestId("compiler-results");
  await expect(results).toContainText("Find Array Item by Field's field is no longer in PlayerStats. Pick another field on the node.", { timeout: 15_000 });
  await expect(results).toContainText("Sort Array by Field's field is no longer in PlayerStats. Pick another field on the node.");

  // Undo in the Structure's tab brings the field back, with what the delete changed in the graph.
  await openAssetFromBrowser(page, STRUCT_FILE);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByTestId("structure-members-panel")).toContainText("High Score");
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(findPicker).toHaveText("High Score");
  await expect(sortPicker).toHaveText("High Score");
});
