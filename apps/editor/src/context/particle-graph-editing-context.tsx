import { useAssetGraphDiagnostics, type ShownGraphRow } from "../lib/document-diagnostics";
import type { AssetGraphRow } from "../lib/asset-graph-rows";
import { STALL_ROW_WAIT_MS, waitUntil } from "../lib/wait-until";
import { useOptionalValidation } from "./validation-context";
import { useGlobalParameterCatalog } from "../lib/global-parameter-catalog";
import { useNodeFocus } from "../lib/use-node-focus";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { particleLibraryEmitterKey } from "@haptic/assets";
import {
  normalizeParticleGraphDocument,
  validateParticleGraphDocument,
  type ParticleGraphDiagnostic,
  type ParticleGraphDocument,
  type ParticleGraphValidationContext,
} from "@haptic/particle-graph";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "./document-context";
import { particleGraphCheckContext } from "../lib/particle-graph-checks";
import {
  MATERIAL_DOCUMENT_KINDS,
  useOpenDocumentsOfKinds,
} from "../lib/use-open-documents-of-kinds";
import { useNodeSelection } from "../lib/node-selection";

/** A preview build problem as `ParticleService` reports it (node-anchored when known). */
export interface ParticleGraphBuildDiagnostic {
  code: string;
  message: string;
  nodeId?: string;
  pinId?: string;
}

export interface ParticleGraphEditingValue {
  documentId: string;
  /** The open document, normalized. */
  document: ParticleGraphDocument;
  commit: (next: ParticleGraphDocument, mergeKey?: string) => void;
  /** The problems a compile has shown: the graph's own and those of the Preview's build. */
  diagnostics: ShownGraphRow[];
  /** The errors validation of `document` finds now, shown or not; any keeps the Preview on its last valid build. */
  errorCount: number;
  /**
   * What the Preview builds: `document` while it validates, else the last
   * valid graph this tab rendered, with the current Material; null before
   * any valid graph. Identity only changes with its position-free key
   * (compile key plus Material and Parameters, `particleLibraryEmitterKey`).
   */
  previewDocument: ParticleGraphDocument | null;
  /** Accepts a Preview build report only when `key` is the current `previewDocument`'s key. */
  reportBuildDiagnostics: (
    key: string,
    diagnostics: readonly ParticleGraphBuildDiagnostic[],
  ) => void;
  /** Every selected node; Details shows the properties they share. */
  selectedNodeIds: readonly string[];
  /** The first selected node. */
  selectedNodeId: string | null;
  setSelectedNodeIds: (nodeIds: readonly string[]) => void;
  setSelectedNodeId: (nodeId: string | null) => void;
  focusedNodeId: string | null;
  /** Changes on every `focusNode`, so the canvas frames the node again. */
  focusRequest: number;
  /** Frames a node on the canvas and shows it in Details. */
  focusNode: (nodeId: string) => void;
}

const ParticleGraphEditingContext =
  createContext<ParticleGraphEditingValue | null>(null);

/* eslint-disable react-refresh/only-export-components -- context module */
export function useParticleGraphEditing(): ParticleGraphEditingValue {
  const value = useContext(ParticleGraphEditingContext);
  if (!value) {
    throw new Error(
      "useParticleGraphEditing must be used inside ParticleGraphEditingProvider",
    );
  }
  return value;
}
/* eslint-enable react-refresh/only-export-components */

/** How long Compile waits for the Preview; what it finds later waits for the next compile. */
const PREVIEW_BUILD_WAIT_MS = 3_000;
/** The row for a build that outlasts the wait; the build's end, or an edit, clears it. */
const PREVIEW_STALLED: AssetGraphRow = {
  severity: "error", code: "material.compile.stalled",
  message: "The Preview took too long to build this Particle Graph. Simplify the Particle Graph or its Material, or reopen it.",
};

/** Validation already explains these, so the build report does not repeat them. */
function buildRows(
  report: readonly ParticleGraphBuildDiagnostic[],
  validation: readonly ParticleGraphDiagnostic[],
): ParticleGraphDiagnostic[] {
  const materialReported = validation.some(
    (row) =>
      row.code === "particle.missingMaterial" ||
      row.code === "particle.materialDomain",
  );
  return report
    .filter(
      (row) =>
        row.code !== "particle.graph_invalid" &&
        !(materialReported && row.code === "particle.missing_material"),
    )
    .map((row) => ({
      code: row.code,
      message: row.message,
      severity: "error" as const,
      ...(row.nodeId ? { nodeId: row.nodeId } : {}),
      ...(row.pinId ? { pinId: row.pinId } : {}),
    }));
}

/**
 * Selection, focus, diagnostics and the Preview's build input for one
 * Particle Graph tab. The Preview only sees a new document when the
 * position-free compile key or the Material changes, so dragging a node
 * never rebuilds it, and a graph with errors keeps showing its last valid
 * build instead of failing.
 */
export function ParticleGraphEditingProvider({
  documentId,
  children,
}: {
  documentId: string;
  children: ReactNode;
}) {
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const open = useOpenDocument(documentId);
  const content = open?.content;
  const documentPath = open?.ref.path;
  const document = useMemo(
    () => normalizeParticleGraphDocument(content ?? {}),
    [content],
  );

  const commit = useCallback(
    (next: ParticleGraphDocument, mergeKey?: string) => {
      void applyAssetDocumentChange(
        documentId,
        next as unknown as Record<string, unknown>,
        mergeKey,
      );
    },
    [applyAssetDocumentChange, documentId],
  );

  // Material domains by guid; an open Material tab's domain wins over its header.
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const validationContext = useMemo<ParticleGraphValidationContext>(() => {
    void registryEpoch; // Registry contents mutate without replacing its instance.
    if (!assetRegistry) return {};
    return particleGraphCheckContext(assetRegistry.list(), materialDocuments, documentPath);
  }, [assetRegistry, materialDocuments, registryEpoch, documentPath]);

  const globalParameters = useGlobalParameterCatalog();
  const found = useMemo(
    () => validateParticleGraphDocument(document, { ...validationContext, globalParameters }),
    [document, validationContext, globalParameters],
  );
  const errorCount = found.filter((row) => row.severity === "error").length;
  const valid = errorCount === 0;

  // Committed after render, so an edit that breaks the graph still sees the
  // graph as it was before that edit.
  const lastValidRef = useRef<ParticleGraphDocument | null>(null);
  useEffect(() => {
    if (valid) lastValidRef.current = document;
  }, [document, valid]);

  const previewSource = valid ? document : lastValidRef.current;
  const materialGuid = document.materialGuid;
  const previewCandidate = useMemo(
    () => (previewSource ? { ...previewSource, materialGuid } : null),
    [materialGuid, previewSource],
  );
  // Keying the candidate lowers it; the Preview, its compile key and the service
  // reuse that lowering because they receive this same object.
  const previewKey = useMemo(
    () =>
      previewCandidate
        ? particleLibraryEmitterKey({ kind: "graph", document: previewCandidate })
        : null,
    [previewCandidate],
  );
  const previewDocument = useMemo(
    () => previewCandidate,
    // Keyed on the position-free key: drags and renames keep the same object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewKey],
  );

  const previewKeyRef = useRef(previewKey);
  previewKeyRef.current = previewKey;
  const [report, setReport] = useState<{
    key: string;
    diagnostics: readonly ParticleGraphBuildDiagnostic[];
  } | null>(null);
  const reportBuildDiagnostics = useCallback(
    (key: string, reported: readonly ParticleGraphBuildDiagnostic[]) => {
      if (key !== previewKeyRef.current) return;
      setReport({ key, diagnostics: [...reported] });
    },
    [],
  );
  /** The build Compile stopped waiting for. */
  const [stalledKey, setStalledKey] = useState<string | null>(null);
  const buildDiagnostics = useMemo<readonly AssetGraphRow[] | null>(() => {
    // While the graph has errors the Preview keeps its last valid build, which says nothing of the graph as it is now.
    if (!valid || !report) return null;
    if (report.key === previewKey) return buildRows(report.diagnostics, found);
    return stalledKey === previewKey ? [PREVIEW_STALLED] : null;
  }, [found, previewKey, report, stalledKey, valid]);

  const { selectedNodeIds, selectedNodeId, setSelectedNodeIds, setSelectedNodeId } = useNodeSelection();
  const { focusedNodeId, focusRequest, requestFocus } = useNodeFocus();
  const focusNode = useCallback((nodeId: string) => {
    requestFocus(nodeId);
    setSelectedNodeId(nodeId);
  }, [requestFocus, setSelectedNodeId]);
  const diagnostics = useAssetGraphDiagnostics({ documentId, kind: "particle-graph", path: documentPath, rows: found, previewRows: buildDiagnostics, focusNode });

  // Compile waits for a Preview that is still building the graph as it is now: only that build finds some problems.
  const previewBuildRef = useRef<{ building: boolean; key: string | null; errors: number }>({ building: false, key: null, errors: 0 });
  previewBuildRef.current = {
    building: valid && report !== null && report.key !== previewKey,
    key: previewKey,
    errors: buildDiagnostics?.length ?? 0,
  };
  const registerPreviewBuild = useOptionalValidation()?.registerPreviewBuild;
  useEffect(() => registerPreviewBuild?.(documentId, async () => {
    if (!await waitUntil(() => !previewBuildRef.current.building, PREVIEW_BUILD_WAIT_MS)) {
      setStalledKey(previewBuildRef.current.key);
      await waitUntil(() => previewBuildRef.current.errors > 0, STALL_ROW_WAIT_MS);
    }
    return previewBuildRef.current.errors;
  }), [documentId, registerPreviewBuild]);

  const value = useMemo<ParticleGraphEditingValue>(
    () => ({
      documentId,
      document,
      commit,
      diagnostics,
      errorCount,
      previewDocument,
      reportBuildDiagnostics,
      selectedNodeIds,
      selectedNodeId,
      setSelectedNodeIds,
      setSelectedNodeId,
      focusedNodeId,
      focusRequest,
      focusNode,
    }),
    [
      commit,
      diagnostics,
      document,
      documentId,
      errorCount,
      focusNode,
      focusRequest,
      focusedNodeId,
      previewDocument,
      reportBuildDiagnostics,
      selectedNodeId,
      selectedNodeIds,
      setSelectedNodeId,
      setSelectedNodeIds,
    ],
  );

  return (
    <ParticleGraphEditingContext.Provider value={value}>
      {children}
    </ParticleGraphEditingContext.Provider>
  );
}
