import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DocumentationContext } from "@haptic/editor-kit";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import { documentationHost, loadDocumentationIndex } from "../lib/documentation-index";
import { useOpenDocumentationPage } from "../lib/documentation-tab";
import { useKeybindings } from "./keybind-context";

/**
 * Gives the editor its documentation: node and pin descriptions from the node pages, and Open Documentation, which
 * shows a page in a Documentation tab, from context menus and the **Open Documentation** click (Alt+Click by default,
 * rebindable in Keybinds), and **Open Documentation For Selection** (F1 by default) for a graph's selected node or the
 * highlighted Add Node row. The index loads after the editor mounts; until then nodes show no descriptions
 * and nothing offers a page.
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
  const openPage = useOpenDocumentationPage();
  const bindings = useKeybindings();
  const gestureChords = bindings.get("help.openDocumentation");
  const selectionChords = bindings.get("help.openDocumentationForSelection");
  const host = useMemo(
    () => documentationHost(index, openPage, gestureChords ?? [], selectionChords ?? []),
    [index, openPage, gestureChords, selectionChords],
  );
  return <DocumentationContext.Provider value={host}>{children}</DocumentationContext.Provider>;
}
