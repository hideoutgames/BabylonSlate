import {
  collectDisplayConnectPins,
  nearestSnapConnectPin,
  type PinCompatibilityRule,
  type SafeConnectPinRef,
  type SnapConnectPin,
} from "./graph-connect";
import type { CSSProperties } from "react";
import type { SerializedPin } from "./graph-types";

/**
 * The id the node a value drag would place takes while the drag asks where it connects. Never on the canvas, so a
 * pin of it is never a target.
 */
export const VALUE_DRAG_NODE_ID = "__graph-value-drag__";

/** A pin a value drag snaps to: an input of a node on the canvas. */
export type GraphValueDropTarget = { nodeId: string; pinId: string };

/**
 * The input a node dragged in from outside the canvas (a Class variable's Get) would be wired to if released at
 * `pointer` (client px): the nearest input its output `source` connects to within the snap radius a dragged wire's
 * release uses (`CONNECT_END_SNAP_PX`, scaled with `zoom`; `nearestSnapConnectPin`), measured between the same
 * screen pin centres. A pin qualifies when the pins are compatible as a wire drag judges them (resolved wildcard types,
 * the host rule) and `accepts` takes the wire (the canvas's direct-connection check: disabled nodes, host veto).
 * `locate` gives the screen centres of the candidates that are drawn; hidden or culled pins have none. A wired input
 * qualifies: a new wire replaces an exclusive input's wire, as a dragged wire's does. Null on a read-only canvas.
 */
export function nearestValueDropTarget(options: {
  pointer: { x: number; y: number };
  zoom: number;
  source: SerializedPin;
  nodes: ReadonlyArray<{ id: string; data?: Record<string, unknown> }>;
  displayType: (nodeId: string, pinId: string) => SerializedPin["type"] | undefined;
  rule?: PinCompatibilityRule;
  accepts: (target: GraphValueDropTarget) => boolean;
  locate: (refs: SafeConnectPinRef[]) => SnapConnectPin[];
  readOnly?: boolean;
}): GraphValueDropTarget | null {
  const { source } = options;
  if (options.readOnly || source.direction !== "out" || source.kind !== "data") return null;
  const refs = collectDisplayConnectPins(
    [...options.nodes, { id: VALUE_DRAG_NODE_ID, data: { __pins: [source] } }],
    VALUE_DRAG_NODE_ID,
    source,
    options.displayType,
    options.rule,
  ).filter((ref) => ref.nodeId !== VALUE_DRAG_NODE_ID && options.accepts(ref));
  if (refs.length === 0) return null;
  return nearestSnapConnectPin(options.pointer, { nodeId: VALUE_DRAG_NODE_ID, pinId: source.id }, options.locate(refs), options.zoom) ?? null;
}

/** The wire a value drag snapped to an input would make: from the pointer to the input, in flow coordinates. */
export type ValueDropPreview = {
  from: { x: number; y: number };
  to: { x: number; y: number };
  style: CSSProperties;
};

export type ValueDropPreviewStore = {
  get(): ValueDropPreview | null;
  set(next: ValueDropPreview | null): void;
  subscribe(listener: () => void): () => void;
};

/** Pointer moves update the wire through this store, so they render only the wire, never the canvas. */
export function createValueDropPreviewStore(): ValueDropPreviewStore {
  let state: ValueDropPreview | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
