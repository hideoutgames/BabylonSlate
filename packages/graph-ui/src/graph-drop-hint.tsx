import { createPortal } from "react-dom";
import { Badge } from "@haptic/ui/components/badge";

export type GraphDropHintState = {
  clientX: number;
  clientY: number;
  allowed: boolean;
  label?: string;
};

/**
 * Floating badge while dragging Class/Component rows onto the graph, or assets out of the Assets window. Under the
 * page's body: a floating dock window is transformed, and would place a fixed badge from its own corner.
 */
export function GraphDropHint({
  hint,
  testId = "graph-member-drop-hint",
}: {
  hint: GraphDropHintState | null;
  testId?: string;
}) {
  if (!hint) return null;
  return createPortal(
    <div
      className="pointer-events-none fixed z-50"
      style={{ left: hint.clientX + 12, top: hint.clientY + 12 }}
      data-testid={testId}
      data-allowed={hint.allowed ? "true" : "false"}
    >
      <Badge
        variant={hint.allowed ? "default" : "secondary"}
        className="flex items-center gap-1 shadow-md"
      >
        <span aria-hidden="true" className="text-sm font-semibold leading-none">
          {hint.allowed ? "+" : "⊘"}
        </span>
        {hint.label ?? (hint.allowed ? "Add Node" : "Cannot Drop")}
      </Badge>
    </div>,
    document.body,
  );
}
