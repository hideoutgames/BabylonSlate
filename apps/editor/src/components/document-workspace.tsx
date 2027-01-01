import { useOptionalPlay } from "../context/play-context";
import { DataDefinitionEditingProvider } from "../context/data-definition-editing-context";
import { InputAssetEditingProvider } from "../context/input-asset-editing-context";
import { BlackboardEditingProvider } from "../context/blackboard-editing-context";
import { SaveGameEditingProvider } from "../context/save-game-editing-context";
import { DataAssetEditingProvider } from "../context/data-asset-editing-context";
import { SceneToolsProvider } from "../context/scene-tools-context";
import { CONTENT_BROWSER_ID, isAssetDocumentKind, isChromeDocumentId, isSceneWorkspaceKind, isTransientDocumentId, isTransientDocumentKind, type SerializedScene, isAnimGraphDocumentKind } from "@haptic/core";
import type { DockviewApi } from "dockview-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useDocumentActions,
  useActiveDocumentId,
  useOpenDocument,
  useOpenDocumentTabs,
  useProjectState,
  useRegistryState,
  useSourceControl,
  useTabOrder,
} from "../context/document-context";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { useProjectSearch } from "../context/project-search-context";
import {
  SceneEditingProvider,
  useOptionalSceneEditing,
  useSceneEditing,
} from "../context/scene-editing-context";
import { NavBakeProvider } from "../context/nav-bake-context";
import { AudioReverbBakeProvider } from "../context/audio-reverb-bake-context";
import { PrefabEditingProvider, usePrefabEditing } from "../context/prefab-editing-context";
import { useOptionalValidation } from "../context/validation-context";
import { GraphEditingProvider, useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { MaterialEditingProvider } from "../context/material-editing-context";
import { ParticleGraphEditingProvider } from "../context/particle-graph-editing-context";
import { ExtensionGraphEditingProvider } from "../context/extension-graph-editing-context";
import { TypeAssetEditingProvider } from "../context/type-asset-editing-context";
import { TilesetEditingProvider } from "../context/tileset-editing-context";
import { TilemapEditingProvider } from "../context/tilemap-editing-context";
import { AnimGraphDocumentProvider } from "../context/anim-graph-document-context";
import { AnimGraphEditingProvider } from "../context/anim-graph-editing-context";
import { AnimGraphPreviewProvider } from "../context/anim-graph-preview-context";
import { BehaviourTreeDocumentProvider } from "../context/behaviour-tree-document-context";
import { BehaviourTreeEditingProvider } from "../context/behaviour-tree-editing-context";
import { SpriteAnimationEditingProvider } from "../context/sprite-animation-editing-context";
import { BlendSpaceEditingProvider } from "../context/blend-space-editing-context";
import { AnimationEditingProvider } from "../context/animation-editing-context";
import { SkeletonEditingProvider } from "../context/skeleton-editing-context";
import { TracePlaybackProvider } from "../context/trace-playback-context";
import { ModelColliderSessionProvider } from "../context/model-collider-session";
import { KEYBOARD_SCOPE_ATTRIBUTE } from "../lib/keep-keyboard-focus";
import { opensScriptMode, sceneFocusActorId } from "../lib/search-navigation";
import type { OpenDocument } from "../services/document-service";
import { navMeshAutoBakeProperties } from "../lib/nav-bake-save";
import { useEndFocusOnDeselect } from "../lib/use-end-focus-on-deselect";
import { useAuthoringDimension } from "../lib/use-authoring-dimension";
import { useDocumentFocusRequest } from "../lib/document-focus-request";
import {
  useDocumentWorkingSet,
} from "../lib/document-working-set";
import { ContentBrowserWorkspace } from "./content-browser-workspace";
import { DocumentLockBanner } from "./document-lock-banner";
import { SourceControlLockPrompt } from "./source-control-lock-prompt";
import { SourceControlSignInBanner } from "./source-control-sign-in-banner";
import { ProjectTrustBanner } from "./project-trust-banner";
import { SourceControlPublishNotice } from "./source-control-publish-notice";
import { TabRegistryState } from "./tab-registry-state";
import { UndoHistoryNotice } from "./undo-history-notice";
import { useReportedDiagnostics } from "../lib/use-reported-diagnostics";
import { WorkspaceErrorBoundary } from "./workspace-error-boundary";
import { DockviewShell } from "../shell/dockview-shell";
import {
  classDocumentShowsPrefab,
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/content-browser-helpers";
import { EditorReadOnlyContext, walkAncestry } from "@haptic/editor-kit";
import { useAuthoringLock } from "../lib/use-authoring-lock";
import { type DockviewDocumentKind } from "../shell/window-catalog";
import { parseSceneDocumentLayout, type SceneMode } from "../shell/scene-document-layout";
import type { DockviewSurface } from "../shell/dockview-surface";

// A Code tab is its code editor, with no windows; it loads CodeMirror and the TypeScript tools when first opened.
const CodeAssetEditor = lazy(() =>
  import("./code-asset-editor").then((module) => ({ default: module.CodeAssetEditor })),
);

// A Text Editor tab loads its page (and CodeMirror) when first opened, never with the Editor route.
const TextEditorWorkspace = lazy(() =>
  import("./text-editor-workspace").then((module) => ({ default: module.TextEditorWorkspace })),
);
const DocumentationWorkspace = lazy(() =>
  import("./documentation-workspace").then((module) => ({ default: module.DocumentationWorkspace })),
);

const bakesNavMeshOnSave = (doc: OpenDocument | undefined) =>
  doc?.ref.kind === "scene" && navMeshAutoBakeProperties(doc.content as SerializedScene | null).length > 0;

/** Selects the actor a project search result names; Script mode, which shows no actors, gives way to Design. */
function PendingSceneSearchFocus({ id, scenePath, scriptMode }: { id: string; scenePath: string; scriptMode: boolean }) {
  const { pendingTarget, clearPendingTarget } = useProjectSearch();
  const { selectActor } = useSceneEditing();
  const { setSceneMode } = useDocumentActions();

  useEffect(() => {
    const actorId = pendingTarget ? sceneFocusActorId(pendingTarget) : null;
    if (!pendingTarget || !actorId) return;
    if (
      pendingTarget.kind !== "scene-actor" &&
      pendingTarget.kind !== "scene-component"
    ) {
      return;
    }
    if (pendingTarget.scenePath !== scenePath) return;
    if (scriptMode) setSceneMode(id, "design");
    selectActor(actorId);
    clearPendingTarget();
  }, [clearPendingTarget, id, pendingTarget, scenePath, scriptMode, selectActor, setSceneMode]);

  return null;
}

/**
 * Shows a project search result in the script of the document at `path` once its tab is there, which may be after the
 * open Scene's unsaved changes were asked about: a Scene's or Scene Layer's in Script mode, and a variable or Event
 * Dispatcher selected (a result with a node opens at it through the focused diagnostic).
 */
function PendingScriptSearchFocus({ id, path }: { id: string; path: string }) {
  const { pendingTarget, clearPendingTarget } = useProjectSearch();
  const { setSelectedMemberId } = useGraphEditing();
  const { setSceneMode } = useDocumentActions();

  useEffect(() => {
    if (pendingTarget?.kind !== "script-member" && pendingTarget?.kind !== "graph-node") return;
    if (pendingTarget.graphPath !== path) return;
    if (opensScriptMode(pendingTarget)) setSceneMode(id, "script");
    if (pendingTarget.kind === "script-member" && !pendingTarget.nodeId) setSelectedMemberId(pendingTarget.memberId);
    clearPendingTarget();
  }, [clearPendingTarget, id, path, pendingTarget, setSceneMode, setSelectedMemberId]);

  return null;
}

/**
 * Selects the Actor (Scene, Scene Layer), component (Class, Prefab) or Class member that a diagnostic focused on
 * this document names, when it names no node: a Play preparation row that opened this document for a
 * missing asset lands on what uses it, and an error in a variable's declaration on the variable. Choosing
 * something else ends a member's focus, so its row can be chosen again.
 */
function DiagnosticSelection({ documentId, path, kind }: { documentId: string; path: string; kind: string }) {
  const validation = useOptionalValidation();
  const focus = validation?.focusDiagnostic;
  const setFocusDiagnostic = validation?.setFocusDiagnostic;
  const { setSelectedMemberId } = useGraphEditing();
  const { selectedMemberId } = useGraphSelection();
  const memberId = focus && !focus.nodeId && (focus.assetGuid === path || focus.assetGuid === documentId) ? focus.memberId : undefined;
  const sceneEditing = useOptionalSceneEditing();
  const prefabEditing = usePrefabEditing();
  const selectActor = sceneEditing?.selectActor;
  const setSelectedComponent = prefabEditing.setSelectedId;
  useEffect(() => {
    if (memberId) setSelectedMemberId(memberId);
    if (!focus || focus.nodeId || focus.graphId !== documentId) return;
    if ((kind === "scene" || kind === "scene-layer") && focus.actorId) selectActor?.(focus.actorId);
    else if ((kind === "graph" || kind === "prefab") && focus.componentId) setSelectedComponent(focus.componentId);
  }, [documentId, focus, kind, memberId, selectActor, setSelectedComponent, setSelectedMemberId]);
  const selectedMembers = useMemo(() => (selectedMemberId ? [selectedMemberId] : []), [selectedMemberId]);
  const endFocus = useCallback(() => setFocusDiagnostic?.(null), [setFocusDiagnostic]);
  useEndFocusOnDeselect(memberId, selectedMembers, endFocus);
  return null;
}

/** The active document's list takes what Play reported of it before it opened. */
function ReportedDiagnostics() {
  useReportedDiagnostics();
  return null;
}

function RegisteredDockviewShell({
  id,
  documentKind,
  initialLayout,
  actorPrefab,
  sceneMode,
  sourceControlIntegrated,
  surface,
}: {
  id: string;
  documentKind: DockviewDocumentKind;
  initialLayout: Record<string, unknown> | null;
  actorPrefab?: boolean;
  sceneMode?: SceneMode;
  sourceControlIntegrated?: boolean;
  surface?: DockviewSurface;
}) {
  const { registerDockviewApi, unregisterDockviewApi, captureLayoutForId } =
    useDocumentActions();
  // The surface the API is registered under: a Scene mode change moves it
  // from the old mode's surface to the new one's.
  const registeredSurfaceRef = useRef<DockviewSurface | null>(null);
  const onReady = useCallback(
    (api: DockviewApi) => {
      registerDockviewApi(id, api, surface);
      registeredSurfaceRef.current = surface ?? "default";
    },
    [id, registerDockviewApi, surface],
  );
  const onRelease = useCallback(() => {
    const registered = registeredSurfaceRef.current;
    registeredSurfaceRef.current = null;
    if (registered) unregisterDockviewApi(id, registered);
  }, [id, unregisterDockviewApi]);
  // The document actions keep their identity across edits and Scene mode
  // changes, so this cleanup runs only on unmount.
  useLayoutEffect(() => {
    return () => {
      captureLayoutForId(id);
      onRelease();
    };
  }, [captureLayoutForId, id, onRelease]);

  return (
    <DockviewShell
      documentKind={documentKind}
      initialLayout={initialLayout}
      actorPrefab={actorPrefab}
      sceneMode={sceneMode}
      sourceControlIntegrated={sourceControlIntegrated}
      onReady={onReady}
      onRelease={onRelease}
    />
  );
}

function DocumentShell({
  id,
  path,
  testId,
  active,
  children,
}: {
  id: string;
  path: string;
  testId: string;
  active: boolean;
  children: React.ReactNode;
}) {
  const { sourceControl } = useSourceControl();
  const authoringLock = useAuthoringLock();
  const { pluginDescriptors } = useRegistryState();
  // Navigation from outside the document (Session Report rows) moves the keyboard here.
  const shellRef = useRef<HTMLDivElement>(null);
  useDocumentFocusRequest(id, active, shellRef);
  return (
    <div
      ref={shellRef}
      className={active ? "flex min-h-0 flex-1 flex-col outline-none" : "hidden"}
      data-testid={testId}
      {...{ [KEYBOARD_SCOPE_ATTRIBUTE]: "" }}
    >
      {/* An authoring lock (Simulation, a pull) outranks source control: offer no Edit Anyway under it. */}
      {authoringLock.readOnly ? null : <DocumentLockBanner path={path} sourceControl={sourceControl} />}
      {/* A document in read-only content, or one a teammate holds the lock of until Edit Anyway, takes no edit, so its
          fields do not offer one. */}
      <EditorReadOnlyContext.Provider value={authoringLock.readOnly || isPluginDocumentReadOnly(pluginDescriptors, path) || sourceControl.isDocumentReadOnly(path)}>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {children}
          <UndoHistoryNotice documentId={id} />
        </div>
      </EditorReadOnlyContext.Provider>
    </div>
  );
}

export function SceneDocumentDocks({ id, kind = "scene", layout }: {
  id: string;
  kind?: "scene" | "scene-layer";
  layout: Record<string, unknown> | null;
}) {
  const parsed = parseSceneDocumentLayout(layout, kind);
  const scriptMode = parsed.sceneMode === "script";
  // One dock serves every mode with a Viewport and is relaid in place on a
  // mode change, so the Viewport keeps its Engine view and loaded scene. It
  // mounts with the first such mode and stays mounted, hidden, in Script mode,
  // where the Viewport's render gate stops its frames.
  const [viewportMode, setViewportMode] = useState<SceneMode | null>(scriptMode ? null : parsed.sceneMode);
  if (!scriptMode && viewportMode !== parsed.sceneMode) setViewportMode(parsed.sceneMode);
  return <>
    {viewportMode && <div className={scriptMode ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}>
      <RegisteredDockviewShell
        id={id}
        documentKind={kind}
        sceneMode={viewportMode}
        surface={viewportMode}
        initialLayout={parsed[viewportMode]}
      />
    </div>}
    {scriptMode && <RegisteredDockviewShell
      id={id}
      documentKind={kind}
      sceneMode="script"
      surface="script"
      initialLayout={parsed.script}
    />}
  </>;
}

/**
 * Scene editing state seeded from the Scene content. It subscribes to its own
 * document, so a Scene edit (or Undo) of these settings reaches the provider
 * without re-rendering the workspace's other tabs.
 */
export function SceneWorkspaceEditing({
  documentId,
  overlayWorkspace,
  children,
}: {
  documentId: string;
  overlayWorkspace: boolean;
  children: React.ReactNode;
}) {
  const doc = useOpenDocument(documentId);
  const dimension = useAuthoringDimension();
  const sceneContent =
    doc && isSceneWorkspaceKind(doc.ref.kind)
      ? (doc.content as SerializedScene | null)
      : null;
  return (
    <SceneEditingProvider
      documentId={documentId}
      documentActors={sceneContent?.actors}
      initialViewportMode={
        overlayWorkspace ? "2d" : (sceneContent?.viewportMode ?? "3d")
      }
      initialViewportShadingMode={overlayWorkspace ? "unlit" : "pbr"}
      documentViewportMode={
        overlayWorkspace ? "2d" : sceneContent?.viewportMode ?? (doc?.ref.kind === "graph" ? dimension?.viewportMode : undefined)
      }
      documentSnapEnabled={sceneContent?.settings?.grid?.snapEnabled}
      documentGridVisible={sceneContent?.settings?.grid?.showGrid}
      documentNavmeshVisible={sceneContent?.settings?.showNavmesh}
    >
      {children}
    </SceneEditingProvider>
  );
}

export function DocumentWorkspace() {
  const simulationDocumentId = useOptionalPlay()?.simulationDocumentId ?? null;
  // Tab-level state only: a content edit re-renders the Scene editing state
  // that reads it (SceneWorkspaceEditing) and the panels, not every tab.
  const tabOrder = useTabOrder();
  const activeDocumentId = useActiveDocumentId();
  const openDocuments = useOpenDocumentTabs();
  const { projectDocument } = useProjectState();
  const { assetRegistry, registryEpoch } = useRegistryState();

  const projectKey = projectDocument?.metadata.name ?? null;
  // Class ancestry for every mounted tab, kept until the registry changes.
  // Built lazily so tabs outside the working set do no registry traversal.
  const classParents = useMemo(() => {
    void registryEpoch;
    let lookup: ReturnType<typeof classParentLookup> | undefined;
    return () => (lookup ??= classParentLookup(assetRegistry?.list() ?? []));
  }, [assetRegistry, registryEpoch]);

  const visibleDocuments = openDocuments.filter((doc) => !doc.background);
  const visibleIds = new Set(visibleDocuments.map((doc) => doc.id));
  const visibleTabOrder = tabOrder.filter((id) => visibleIds.has(id));
  const resolvedActiveId =
    visibleTabOrder.length === 0
      ? null
      : activeDocumentId && visibleTabOrder.includes(activeDocumentId)
        ? activeDocumentId
        : (visibleTabOrder.find((id) => id === CONTENT_BROWSER_ID) ?? visibleTabOrder[0]);

  const workingTabIds = projectKey ? visibleTabOrder : [];
  const mountedIds = useDocumentWorkingSet(
    workingTabIds,
    projectKey ? resolvedActiveId : null,
    visibleDocuments.map((doc) => ({
      id: doc.id,
      kind: doc.ref.kind,
    })),
  );

  if (visibleTabOrder.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Open a project to begin
      </div>
    );
  }

  return (
    <AudioReverbBakeProvider>
    <div className="flex min-h-0 flex-1 flex-col">
      <ReportedDiagnostics />
      <ProjectTrustBanner />
      <SourceControlSignInBanner />
      <SourceControlLockPrompt />
      <SourceControlPublishNotice />
      {visibleTabOrder.map((id) => {
        const doc = openDocuments.find((entry) => entry.id === id);
        if (!doc) return null;
        // Restored tabs become consumers only after their asynchronous activation.
        if (isAssetDocumentKind(doc.ref.kind) && doc.content === null) return null;
        const active = id === resolvedActiveId;
        const shouldMount =
          id === simulationDocumentId || mountedIds.has(id) ||
          (!isAssetDocumentKind(doc.ref.kind) && active);

        if (isTransientDocumentKind(doc.ref.kind)) {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <div
                className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
                data-testid={`document-workspace-${doc.ref.kind}`}
              >
                <Suspense fallback={null}>
                  {doc.ref.kind === "documentation"
                    ? <DocumentationWorkspace sessionId={doc.ref.path} active={active} />
                    : <TextEditorWorkspace sessionId={doc.ref.path} active={active} />}
                </Suspense>
              </div>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "source-control") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <div
                className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
                data-testid="document-workspace-source-control"
              >
                {/* Its windows tell when another tab is in front (the Items and Diff windows stop following saves). */}
                <DocumentWorkspaceProvider documentId={id}>
                  <RegisteredDockviewShell
                    key={doc.sourceControlIntegrated ? "integrated" : "manual"}
                    id={id}
                    documentKind="source-control"
                    initialLayout={doc.layout}
                    sourceControlIntegrated={doc.sourceControlIntegrated}
                  />
                </DocumentWorkspaceProvider>
              </div>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "content-browser") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <div
                className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
                data-testid="document-workspace-content-browser"
              >
                <ContentBrowserWorkspace hidden={!active} />
              </div>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "code") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <DocumentShell id={id} path={doc.ref.path} testId="document-workspace-code" active={active}>
                  <Suspense fallback={null}>
                    <CodeAssetEditor active={active} />
                  </Suspense>
                </DocumentShell>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        const isTypeAsset =
          doc.ref.kind === "enum" ||
          doc.ref.kind === "structure" ||
          doc.ref.kind === "script-interface";

        if (doc.ref.kind === "data-definition") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <DocumentShell id={id} path={doc.ref.path} testId="document-workspace-data-definition" active={active}>
                  <DataDefinitionEditingProvider>
                    <RegisteredDockviewShell id={id} documentKind={doc.ref.kind} initialLayout={doc.layout} />
                  </DataDefinitionEditingProvider>
                </DocumentShell>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "data-tree") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <DocumentShell id={id} path={doc.ref.path} testId={`document-workspace-${doc.ref.kind}`} active={active}>
                  <DataAssetEditingProvider>
                    <RegisteredDockviewShell id={id} documentKind={doc.ref.kind} initialLayout={doc.layout} />
                  </DataAssetEditingProvider>
                </DocumentShell>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (
          doc.ref.kind === "material" ||
          doc.ref.kind === "material-function" ||
          doc.ref.kind === "material-instance"
        ) {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <MaterialEditingProvider documentId={id} active={active}>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId={`document-workspace-${doc.ref.kind}`}
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind={doc.ref.kind}
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </MaterialEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "particle-graph") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <ParticleGraphEditingProvider documentId={id}>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-particle-graph"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind={doc.ref.kind}
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </ParticleGraphEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "extension-graph") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <ExtensionGraphEditingProvider documentId={id}>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-extension-graph"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind={doc.ref.kind}
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </ExtensionGraphEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (isAnimGraphDocumentKind(doc.ref.kind)) {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <AnimGraphEditingProvider>
                  <AnimGraphDocumentProvider>
                  <AnimGraphPreviewProvider>
                  <PrefabEditingProvider initialSelectedId={null}>
                  <GraphEditingProvider>
                    <DocumentShell
                      id={id}
                      path={doc.ref.path}
                      testId="document-workspace-anim-graph"
                      active={active}
                    >
                      <RegisteredDockviewShell id={id} documentKind={doc.ref.kind} initialLayout={doc.layout} />
                    </DocumentShell>
                  </GraphEditingProvider>
                  </PrefabEditingProvider>
                  </AnimGraphPreviewProvider>
                  </AnimGraphDocumentProvider>
                </AnimGraphEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "blend-space" || doc.ref.kind === "sprite-blend-space") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <BlendSpaceEditingProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-blend-space"
                    active={active}
                  >
                    <RegisteredDockviewShell id={id} documentKind={doc.ref.kind} initialLayout={doc.layout} />
                  </DocumentShell>
                </BlendSpaceEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "behaviour-tree") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <BehaviourTreeEditingProvider>
                  <BehaviourTreeDocumentProvider>
                    <DocumentShell
                      id={id}
                      path={doc.ref.path}
                      testId="document-workspace-behaviour-tree"
                      active={active}
                    >
                      <RegisteredDockviewShell
                        id={id}
                        documentKind="behaviour-tree"
                        initialLayout={doc.layout}
                      />
                    </DocumentShell>
                  </BehaviourTreeDocumentProvider>
                </BehaviourTreeEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "sprite-animation") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <SpriteAnimationEditingProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-sprite-animation"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind="sprite-animation"
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </SpriteAnimationEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "tileset") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <TilesetEditingProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-tileset"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind="tileset"
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </TilesetEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "tilemap") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <TilemapEditingProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-tilemap"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind="tilemap"
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </TilemapEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "trace") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <TracePlaybackProvider documentId={id}>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-trace"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind="trace"
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </TracePlaybackProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "model") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <ModelColliderSessionProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId="document-workspace-model"
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind="model"
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </ModelColliderSessionProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "blackboard") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <BlackboardEditingProvider>
                  <DocumentShell id={id} path={doc.ref.path} testId="document-workspace-blackboard" active={active}>
                    <RegisteredDockviewShell id={id} documentKind="blackboard" initialLayout={doc.layout} />
                  </DocumentShell>
                </BlackboardEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "input-action" || doc.ref.kind === "input-axis") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <InputAssetEditingProvider>
                  <DocumentShell id={id} path={doc.ref.path} testId={`document-workspace-${doc.ref.kind}`} active={active}>
                    <RegisteredDockviewShell id={id} documentKind={doc.ref.kind} initialLayout={doc.layout} />
                  </DocumentShell>
                </InputAssetEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (doc.ref.kind === "save-game") {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <SaveGameEditingProvider>
                  <DocumentShell id={id} path={doc.ref.path} testId="document-workspace-save-game" active={active}>
                    <RegisteredDockviewShell id={id} documentKind="save-game" initialLayout={doc.layout} />
                  </DocumentShell>
                </SaveGameEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (
          doc.ref.kind === "sprite" ||
          doc.ref.kind === "plugin-settings" ||
          doc.ref.kind === "audio" ||
          doc.ref.kind === "audio-mixer" ||
          doc.ref.kind === "audio-channel" ||
          doc.ref.kind === "sound-attenuation" ||
          doc.ref.kind === "camera-shake" ||
          doc.ref.kind === "float-curve" ||
          doc.ref.kind === "vector-curve" ||
          doc.ref.kind === "color-curve" ||
          doc.ref.kind === "global-parameter-collection" ||
          doc.ref.kind === "global-event" ||
          doc.ref.kind === "timeline" ||
          doc.ref.kind === "timeline-clip-2d" ||
          doc.ref.kind === "timeline-clip-3d" ||
          doc.ref.kind === "particle-emitter" ||
          doc.ref.kind === "particle-system" ||
          doc.ref.kind === "water" ||
          doc.ref.kind === "render-target" ||
          doc.ref.kind === "render-target-texture" ||
          doc.ref.kind === "skeleton" ||
          doc.ref.kind === "animation" ||
          doc.ref.kind === "skybox-creator" ||
          doc.ref.kind === "texture" ||
          doc.ref.kind === "font" ||
          doc.ref.kind === "extension-asset"
        ) {
          if (!shouldMount) return null;
          const shell = (
            <DocumentShell
              id={id}
              path={doc.ref.path}
              testId={`document-workspace-${doc.ref.kind}`}
              active={active}
            >
              <RegisteredDockviewShell
                id={id}
                documentKind={doc.ref.kind}
                initialLayout={doc.layout}
              />
            </DocumentShell>
          );
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                {/* A clip asset's Timeline windows share a playhead and key selection, as a Scene's do. */}
                {doc.ref.kind === "timeline-clip-2d" || doc.ref.kind === "timeline-clip-3d"
                  ? <SceneToolsProvider>{shell}</SceneToolsProvider>
                  : doc.ref.kind === "skeleton"
                    // The bone the Inspector selects is the one the Preview highlights.
                    ? <SkeletonEditingProvider>{shell}</SkeletonEditingProvider>
                    : doc.ref.kind === "animation"
                      // The Preview, Timeline and Inspector share the playhead and the selected events.
                      ? <AnimationEditingProvider>{shell}</AnimationEditingProvider>
                      : shell}
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (isTypeAsset) {
          if (!shouldMount) return null;
          return (
            <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
              <DocumentWorkspaceProvider documentId={id}>
                <TypeAssetEditingProvider>
                  <DocumentShell
                    id={id}
                    path={doc.ref.path}
                    testId={`document-workspace-${doc.ref.kind}`}
                    active={active}
                  >
                    <RegisteredDockviewShell
                      id={id}
                      documentKind={doc.ref.kind}
                      initialLayout={doc.layout}
                    />
                  </DocumentShell>
                </TypeAssetEditingProvider>
              </DocumentWorkspaceProvider>
            </WorkspaceErrorBoundary>
          );
        }

        if (!shouldMount) return null;

        const parentOf = classParents();
        const indexed = assetRegistry?.getByPath(doc.ref.path);
        const actorPrefab =
          doc.ref.kind !== "graph" ||
          !indexed ||
          classDocumentShowsPrefab(indexed.header.parentClass, parentOf);
        const overlayPrefab =
          doc.ref.kind === "graph" &&
          walkAncestry(
            indexed
              ? classIdFromClassAsset(indexed)
              : "Actor",
            parentOf,
          ).includes("SceneLayerActor");
        const overlayWorkspace =
          doc.ref.kind === "scene-layer" || overlayPrefab;

        return (
          <WorkspaceErrorBoundary key={id} active={active} renderProfileId={`document:${id}`}>
            <DocumentWorkspaceProvider documentId={id}>
              <SceneWorkspaceEditing
                documentId={id}
                overlayWorkspace={overlayWorkspace}
              >
              <SceneToolsProvider>
              <NavBakeProvider>
              <PrefabEditingProvider>
              <GraphEditingProvider>
              {doc.ref.kind === "scene" || doc.ref.kind === "scene-layer" ? (
                <PendingSceneSearchFocus id={id} scenePath={doc.ref.path} scriptMode={parseSceneDocumentLayout(doc.layout, doc.ref.kind).sceneMode === "script"} />
              ) : null}
              <PendingScriptSearchFocus id={id} path={doc.ref.path} />
              <DiagnosticSelection documentId={id} path={doc.ref.path} kind={doc.ref.kind} />
              <DocumentShell
                id={id}
                path={doc.ref.path}
                testId={`document-workspace-${doc.ref.kind}`}
                active={active}
              >
                {doc.ref.kind === "scene" || doc.ref.kind === "scene-layer" ? <SceneDocumentDocks id={id} kind={doc.ref.kind} layout={doc.layout} /> : <RegisteredDockviewShell
                  id={id}
                  documentKind={doc.ref.kind === "prefab" ? "prefab" : "graph"}
                  initialLayout={doc.layout}
                  actorPrefab={actorPrefab}
                />}
              </DocumentShell>
              </GraphEditingProvider>
              </PrefabEditingProvider>
              </NavBakeProvider>
              </SceneToolsProvider>
            </SceneWorkspaceEditing>
            </DocumentWorkspaceProvider>
          </WorkspaceErrorBoundary>
        );
      }).map((workspace, index) => {
        const id = visibleTabOrder[index]!;
        // An asset tab behind another follows no saves; a Simulation keeps its document running there, and a Scene with
        // Auto Bake on Save bakes from its viewport at every save, so that one draws the assets as they are.
        const live = id === resolvedActiveId || id === simulationDocumentId || isChromeDocumentId(id) || isTransientDocumentId(id) ||
          bakesNavMeshOnSave(openDocuments.find((entry) => entry.id === id));
        return workspace && <TabRegistryState key={id} live={live}>{workspace}</TabRegistryState>;
      })}
    </div>
    </AudioReverbBakeProvider>
  );
}
