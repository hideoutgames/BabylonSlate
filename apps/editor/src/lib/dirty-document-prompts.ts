/** Close-tab and leave-page prompts for unsaved editor work: dirty documents, unsaved new assets, Project Settings. */

export type TabCloseDecision = "prompt" | "close";

/** A new asset created in the editor and never saved: held in memory until Save All. */
export interface UnsavedAsset {
  path: string;
  /** The asset's name, as the Content Browser shows it. */
  label: string;
}

/** What is unsaved in the open project, as the save prompts see it. */
export interface UnsavedWork {
  dirtyDocuments: readonly { ref: { label: string; path: string } }[];
  unsavedAssets: readonly UnsavedAsset[];
  projectDirty: boolean;
}

export function tabCloseDecision(dirty: boolean): TabCloseDecision {
  return dirty ? "prompt" : "close";
}

/** True while leaving the page would lose anything: an edit, a never-saved asset or Project Settings. */
export function shouldPromptBeforeUnload(work: UnsavedWork): boolean {
  return unsavedWorkCount(work) > 0;
}

/** Each dirty document, each unsaved asset without one, and Project Settings count once. */
export function unsavedWorkCount(work: UnsavedWork): number {
  return unsavedWorkLabels(work).length;
}

/**
 * The names a prompt lists: dirty documents, then unsaved new assets (one
 * open with edits is listed once, as its document), then Project Settings.
 */
export function unsavedWorkLabels({ dirtyDocuments, unsavedAssets, projectDirty }: UnsavedWork): string[] {
  const documentPaths = new Set(dirtyDocuments.map((doc) => doc.ref.path));
  return [
    ...dirtyDocuments.map((doc) => doc.ref.label),
    ...unsavedAssets.filter((asset) => !documentPaths.has(asset.path)).map((asset) => asset.label),
    ...(projectDirty ? ["Project Settings"] : []),
  ];
}

/** Unsaved asset paths with the names the catalog gives them (the file name when it has none). */
export function listUnsavedAssets(
  paths: readonly string[],
  nameOf: (path: string) => string | undefined,
): UnsavedAsset[] {
  return paths.map((path) => ({ path, label: nameOf(path) ?? (path.split("/").at(-1) ?? path).replace(/\.hasset$/, "") }));
}
