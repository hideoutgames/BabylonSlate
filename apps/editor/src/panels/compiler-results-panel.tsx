import type { IDockviewPanelProps } from "dockview-react";
import { useDataCatalog } from "../lib/use-data-catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDockviewDocumentKind, primaryDockPanel } from "../shell/window-catalog";
import {
  EVENT_GRAPH_PANEL_ID,
  animStateGraphPanelId,
  functionGraphPanelId,
  openAnimStateGraphPanel,
  openFunctionGraphPanel,
} from "../shell/function-graph-panels";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import {
  PanelFrame,
  SelectableText,
  TREE_ROW_HEIGHT,
  useScaledHeight,
  useTwoLineRowHeight,
  WindowedList,
} from "@haptic/editor-kit";
import {
  documentKindForAssetType,
  documentKindLabel,
  isAssetDocumentKind,
  documentId as makeDocumentId,
  parseDocumentId,
  type SerializedScene,
  isAnimGraphDocumentKind,
} from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { useValidation } from "../context/validation-context";
import { usePlay } from "../context/play-context";
import {
  useDocumentActions,
  useActiveDocumentId,
  useActiveDocumentState,
  useOpenDocumentTabs,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useOptionalDocumentWorkspace } from "../context/document-workspace-context";
import { useOptionalSceneEditing } from "../context/scene-editing-context";
import { focusDiagnosticNode } from "../services/diagnostic-navigation";
import { useEndFocusOnDeselect } from "../lib/use-end-focus-on-deselect";
import { claimFocusRouting, graphOwningNode } from "../lib/function-graph-focus";
import { serializedGraphFromDocument } from "../lib/logic-graph-document";
import { hidesResults, mayRevealOnChoice, revealResultWindow } from "../lib/reveal-result-window";
import { useDrawerResults } from "../lib/document-diagnostics";
import { useResultsDrawer } from "../shell/results-drawer";
import {
  MODEL_DOCUMENT_KINDS,
  modelSimpleColliderCounter,
  physicsPairingDiagnostics,
  spriteGraphNamer,
} from "../lib/physics-pairing-diagnostics";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { actorTransformDiagnostics } from "../lib/actor-transform-diagnostics";
import { animDiagnosticsGraph, animGraphDiagnosticsId, animGraphDiagnosticsName } from "../lib/anim-graph-diagnostics";
import { useOptionalAnimGraphEditing } from "../context/anim-graph-editing-context";
import { asRecord } from "../lib/as-record";
import { asContentRow, contentDiagnostics, type ContentDiagnosticContext } from "../lib/content-diagnostics";
import { belongsToDocument } from "../lib/graph-diagnostics-scope";
import { diagnosticSource } from "../lib/open-errors";
import { PROJECT_FILES_GRAPH_ID, projectPathDiagnostics, projectRootFilePaths } from "../lib/project-path-diagnostics";
import { runtimeValueContext } from "../lib/runtime-document-values";
import { useTimelinePropertyContext } from "../context/use-timeline-clip";
import { registryClassParentLookup } from "../lib/class-asset-lookup";
import { projectTimelineClips } from "../lib/timeline-asset-index";
import { useOpenSceneClips } from "../lib/use-open-scene-clips";
import { MessageDetails } from "../components/message-details";
import { DiagnosticResultRow } from "../components/diagnostic-result-row";
import { diagnosticRowDetails } from "../lib/diagnostic-details";
import { diagnosticLocationLabel, type SessionReportLocationSources } from "../lib/session-report-locations";

/** Diagnostic Details for a row, also its **Copy Details** text: where it is, in the row's display form. */
function compilerResultDetails(d: Diagnostic, location: string | undefined): string {
  return diagnosticRowDetails({ severity: d.severity, code: d.code, message: d.message, location });
}

/** The graph a document's node ids live in: a Scene's or Scene Layer's script, otherwise the document itself. */
function locationContent(kind: string, content: unknown): unknown {
  return kind === "scene" || kind === "scene-layer" ? serializedGraphFromDocument(kind, content) : content;
}

/** The asset a row names: its `assetGuid` (a path or guid), else the path in its graph id. */
function diagnosticAssetRef(d: Diagnostic): string | undefined {
  return d.assetGuid || parseDocumentId(d.graphId)?.path || undefined;
}

type LocationDocument = { id: string; ref: { kind: string; path?: string; label: string }; content: unknown };

/**
 * Each row's location (`Hero › Set Actor Location › Class`): from the open document that holds it, else from the
 * asset read once through `sources`. Until a closed asset is read, its row names the asset alone. `contentOf` gives what
 * was read of a closed asset.
 */
function useDiagnosticLocations(
  diagnostics: readonly Diagnostic[],
  openDocuments: readonly LocationDocument[],
  assetName: (ref: string) => string | undefined,
  sources: SessionReportLocationSources | undefined,
): { locationOf: (d: Diagnostic) => string | undefined; contentOf: (ref: string) => unknown } {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, { name: string; type: string; content: unknown }>>(new Map());
  const ownerOf = useCallback((d: Diagnostic) => {
    const ref = diagnosticAssetRef(d);
    // A restored tab not shown yet has no content: its asset is read as a closed one's.
    const loadedDocuments = openDocuments.filter((entry) => entry.content);
    return loadedDocuments.find((entry) => entry.id === d.graphId) ??
      (ref ? loadedDocuments.find((entry) => entry.ref.path === ref || entry.id === ref) : undefined);
  }, [openDocuments]);
  useEffect(() => {
    if (!sources) return;
    const refs = [...new Set(diagnostics.flatMap((d) => {
      const ref = diagnosticAssetRef(d);
      return d.nodeId && ref && !ownerOf(d) && !loaded.has(ref) ? [ref] : [];
    }))];
    if (refs.length === 0) return;
    let current = true;
    void Promise.all(refs.map(async (ref) => {
      const asset = sources.findAsset(ref);
      if (!asset) return null;
      const content = await Promise.resolve(sources.openContent(asset) ?? sources.readContent(asset)).catch(() => null);
      return [ref, { name: asset.name, type: asset.type, content }] as const;
    })).then((entries) => {
      if (!current) return;
      const found = entries.filter((entry) => entry !== null);
      // A new map runs this effect again, so one that adds nothing (the asset is gone) would do so without end.
      if (found.length > 0) setLoaded((previous) => new Map([...previous, ...found]));
    });
    return () => { current = false; };
  }, [diagnostics, loaded, ownerOf, sources]);
  const contentOf = useCallback((ref: string) => loaded.get(ref)?.content, [loaded]);
  const locationOf = useCallback((d: Diagnostic) => {
    const owner = ownerOf(d);
    if (owner) {
      const kind = owner.ref.kind;
      return diagnosticLocationLabel(owner.ref.label, locationContent(kind, owner.content), kind === "behaviour-tree" ? "BehaviourTree" : kind, d, sources?.classTitle);
    }
    const ref = diagnosticAssetRef(d);
    const asset = ref ? loaded.get(ref) : undefined;
    if (asset) {
      const kind = documentKindForAssetType(asset.type) ?? "";
      return diagnosticLocationLabel(asset.name, locationContent(kind, asset.content), asset.type, d, sources?.classTitle);
    }
    return diagnosticLocationLabel(ref ? assetName(ref) : undefined, null, "", d);
  }, [assetName, loaded, ownerOf, sources]);
  return useMemo(() => ({ locationOf, contentOf }), [contentOf, locationOf]);
}

/**
 * The document as the content checks read it: the same object while an edit replaced only its script (a Scene's, in
 * Script mode), which the graph's validation reads.
 */
function useContentWithoutScript(content: unknown): unknown {
  const checked = useRef(content);
  const [before, after] = [asRecord(checked.current), asRecord(content)];
  if (Object.keys({ ...before, ...after }).some((key) => key !== "script" && before[key] !== after[key])) checked.current = content;
  return checked.current;
}

/**
 * The rows a Scene's or Clip's live checks own: this document's content rows (Actors, components, clips, tracks). Its
 * script's rows, and the rows Play or Compile reported for other assets, stay.
 */
function ownLiveCheckRow(documentId: string, path: string) {
  return (d: Diagnostic) => d.source === "content" && belongsToDocument(d, documentId, path);
}

/** Document kinds whose Actor rows point at the primary viewport. */
const VIEWPORT_DOCUMENT_KINDS: ReadonlySet<string> = new Set([
  "scene",
  "scene-layer",
  "timeline-clip-2d",
  "timeline-clip-3d",
]);

type CompilerRow =
  | { kind: "header"; graphId: string; assetGuid: string; errors: number; warnings: number }
  | { kind: "item"; diagnostic: Diagnostic };

function flattenCompilerRows(diagnostics: readonly Diagnostic[]): CompilerRow[] {
  const grouped = new Map<string, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    const list = grouped.get(diagnostic.graphId) ?? [];
    list.push(diagnostic);
    grouped.set(diagnostic.graphId, list);
  }
  const rows: CompilerRow[] = [];
  for (const [graphId, list] of grouped) {
    const errors = list.filter((diagnostic) => diagnostic.severity === "error").length;
    const warnings = list.filter((diagnostic) => diagnostic.severity === "warning").length;
    rows.push({ kind: "header", graphId, assetGuid: list[0]!.assetGuid, errors, warnings });
    for (const diagnostic of list) {
      rows.push({ kind: "item", diagnostic });
    }
  }
  return rows;
}

const SCENE_DOCUMENT_KINDS = ["scene", "scene-layer"] as const;
const NO_ACTORS: readonly string[] = [];

/**
 * The open document's diagnostics, grouped by graph. Choosing a row focuses its
 * node or Actor; a double-click, double-tap or **Open** also brings the window
 * that shows it forward (`revealResultWindow`) and frames an Actor.
 */
export function CompilerResultsPanel(props: IDockviewPanelProps) {
  const { diagnostics, setDiagnostics, focusDiagnostic, setFocusDiagnostic } = useValidation();
  const { clearFocusedNode, openSessionSource, reportLocationSources } = usePlay();
  const { setSceneMode, toggleDockWindow } = useDocumentActions();
  const activeDocumentId = useActiveDocumentId();
  const { sceneMode } = useActiveDocumentState();
  // Labels and ids for the result headers; content edits elsewhere skip them.
  const openDocuments = useOpenDocumentTabs();
  const workspace = useOptionalDocumentWorkspace();
  const sceneEditing = useOptionalSceneEditing();
  const animEditing = useOptionalAnimGraphEditing();
  const documentId = workspace?.documentId;
  // The list is the active document's; behind another tab this window has none of its own to show.
  useResultsDrawer(props, diagnostics.length === 0 || (documentId !== undefined && documentId !== activeDocumentId), useDrawerResults(documentId));
  const doc = useOpenDocument(documentId);
  // In Script mode the graph publishes its own rows into this list beside these.
  const sceneKind = doc?.ref.kind === "scene" || doc?.ref.kind === "scene-layer";
  const mainScene = doc?.ref.kind === "scene";
  const scenePath = doc?.ref.path;
  const sceneContent = useContentWithoutScript(doc?.content);
  // A Model's simple collision shapes come from its open tab first, then the registry.
  const { assetRegistry, registryEpoch } = useRegistryState();
  const modelDocuments = useOpenDocumentsOfKinds(MODEL_DOCUMENT_KINDS);
  const sceneClips = useOpenSceneClips(useOpenDocumentsOfKinds(SCENE_DOCUMENT_KINDS));
  // Class graphs for the Timeline track checks: a track whose Class variable or component is gone.
  const { graphs: classGraphs, parentOf: classParentOf, classLabel } = useTimelinePropertyContext();
  // With the project's Enums, a stored value naming a deleted member is reported too.
  const { schemas: typeSchemas } = useDataCatalog();
  // The content checks Play runs on this document too (`contentDiagnostics`), as the open tabs hold the project now.
  const contentContext = useMemo((): ContentDiagnosticContext => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const parentOf = registryClassParentLookup(assetRegistry);
    return {
      classes: { graphs: classGraphs, parentOf: classParentOf, schemas: typeSchemas, classLabel },
      values: runtimeValueContext({ schemas: typeSchemas, classGraph: (classId) => classGraphs[classId], parentOf: classParentOf }),
      timelineClips: projectTimelineClips(assetRegistry?.list() ?? [], sceneClips),
      assetName: (guid) => assetRegistry?.getByGuid?.(guid)?.header.name,
      timelineAssetName: (guid) => {
        const asset = assetRegistry?.getByGuid?.(guid);
        return asset?.header.type === "Timeline" ? asset.header.name : undefined;
      },
      classExists: (classId) => parentOf(classId) !== null,
    };
  }, [assetRegistry, classGraphs, classLabel, classParentOf, registryEpoch, sceneClips, typeSchemas]);

  useEffect(() => {
    if (!documentId || documentId !== activeDocumentId) return;
    if (!sceneKind) return;
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const scene = sceneContent as SerializedScene | null;
    const actors = scene?.actors ?? [];
    const options = { assetGuid: scenePath!, graphId: documentId };
    const replaces = ownLiveCheckRow(documentId, scenePath!);
    setDiagnostics([
      ...(mainScene ? [
        ...physicsPairingDiagnostics(actors, {
          ...options,
          physicsWorld: scene?.settings.physicsWorld,
          modelSimpleColliderCount: modelSimpleColliderCounter(assetRegistry, modelDocuments),
          spriteGraphName: spriteGraphNamer(assetRegistry),
        }),
        ...actorTransformDiagnostics(actors, options),
      ].map(asContentRow)
        // A Scene Layer's own physics is 2D; what else pairs on it is not checked, as it may have no physics at all.
        : physicsPairingDiagnostics(actors, { ...options, physicsWorld: "2d" }).filter((row) => row.code === "physics.collider_other_world").map(asContentRow)),
      // Timeline Clips and tracks, placed actors' Class variable values and stored Enum values, as Play checks them.
      ...contentDiagnostics({
        type: mainScene ? "Scene" : "SceneLayer", path: scenePath!, graphId: documentId,
        name: assetRegistry?.getByPath?.(scenePath!)?.header.name ?? doc?.ref.label ?? scenePath!, payload: scene,
      }, contentContext),
    ], { replaces, settles: true });
  }, [activeDocumentId, assetRegistry, contentContext, doc?.ref.label, documentId, mainScene, modelDocuments, registryEpoch, sceneContent, sceneKind, scenePath, setDiagnostics]);

  // A 2D or 3D Timeline Clip asset: its Timeline Asset and its proxies' names, Classes and placement.
  const clipKind = doc?.ref.kind === "timeline-clip-2d" || doc?.ref.kind === "timeline-clip-3d" ? doc.ref.kind : undefined;
  useEffect(() => {
    if (!documentId || documentId !== activeDocumentId || !clipKind || !sceneContent) return;
    void registryEpoch;
    const name = assetRegistry?.getByPath?.(scenePath!)?.header.name ?? "Clip";
    // Its Timeline Asset, proxies and tracks, and its stored Enum values, as Play checks them.
    setDiagnostics(contentDiagnostics({
      type: clipKind === "timeline-clip-2d" ? "TimelineClip2D" : "TimelineClip3D", path: scenePath!, graphId: documentId, name, payload: sceneContent,
    }, contentContext), { replaces: ownLiveCheckRow(documentId, scenePath!), settles: true });
  }, [activeDocumentId, assetRegistry, clipKind, contentContext, documentId, registryEpoch, sceneContent, scenePath, setDiagnostics]);

  // Project files whose paths break on Windows (on disk already, or arriving from outside): every document's list
  // shows them under Project Files, as the registry finds them now, refreshed whenever it changes.
  const projectPathRows = useMemo(() => {
    void registryEpoch; // Registry paths change without replacing the registry.
    return assetRegistry ? projectPathDiagnostics(projectRootFilePaths(assetRegistry)) : [];
  }, [assetRegistry, registryEpoch]);
  const listsProjectPathRows = diagnostics.some((d) => d.graphId === PROJECT_FILES_GRAPH_ID);
  useEffect(() => {
    if (!documentId || documentId !== activeDocumentId) return;
    // Nothing to add and nothing to clear: the list stays as it is.
    if (projectPathRows.length === 0 && !listsProjectPathRows) return;
    setDiagnostics(projectPathRows, { replaces: (d) => d.graphId === PROJECT_FILES_GRAPH_ID });
  }, [activeDocumentId, documentId, listsProjectPathRows, projectPathRows, setDiagnostics]);

  const rows = useMemo(() => flattenCompilerRows(diagnostics), [diagnostics]);
  const registryName = useCallback((ref: string) => {
    void registryEpoch;
    return (assetRegistry?.getByPath?.(ref) ?? assetRegistry?.getByGuid?.(ref))?.header.name;
  }, [assetRegistry, registryEpoch]);
  const { locationOf, contentOf } = useDiagnosticLocations(diagnostics, openDocuments, registryName, reportLocationSources);
  // Stable per row list, so the windowed list can reuse its row offsets.
  const headerHeight = useScaledHeight(TREE_ROW_HEIGHT);
  const resultHeight = useTwoLineRowHeight();
  const rowHeight = useCallback(
    (index: number) =>
      rows[index]?.kind === "header" ? headerHeight : resultHeight,
    [headerHeight, resultHeight, rows],
  );
  // The row the editor is focused on is the selected one; it unselects when the focus ends.
  const selected = focusDiagnostic && diagnostics.includes(focusDiagnostic) ? focusDiagnostic : null;
  const endFocus = useCallback(() => setFocusDiagnostic(null), [setFocusDiagnostic]);
  // An Actor row's focus ends once the user selects something else in the scene;
  // a node row's ends in its graph.
  useEndFocusOnDeselect(
    focusDiagnostic?.actorId,
    sceneEditing?.selectedActorIds ?? NO_ACTORS,
    endFocus,
  );

  /**
   * Brings forward the window that shows `d` in this document: the Class
   * function tab or graph that holds its node, or the viewport for an Actor.
   * False when a Scene switches to Script mode, whose graph routes the focus.
   */
  const revealLocation = (d: Diagnostic, open: boolean): boolean => {
    const kind = doc?.ref.kind;
    if (!kind || !isDockviewDocumentKind(kind)) return true;
    const dock = props.containerApi as IDockviewPanelProps["containerApi"] | undefined;
    const resultsGroupId = props.api?.group?.id;
    const graph = d.nodeId || d.memberId ? serializedGraphFromDocument(kind, doc?.content) : null;
    const owner = graph && d.nodeId ? graphOwningNode(graph, d.nodeId) : null;
    const declared = !d.nodeId && graph?.members?.some((member) => member.id === d.memberId) === true;
    if ((kind === "scene" || kind === "scene-layer") && (owner || declared) && sceneMode !== "script") {
      // A Scene's script and its members show in Script mode: Open switches to it, and its graph routes the focus.
      if (open && documentId) setSceneMode(documentId, "script");
      return false;
    }
    if (owner?.kind === "function") {
      if (!dock) return true;
      const panel = dock.getPanel(functionGraphPanelId(owner.functionId));
      // A closed function tab opens beside the Event Graph.
      const beside = panel ?? dock.getPanel(EVENT_GRAPH_PANEL_ID);
      const reveal = open || (panel
        ? mayRevealOnChoice(dock, panel, resultsGroupId)
        : !hidesResults(dock, beside?.group.id, resultsGroupId));
      if (!reveal) return true;
      const name = graph?.members?.find((member) => member.id === owner.functionId)?.name;
      openFunctionGraphPanel(dock, owner.functionId, name ?? owner.functionId);
      return true;
    }
    const animGraph = d.nodeId && documentId && isAnimGraphDocumentKind(kind) ? animDiagnosticsGraph(documentId, doc?.content, d.graphId) : null;
    if (animGraph?.kind === "state") {
      // As a function's: a closed state tab opens beside the State Machine.
      if (!dock) return true;
      const panel = dock.getPanel(animStateGraphPanelId(animGraph.id));
      const beside = panel ?? dock.getPanel(primaryDockPanel(kind));
      if (open || (panel ? mayRevealOnChoice(dock, panel, resultsGroupId) : !hidesResults(dock, beside?.group.id, resultsGroupId))) {
        openAnimStateGraphPanel(dock, animGraph.id, animGraph.name);
      }
      return true;
    }
    // A rule opens in the State Machine's own window.
    if (animGraph?.kind === "rule") animEditing?.openTransitionRule(animGraph.id);
    else if (documentId && d.graphId === animGraphDiagnosticsId(documentId)) animEditing?.closeTransitionRule();
    // A node shows in the graph that holds it (an Animation Graph's states in its
    // State Machine); an Actor in the viewport.
    const shown = owner?.kind === "event" || (d.nodeId && isAnimGraphDocumentKind(kind)) ||
      (!d.nodeId && d.actorId && VIEWPORT_DOCUMENT_KINDS.has(kind));
    if (!shown) return true;
    revealResultWindow({
      dock,
      resultsGroupId,
      panelId: primaryDockPanel(kind, { sceneMode }),
      open,
      reopen: toggleDockWindow,
    });
    return true;
  };

  const focusHost = { currentFocus: () => focusDiagnostic, setFocusDiagnostic };
  const choose = (d: Diagnostic, open: boolean) => {
    clearFocusedNode();
    if (!belongsToDocument(d, documentId, doc?.ref.path)) {
      // Another asset's row (Play or Compile reported it here). A tap shows its
      // details; Open opens that asset at the node, as a Session Report row does.
      if (open) {
        void openSessionSource(diagnosticSource(d));
      } else {
        void focusDiagnosticNode(focusHost, d);
      }
      return;
    }
    if (d.actorId) sceneEditing?.selectActor(d.actorId);
    // This panel brings the owning tab forward every time a row is chosen, so
    // graph panels leave the request alone, unless a mode switch hands it to them.
    if (revealLocation(d, open)) claimFocusRouting(d);
    // Choosing the focused row again frames its node again.
    void focusDiagnosticNode(focusHost, d).then(() => {
      if (open && d.actorId) sceneEditing?.frameActor(d.actorId);
    });
  };

  /** A group's name: its open tab's, the asset's (`FT DataProbe Class`), or its Class and function. */
  const groupLabel = (graphId: string, assetGuid: string) => {
    if (graphId === PROJECT_FILES_GRAPH_ID) return "Project Files";
    const open = openDocuments.find((entry) => entry.id === graphId);
    // Tabs name the asset alone; a group also names its type.
    if (open) return isAssetDocumentKind(open.ref.kind) ? `${open.ref.label} ${documentKindLabel(open.ref.kind)}` : open.ref.label;
    const parsed = parseDocumentId(graphId);
    const named = parsed && isAssetDocumentKind(parsed.kind)
      ? assetRegistry?.getByPath?.(parsed.path)?.header.name
      : undefined;
    if (parsed && named && isAssetDocumentKind(parsed.kind)) return `${named} ${documentKindLabel(parsed.kind)}`;
    // A function's rows are grouped under the function's id.
    const owner = openDocuments.find((entry) => entry.ref.path === assetGuid || entry.id === assetGuid);
    if (!owner || (!owner.content && isAnimGraphDocumentKind(owner.ref.kind))) {
      // An Animation Graph Play checked that is closed, or in a restored tab not shown yet: its rule's or state's name
      // once the asset is read.
      const asset = assetRegistry?.getByPath?.(assetGuid);
      const kind = asset ? documentKindForAssetType(asset.header.type) : undefined;
      if (!asset || !kind || !isAnimGraphDocumentKind(kind)) return graphId;
      const name = animGraphDiagnosticsName(makeDocumentId({ kind, path: assetGuid }), contentOf(assetGuid), graphId);
      return name ? `${asset.header.name} › ${name}` : `${asset.header.name} ${documentKindLabel(kind)}`;
    }
    if (isAnimGraphDocumentKind(owner.ref.kind)) {
      return `${owner.ref.label} › ${animGraphDiagnosticsName(owner.id, owner.content, graphId) ?? graphId}`;
    }
    const member = serializedGraphFromDocument(owner.ref.kind, owner.content)?.members
      ?.find((entry) => entry.id === graphId);
    return `${owner.ref.label} › ${member?.name ?? graphId}`;
  };

  return (
    <PanelFrame data-testid="compiler-results">
      {diagnostics.length === 0 ? (
        <Empty>
          <EmptyTitle>No Issues</EmptyTitle>
          <EmptyDescription>Compiler diagnostics appear here.</EmptyDescription>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 pb-1">
          <WindowedList
            itemCount={rows.length}
            rowHeight={rowHeight}
          >
            {(index) => {
              const row = rows[index]!;
              if (row.kind === "header") {
                return (
                  <div
                    className="flex h-full items-center gap-2 border-b border-border px-2 text-[11px] font-medium text-muted-foreground"
                    title={row.graphId}
                  >
                    <SelectableText className="truncate text-foreground">
                      {groupLabel(row.graphId, row.assetGuid)}
                    </SelectableText>
                    <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums">
                      {row.errors > 0 ? (
                        <span className="text-destructive">
                          {row.errors} {row.errors === 1 ? "Error" : "Errors"}
                        </span>
                      ) : null}
                      {row.warnings > 0 ? (
                        <span className="text-(--warning)">
                          {row.warnings} {row.warnings === 1 ? "Warning" : "Warnings"}
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              }
              const d = row.diagnostic;
              return (
                <DiagnosticResultRow
                  severity={d.severity}
                  message={d.message}
                  code={d.code}
                  location={d.nodeId ? locationOf(d) : undefined}
                  selected={d === selected}
                  testId="compiler-result-row"
                  details={compilerResultDetails(d, locationOf(d))}
                  onSelect={() => choose(d, false)}
                  onOpen={() => choose(d, true)}
                />
              );
            }}
          </WindowedList>
        </ScrollArea>
      )}
      {selected ? <MessageDetails title="Diagnostic Details" message={compilerResultDetails(selected, locationOf(selected))} onClose={endFocus} /> : null}
    </PanelFrame>
  );
}
