import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { useGraphPanelCatalogs } from "./graph-panel-catalogs";

const SAVE_PATH = "assets/Progress.hasset";
const docs = vi.hoisted(() => {
  const saveAsset = { rootId: "project", path: "assets/Progress.hasset", header: { guid: "save-asset", type: "SaveGame", name: "Progress", payload: {} } };
  return {
    projectDocument: { settings: { saveGame: { definitionGuid: "save-asset" } } },
    assetRegistry: {
      list: () => [saveAsset],
      getByGuid: (guid: string) => (guid === saveAsset.header.guid ? saveAsset : undefined),
    },
    registryEpoch: 1,
    openDocuments: [] as unknown[],
    loadAssetDocument: async (): Promise<unknown> => undefined,
  };
});
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => docs));

function saveGameTab(fieldName: string) {
  return {
    id: `save-game:${SAVE_PATH}`,
    ref: { kind: "save-game", path: SAVE_PATH, label: "Progress" },
    content: { id: "progress", schemaVersion: 1, fields: [{ id: "coins-id", name: fieldName, type: "int", defaultValue: 5 }] },
    layout: null,
    dirty: true,
  };
}

afterEach(() => {
  cleanup();
  docs.openDocuments = [];
});

it("follows unsaved edits to the open Save Game tab and keeps its definition between unrelated renders", () => {
  docs.openDocuments = [saveGameTab("Coins")];
  const { result, rerender } = renderHook(() => useGraphPanelCatalogs());
  const first = result.current.saveGameDefinition;
  expect(first?.fields.map((field) => field.name)).toEqual(["Coins"]);

  rerender();
  expect(result.current.saveGameDefinition).toBe(first);

  docs.openDocuments = [saveGameTab("Gold")];
  rerender();
  expect(result.current.saveGameDefinition?.fields.map((field) => field.name)).toEqual(["Gold"]);
});

it("reads the stored definition while the Save Game's restored tab has not loaded", async () => {
  docs.loadAssetDocument = async () => saveGameTab("Coins").content;
  docs.openDocuments = [{ ...saveGameTab("Coins"), content: null, dirty: false }];
  const { result } = renderHook(() => useGraphPanelCatalogs());

  await waitFor(() => expect(result.current.saveGameDefinition?.fields.map((field) => field.name)).toEqual(["Coins"]));
});
