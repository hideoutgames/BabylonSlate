import type { ProjectStorage } from "@haptic/core";
import { PROJECT_FILE } from "@haptic/core";
import { isProjectFolderRoot, snapshotIndexedMtimes, type AssetMtimeMap, type AssetRegistry } from "@haptic/assets";

/** The indexed mtimes the external change check compares: the assets of the project folder's roots (`isProjectFolderRoot`). */
export function projectFolderAssetMtimes(registry: AssetRegistry | null): AssetMtimeMap {
  if (!registry) return {};
  const roots = new Set(registry.listRoots().filter(isProjectFolderRoot).map((root) => root.id));
  return snapshotIndexedMtimes(registry.list().filter((asset) => roots.has(asset.rootId)));
}

/** The project.json mtime, or null when it is missing or cannot be read. */
export async function readProjectJsonMtime(
  storage: ProjectStorage,
): Promise<number | null> {
  try {
    return (await storage.stat(PROJECT_FILE)).mtime;
  } catch {
    return null;
  }
}

/** Recapture after Save All / compile-on-save so our project.json is not Reload Project. */
export async function refreshMtimeSnapshotAfterEditorSave(
  captureMtimeSnapshot: () => Promise<void>,
): Promise<void> {
  await captureMtimeSnapshot();
}
