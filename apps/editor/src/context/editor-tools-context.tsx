import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

interface EditorTools {
  /** Restarts the running editor tools, and whether it did; null while they run what the project holds now. */
  restart: (() => Promise<boolean>) | null;
  /** The tools' runtime offers a restart, or takes the offer back with null. */
  offerRestart: (restart: (() => Promise<boolean>) | null) => void;
}

const NO_TOOLS: EditorTools = { restart: null, offerRestart: () => {} };
const EditorToolsContext = createContext<EditorTools>(NO_TOOLS);

/** Carries the offer to restart the project's Editor Utility Objects from their runtime to the main toolbar. */
export function EditorToolsProvider({ children }: { children: ReactNode }) {
  const [restart, setRestart] = useState<(() => Promise<boolean>) | null>(null);
  const offerRestart = useCallback((next: (() => Promise<boolean>) | null) => setRestart(() => next), []);
  const value = useMemo((): EditorTools => ({ restart, offerRestart }), [restart, offerRestart]);
  return <EditorToolsContext.Provider value={value}>{children}</EditorToolsContext.Provider>;
}

export function useEditorTools(): EditorTools {
  return useContext(EditorToolsContext);
}
