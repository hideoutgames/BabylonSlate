import { useReactFlow, useStore } from "@xyflow/react";
import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import { cn } from "@haptic/ui/lib/utils";
import { IslandIconButton } from "./island-icon-button";

/**
 * Canvas sibling so transformed or elevated nodes cannot cover navigation. Reset Zoom has
 * no button: it is the graph's Reset Graph Zoom key (`resetZoom`). `inactive` dims the
 * island and disables its buttons (the full Add Node menu is open).
 */
export function GraphViewportControls({ onFitGraph, inactive = false }: { onFitGraph: () => void; inactive?: boolean }) {
  const { zoomIn, zoomOut } = useReactFlow();
  const atMinZoom = useStore((state) => state.transform[2] <= state.minZoom);
  const atMaxZoom = useStore((state) => state.transform[2] >= state.maxZoom);

  return (
    <div
      role="group"
      aria-label="Graph Navigation"
      data-testid="graph-viewport-controls"
      data-graph-overlay=""
      data-inactive={inactive ? "true" : undefined}
      className={cn(
        "toolbar-island toolbar-island-vertical absolute bottom-2.5 left-2.5 z-10",
        inactive && "opacity-45",
      )}
    >
      <IslandIconButton label="Zoom In" side="right" disabled={inactive || atMaxZoom} onClick={() => { void zoomIn(); }}>
        <PlusIcon />
      </IslandIconButton>
      <IslandIconButton label="Zoom Out" side="right" disabled={inactive || atMinZoom} onClick={() => { void zoomOut(); }}>
        <MinusIcon />
      </IslandIconButton>
      <IslandIconButton label="Size Graph To Fit" side="right" disabled={inactive} onClick={() => { void onFitGraph(); }}>
        <MaximizeIcon />
      </IslandIconButton>
    </div>
  );
}
