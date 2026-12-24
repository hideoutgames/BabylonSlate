import { useMemo, useRef, type RefObject } from "react";
import type { TreeViewDropHandle } from "@haptic/editor-kit";
import type { ContentBrowserDropMove } from "../lib/content-browser-moves";
import { folderPathLabel } from "../lib/content-browser-tree";

/** What the asset pane's drag gestures ask while a tile is dragged out of the grid. */
export interface ContentBrowserTileDrag {
  enabled: boolean;
  /** The badge at the pointer; marks the folder the drop goes into. */
  over: (guid: string, clientX: number, clientY: number) => { label: string; allowed: boolean };
  drop: (guid: string, clientX: number, clientY: number) => void;
  end: () => void;
}

/**
 * Drags asset tiles from the grid onto the folder tree, under the tree's own drop rules (`moves`): the tile, or the
 * selection it is part of, goes into the folder under the pointer, or the folder of the asset there. Folder tiles in
 * the grid take no drop.
 */
export function useContentBrowserTileDrag(deps: {
  enabled: boolean;
  tree: RefObject<TreeViewDropHandle | null>;
  /** The moves of dropping an asset on a tree row; none where it cannot go. */
  moves: (guid: string, rowId: string) => ContentBrowserDropMove[];
  run: (moves: ContentBrowserDropMove[]) => void;
  /** What is dragged, by name, or how many. */
  label: (guid: string) => string;
}): ContentBrowserTileDrag {
  const latest = useRef(deps);
  latest.current = deps;
  const { enabled } = deps;
  return useMemo(() => {
    const movesAt = (guid: string, clientX: number, clientY: number) => {
      const row = latest.current.tree.current?.rowAt(clientX, clientY);
      return row == null ? [] : latest.current.moves(guid, row);
    };
    const mark = (folder: string | null) => latest.current.tree.current?.markDropInto(folder);
    return {
      enabled,
      over: (guid, clientX, clientY) => {
        const folder = movesAt(guid, clientX, clientY)[0]?.destinationPath ?? null;
        mark(folder);
        const label = latest.current.label(guid);
        return folder === null ? { label, allowed: false } : { label: `${label} to ${folderPathLabel(folder)}`, allowed: true };
      },
      drop: (guid, clientX, clientY) => {
        const moves = movesAt(guid, clientX, clientY);
        if (moves.length > 0) latest.current.run(moves);
      },
      end: () => mark(null),
    };
  }, [enabled]);
}
