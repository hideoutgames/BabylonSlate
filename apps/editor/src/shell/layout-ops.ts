import { isAnimGraphDocumentKind } from "@haptic/core";
import type { EngineSettings } from "@haptic/vfs";
import { graphContentPrimaryPanelId, isGraphContentPanelId } from "./function-graph-panels";
import {
  isDockviewDocumentKind,
  listDockWindows,
  primaryDockPanel,
  type DockviewDocumentKind,
  type DockWindowOptions,
} from "./window-catalog";

export type FocusDocumentKind = DockviewDocumentKind;

export interface FocusKeepCandidate {
  id: string;
  title: string;
}

export type FocusKeepOptions = DockWindowOptions;

function catalogFocusCandidates(
  kind: FocusDocumentKind,
  options?: DockWindowOptions,
): FocusKeepCandidate[] {
  return listDockWindows(kind, options).map((entry) => ({
    id: entry.id,
    title: entry.title,
  }));
}

export function canFocusLayout(kind: string | undefined): boolean {
  return isDockviewDocumentKind(kind);
}

/** Engine Settings keep-list for a document kind. */
export function focusKeepPanelIds(
  settings: Pick<EngineSettings, "focusKeepPanels">,
  kind: FocusDocumentKind,
  options?: DockWindowOptions,
): readonly string[] | undefined {
  const panels = settings.focusKeepPanels;
  if (kind === "scene" && options?.sceneMode === "landscape") return panels.sceneLandscape;
  if (kind === "scene" && options?.sceneMode === "foliage") return panels.sceneFoliage;
  if (kind === "scene" && options?.sceneMode === "script") return panels.sceneScript;
  if (kind === "scene-layer" && options?.sceneMode === "script") return panels.sceneLayerScript;
  if (kind === "scene" && options?.sceneMode === "timeline") return panels.sceneTimeline;
  if (kind === "scene-layer" && options?.sceneMode === "timeline") return panels.sceneLayerTimeline;
  // 3D and 2D Animation Graphs share one keep-list.
  if (isAnimGraphDocumentKind(kind)) return panels["anim-graph"];
  const configured: Partial<Record<FocusDocumentKind, readonly string[]>> = panels;
  return configured[kind];
}

/**
 * Dock tabs Focus can keep for a document kind.
 */
export function focusKeepCandidates(
  kind: FocusDocumentKind,
  options?: FocusKeepOptions,
): FocusKeepCandidate[] {
  return catalogFocusCandidates(kind, options);
}

export function resolveFocusKeepPanelIds(
  kind: FocusDocumentKind,
  keepPanelIds: readonly string[] | undefined,
  options?: FocusKeepOptions,
): string[] {
  const keep =
    !keepPanelIds || keepPanelIds.length === 0
      ? [primaryDockPanel(kind, options)]
      : [...keepPanelIds];
  return keep;
}

export interface FocusableDockApi {
  getPanel: (id: string) =>
    | { api: { close: () => void }; group?: { activePanel?: { id: string } } }
    | undefined;
  panels?: ReadonlyArray<{ id: string }>;
  activePanel?: { id: string };
}

/**
 * Collapse the dock to keep-listed panels that are already open. When none of
 * them is open, the primary panel, or else the active one, stays so Focus
 * never empties the dock. A kept primary panel brings along the tab in front of
 * it, which is the one in use, and a kept graph its open function or state
 * graph tabs.
 */
export function applyFocusLayout(
  kind: FocusDocumentKind,
  api: FocusableDockApi,
  keepPanelIds?: readonly string[],
  options?: FocusKeepOptions,
): void {
  const keep = new Set(resolveFocusKeepPanelIds(kind, keepPanelIds, options));
  const openIds = (api.panels ?? []).map((panel) => panel.id);
  const primary = primaryDockPanel(kind, options);
  if (!openIds.some((id) => keep.has(id))) {
    const fallback = openIds.includes(primary)
      ? primary
      : (api.activePanel?.id ?? openIds[0]);
    if (fallback) keep.add(fallback);
  }
  const inFront = keep.has(primary) ? api.getPanel(primary)?.group?.activePanel?.id : undefined;
  if (inFront) keep.add(inFront);
  for (const id of openIds) {
    if (isGraphContentPanelId(id) && keep.has(graphContentPrimaryPanelId(id))) keep.add(id);
  }
  for (const id of openIds) {
    if (!keep.has(id)) {
      api.getPanel(id)?.api.close();
    }
  }
}
