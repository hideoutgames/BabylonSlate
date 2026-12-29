import { createContext, useContext } from "react";
import type { DataEntryPaths } from "@haptic/core";
import type { DataGraphAssetEntry } from "../lib/data-graph";

/** The project's Data Trees with their entries, unsaved edits of open ones included (`GraphPinDefaultsProvider`). */
export const DataTreesContext = createContext<readonly DataGraphAssetEntry[]>([]);
/** Where those trees have their entries. It keeps its identity while no entry is added, removed, renamed or moved. */
export const DataEntryPathsContext = createContext<DataEntryPaths | undefined>(undefined);

export function useDataTrees(): readonly DataGraphAssetEntry[] {
  return useContext(DataTreesContext);
}

export function useDataEntryPaths(): DataEntryPaths | undefined {
  return useContext(DataEntryPathsContext);
}
