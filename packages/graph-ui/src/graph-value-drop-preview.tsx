import { Position, getBezierPath } from "@xyflow/react";
import { useSyncExternalStore, type CSSProperties } from "react";
import type { ValueDropPreviewStore } from "./graph-value-drop";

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
