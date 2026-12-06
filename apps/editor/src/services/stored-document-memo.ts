/** What the memo reads of the asset catalog: the asset's stored revision and the catalog's change counter. */
export interface StoredDocumentCatalog {
  readonly generation?: number;
  getByGuid(guid: string): { path: string; locator?: { revision: string } } | undefined;
  storageFor?(rootId: string): { hasStrongSourceRevisions?: boolean } | undefined;
}

/**
 * Remembers the stored content of one document between Play starts, so a Play reads it from storage only after it
 * changed. It is reused only on storage whose source revisions are strong, while the catalog's generation and the
 * asset's stored revision are the ones it was read at, and never while the document is open (the editor's copy wins,
 * and may be unsaved). Otherwise `read` runs, and its result is kept for the next call. The content is shared, not
 * copied: callers must not change it.
 */
export function createStoredDocumentMemo() {
  let memo: { catalog: StoredDocumentCatalog; key: string; content: unknown } | null = null;
  return async (
    catalog: StoredDocumentCatalog,
    guid: string,
    open: boolean,
    read: (path: string) => Promise<unknown>,
  ): Promise<unknown> => {
    const asset = catalog.getByGuid(guid);
    if (!asset) throw new Error(`Asset ${guid} is missing.`);
    const strong = catalog.storageFor?.("project")?.hasStrongSourceRevisions === true;
    const key = strong && !open && asset.locator && typeof catalog.generation === "number"
      ? JSON.stringify([guid, asset.path, asset.locator.revision, catalog.generation])
      : null;
    if (key !== null && memo?.catalog === catalog && memo.key === key) return memo.content;
    const content = await read(asset.path);
    memo = key !== null && content !== null && content !== undefined ? { catalog, key, content } : null;
    return content;
  };
}
