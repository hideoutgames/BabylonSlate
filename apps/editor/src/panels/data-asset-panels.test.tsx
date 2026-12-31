import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { IndexedAsset } from "@haptic/assets";
import { documentId, isDataTreeAsset, type DataDefinitionField, type DocumentRef } from "@haptic/core";
import { createDataEntryForDefinition } from "@haptic/scripting";
import { ColorPaletteProvider, TagProvider } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import type { OpenDocument } from "../services/document-service";
import { DataAssetEditingProvider, useDataAssetEditing } from "../context/data-asset-editing-context";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { KeybindProvider } from "../context/keybind-context";
import { DataTreeHierarchyPanel, DataTreeValuesPanel, DataTreeEntriesPanel, DataTreeValidationPanel } from "./data-asset-panels";
import { collectGraphTypeAssets, typeSchemasFromGraphAssets } from "../lib/logic-graph-document";

const state = vi.hoisted(() => ({
  documents: [] as OpenDocument[], assets: [] as IndexedAsset[], apply: vi.fn(), open: vi.fn(), locked: false,
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: state.documents, getOpenDocuments: () => state.documents,
  applyAssetDocumentChange: state.apply, openDocument: state.open,
  assetRegistry: {
    list: () => state.assets,
    getByGuid: (guid: string) => state.assets.find((entry) => entry.header.guid === guid),
    getRoot: () => ({ readOnly: state.locked }),
  },
})));
const props = {} as IDockviewPanelProps;
const fields: DataDefinitionField[] = [{ id: "damage", name: "Damage", typeId: "float", defaultValue: 10 }];
const treePath = "assets/Weapons.datatree.hasset";
const treeId = `data-tree:${treePath}`;
function indexed(guid: string, name: string, type: string, payload: Record<string, unknown>, path = `assets/${name}.hasset`): IndexedAsset {
  return { rootId: "project", path, header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, name, type, version: 1, engineVersion: "0.0.0", mode: "thin", dependencies: [], payload, chunks: [] } };
}
function opened(kind: DocumentRef["kind"], path: string, content: Record<string, unknown>): OpenDocument {
  return { id: documentId({ kind, path }), ref: { kind, path, label: path }, content, layout: null, dirty: false };
}
let captured: ReturnType<typeof useDataAssetEditing>;
function CaptureTreeState() { captured = useDataAssetEditing(); return null; }
function TreeViewFixture() {
  return <DocumentWorkspaceProvider documentId={treeId}><DataAssetEditingProvider><CaptureTreeState /><DataTreeHierarchyPanel {...props} /><DataTreeEntriesPanel {...props} /><DataTreeValuesPanel {...props} /><DataTreeValidationPanel {...props} /></DataAssetEditingProvider></DocumentWorkspaceProvider>;
}
function tree() {
  const content = state.documents[0]?.content;
  if (!isDataTreeAsset(content)) throw new Error("Expected the tree fixture");
  return content;
}
function configureEntries(nextFields: DataDefinitionField[], rows: Array<{ id: string; name: string; values: Record<string, unknown> }>) {
  state.assets[0]!.header.payload = { kind: "dataDefinition", fields: nextFields };
  const schemas = typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets: state.assets, openDocuments: [] }));
  state.documents[0]!.content = { kind: "dataTree", defaultDefinitionGuid: "stats", entries: rows.map((row) => ({ ...createDataEntryForDefinition("stats", nextFields, schemas, row.name, row.id), values: row.values })) };
}
beforeEach(() => {
  state.locked = false;
  state.assets = [indexed("stats", "Stats", "DataDefinition", { kind: "dataDefinition", fields }), indexed("weapons", "Weapons", "DataTree", { kind: "dataTree", defaultDefinitionGuid: "stats", entries: [] }, treePath)];
  state.documents = [opened("data-tree", treePath, { kind: "dataTree", defaultDefinitionGuid: "stats", entries: [] })];
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25 } }]);
  state.apply.mockImplementation(async (id: string, next: Record<string, unknown>) => {
    state.documents = state.documents.map((doc) => doc.id === id ? { ...doc, content: next, dirty: true } : doc);
    return true;
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("edits owned entries through one tree document and shares live values between cells and Values", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 60, Retired: "keep" } }]);
  const view = render(<TreeViewFixture />);
  fireEvent.change(screen.getByRole("textbox", { name: "Sword Damage" }), { target: { value: "75" } });
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 75, Retired: "keep" }));
  expect(state.apply).toHaveBeenLastCalledWith(treeId, expect.objectContaining({ entries: [expect.objectContaining({ id: "sword" })] }), "data:sword:damage");
  view.rerender(<TreeViewFixture />);
  expect((screen.getByLabelText("Damage") as HTMLInputElement).value).toBe("75");
  fireEvent.click(screen.getByRole("button", { name: "Reset Damage" }));
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 10, Retired: "keep" }));
  expect(state.documents).toHaveLength(1);
  expect(state.open).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
});

it("clamps a number typed in a cell to its field's limits, as Values does", async () => {
  configureEntries([{ ...fields[0]!, min: 0, max: 100 }], [{ id: "sword", name: "Sword", values: { damage: 60 } }]);
  render(<TreeViewFixture />);
  const cell = screen.getByRole("textbox", { name: "Sword Damage" });
  fireEvent.change(cell, { target: { value: "-5" } });
  fireEvent.blur(cell);
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 0 }));
});

it("searches values and sorts visible entries without reordering stored data", () => {
  configureEntries([...fields, { id: "label", name: "Label", typeId: "string" }], [
    { id: "sword", name: "Sword", values: { damage: 50, label: "Training" } },
    { id: "axe", name: "Axe", values: { damage: 15, label: "Heavy" } },
  ]);
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Sort by Damage" }));
  const rows = within(screen.getByRole("grid", { name: "Branch Entries" })).getAllByRole("row");
  expect(rows[1]?.getAttribute("data-testid")).toBe("data-tree-entry-axe");
  expect(tree().entries.map((row) => row.id)).toEqual(["sword", "axe"]);
  fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value: "training" } });
  expect(screen.getByTestId("data-tree-entry-sword")).toBeTruthy();
  expect(screen.queryByTestId("data-tree-entry-axe")).toBeNull();
  expect(state.apply).not.toHaveBeenCalled();
});

it.each<{ column: string; field: { typeId: string; typeClassId?: string; defaultValue?: number }; values: unknown[] }>([
  { column: "Rarity", field: { typeId: "enum", typeClassId: "rarity" }, values: ["m3", "m1", "m2"] },
  { column: "Icon", field: { typeId: "asset", typeClassId: "Texture" }, values: ["guid-3", "guid-1", "guid-2"] },
  { column: "Category", field: { typeId: "tag" }, values: [3, 1, 2] },
  { column: "Spawn", field: { typeId: "struct", typeClassId: "engine:IntRange" }, values: [{ Min: -10, Max: 1 }, { Min: 10, Max: 12 }, { Min: -5, Max: 40 }] },
  { column: "Added Later", field: { typeId: "float", defaultValue: 5 }, values: [1, 9, undefined] },
])("sorts the $column column by what its cells show, not by what is stored", ({ column, field, values }) => {
  // The names of members, assets and tags run against their ids, so sorting by the ids gives another order.
  state.assets.push(
    indexed("rarity", "Rarity", "Enum", { kind: "enum", members: [{ id: "m1", name: "Rare" }, { id: "m2", name: "Epic" }, { id: "m3", name: "Common" }] }),
    ...["Water", "Stone", "Acid"].map((name, index) => indexed(`guid-${index + 1}`, name, "Texture", {})),
  );
  const tags = ["Weapon", "Shield", "Armor"].map((path, index) => ({ id: index + 1, path, parentId: 0 }));
  configureEntries([{ id: "column", name: column, ...field }], ["First", "Last", "Middle"].map((name, index) => ({ id: name.toLowerCase(), name, values: values[index] === undefined ? {} : { column: values[index] } })));
  if (values.includes(undefined)) tree().entries[2]!.schema = [];
  render(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  const rowIds = () => within(screen.getByRole("grid", { name: "Branch Entries" })).getAllByRole("row").slice(1).map((row) => row.getAttribute("data-testid"));
  fireEvent.click(screen.getByRole("button", { name: `Sort by ${column}` }));
  expect(rowIds()).toEqual(["first", "middle", "last"].map((id) => `data-tree-entry-${id}`));
  fireEvent.click(screen.getByRole("button", { name: `Sort by ${column}` }));
  expect(rowIds()).toEqual(["last", "middle", "first"].map((id) => `data-tree-entry-${id}`));
});

it("shows and finds a collection's items and a Structure's fields by their names, never as stored data", () => {
  state.assets.push(
    indexed("element", "Element", "Enum", { kind: "enum", members: [{ id: "m7", name: "Fire" }, { id: "m8", name: "Ice" }] }),
    indexed("guid-77", "Ember", "Texture", {}),
    indexed("hit", "Hit", "Structure", { kind: "structure", fields: [
      { id: "f-70", name: "damage", typeId: "float" }, { id: "f-71", name: "element", typeId: "enum", typeClassId: "element" }, { id: "f-72", name: "icon", typeId: "asset", typeClassId: "Texture" },
    ] }),
  );
  const hit = (damage: number, element: string) => ({ "f-70": damage, "f-71": element, "f-72": "guid-77" });
  configureEntries([
    { id: "f-1", name: "Elements", typeId: "enum", typeClassId: "element", container: "array" },
    { id: "f-2", name: "Resist", typeId: "float", container: "map", keyTypeId: "enum", keyTypeClassId: "element" },
    { id: "f-3", name: "Hit", typeId: "struct", typeClassId: "hit" },
    { id: "f-4", name: "Combo", typeId: "struct", typeClassId: "hit", container: "array" },
  ], [
    { id: "one", name: "One", values: { "f-1": ["m7", "m8"], "f-2": [{ key: "m7", value: 0.5 }], "f-3": hit(12, "m7"), "f-4": [hit(1, "m7"), hit(2, "m8")] } },
    { id: "two", name: "Two", values: { "f-1": [], "f-2": [], "f-3": hit(9, "m8"), "f-4": [] } },
  ]);
  render(<TreeViewFixture />);
  const cells = (id: string) => within(screen.getByTestId(`data-tree-entry-${id}`)).getAllByRole("gridcell").map((cell) => cell.textContent);
  expect(cells("one")).toEqual(expect.arrayContaining([
    "Fire, Ice", "Fire: 0.5", "Damage: 12, Element: Fire, Icon: Ember",
    "(Damage: 1, Element: Fire, Icon: Ember), (Damage: 2, Element: Ice, Icon: Ember)",
  ]));
  expect(cells("two")).toEqual(expect.arrayContaining(["No Items", "No Entries", "Damage: 9, Element: Ice, Icon: Ember"]));
  const found = (value: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value } });
    return ["one", "two"].filter((id) => screen.queryByTestId(`data-tree-entry-${id}`));
  };
  for (const [query, ids] of [["fire", ["one"]], ["damage: 9", ["two"]], ["ember", ["one", "two"]], ["m7", []], ["f-7", []], ["guid", []], ["key", []]] as const) expect(found(query), query).toEqual(ids);
});

it("finds a number both as it is stored and as fields show it", () => {
  configureEntries([{ id: "speed", name: "Speed", typeId: "float" }, { id: "offset", name: "Offset", typeId: "vec3" }], [
    { id: "one", name: "One", values: { speed: 0.6666, offset: { x: 1.5, y: 2, z: -3 } } },
    { id: "two", name: "Two", values: { speed: 4, offset: { x: 0, y: 0, z: 0 } } },
  ]);
  render(<TreeViewFixture />);
  expect(screen.getByTestId("data-tree-entry-one").textContent).toContain("1.50, 2.00, −3.00");
  const found = (value: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value } });
    return ["one", "two"].filter((id) => screen.queryByTestId(`data-tree-entry-${id}`));
  };
  for (const query of ["0.67", "0.6666", "1.50, 2.00, −3.00", "1.5 2 -3", "-3.00"]) expect(found(query), query).toEqual(["one"]);
});

it.each(["sorted", "searched"])("keeps a cell on its entry while typing moves it in a %s table", async (table) => {
  configureEntries(fields, [["apple", "Apple", 10], ["bread", "Bread", 20], ["candle", "Candle", 100]].map(([id, name, damage]) => ({ id: String(id), name: String(name), values: { damage } })));
  const view = render(<TreeViewFixture />);
  if (table === "sorted") fireEvent.click(screen.getByRole("button", { name: "Sort by Damage" }));
  else fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value: "10" } });
  const rowIds = () => within(screen.getByRole("grid", { name: "Branch Entries" })).getAllByRole("row").slice(1).map((row) => row.getAttribute("data-testid"));
  const before = rowIds();
  const cell = screen.getByRole("textbox", { name: "Apple Damage" });
  act(() => cell.focus());
  for (const value of ["2", "25"]) {
    await act(async () => { fireEvent.change(cell, { target: { value } }); });
    view.rerender(<TreeViewFixture />);
  }
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Apple Damage");
  expect(rowIds()).toEqual(before);
  await act(async () => { cell.blur(); });
  view.rerender(<TreeViewFixture />);
  expect(tree().entries.map((entry) => [entry.name, entry.values.damage])).toEqual([["Apple", 25], ["Bread", 20], ["Candle", 100]]);
  // Leaving the cells sorts and filters the table by the new value.
  expect(rowIds()).toEqual((table === "sorted" ? ["bread", "apple", "candle"] : ["candle"]).map((id) => `data-tree-entry-${id}`));
});

it.each([
  { edit: "a number, applied as it is typed", typeId: "float", values: [10, 20, 100], typed: "25", stored: 25 },
  { edit: "a text, applied by the press", typeId: "string", values: ["a", "b", "z"], typed: "c", stored: "c" },
])("sorts a table by $edit once the press that left the cell has clicked, so the click lands on the row pressed", async ({ typeId, values, typed, stored }) => {
  configureEntries([{ id: "rank", name: "Rank", typeId }], ["Apple", "Bread", "Candle"].map((name, index) => ({ id: name.toLowerCase(), name, values: { rank: values[index] } })));
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Sort by Rank" }));
  const grid = screen.getByRole("grid", { name: "Branch Entries" });
  const rowIds = () => within(grid).getAllByRole("row").slice(1).map((row) => row.getAttribute("data-testid"));
  const cell = screen.getByRole("textbox", { name: "Apple Rank" });
  act(() => cell.focus());
  await act(async () => { fireEvent.change(cell, { target: { value: typed } }); });
  view.rerender(<TreeViewFixture />);
  const bread = screen.getByTestId("data-tree-entry-bread");
  await act(async () => dispatchPointerEvent(bread, "pointerdown", { pointerType: "mouse" }));
  expect(tree().entries[0]!.values).toEqual({ rank: stored });
  view.rerender(<TreeViewFixture />);
  fireEvent.mouseDown(bread);
  // The press's default action: focus goes to the grid, the row's nearest focusable ancestor.
  act(() => grid.focus());
  view.rerender(<TreeViewFixture />);
  // A browser clicks only an element that is still there on release.
  expect(bread.isConnected).toBe(true);
  fireEvent.mouseUp(bread);
  fireEvent.click(bread);
  await waitFor(() => expect(rowIds()).toEqual(["data-tree-entry-bread", "data-tree-entry-apple", "data-tree-entry-candle"]));
  expect(screen.getByTestId("data-tree-entry-bread").getAttribute("aria-selected")).toBe("true");
});

it("hides columns and validation selects and reveals the affected row and field", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: "invalid" } }, { id: "axe", name: "Axe", values: { damage: 15 } }]);
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByTestId("context-menu-item-columns"));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Damage" }));
  fireEvent.keyDown(screen.getByRole("menuitemcheckbox", { name: "Damage" }), { key: "Escape" });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("columnheader", { name: /Damage/ })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value: "Axe" } });
  expect(screen.queryByTestId("data-tree-entry-sword")).toBeNull();
  // The issue names the entry by its path and the field by its label, never by ids.
  expect(screen.getByTestId("data-validation-issue").textContent).toMatch(/Sword › Damage$/);
  fireEvent.click(screen.getByTestId("data-validation-issue"));
  await waitFor(() => expect(screen.getByTestId("data-tree-entry-sword").getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByRole("columnheader", { name: /Damage/ })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText("Damage"));
});

it("keeps an entry's value through a Definition field rename with nothing to apply", async () => {
  state.assets[0]!.header.payload = { kind: "dataDefinition", fields: [{ id: "damage", name: "Power", typeId: "float", defaultValue: 100 }] };
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  // Values are keyed by field id, so the renamed field still finds its value.
  expect((screen.getByLabelText("Power") as HTMLInputElement).value).toBe("25");
  expect((screen.getByLabelText("Power") as HTMLInputElement).disabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Review Changes" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Power"), { target: { value: "30" } });
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 30 }));
});

it("requires explicit field reconciliation for a field added beside a rename and retains values", async () => {
  state.assets[0]!.header.payload = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Power", typeId: "float", defaultValue: 100 },
    { id: "speed", name: "Speed", typeId: "float", defaultValue: 3 },
  ] };
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  expect((screen.getByLabelText("Speed") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("Power") as HTMLInputElement).value).toBe("25");
  fireEvent.click(screen.getByRole("button", { name: "Review Changes" }));
  fireEvent.click(await screen.findByRole("button", { name: "Apply Changes" }));
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 25, speed: 3 }));
  view.rerender(<TreeViewFixture />);
  expect((screen.getByLabelText("Speed") as HTMLInputElement).disabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Review Changes" })).toBeNull();
});

it.each(["edit", "reset"] as const)("allows %s to repair an incompatible field type after applying Definition changes", async (repair) => {
  tree().entries[0] = { id: "sword", parentId: null, name: "Sword", values: { damage: "previous text", retired: "material-guid" }, schema: [{ id: "damage", name: "Damage", typeId: "string" }, { id: "retired", name: "Retired", typeId: "asset", typeClassId: "Material" }] };
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  fireEvent.click(screen.getByRole("button", { name: "Review Changes" }));
  fireEvent.click(await screen.findByRole("button", { name: "Apply Changes" }));
  await act(async () => { await Promise.resolve(); });
  view.rerender(<TreeViewFixture />);
  expect((screen.getByLabelText("Damage") as HTMLInputElement).disabled).toBe(false);
  if (repair === "edit") fireEvent.change(screen.getByLabelText("Damage"), { target: { value: "15" } });
  else fireEvent.click(screen.getByRole("button", { name: "Reset Damage" }));
  await waitFor(() => expect(tree().entries[0]).toMatchObject({ values: { damage: repair === "edit" ? 15 : 10, retired: "material-guid" }, schema: [{ id: "damage", name: "Damage", typeId: "float" }, { id: "retired", name: "Retired", typeId: "asset", typeClassId: "Material" }] }));
  view.rerender(<TreeViewFixture />);
  expect(screen.queryByRole("button", { name: "Review Changes" })).toBeNull();
});

it("edits nested tag-keyed maps and arrays while retaining retired values", async () => {
  state.assets.push(indexed("settings", "Settings", "DataDefinition", { kind: "dataDefinition", fields: [
    { id: "weights", name: "Weights", typeId: "float", container: "array" }, { id: "material", name: "Material", typeId: "asset", typeClassId: "Material" },
  ] }), indexed("material", "Stone", "Material", {}));
  configureEntries([{ id: "rewards", name: "Rewards", typeId: "struct", typeClassId: "settings", container: "map", keyTypeId: "tag" }], [{ id: "sword", name: "Sword", values: { rewards: [{ key: 0, value: { weights: [1], material: "", Retired: "keep" } }] } }]);
  const tags = [{ id: 7, path: "Reward", parentId: 0 }];
  const view = render(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  fireEvent.change(screen.getByLabelText("Rewards Value 1 Weights Item 1"), { target: { value: "3" } });
  await waitFor(() => expect(tree().entries[0]?.values).toMatchObject({ rewards: [{ key: 0, value: { weights: [3], material: "", Retired: "keep" } }] }));
  view.rerender(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  fireEvent.click(screen.getByLabelText("Rewards Key 1"));
  fireEvent.keyDown(screen.getByRole("tree", { name: "Tags" }), { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("tree", { name: "Tags" }), { key: "Enter" });
  await waitFor(() => expect(tree().entries[0]?.values).toMatchObject({ rewards: [{ key: 7, value: { weights: [3], Retired: "keep" } }] }));
  view.rerender(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  fireEvent.click(screen.getByLabelText("Rewards Value 1 Material"));
  fireEvent.click(await screen.findByRole("option", { name: /Stone/ }));
  await waitFor(() => expect(tree().entries[0]?.values).toMatchObject({ rewards: [{ key: 7, value: { weights: [3], material: "material", Retired: "keep" } }] }));
});

it("uses project Tag and TagContainer controls without dropping unavailable IDs on another edit", async () => {
  configureEntries([{ id: "tag", name: "Category", typeId: "tag" }, { id: "tags", name: "Categories", typeId: "struct", typeClassId: "engine:TagContainer" }], [{ id: "sword", name: "Sword", values: { tag: 7, tags: { Tags: [7, 99] } } }]);
  const tags = [{ id: 7, path: "Reward", parentId: 0 }];
  const view = render(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  expect(screen.getByRole("button", { name: "Category" }).textContent).toContain("Reward");
  fireEvent.click(screen.getByRole("button", { name: "Category" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear Selection" }));
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ tag: 0, tags: { Tags: [7, 99] } }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  view.rerender(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Categories" }));
  fireEvent.click(screen.getByRole("button", { name: "Deselect All" }));
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ tag: 0, tags: { Tags: [] } }));
});

it("keeps locked trees read-only including collection actions", () => {
  configureEntries([{ id: "amounts", name: "Amounts", typeId: "float", container: "array" }], [{ id: "sword", name: "Sword", values: { amounts: [10] } }]);
  state.locked = true;
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  expect((screen.getByRole("button", { name: "New Entry" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByLabelText("Amounts Item 1") as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
  expect(state.apply).not.toHaveBeenCalled();
});

it("reports recursive Definitions without recursing through property controls", () => {
  state.assets[0]!.header.payload = { kind: "dataDefinition", fields: [{ id: "self", name: "Self", typeId: "struct", typeClassId: "stats" }] };
  tree().entries[0] = { id: "sword", parentId: null, name: "Sword", values: { self: {} } };
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  expect(screen.getByText("Recursive Definition")).toBeTruthy();
  expect(screen.queryByLabelText("Self Self")).toBeNull();
});

it("pastes a typed 2 by 2 table over sorted visible entries as one tree change", async () => {
  configureEntries([...fields, { id: "enabled", name: "Enabled", typeId: "bool" }], [
    { id: "sword", name: "Sword", values: { damage: 50, enabled: false } },
    { id: "axe", name: "Axe", values: { damage: 15, enabled: true } },
  ]);
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Sort by Damage" }));
  fireEvent.paste(screen.getByRole("textbox", { name: "Axe Damage" }), { clipboardData: { getData: () => "25\ttrue\r\n10\tfalse\r\n" } });
  await waitFor(() => expect(tree().entries.map((row) => [row.id, row.values])).toEqual([
    ["sword", { damage: 10, enabled: false }], ["axe", { damage: 25, enabled: true }],
  ]));
  expect(state.apply).toHaveBeenCalledTimes(1);
  expect(state.apply).toHaveBeenCalledWith(treeId, expect.objectContaining({ entries: expect.any(Array) }), undefined);
});

it.each(["invalid", "100"])("rejects an invalid batch paste atomically when a later row contains %s", async (value) => {
  configureEntries([{ ...fields[0]!, max: 60 }, { id: "enabled", name: "Enabled", typeId: "bool" }], [
    { id: "sword", name: "Sword", values: { damage: 50, enabled: false } },
    { id: "axe", name: "Axe", values: { damage: 15, enabled: true } },
  ]);
  const before = structuredClone(tree());
  render(<TreeViewFixture />);
  fireEvent.paste(screen.getByRole("textbox", { name: "Sword Damage" }), { clipboardData: { getData: () => `25\ttrue\n${value}\tfalse` } });
  await waitFor(() => expect(screen.getByText("Data Edit Failed")).toBeTruthy());
  expect(tree()).toEqual(before);
  expect(state.apply).not.toHaveBeenCalled();
});

it("diagnoses duplicate entry identities and disables mutations without silently replacing IDs", () => {
  configureEntries(fields, [{ id: "same", name: "Sword", values: { damage: 25 } }, { id: "same", name: "Axe", values: { damage: 15 } }]);
  const before = structuredClone(tree());
  render(<TreeViewFixture />);
  expect(screen.getByText("Entries need unique, non-empty identities without surrounding whitespace.")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Sword Damage" })).toBeNull();
  expect((screen.getByRole("button", { name: "New Entry" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Add Root" }) as HTMLButtonElement).disabled).toBe(true);
  expect(state.apply).not.toHaveBeenCalled();
  expect(tree()).toEqual(before);
});

it("adds children with owned defaults, keeps stable identities on rename, and inherits only the Definition", async () => {
  delete tree().entries[0]!.definitionGuid;
  const view = render(<TreeViewFixture />);
  fireEvent.keyDown(screen.getByRole("tree", { name: "Data Tree" }), { key: "Home" });
  fireEvent.click(screen.getByRole("button", { name: "Add Child" }));
  await waitFor(() => expect(tree().entries).toHaveLength(2));
  const child = tree().entries[1]!;
  expect(child).toMatchObject({ parentId: "sword", name: "New Entry", values: { damage: 10 } });
  expect(child.definitionGuid).toBeUndefined();
  expect(tree().entries[0]?.values.damage).toBe(25);
  view.rerender(<TreeViewFixture />);
  const created = screen.getByRole("textbox", { name: "Rename New Entry" }) as HTMLInputElement;
  expect([created.selectionStart, created.selectionEnd]).toEqual([0, "New Entry".length]);
  fireEvent.keyDown(created, { key: "Escape" });
  fireEvent.change(screen.getByRole("textbox", { name: "New Entry Damage" }), { target: { value: "40" } });
  await waitFor(() => expect(tree().entries[1]?.values.damage).toBe(40));
  expect(tree().entries[0]?.values.damage).toBe(25);
  view.rerender(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for New Entry" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
  const rename = screen.getByRole("textbox", { name: "Rename New Entry" });
  fireEvent.change(rename, { target: { value: "Iron Sword" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  await waitFor(() => expect(tree().entries[1]).toMatchObject({ id: child.id, parentId: "sword", name: "Iron Sword", values: { damage: 40 } }));
  expect(state.apply).toHaveBeenCalledTimes(3);
});

it("duplicates a whole subtree with independent values and remapped parent IDs then removes it atomically", async () => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: 25 } }]);
  tree().entries[1]!.parentId = "weapons";
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Weapons" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate Subtree" }));
  await waitFor(() => expect(tree().entries).toHaveLength(4));
  await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Duplicate Subtree" })).toBeNull());
  const copiedParent = tree().entries.find((entry) => entry.name === "Weapons Copy")!;
  const copiedChild = tree().entries.find((entry) => entry.parentId === copiedParent.id)!;
  expect(copiedParent.id).not.toBe("weapons");
  expect(copiedChild).toMatchObject({ name: "Sword", values: { damage: 25 } });
  expect(copiedChild.id).not.toBe("sword");
  expect(copiedChild.values).not.toBe(tree().entries.find((entry) => entry.id === "sword")!.values);
  expect(state.apply).toHaveBeenCalledTimes(1);
  view.rerender(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Weapons Copy" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove Subtree" }));
  expect(screen.getByText(/and 1 descendant/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(tree().entries.map((entry) => entry.id)).toEqual(["weapons", "sword"]));
  expect(state.apply).toHaveBeenCalledTimes(2);
});

it("duplicates the selected entry's subtree with Mod+D while the tree has focus, and shows the chord in its menu", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25 } }, { id: "axe", name: "Axe", values: { damage: 30 } }]);
  render(<KeybindProvider><TreeViewFixture /></KeybindProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Sword" }));
  expect(screen.getByRole("menuitem", { name: "Duplicate Subtree" }).textContent).toMatch(/D$/);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  act(() => captured.selectEntry("sword"));
  // Focus elsewhere leaves the chord alone.
  fireEvent.keyDown(document.body, { key: "d", code: "KeyD", ctrlKey: true });
  expect(state.apply).not.toHaveBeenCalled();
  const treeView = screen.getByTestId("data-tree-hierarchy");
  treeView.focus();
  fireEvent.keyDown(treeView, { key: "d", code: "KeyD", ctrlKey: true });
  await waitFor(() => expect(tree().entries.map((entry) => entry.name)).toEqual(["Sword", "Sword Copy", "Axe"]));
  expect(state.apply).toHaveBeenCalledTimes(1);
  expect(captured.selectedEntryId).toBe(tree().entries[1]!.id);
});

it.each(["the tree", "the table"])("asks to remove the selected entry with Delete while %s has the focus, not a field in it", async (where) => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: 25 } }]);
  const view = render(<KeybindProvider><TreeViewFixture /></KeybindProvider>);
  const press = (target: HTMLElement) => {
    act(() => target.focus());
    fireEvent.keyDown(target, { key: "Delete", code: "Delete" });
  };
  const list = where === "the tree" ? screen.getByTestId("data-tree-hierarchy") : screen.getByRole("grid", { name: "Branch Entries" });
  const asked = () => screen.queryByRole("alertdialog");
  press(list);
  expect(asked()).toBeNull();
  act(() => captured.selectEntry("sword"));
  press(screen.getByRole("textbox", { name: "Sword Damage" }));
  press(screen.getByRole("textbox", { name: "Search Entries" }));
  expect(asked()).toBeNull();
  press(list);
  expect(within(asked()!).getByRole("heading", { name: "Remove Subtree" })).toBeTruthy();
  expect(state.apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(tree().entries.map((entry) => entry.id)).toEqual(["weapons"]));
  await waitFor(() => expect(asked()).toBeNull());
  view.rerender(<KeybindProvider><TreeViewFixture /></KeybindProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Weapons" }));
  expect(screen.getByRole("menuitem", { name: /^Remove Subtree/ }).textContent).toMatch(/Del|⌫|⌦/);
});

it("moves entries by canonical paths, excludes descendants from destinations, and retains authored values", async () => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: 25 } }, { id: "armor", name: "Armor", values: { damage: 0 } }]);
  tree().entries[1]!.parentId = "weapons";
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Weapons" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to" }));
  expect(screen.queryByRole("option", { name: /Weapons\/Sword/ })).toBeNull();
  expect(screen.queryByRole("option", { name: /^Weapons/ })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: /Armor/ }));
  await waitFor(() => expect(tree().entries.find((entry) => entry.id === "weapons")!.parentId).toBe("armor"));
  expect(tree().entries.find((entry) => entry.id === "sword")).toMatchObject({ parentId: "weapons", values: { damage: 25 } });
  expect(state.apply).toHaveBeenCalledTimes(1);
  view.rerender(<TreeViewFixture />);
  fireEvent.keyDown(screen.getByRole("tree", { name: "Data Tree" }), { key: "End" });
  expect(within(screen.getByTestId("data-tree-values-panel")).getByText("Armor/Weapons/Sword")).toBeTruthy();
});

it("rejects sibling name collisions and names containing path separators", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 5 } }, { id: "axe", name: "Axe", values: { damage: 25 } }]);
  render(<TreeViewFixture />);
  const renameAxe = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Axe" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByRole("textbox", { name: "Rename Axe" });
    fireEvent.change(input, { target: { value: name } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  renameAxe("sWORD");
  expect(screen.getByText(/unique among siblings/i)).toBeTruthy();
  expect(state.apply).not.toHaveBeenCalled();
  renameAxe("Sword/Child");
  expect(state.apply).not.toHaveBeenCalled();
});

/** The entry has no Definition of its own: its row is greyed and offers no Reset. */
const definitionFollows = () => screen.getByTestId("property-row-entry-definition").hasAttribute("data-inherited");

it("gives the children of a None branch the Definition from further up", async () => {
  tree().entries[0]!.definitionGuid = null;
  const view = render(<TreeViewFixture />);
  fireEvent.keyDown(screen.getByRole("tree", { name: "Data Tree" }), { key: "Home" });
  expect(screen.getByRole("button", { name: "Definition" }).textContent).toBe("None");
  expect(definitionFollows()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Add Child" }));
  await waitFor(() => expect(tree().entries).toHaveLength(2));
  expect(tree().entries[1]).toMatchObject({ parentId: "sword", values: { damage: 10 } });
  expect(tree().entries[1]!.definitionGuid).toBeUndefined();
  view.rerender(<TreeViewFixture />);
  expect(definitionFollows()).toBe(true);
  expect(screen.getByText("Inherited from the tree's default Definition.")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "New Entry Damage" })).toBeTruthy();
});

it("preserves values while overriding a branch to None and returning to its inherited Definition", async () => {
  delete tree().entries[0]!.definitionGuid;
  const view = render(<TreeViewFixture />);
  fireEvent.keyDown(screen.getByRole("tree", { name: "Data Tree" }), { key: "Home" });
  expect(definitionFollows()).toBe(true);
  expect(screen.getByText("Inherited from the tree's default Definition.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Definition" }));
  fireEvent.click(screen.getByRole("option", { name: /None/ }));
  await waitFor(() => expect(tree().entries[0]!.definitionGuid).toBeNull());
  expect(tree().entries[0]!.values).toEqual({ damage: 25 });
  view.rerender(<TreeViewFixture />);
  expect(screen.getByText("Untyped Entry")).toBeTruthy();
  expect(screen.queryByLabelText("Damage")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reset Definition" }));
  await waitFor(() => expect(tree().entries[0]!.definitionGuid).toBeUndefined());
  view.rerender(<TreeViewFixture />);
  expect((screen.getByLabelText("Damage") as HTMLInputElement).value).toBe("25");
});

it("fills in entries that only gain fields when a Definition is picked, and keeps the review for one with stored values", async () => {
  state.assets.push(indexed("armor", "Armor", "DataDefinition", { kind: "dataDefinition", fields: [{ id: "defense", name: "Defense", typeId: "float", defaultValue: 5 }] }));
  const untyped = { values: {}, schema: [] };
  state.documents[0]!.content = { kind: "dataTree", defaultDefinitionGuid: null, entries: [
    { id: "swords", parentId: null, name: "Swords", ...untyped },
    { id: "iron", parentId: "swords", name: "Iron", ...untyped },
    { id: "shield", parentId: "swords", name: "Shield", values: { defense: 50 }, schema: [{ id: "defense", name: "Defense", typeId: "float" }] },
    { id: "potion", parentId: null, name: "Potion", ...untyped },
  ] };
  const view = render(<TreeViewFixture />);
  act(() => captured.selectEntry("swords", false));
  fireEvent.click(screen.getByRole("button", { name: "Definition" }));
  fireEvent.click(screen.getByRole("option", { name: /Stats/ }));
  await waitFor(() => expect(tree().entries[0]!.definitionGuid).toBe("stats"));
  // One edit fills in the entry and the child that inherits the Definition; the others keep what they hold.
  expect(state.apply).toHaveBeenCalledTimes(1);
  expect(tree().entries.map((entry) => entry.values)).toEqual([{ damage: 10 }, { damage: 10 }, { defense: 50 }, {}]);
  view.rerender(<TreeViewFixture />);
  expect(screen.queryByRole("button", { name: "Review Changes" })).toBeNull();
  expect((screen.getByLabelText("Damage") as HTMLInputElement).disabled).toBe(false);
  act(() => captured.selectEntry("shield", false));
  expect(screen.getByRole("button", { name: "Review Changes" })).toBeTruthy();
  expect((screen.getByLabelText("Damage") as HTMLInputElement).disabled).toBe(true);
});

it("uses a mixed Definition overview until the user filters to a homogeneous editable grid", () => {
  state.assets.push(indexed("armor", "Armor", "DataDefinition", { kind: "dataDefinition", fields: [{ id: "defense", name: "Defense", typeId: "float", defaultValue: 5 }] }));
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25 } }, { id: "shield", name: "Shield", values: { defense: 50 } }]);
  tree().entries[1] = { id: "shield", parentId: null, name: "Shield", definitionGuid: "armor", values: { defense: 50 }, schema: [{ id: "defense", name: "Defense", typeId: "float" }] };
  render(<TreeViewFixture />);
  expect(screen.getByRole("columnheader", { name: "Definition" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Sword Damage" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filter Definition" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Stats" }));
  expect(screen.getByRole("textbox", { name: "Sword Damage" })).toBeTruthy();
  expect(screen.queryByTestId("data-tree-entry-shield")).toBeNull();
  expect(state.apply).not.toHaveBeenCalled();
});

it("keeps matching ancestors visible in tree search and reveals hidden paths from Validation", async () => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: "invalid" } }, { id: "armor", name: "Armor", values: { damage: 0 } }]);
  tree().entries[1]!.parentId = "weapons";
  render(<TreeViewFixture />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search Tree" }), { target: { value: "sword" } });
  expect(screen.getByTestId("tree-row-weapons")).toBeTruthy();
  expect(screen.getByTestId("tree-row-sword")).toBeTruthy();
  expect(screen.queryByTestId("tree-row-armor")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Search Tree" }), { target: { value: "armor" } });
  fireEvent.click(screen.getByTestId("data-validation-issue"));
  await waitFor(() => expect(screen.getByTestId("tree-row-sword").getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByTestId("data-tree-entry-sword").getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(screen.getByLabelText("Damage"));
});

it("finds an entry by words in another order, over its path and values together", () => {
  configureEntries([...fields, { id: "label", name: "Label", typeId: "string" }], [
    { id: "sword", name: "Sword", values: { damage: 25, label: "Training" } },
    { id: "armor", name: "Armor", values: { damage: 0, label: "Training" } },
  ]);
  render(<TreeViewFixture />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value: "training sword" } });
  expect(screen.getByTestId("data-tree-entry-sword")).toBeTruthy();
  expect(screen.queryByTestId("data-tree-entry-armor")).toBeNull();
});

it("finds an entry by what its cells show, not by the ids its values are stored under", () => {
  state.assets.push(
    indexed("rarity", "Rarity", "Enum", { kind: "enum", members: [{ id: "m3", name: "Rare" }, { id: "m4", name: "Epic" }] }),
    indexed("guid-3a", "Water", "Texture", {}), indexed("guid-3b", "Stone", "Texture", {}),
  );
  configureEntries([
    { id: "field-3", name: "Damage", typeId: "int" }, { id: "field-3e", name: "Rarity", typeId: "enum", typeClassId: "rarity" },
    { id: "field-3i", name: "Icon", typeId: "asset", typeClassId: "Texture" }, { id: "field-3t", name: "Kind", typeId: "tag" },
  ], [
    { id: "one", name: "One", values: { "field-3": 30, "field-3e": "m3", "field-3i": "guid-3a", "field-3t": 1 } },
    { id: "two", name: "Two", values: { "field-3": 12, "field-3e": "m4", "field-3i": "guid-3b", "field-3t": 2 } },
  ]);
  const tags = ["Weapon", "Shield"].map((path, index) => ({ id: index + 1, path, parentId: 0 }));
  render(<TagProvider entries={tags}><TreeViewFixture /></TagProvider>);
  const found = (value: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value } });
    return ["one", "two"].filter((id) => screen.queryByTestId(`data-tree-entry-${id}`));
  };
  for (const [query, ids] of [["3", ["one"]], ["rare", ["one"]], ["stone", ["two"]], ["shield", ["two"]], ["field", []], ["guid", []]] as const) expect(found(query), query).toEqual(ids);
});

it("finds a branch by the words of its path in another order", () => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: 25 } }, { id: "armor", name: "Armor", values: { damage: 0 } }]);
  tree().entries[1]!.parentId = "weapons";
  render(<TreeViewFixture />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search Tree" }), { target: { value: "sword weapons" } });
  expect(screen.getByTestId("tree-row-sword")).toBeTruthy();
  expect(screen.queryByTestId("tree-row-armor")).toBeNull();
});

it("rejects cyclic reparenting without applying a partial hierarchy change", async () => {
  configureEntries(fields, [{ id: "weapons", name: "Weapons", values: { damage: 5 } }, { id: "sword", name: "Sword", values: { damage: 25 } }]);
  tree().entries[1]!.parentId = "weapons";
  const before = structuredClone(tree());
  render(<TreeViewFixture />);
  await expect(captured.moveEntry("weapons", "sword")).rejects.toThrow(/cycle/i);
  expect(tree()).toEqual(before);
  expect(state.apply).not.toHaveBeenCalled();
});

it("serializes concurrent entry creation against the latest tree so names and values cannot be lost", async () => {
  render(<TreeViewFixture />);
  await act(async () => { await Promise.all([captured.addEntry(null), captured.addEntry(null)]); });
  expect(tree().entries.map((entry) => entry.name)).toEqual(["Sword", "New Entry", "New Entry 2"]);
  expect(tree().entries[1]?.values).toEqual({ damage: 10 });
  expect(tree().entries[2]?.values).toEqual({ damage: 10 });
  expect(state.apply).toHaveBeenCalledTimes(2);
});

it("rejects an edit queued for a closed and replaced tree document", async () => {
  const view = render(<TreeViewFixture />);
  const originalApply = state.apply.getMockImplementation()!;
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  state.apply.mockImplementationOnce(async (...args: unknown[]) => { await originalApply(...args); await pending; return true; });
  let first: Promise<unknown>;
  let second: Promise<unknown>;
  await act(async () => {
    first = captured.addEntry(null);
    second = captured.addEntry(null).catch((reason: unknown) => reason);
    await Promise.resolve();
  });
  const afterFirst = structuredClone(tree());
  view.unmount();
  state.documents = [opened("data-tree", treePath, { ...afterFirst })];
  release();
  await first!;
  expect(await second!).toBeInstanceOf(Error);
  expect(tree()).toEqual(afterFirst);
  expect(state.apply).toHaveBeenCalledTimes(1);
});

it("disables every row's entry menu while a tree change is in flight and re-enables it afterwards", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25 } }, { id: "axe", name: "Axe", values: { damage: 5 } }]);
  let finish: (applied: boolean) => void = () => undefined;
  state.apply.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Sword" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate Subtree" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Add Root" }) as HTMLButtonElement).disabled).toBe(true));
  // A closing menu leaves the DOM after the click that closed it; opening the next while it lingers would match two menus.
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Axe" }));
  expect(screen.getByRole("menuitem", { name: "Rename" }).hasAttribute("data-disabled")).toBe(true);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await act(async () => { finish(true); });
  await waitFor(() => expect((screen.getByRole("button", { name: "Add Root" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Axe" }));
  expect(screen.getByRole("menuitem", { name: "Rename" }).hasAttribute("data-disabled")).toBe(false);
});

it("re-enables an open entry menu once the tree change in flight finishes", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25 } }, { id: "axe", name: "Axe", values: { damage: 5 } }]);
  let finish: (applied: boolean) => void = () => undefined;
  state.apply.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Sword" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate Subtree" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Add Root" }) as HTMLButtonElement).disabled).toBe(true));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Entry Menu for Axe" }));
  expect(screen.getByRole("menuitem", { name: "Rename" }).hasAttribute("data-disabled")).toBe(true);
  await act(async () => { finish(true); });
  await waitFor(() => expect(screen.getByRole("menuitem", { name: "Rename" }).hasAttribute("data-disabled")).toBe(false));
});

it("shows range fields as Min – Max in the grid and edits them with a range field in Values", async () => {
  const rangeFields: DataDefinitionField[] = [{ id: "spawn", name: "Spawn", typeId: "struct", typeClassId: "engine:IntRange", defaultValue: { Min: 0, Max: 1 } }];
  configureEntries(rangeFields, [{ id: "goblin", name: "Goblin", values: { spawn: { Min: 5, Max: 2 } } }]);
  render(<TreeViewFixture />);
  // A stored range whose ends cross reads as swapped.
  expect(screen.getByTestId("data-range-cell").textContent).toBe("2–5");
  fireEvent.click(screen.getByTestId("data-tree-entry-goblin"));
  const max = screen.getByRole("textbox", { name: "Spawn Max" });
  fireEvent.focus(max);
  fireEvent.change(max, { target: { value: "8" } });
  fireEvent.blur(max);
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ spawn: { Min: 2, Max: 8 } }));
});

it("shows what cells hold by name and number, never as stored ids or raw data", () => {
  state.assets.push(indexed("rarity", "Rarity", "Enum", { kind: "enum", members: [{ id: "m1", name: "Rare" }] }));
  state.locked = true;
  configureEntries([
    { id: "tint", name: "Tint", typeId: "color" }, { id: "rarity", name: "Rarity", typeId: "enum", typeClassId: "rarity" },
    { id: "offset", name: "Offset", typeId: "vec3" }, { id: "accent", name: "Accent", typeId: "paletteColor" },
  ], [
    { id: "sword", name: "Sword", values: { tint: { x: 1, y: 0.5, z: 0, w: 1 }, rarity: "m1", offset: { x: 1, y: -2.5, z: 0 }, accent: { paletteId: "warm", swatchId: "red" } } },
    { id: "axe", name: "Axe", values: { tint: { x: 0, y: 0, z: 0, w: 0.5 }, rarity: "gone", offset: { x: 0, y: 0, z: 0 }, accent: { paletteId: "warm", swatchId: "gone" } } },
  ]);
  const palettes = [{ id: "warm", name: "Warm", swatches: [{ id: "red", name: "Red", color: [1, 0, 0, 1] as [number, number, number, number] }] }];
  render(<ColorPaletteProvider value={{ palettes, activePaletteId: null, setActivePaletteId: () => undefined }}><TreeViewFixture /></ColorPaletteProvider>);
  const cells = (id: string) => within(screen.getByTestId(`data-tree-entry-${id}`)).getAllByRole("gridcell").slice(1, 5).map((cell) => cell.textContent);
  expect(cells("sword")).toEqual(["#FF8000", "Rare", "1.00, −2.50, 0.00", "Warm › Red"]);
  expect(cells("axe")).toEqual(["#00000080", "Missing Member", "0.00, 0.00, 0.00", "Missing Color"]);
});

it("counts one error in the singular", () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: "invalid" } }]);
  render(<TreeViewFixture />);
  expect(within(screen.getByTestId("data-tree-validation-panel")).getByText("1 Error, 0 Warnings")).toBeTruthy();
});

it("previews curve fields in the grid", () => {
  const curveFields: DataDefinitionField[] = [{ id: "falloff", name: "Falloff", typeId: "struct", typeClassId: "engine:FloatCurve", defaultValue: { Keys: [], Before: "constant", After: "constant" } }];
  configureEntries(curveFields, [{ id: "goblin", name: "Goblin", values: { falloff: { Keys: [{ Time: 0, Value: 1, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 }, { Time: 2, Value: 0, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 }], Before: "constant", After: "constant" } } }]);
  render(<TreeViewFixture />);
  expect(screen.getByTestId("data-curve-cell").getAttribute("title")).toBe("2 Keys");
});

it("discards retained values, including one from another Definition's field of the same name", async () => {
  // A duplicate whose Definition changed: its values belong to another Definition that also had a Damage field.
  tree().entries[0] = { id: "sword", parentId: null, name: "Sword", values: { "old-damage": 3, title: "Old" }, schema: [{ id: "old-damage", name: "Damage", typeId: "float" }, { id: "title", name: "Title", typeId: "string" }] };
  const view = render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  // Values are keyed by field id, so the other Damage's value never fills this one: this Damage is an added field to
  // apply, and stays locked until then.
  expect(screen.getByRole("button", { name: "Review Changes" })).toBeTruthy();
  expect((screen.getByLabelText("Damage") as HTMLInputElement).disabled).toBe(true);
  const notice = screen.getByTestId("data-retained-values");
  expect(within(notice).getByText(/2 stored values are no longer in the Definition/)).toBeTruthy();
  fireEvent.click(within(notice).getByRole("button", { name: "Discard Retained Values" }));
  expect(within(await screen.findByRole("alertdialog")).getByText("Title")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(tree().entries[0]).toMatchObject({ values: { damage: 10 }, schema: [{ id: "damage", name: "Damage", typeId: "float" }] }));
  view.rerender(<TreeViewFixture />);
  expect(screen.queryByTestId("data-retained-values")).toBeNull();
  expect((screen.getByLabelText("Damage") as HTMLInputElement).disabled).toBe(false);
  expect(captured.validation).toEqual([]);
});

it("discards retained values from Review Changes while applying the Definition's field changes", async () => {
  configureEntries(fields, [{ id: "sword", name: "Sword", values: { damage: 25, Retired: "keep" } }]);
  // A rename needs no applying; the added field does.
  state.assets[0]!.header.payload = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Power", typeId: "float", defaultValue: 100 },
    { id: "speed", name: "Speed", typeId: "float", defaultValue: 3 },
  ] };
  render(<TreeViewFixture />);
  fireEvent.click(screen.getByTestId("data-tree-entry-sword"));
  fireEvent.click(screen.getByRole("button", { name: "Review Changes" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard Retained Values" }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(tree().entries[0]?.values).toEqual({ damage: 25, speed: 3 }));
});
