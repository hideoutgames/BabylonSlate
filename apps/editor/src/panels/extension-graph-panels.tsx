import type { IDockviewPanelProps } from "dockview-react";
import { PanelFrame } from "@haptic/editor-kit";

// WP B implements the three windows of an extension graph document.

export function ExtensionGraphCanvasPanel(_props: IDockviewPanelProps) {
  void _props;
  return <PanelFrame className="flex-1" data-testid="extension-graph-canvas-panel">{null}</PanelFrame>;
}

export function ExtensionGraphDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  return <PanelFrame className="flex-1" data-testid="extension-graph-details-panel">{null}</PanelFrame>;
}

export function ExtensionGraphCompilerResultsPanel(_props: IDockviewPanelProps) {
  void _props;
  return <PanelFrame className="flex-1" data-testid="extension-graph-compiler-results-panel">{null}</PanelFrame>;
}
