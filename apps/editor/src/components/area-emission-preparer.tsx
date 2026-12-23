import { useEffect } from "react";
import { useDocumentActions } from "../context/document-context";
import { prepareReferencedAreaEmissions } from "../lib/area-emission-preparation";
import { savedAreaEmissionKey } from "../lib/collect-area-emissions";
import { useLiveRegistryState } from "./tab-registry-state";

/**
 * Prepares the emission Textures a viewport's Rectangular Area Lights use: without prepared data the light stays off
 * and Play refuses it. It works from the live registry, since Play needs a replaced image's data whichever tab is in front.
 */
export function AreaEmissionPreparer({ guids }: { guids: readonly string[] }) {
  const { prepareAreaEmission } = useDocumentActions();
  const { assetRegistry } = useLiveRegistryState();
  const key = savedAreaEmissionKey(guids, (guid) => assetRegistry?.getByGuid(guid));
  useEffect(() => {
    if (assetRegistry) prepareReferencedAreaEmissions(guids, (guid) => assetRegistry.getByGuid(guid), (guid) => prepareAreaEmission(guid));
  }, [assetRegistry, guids, key, prepareAreaEmission]);
  return null;
}
