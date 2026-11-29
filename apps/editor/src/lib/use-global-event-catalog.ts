import { useMemo } from "react";
import { useRegistryState } from "../context/document-context";
import { collectGlobalEventCatalog, type GlobalEventCatalogEntry } from "./global-event-catalog";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

const GLOBAL_EVENT_DOCUMENT_KINDS = ["global-event"] as const;

/** The project's Global Events, following open tabs as they are edited. */
export function useGlobalEventCatalog(): GlobalEventCatalogEntry[] {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const openDocuments = useOpenDocumentsOfKinds(GLOBAL_EVENT_DOCUMENT_KINDS);
  return useMemo(() => {
    void registryEpoch; // Registry contents mutate without replacing its instance.
    return collectGlobalEventCatalog(assetRegistry?.list() ?? [], openDocuments);
  }, [assetRegistry, registryEpoch, openDocuments]);
}
