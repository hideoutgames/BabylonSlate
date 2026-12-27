import { useMemo, useRef } from "react";
import { ANIM_GRAPH_DOCUMENT_KINDS } from "@haptic/core";
import { useRegistryState } from "../context/document-context";
import { collectAnimGraphCatalog, type AnimGraphCatalogEntry } from "./anim-graph-catalog";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

/**
 * The project's Animation Graphs with their Enum variables, following open tabs as they are edited. Kept while no Enum
 * variable changes, so other Animation Graph edits hydrate no Class graph again.
 */
export function useAnimGraphCatalog(): AnimGraphCatalogEntry[] {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const openDocuments = useOpenDocumentsOfKinds(ANIM_GRAPH_DOCUMENT_KINDS);
  const kept = useRef<{ key: string; catalog: AnimGraphCatalogEntry[] } | null>(null);
  return useMemo(() => {
    void registryEpoch; // Registry contents mutate without replacing its instance.
    const catalog = collectAnimGraphCatalog(assetRegistry?.list() ?? [], openDocuments);
    const key = JSON.stringify(catalog);
    if (kept.current?.key !== key) kept.current = { key, catalog };
    return kept.current.catalog;
  }, [assetRegistry, registryEpoch, openDocuments]);
}
