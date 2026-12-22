import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "./graph-nodes";

/** The nodes Copy took, with the wires between them. */
export type GraphClip = { nodes: CanvasNode[]; edges: Edge[] };

/** What Copy keeps for Paste. Canvases given the same one paste each other's nodes. */
export interface GraphClipboard {
  read: () => GraphClip | null;
  write: (clip: GraphClip) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createGraphClipboard(): GraphClipboard {
  let copied: GraphClip | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => copied,
    write(clip) {
      copied = clip;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
