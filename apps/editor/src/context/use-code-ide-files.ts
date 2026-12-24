import { useEffect, useRef } from "react";
import type { ProjectService } from "../services/project-service";
import { codeIdeFilesKey, syncCodeIdeFiles } from "../services/code-ide-files";

/**
 * Keeps the open project's IDE support files (`haptic.d.ts`, a missing `tsconfig.json`) current: on
 * project open and whenever its Code assets, or the plugins mounting some, are created, renamed, moved,
 * deleted, enabled or disabled. With Code assets, `haptic.d.ts` declares the Engine API once the shared idle
 * build of the node API is done. Writes nothing
 * while the project is read-only or locked; the next change tries again.
 */
export function useCodeIdeFiles(projectService: ProjectService, registryEpoch: number): void {
  const syncedRef = useRef<{ guid: string; key: string } | null>(null);
  useEffect(() => {
    const guid = projectService.guid;
    const registry = projectService.registry;
    // Opened again, the project is checked again.
    if (!guid) syncedRef.current = null;
    if (!guid || !registry || projectService.authoringWriteBlockedReason) return;
    // The project's own Code assets and every mounted plugin's: a project class may extend a plugin's.
    const assets = registry.list();
    const key = codeIdeFilesKey(assets);
    if (syncedRef.current?.guid === guid && syncedRef.current.key === key) return;
    syncedRef.current = { guid, key };
    const current = () => projectService.guid === guid && syncedRef.current?.guid === guid && syncedRef.current.key === key;
    // With Code assets, the Engine API's declarations, after the idle build of the node API the Code tab also waits
    // for (loaded here, never on the boot path); without any, nothing builds it and `Engine` stays `any`.
    const engineApi = key === "" ? Promise.resolve(undefined) : import("../lib/code-ide-engine-api").then((module) => module.codeIdeEngineApi());
    engineApi.then((api) => {
      // A newer change started its own sync meanwhile, or the project closed.
      if (!current()) return [];
      return syncCodeIdeFiles(projectService.storagePort, assets, (asset) => registry.getRoot(asset.rootId), api);
    }).catch((error: unknown) => {
      // The project closed while they were written, and its folder with it: nothing failed.
      if (projectService.guid !== guid) return;
      // Not written now (a read-only folder, a full disk): the next change retries.
      if (current()) syncedRef.current = null;
      console.warn("[editor] Could not write the IDE support files", error);
    });
  }, [projectService, registryEpoch]);
}
