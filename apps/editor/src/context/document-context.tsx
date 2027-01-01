import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SceneLoadingDialog } from "../components/scene-loading-dialog";
import { DocumentOpenErrorDialog } from "../components/document-open-error-dialog";
import type {
  DocumentRef,
  ProjectDocument,
  SerializedGraph,
} from "@haptic/core";
import { CODE_ASSET_TYPE, isAssetDocumentKind, normalizeProjectSettings, remapAlwaysPackageFolders } from "@haptic/core";
import {
  appendJournalLines,
  type AssetLoadScope,
  type AssetLoadPriority,
} from "@haptic/assets";
import {
  DEFAULT_EDIT_BYTE_BUDGET,
  EditSession,
  type LinkedAssetDocumentCommand,
} from "@haptic/edit";
import { attachJournalFlushOnHide, JournalBuffer } from "../lib/journal-buffer";
import {
  createAppSettingsStore,
  createDerivedStorage,
  createStorage,
  getHostPlatform,
  isTestModeEnabled,
  ENGINE_SETTINGS_CHANGED_EVENT,
  type EngineSettings,
} from "@haptic/vfs";
import { automaticBlobSweepAllowed, scheduleAutomaticBlobSweep } from "../lib/automatic-blob-sweep";
import type { ProjectStorage } from "@haptic/core";
import type { EditorCameraSessionState } from "@haptic/render/editor-camera-state";
import {
  DocumentService,
  documentKindsRevision,
  type DocumentContent,
  type DocumentIdentityListener,
  type LayoutActivity,
} from "../services/document-service";
import { DocumentEditingService } from "../services/document-editing-service";
import { createOpenGraphChecks } from "../services/open-graph-checks";
import { createPlayContentService, GRAPH_SIGNATURE_KINDS } from "../services/play-content-service";
import { attachEditGestureBoundaries } from "../services/edit-gesture-boundaries";
import { ProjectService } from "../services/project-service";
import { listUnsavedAssets, type UnsavedAsset } from "../lib/dirty-document-prompts";
import { DocumentTransitionGate } from "../services/document-transition-gate";
import { setEncodeQueuePauseReason } from "../services/encode-queue-pause";
import {
  SourceControlService,
} from "../services/source-control-service";
import { SourceControlSyncService } from "../services/source-control-sync";
import { publishCreatedProject, type CreateProjectOptions, type CreateProjectOutcome } from "../lib/create-project";
import { documentContentIdentity } from "../lib/document-content-identity";
import { ensureEnginePluginStorage } from "../lib/engine-plugins";
import {
  classIdForGraphPath,
  graphsNeedCompile as compileSignatureIsStale,
} from "../services/script-compiler";
import { tryReparentUserClass } from "../lib/reparent-class";
import { classParentLookup } from "../lib/class-asset-lookup";
import { prefabAncestors, rehomeOrphanedOverrides } from "../lib/prefab-component-views";
import { mergePrefabComponents } from "../lib/prefab-preview";
import { ProjectSaveState } from "../lib/project-save-state";
import { lockedWriteRefusal, refusingLockedScenes } from "../lib/locked-writes";
import { afterMutatingApply } from "../lib/document-lock-apply";
import {
  AssetFormatVersionError,
} from "@haptic/assets";
import { useDebugMode } from "./app-settings-context";
import { formatSceneLoadReport } from "../lib/scene-load-report";
import { useRetainedValue } from "../lib/use-retained-value";
import type {
  CompileState,
  DocumentActions,
  DocumentContextValue,
  EditorShellState,
  ProjectState,
  RecoveryNotice,
  RegistryState,
  SaveState,
  AppRoute,
} from "./document-context-types";
import {
  ActiveDocumentStateContext,
  AppRouteContext,
  CompileStateContext,
  DockWindowTickContext,
  DocumentActionsContext,
  DocumentSubscriptionsContext,
  EditorShellStateContext,
  ProjectStateContext,
  RegistryStateContext,
  SaveStateContext,
  SourceControlStateContext,
  SourceControlSyncContext,
  ThumbnailVersionsContext,
} from "./document-context-hooks";
import { useDocumentDockLayouts } from "./use-document-dock-layouts";
import { useRefState } from "./use-ref-state";
import { useAssetThumbnails } from "./use-asset-thumbnails";
import { useCodeIdeFiles } from "./use-code-ide-files";
import { useExternalChanges } from "./use-external-changes";
import { useSourceControlSync } from "./use-source-control-sync";
import { useProjectList } from "./use-project-list";
import { useProjectSave } from "./use-project-save";
import { useDocumentTabs } from "./use-document-tabs";
import { useAssetFileOperations, type TypeMemberDeletion } from "./use-asset-file-operations";
import { useProjectLifecycle } from "./use-project-lifecycle";
import { moveRecentProjectCover } from "../lib/listed-projects";
import { moveRecentProject, ProjectFolderPresence } from "../lib/project-folder-presence";
import { ProjectFolderPresenceContext } from "./project-folder-presence-context";
import { useProjectAssetActions } from "./use-project-asset-actions";
import { useDocumentStateSlices } from "./use-document-state-slices";

export type {
  ActiveDocumentState,
  AppRoute,
  CloseProjectResult,
  CompileState,
  DocumentActions,
  EditorShellState,
  ProjectState,
  RegistryState,
  SaveState,
  SourceControlState,
} from "./document-context-types";
// Context modules intentionally export the provider plus consumer hooks.
/* eslint-disable react-refresh/only-export-components -- context module */
export {
  useActiveDocumentId,
  useActiveDocumentState,
  useAppRoute,
  useCompileState,
  useDockWindowTick,
  useDocumentActions,
  useDocumentDirty,
  useDocumentKindsRevision,
  useDocumentSceneMode,
  useEditorShellState,
  useIntegratedSync,
  useIntegratedSyncState,
  useOpenDocument,
  useOpenDocumentValue,
  useOpenDocumentTabs,
  useProjectState,
  useRegistryState,
  useSaveState,
  useSourceControl,
  useTabOrder,
  useThumbnailVersions,
} from "./document-context-hooks";
/* eslint-enable react-refresh/only-export-components */

export function DocumentProvider({ children }: { children: ReactNode }) {
  const projectStorage = useMemo(() => createStorage(), []);
  const derivedStorageRef = useRef<ProjectStorage | null>(null);
  const ensureDerived = useCallback(async () => {
    if (!derivedStorageRef.current) {
      derivedStorageRef.current = await createDerivedStorage();
    }
    return derivedStorageRef.current;
  }, []);
  const projectService = useMemo(
    () => new ProjectService(projectStorage, { derivedStorage: ensureDerived }),
    [projectStorage, ensureDerived],
  );
  useEffect(() => {
    projectService.initialize();
    return () => projectService.dispose();
  }, [projectService]);
  const settingsStore = useMemo(() => createAppSettingsStore(), []);
  const documentServiceRef = useRef(new DocumentService());
  const documentTransitions = useRef(new DocumentTransitionGate()).current;
  const registerBeforeTransition = useCallback<DocumentTransitionGate["register"]>((handler, ends) => documentTransitions.register(handler, ends), [documentTransitions]);
  const sceneDocumentLoadRef = useRef<AbortController | null>(null);
  const [sceneDocumentLoad, setSceneDocumentLoad] = useState<{ ref: DocumentRef; failed: boolean; error?: unknown } | null>(null);
  // Kept while its dialog fades out: a closed failure stays the card that was pressed, not a smaller Loading Scene one.
  const shownSceneDocumentLoad = useRetainedValue(sceneDocumentLoad, null);
  /** Why a selected tab's asset could not be read; a Scene's read failure shows in its loading dialog instead. */
  const [documentOpenError, setDocumentOpenError] = useState<string | null>(null);
  const debugMode = useDebugMode();
  useEffect(() => () => sceneDocumentLoadRef.current?.abort(), []);
  const cancelSceneDocumentLoad = useCallback(() => {
    sceneDocumentLoadRef.current?.abort();
    sceneDocumentLoadRef.current = null;
    setSceneDocumentLoad(null);
  }, []);
  const sceneLoadDismissedRef = useRef(new Set<() => void>());
  const onSceneLoadDismissed = useCallback<DocumentContextValue["onSceneLoadDismissed"]>((listener) => {
    sceneLoadDismissedRef.current.add(listener);
    return () => { sceneLoadDismissedRef.current.delete(listener); };
  }, []);
  const dismissSceneDocumentLoad = () => {
    cancelSceneDocumentLoad();
    for (const listener of sceneLoadDismissedRef.current) listener();
  };
  const sourceControlRef = useRef(new SourceControlService());
  const sourceControlSync = useRef(new SourceControlSyncService()).current;
  const editSessionRef = useRef(
    new EditSession({ maxBytes: DEFAULT_EDIT_BYTE_BUDGET }),
  );
  const [undoHistoryNotice, setUndoHistoryNotice] = useState<DocumentContextValue["undoHistoryNotice"]>(null);
  const dismissUndoHistoryNotice = useCallback(() => setUndoHistoryNotice(null), []);
  const [publishNotice, setPublishNotice] = useState<DocumentContextValue["publishNotice"]>(null);
  const dismissPublishNotice = useCallback(() => setPublishNotice(null), []);
  const noteUndoHistory = useCallback((notice: Omit<NonNullable<DocumentContextValue["undoHistoryNotice"]>, "sequence">) => {
    setUndoHistoryNotice((current) => ({ ...notice, sequence: (current?.sequence ?? 0) + 1 }));
  }, []);
  /** Set once the file operations exist, which the editing service comes before. */
  const stepTypeMemberDeleteRef = useRef<ReturnType<typeof useAssetFileOperations>["stepTypeMemberDelete"] | null>(null);

  // Actions keep their identity across edits: the state they read when they
  // run (the project document here, templates and the pending exclusive scene
  // in their hooks) lives in refs written by their setters, never during render.
  const [route, setRoute] = useState<AppRoute>("home");
  const projectDocumentRef = useRef<ProjectDocument | null>(null);
  const [projectDocument, setProjectDocument] = useRefState(projectDocumentRef);
  const projectSaveState = useRef(new ProjectSaveState());
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [recoveryDocuments, setRecoveryDocuments] = useState<string[]>([]);
  /**
   * `recoveryAvailable` for code outside render: while the recovery choice is
   * open, Save All refuses, Auto-Save waits and background Texture encodes
   * pause, so no project document is written before Recover or Discard.
   */
  const recoveryPendingRef = useRef(false);
  const resumeAfterRecoveryRef = useRef<() => void>(() => {});
  const setRecoveryPending = useCallback((available: boolean) => {
    const was = recoveryPendingRef.current;
    recoveryPendingRef.current = available;
    setRecoveryAvailable(available);
    setEncodeQueuePauseReason("recovery", available);
    if (was && !available) resumeAfterRecoveryRef.current();
  }, []);
  useEffect(() => () => setEncodeQueuePauseReason("recovery", false), []);
  const [recoveryNotice, setRecoveryNotice] = useState<RecoveryNotice | null>(null);
  /** Re-renders the provider after service state its slices read changed (edits, tabs, saves). */
  const [, setContextTick] = useState(0);
  /** Registry-adjacent changes outside the registry itself; part of `registryEpoch`. */
  const registryTickRef = useRef(0);
  const [registryTick, setRegistryTick] = useRefState(registryTickRef);
  // Both terms only rise, so the sum changes exactly when either does.
  const registryEpoch = projectService.registryGeneration + registryTick;
  // The hooks below register their effects where they are called, and React
  // runs (and cleans up) effects in that order: keep each call where it is.
  // Effects after the scene-load abort, before the authoring-lock subscription.
  const {
    thumbnailVersions,
    thumbnailsEnabled,
    resetThumbnails,
    applyThumbnailsEnabled,
    actions: thumbnailActions,
  } = useAssetThumbnails({
    projectService,
    projectDocumentRef,
    projectDocument,
    registryEpoch,
    ensureDerived,
  });
  const [lastCompiledSignature, setLastCompiledSignature] = useState<
    string | null
  >(null);
  const documentService = documentServiceRef.current;
  const readAssetChunk = useCallback(
    (path: string, chunkId: string, options?: { ownerDocumentId?: string; scope?: AssetLoadScope; signal?: AbortSignal; priority?: AssetLoadPriority }) =>
      projectService.readAssetChunk(path, chunkId, {
        scope: options?.scope ?? documentService.getAssetLoadScope(options?.ownerDocumentId ?? documentService.getState().activeDocumentId ?? ""),
        signal: options?.signal,
        priority: options?.priority,
      }),
    [documentService, projectService],
  );
  // Play / export content loaders, script compilation and its codegen cache.
  // Every input is stable, so it is built once and its functions are actions.
  const playContent = useMemo(
    () =>
      createPlayContentService({
        documents: documentService,
        project: projectService,
        readAssetChunk,
        projectDocument: () => projectDocumentRef.current,
        onGameScriptsCompiled: setLastCompiledSignature,
      }),
    [documentService, projectService, readAssetChunk],
  );
  const {
    collectGraphTypeSchemas,
    compileGameScripts,
    checkPlayContent,
    compileEditorUtilityScripts,
    collectEditorSpritePayloads,
    collectEditorWaterContent,
    collectEditorRenderTargets,
    collectEditorTilemapContent,
    collectEditorAreaEmissions,
    collectEditorTextureBytes,
    collectEditorTexturePixelSizes,
    collectEditorFontFacetypeBytes,
    collectEditorFontMsdfPair,
    collectEditorFontFaceEntries,
    collectEditorFontCssStacks,
    collectEditorModelBytes,
    collectEditorModelPayloads,
    collectPlayInputAssets,
    collectEditorAudio,
    collectEditorMaterialLibrary,
  } = playContent;

  // What every compile (Compile, Compile on Save, Play, an export) shows on the open documents' graphs.
  const graphChecks = useMemo(
    () => createOpenGraphChecks({ documents: documentService, project: projectService, projectDocument: () => projectDocumentRef.current }),
    [documentService, projectService],
  );
  const { check: checkOpenGraphs, subscribe: subscribeGraphChecks } = graphChecks;

  const bump = useCallback(() => setContextTick((v) => v + 1), []);
  const lockAuthoring = useCallback((reason: string) => documentService.lockAuthoring(reason), [documentService]);
  const getAuthoringLock = useCallback(() => documentService.getAuthoringLock(), [documentService]);
  const getSaveRefusal = useCallback(() => projectService.authoringWriteBlockedReason, [projectService]);
  const subscribeAuthoringLock = useCallback((listener: () => void) => documentService.onAuthoringLockChange(listener), [documentService]);
  const lockAuthoringWrites = useCallback<ProjectService["lockAuthoringWrites"]>(reason => projectService.lockAuthoringWrites(reason), [projectService]);
  useEffect(() => documentService.onAuthoringLockChange(bump), [bump, documentService]);
  /** Plugins, search index or Show Plugin Content changed: advance `registryEpoch`. */
  const bumpRegistry = useCallback(() => setRegistryTick((v) => v + 1), [setRegistryTick]);
  const {
    focusedLayoutIds,
    dockWindowTick,
    captureLayoutForId,
    captureAllLayouts,
    resetDockLayouts,
    moveDockLayouts,
    forgetDockLayouts,
    registerDockviewApi,
    unregisterDockviewApi,
    setSceneMode,
    activateDockPanel,
    toggleDockWindow,
    resetDockLayout,
    isDockWindowOpen,
    getOpenDockWindowCount,
    toggleLayoutFocus,
  } = useDocumentDockLayouts({ documentService, projectService, settingsStore, bump });
  useEffect(() => attachEditGestureBoundaries(() => {
    const id = documentService.getState().activeDocumentId;
    // A gesture that ended where it began dropped its Undo step: refresh Undo.
    if (id && editSessionRef.current.getStack(id).endGesture()) bump();
  }, () => {
    const id = documentService.getState().activeDocumentId;
    if (id) editSessionRef.current.getStack(id).resumeGesture();
  }), [bump, documentService]);
  // History kept from a closed tab resumes only on the content it was built
  // on; a reopen that loads anything else (external or source control
  // changes, repaired references) starts empty.
  useEffect(() => documentService.onIdentityChange((event) => {
    if (event.type !== "opened") return;
    const content = documentService.getDocument(event.id)?.content;
    if (!content) {
      editSessionRef.current.dropDocument(event.id);
      return;
    }
    editSessionRef.current.reopenDocument(event.id, () =>
      documentContentIdentity(content),
    );
  }), [documentService]);
  /** Set once `closeDocumentsForPaths` exists; reload closes tabs whose file is gone. */
  const closeDocumentsForPathsRef = useRef<(paths: Iterable<string>) => void>(() => {});
  /** Set once the edit pipeline exists; reload resyncs Class and Prefab instances. */
  const documentsReloadedRef = useRef<(ids: readonly string[]) => void>(() => {});
  /** Set once the edit pipeline exists; instances follow closed Classes and Prefabs changed on disk. */
  const filesChangedOnDiskRef = useRef<(paths: readonly string[]) => void>(() => {});
  /** The registry epoch a remount that only re-read the files reached; it needs no Integrated status of its own. */
  const rereadEpochRef = useRef<number | null>(null);
  const noteRegistryReread = useCallback(() => {
    rereadEpochRef.current = projectService.registryGeneration + registryTickRef.current;
  }, [projectService]);
  // Applied edits reach the recovery journal in short batches; every path
  // that reads, clears or abandons the journal flushes first. One buffer for
  // the provider's lifetime keeps each project's writes in order. Its flush
  // on hide is attached further down, where its effect has always run.
  /** Re-renders when a project's journaling pauses or resumes; `journalPaused` reads the buffer. */
  const [, setJournalPauseTick] = useState(0);
  const [journalBuffer] = useState(
    () =>
      new JournalBuffer(async (guid, lines) =>
        appendJournalLines(await ensureDerived(), guid, lines),
      { onPausedChange: () => setJournalPauseTick((tick) => tick + 1) }),
  );
  /**
   * A write outside Save All put `content` into the file at `path` (a NavMesh bake, an Audio clip). As after a save, it
   * is what its open tab compares with, and a tab it leaves clean has nothing to recover.
   */
  const noteFileWritten = useCallback((path: string, content: DocumentContent) => {
    const doc = documentService.getOpenDocumentsOrdered().find((entry) => entry.ref.path === path && isAssetDocumentKind(entry.ref.kind));
    if (!doc) return;
    documentService.markAllClean([{ ...doc, content }]);
    const guid = projectService.guid;
    if (guid) journalBuffer.fileWritten(guid, doc);
    bump();
  }, [bump, documentService, journalBuffer, projectService]);
  // A bake outside Save All never writes a Scene someone else has locked. Its navmesh goes into the file with the Scene as it is in the tab.
  const withSceneWrite = useCallback<ProjectService["withSceneWrite"]>(
    work => projectService.withSceneWrite(writer => work(refusingLockedScenes({
      ...writer,
      writeSceneNavmeshChunk: async (path, bytes, payload) => {
        await writer.writeSceneNavmeshChunk(path, bytes, payload);
        noteFileWritten(path, payload);
      },
    }, sourceControlRef.current))),
    [noteFileWritten, projectService],
  );
  // The project folder, reachable or missing: Auto-Save waits and one banner shows while it is gone.
  const folderBackRef = useRef<() => void>(() => {});
  const [folderPresence] = useState(() => new ProjectFolderPresence({
    probe: () => projectService.probeProjectFolder(),
    folderName: () => (projectService.guid ? projectService.storagePort.getCurrentFolder()?.name ?? null : null),
    canChooseFolder: () => projectService.canChooseProjectFolder,
    chooseFolder: async () => {
      const before = projectService.storagePort.getCurrentFolder();
      await projectService.chooseProjectFolder();
      const after = projectService.storagePort.getCurrentFolder();
      // The Homepage reopens the project from its new location.
      if (before && after && before.id !== after.id) {
        await settingsStore.update((settings) => {
          settings.recents = moveRecentProject(settings.recents, before, after);
        });
        await ensureDerived().then((derived) => moveRecentProjectCover(derived, before.id, after.id)).catch((error: unknown) => {
          console.warn("[editor] Could not move the Homepage's copy of the project picture", error);
        });
      }
    },
  }, () => folderBackRef.current()));
  /** Set once the project write queue exists; a rescan waits for a save running beside it. */
  const projectWritesSettledRef = useRef<() => Promise<void>>(async () => {});
  // Effects after the history-reopen subscription, before source control's.
  const {
    externalChangePrompt,
    captureMtimeSnapshot,
    captureMtimesAfterSave,
    runForegroundRescanRef,
    resetExternalChanges,
    applyPulledChanges,
    askAboutCodeSourceConflicts,
    followCodeSources,
    followModelFiles,
    actions: externalChangeActions,
  } = useExternalChanges({
    folderPresence,
    projectService,
    documentService,
    editSessionRef,
    projectDocumentRef,
    projectSaveState,
    setProjectDocument,
    bump,
    closeDocumentsForPathsRef,
    noteRegistryReread,
    sourceControlRef,
    journalBuffer,
    documentsReloadedRef,
    filesChangedOnDiskRef,
    projectWritesSettledRef,
    settingsStore,
  });
  // Asset writes that are not saves (a new asset, an import, a move or delete,
  // a Texture encode) advance the registry: Integrated status follows them too.
  // A remount that only re-read the files (the foreground rescan, a pull's
  // reload) marks the epoch it reached: the foreground refresh or the pull
  // reads the status itself. Any other advance, later writes included, notes.
  useEffect(() => {
    if (registryEpoch !== rereadEpochRef.current) sourceControlSync.noteSaved();
  }, [registryEpoch, sourceControlSync]);
  // `haptic.d.ts` and a missing `tsconfig.json` follow the project's Code assets, for external code editors.
  useCodeIdeFiles(projectService, registryEpoch);
  /** Every editor save ends here: the change snapshot is recaptured and Integrated status runs once the burst settles. */
  const afterEditorSave = useCallback(async () => {
    await captureMtimesAfterSave();
    sourceControlSync.noteSaved();
  }, [captureMtimesAfterSave, sourceControlSync]);
  /** A save kept a Code document whose `.ts` changed on disk unsaved: the rescan offers Reload or Keep Edits. */
  const onCodeSourceConflict = useCallback((paths: readonly string[]) => {
    void askAboutCodeSourceConflicts(paths);
  }, [askAboutCodeSourceConflicts]);
  // Effects after the own-write snapshot update, before the journal flush on hide.
  const { sourceControlState, syncInputFor, actions: sourceControlActions } = useSourceControlSync({
    sourceControlRef,
    sourceControlSync,
    projectService,
    documentService,
    settingsStore,
    projectDocument,
    bump,
    runForegroundRescanRef,
  });

  // Buffered journal records are written whenever the app is hidden.
  useEffect(() => attachJournalFlushOnHide(journalBuffer), [journalBuffer]);

  // Effects after the journal flush on hide, before the mount effect below.
  const {
    listedProjects,
    needsReconnect,
    setNeedsReconnect,
    homepageReady,
    setHomepageReady,
    templates,
    templatesRef,
    recordRecent,
    refreshProjectList,
    refreshTemplates,
    actions: projectListActions,
  } = useProjectList({ projectService, settingsStore, route, ensureDerived });

  useEffect(() => {
    documentService.ensureContentBrowserTab();
    let mounted = true;
    void Promise.allSettled([refreshProjectList(), refreshTemplates()]).then(() => {
      if (mounted) setHomepageReady(true);
    });
    void settingsStore.load().then((settings) => {
      editSessionRef.current.configure({
        maxEntries: settings.undoHistoryLength,
        maxBytes: settings.undoByteBudget,
      });
      applyThumbnailsEnabled(settings.thumbnailsEnabled !== false);
    });
    bump();
    return () => {
      mounted = false;
    };
  }, [applyThumbnailsEnabled, bump, documentService, refreshProjectList, refreshTemplates, setHomepageReady, settingsStore]);

  // Undo preferences apply to every open document's history as they change.
  useEffect(() => {
    const onSettings = (event: Event) => {
      const detail = (event as CustomEvent<Partial<EngineSettings>>).detail;
      editSessionRef.current.configure({
        maxEntries: detail?.undoHistoryLength,
        maxBytes: detail?.undoByteBudget,
      });
      bump();
    };
    window.addEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
    return () => window.removeEventListener(ENGINE_SETTINGS_CHANGED_EVENT, onSettings);
  }, [bump]);

  useEffect(
    () => projectService.onRegistryChange(bumpRegistry),
    [bumpRegistry, projectService],
  );


  const noteAssetsCreated = useCallback(() => {
    const paths = projectService.registry?.listDocumentPaths({ rootId: "project" });
    if (paths) {
      setProjectDocument((current) =>
        current
          ? { ...current, scenes: paths.scenes, graphs: paths.graphs }
          : current,
      );
    }
    bump();
  }, [bump, projectService, setProjectDocument]);

  const refreshAssetRegistry = useCallback(async () => {
    await projectService.remountRegistry();
    noteAssetsCreated();
  }, [noteAssetsCreated, projectService]);

  const subscribeDocumentIdentity = useCallback(
    (listener: DocumentIdentityListener) =>
      documentService.onIdentityChange(listener),
    [documentService],
  );

  const getOpenDocuments = useCallback(
    () => documentService.getOpenDocumentsOrdered(),
    [documentService],
  );

  /** The asset guid of an open document, which remembered editor cameras are keyed by. */
  const editorCameraGuid = useCallback((id: string) => {
    const path = documentService.getDocument(id)?.ref.path;
    return path ? projectService.guidForPath(path) : null;
  }, [documentService, projectService]);
  const rememberedEditorCamera = useCallback((id: string) => {
    const guid = editorCameraGuid(id);
    return guid ? documentService.rememberedEditorCamera(guid) : null;
  }, [documentService, editorCameraGuid]);
  const rememberEditorCamera = useCallback((id: string, pose: EditorCameraSessionState) => {
    const guid = editorCameraGuid(id);
    if (guid) documentService.rememberEditorCamera(guid, pose);
  }, [documentService, editorCameraGuid]);
  const registerEditorCameraSource = useCallback(
    (id: string, read: () => EditorCameraSessionState | null) => documentService.registerEditorCameraSource(id, read),
    [documentService],
  );
  const noteEditorCameraMoved = useCallback(() => documentService.noteLayoutActivity("changed"), [documentService]);
  const subscribeLayoutActivity = useCallback(
    (listener: (activity: LayoutActivity) => void) => documentService.onLayoutActivity(listener),
    [documentService],
  );

  useEffect(() => {
    void ensureEnginePluginStorage();
  }, []);

  // Effects after the engine plugin storage effect, before the recovery replay.
  const {
    autoSaveStatus,
    setAutoSaveStatus,
    saveFailed,
    dismissSaveFailed,
    cancelDebouncedSave,
    enqueueProjectWrite,
    scheduleDebouncedSave,
    resumeAfterRecovery,
    saveAll,
    saveProjectNow,
    writeProjectInQueue,
    resumeAfterFolderBack,
    actions: saveActions,
  } = useProjectSave({
    projectService,
    documentService,
    projectDocumentRef,
    projectSaveState,
    journalBuffer,
    ensureDerived,
    captureAllLayouts,
    captureMtimeSnapshot: afterEditorSave,
    playContent,
    graphChecks,
    setLastCompiledSignature,
    sourceControlRef,
    bump,
    recoveryPendingRef,
    externalChangePending: externalChangePrompt !== null,
    onCodeSourceConflict,
    folderPresence,
  });
  folderBackRef.current = resumeAfterFolderBack;
  projectWritesSettledRef.current = () => enqueueProjectWrite(async () => {});
  // Coming back to the window checks the folder: one `exists` call, no polling.
  useEffect(() => {
    const onFocus = () => {
      if (projectService.guid) void folderPresence.check();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [folderPresence, projectService]);
  /** Project close: the change snapshot, any reload prompt and a missing folder's banner go with it. */
  const resetProjectFileState = useCallback(() => {
    resetExternalChanges();
    folderPresence.reset();
  }, [folderPresence, resetExternalChanges]);
  resumeAfterRecoveryRef.current = resumeAfterRecovery;

  // The edit pipeline (apply*, Undo / Redo, Simulation apply, journal append
  // and recovery replay, prefab sync). Every input is stable, so it is built
  // once and the actions below delegate to it.
  const editing = useMemo(
    () =>
      new DocumentEditingService({
        documents: documentService,
        editSession: editSessionRef.current,
        project: projectService,
        sourceControl: sourceControlRef.current,
        journal: journalBuffer,
        derivedStorage: ensureDerived,
        bump,
        scheduleDebouncedSave,
        onHistoryCleared: (documentId) => noteUndoHistory({ documentId }),
        stepLinkedDocument: (direction, documentId, step) => {
          stepTypeMemberDeleteRef.current?.(direction, documentId, step as LinkedAssetDocumentCommand<TypeMemberDeletion>)
            .catch((error: unknown) => {
              noteUndoHistory({ documentId, refused: { direction, reason: error instanceof Error ? error.message : String(error) } });
            });
        },
        registryTick: () => registryTickRef.current,
        isProjectDirty: () => projectSaveState.current.isDirty(projectDocumentRef.current),
        onRecoveryResolved: () => setRecoveryPending(false),
      }),
    [bump, documentService, ensureDerived, journalBuffer, noteUndoHistory, projectService, scheduleDebouncedSave, setRecoveryPending],
  );
  useLayoutEffect(() => {
    documentsReloadedRef.current = (ids) => {
      void editing.syncAfterReload(ids)
        .catch((error) => { console.error("[editor] instance sync after a reload failed", error); });
    };
    filesChangedOnDiskRef.current = (paths) => {
      void editing.syncAfterFilesChanged(paths)
        .catch((error) => { console.error("[editor] instance sync after a change on disk failed", error); });
    };
  }, [editing]);

  // Its layout effect follows the external-change hook's.
  const {
    pendingExclusiveScene,
    finishOpenDocument,
    cancelExclusiveSceneOpen,
    actions: tabActions,
  } = useDocumentTabs({
    documentService,
    projectService,
    documentTransitions,
    editSessionRef,
    journalBuffer,
    sourceControlRef,
    ensureDerived,
    editing,
    saveAll,
    bump,
    captureLayoutForId,
    forgetDockLayouts,
    sceneDocumentLoadRef,
    setSceneDocumentLoad,
    cancelSceneDocumentLoad,
    setDocumentOpenError,
    closeDocumentsForPathsRef,
  });
  const syncAllPrefabInstances = useCallback(() => editing.syncPrefabInstances(), [editing]);
  const { actions: fileOperationActions, dropHistoryHolding, retireRewrittenHistory, stepTypeMemberDelete } = useAssetFileOperations({
    editing,
    documentService,
    projectService,
    editSessionRef,
    journalBuffer,
    sourceControlRef,
    projectDocumentRef,
    projectSaveState,
    setProjectDocument,
    bump,
    captureLayoutForId,
    moveDockLayouts,
    captureAllLayouts,
    collectGraphTypeSchemas,
    captureMtimeSnapshot: afterEditorSave,
    enqueueProjectWrite,
    cancelDebouncedSave,
    scheduleDebouncedSave,
    writeProjectInQueue,
    noteFileWritten,
    syncPrefabInstances: syncAllPrefabInstances,
    followCodeSources,
  });
  useLayoutEffect(() => {
    stepTypeMemberDeleteRef.current = stepTypeMemberDelete;
  }, [stepTypeMemberDelete]);
  // Effects after the deferred auto-save, before the open Texture Usage effect.
  const { actions: lifecycleActions, create: createLifecycle } = useProjectLifecycle({
    projectService,
    documentService,
    documentTransitions,
    editSessionRef,
    sourceControlRef,
    sourceControlSync,
    journalBuffer,
    ensureDerived,
    editing,
    bump,
    projectDocumentRef,
    projectSaveState,
    setProjectDocument,
    setRoute,
    setRecoveryAvailable: setRecoveryPending,
    setRecoveryDocuments,
    setRecoveryNotice,
    setDocumentOpenError,
    setPublishNotice,
    sceneDocumentLoad,
    sceneDocumentLoadRef,
    setSceneDocumentLoad,
    cancelSceneDocumentLoad,
    resetDockLayouts,
    captureAllLayouts,
    setLastCompiledSignature,
    playContent,
    graphChecks,
    resetThumbnails,
    recordRecent,
    refreshProjectList,
    setNeedsReconnect,
    templatesRef,
    captureMtimeSnapshot,
    resetExternalChanges: resetProjectFileState,
    followModelFiles,
    setAutoSaveStatus,
    dismissSaveFailed,
    cancelDebouncedSave,
    enqueueProjectWrite,
    cancelExclusiveSceneOpen,
  });
  // Effects after the recovery replay, before the test hooks.
  const { actions: projectAssetActions } = useProjectAssetActions({
    projectService,
    graphChecks,
    documentService,
    sourceControlRef,
    projectDocumentRef,
    ensureDerived,
    bump,
    bumpRegistry,
    scheduleDebouncedSave,
    noteFileWritten,
    closeDocumentsForPaths: tabActions.closeDocumentsForPaths,
    followReplacedFolder: externalChangeActions.followReplacedFolder,
  });

  const withProjectWrites = useCallback(<T,>(work: () => Promise<T>) => {
    cancelDebouncedSave();
    return enqueueProjectWrite(async () => {
      cancelDebouncedSave();
      return work();
    });
  }, [cancelDebouncedSave, enqueueProjectWrite]);

  const publishToNewRepository = useCallback<DocumentContextValue["publishToNewRepository"]>(async (repository) => {
    const opened = projectDocumentRef.current;
    if (!opened) throw new Error("Open a project first.");
    const publish = await import("../services/source-control-publish");
    return publish.publishToNewRepository({
      api: await publish.hostApiForOrigin(repository.origin, isTestModeEnabled()),
      repository,
      sync: sourceControlSync,
      input: syncInputFor(opened.settings.sourceControl),
      saveSettings: async (sourceControl) => {
        const live = projectDocumentRef.current ?? opened;
        const next = { ...live, settings: { ...live.settings, sourceControl } };
        setProjectDocument(next);
        await saveProjectNow(next);
      },
    });
  }, [projectDocumentRef, saveProjectNow, setProjectDocument, sourceControlSync, syncInputFor]);

  /** A Remote New Project, once it has opened: Publish, and the editor's notice when it stays Local. */
  const publishNewProject = useCallback(async (outcome: CreateProjectOutcome, options: CreateProjectOptions | undefined) => {
    const message = await publishCreatedProject(outcome, options, publishToNewRepository);
    if (message) setPublishNotice({ message });
  }, [publishToNewRepository]);

  const createEmptyProject = useCallback<DocumentActions["createEmptyProject"]>(async (name, options) => {
    await publishNewProject(await createLifecycle.createEmptyProject(name, options), options);
  }, [createLifecycle, publishNewProject]);

  const createFromTemplate = useCallback<DocumentActions["createFromTemplate"]>(async (templateId, name, options) => {
    await publishNewProject(await createLifecycle.createFromTemplate(templateId, name, options), options);
  }, [createLifecycle, publishNewProject]);

  const setSourceControlAdoption = useCallback<DocumentContextValue["setSourceControlAdoption"]>(async (adopted) => {
    const opened = projectDocumentRef.current;
    if (!opened) return;
    await sourceControlSync.setAdopted(syncInputFor(opened.settings.sourceControl), adopted);
  }, [projectDocumentRef, sourceControlSync, syncInputFor]);

  const summarizeProjectForPublish = useCallback(async () => {
    const { summarizeProject } = await import("../services/source-control-publish");
    return summarizeProject(projectService.storagePort);
  }, [projectService]);

  const updateProjectVersion = useCallback((version: string) => {
    if (documentService.getAuthoringLock().readOnly) return;
    setProjectDocument(current => current ? {
      ...current,
      metadata: { ...current.metadata, version, updatedAt: new Date().toISOString() },
    } : current);
    scheduleDebouncedSave();
  }, [documentService, scheduleDebouncedSave, setProjectDocument]);

  const updateProjectSettings = useCallback(
    (settings: Partial<ProjectDocument["settings"]>) => {
      if (documentService.getAuthoringLock().readOnly) return;
      setProjectDocument((current) => {
        if (!current) return current;
        return {
          ...current,
          settings: normalizeProjectSettings({
            ...current.settings,
            ...settings,
            textures: {
              ...current.settings.textures,
              ...settings.textures,
            },
            twoD: {
              ...current.settings.twoD,
              ...settings.twoD,
            },
            physics: {
              ...current.settings.physics,
              ...settings.physics,
            },
            playPreview: {
              ...current.settings.playPreview,
              ...settings.playPreview,
            },
            render: {
              ...current.settings.render,
              ...settings.render,
            },
            fonts: {
              ...current.settings.fonts,
              ...settings.fonts,
            },
            audio: {
              ...current.settings.audio,
              ...settings.audio,
            },
            sourceControl: {
              ...current.settings.sourceControl,
              ...settings.sourceControl,
            },
          }),
          metadata: {
            ...current.metadata,
            updatedAt: new Date().toISOString(),
          },
        };
      });
      scheduleDebouncedSave();
    },
    [documentService, scheduleDebouncedSave, setProjectDocument],
  );

  const repathProjectFolder = useCallback(
    (fromFolder: string, toFolder: string) => {
      const current = projectDocumentRef.current;
      if (!current) return;
      const folders = remapAlwaysPackageFolders(current.settings.alwaysPackageFolders, fromFolder, toFolder);
      if (folders.length === current.settings.alwaysPackageFolders.length && folders.every((folder, index) => folder === current.settings.alwaysPackageFolders[index])) return;
      setProjectDocument({
        ...current,
        settings: { ...current.settings, alwaysPackageFolders: folders },
        metadata: { ...current.metadata, updatedAt: new Date().toISOString() },
      });
      scheduleDebouncedSave();
    },
    [scheduleDebouncedSave, setProjectDocument],
  );

  const applyGraphChange = useCallback<DocumentContextValue["applyGraphChange"]>(
    (id, next) => editing.applyGraphChange(id, next),
    [editing],
  );

  // In the project write queue: a Save All between the read and the write below would have its edit written over.
  const reparentClassDocument = useCallback(
    (id: string, newParentId: string): Promise<string | null> => enqueueProjectWrite(async () => {
      const doc = documentService.getState().openDocuments.get(id);
      // A Code class's parent is its source's `extends`, edited in the code.
      if (!doc || doc.ref.kind !== "graph" || !doc.content) {
        return "Class document is not open.";
      }
      // The change goes to the file at once, which Edit Anyway never allows.
      const locked = lockedWriteRefusal(sourceControlRef.current, doc.ref.path);
      if (locked) return locked;
      if (editing.isApplyBlocked(doc.ref.path)) {
        return documentService.getAuthoringLock().reason ?? "This Class is locked.";
      }
      const classId = classIdForGraphPath(doc.ref.path);
      const assets = projectService.registry?.list() ?? [];
      const preview = tryReparentUserClass({
        classId,
        newParentId,
        assets,
      });
      if (preview.ok === false) return preview.error;
      try {
        // The parent is a file operation like a rename: it goes to disk now with
        // the saved document, while the tab's unsaved edits stay unsaved.
        const saved = await projectService.loadDocument(doc.ref.kind, doc.ref.path);
        const parentOf = classParentLookup(assets);
        const ancestorsUnder = (parentId: string | null) =>
          prefabAncestors(classId, (id) => (id === classId ? parentId : parentOf(id)), assets, documentService.getOpenDocumentsOrdered());
        const ancestors = ancestorsUnder(newParentId);
        const leftRows = new Set(mergePrefabComponents(ancestorsUnder(parentOf(classId)), []).map((row) => row.id));
        for (const row of mergePrefabComponents(ancestors, [])) leftRows.delete(row.id);
        // Overrides of rows only the old parent had become this Class's own rows, on disk and in the tab.
        const rehome = (graph: SerializedGraph): SerializedGraph => {
          if (!Array.isArray(graph.components)) return graph;
          const components = rehomeOrphanedOverrides(graph.components, ancestors);
          return components === graph.components ? graph : { ...graph, components: [...components] };
        };
        await projectService.saveDocument(doc.ref.kind, doc.ref.path, rehome(saved as SerializedGraph), { parentClass: newParentId });
        if (documentService.applyFileRewrite(id, (content) => rehome(content as SerializedGraph))) await retireRewrittenHistory(new Set([id]));
        // An earlier step holds those rows as overrides, which show nothing under the new parent.
        else dropHistoryHolding(leftRows, (documentId) => documentId === id);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      void afterMutatingApply(sourceControlRef.current, doc.ref.path);
      // The graph signature does not cover the header's parent, so Compile
      // would otherwise keep the previous parent.
      setLastCompiledSignature(null);
      bump();
      // Inherited prefab rows changed with the parent: instances of the Class and its subclasses follow.
      await editing.syncPrefabsForSources([doc.ref]);
      return null;
    }),
    [bump, documentService, dropHistoryHolding, editing, enqueueProjectWrite, projectService, retireRewrittenHistory, sourceControlRef],
  );

  const beginSimulationDocument = useCallback<DocumentContextValue["beginSimulationDocument"]>(
    (id) => editing.beginSimulationDocument(id),
    [editing],
  );

  const applySceneChange = useCallback<DocumentContextValue["applySceneChange"]>(
    (id, next, options) => editing.applySceneChange(id, next, options),
    [editing],
  );

  const applyAssetDocumentChange = useCallback<DocumentContextValue["applyAssetDocumentChange"]>(
    (id, next, mergeKey) => editing.applyAssetDocumentChange(id, next, mergeKey),
    [editing],
  );

  useEffect(() => {
    // Only a bundle that can enter Test Mode (the dev server, VITE_TEST_MODE or VITE_TEST_QUERY) keeps the hooks: the
    // build folds this condition, so production output carries no test harness chunk.
    if (!(import.meta.env.DEV || import.meta.env.VITE_TEST_MODE === "true" || import.meta.env.VITE_TEST_QUERY === "true")) return;
    if (!isTestModeEnabled()) return;
    // Test Mode only, so the hooks load on demand instead of with the app.
    let uninstall: (() => void) | undefined;
    let disposed = false;
    void import("./document-test-hooks").then(({ installEditorTestHooks }) => {
      if (disposed) return;
      uninstall = installEditorTestHooks({
        projectService,
        documentService,
        sourceControl: sourceControlRef.current,
        sourceControlSync,
        journalBuffer,
        ensureDerived,
        bump,
        cancelDebouncedSave,
        projectDocument: () => projectDocumentRef.current,
        isProjectDirty: () => projectSaveState.current.isDirty(projectDocumentRef.current),
        runForegroundRescan: () => runForegroundRescanRef.current(),
        applyGraphChange,
        applySceneChange,
        applyAssetDocumentChange,
        updateProjectSettings,
      });
    });
    return () => {
      disposed = true;
      uninstall?.();
    };
  }, [
    sourceControlSync,
    cancelDebouncedSave,
    applyGraphChange,
    reparentClassDocument,
    applySceneChange,
    applyAssetDocumentChange,
    updateProjectSettings,
    bump,
    documentService,
    ensureDerived,
    journalBuffer,
    projectService,
    runForegroundRescanRef,
  ]);

  const undoActiveDocument = useCallback(() => {
    editing.stepHistory("undo");
  }, [editing]);

  const redoActiveDocument = useCallback(() => {
    editing.stepHistory("redo");
  }, [editing]);


  // Every callback above and in each hook's action group keeps its identity
  // for the provider's lifetime (the state it reads lives in refs or
  // services), so this object is created once and action-only consumers never
  // re-render when documents change.
  const actions = useMemo<DocumentActions>(
    () => ({
      ...thumbnailActions,
      ...externalChangeActions,
      ...sourceControlActions,
      ...projectListActions,
      ...saveActions,
      ...tabActions,
      ...fileOperationActions,
      ...lifecycleActions,
      ...projectAssetActions,
      createEmptyProject,
      createFromTemplate,
      lockAuthoring,
      withProjectWrites,
      applyPulledChanges,
      publishToNewRepository,
      dismissPublishNotice,
      summarizeProjectForPublish,
      setSourceControlAdoption,
      beginSimulationDocument,
      getAuthoringLock,
      getSaveRefusal,
      subscribeAuthoringLock,
      lockAuthoringWrites,
      registerBeforeTransition,
      withSceneWrite,
      refreshAssetRegistry,
      noteAssetsCreated,
      repathProjectFolder,
      subscribeDocumentIdentity,
      rememberedEditorCamera,
      rememberEditorCamera,
      registerEditorCameraSource,
      noteEditorCameraMoved,
      subscribeLayoutActivity,
      collectEditorAreaEmissions,
      getOpenDocuments,
      applyGraphChange,
      reparentClassDocument,
      onSceneLoadDismissed,
      applySceneChange,
      applyAssetDocumentChange,
      readAssetChunk,
      updateProjectVersion,
      updateProjectSettings,
      undoActiveDocument,
      dismissUndoHistoryNotice,
      redoActiveDocument,
      registerDockviewApi,
      unregisterDockviewApi,
      captureLayoutForId,
      setSceneMode,
      activateDockPanel,
      toggleDockWindow,
      resetDockLayout,
      isDockWindowOpen,
      getOpenDockWindowCount,
      toggleLayoutFocus,
      compileGameScripts,
      checkPlayContent,
      checkOpenGraphs,
      subscribeGraphChecks,
      compileEditorUtilityScripts,
      collectEditorSpritePayloads,
      collectEditorWaterContent,
      collectEditorRenderTargets,
      collectEditorTilemapContent,
      collectEditorTextureBytes,
      collectEditorTexturePixelSizes,
      collectEditorFontFacetypeBytes,
      collectEditorFontMsdfPair,
      collectEditorFontFaceEntries,
      collectEditorFontCssStacks,
      collectEditorModelBytes,
      collectEditorModelPayloads,
      collectPlayInputAssets,
      collectEditorAudio,
      collectEditorMaterialLibrary,
    }),
    [
      thumbnailActions,
      externalChangeActions,
      sourceControlActions,
      projectListActions,
      saveActions,
      tabActions,
      fileOperationActions,
      lifecycleActions,
      projectAssetActions,
      createEmptyProject,
      createFromTemplate,
      lockAuthoring,
      withProjectWrites,
      applyPulledChanges,
      publishToNewRepository,
      dismissPublishNotice,
      summarizeProjectForPublish,
      setSourceControlAdoption,
      beginSimulationDocument,
      getAuthoringLock,
      getSaveRefusal,
      subscribeAuthoringLock,
      lockAuthoringWrites,
      registerBeforeTransition,
      withSceneWrite,
      refreshAssetRegistry,
      noteAssetsCreated,
      repathProjectFolder,
      subscribeDocumentIdentity,
      rememberedEditorCamera,
      rememberEditorCamera,
      registerEditorCameraSource,
      noteEditorCameraMoved,
      subscribeLayoutActivity,
      collectEditorAreaEmissions,
      getOpenDocuments,
      applyGraphChange,
      reparentClassDocument,
      onSceneLoadDismissed,
      applySceneChange,
      applyAssetDocumentChange,
      readAssetChunk,
      updateProjectVersion,
      updateProjectSettings,
      undoActiveDocument,
      dismissUndoHistoryNotice,
      redoActiveDocument,
      registerDockviewApi,
      unregisterDockviewApi,
      captureLayoutForId,
      setSceneMode,
      activateDockPanel,
      toggleDockWindow,
      resetDockLayout,
      isDockWindowOpen,
      getOpenDockWindowCount,
      toggleLayoutFocus,
      compileGameScripts,
      checkPlayContent,
      checkOpenGraphs,
      subscribeGraphChecks,
      compileEditorUtilityScripts,
      collectEditorSpritePayloads,
      collectEditorWaterContent,
      collectEditorRenderTargets,
      collectEditorTilemapContent,
      collectEditorTextureBytes,
      collectEditorTexturePixelSizes,
      collectEditorFontFacetypeBytes,
      collectEditorFontMsdfPair,
      collectEditorFontFaceEntries,
      collectEditorFontCssStacks,
      collectEditorModelBytes,
      collectEditorModelPayloads,
      collectPlayInputAssets,
      collectEditorAudio,
      collectEditorMaterialLibrary,
    ],
  );

  // Last: its layout effect publishes to the narrow subscriptions after every
  // other layout effect in the commit.
  const {
    documentRevisions,
    stableDirtyDocuments,
    subscriptions,
    activeDocumentState,
  } = useDocumentStateSlices({
    documentService,
    editSessionRef,
    focusedLayoutIds,
  });
  const graphSignatureRevision = documentKindsRevision(
    documentRevisions,
    GRAPH_SIGNATURE_KINDS,
  );
  // Open-graph compile fingerprint (node positions omitted), recomputed only
  // when a document it reads changes or the registry epoch advances.
  const currentGraphSignature = useMemo(() => {
    void graphSignatureRevision;
    void registryEpoch;
    return playContent.graphSignature(projectDocument?.settings.tags);
  }, [graphSignatureRevision, playContent, projectDocument?.settings.tags, registryEpoch]);

  const projectState = useMemo<ProjectState>(
    () => ({ projectDocument, projectName: projectDocument?.metadata.name ?? null }),
    [projectDocument],
  );
  const assetRegistry = projectService.registry;
  const extensionService = projectService.extensions;
  const projectGuid = projectService.guid;
  // Clean Unused Project Storage on its own, once the editor shows an opened project, where this editor is its only writer.
  useEffect(() => {
    if (route !== "editor" || !projectGuid) return;
    const webLocks = typeof navigator !== "undefined" && "locks" in navigator && navigator.locks !== undefined;
    if (!automaticBlobSweepAllowed(getHostPlatform(), projectService.storagePort.getCurrentFolder(), webLocks)) return;
    return scheduleAutomaticBlobSweep(projectService);
  }, [projectGuid, projectService, route]);
  // A project with Code assets builds the engine functions Code calls in idle time, loaded off the boot path.
  const hasCodeAssets = useMemo(() => {
    void registryEpoch;
    return route === "editor" && (assetRegistry?.list() ?? []).some((asset) => asset.header.type === CODE_ASSET_TYPE);
  }, [assetRegistry, registryEpoch, route]);
  useEffect(() => {
    if (!hasCodeAssets) return;
    import("../lib/code-api").then((module) => module.scheduleCodeNodeApiBuild()).catch(() => {
      // Not built ahead: the first Code compile or completion builds it.
    });
  }, [hasCodeAssets]);
  const pluginDescriptors = projectService.plugins;
  const pluginDiagnostics = projectService.pluginGraphDiagnostics;
  const showPluginContent = documentService.getState().showPluginContent === true;
  const searchIndex = projectService.searchIndex;
  const encodingTextures = projectService.textureEncodingGuids;
  const registryState = useMemo<RegistryState>(
    () => ({
      assetRegistry,
      registryEpoch,
      encodingTextures,
      projectGuid,
      extensionService,
      pluginDescriptors,
      pluginDiagnostics,
      showPluginContent,
      searchIndex,
    }),
    [assetRegistry, registryEpoch, encodingTextures, projectGuid, extensionService, pluginDescriptors, pluginDiagnostics, showPluginContent, searchIndex],
  );
  const projectDirty = projectSaveState.current.isDirty(projectDocument);
  const journalPaused = projectGuid !== null && journalBuffer.isPaused(projectGuid);
  const unsavedAssets = useUnsavedAssets(projectService, registryEpoch);
  const saveState = useMemo<SaveState>(
    () => ({ dirtyDocuments: stableDirtyDocuments, unsavedAssets, projectDirty, autoSaveStatus, recoveryAvailable, journalPaused }),
    [stableDirtyDocuments, unsavedAssets, projectDirty, autoSaveStatus, recoveryAvailable, journalPaused],
  );
  const graphsNeedCompile = compileSignatureIsStale(
    currentGraphSignature,
    lastCompiledSignature,
  );
  const compileState = useMemo<CompileState>(
    () => ({ graphsNeedCompile }),
    [graphsNeedCompile],
  );
  const sceneDocumentLoading = sceneDocumentLoad !== null;
  const editorShellState = useMemo<EditorShellState>(
    () => ({
      listedProjects,
      needsReconnect,
      recoveryAvailable,
      recoveryDocuments,
      recoveryNotice,
      saveFailed,
      templates,
      homepageReady,
      pendingExclusiveScene,
      sceneDocumentLoading,
      externalChangePrompt,
      undoHistoryNotice,
      publishNotice,
      thumbnailsEnabled,
    }),
    [listedProjects, needsReconnect, recoveryAvailable, recoveryDocuments, recoveryNotice, saveFailed, templates, homepageReady, pendingExclusiveScene, sceneDocumentLoading, externalChangePrompt, undoHistoryNotice, publishNotice, thumbnailsEnabled],
  );

  return (
    <ProjectFolderPresenceContext.Provider value={folderPresence}>
    <DocumentActionsContext.Provider value={actions}>
      <AppRouteContext.Provider value={route}>
        <DocumentSubscriptionsContext.Provider value={subscriptions}>
          <ProjectStateContext.Provider value={projectState}>
            <RegistryStateContext.Provider value={registryState}>
              <ActiveDocumentStateContext.Provider value={activeDocumentState}>
                <SaveStateContext.Provider value={saveState}>
                  <CompileStateContext.Provider value={compileState}>
                    <EditorShellStateContext.Provider value={editorShellState}>
                      <ThumbnailVersionsContext.Provider value={thumbnailVersions}>
                        <SourceControlStateContext.Provider value={sourceControlState}>
                          <SourceControlSyncContext.Provider value={sourceControlSync}>
                            <DockWindowTickContext.Provider value={dockWindowTick}>
                              {children}
                            </DockWindowTickContext.Provider>
                            <SceneLoadingDialog
                              open={sceneDocumentLoad !== null}
                              progress={null}
                              phase="Loading Document"
                              failed={shownSceneDocumentLoad?.failed}
                              onRetry={() => { if (sceneDocumentLoad) void finishOpenDocument(sceneDocumentLoad.ref); }}
                              onDismiss={dismissSceneDocumentLoad}
                              reason={shownSceneDocumentLoad?.error instanceof AssetFormatVersionError ? shownSceneDocumentLoad.error.message : undefined}
                              onCopyDetails={debugMode && shownSceneDocumentLoad ? () => formatSceneLoadReport({
                                surface: "Scene Document", scene: shownSceneDocumentLoad.ref.path, phase: "Loading Document",
                                progress: null, failed: shownSceneDocumentLoad.failed, elapsedMs: null, error: shownSceneDocumentLoad.error,
                              }) : undefined}
                            />
                            <DocumentOpenErrorDialog
                              error={documentOpenError}
                              onClose={() => setDocumentOpenError(null)}
                              testId="document-open-error"
                              dismissTestId="document-open-error-dismiss"
                            />
                          </SourceControlSyncContext.Provider>
                        </SourceControlStateContext.Provider>
                      </ThumbnailVersionsContext.Provider>
                    </EditorShellStateContext.Provider>
                  </CompileStateContext.Provider>
                </SaveStateContext.Provider>
              </ActiveDocumentStateContext.Provider>
            </RegistryStateContext.Provider>
          </ProjectStateContext.Provider>
        </DocumentSubscriptionsContext.Provider>
      </AppRouteContext.Provider>
    </DocumentActionsContext.Provider>
    </ProjectFolderPresenceContext.Provider>
  );
}

/**
 * The project's never-saved new assets with their current names: follows the
 * pending set (creation, Save All, delete, discard) and renames (the registry
 * epoch). Keeps its identity while neither changes what it lists.
 */
function useUnsavedAssets(projectService: ProjectService, registryEpoch: number): readonly UnsavedAsset[] {
  const [paths, setPaths] = useState<readonly string[]>(() => projectService.unsavedAssetPaths);
  useEffect(() => {
    setPaths(projectService.unsavedAssetPaths);
    return projectService.onUnsavedAssetsChange(() => setPaths(projectService.unsavedAssetPaths));
  }, [projectService]);
  const previous = useRef<readonly UnsavedAsset[]>([]);
  return useMemo(() => {
    void registryEpoch;
    const registry = projectService.registry;
    const next = listUnsavedAssets(paths, (path) => registry?.getByPath(path)?.header.name);
    const same = next.length === previous.current.length &&
      next.every((asset, index) => asset.path === previous.current[index]!.path && asset.label === previous.current[index]!.label);
    if (!same) previous.current = next;
    return previous.current;
  }, [paths, projectService, registryEpoch]);
}
