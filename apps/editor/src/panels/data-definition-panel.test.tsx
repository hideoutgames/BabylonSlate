import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createExtensionSettings, normalizeExtensionContributions, type IndexedAsset } from "@haptic/assets";
import { extensionAssetTypes } from "../lib/extension-asset-types";
import type { OpenDocument } from "../services/document-service";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { DataDefinitionEditingProvider } from "../context/data-definition-editing-context";
import { DataDefinitionFieldsPanel, DataDefinitionDetailsPanel } from "./data-definition-panel";

const state = vi.hoisted(() => ({ documents: [] as OpenDocument[], assets: [] as IndexedAsset[], apply: vi.fn(), readOnly: false }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: state.documents, getOpenDocuments: () => state.documents,
  applyAssetDocumentChange: state.apply,
  assetRegistry: { list: () => state.assets, getRoot: () => ({ readOnly: state.readOnly }) },
  extensionService: { subscribe: () => () => {}, getSnapshot: () => EXTENSIONS },
})));
/** An enabled extension's gameplay asset type, and an Editor Only one no field may name. */
const EXTENSIONS = { assetTypes: extensionAssetTypes([{
  extensionGuid: "talk", folderName: "talk", folderPath: "extensions/talk", settingsPath: "extensions/talk/extension.json",
  contentPath: "extensions/talk/assets", source: "project", readOnly: false,
  settings: { ...createExtensionSettings("Talk", "talk"), editorOnly: false, contributes: normalizeExtensionContributions({ assetTypes: [
    { id: "line", title: "Line", editorOnly: false, sections: [{ id: "main", title: "Main", fields: [{ id: "text", label: "Text", type: "text" }] }] },
    { id: "note", title: "Note", sections: [{ id: "main", title: "Main", fields: [{ id: "text", label: "Text", type: "text" }] }] },
  ] }) },
}]) };
const path = "assets/Weapon.datadefinition.hasset";
const id = `data-definition:${path}`;
const props = {} as IDockviewPanelProps;
function View({ showFields = true }: { showFields?: boolean }) {
  return <DocumentWorkspaceProvider documentId={id}><DataDefinitionEditingProvider>
    {showFields ? <DataDefinitionFieldsPanel {...props} /> : null}
    <DataDefinitionDetailsPanel {...props} />
  </DataDefinitionEditingProvider></DocumentWorkspaceProvider>;
}
beforeEach(() => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  state.readOnly = false;
  const payload = { kind: "dataDefinition", fields: [{ id: "damage", name: "Damage", typeId: "float", defaultValue: 12 }] };
  state.documents = [{ id, ref: { kind: "data-definition", path, label: "Weapon" }, content: payload, layout: null, dirty: false }];
  state.assets = [{ rootId: "project", path, header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid: "weapon", name: "Weapon", type: "DataDefinition", version: 1, engineVersion: "0.0.0", mode: "thin", dependencies: [], payload, chunks: [] } }];
  state.apply.mockImplementation(async (_id: string, content: Record<string, unknown>) => {
    state.documents = [{ ...state.documents[0]!, content, dirty: true }];
    return true;
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("retains field identity while editing names, typed defaults and field rules across docks", async () => {
  const view = render(<View />);
  const fields = within(screen.getByTestId("data-definition-fields-panel"));
  const details = within(screen.getByTestId("data-definition-details-panel"));
  expect(fields.queryByRole("textbox", { name: "Default Value" })).toBeNull();
  expect(details.getByRole("textbox", { name: "Default Value" })).toBeTruthy();
  fireEvent.doubleClick(screen.getByTestId("definition-field-damage-name"));
  const rename = screen.getByRole("textbox", { name: "Field 1 name" });
  fireEvent.change(rename, { target: { value: "Power" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "damage", name: "Power", defaultValue: 12 }] }));
  view.rerender(<View />);
  fireEvent.change(screen.getByRole("textbox", { name: "Default Value" }), { target: { value: "25" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "damage", defaultValue: 25 }] }));
  view.rerender(<View />);
  fireEvent.change(screen.getByRole("textbox", { name: "Category" }), { target: { value: "Combat" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ category: "Combat", defaultValue: 25 }] }));
  view.rerender(<View />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Limit Minimum" }));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ min: 0 }] }));
  view.rerender(<View />);
  fireEvent.change(screen.getByRole("textbox", { name: "Minimum" }), { target: { value: "3" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "damage", name: "Power", category: "Combat", min: 3, defaultValue: 25 }] }));
});

it("adds fields without a Structure asset and initializes changed collection defaults", async () => {
  const view = render(<View />);
  fireEvent.click(screen.getByTestId("definition-field-add"));
  fireEvent.click(await screen.findByTestId("search-item-float"));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ name: "Damage" }, { id: expect.any(String), name: "NewField", typeId: "float", defaultValue: 0 }] }));
  view.rerender(<View />);
  expect((within(screen.getByTestId("data-definition-details-panel")).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("NewField");
  // Closing Fields must not lose the document's selected field.
  view.rerender(<View showFields={false} />);
  fireEvent.click(screen.getByTestId("inspector-member-container-array"));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ name: "Damage" }, { name: "NewField", container: "array", defaultValue: [] }] }));
});

it("duplicates a field with its default and rules after it, and selects the copy", async () => {
  const payload = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Damage", typeId: "float", defaultValue: 12, category: "Combat", min: 3 },
    { id: "range", name: "Range", typeId: "float", defaultValue: 5 },
  ] };
  state.documents = [{ ...state.documents[0]!, content: payload }];
  const view = render(<View />);
  // The first field starts selected.
  fireEvent.click(screen.getByTestId("definition-field-duplicate"));
  expect(state.apply).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [
    { id: "damage", name: "Damage" },
    { id: expect.stringMatching(/^p_/), name: "Damage_1", typeId: "float", defaultValue: 12, category: "Combat", min: 3 },
    { id: "range", name: "Range" },
  ] }));
  view.rerender(<View />);
  expect((within(screen.getByTestId("data-definition-details-panel")).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Damage_1");
});

it("asks before removing a field a graph or Data Tree uses, and removes one nothing uses at once", () => {
  const payload = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Damage", typeId: "float", defaultValue: 12 },
    { id: "range", name: "Range", typeId: "float", defaultValue: 5 },
    { id: "unused", name: "Unused", typeId: "float", defaultValue: 0 },
  ] };
  const other = (kind: OpenDocument["ref"]["kind"], label: string, content: unknown) =>
    ({ id: `${kind}:assets/${label}`, ref: { kind, path: `assets/${label}`, label }, content, layout: null, dirty: false }) as OpenDocument;
  state.assets[0]!.header.payload = payload;
  state.documents = [
    { ...state.documents[0]!, content: payload },
    other("graph", "Hero", { nodes: [{ id: "break", type: "struct.break", position: { x: 0, y: 0 }, data: { structGuid: "weapon" } }, { id: "print", type: "debug.print", position: { x: 0, y: 0 }, data: {} }], edges: [{ id: "e", source: "break", sourceHandle: "damage", target: "print", targetHandle: "value" }], variables: [] }),
    other("data-tree", "Weapons", { kind: "dataTree", defaultDefinitionGuid: "weapon", entries: [{ id: "bow", name: "Bow", parentId: null, values: { range: 40 } }] }),
  ];
  const removedIds = () => (state.apply.mock.lastCall?.[1] as typeof payload | undefined)?.fields.map((field) => field.id);
  render(<View />);
  for (const [field, name, asset] of [["damage", "Damage", "Hero1"], ["range", "Range", "Weapons1"]] as const) {
    fireEvent.click(screen.getByTestId(`definition-field-${field}-remove`));
    expect(screen.getByRole("heading", { name: `Delete ${name}?` })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe(asset);
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
  }
  expect(state.apply).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId("definition-field-damage-remove"));
  fireEvent.click(screen.getByTestId("delete-references-confirm"));
  expect(removedIds()).toEqual(["range", "unused"]);
  fireEvent.click(screen.getByTestId("definition-field-unused-remove"));
  expect(screen.queryByTestId("delete-references-list")).toBeNull();
  expect(state.apply).toHaveBeenCalledTimes(2);
  expect(removedIds()).not.toContain("unused");
});

it.each([
  ["asks before removing a field Get Save uses through a Save Game linked to the Data Definition", "weapon", true],
  ["asks nothing for a Save Game that has the field by itself", undefined, false],
])("%s", (_label, dataDefinitionId, asks) => {
  const other = (kind: OpenDocument["ref"]["kind"], label: string, content: unknown) =>
    ({ id: `${kind}:assets/${label}`, ref: { kind, path: `assets/${label}`, label }, content, layout: null, dirty: false }) as OpenDocument;
  state.assets.push({ ...state.assets[0]!, path: "assets/Slot", header: { ...state.assets[0]!.header, guid: "slot", name: "Slot", type: "SaveGame", payload: {} } });
  state.documents.push(
    other("save-game", "Slot", { fields: [], dataDefinitionId }),
    other("graph", "Hero", { nodes: [{ id: "get", type: "saveGame.getField", position: { x: 0, y: 0 }, data: { fieldId: "damage" } }], edges: [], variables: [] }),
  );
  render(<View />);
  fireEvent.click(screen.getByTestId("definition-field-damage-remove"));
  expect(screen.queryByTestId("delete-references-list")?.textContent ?? null).toBe(asks ? "Hero1" : null);
});

it("keeps locked definition fields and rules read-only", () => {
  state.readOnly = true;
  render(<View />);
  expect(screen.queryByTestId("definition-field-add")).toBeNull();
  expect(screen.queryByTestId("definition-field-duplicate")).toBeNull();
  fireEvent.doubleClick(screen.getByTestId("definition-field-damage-name"));
  expect(screen.queryByRole("textbox", { name: "Field 1 name" })).toBeNull();
  expect((screen.getByRole("textbox", { name: "Default Value" }) as HTMLInputElement).disabled).toBe(true);
  expect(state.apply).not.toHaveBeenCalled();
});

it("saves nested default identities and projects later renames without losing retired asset values", async () => {
  const child = { kind: "dataDefinition", fields: [
    { id: "count", name: "Count", typeId: "int" },
    { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
  ] };
  const root = { kind: "dataDefinition", fields: [{ id: "child", name: "Child", typeId: "struct", typeClassId: "child", defaultValue: { count: 2, icon: "texture-guid" } }] };
  state.documents[0]!.content = root;
  state.assets[0]!.header.payload = root;
  state.assets.push({ ...state.assets[0]!, path: "assets/Child.datadefinition.hasset", header: { ...state.assets[0]!.header, guid: "child", name: "Child", payload: child } });
  const view = render(<View />);
  fireEvent.change(screen.getByRole("textbox", { name: "Default Value Count" }), { target: { value: "7" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{
    defaultValue: { count: 7, icon: "texture-guid" }, fields: [
      { id: "count", name: "Count", typeId: "int" },
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
    ],
  }] }));
  state.assets = state.assets.map(asset => asset.header.guid === "child" ? {
    ...asset, header: { ...asset.header, payload: { kind: "dataDefinition", fields: [{ id: "count", name: "Total", typeId: "int" }] } },
  } : asset);
  view.rerender(<View />);
  // The default is keyed by field id, so the rename keeps the value under the same key.
  expect((screen.getByRole("textbox", { name: "Default Value Total" }) as HTMLInputElement).value).toBe("7");
  fireEvent.change(screen.getByRole("textbox", { name: "Default Value Total" }), { target: { value: "9" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{
    defaultValue: { count: 9, icon: "texture-guid" }, fields: [
      { id: "count", name: "Total", typeId: "int" },
      { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
    ],
  }] }));
  expect((state.documents[0]!.content.fields as { defaultValue: Record<string, unknown> }[])[0]!.defaultValue).not.toHaveProperty("Total");
});

it("keeps recursive definitions editable without expanding their recursive defaults", () => {
  const root = { kind: "dataDefinition", fields: [{ id: "child", name: "Child", typeId: "struct", typeClassId: "child" }] };
  const child = { kind: "dataDefinition", fields: [{ id: "parent", name: "Parent", typeId: "struct", typeClassId: "weapon" }] };
  state.documents[0]!.content = root;
  state.assets[0]!.header.payload = root;
  state.assets.push({ ...state.assets[0]!, path: "assets/Child.datadefinition.hasset", header: { ...state.assets[0]!.header, guid: "child", name: "Child", payload: child } });
  render(<View />);
  expect(screen.getByRole("alert").textContent).toMatch(/cannot reference themselves/i);
  expect(screen.getByTestId("definition-field-child-name").textContent).toBe("Child");
  expect(screen.queryByRole("textbox", { name: /^Default Value/ })).toBeNull();
});

it("changes the selected field from Fields and falls back after removing that field", async () => {
  state.documents[0]!.content = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Damage", typeId: "float", defaultValue: 12 },
    { id: "health", name: "Health", typeId: "int", defaultValue: 100 },
  ] };
  const view = render(<View />);
  fireEvent.click(screen.getByTestId("definition-field-health-name"));
  expect((screen.getByRole("textbox", { name: "Default Value" }) as HTMLInputElement).value).toBe("100");
  fireEvent.change(screen.getByRole("textbox", { name: "Default Value" }), { target: { value: "200" } });
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [
    { id: "damage", defaultValue: 12 }, { id: "health", defaultValue: 200 },
  ] }));
  view.rerender(<View />);
  fireEvent.click(screen.getByRole("button", { name: "Remove Health" }));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "damage", name: "Damage", defaultValue: 12 }] }));
  view.rerender(<View />);
  expect((screen.getByRole("textbox", { name: "Default Value" }) as HTMLInputElement).value).toBe("12");
});

it("switches a TagContainer to a nested Definition in Details and initializes its default", async () => {
  const root = { kind: "dataDefinition", fields: [{ id: "child", name: "Child", typeId: "struct", typeClassId: "engine:TagContainer" }] };
  state.documents[0]!.content = root;
  state.assets[0]!.header.payload = root;
  state.assets.push({ ...state.assets[0]!, path: "assets/Stats.datadefinition.hasset", header: { ...state.assets[0]!.header, guid: "stats", name: "Stats", payload: { kind: "dataDefinition", fields: [{ id: "count", name: "Count", typeId: "int", defaultValue: 5 }] } } });
  const view = render(<View />);
  const details = within(screen.getByTestId("data-definition-details-panel"));
  expect(details.queryByRole("button", { name: "Data Definition Type" })).toBeNull();
  fireEvent.click(details.getByTestId("inspector-member-type"));
  fireEvent.click(await screen.findByTestId("search-item-struct"));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "child", typeId: "struct", typeClassId: undefined }] }));
  view.rerender(<View />);
  fireEvent.click(details.getByRole("button", { name: "Data Definition Type" }));
  fireEvent.click(await screen.findByTestId("search-item-stats"));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "child", typeClassId: "stats", defaultValue: { count: 5 } }] }));
  view.rerender(<View />);
  expect((details.getByRole("textbox", { name: "Default Value Count" }) as HTMLInputElement).value).toBe("5");
});

const savedField = () => (state.documents[0]!.content as { fields: object[] }).fields[0]!;

function chooseLoading(details: ReturnType<typeof within>, name: string) {
  fireEvent.click(details.getByTestId("data-definition-field-loading"));
  const option = screen.getByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

it("sets a reference field's Loading in Details and forgets it when the field stops being a reference", async () => {
  const payload = { kind: "dataDefinition", fields: [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", defaultValue: "" }] };
  state.documents[0]!.content = payload;
  state.assets[0]!.header.payload = payload;
  const view = render(<View />);
  const details = within(screen.getByTestId("data-definition-details-panel"));
  expect(details.getByTestId("data-definition-field-loading").textContent).toContain("Hard (Load With Owner)");
  chooseLoading(details, "Soft (Load on Demand)");
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "icon", typeClassId: "Texture", loading: "soft" }] }));
  view.rerender(<View />);
  chooseLoading(details, "Hard (Load With Owner)");
  await waitFor(() => expect(savedField()).not.toHaveProperty("loading"));
  view.rerender(<View />);
  chooseLoading(details, "Soft (Load on Demand)");
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ loading: "soft" }] }));
  view.rerender(<View />);
  fireEvent.click(details.getByTestId("inspector-member-type"));
  fireEvent.click(await screen.findByTestId("search-item-float"));
  await waitFor(() => expect(state.documents[0]!.content).toMatchObject({ fields: [{ id: "icon", typeId: "float" }] }));
  expect(savedField()).not.toHaveProperty("loading");
  view.rerender(<View />);
  expect(details.queryByTestId("data-definition-field-loading")).toBeNull();
});

it("offers the enabled extensions' gameplay asset types by title, with no Loading", async () => {
  const payload = { kind: "dataDefinition", fields: [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "soft", defaultValue: "" }] };
  state.documents[0]!.content = payload;
  state.assets[0]!.header.payload = payload;
  const view = render(<View />);
  const details = within(screen.getByTestId("data-definition-details-panel"));
  fireEvent.click(details.getByRole("combobox", { name: "Asset Type" }));
  expect(screen.queryByRole("option", { name: "Note" })).toBeNull();
  const line = screen.getByRole("option", { name: "Line" });
  fireEvent.pointerDown(line);
  fireEvent.click(line);
  await waitFor(() => expect(savedField()).toMatchObject({ typeId: "asset", typeClassId: "extension.talk.line" }));
  expect(savedField()).not.toHaveProperty("loading");
  view.rerender(<View />);
  expect(details.getByRole("combobox", { name: "Asset Type" }).textContent).toContain("Line");
  expect(details.queryByTestId("data-definition-field-loading")).toBeNull();
});

it("shows Loading but keeps it read-only in a locked Definition", () => {
  state.readOnly = true;
  const payload = { kind: "dataDefinition", fields: [{ id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "soft" }] };
  state.documents[0]!.content = payload;
  state.assets[0]!.header.payload = payload;
  render(<View />);
  const trigger = screen.getByTestId("data-definition-field-loading") as HTMLButtonElement;
  expect(trigger.textContent).toContain("Soft (Load on Demand)");
  expect(trigger.disabled).toBe(true);
});

it("refuses an empty or taken field name with its reason in Fields and in the Inspector", async () => {
  state.documents[0]!.content = { kind: "dataDefinition", fields: [
    { id: "damage", name: "Damage", typeId: "float", defaultValue: 12 },
    { id: "health", name: "Health", typeId: "int", defaultValue: 100 },
  ] };
  render(<View />);
  fireEvent.click(screen.getByTestId("definition-field-health-name"));
  fireEvent.doubleClick(screen.getByTestId("definition-field-health-name"));
  const rename = screen.getByRole("textbox", { name: "Field 2 name" });
  fireEvent.change(rename, { target: { value: "Damage" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  expect(screen.getByRole("alert").textContent).toBe('A field named "Damage" already exists.');
  fireEvent.change(rename, { target: { value: "" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  expect(screen.getByRole("alert").textContent).toBe("Enter a field name.");
  fireEvent.keyDown(rename, { key: "Escape" });
  const name = within(screen.getByTestId("data-definition-details-panel")).getByRole("textbox", { name: "Name" });
  fireEvent.focus(name);
  fireEvent.change(name, { target: { value: "Damage" } });
  fireEvent.blur(name);
  expect(within(screen.getByTestId("data-definition-details-panel")).getByText('A field named "Damage" already exists.')).toBeTruthy();
  expect(state.apply).not.toHaveBeenCalled();
});

it("shows the Missing Member issue on a field's default naming a deleted Enum member", () => {
  const team = { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] };
  const payload = { kind: "dataDefinition", fields: [{ id: "side", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" }] };
  state.documents = [{ ...state.documents[0]!, content: payload }];
  state.assets = [{ ...state.assets[0]!, header: { ...state.assets[0]!.header, payload } },
    { rootId: "project", path: "assets/Team.enum.hasset", header: { ...state.assets[0]!.header, guid: "team", name: "Team", type: "Enum", payload: team } }];
  render(<View />);
  expect(screen.getByText("Team no longer has the member this value was for. Choose another member")).toBeTruthy();
});
