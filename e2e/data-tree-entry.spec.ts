import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createDataDefinitionAsset, createDataTreeAsset, createDataTreeEntry, MAIN_CLASS_FILE, type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { compileGraph } from "./compile";
import { openMinimalTestProject } from "./minimal-project";
import { enableTapToConnect, openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

type TestHost = {
  __hapticTest: {
    openDocumentContent: (path: string) => unknown;
    setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
  };
};

const STATS_GUID = "00000000-0000-4000-8000-0000000000d1";
const TREE_GUID = "00000000-0000-4000-8000-0000000000d2";
const TREE_FILE = "assets/Items.datatree.hasset";
const FIELDS = [{ id: "f-label", name: "Label", typeId: "string", defaultValue: "" }];
const ENTRY = { structGuid: "engine:DataTreeEntry", title: "Break Data Tree Entry",
  fields: [{ name: "Tree", typeId: "asset", typeClassId: "DataTree" }, { name: "Entry", typeId: "string" }] };

test.use({ deviceScaleFactor: 2, actionTimeout: 15_000 });

/** The minimal project with a Data Tree of weapons. */
async function dataProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const definition = { ...createDataDefinitionAsset(FIELDS) };
  const tree = { ...createDataTreeAsset(STATS_GUID, [
    createDataTreeEntry({ id: "e-weapons", name: "Weapons", definitionGuid: null }),
    createDataTreeEntry({ id: "e-sword", name: "Sword", parentId: "e-weapons", values: { "f-label": "Iron Edge" }, schema: FIELDS }),
    createDataTreeEntry({ id: "e-axe", name: "Axe", parentId: "e-weapons", values: { "f-label": "Oak Axe" }, schema: FIELDS }),
  ]) };
  files.set("assets/ItemStats.datadefinition.hasset", await encodeAssetDocument(
    { type: "DataDefinition", name: "ItemStats", guid: STATS_GUID, version: 1, payload: definition }, { headerPayload: definition }));
  files.set(TREE_FILE, await encodeAssetDocument(
    { type: "DataTree", name: "Items", guid: TREE_GUID, version: 1, dependencies: [STATS_GUID], payload: tree }, { headerPayload: tree }));
  return files;
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

async function playAndReadPrint(page: Page, expected: string): Promise<void> {
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay")).toContainText(expected, { timeout: 30_000 });
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
}

/** An action of the Data Tree entry `name`'s menu, in its open tab. */
async function entryAction(page: Page, id: string, name: string, action: string): Promise<Locator> {
  const tree = page.locator('[data-testid="document-workspace-data-tree"]:visible');
  await tree.getByTestId(`tree-row-${id}`).click();
  await tree.getByTestId(`tree-row-${id}`).getByRole("button", { name: `Entry Menu for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  return tree;
}

test("a Data Tree Entry variable picks an entry of its tree, follows a rename in the editor and in Play, and reports a removed entry", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await enableTapToConnect(page);
  await openMinimalTestProject(page, await dataProject());
  await openMainScene(page);
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  const workspace = page.getByTestId("document-workspace-graph");
  const graphPanel = workspace.getByTestId("graph-panel");
  await expect(graphPanel).toBeVisible({ timeout: 15_000 });

  // A Class variable of the type: with no Tree, its Entry is disabled.
  await page.getByTestId("class-add-variables").click();
  await page.getByTestId("class-add-variables-menu").getByTestId("search-item-struct").click();
  const rename = page.getByTestId("my-class-panel").getByRole("textbox", { name: "Rename NewVariable", exact: true });
  await expect(rename).toBeFocused();
  await rename.fill("Weapon");
  await rename.press("Enter");
  const inspector = page.getByTestId("inspector-member-variable").filter({ visible: true });
  await inspector.getByTestId("inspector-member-type-asset").click();
  await page.getByTestId("inspector-member-type-asset-picker-query").fill("Data Tree Entry");
  await page.getByTestId("inspector-member-type-asset-picker").getByTestId("search-item-engine:DataTreeEntry").click();
  const entry = inspector.getByRole("combobox", { name: "Entry", exact: true });
  await expect(entry).toBeDisabled();

  // The Tree lists Data Trees alone; then the Entry lists that tree's entries.
  await inspector.getByRole("button", { name: "Tree", exact: true }).click();
  const trees = page.getByTestId("inspector-member-default-asset-picker");
  await expect(trees.getByTestId(`search-item-${TREE_GUID}`)).toBeVisible();
  await expect(trees.getByTestId(`search-item-${STATS_GUID}`)).toHaveCount(0);
  await trees.getByTestId(`search-item-${TREE_GUID}`).click();
  await expect(entry).toBeEnabled();
  await entry.click();
  await expect(page.getByTestId("search-item-Weapons/Axe")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("entry-picker-open.png") });
  await page.getByTestId("search-item-Weapons/Sword").click();
  await expect(entry).toHaveText("Weapons/Sword");
  await inspector.screenshot({ path: testInfo.outputPath("inspector-rows.png") });

  // Begin Play: Get Weapon, Break, Read Data Entry, Print.
  const stored = () => page.evaluate((path) => (globalThis as unknown as TestHost).__hapticTest.openDocumentContent(path), MAIN_CLASS_FILE) as Promise<SerializedGraph>;
  const content = await stored();
  const weapon = content.members!.find((member) => member.name === "Weapon")!;
  expect(weapon.defaultValue).toEqual({ Tree: TREE_GUID, Entry: "Weapons/Sword", EntryId: "e-sword" });
  expect(await page.evaluate((graph) => (globalThis as unknown as TestHost).__hapticTest.setMainGraphContent(graph), {
    ...content,
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "weapon", type: "variables.get", position: { x: -360, y: 260 }, data: {
        variableName: "Weapon", variableId: weapon.id, scope: "member", implicitSelf: true, typeId: "struct", typeClassId: "engine:DataTreeEntry",
      } },
      { id: "break", type: "struct.break", position: { x: 40, y: 260 }, data: ENTRY },
      { id: "read", type: "data.readEntry", position: { x: 520, y: 260 }, data: {} },
      { id: "fields", type: "struct.break", position: { x: 1000, y: 260 }, data: { structGuid: STATS_GUID, fields: FIELDS, dataDefinition: true } },
      { id: "print", type: "debug.print", position: { x: 1380, y: 0 }, data: { "default:key": "weapon", "default:duration": 60 } },
    ],
    edges: [
      { id: "exec", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" },
      { id: "label", source: "fields", sourceHandle: "f-label", target: "print", targetHandle: "value" },
    ],
  } as SerializedGraph)).toBe(true);
  const node = (id: string) => graphPanel.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(node("weapon")).toBeVisible({ timeout: 15_000 });
  // An unwired pin of the type shows both pickers on the node.
  await expect(node("break").getByTestId("property-break:in:Entry")).toBeDisabled();
  await node("break").getByTestId("property-break:in:break:in:Tree").click();
  await page.getByTestId("graph-pin-asset-picker").getByTestId(`search-item-${TREE_GUID}`).click();
  await node("break").getByTestId("property-break:in:Entry").click();
  await page.getByTestId("search-item-Weapons/Axe").click();
  await expect(node("break").getByTestId("property-break:in:Entry")).toHaveText("Weapons/Axe");
  await node("break").screenshot({ path: testInfo.outputPath("pin-pickers.png") });

  await graphPanel.getByRole("button", { name: "Size Graph to Fit" }).click();
  const edges = graphPanel.locator(".react-flow__edge");
  await connect(node("weapon"), "value", node("break"), "in");
  await expect(edges).toHaveCount(3);
  await connect(node("break"), "Tree", node("read"), "tree");
  await expect(edges).toHaveCount(4);
  await connect(node("break"), "Entry", node("read"), "entryPath");
  await expect(edges).toHaveCount(5);
  // With both wired, the Data Definition is chosen on the node.
  await node("read").getByText("Read Data Entry", { exact: true }).click();
  await page.getByTestId("inspector-data-properties").getByRole("combobox", { name: "Data Definition", exact: true }).click();
  await page.getByRole("option", { name: "ItemStats", exact: true }).click();
  await expect(node("read")).toContainText("Read ItemStats Data");
  await connect(node("read"), "value", node("fields"), "in");
  await expect(edges).toHaveCount(6);
  await playAndReadPrint(page, "Iron Edge");

  // Renaming the entry moves its path: the value follows it, with nothing to pick again and nothing to report.
  await openAssetFromBrowser(page, TREE_FILE);
  const tree = await entryAction(page, "e-sword", "Sword", "Rename");
  const renameEntry = tree.getByRole("textbox", { name: "Rename Sword", exact: true });
  await expect(renameEntry).toBeFocused();
  await renameEntry.fill("Blade");
  await renameEntry.press("Enter");
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await page.getByTestId("my-class-panel").getByText("Weapon", { exact: true }).click();
  await expect(entry).toHaveText("Weapons/Blade");
  expect((await stored()).members!.find((member) => member.name === "Weapon")!.defaultValue).toMatchObject({ Entry: "Weapons/Sword" });
  await workspace.locator(".dv-tab", { hasText: "Compiler Results" }).click();
  const results = workspace.getByTestId("compiler-results");
  const missing = "has no entry at";
  await expect(results).not.toContainText(missing);
  await playAndReadPrint(page, "Iron Edge");
  await expect(results).not.toContainText(missing);

  // Without the entry, the row says so and Compiler Results warns by the variable's name.
  await openAssetFromBrowser(page, TREE_FILE);
  await entryAction(page, "e-sword", "Blade", "Remove Subtree");
  await page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
  await expect(tree.getByTestId("tree-row-e-sword")).toHaveCount(0);
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await page.getByTestId("my-class-panel").getByText("Weapon", { exact: true }).click();
  await expect(entry).toHaveText("Missing Entry (Weapons/Sword)");
  await compileGraph(page);
  await expect(results).toContainText("Weapon: 'Items' has no entry at 'Weapons/Sword'. Choose an existing entry.", { timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath("missing-entry.png") });
});
