import { useCallback } from "react";
import { useRegistryState } from "../context/document-context";

/**
 * What the Breakpoints and Watches windows call an entry's asset (a Class, Scene, Scene Layer, Behaviour Tree or
 * Animation Graph): its name as it is now, so a rename shows at once, and the one the entry was set under once it is gone.
 */
export function useDebugEntryAssetName(): (entry: { assetGuid: string; label: { className: string } }) => string {
  const { assetRegistry, registryEpoch } = useRegistryState();
  return useCallback(({ assetGuid, label }) => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    // A script names its asset by path, a tree or state machine by guid.
    const asset = assetRegistry?.getByPath(assetGuid) ?? assetRegistry?.getByGuid(assetGuid);
    return asset && !asset.placeholder ? asset.header.name : label.className;
  }, [assetRegistry, registryEpoch]);
}
