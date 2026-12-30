import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type {
  DocumentRef,
  ProjectDocument,
  ProjectFolderHandle,
  ProjectMetadata,
  ProjectStorage,
} from "@haptic/core";
import {
  discardSealedJournal,
  readSealedJournalLines,
  removeJournal,
  sealJournalForRecovery,
  truncateJournal,
  type ProjectTemplateCatalogEntry,
} from "@haptic/assets";
import { resolveJournalLines, type EditSession } from "@haptic/edit";
import { flushTextDrafts } from "@haptic/editor-kit";
import { waitForSceneLoadingPaint } from "@haptic/render/scene-load-readiness";
import type { JournalBuffer } from "../lib/journal-buffer";
import { ensureEnginePluginStorage } from "../lib/engine-plugins";
import { ensureEngineExtensionStorage } from "../lib/engine-extensions";
import { ensureEngineExtensionLibrary } from "../lib/engine-extension-library";
import { ensureEnginePluginLibrary } from "../lib/engine-plugin-library";
import {
  createStepProgress,
  starterStepCount,
  templateStepCount,
  type CreateProjectOptions,
  type CreateProjectOutcome,
} from "../lib/create-project";
import type { ProjectSaveState } from "../lib/project-save-state";
import { listUnsavedAssets } from "../lib/dirty-document-prompts";
import {
  EDITOR_UTILITY_EVENTS,
  emitEditorUtilityLifecycle,
} from "../lib/editor-utility-scripts";
import type { DocumentEditingService } from "../services/document-editing-service";
import type { DocumentService } from "../services/document-service";
import type { DocumentTransitionGate } from "../services/document-transition-gate";
import type { OpenGraphChecks } from "../services/open-graph-checks";
import type { PlayContentService } from "../services/play-content-service";
import type { ProjectService } from "../services/project-service";
import type { ProjectWriteLease } from "../services/project-write-admission";
import type { SourceControlService } from "../services/source-control-service";
import { loadSelectedTemplateFiles } from "../services/template-service";
import type {
  AppRoute,
  CloneProjectRequest,
  CloseProjectResult,
  DocumentActions,
  DocumentContextValue,
  RecoveryNotice,
} from "./document-context-types";
import type { SourceControlSyncService, TransferMonitor } from "../services/source-control-sync";
import { isTestModeEnabled, PROJECT_TAKEN_MESSAGE, subscribeProjectTaken } from "@haptic/vfs";

/**
 * Opening or closing a project resets every subsystem, so this lists what
 * each one gives the lifecycle.
 */
export interface ProjectLifecycleDeps {
  // Services.
  projectService: ProjectService;
  documentService: DocumentService;
  documentTransitions: DocumentTransitionGate;
  editSessionRef: RefObject<EditSession>;
  sourceControlRef: RefObject<SourceControlService>;
  /** Stopped and settled before the folder is released. */
  sourceControlSync: SourceControlSyncService;
  journalBuffer: JournalBuffer;
  ensureDerived: () => Promise<ProjectStorage>;
  editing: DocumentEditingService;
  // Provider state.
  /** Re-derives the document context value. */
  bump: () => void;
  projectDocumentRef: RefObject<ProjectDocument | null>;
  projectSaveState: RefObject<ProjectSaveState>;
  setProjectDocument: (document: ProjectDocument | null) => void;
  setRoute: (route: AppRoute) => void;
  setRecoveryAvailable: (available: boolean) => void;
  setRecoveryDocuments: (names: string[]) => void;
  setRecoveryNotice: (notice: RecoveryNotice | null) => void;
  setDocumentOpenError: (error: string | null) => void;
  /** A Remote New Project's notice belongs to the project it opened. */
  setPublishNotice: (notice: DocumentContextValue["publishNotice"]) => void;
  // The Loading Document slot.
  sceneDocumentLoad: { ref: DocumentRef; failed: boolean; error?: unknown } | null;
  sceneDocumentLoadRef: RefObject<AbortController | null>;
  setSceneDocumentLoad: (load: { ref: DocumentRef; failed: boolean; error?: unknown } | null) => void;
  cancelSceneDocumentLoad: () => void;
  // Dock layouts.
  resetDockLayouts: () => void;
  captureAllLayouts: () => void;
  // Compile.
  setLastCompiledSignature: (signature: string | null) => void;
  playContent: PlayContentService;
  graphChecks: Pick<OpenGraphChecks, "forget">;
  // Thumbnails.
  resetThumbnails: () => void;
  // Project list.
  recordRecent: (
    handle: ProjectFolderHandle | null,
    metadata: ProjectMetadata,
    sourceControl: boolean,
  ) => Promise<void>;
  refreshProjectList: () => Promise<void>;
  setNeedsReconnect: (needsReconnect: boolean) => void;
  templatesRef: RefObject<ProjectTemplateCatalogEntry[]>;
  // External changes.
  captureMtimeSnapshot: () => Promise<void>;
  resetExternalChanges: () => void;
  /** Takes over model files that other apps saved into the project while it was closed. */
  followModelFiles: () => Promise<void>;
  // Save.
  setAutoSaveStatus: (status: DocumentContextValue["autoSaveStatus"]) => void;
  dismissSaveFailed: () => void;
  cancelDebouncedSave: () => void;
  enqueueProjectWrite: <T>(operation: () => Promise<T>) => Promise<T>;
  // Tabs.
  cancelExclusiveSceneOpen: () => void;
}

/**
 * Opening, creating, reconnecting and closing a project, and the recovery
 * offer for edits an earlier session journalled but never saved. Every
 * callback keeps its identity for the provider's lifetime.
 */
export function useProjectLifecycle({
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
  setRecoveryAvailable,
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
  resetExternalChanges,
  followModelFiles,
  setAutoSaveStatus,
  dismissSaveFailed,
  cancelDebouncedSave,
  enqueueProjectWrite,
  cancelExclusiveSceneOpen,
}: ProjectLifecycleDeps) {
  /** Recover Edits was chosen, with whether it goes ahead over documents changed since the project opened. */
  const [recoveryRequested, setRecoveryRequested] = useState<{ replaceChanged: boolean } | null>(null);

  const showInEditor = useCallback(
    async (
      document: ProjectDocument,
      layouts: Awaited<
        ReturnType<ProjectService["loadCurrentProject"]>
      >["layouts"],
    ) => {
      cancelSceneDocumentLoad();
      const sceneLoadController = new AbortController();
      sceneDocumentLoadRef.current = sceneLoadController;
      resetDockLayouts();
      editSessionRef.current.clear();
      resetThumbnails();
      try {
        await documentService.initializeFromProject(
          projectService,
          document,
          layouts,
          {
            signal: sceneLoadController.signal,
            beforeLoad: async (ref) => {
              setSceneDocumentLoad({ ref, failed: false });
              await waitForSceneLoadingPaint(sceneLoadController.signal);
            },
          },
        );
      } finally {
        if (sceneDocumentLoadRef.current === sceneLoadController) {
          sceneDocumentLoadRef.current = null;
          setSceneDocumentLoad(null);
        }
      }
      projectSaveState.current.reset(document);
      setProjectDocument(document);
      setLastCompiledSignature(null);
      playContent.clearCompileCache();
      graphChecks.forget();
      // A reload as soon as editing starts must still find this project on Homepage.
      await recordRecent(
        projectService.storagePort.getCurrentFolder(),
        document.metadata,
        (document.settings.sourceControl?.mode ?? "off") !== "off",
      );
      // Records from a session that never saved them wait for Recover or
      // Discard; this session's saves and closes only truncate what it writes.
      // Sealed before the editor shows, so its first edits are never offered.
      const derived = await ensureDerived();
      const guid = projectService.guid;
      if (guid) {
        setRecoveryNotice(null);
        try {
          await sealJournalForRecovery(derived, guid);
          const sealed = await readSealedJournalLines(derived, guid);
          const unreplayed = resolveJournalLines(sealed);
          if (unreplayed.length === 0) await discardSealedJournal(derived, guid);
          // The saved files the offer replays onto: Recover refuses to replay onto one written since.
          setRecoveryDocuments(editing.noteRecoveryBase(sealed));
          setRecoveryAvailable(unreplayed.length > 0);
        } catch (error) {
          // A journal that cannot be read must not keep the project closed. Its records are lost either way
          // (storage has no rename to set them aside), so it is removed and the user is told.
          console.error("[editor] The recovery journal could not be read; it was discarded", error);
          await removeJournal(derived, guid).catch((removal: unknown) => {
            console.error("[editor] The unreadable recovery journal could not be removed", removal);
          });
          editing.noteRecoveryBase([]);
          setRecoveryAvailable(false);
          setRecoveryNotice({ kind: "unreadable" });
        }
        // Everything written so far is sealed or gone: this session journals from the files it just opened.
        journalBuffer.resume(guid);
      }
      setRoute("editor");
      projectService.setDerivedStorage(derived);
      await refreshProjectList();
      await captureMtimeSnapshot();
      bump();
      // After the snapshot, so what it writes is known as the editor's own. The project is ready to work in meanwhile.
      void followModelFiles();
    },
    [
      bump,
      documentService,
      ensureDerived,
      journalBuffer,
      projectService,
      recordRecent,
      resetDockLayouts,
      refreshProjectList,
      captureMtimeSnapshot,
      followModelFiles,
      cancelSceneDocumentLoad,
      editing,
      playContent,
      graphChecks,
          setProjectDocument,
      editSessionRef,
      projectSaveState,
      resetThumbnails,
      sceneDocumentLoadRef,
      setLastCompiledSignature,
      setRecoveryAvailable,
      setRecoveryDocuments,
      setRecoveryNotice,
      setRoute,
      setSceneDocumentLoad,
    ],
  );

  /** A project that was stored but could not be shown gets its card at once: a new or imported one has no recent yet. */
  const enterEditor = useCallback(async (...project: Parameters<typeof showInEditor>) => {
    try {
      await showInEditor(...project);
    } catch (error) {
      await refreshProjectList().catch((refresh: unknown) => {
        console.warn("[editor] could not refresh the project list", refresh);
      });
      throw error;
    }
  }, [refreshProjectList, showInEditor]);

  /**
   * A new project (`newProject`) copies this computer's Engine Plugins library; its plugins not bundled
   * with Haptic that hold Execute Script are included only when `reviewExecuteScript` confirms them.
   */
  const attachEnginePlugins = useCallback(async (newProject?: Pick<CreateProjectOptions, "reviewExecuteScript">) => {
    const storage = newProject
      ? await (await ensureEnginePluginLibrary()).createStorageSnapshot({
        forNewProject: true,
        ...(newProject.reviewExecuteScript ? { reviewExecuteScript: newProject.reviewExecuteScript } : {}),
      })
      : await ensureEnginePluginStorage();
    projectService.setEnginePluginStorage(storage);
    projectService.setEngineExtensionStorage(newProject
      ? await (await ensureEngineExtensionLibrary()).createStorageSnapshot()
      : await ensureEngineExtensionStorage());
  }, [projectService]);

  /**
   * Runs the open or create half of a project open from the Homepage. One that
   * fails leaves no project open here, so it also gives up the project it
   * claimed (on the web, the project's one-tab session lock) instead of keeping
   * it from every other tab until this one closes.
   */
  const releaseIfOpenFails = useCallback(async <T>(open: () => Promise<T>): Promise<T> => {
    try {
      return await open();
    } catch (error) {
      await projectService.closeProject().catch((release: unknown) => {
        console.warn("[editor] Could not release a project that failed to open", release);
      });
      throw error;
    }
  }, [projectService]);

  const openProject = useCallback(async (source?: "folder" | "zip") => {
    if (!await documentTransitions.check({ kind: "replace-project" })) return;
    await attachEnginePlugins();
    try {
      const result = await releaseIfOpenFails(() => projectService.openProject(source));
      if (!result) return;
      const { document, layouts } = result;
      await enterEditor(document, layouts);
    } finally {
      setNeedsReconnect(await projectService.needsReconnect());
    }
  }, [attachEnginePlugins, enterEditor, projectService, documentTransitions, releaseIfOpenFails, setNeedsReconnect]);

  const createEmptyProject = useCallback(
    async (name: string, options?: CreateProjectOptions): Promise<CreateProjectOutcome> => {
      if (!await documentTransitions.check({ kind: "replace-project" })) return "refused";
      const progress = createStepProgress(starterStepCount(options?.kind), options?.onProgress);
      await attachEnginePlugins({ reviewExecuteScript: options?.reviewExecuteScript });
      progress.advance();
      const { document, layouts, created } =
        await releaseIfOpenFails(() => projectService.createEmptyProject(name, options, progress));
      // Finished: the create's last step. A picked folder that already held a project created nothing, so it reports none.
      if (created) progress.advance();
      options?.onPhase?.("opening");
      await enterEditor(document, layouts);
      return created ? "created" : "opened";
    },
    [attachEnginePlugins, enterEditor, projectService, documentTransitions, releaseIfOpenFails],
  );

  const createFromTemplate = useCallback(
    async (
      templateId: string,
      name: string,
      options?: CreateProjectOptions,
    ): Promise<CreateProjectOutcome> => {
      const template = templatesRef.current.find((t) => t.id === templateId);
      if (!template) {
        throw new Error(`Unknown template: ${templateId}`);
      }
      if (!await documentTransitions.check({ kind: "replace-project" })) return "refused";
      // Loaded first: the progress counts one step for each of the template's files.
      const templateFiles = await loadSelectedTemplateFiles(template.id);
      const progress = createStepProgress(templateStepCount(templateFiles.length), options?.onProgress);
      await attachEnginePlugins({ reviewExecuteScript: options?.reviewExecuteScript });
      progress.advance();
      const { document, layouts } =
        await releaseIfOpenFails(() => projectService.createFromTemplate({
          templateFiles,
          name,
          pickFolder: options?.pickFolder,
          appearance: options?.appearance,
          progress,
        }));
      progress.advance();
      options?.onPhase?.("opening");
      await enterEditor(document, layouts);
      return "created";
    },
    [attachEnginePlugins, enterEditor, projectService, documentTransitions, releaseIfOpenFails, templatesRef],
  );

  const cloneProject = useCallback(
    async (request: CloneProjectRequest, transfer: TransferMonitor, signal: AbortSignal) => {
      // The Git client loads with the first clone, never with the Homepage.
      const { cloneIntoFolder } = await import("../services/source-control-sync-port");
      const testMode = isTestModeEnabled();
      try {
        return await projectService.cloneProject({
          name: request.name,
          repositoryUrl: request.repositoryUrl,
          branch: request.branch,
          signal,
          clone: async (storage, folderId) => {
            await cloneIntoFolder({ storage, folderId, repositoryUrl: request.repositoryUrl, branch: request.branch, testMode, transfer, signal });
          },
        });
      } finally {
        await refreshProjectList();
      }
    },
    [projectService, refreshProjectList],
  );

  const openListedProject = useCallback(
    async (handle: ProjectFolderHandle) => {
      if (!await documentTransitions.check({ kind: "replace-project" })) return;
      await attachEnginePlugins();
      try {
        const { document, layouts } =
          await releaseIfOpenFails(() => projectService.openListedProject(handle));
        await enterEditor(document, layouts);
      } finally {
        setNeedsReconnect(await projectService.needsReconnect());
      }
    },
    [attachEnginePlugins, enterEditor, projectService, documentTransitions, releaseIfOpenFails, setNeedsReconnect],
  );

  const reconnectProject = useCallback(async () => {
    await attachEnginePlugins();
    try {
      const { document, layouts } =
        await projectService.reconnect();
      await enterEditor(document, layouts);
    } finally {
      setNeedsReconnect(await projectService.needsReconnect());
    }
  }, [attachEnginePlugins, enterEditor, projectService, setNeedsReconnect]);

  const releaseSessionsForProjectClose = useCallback(
    async () => documentTransitions.check({ kind: "close-project" }),
    [documentTransitions],
  );

  /** Close Project's prompt when documents, never-saved assets or project settings are unsaved. */
  const unsavedProjectWork = useCallback((): CloseProjectResult | null => {
    const dirty = documentService.getDirtyDocuments();
    const registry = projectService.registry;
    const unsavedAssets = listUnsavedAssets(projectService.unsavedAssetPaths, (path) => registry?.getByPath(path)?.header.name);
    const projectDirty = projectSaveState.current.isDirty(projectDocumentRef.current);
    return dirty.length > 0 || unsavedAssets.length > 0 || projectDirty ? { outcome: "unsaved", dirty, unsavedAssets, projectDirty } : null;
  }, [documentService, projectDocumentRef, projectSaveState, projectService]);

  /** Discard's half for new assets: they leave memory and the Content Browser; nothing on disk changes. */
  const discardUnsavedAssets = useCallback(() => {
    projectService.discardUnsavedAssets();
    bump();
  }, [bump, projectService]);

  /**
   * Another tab took this project (Open Here). Storage already refuses every
   * write; here the editor stops each writer and turns read-only, keeping
   * unsaved edits in memory. Released by the close, which writes nothing.
   */
  const takenRef = useRef<{ releaseAuthoring: () => void; writes: ProjectWriteLease } | null>(null);
  useEffect(() => subscribeProjectTaken((projectId) => {
    if (takenRef.current || projectService.storagePort.getCurrentFolder()?.id !== projectId) return;
    takenRef.current = {
      // Edits stop, and every document shows why.
      releaseAuthoring: documentService.lockAuthoring(PROJECT_TAKEN_MESSAGE),
      // Save All, auto-save, layout and camera writes, bakes, imports and plugin writes are refused with the reason.
      writes: projectService.lockAuthoringWrites(PROJECT_TAKEN_MESSAGE),
    };
    cancelDebouncedSave();
    setAutoSaveStatus(null);
    // Its journal is the other tab's crash recovery now: records not yet written are dropped.
    const guid = projectService.guid;
    if (guid) journalBuffer.abandon(guid);
    // No pull, push or commit of a project another tab is editing.
    sourceControlSync.stop();
    bump();
  }), [bump, cancelDebouncedSave, documentService, journalBuffer, projectService, setAutoSaveStatus, sourceControlSync]);

  /**
   * `clean`: the close keeps no unsaved work. It writes tabs, dock layouts and
   * panel placements, which Save would have, and returns unsaved work a
   * stopping session left behind (Simulation's Keep Changes) instead of
   * discarding it. Otherwise the close discards unsaved work.
   */
  const shutDownProject = useCallback(async (clean: boolean): Promise<CloseProjectResult> => {
    setAutoSaveStatus(null);
    if (!await documentTransitions.check({ kind: "close-project" })) return { outcome: "refused" };
    const taken = takenRef.current;
    const unsaved = clean && !taken ? unsavedProjectWork() : null;
    if (unsaved) return unsaved;
    // A taken project is read-only by design: its close writes nothing and drops what could not be saved.
    if (!taken) documentService.assertAuthoringWritable();
    // Discarded: never-saved assets end with the project (releasing the folder drops them too).
    if (!clean) projectService.discardUnsavedAssets();
    cancelSceneDocumentLoad();
    cancelExclusiveSceneOpen();
    cancelDebouncedSave();
    // A Save All or rename already admitted finishes before the journal is
    // cleared and the folder released; later queued saves find no project.
    await enqueueProjectWrite(async () => {
      cancelDebouncedSave();
      if (clean && !projectService.authoringWriteBlockedReason) {
        captureAllLayouts();
        documentService.captureEditorCameras((path) => projectService.guidForPath(path));
        // Layout is a convenience: a failed write must not keep the project open.
        await projectService.saveLayouts(documentService.buildLayouts()).catch((error: unknown) => {
          console.warn("[editor] Could not keep the layout when closing the project", error);
        });
      }
      const guid = projectService.guid;
      // A taken project's journal belongs to the tab that took it.
      if (guid && !taken) {
        const derived = await ensureDerived();
        await journalBuffer.clearAfterFlush(guid, () => truncateJournal(derived, guid));
      }
      emitEditorUtilityLifecycle(EDITOR_UTILITY_EVENTS.shutdown);
      // Inside the write queue, so a pull ahead in it finishes first. Every
      // project open starts from Home after this close, so it also guards a
      // switch: no Git operation of this project outlives its folder.
      sourceControlSync.stop();
      await sourceControlSync.settled();
      // Releasing the folder is the close's only storage call, and it writes nothing.
      if (taken) taken.writes.release();
      await projectService.closeProject();
    });
    if (taken) {
      taken.releaseAuthoring();
      takenRef.current = null;
    }
    sourceControlRef.current.dispose();
    projectService.setDerivedStorage(null);
    resetDockLayouts();
    editSessionRef.current.clear();
    documentService.ensureContentBrowserTab();
    projectSaveState.current.reset(null);
    setProjectDocument(null);
    setRecoveryAvailable(false);
    setLastCompiledSignature(null);
    playContent.clearCompileCache();
    graphChecks.forget();
    setRoute("home");
    resetExternalChanges();
    dismissSaveFailed();
    setDocumentOpenError(null);
    setPublishNotice(null);
    await refreshProjectList();
    bump();
    return { outcome: "closed" };
  }, [
    cancelDebouncedSave,
    bump,
    captureAllLayouts,
    documentService,
    enqueueProjectWrite,
    ensureDerived,
    journalBuffer,
    projectService,
    refreshProjectList,
    cancelSceneDocumentLoad,
    playContent,
    graphChecks,
    resetDockLayouts,
      setProjectDocument,
    documentTransitions,
    unsavedProjectWork,
    cancelExclusiveSceneOpen,
    editSessionRef,
    projectSaveState,
    resetExternalChanges,
    setAutoSaveStatus,
    dismissSaveFailed,
    setDocumentOpenError,
    setPublishNotice,
    setLastCompiledSignature,
    setRecoveryAvailable,
    setRoute,
    sourceControlRef,
    sourceControlSync,
  ]);

  const forceCloseProject = useCallback(
    async () => (await shutDownProject(false)).outcome === "closed",
    [shutDownProject],
  );

  // Unsaved work prompts first: a running session stops only once the user
  // chooses Save All or Discard, so Cancel leaves it running. Text still being
  // typed commits first, so the prompt lists it.
  // A taken project cannot be saved, so Close Project asks nothing and writes nothing.
  const closeProject = useCallback(
    async (): Promise<CloseProjectResult> => {
      if (takenRef.current) return shutDownProject(false);
      flushTextDrafts();
      return unsavedProjectWork() ?? shutDownProject(true);
    },
    [shutDownProject, unsavedProjectWork],
  );

  const dismissRecovery = useCallback(async () => {
    const guid = projectService.guid;
    if (guid) {
      // Edits made since the project opened are not part of the offer and stay.
      await discardSealedJournal(await ensureDerived(), guid);
    }
    // The banner belongs to the project open now; another may have opened meanwhile.
    if (projectService.guid === guid) {
      setRecoveryAvailable(false);
      setRecoveryNotice(null);
    }
  }, [ensureDerived, projectService, setRecoveryAvailable, setRecoveryNotice]);

  const keepRecovery = useCallback((options?: { replaceChanged?: boolean }) => {
    setRecoveryNotice(null);
    setRecoveryRequested({ replaceChanged: options?.replaceChanged === true });
  }, [setRecoveryNotice]);

  const dismissRecoveryNotice = useCallback(() => setRecoveryNotice(null), [setRecoveryNotice]);

  // A scene read replaces the current scene at commit. Replay only after that
  // read settles, so it cannot close the scene we have just recovered.
  useEffect(() => {
    if (!recoveryRequested || sceneDocumentLoad) return;
    setRecoveryRequested(null);
    const guid = projectService.guid;
    void editing.replayRecoveryJournal(recoveryRequested).then(
      (result) => {
        // Nothing was replayed: the prompt asks before replacing what changed since the project opened.
        if (result.outcome === "changed" && projectService.guid === guid) setRecoveryNotice({ kind: "changed", documents: result.documents });
      },
      (error: unknown) => console.error("[editor] Could not recover the unsaved edits", error),
    );
  }, [editing, projectService, recoveryRequested, sceneDocumentLoad, setRecoveryNotice]);

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "openProject"
      | "openListedProject"
      | "cloneProject"
      | "reconnectProject"
      | "closeProject"
      | "releaseSessionsForProjectClose"
      | "forceCloseProject"
      | "discardUnsavedAssets"
      | "dismissRecovery"
      | "keepRecovery"
      | "dismissRecoveryNotice"
    > => ({
      openProject,
      openListedProject,
      cloneProject,
      reconnectProject,
      closeProject,
      releaseSessionsForProjectClose,
      forceCloseProject,
      discardUnsavedAssets,
      dismissRecovery,
      keepRecovery,
      dismissRecoveryNotice,
    }),
    [
      openProject,
      openListedProject,
      cloneProject,
      reconnectProject,
      closeProject,
      releaseSessionsForProjectClose,
      forceCloseProject,
      discardUnsavedAssets,
      dismissRecovery,
      keepRecovery,
      dismissRecoveryNotice,
    ],
  );

  // The provider adds a Remote New Project's Publish after these open the project.
  const create = useMemo(
    () => ({ createEmptyProject, createFromTemplate }),
    [createEmptyProject, createFromTemplate],
  );

  return { actions, create };
}
