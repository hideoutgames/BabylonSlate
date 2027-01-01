import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type {
  ProjectDocument,
  ProjectStorage,
  SerializedGraph,
  SerializedScene,
  SerializedSceneLayer,
} from "@haptic/core";
import { documentId, isAssetDocumentKind } from "@haptic/core";
import { flushTextDrafts } from "@haptic/editor-kit";
import { truncateJournal } from "@haptic/assets";
import type { FileLock } from "@haptic/source-control";
import type { JournalBuffer } from "../lib/journal-buffer";
import type { ProjectFolderPresence } from "../lib/project-folder-presence";
import { editorQuiet, subscribeEditorQuiet } from "../lib/editor-quiet";
import { useAutoSaveIntervalMs } from "./app-settings-context";
import { withEditorViewportFramesHeld } from "../lib/editor-frame-hold";
import { flushAudioReverbForSave } from "../lib/audio-reverb-bake";
import {
  flushNavBakeForSave,
} from "../lib/nav-bake-save";
import { persistableDocumentContent } from "../lib/scene-layer-document";
import { saveAllSceneWriter } from "../lib/locked-writes";
import { documentsInSaveOrder } from "../lib/save-order";
import { refreshMtimeSnapshotAfterEditorSave } from "../lib/external-change";
import { storageFullError } from "../lib/storage-full";
import type { ProjectSaveState } from "../lib/project-save-state";
import {
  EDITOR_UTILITY_EVENTS,
  emitEditorUtilityLifecycle,
} from "../lib/editor-utility-scripts";
import {
  beginSaveAllProgress,
  recordSaveAllTrace,
} from "../lib/dirty-trace";
import { enqueueModelThumbnailJobs } from "../lib/model-thumbnail-queue";
import { tileThumbnailJobs } from "../lib/tile-asset-thumbnails";
import { savedThumbnailJobs } from "../lib/thumbnail-jobs";
import type { DocumentService } from "../services/document-service";
import type { PlayContentService } from "../services/play-content-service";
import type { OpenGraphChecks } from "../services/open-graph-checks";
import type { ProjectService } from "../services/project-service";
import type { SourceControlService } from "../services/source-control-service";
import type {
  DocumentActions,
  DocumentContextValue,
  SaveAllOutcome,
  SaveFailed,
  SaveFailedPurpose,
} from "./document-context-types";

export interface ProjectSaveDeps {
  projectService: ProjectService;
  documentService: DocumentService;
  projectDocumentRef: RefObject<ProjectDocument | null>;
  projectSaveState: RefObject<ProjectSaveState>;
  journalBuffer: JournalBuffer;
  ensureDerived: () => Promise<ProjectStorage>;
  captureAllLayouts: () => void;
  captureMtimeSnapshot: () => Promise<void>;
  playContent: PlayContentService;
  graphChecks: Pick<OpenGraphChecks, "show">;
  setLastCompiledSignature: (signature: string | null) => void;
  /** Someone else's lock refuses a document's write; it stays unsaved. */
  sourceControlRef: RefObject<SourceControlService>;
  /** Re-derives the document context value. */
  bump: () => void;
  /**
   * True while the recovery choice is open: nothing may write project
   * documents, since a save would move the saved base the recovered edits
   * replay onto. Save All refuses (`recovery-pending`) and Auto-Save waits
   * for `resumeAfterRecovery`.
   */
  recoveryPendingRef: RefObject<boolean>;
  /**
   * True while the external-change prompt is open: Auto-Save waits for the answer, since a save would write the
   * editor's content over the files the prompt asks about (`project.json` too, for Reload Project). The answer
   * starts a fresh interval for what is still unsaved. Save All still saves: it is the user's own call.
   */
  externalChangePending: boolean;
  /** A save left Code documents unsaved because their `.ts` changed on disk: the external-change prompt asks about them. */
  onCodeSourceConflict?: (paths: readonly string[]) => void;
  /**
   * The project folder, reachable or missing. While it is missing Auto-Save waits (no attempt, no message: the
   * banner says it), and Save All checks it first and writes nothing while it is still gone (`folder-missing`).
   */
  folderPresence: ProjectFolderPresence;
}

/** Why a new asset's file could not be written, as Save Failed lists it. */
function assetWriteErrorMessage(error: unknown): string {
  const reported = storageFullError(error) ?? error;
  return reported instanceof Error ? reported.message : String(reported);
}

/**
 * Save All, auto-save and the project write queue that orders every
 * `project.json` write. Every callback keeps its identity for the provider's
 * lifetime.
 */
export function useProjectSave({
  projectService,
  documentService,
  projectDocumentRef,
  projectSaveState,
  journalBuffer,
  ensureDerived,
  captureAllLayouts,
  captureMtimeSnapshot,
  playContent,
  graphChecks,
  setLastCompiledSignature,
  sourceControlRef,
  bump,
  recoveryPendingRef,
  externalChangePending,
  onCodeSourceConflict,
  folderPresence,
}: ProjectSaveDeps) {
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** This device's Auto-Save Interval (Engine Settings), or null while Auto-Save is off. */
  const autoSaveIntervalMs = useAutoSaveIntervalMs();
  const autoSaveIntervalRef = useRef(autoSaveIntervalMs);
  autoSaveIntervalRef.current = autoSaveIntervalMs;
  /** The Auto-Save Interval the pending auto-save was started with. */
  const armedIntervalRef = useRef(0);
  /** Drops the pending auto-save; the next edit or resume starts a new interval. */
  const cancelDebouncedSave = useCallback(() => {
    if (!saveDebounceRef.current) return;
    clearTimeout(saveDebounceRef.current);
    saveDebounceRef.current = null;
  }, []);
  const autoSavePausedRef = useRef(false);
  const externalChangePendingRef = useRef(false);
  /** An auto-save came due while a game covered the editor. */
  const autoSaveDeferredRef = useRef(false);
  /** An auto-save came due while the recovery choice was open. */
  const recoveryDeferredRef = useRef(false);
  /** Save All runs admitted and not yet settled (auto-save's included). */
  const savesInFlightRef = useRef(0);
  /** `scheduleDebouncedSave`, for the save path declared before it. */
  const scheduleDebouncedSaveRef = useRef<() => void>(() => {});
  /** Dirty documents, never-saved new assets or unsaved Project Settings. */
  const hasUnsavedWork = useCallback(() =>
    documentService.getDirtyDocuments().length > 0 ||
    projectService.unsavedAssetPaths.length > 0 ||
    projectSaveState.current.isDirty(projectDocumentRef.current),
  [documentService, projectService, projectSaveState, projectDocumentRef]);
  const projectWriteQueue = useRef<Promise<void>>(Promise.resolve());
  const enqueueProjectWrite = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const pending = projectWriteQueue.current.then(operation);
    projectWriteQueue.current = pending.then(() => {}, () => {});
    return pending;
  }, []);
  const [autoSaveStatus, setAutoSaveStatus] = useState<DocumentContextValue["autoSaveStatus"]>(null);
  const [saveFailed, setSaveFailed] = useState<SaveFailed | null>(null);
  const dismissSaveFailed = useCallback(() => setSaveFailed(null), []);

  /**
   * The one Save All path: auto-save, Save All and Play's save. A document someone else has locked is not written and stays unsaved
   * (`locked`); a Save All the user asked for (`reportLocked`) lists them in
   * the Save Failed prompt, while Auto-Save skips them quietly.
   *
   * Every run also writes the unsaved new assets: their open documents are
   * saved first (into memory, since their files are still pending), then every
   * pending file is written, so a file never gets its creation bytes over
   * newer document content. A file that cannot be written stays unsaved
   * (`assets-failed`, listed in Save Failed only for `reportLocked`).
   */
  const runSaveAll = useCallback((options: {
    reportLocked?: SaveFailedPurpose;
  } = {}): Promise<SaveAllOutcome> => {
    const unsavedCount = () => projectService.unsavedAssetPaths.length;
    // Keep the immutable authored document as the only save source. A session
    // defers new saves; an already admitted Save All retains its complete lane.
    // Refuse before queueing so a deferred save never waits behind that lane.
    const refusePendingRecovery = () => {
      if (!recoveryPendingRef.current) return false;
      const dirty = documentService.getDirtyDocuments().length + unsavedCount() + Number(projectSaveState.current.isDirty(projectDocumentRef.current));
      recordSaveAllTrace({ ok: false, reason: "recovery-pending", dirtyBefore: dirty, dirtyAfter: dirty });
      return true;
    };
    // Before anything else, and again in the queue: a keyboard shortcut or background path behind the recovery choice writes nothing.
    if (refusePendingRecovery()) return Promise.resolve("recovery-pending");
    const refuseLocked = () => {
      if (!projectService.authoringWriteBlockedReason) return false;
      const dirty = documentService.getDirtyDocuments().length + unsavedCount() + Number(projectSaveState.current.isDirty(projectDocumentRef.current));
      recordSaveAllTrace({ ok: false, reason: "authoring-locked", dirtyBefore: dirty, dirtyAfter: dirty });
      return true;
    };
    if (refuseLocked()) return Promise.resolve("authoring-locked");
    // Each await below resumes only after any editor viewport frame drawn
    // meanwhile, so the viewports hold their frames until this save settles.
    // A commit holding the project's writes is waited for first, with the
    // viewports drawing: the save then runs as soon as the commit ends.
    savesInFlightRef.current += 1;
    return enqueueProjectWrite(async () => { await projectService.whenWritesAdmitted(); return withEditorViewportFramesHeld(async (): Promise<SaveAllOutcome> => {
    if (refusePendingRecovery()) return "recovery-pending";
    if (refuseLocked()) return "authoring-locked";
    return projectService.withBaselineSave(async (admitted): Promise<SaveAllOutcome> => {
      const progress = beginSaveAllProgress();
      const document = projectDocumentRef.current;
      const guid = projectService.guid;
      const dirtyBefore = documentService.getDirtyDocuments().length + unsavedCount() + Number(projectSaveState.current.isDirty(document));
      if (!document) {
        recordSaveAllTrace({
          ok: false,
          reason: "no-document",
          dirtyBefore,
          dirtyAfter: dirtyBefore,
        });
        progress.finish();
        return "no-document";
      }
      cancelDebouncedSave();
      // Buffered journal records start writing as Save begins, so a Save that
      // fails part-way leaves them recoverable. The clear below awaits them.
      void journalBuffer.flush();
      const projectSave = projectSaveState.current.capture(document);
      // Someone else's lock, read once per path for the whole save: its file
      // is never written, bakes included, and its document stays unsaved.
      const sourceControl = sourceControlRef.current;
      const lockChecks = new Map<string, FileLock | null>();
      const lockedByOther = (path: string) => {
        if (!lockChecks.has(path)) lockChecks.set(path, sourceControl.lockedByOther(path));
        return lockChecks.get(path)!;
      };
      const writer = saveAllSceneWriter(admitted, lockedByOther);
      /** Documents this save wrote and marked clean so far. */
      let settled = 0;
      /** Code documents left unsaved because their `.ts` changed on disk meanwhile. */
      const codeConflicts: string[] = [];
      /** Documents left unsaved because their asset was renamed or moved meanwhile: where it is now. */
      const moved: Array<{ path: string; label: string }> = [];
      try {
        progress.phase("audio-reverb");
        await flushAudioReverbForSave(undefined, writer);
        progress.phase("navigation");
        await flushNavBakeForSave(writer);
        captureAllLayouts();
        const dirtyDocs = documentService.getDirtyDocuments().map((doc) => ({ ...doc }));
        const blocked = dirtyDocs.flatMap((doc) => {
          const lock = lockedByOther(doc.ref.path);
          return lock ? [{ doc, lock }] : [];
        });
        // Everything after the writes uses only what this save wrote.
        const saved = documentsInSaveOrder(
          dirtyDocs.filter((doc) => !blocked.some((entry) => entry.doc.id === doc.id)), projectService.registry?.list() ?? [],
        );
        const savedScene = saved.some((doc) => doc.ref.kind === "scene");
        const savedModels = saved.filter((doc) => doc.ref.kind === "model" || doc.ref.kind === "animation");
        progress.phase("documents");
        for (const doc of saved) {
          // A Content Browser delete or move between two saves leaves this
          // snapshot's path behind; writing it would bring the file back.
          // `markAllClean` skips the same documents, so a moved one stays dirty.
          const live = documentService.getDocument(doc.id), path = projectService.assetMovedTo(doc.ref.path);
          if (!live || live.ref.path !== doc.ref.path || path !== null) {
            // Its tab follows the asset before or after this; closed or deleted, there is nothing left to save.
            const tab = live ?? (path === null ? undefined : documentService.getDocument(documentId({ ...doc.ref, path })));
            if (path !== null && tab?.dirty) moved.push({ path, label: tab.ref.label });
            continue;
          }
          if (
            isAssetDocumentKind(doc.ref.kind) &&
            doc.ref.kind !== "trace" &&
            doc.content
          ) {
            const written = await writer.saveDocumentUnlessSourceChanged(
              doc.ref.kind,
              doc.ref.path,
              persistableDocumentContent(doc.ref.kind, doc.content) as
                | SerializedScene
                | SerializedSceneLayer
                | SerializedGraph
                | Record<string, unknown>,
            );
            // A Code document whose `.ts` changed on disk, before or during its write, stays unsaved and
            // nothing of it is written; the other documents save, and the external-change prompt decides.
            if (!written) {
              codeConflicts.push(doc.ref.path);
              continue;
            }
          }
          // Settled as soon as its file is written, so a later document's failure
          // never leaves this one dirty with journal records that a crash would
          // replay onto what was just saved. Edits made since the save began keep
          // it dirty.
          documentService.markAllClean([doc]);
          settled += 1;
          const open = documentService.getDocument(doc.id);
          if (guid && open) journalBuffer.fileWritten(guid, open);
        }
        progress.phase("new-assets");
        const { written: newAssetPaths, failed: failedAssets } = await writer.saveUnsavedAssets();
        progress.phase("compile");
        if (document.settings.compileOnSave) {
          setLastCompiledSignature(await playContent.compileOpenGraphs(document.settings.tags));
          // Their problems show now, on the nodes and in Compiler Results.
          await graphChecks.show();
        }
        // Each open viewport's editor camera is remembered with the layout, never in the asset.
        documentService.captureEditorCameras((path) => projectService.guidForPath(path));
        const layouts = documentService.buildLayouts();
        progress.phase("project");
        await writer.saveProject(document, layouts);
        documentService.markLayoutWritten(layouts);
        progress.phase("mtime");
        await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot);
        if (codeConflicts.length > 0) onCodeSourceConflict?.(codeConflicts);
        if (guid) {
          progress.phase("journal");
          const derived = await ensureDerived();
          // The journal holds document edits only; Project Settings changed
          // during the save are not in it and must not keep saved edits there.
          // Records sealed for a pending recovery stay.
          const cleared = await journalBuffer.clearAfterFlush(guid, () =>
            truncateJournal(derived, guid, () =>
              projectService.guid === guid && documentService.getDirtyDocuments().length === 0,
            ),
          );
          // Paused journaling restarts from the saved files: the journal holds no live record now, and no edit
          // is unsaved in this tick (one dropped while paused since the clear would leave its document dirty).
          if (cleared && projectService.guid === guid && documentService.getDirtyDocuments().length === 0) journalBuffer.resume(guid);
        }
        progress.phase("callbacks");
        if (savedScene) {
          emitEditorUtilityLifecycle(EDITOR_UTILITY_EVENTS.sceneSaved);
        }
        enqueueModelThumbnailJobs(
          savedModels.flatMap((doc) => {
            const guid = projectService.guidForPath(doc.ref.path);
            if (!guid || !doc.content) return [];
            return [
              {
                guid,
                path: doc.ref.path,
                payload: doc.content as Record<string, unknown>,
                type: doc.ref.kind === "animation" ? "Animation" as const : "Model" as const,
              },
            ];
          }),
        );
        // Saved Tilesets and Tilemaps draw again, and so do those showing a saved Texture or Tileset.
        const registry = projectService.registry;
        if (guid && registry) {
          // A new asset's first save writes it without a dirty document of its own.
          const savedGuids = [...new Set([...saved.map((doc) => doc.ref.path), ...newAssetPaths])]
            .flatMap((path) => projectService.guidForPath(path) ?? []);
          void tileThumbnailJobs(registry.list(), savedGuids, guid, document.settings.twoD.pixelsPerUnit)
            .then(enqueueModelThumbnailJobs)
            // A thumbnail that cannot be queued keeps the type icon.
            .catch(() => undefined);
          // Saved Materials and actor Classes draw again, and so do the nearest that show a saved asset.
          void savedThumbnailJobs(registry.list(), savedGuids, guid, document.settings.twoD.pixelsPerUnit)
            .then(enqueueModelThumbnailJobs)
            .catch(() => undefined);
        }
        projectSaveState.current.complete(projectSave);
        setAutoSaveStatus(null);
        const purpose = options.reportLocked;
        if ((blocked.length > 0 || failedAssets.length > 0 || moved.length > 0) && purpose) {
          const registry = projectService.registry;
          setSaveFailed({
            purpose,
            documents: blocked.map(({ doc, lock }) => ({ id: doc.id, path: doc.ref.path, label: doc.ref.label, holder: lock.ownerName })),
            assets: failedAssets.map(({ path, error }) => ({
              path,
              label: registry?.getByPath(path)?.header.name ?? path.split("/").at(-1) ?? path,
              error: assetWriteErrorMessage(error),
            })),
            moved,
          });
        }
        // A Code document left unsaved over its changed `.ts` is not saved either: File Changed on Disk asks about it.
        const outcome: SaveAllOutcome = failedAssets.length > 0 ? "assets-failed" : blocked.length > 0 ? "locked"
          : codeConflicts.length > 0 ? "source-changed" : moved.length > 0 ? "moved" : "saved";
        // No further edit need come for Auto-Save to write them where they are now.
        if (moved.length > 0) scheduleDebouncedSaveRef.current();
        flushSync(() => {
          bump();
        });
        recordSaveAllTrace({
          ok: outcome === "saved",
          reason: outcome,
          dirtyBefore,
          dirtyAfter: documentService.getDirtyDocuments().length + unsavedCount() + Number(projectSaveState.current.isDirty(projectDocumentRef.current)),
        });
        return outcome;
      } catch (error) {
        if (settled > 0) {
          // What was saved is the editor's own write, not an external change; the journal keeps the rest until it saves.
          await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot).catch(() => undefined);
          flushSync(() => {
            bump();
          });
        }
        recordSaveAllTrace({
          ok: false,
          reason: "error",
          dirtyBefore,
          dirtyAfter: documentService.getDirtyDocuments().length + unsavedCount() + Number(projectSaveState.current.isDirty(projectDocumentRef.current)),
          error: error instanceof Error ? error.message : String(error),
        });
        throw storageFullError(error) ?? error;
      } finally {
        progress.finish();
      }
    });
    }); }).finally(() => {
      savesInFlightRef.current -= 1;
      // New assets whose files could not be written (or that a flush notice
      // ignored while this save ran) wait for the next auto-save.
      if (savesInFlightRef.current === 0 && projectService.unsavedAssetPaths.length > 0) scheduleDebouncedSaveRef.current();
    });
  }, [
    cancelDebouncedSave,
    enqueueProjectWrite,
    bump,
    captureAllLayouts,
    captureMtimeSnapshot,
    documentService,
    ensureDerived,
    journalBuffer,
    playContent,
    graphChecks,
    projectService,
    projectDocumentRef,
    projectSaveState,
    recoveryPendingRef,
    setLastCompiledSignature,
    sourceControlRef,
    onCodeSourceConflict,
  ]);
  /**
   * Auto-save: the same Save All, new assets included. A refusal or a failed
   * write shows a status message, never a prompt, and documents someone else
   * has locked are skipped quietly.
   */
  const saveProject = useCallback(() => runSaveAll(), [runSaveAll]);
  /** Save All the user asked for: documents someone else has locked are listed in Save Failed. */
  const saveAll = useCallback(async (purpose: SaveFailedPurpose = "save"): Promise<SaveAllOutcome> => {
    // Text still being typed (focus in an Inspector field or a Text Editor tab, as with Ctrl/Cmd+S)
    // commits first: the edits apply synchronously, before the queued save reads any content.
    // Auto-save does not, so it never commits text mid-typing.
    flushTextDrafts();
    // A missing folder is checked once more; still gone, nothing is written and the banner already says why.
    if (folderPresence.missing && !(await folderPresence.check())) return "folder-missing";
    try {
      return await runSaveAll({ reportLocked: purpose });
    } catch (error) {
      // The folder went away under the save: the banner reports it, once, instead of an error per save.
      if (await folderPresence.noteFailure(error)) return "folder-missing";
      throw error;
    }
  }, [folderPresence, runSaveAll]);

  /** One auto-save now: the status bar shows it saving, then saved or why not. */
  const runAutoSave = useCallback(() => {
    const guid = projectService.guid;
    setAutoSaveStatus({ state: "saving" });
    void saveProject().then(
      (outcome) => {
        if (projectService.guid !== guid) return;
        // Documents someone else has locked stay unsaved without a word: Save All names them.
        // New assets that could not be written stay unsaved; the next auto-save tries them again.
        // A Code document whose `.ts` changed on disk stays unsaved too: its prompt is open and says so. One whose asset
        // was renamed or moved meanwhile waits for the next auto-save.
        setAutoSaveStatus(outcome === "source-changed" || outcome === "moved" ? null : outcome === "saved" || outcome === "locked"
          ? { state: "saved" }
          : outcome === "assets-failed"
            ? { state: "error", message: "Auto-Save could not write every new asset. Use Save All to see which." }
            : { state: "error", message: "Auto-Save Paused. Use Save All to review the pending changes." });
      },
      async (error: unknown) => {
        if (projectService.guid !== guid) return;
        // A missing folder pauses Auto-Save behind its banner, with no message per failed save.
        const missing = await folderPresence.noteFailure(error);
        if (projectService.guid !== guid) return;
        setAutoSaveStatus(missing ? null : {
          state: "error",
          message: `Auto-Save Failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      },
    );
  }, [folderPresence, projectService, saveProject]);

  const scheduleDebouncedSave = useCallback(() => {
    // Auto-Save off: nothing saves on its own, and an interval already waiting
    // is dropped (turning it off in Engine Settings lands here). Turning it on
    // again lands here too and starts a new interval.
    const autoSaveOff = () => autoSaveIntervalRef.current === null;
    const interval = autoSaveIntervalRef.current;
    if (interval === null) {
      cancelDebouncedSave();
      return;
    }
    if (autoSavePausedRef.current || externalChangePendingRef.current || folderPresence.missing) return;
    // Later edits keep the running interval; a changed Auto-Save Interval
    // (which lands here too) starts a new one.
    if (saveDebounceRef.current) {
      if (armedIntervalRef.current === interval) return;
      cancelDebouncedSave();
    }
    armedIntervalRef.current = interval;
    saveDebounceRef.current = setTimeout(() => {
      saveDebounceRef.current = null;
      // Turned off meanwhile, before its change reached this hook.
      if (autoSaveOff()) return;
      // A game covers the editor: the save waits for it, then a fresh interval.
      if (editorQuiet()) {
        autoSaveDeferredRef.current = true;
        return;
      }
      // The recovery choice is open: the save waits for Recover or Discard, then a fresh interval.
      if (recoveryPendingRef.current) {
        recoveryDeferredRef.current = true;
        return;
      }
      // A save is still writing: this one waits a fresh interval instead of queueing behind it.
      if (savesInFlightRef.current > 0) {
        scheduleDebouncedSaveRef.current();
        return;
      }
      // The folder went missing while the interval ran: the save waits for it to come back.
      if (folderPresence.missing) return;
      runAutoSave();
    }, interval);
  }, [cancelDebouncedSave, folderPresence, recoveryPendingRef, runAutoSave]);
  scheduleDebouncedSaveRef.current = scheduleDebouncedSave;

  /**
   * The missing folder is back: the work that waited saves now, as an auto-save would have (unless Auto-Save is
   * off, which leaves it to Save All), and the interval starts afresh after it.
   */
  const resumeAfterFolderBack = useCallback(() => {
    if (!projectService.guid || autoSaveIntervalRef.current === null || autoSavePausedRef.current || externalChangePendingRef.current || !hasUnsavedWork()) return;
    cancelDebouncedSave();
    if (editorQuiet() || recoveryPendingRef.current || savesInFlightRef.current > 0) {
      scheduleDebouncedSave();
      return;
    }
    runAutoSave();
  }, [cancelDebouncedSave, hasUnsavedWork, projectService, recoveryPendingRef, runAutoSave, scheduleDebouncedSave]);

  // An Auto-Save change in Engine Settings applies to the open project at once:
  // off drops the waiting interval, and on or a new interval starts one while
  // anything is unsaved. Nothing starts with no project open.
  useEffect(() => {
    if (autoSaveIntervalMs === null) cancelDebouncedSave();
    else if (projectService.guid && hasUnsavedWork()) scheduleDebouncedSave();
  }, [autoSaveIntervalMs, cancelDebouncedSave, hasUnsavedWork, projectService, scheduleDebouncedSave]);

  // A new asset held unsaved starts the interval as an edit does. Notices
  // during a save (its own flush) are left to the save's end.
  useEffect(() => projectService.onUnsavedAssetsChange(() => {
    if (savesInFlightRef.current === 0 && projectService.unsavedAssetPaths.length > 0) scheduleDebouncedSave();
  }), [projectService, scheduleDebouncedSave]);

  /** After Recover or Discard: an auto-save the choice held, or unsaved work, starts a fresh interval. */
  const resumeAfterRecovery = useCallback(() => {
    const deferred = recoveryDeferredRef.current;
    recoveryDeferredRef.current = false;
    if (projectService.guid && (deferred || hasUnsavedWork())) {
      scheduleDebouncedSave();
    }
  }, [hasUnsavedWork, projectService, scheduleDebouncedSave]);

  const setAutoSavePaused = useCallback((paused: boolean) => {
    if (autoSavePausedRef.current === paused) return;
    autoSavePausedRef.current = paused;
    if (paused) {
      cancelDebouncedSave();
    } else if (projectService.guid && hasUnsavedWork()) {
      scheduleDebouncedSave();
    }
  }, [cancelDebouncedSave, hasUnsavedWork, projectService, scheduleDebouncedSave]);

  // The external-change prompt opened or was answered: the waiting auto-save is dropped, or a fresh interval starts.
  useLayoutEffect(() => {
    if (externalChangePendingRef.current === externalChangePending) return;
    externalChangePendingRef.current = externalChangePending;
    if (externalChangePending) {
      cancelDebouncedSave();
    } else if (projectService.guid && hasUnsavedWork()) {
      scheduleDebouncedSave();
    }
  }, [cancelDebouncedSave, externalChangePending, hasUnsavedWork, projectService, scheduleDebouncedSave]);

  useEffect(() => subscribeEditorQuiet(() => {
    if (editorQuiet() || !autoSaveDeferredRef.current) return;
    autoSaveDeferredRef.current = false;
    if (projectService.guid && hasUnsavedWork()) {
      scheduleDebouncedSave();
    }
  }), [hasUnsavedWork, projectService, scheduleDebouncedSave]);

  /** Writes `project.json` from an operation already in the project write queue, where `saveProjectNow` would wait for itself. */
  const writeProjectInQueue = useCallback(async (next: ProjectDocument) => {
    const projectSave = projectSaveState.current.capture(next);
    const layouts = documentService.buildLayouts();
    await projectService.saveProject(next, layouts);
    documentService.markLayoutWritten(layouts);
    await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot);
    projectSaveState.current.complete(projectSave);
  }, [captureMtimeSnapshot, documentService, projectService, projectSaveState]);

  /**
   * Writes `project.json` now, in the project write queue: a Save All already
   * running finishes first instead of overwriting it with its older document.
   */
  const saveProjectNow = useCallback(
    (next: ProjectDocument) => enqueueProjectWrite(() => writeProjectInQueue(next)),
    [enqueueProjectWrite, writeProjectInQueue],
  );

  /**
   * Writes `layout.json` when the open tabs, their windows or a remembered editor camera changed since it was last written, in the
   * project write queue (after a running Save All). Requests while one waits there share it; a project whose writes are
   * blocked (read-only, Simulation) writes nothing. Neither is unsaved work: nothing here marks a document dirty.
   * Resolves false when they are, so the caller asks again.
   */
  const layoutWriteRef = useRef<Promise<boolean> | null>(null);
  const writeLayout = useCallback((): Promise<boolean> => {
    layoutWriteRef.current ??= enqueueProjectWrite(async () => {
      layoutWriteRef.current = null;
      if (!projectService.guid) return true;
      if (projectService.authoringWriteBlockedReason || documentService.getAuthoringLock().readOnly) return false;
      captureAllLayouts();
      documentService.captureEditorCameras((path) => projectService.guidForPath(path));
      if (!documentService.layoutUnwritten()) return true;
      const layouts = documentService.buildLayouts();
      try {
        await projectService.saveLayouts(layouts);
        documentService.markLayoutWritten(layouts);
      } catch (error) {
        // A convenience, like the layout on close: a failed write leaves the change for the next one.
        console.warn("[editor] Could not remember the open tabs, windows and editor cameras", error);
      }
      return true;
    });
    return layoutWriteRef.current;
  }, [captureAllLayouts, documentService, enqueueProjectWrite, projectService]);

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "saveAll"
      | "setAutoSavePaused"
      | "dismissSaveFailed"
      | "writeLayout"
    > => ({
      saveAll,
      setAutoSavePaused,
      dismissSaveFailed,
      writeLayout,
    }),
    [
      saveAll,
      setAutoSavePaused,
      dismissSaveFailed,
      writeLayout,
    ],
  );

  return {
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
    actions,
  };
}
