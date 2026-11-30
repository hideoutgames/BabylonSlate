import { useCallback } from "react";
import { useAssetOpen } from "@haptic/editor-kit";
import { useRegistryState } from "../context/document-context";
import { classAssetGuidLookup } from "./class-asset-lookup";

/** Opens (or focuses) the tab of a project Class by its class id, as the Open Asset control does; engine classes open nothing. */
export function useOpenClassAsset(): (classId: string) => void {
  const api = useAssetOpen();
  const { assetRegistry } = useRegistryState();
  return useCallback((classId: string) => {
    const guid = classAssetGuidLookup(assetRegistry?.list() ?? [])(classId);
    if (guid && api?.canOpen(guid)) api.openAsset(guid);
  }, [api, assetRegistry]);
}
