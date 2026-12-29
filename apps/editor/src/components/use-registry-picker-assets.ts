import { useMemo } from "react";
import { useRegistryState } from "../context/document-context";

/** Picker rows for every indexed asset, rebuilt when the registry changes rather than per edit. */
export function useRegistryPickerAssets() {
  const { assetRegistry, registryEpoch } = useRegistryState();
  return useMemo(() => {
    void registryEpoch;
    return (assetRegistry?.list() ?? []).map((asset) => ({
      guid: asset.header.guid,
      name: asset.header.name,
      type: asset.header.type,
      path: asset.path,
    }));
  }, [assetRegistry, registryEpoch]);
}
