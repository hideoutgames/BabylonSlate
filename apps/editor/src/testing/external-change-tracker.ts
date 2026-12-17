import { applyOwnAssetSetChange, applyOwnAssetWrite, classifyExternalChanges, type ExternalChangeKind } from "@haptic/assets";
import { projectFolderAssetMtimes } from "../lib/external-change";
import type { ProjectService } from "../services/project-service";

/**
 * The mtime snapshot `useExternalChanges` keeps for `service`, current with the
 * editor's own writes and mount changes. The returned function is what
 * returning to the app does (`runForegroundRescan`): remount,
 * classify against the snapshot with the open documents at `openDocs`, take the
 * scan as the next snapshot.
 */
export function trackExternalChanges(service: ProjectService): (openDocs?: { path: string; dirty: boolean }[]) => Promise<ExternalChangeKind> {
  const snapshot = { assets: projectFolderAssetMtimes(service.registry) };
  service.onOwnAssetWrite((write) => applyOwnAssetWrite(snapshot.assets, write));
  service.onOwnAssetSetChange((change) => applyOwnAssetSetChange(snapshot.assets, change));
  return async (openDocs = []) => {
    await service.remountRegistry();
    const nextAssets = projectFolderAssetMtimes(service.registry);
    const result = classifyExternalChanges({
      previousAssets: snapshot.assets,
      nextAssets,
      previousProjectJsonMtime: null,
      nextProjectJsonMtime: null,
      openDocs,
    });
    snapshot.assets = nextAssets;
    return result.kind;
  };
}
