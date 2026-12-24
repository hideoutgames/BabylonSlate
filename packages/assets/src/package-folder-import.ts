import type { ProjectStorage } from "@haptic/core";
import { newAssetGuid } from "./guid";
import { ASSETS_DIR, isGitRepositoryEntry, writeProjectTree, type ProjectTreeFile } from "./hproject";
import { copyStorageTree } from "./storage-move";

async function cleanupImport(storage: ProjectStorage, folderPath: string): Promise<void> {
  try {
    await storage.remove(folderPath);
  } catch {
    // Cleanup must not obscure the operation's result. A retained recovery copy is safe.
  }
}

/** Removes an installed package's folder, or all in it but a Git repository of its own: an import has none to replace it. */
async function clearPackageFolder(storage: ProjectStorage, folderPath: string): Promise<void> {
  if (!(await storage.exists(folderPath))) return;
  const entries = await storage.readdir(folderPath);
  const own = entries.filter((entry) => !isGitRepositoryEntry(entry.name));
  if (own.length === entries.length) return storage.remove(folderPath);
  for (const entry of own) await storage.remove(`${folderPath}/${entry.name}`);
}

/**
 * Writes a plugin's or extension's `files` (paths inside its folder) to `folderPath`, or leaves the folder as it was.
 * The files are staged and an installed package copied aside before anything in the folder changes, so a full disk
 * shows up first; a later failure puts the copy back, and one that cannot be put back stays and is named in the error.
 * The folder's own Git repository is never read, copied, removed or written.
 */
export async function importPackageFolder<T>(
  storage: ProjectStorage,
  options: {
    kind: "plugin" | "extension";
    folderPath: string;
    files: readonly ProjectTreeFile[];
    /** Removes what the import replaces in an installed package's folder. Default: everything. */
    clearReplaced?: () => Promise<void>;
    /** Reads the imported package back; it throws when the folder does not hold one. */
    confirm: () => Promise<T>;
  },
): Promise<T> {
  const { kind, folderPath, files, confirm } = options;
  const hadOriginal = await storage.exists(folderPath);
  // Outside the packages' folder, so discovery cannot mistake recovery copies for packages.
  const transaction = `.haptic-${kind}-import-${newAssetGuid()}`;
  const staged = `${transaction}/incoming`;
  const backup = `${transaction}/original`;
  try {
    await storage.mkdir(`${staged}/${ASSETS_DIR}`, true);
    await writeProjectTree(storage, files.map((file) => ({ ...file, path: `${staged}/${file.path}` })));
    if (hadOriginal) await copyStorageTree(storage, folderPath, backup, storage, isGitRepositoryEntry);
  } catch (error) {
    await cleanupImport(storage, transaction);
    throw error;
  }
  try {
    if (hadOriginal) await (options.clearReplaced?.() ?? clearPackageFolder(storage, folderPath));
    await copyStorageTree(storage, staged, folderPath, storage, isGitRepositoryEntry);
    const imported = await confirm();
    await cleanupImport(storage, transaction);
    return imported;
  } catch (error) {
    const failures: unknown[] = [error];
    try {
      if (hadOriginal) {
        // A removal that stops partway still gets every original file back; the error then names the recovery copy.
        await clearPackageFolder(storage, folderPath).catch((clearError: unknown) => failures.push(clearError));
        await copyStorageTree(storage, backup, folderPath);
      } else if (await storage.exists(folderPath)) await storage.remove(folderPath);
    } catch (restoreError) {
      failures.push(restoreError);
    }
    if (failures.length > 1) {
      const name = kind === "plugin" ? "Plugin" : "Extension";
      throw new AggregateError(failures, `${name} import failed; recovery files remain at ${transaction}`, { cause: error });
    }
    await cleanupImport(storage, transaction);
    throw error;
  }
}
