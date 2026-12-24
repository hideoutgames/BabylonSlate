import { useCallback, useMemo } from "react";
import { parseDocumentId } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { useDocumentActions, useOpenDocumentTabs } from "../context/document-context";
import { usePlay } from "../context/play-context";
import { useValidation } from "../context/validation-context";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

/** Assets a summary names before it only counts the rest. */
const NAMED_ASSETS = 3;

/** Where errors are, from the asset each one is in: `3 errors in Main (2), FT_Hero (1)`. */
export function openErrorSummary(assets: readonly string[]): string | null {
  if (assets.length === 0) return null;
  const counts = new Map<string, number>();
  for (const asset of assets) counts.set(asset, (counts.get(asset) ?? 0) + 1);
  const total = `${assets.length} ${assets.length === 1 ? "error" : "errors"} in`;
  const [first, ...others] = [...counts];
  if (others.length === 0) return `${total} ${first![0]}`;
  const named = [...counts].slice(0, NAMED_ASSETS).map(([asset, count]) => `${asset} (${count})`).join(", ");
  const rest = counts.size - NAMED_ASSETS;
  return `${total} ${named}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** What opens a row's source: its asset by guid or path, and the node, line, Actor, component or member it names. */
export function diagnosticSource(d: Diagnostic) {
  return {
    severity: d.severity,
    code: d.code,
    message: d.message,
    assetGuid: d.assetGuid || parseDocumentId(d.graphId)?.path,
    graphId: d.graphId,
    nodeId: d.nodeId,
    bodyLine: d.bodyLine,
    actorId: d.actorId,
    componentId: d.componentId,
    memberId: d.memberId,
  };
}

/** The errors of every open document as Play's badge and the status bar show them: how many, where, and opening the first. */
export function useOpenErrors(): { count: number; summary: string | null; openFirst: () => Promise<void> } {
  const { openErrors } = useValidation();
  const { openSessionSource, reportLocationSources } = usePlay();
  const { activateDockPanel, setActiveDocument } = useDocumentActions();
  const tabs = useOpenDocumentTabs();
  const summary = useMemo(() => openErrorSummary(openErrors.map(({ diagnostic, scopeKey }) => {
    if (diagnostic.graphId === PROJECT_FILES_GRAPH_ID) return "Project Files";
    const asset = diagnosticSource(diagnostic).assetGuid;
    return (asset ? reportLocationSources.findAsset(asset)?.name : undefined)
      ?? tabs.find((tab) => tab.id === scopeKey)?.ref.label
      ?? "Unknown Asset";
  })), [openErrors, reportLocationSources, tabs]);
  const openFirst = useCallback(async () => {
    const first = openErrors[0];
    if (!first || (await openSessionSource(diagnosticSource(first.diagnostic))).opened) return;
    // Nothing to open (a deleted asset): the list that names it.
    setActiveDocument(first.scopeKey);
    requestAnimationFrame(() => activateDockPanel("compiler-results"));
  }, [activateDockPanel, openErrors, openSessionSource, setActiveDocument]);
  return { count: openErrors.length, summary, openFirst };
}
