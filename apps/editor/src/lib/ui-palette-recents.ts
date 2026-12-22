import { useCallback } from "react";
import { useAppSettings } from "../context/app-settings-context";
import { recordRecentlyUsed } from "./ui-palette";

/** Which Recently Used list: Place Actors item ids of Scenes or of Scene Layers, or a layer's Add Component ids. */
export type RecentlyUsedList = "scenePlace" | "layerPlace" | "component";

const SETTING = {
  scenePlace: "sceneRecentPlaceActors",
  layerPlace: "sceneLayerRecentPlaceActors",
  component: "sceneLayerRecentComponents",
} as const;

/** A Recently Used list as saved, newest first; entries may no longer resolve. */
export function useRecentlyUsedIds(list: RecentlyUsedList): readonly string[] {
  return useAppSettings().settings[SETTING[list]];
}

/**
 * Records additions, saved across sessions: each id moves to the front, and saved entries `resolves` rejects are
 * pruned.
 */
export function useRecordRecentlyUsed(
  list: RecentlyUsedList,
): (ids: readonly string[], resolves: (id: string) => boolean) => void {
  const { updateSettings } = useAppSettings();
  return useCallback(
    (ids, resolves) => {
      if (ids.length === 0) return;
      void updateSettings((settings) => {
        let next = settings[SETTING[list]];
        // The first id added ends up first.
        for (const id of [...ids].reverse()) next = recordRecentlyUsed(next, id, resolves);
        settings[SETTING[list]] = next;
      }).catch((error) => console.warn("Could not remember Recently Used:", error));
    },
    [list, updateSettings],
  );
}
