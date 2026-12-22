import { createContext, lazy, Suspense, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { PlayToolPanel } from "../components/play-tool-panel";
import { DiagnosticResultsStore } from "../services/diagnostic-results-store";

const Results = createContext<DiagnosticResultsStore | null>(null);
const DiagnosticResultsDialog = lazy(() => import("../components/diagnostic-results-dialog"));
export const useDiagnosticResultsStore = () => useContext(Results);

export function DiagnosticResultsProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new DiagnosticResultsStore());
  return <Results.Provider value={store}>{children}<DiagnosticResultsHost store={store} /></Results.Provider>;
}
function DiagnosticResultsHost({ store }: { store: DiagnosticResultsStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!snapshot.open) return null;
  // The panel stands while its content loads the first time, so switching to it never uncovers the game.
  const frame = <PlayToolPanel tool="profiler" open onOpenChange={(open) => { if (!open) store.close(); }} initialFocus={false}>{null}</PlayToolPanel>;
  return <Suspense fallback={frame}><DiagnosticResultsDialog store={store} /></Suspense>;
}
