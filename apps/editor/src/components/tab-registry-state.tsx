import { useRef, type ReactNode } from "react";
import { useRegistryState } from "../context/document-context";
import { RegistryStateContext } from "../context/document-context-hooks";

/**
 * The registry state one tab's workspace reads. Every save advances it (`registryEpoch`), and nearly every window reads
 * it, so a mounted tab that is not `live` (behind another tab) keeps the state it last had and renders nothing for a
 * save; it takes the current state in the commit that brings it to the front. `assetRegistry` is the same live object
 * throughout, so whatever reads it as it runs still sees the project's assets as they are.
 */
export function TabRegistryState({ live, children }: { live: boolean; children: ReactNode }) {
  const current = useRegistryState();
  const shown = useRef(current);
  // Another project's registry is never held back.
  if (live || current.assetRegistry !== shown.current.assetRegistry || current.projectGuid !== shown.current.projectGuid) shown.current = current;
  return <RegistryStateContext.Provider value={shown.current}>{children}</RegistryStateContext.Provider>;
}
