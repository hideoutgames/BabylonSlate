import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DocumentationContext } from "@haptic/editor-kit";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import { documentationHost, loadDocumentationIndex } from "../lib/documentation-index";

/**
 * Gives the editor its documentation: node and pin descriptions from the node pages, and Open Documentation. The
 * index loads after the editor mounts; until then nodes show no descriptions.
 */
export function DocumentationProvider({ children }: { children: ReactNode }) {
  const [index, setIndex] = useState<DocsIndex | null>(null);
  useEffect(() => {
    let live = true;
    void loadDocumentationIndex().then((loaded) => {
      if (live) setIndex(loaded);
    });
    return () => {
      live = false;
    };
  }, []);
  const host = useMemo(() => documentationHost(index), [index]);
  return <DocumentationContext.Provider value={host}>{children}</DocumentationContext.Provider>;
}
