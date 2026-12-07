import { Position, getBezierPath } from "@xyflow/react";
import { useSyncExternalStore, type CSSProperties } from "react";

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

/**
 * The snapped value drag's wire, drawn as a dragged wire is (`react-flow__connection-path`, the value type's
 * colour and width). Rendered inside the viewport, so it pans and zooms with the canvas.
 */
export function ValueDropPreviewWire({
  store,
  connectionLineStyle,
}: {
  store: ValueDropPreviewStore;
  connectionLineStyle?: CSSProperties;
}) {
  const preview = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!preview) return null;
  const [path] = getBezierPath({
    sourceX: preview.from.x,
    sourceY: preview.from.y,
    sourcePosition: Position.Right,
    targetX: preview.to.x,
    targetY: preview.to.y,
    targetPosition: Position.Left,
  });
  return (
    <svg aria-hidden="true" width="1" height="1" style={{ position: "absolute", overflow: "visible", pointerEvents: "none" }}>
      <path
        d={path}
        fill="none"
        className="react-flow__connection-path graph-value-drop-preview"
        data-testid="graph-value-drop-preview"
        style={{ ...connectionLineStyle, ...preview.style, pointerEvents: "none" }}
      />
    </svg>
  );
}
