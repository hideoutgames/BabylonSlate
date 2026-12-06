import { createContext, useContext, useMemo, type ReactNode } from "react";

export interface ExtensionGraphEditingValue {
  documentId: string;
}

const ExtensionGraphEditingContext = createContext<ExtensionGraphEditingValue | null>(null);

/* eslint-disable react-refresh/only-export-components -- context module */
export function useExtensionGraphEditing(): ExtensionGraphEditingValue {
  const value = useContext(ExtensionGraphEditingContext);
  if (!value) throw new Error("useExtensionGraphEditing must be used inside ExtensionGraphEditingProvider");
  return value;
}
/* eslint-enable react-refresh/only-export-components */

/** The open extension graph document's editing state, shared by its windows. */
export function ExtensionGraphEditingProvider({ documentId, children }: { documentId: string; children: ReactNode }) {
  // WP B implements.
  const value = useMemo(() => ({ documentId }), [documentId]);
  return <ExtensionGraphEditingContext.Provider value={value}>{children}</ExtensionGraphEditingContext.Provider>;
}
