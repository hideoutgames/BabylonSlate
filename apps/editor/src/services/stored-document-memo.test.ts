import { describe, expect, it, vi } from "vitest";
import { createStoredDocumentMemo, type StoredDocumentCatalog } from "./stored-document-memo";

function catalog(options: { strong?: boolean; revision?: string; generation?: number } = {}) {
  const state = { revision: options.revision ?? "r1", generation: options.generation ?? 1, strong: options.strong ?? true };
  const value: StoredDocumentCatalog & { state: typeof state } = {
    state,
    get generation() { return state.generation; },
    getByGuid: (guid) => guid === "save" ? { path: "assets/Save.hasset", locator: { revision: state.revision } } : undefined,
    storageFor: () => ({ hasStrongSourceRevisions: state.strong }),
  };
  return value;
}

describe("createStoredDocumentMemo", () => {
  it("reads a document again only once its stored revision or the catalog changed", async () => {
    const memo = createStoredDocumentMemo();
    const assets = catalog();
    const read = vi.fn(async (path: string) => ({ path, read: read.mock.calls.length }));
    const first = await memo(assets, "save", false, read);
    expect(await memo(assets, "save", false, read)).toBe(first);
    expect(read).toHaveBeenCalledTimes(1);
    assets.state.revision = "r2";
    expect(await memo(assets, "save", false, read)).not.toBe(first);
    expect(read).toHaveBeenCalledTimes(2);
    assets.state.generation = 2;
    await memo(assets, "save", false, read);
    expect(read).toHaveBeenCalledTimes(3);
    // Another catalog (another project) never shares the memo.
    await memo(catalog({ revision: "r2", generation: 2 }), "save", false, read);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("always reads an open document, and on storage without strong revisions", async () => {
    const memo = createStoredDocumentMemo();
    const read = vi.fn(async () => ({ kind: "save-game" }));
    const assets = catalog();
    await memo(assets, "save", true, read);
    await memo(assets, "save", true, read);
    expect(read).toHaveBeenCalledTimes(2);
    const weak = catalog({ strong: false });
    await memo(weak, "save", false, read);
    await memo(weak, "save", false, read);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("keeps no failed read and names a missing asset", async () => {
    const memo = createStoredDocumentMemo();
    const assets = catalog();
    const read = vi.fn(async () => null);
    await memo(assets, "save", false, read);
    await memo(assets, "save", false, read);
    expect(read).toHaveBeenCalledTimes(2);
    await expect(memo(assets, "missing", false, read)).rejects.toThrow("Asset missing is missing.");
  });
});
