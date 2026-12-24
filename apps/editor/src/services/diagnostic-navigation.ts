import {
  documentId,
  documentKindForAssetType,
  type DocumentRef,
} from "@haptic/core";
import type { SessionReportEntry } from "@haptic/runtime";
import type { Diagnostic } from "@haptic/scripting";
import type { SessionReportAsset } from "../lib/session-report-locations";
import type { SceneMode } from "../shell/scene-document-layout";

type NavigationEntry = Pick<
  SessionReportEntry,
  "assetGuid" | "bodyLine" | "btNodeId" | "nodeId"
>;

export interface SessionReportNavigation {
  focusedNodeId: string;
  bodyLine?: number;
  /** The asset document that owns the entry. */
  document?: DocumentRef;
  /** Why `document` is absent, worded for the report. */
  unavailable?: string;
}

/**
 * The document a session-report entry opens. `findAsset` resolves the entry's
 * `assetGuid`, which is a guid or, for runtime Class scripts, an asset path.
 */
export function sessionReportNavigation(
  entry: NavigationEntry,
  findAsset: (ref: string) => SessionReportAsset | undefined,
): SessionReportNavigation {
  const focusedNodeId = entry.btNodeId ?? entry.nodeId ?? "";
  const base = { focusedNodeId, bodyLine: entry.bodyLine };
  if (!entry.assetGuid) {
    return { ...base, unavailable: "This entry names no asset, so there is no source to open." };
  }
  let asset: SessionReportAsset | undefined;
  try {
    asset = findAsset(entry.assetGuid);
  } catch {
    asset = undefined;
  }
  if (!asset) {
    return { ...base, unavailable: "The asset this entry names is no longer in the project." };
  }
  const kind = documentKindForAssetType(asset.type);
  if (!kind) {
    // A type with no editor has no document label either: its words, never its header key.
    const type = asset.type.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
    return { ...base, unavailable: `${asset.name} is ${/^[AEIOU]/.test(type) ? "an" : "a"} ${type} asset, which has no editor to open.` };
  }
  return { ...base, document: { kind, path: asset.path, label: asset.name } };
}

export type SessionReportNavigationResult =
  | { opened: true }
  | { opened: false; message: string };

export interface SessionReportNavigationHost {
  /**
   * Counts the sources opened. A newer one takes over from any still opening: several nodes that fail in one tick each
   * open theirs, and opening a Scene or Scene Layer cancels the one before it.
   */
  openCount: { current: number };
  findAsset(ref: string): SessionReportAsset | undefined;
  /** The focus the editor holds now, read when a row is chosen. */
  currentFocus(): Diagnostic | null;
  setFocusDiagnostic(diagnostic: Diagnostic | null, destinationScopeKey?: string): void;
  setFocusedNodeId(nodeId: string | null): void;
  openDocument(ref: DocumentRef): Promise<void>;
  isDocumentOpen(id: string): boolean;
  setActiveDocument(id: string): void;
  setSceneMode(id: string, mode: SceneMode): void;
  requestDocumentFocus(id: string): void;
  log(line: string): void;
}

/** Lets React commit a cleared focus before the same node is focused again. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Focus a diagnostic's node. The graph frames a node when its focus changes, so
 * choosing the node the editor already holds (the same row again, after the view
 * moved) clears the focus and focuses it again on the next task, unless a newer
 * one took over in between (`superseded`).
 */
export async function focusDiagnosticNode(
  host: Pick<SessionReportNavigationHost, "currentFocus" | "setFocusDiagnostic">,
  focus: Diagnostic,
  destinationScopeKey?: string,
  superseded: () => boolean = () => false,
): Promise<void> {
  const held = host.currentFocus();
  if (focus.nodeId && held?.nodeId === focus.nodeId && held.assetGuid === focus.assetGuid) {
    host.setFocusDiagnostic(null);
    await nextTask();
    if (superseded()) return;
  }
  host.setFocusDiagnostic(focus, destinationScopeKey);
}

/**
 * Open the entry's source and focus the node. The report stays open either
 * way: the caller shows `message` when the entry cannot be opened.
 */
export async function navigateToSessionReportEntry(
  // A Simulation stopped at a breakpoint opens its node the same way, as `info`.
  // A Play preparation row names the Actor or component that holds a missing asset; the opened document selects it.
  entry: Pick<SessionReportEntry, "code" | "message" | "assetGuid" | "graphId" | "nodeId" | "btNodeId" | "bodyLine" | "bodyColumn"> & {
    severity: Diagnostic["severity"];
  } & Partial<Pick<Diagnostic, "actorId" | "componentId" | "memberId">>,
  host: SessionReportNavigationHost,
): Promise<SessionReportNavigationResult> {
  const nav = sessionReportNavigation(entry, (ref) => host.findAsset(ref));
  host.setFocusedNodeId(nav.focusedNodeId || null);
  const { document } = nav;
  if (!document) {
    const message = nav.unavailable ?? "There is no source to open.";
    host.log(message);
    return { opened: false, message };
  }

  const request = ++host.openCount.current;
  const superseded = () => request !== host.openCount.current;
  const id = documentId(document);
  const focus: Diagnostic = {
    severity: entry.severity,
    code: entry.code,
    message: entry.message,
    assetGuid: entry.assetGuid ?? "",
    graphId: entry.graphId ?? "",
    nodeId: nav.focusedNodeId || undefined,
    bodyLine: nav.bodyLine,
    // A Code asset's runtime error names its column too, where the Code tab puts the caret.
    ...(entry.bodyColumn !== undefined ? { bodyColumn: entry.bodyColumn } : {}),
    actorId: entry.actorId,
    componentId: entry.componentId,
    memberId: entry.memberId,
  };
  await focusDiagnosticNode(host, focus, id, superseded);
  if (superseded()) return { opened: false, message: `${document.label} was not opened.` };

  const fail = (message: string): SessionReportNavigationResult => {
    // The focus, the tab and the log belong to the newer one.
    if (superseded()) return { opened: false, message };
    host.setFocusDiagnostic(null);
    host.log(message);
    return { opened: false, message };
  };
  try {
    await host.openDocument(document);
  } catch (error) {
    return fail(`Could not open ${document.label}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!host.isDocumentOpen(id)) return fail(`${document.label} was not opened.`);
  if (superseded()) return { opened: true };
  // A tab change that raced the open would leave the new tab in the background.
  host.setActiveDocument(id);
  // An Animation Graph's Graph or Animation Object panel brings itself forward for the node it holds.
  if ((document.kind === "scene" || document.kind === "scene-layer") && (nav.focusedNodeId || (entry.memberId && !entry.actorId))) {
    // A node of a Scene's script, and a variable it declares, show in Script mode.
    host.setSceneMode(id, "script");
  }
  host.requestDocumentFocus(id);
  host.log(nav.focusedNodeId ? `Navigate to node ${nav.focusedNodeId}` : `Opened ${document.label}`);
  return { opened: true };
}
