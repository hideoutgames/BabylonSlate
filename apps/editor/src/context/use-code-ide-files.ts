import { useEffect, useRef } from "react";
import type { ProjectService } from "../services/project-service";
import { codeIdeFilesKey, syncCodeIdeFiles } from "../services/code-ide-files";

/**
 * Keeps the open project's IDE support files (`haptic.d.ts`, a missing `tsconfig.json`) current: on
 * project open and whenever its Code assets, or the plugins mounting some, are created, renamed, moved,
 * deleted, enabled or disabled. Writes nothing
 * while the project is read-only or locked; the next change tries again.
 */
export function useCodeIdeFiles(projectService: ProjectService, registryEpoch: number): void {
  const syncedRef = useRef<{ guid: string; key: string } | null>(null);
  useEffect(() => {
    const guid = projectService.guid;
    const registry = projectService.registry;
    if (!guid || !registry || projectService.authoringWriteBlockedReason) return;
    // The project's own Code assets and every mounted plugin's: a project class may extend a plugin's.
    const assets = registry.list();
    const key = codeIdeFilesKey(assets);
    if (syncedRef.current?.guid === guid && syncedRef.current.key === key) return;
    syncedRef.current = { guid, key };
    syncCodeIdeFiles(projectService.storagePort, assets, (asset) => registry.getRoot(asset.rootId)).catch((error: unknown) => {
      // Not written now (a read-only folder, a full disk): the next change retries.
      if (syncedRef.current?.guid === guid && syncedRef.current.key === key) syncedRef.current = null;
      console.warn("[editor] Could not write the IDE support files", error);
    });
  }, [projectService, registryEpoch]);
}
