import { isAssetDocumentKind, isCodeAssetPath, nearestTextureFiltering, PROJECT_FILE } from "@haptic/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { ProjectDocument } from "@haptic/core";
import {
  applyOwnAssetSetChange,
  applyOwnAssetWrite,
  classifyExternalChanges,
  type ExternalChangeClassification,
} from "@haptic/assets";
import { journalDiscardLine, type EditSession } from "@haptic/edit";
import { flushTextDrafts } from "@haptic/editor-kit";
import type { createAppSettingsStore } from "@haptic/vfs";
import { projectFolderAssetMtimes, readProjectJsonMtime } from "../lib/external-change";
import type { JournalBuffer } from "../lib/journal-buffer";
import { enqueueModelThumbnailJobs } from "../lib/model-thumbnail-queue";
import type { ProjectFolderPresence } from "../lib/project-folder-presence";
import type { ProjectSaveState } from "../lib/project-save-state";
import { editorTabContentForKind } from "../lib/scene-layer-document";
import { followedThumbnailJobs } from "../lib/thumbnail-jobs";
import type { DocumentService, OpenDocument } from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import type { ProjectWriteLease } from "../services/project-write-admission";
import type { SourceControlService } from "../services/source-control-service";
import type { AuthoringHold, DocumentActions, ExternalChangePrompt, PulledReloadFailure, ReloadFailedFile } from "./document-context-types";

/** A time no file has: the previous time of a file a pull wrote, so it always classifies as changed. */
const PULLED_MTIME = -1;

/** Why documents are read-only and saves refused while a pull's, switch's or revert's files are not loaded; Play and Save name it. */
export const RELOAD_FAILED_REASON = "Read-only until the changed files are reloaded";

/** Why a reload changed nothing: documents are read-only, or became so meanwhile. */
const DOCUMENTS_READ_ONLY = "Documents are read-only right now.";

/** Why an error happened, in its own words. */
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/**
 * Why a reload left a file out, for **Files Not Reloaded**: its open document could not be read (`readError`), or the
 * reload stopped before it reached any file (`stopped`, the error that stopped it). These are the only two ways a
 * file is left out: a document with unsaved edits goes to the external-change prompt, and a deleted file's tab closes.
 */
export function reloadFailedReason(cause: { readError: unknown } | { stopped: unknown }): string {
  return "readError" in cause
    ? `could not be read: ${errorText(cause.readError)}`
    : `was not loaded because the reload stopped: ${errorText(cause.stopped)}`;
}

/** Open documents read from disk, not yet in their tabs. */
interface OpenDocumentReads {
  contents: { id: string; content: NonNullable<OpenDocument["content"]> }[];
  /** Paths whose file is gone: their tabs close. */
  deleted: string[];
  /** Paths that could not be read, with why: their tabs keep their content. */
  failed: ReloadFailedFile[];
}

export interface ExternalChangeDeps {
  /** A rescan first checks the project folder is there: a missing one shows its banner and rescans nothing. */
  folderPresence: ProjectFolderPresence;
  projectService: ProjectService;
  documentService: DocumentService;
  editSessionRef: RefObject<EditSession>;
  projectDocumentRef: RefObject<ProjectDocument | null>;
  projectSaveState: RefObject<ProjectSaveState>;
  setProjectDocument: (document: ProjectDocument | null) => void;
  /** Re-derives the document context value. */
  bump: () => void;
  /** Written by the document tabs hook, which is set up after this one. */
  closeDocumentsForPathsRef: RefObject<(paths: Iterable<string>) => void>;
  /** A remount here only re-read the files: the foreground refresh or the pull reads the Integrated status itself. */
  noteRegistryReread: () => void;
  /** Lock on Edit asks or locks again on the next edit of a file changed outside the editor. */
  sourceControlRef: RefObject<SourceControlService>;
  /** A reloaded document's earlier edits leave crash recovery. */
  journalBuffer: JournalBuffer;
  /** Set once the edit pipeline exists; Class and Prefab instances follow reloaded documents. */
  documentsReloadedRef: RefObject<(ids: readonly string[]) => void>;
  /** Set once the edit pipeline exists; instances follow changed Class and Prefab files that are not open. */
  filesChangedOnDiskRef: RefObject<(paths: readonly string[]) => void>;
  /** Resolves once every operation in the project write queue now (a running Save All) has ended; set by the save hook. */
  projectWritesSettledRef: RefObject<() => Promise<void>>;
  /** The Import Scale of Models made from files that other apps saved into the project. */
  settingsStore: Pick<ReturnType<typeof createAppSettingsStore>, "load">;
}

/**
 * The classification without the clean Code documents the rescan reloaded itself: a Code tab follows
 * its `.ts` file (an external editor's save) without asking. Nothing left to ask about is `none`.
 */
export function withoutReloadedCode(result: ExternalChangeClassification, reloaded: readonly string[]): ExternalChangeClassification {
  if (reloaded.length === 0) return result;
  const cleanChangedPaths = result.cleanChangedPaths.filter((path) => !reloaded.includes(path));
  const kind = result.kind === "reload-clean" && cleanChangedPaths.length === 0 ? "none" : result.kind;
  return { ...result, kind, cleanChangedPaths };
}

/**
 * The prompt for the open documents `asked` still has to ask about: the ones with unsaved edits first (`dirty`), then
 * the others (`clean`), so no changed document is left with its old content unasked. Null when nothing is left.
 */
export function promptForRemaining(
  asked: ExternalChangeClassification,
  dirty: string[],
  clean: string[],
): ExternalChangeClassification | null {
  if (dirty.length === 0 && clean.length === 0) return null;
  return {
    kind: dirty.length > 0 ? "dirty-disk" : "reload-clean",
    changedPaths: asked.changedPaths.filter((path) => dirty.includes(path) || clean.includes(path)),
    dirtyChangedPaths: dirty,
    cleanChangedPaths: clean,
  };
}

/**
 * `asked`, which the user has not answered yet, with what was found since (`found`): the change snapshot has moved past
 * its files, so a prompt that took its place would leave them unasked for good. The documents are sorted by their edits
 * now (`open`), as either may have gained or lost some, and a closed one needs no answer.
 */
export function promptWithUnanswered(
  asked: ExternalChangeClassification | null,
  found: ExternalChangeClassification,
  open: readonly OpenDocument[],
): ExternalChangeClassification | null {
  if (!asked) return found;
  const reached = new Set([asked, found].flatMap((prompt) => [...prompt.dirtyChangedPaths, ...prompt.cleanChangedPaths]));
  const pathsOf = (dirty: boolean) => open.flatMap((doc) => doc.dirty === dirty && reached.has(doc.ref.path) ? [doc.ref.path] : []);
  const changedPaths = [...new Set([...asked.changedPaths, ...found.changedPaths])];
  if (asked.kind === "reload-project" || found.kind === "reload-project") {
    return { kind: "reload-project", changedPaths, dirtyChangedPaths: pathsOf(true), cleanChangedPaths: pathsOf(false) };
  }
  return promptForRemaining({ ...found, changedPaths }, pathsOf(true), pathsOf(false));
}

/** Every path a classification found changed, added, deleted or reaching an open document. */
function classifiedPaths(result: ExternalChangeClassification): string[] {
  return [...result.changedPaths, ...result.dirtyChangedPaths, ...result.cleanChangedPaths];
}

/**
 * Project files changed outside the editor: the indexed mtime snapshot, the
 * foreground rescan that classifies changes against it, and the reload
 * prompt's actions. Every callback keeps its identity for the provider's
 * lifetime.
 */
export function useExternalChanges({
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
}: ExternalChangeDeps) {
  const [externalChangePrompt, setExternalChangePrompt] =
    useState<ExternalChangePrompt | null>(null);
  const mtimeSnapshotRef = useRef<{
    assets: Record<string, number | null>;
    projectJson: number | null;
  } | null>(null);
  /** Asks about `found` beside whatever the open prompt still asks. */
  const askAbout = useCallback((found: ExternalChangeClassification) => {
    const open = documentService.getOpenDocumentsOrdered();
    setExternalChangePrompt((asked) => promptWithUnanswered(asked, found, open));
  }, [documentService]);
  /** One entry per rescan running now: the files the editor itself wrote since it began. */
  const rescansRef = useRef(new Set<Set<string>>());
  const runForegroundRescanRef = useRef<() => Promise<void>>(async () => {});
  /** The saves a failed pull reload refuses, until it is released or retried. */
  const failedReloadWritesRef = useRef<ProjectWriteLease | null>(null);

  const captureMtimeSnapshot = useCallback(async () => {
    // Installed before the project.json read, so the editor's own writes that
    // land meanwhile fold into this snapshot, not the one it replaces.
    const snapshot = {
      assets: projectFolderAssetMtimes(projectService.registry),
      projectJson: mtimeSnapshotRef.current?.projectJson ?? null,
    };
    mtimeSnapshotRef.current = snapshot;
    snapshot.projectJson = await readProjectJsonMtime(projectService.storagePort);
  }, [projectService]);

  /**
   * After an editor save. While a rescan compares the files with the snapshot, only project.json's time is taken: the
   * save's own files folded in as they were written, and the index may already hold another app's change that the
   * rescan has yet to report.
   */
  const captureMtimesAfterSave = useCallback(async () => {
    const snapshot = mtimeSnapshotRef.current;
    if (!snapshot || rescansRef.current.size === 0) return captureMtimeSnapshot();
    snapshot.projectJson = await readProjectJsonMtime(projectService.storagePort);
  }, [captureMtimeSnapshot, projectService]);

  // The editor's own writes outside a save (Texture encodes, Scene navmesh and
  // audio reverb bakes, Audio clips) are not external changes.
  useEffect(
    () =>
      projectService.onOwnAssetWrite((write) => {
        for (const written of rescansRef.current) written.add(write.path);
        const snapshot = mtimeSnapshotRef.current;
        if (snapshot) applyOwnAssetWrite(snapshot.assets, write);
      }),
    [projectService],
  );
  // Nor are the plugin and extension contents it mounts or unmounts itself
  // (enable, disable, import, delete) before the next save recaptures.
  useEffect(
    () =>
      projectService.onOwnAssetSetChange((change) => {
        for (const written of rescansRef.current) for (const path of Object.keys(change.added)) written.add(path);
        const snapshot = mtimeSnapshotRef.current;
        if (snapshot) applyOwnAssetSetChange(snapshot.assets, change);
      }),
    [projectService],
  );

  /**
   * Reads the open documents of `paths` from disk without changing anything:
   * the content of each, the ones whose file was deleted, the ones that could
   * not be read.
   */
  const readOpenDocuments = useCallback(
    async (paths: readonly string[]): Promise<OpenDocumentReads> => {
      const reads: OpenDocumentReads = { contents: [], deleted: [], failed: [] };
      for (const path of paths) {
        const doc = [...documentService.getState().openDocuments.values()].find(
          (entry) => entry.ref.path === path,
        );
        if (!doc || !isAssetDocumentKind(doc.ref.kind)) continue;
        try {
          const loaded = await projectService.loadDocument(doc.ref.kind, doc.ref.path, { forTab: true });
          reads.contents.push({ id: doc.id, content: editorTabContentForKind(doc.ref.kind, loaded) as NonNullable<typeof doc.content> });
        } catch (error) {
          if (!(await projectService.documentExists(path).catch(() => true))) {
            reads.deleted.push(path);
            continue;
          }
          console.warn(`[editor] Could not reload ${path} from disk`, error);
          reads.failed.push({ path, reason: reloadFailedReason({ readError: error }) });
        }
      }
      return reads;
    },
    [documentService, projectService],
  );

  /**
   * Puts what `readOpenDocuments` read into the tabs, in one synchronous
   * step: each loses its history and its crash-recovery records (replaying
   * them would bring discarded edits back onto the file's content), and a tab
   * whose file was deleted closes, as reloading it has nothing to load.
   */
  const applyOpenDocuments = useCallback(
    (reads: OpenDocumentReads) => {
      const guid = projectService.guid;
      const at = new Date().toISOString();
      for (const { id, content } of reads.contents) {
        documentService.replaceLoadedContent(id, content);
        editSessionRef.current.dropDocument(id);
        if (guid) journalBuffer.append(guid, journalDiscardLine(id, at));
      }
      if (reads.contents.length > 0) void journalBuffer.flush();
      if (reads.deleted.length > 0) closeDocumentsForPathsRef.current(reads.deleted);
      bump();
      if (reads.contents.length > 0) documentsReloadedRef.current(reads.contents.map(({ id }) => id));
    },
    [bump, closeDocumentsForPathsRef, documentService, documentsReloadedRef, editSessionRef, journalBuffer, projectService],
  );

  /**
   * Returns the paths whose file could not be read; their tabs keep their
   * content. Null, and nothing changes, while documents are read-only or when
   * an authoring lease starts or ends meanwhile.
   */
  const reloadDocumentsFromDisk = useCallback(
    async (paths: string[]): Promise<string[] | null> => {
      const authoring = documentService.getAuthoringLock();
      if (authoring.readOnly) return null;
      const reads = await readOpenDocuments(paths);
      if (documentService.getAuthoringLock() !== authoring) return null;
      applyOpenDocuments(reads);
      return reads.failed.map((file) => file.path);
    },
    [applyOpenDocuments, documentService, readOpenDocuments],
  );

  /**
   * After the editor itself replaced the files `within` names: an open document whose file changed takes it, or closes
   * when it is gone. One with unsaved edits asks first, and so does every one while documents are read-only.
   */
  const followReplacedFiles = useCallback(async (within: (path: string) => boolean) => {
    const open = documentService.getOpenDocumentsOrdered().filter(({ ref }) => within(ref.path));
    const pathOf = new Map(open.map(({ id, ref }) => [id, ref.path]));
    const reads = await readOpenDocuments([...pathOf.values()]);
    const contents = reads.contents.filter(({ id, content }) => !documentService.isSavedContent(id, content));
    const { readOnly } = documentService.getAuthoringLock();
    const dirty = new Set(documentService.getDirtyDocuments().map((doc) => doc.ref.path));
    const asks = (path: string) => readOnly || dirty.has(path);
    applyOpenDocuments({
      contents: contents.filter(({ id }) => !asks(pathOf.get(id)!)), deleted: reads.deleted.filter((path) => !asks(path)), failed: [],
    });
    const changedPaths = [...contents.map(({ id }) => pathOf.get(id)!), ...reads.deleted].filter(asks);
    const dirtyChangedPaths = changedPaths.filter((path) => dirty.has(path));
    if (changedPaths.length > 0) {
      askAbout({
        kind: dirtyChangedPaths.length > 0 ? "dirty-disk" : "reload-clean", changedPaths, dirtyChangedPaths,
        cleanChangedPaths: changedPaths.filter((path) => !dirty.has(path)),
      });
    }
    filesChangedOnDiskRef.current((projectService.registry?.list() ?? []).flatMap(({ path }) => within(path) ? [path] : []));
  }, [applyOpenDocuments, askAbout, documentService, filesChangedOnDiskRef, projectService, readOpenDocuments]);

  /** The same for a plugin or extension imported over the one the project had. */
  const followReplacedFolder = useCallback((folder: string) => followReplacedFiles((path) => path.startsWith(`${folder}/`)), [followReplacedFiles]);

  /**
   * Imports the model files that other apps saved into the project since it was last looked at, and updates the Models of
   * those that changed. Runs once a project is open and after every rescan; while documents are read-only it waits for the
   * next one.
   */
  const followModelFiles = useCallback(async () => {
    const document = projectDocumentRef.current;
    if (!document || documentService.getAuthoringLock().readOnly) return;
    try {
      const { modelImportDefaultScale } = await settingsStore.load();
      const followed = await projectService.followModelFiles({
        modelImportScale: modelImportDefaultScale, nearestTextures: nearestTextureFiltering(document.settings.twoD),
      });
      if (followed.created.length + followed.updated.length === 0) return;
      const paths = new Set(followed.updated.map(({ path }) => path));
      await followReplacedFiles((path) => paths.has(path));
      bump();
      const { registry, guid } = projectService;
      if (!registry || !guid) return;
      void followedThumbnailJobs(registry.list(), followed, guid, document.settings.twoD.pixelsPerUnit)
        .then(enqueueModelThumbnailJobs)
        // A thumbnail that cannot be queued stays as it is.
        .catch(() => undefined);
    } catch (error) {
      console.warn("[editor] could not take over the model files in the project", error);
    }
  }, [bump, documentService, followReplacedFiles, projectDocumentRef, projectService, settingsStore]);

  /**
   * After a rename, move or delete rewrote or moved Code files from the text on disk (`only`: the file at that path): a
   * clean tab takes a `.ts` that another app had changed by then, as a rescan would, which cannot tell that change from
   * the editor's own write any more. A tab being typed in keeps its text and its revision, so its save is refused and
   * asks; one that cannot change now, while documents are read-only, is asked about. A tab not loaded yet reads the file
   * when it is.
   */
  const followCodeSources = useCallback(async (only?: string) => {
    const cleanTabs = () => documentService.getOpenDocumentsOrdered().filter(({ ref, dirty, content }) =>
      ref.kind === "code" && !dirty && content !== null && (only === undefined || ref.path === only) &&
      // Not the tab of a Code asset the operation itself moved, which still names the old path here.
      projectService.registry?.getByPath(ref.path) !== undefined);
    const paths = cleanTabs().map(({ ref }) => ref.path);
    if (paths.length === 0) return;
    const project = projectService.guid;
    const known = new Set(await projectService.codeSourcesAtKnownRevision(paths));
    const reads = new Map<string, Awaited<ReturnType<ProjectService["readCodeDocument"]>>>();
    for (const path of paths) {
      if (known.has(path)) continue;
      // One that cannot be read stays as it is, and its save still asks.
      const read = await projectService.readCodeDocument(path).catch(() => null);
      if (read) reads.set(path, read);
    }
    if (reads.size === 0 || projectService.guid !== project) return;
    // From here on in one step: text typed while the files were read is an edit now.
    flushTextDrafts();
    const { readOnly } = documentService.getAuthoringLock();
    const changed = cleanTabs().flatMap(({ id, ref }) => {
      const read = reads.get(ref.path);
      if (!read) return [];
      if (!documentService.isSavedContent(id, read.content)) return [{ id, path: ref.path, ...read }];
      // Written again with the text the tab has.
      read.take();
      return [];
    });
    if (changed.length === 0) return;
    if (readOnly) {
      const changedPaths = changed.map(({ path }) => path);
      askAbout({ kind: "reload-clean", changedPaths, dirtyChangedPaths: [], cleanChangedPaths: changedPaths });
      return;
    }
    applyOpenDocuments({ contents: changed.map(({ id, content }) => ({ id, content })), deleted: [], failed: [] });
    for (const { take } of changed) take();
  }, [applyOpenDocuments, askAbout, documentService, projectService]);

  const restoreCodeSource = useCallback(async (documentId: string, source: string) => {
    const doc = documentService.getDocument(documentId);
    if (!doc || doc.ref.kind !== "code") return;
    await projectService.restoreCodeSource(doc.ref.path, source);
    // The file now matches: history from before it was restored would bring the missing state back.
    documentService.applyFileRewrite(documentId, (content) => {
      const { sourceMissing: _missing, ...rest } = content as Record<string, unknown>;
      void _missing;
      return { ...rest, source };
    });
    editSessionRef.current.dropDocument(documentId);
    bump();
  }, [bump, documentService, editSessionRef, projectService]);

  const discardDocumentChanges = useCallback(async (paths: string[]) => {
    const failed = await reloadDocumentsFromDisk(paths);
    return failed !== null && failed.length === 0;
  }, [reloadDocumentsFromDisk]);

  const rescan = useCallback(async () => {
    if (!projectDocumentRef.current) return;
    // The folder is gone (moved, deleted, unplugged): nothing to rescan, and every file would read as deleted.
    if (!(await folderPresence.check())) return;
    const guid = projectService.guid;
    const previous = mtimeSnapshotRef.current;
    const ownWrites = new Set<string>();
    rescansRef.current.add(ownWrites);
    try {
      await projectService.remountRegistry();
      noteRegistryReread();
      bump();
      // A save running beside the scan ends first, and the files the editor wrote meanwhile are read again: the scan may
      // have them as they were before.
      await projectWritesSettledRef.current();
      for (const path of ownWrites) await projectService.registry?.reindexPath(path);
      // Another project, or a snapshot a pull or a project reload took meanwhile, is newer
      // than this scan: classifying against it would report the wrong changes.
      if (projectService.guid !== guid || mtimeSnapshotRef.current !== previous) return;
      const nextAssets = projectFolderAssetMtimes(projectService.registry);
      // Installed before the project.json read, so the editor's own writes that
      // land meanwhile fold into it; the scan itself is what gets classified.
      const next = { assets: { ...nextAssets }, projectJson: previous?.projectJson ?? null };
      mtimeSnapshotRef.current = next;
      const nextProject = await readProjectJsonMtime(projectService.storagePort);
      if (projectService.guid !== guid || mtimeSnapshotRef.current !== next) return;
      next.projectJson = nextProject;
      if (!previous) return;
      const openDocs = documentService
        .getOpenDocumentsOrdered()
        .filter((doc) => isAssetDocumentKind(doc.ref.kind))
        .map((doc) => ({ path: doc.ref.path, dirty: doc.dirty }));
      // A Code asset whose `.ts` is at the revision the editor last read or wrote changed by the editor's own
      // save (the folder watch reporting it): no prompt, no reload.
      const previousAssets = { ...previous.assets };
      const touchedCode = Object.keys(nextAssets).filter((path) => isCodeAssetPath(path) && previousAssets[path] !== nextAssets[path] && path in previousAssets);
      for (const path of await projectService.codeSourcesAtKnownRevision(touchedCode)) previousAssets[path] = nextAssets[path] ?? null;
      if (projectService.guid !== guid || mtimeSnapshotRef.current !== next) return;
      const result = classifyExternalChanges({
        previousAssets,
        nextAssets,
        previousProjectJsonMtime: previous.projectJson,
        nextProjectJsonMtime: nextProject,
        openDocs,
      });
      sourceControlRef.current.filesChanged(classifiedPaths(result));
      filesChangedOnDiskRef.current(result.changedPaths);
      // Clean Code tabs take the new `.ts` text at once; a project reload replaces every tab anyway.
      const cleanCode = result.kind === "reload-project" ? [] : result.cleanChangedPaths.filter(isCodeAssetPath);
      const failed = cleanCode.length > 0 ? await reloadDocumentsFromDisk(cleanCode) : [];
      const prompt = withoutReloadedCode(result, cleanCode.filter((path) => failed !== null && !failed.includes(path)));
      if (prompt.kind !== "none") askAbout(prompt);
    } finally {
      rescansRef.current.delete(ownWrites);
    }
  }, [askAbout, bump, documentService, filesChangedOnDiskRef, folderPresence, noteRegistryReread, projectService, projectDocumentRef, projectWritesSettledRef, reloadDocumentsFromDisk, sourceControlRef]);
  const runForegroundRescan = useCallback(async () => {
    await rescan();
    await followModelFiles();
  }, [followModelFiles, rescan]);
  useLayoutEffect(() => {
    runForegroundRescanRef.current = runForegroundRescan;
  }, [runForegroundRescan]);

  /**
   * Reload Project: `project.json` and every open document without unsaved edits are read again. A document with
   * unsaved edits is never replaced here: it keeps them, and one whose file changed is asked about next, as is one
   * that could not be read (the snapshot moves on, so no later rescan reports either). A project that cannot be read
   * (a broken `project.json`) changes nothing: the prompt stays and says why, and so does the result.
   */
  const confirmExternalChangeReloadProject = useCallback(async (): Promise<string | null> => {
    const authoring = documentService.getAuthoringLock();
    if (authoring.readOnly) return DOCUMENTS_READ_ONLY;
    let document: ProjectDocument;
    try {
      ({ document } = await projectService.loadCurrentProject());
    } catch (error) {
      const reason = `The project could not be read: ${errorText(error)}`;
      setExternalChangePrompt((current) => current && { ...current, error: reason });
      return reason;
    }
    if (documentService.getAuthoringLock() !== authoring) return DOCUMENTS_READ_ONLY;
    projectSaveState.current.reset(document);
    setProjectDocument(document);
    const open = documentService.getOpenDocumentsOrdered().filter((doc) => isAssetDocumentKind(doc.ref.kind));
    const unsaved = open.filter((doc) => doc.dirty).map((doc) => doc.ref.path);
    const failed = await reloadDocumentsFromDisk(open.filter((doc) => !doc.dirty).map((doc) => doc.ref.path)) ?? [];
    await captureMtimeSnapshot();
    setExternalChangePrompt((current) => current && promptForRemaining(
      current,
      current.dirtyChangedPaths.filter((path) => unsaved.includes(path)),
      failed,
    ));
    return null;
  }, [
    captureMtimeSnapshot,
    documentService,
    projectService,
    reloadDocumentsFromDisk,
    setProjectDocument,
    projectSaveState,
  ]);

  /**
   * A save left the Code documents of `paths` unsaved because their `.ts` is not at the revision they know. The rescan
   * reports the change; when it finds none (the snapshot already holds the file's time), File Changed on Disk asks
   * about them all the same, so a refused save never stays without Reload From Disk or Keep Edits.
   */
  const askAboutCodeSourceConflicts = useCallback(async (paths: readonly string[]) => {
    await runForegroundRescanRef.current();
    const unsaved = new Set(documentService.getDirtyDocuments().map((doc) => doc.ref.path));
    const conflicts = paths.filter((path) => unsaved.has(path));
    if (conflicts.length > 0) askAbout({ kind: "dirty-disk", changedPaths: conflicts, dirtyChangedPaths: conflicts, cleanChangedPaths: [] });
  }, [askAbout, documentService]);

  const confirmExternalChangeReloadDocs = useCallback(
    async (paths: string[]): Promise<string[] | null> => {
      const failed = await reloadDocumentsFromDisk(paths);
      // Read-only documents, so nothing was reloaded: the prompt stays as it is.
      if (!failed) return null;
      // The next rescan will not report these files again, so the prompt keeps offering the ones that could not be
      // read, and the changed documents it has not asked about yet (the ones without unsaved edits, after the others).
      const left = (list: string[]) => list.filter((path) => failed.includes(path) || !paths.includes(path));
      setExternalChangePrompt((current) => current && promptForRemaining(
        current, left(current.dirtyChangedPaths), left(current.cleanChangedPaths),
      ));
      return failed;
    },
    [reloadDocumentsFromDisk],
  );

  /**
   * After a pull that wrote `paths`, while `hold` (the pull's read-only lock)
   * keeps Play, Simulation and edits out: classifies what changed against the
   * change snapshot, as the foreground rescan does, and reads the project or
   * the clean changed documents. Then, in one synchronous step, it releases
   * the hold and applies them, so nothing runs against a half-reloaded
   * project. A document with unsaved edits is never replaced: a changed one
   * gets the external-change prompt, and a project reload (a changed
   * `project.json`, many changes) runs only while no document or Project
   * Settings is unsaved, else it is left to the prompt too. If another lock
   * arrived meanwhile nothing is applied and the snapshot stays, so the next
   * foreground rescan reports it.
   *
   * A file it could not load (an open document that could not be read, or a
   * reload that stopped with an error: then every one of `paths`) makes it
   * resolve to a failure that holds the documents read-only and the saves
   * refused instead of `hold`: an edit of the old content, or a Save All
   * writing the old Project Settings, would overwrite the new files. The
   * failure's paths keep their old time in the snapshot, so a retry (the
   * failure passed back as the hold) classifies them as changed again.
   */
  const applyPulledChanges = useCallback(async (paths: readonly string[], hold: AuthoringHold): Promise<PulledReloadFailure | null> => {
    // A retry reloads with saves admitted again, as the first reload did; the documents stay held.
    failedReloadWritesRef.current?.release();
    failedReloadWritesRef.current = null;
    /** Documents read-only and saves refused, taken over from `hold` in one synchronous step. */
    const fail = (failed: readonly ReloadFailedFile[], message: string | null): PulledReloadFailure => {
      hold.release();
      const unlock = documentService.lockAuthoring(RELOAD_FAILED_REASON);
      const writes = projectService.lockAuthoringWrites(RELOAD_FAILED_REASON);
      failedReloadWritesRef.current = writes;
      bump();
      return {
        files: failed,
        message,
        lock: documentService.getAuthoringLock(),
        release: () => {
          writes.release();
          unlock();
          bump();
        },
      };
    };
    try {
      // Pulled, switched or reverted files: their next edit asks or locks again.
      sourceControlRef.current.filesChanged(paths);
      const previous = mtimeSnapshotRef.current;
      if (!projectDocumentRef.current || !previous || paths.length === 0) return null;
      await projectService.remountRegistry({ reread: true });
      // The pull already read the status after writing these files.
      noteRegistryReread();
      bump();
      const nextAssets = projectFolderAssetMtimes(projectService.registry);
      const nextProject = await readProjectJsonMtime(projectService.storagePort);
      const openDocs = documentService
        .getOpenDocumentsOrdered()
        .filter((doc) => isAssetDocumentKind(doc.ref.kind))
        .map((doc) => ({ path: doc.ref.path, dirty: doc.dirty }));
      // The files the pull wrote count as changed even when the snapshot already has their times
      // (a foreground rescan during a long pull, or a write within the clock's resolution).
      const previousAssets = { ...previous.assets };
      for (const path of paths) {
        if (path.endsWith(".hasset") && previousAssets[path] === nextAssets[path]) previousAssets[path] = PULLED_MTIME;
      }
      const result = classifyExternalChanges({
        previousAssets,
        nextAssets,
        previousProjectJsonMtime: paths.includes(PROJECT_FILE) && previous.projectJson === nextProject ? PULLED_MTIME : previous.projectJson,
        nextProjectJsonMtime: nextProject,
        openDocs,
      });
      // A project reload replaces every open document and the project's settings, so it runs only
      // while nothing is unsaved; otherwise it is the user's call, as are unsaved edits a change reaches.
      const unsaved = openDocs.some((doc) => doc.dirty) || projectSaveState.current.isDirty(projectDocumentRef.current);
      const reloadProject = result.kind === "reload-project" && !unsaved;
      const project = reloadProject ? (await projectService.loadCurrentProject()).document : null;
      const reads = await readOpenDocuments(reloadProject ? openDocs.map((doc) => doc.path) : result.cleanChangedPaths);
      if (documentService.getAuthoringLock() !== hold.lock) return null;
      hold.release();
      if (project) {
        projectSaveState.current.reset(project);
        setProjectDocument(project);
      }
      applyOpenDocuments(reads);
      filesChangedOnDiskRef.current(result.changedPaths);
      // A document that could not be read keeps its old time, so the next rescan offers it again.
      for (const { path } of reads.failed) if (path in previous.assets) nextAssets[path] = previous.assets[path] ?? null;
      mtimeSnapshotRef.current = { assets: nextAssets, projectJson: nextProject };
      // The snapshot has moved on, so the next rescan will not report these again: ask now.
      // The documents without unsaved edits are loaded (or held by the failure below), so only the others are asked about.
      if (result.dirtyChangedPaths.length > 0 || (result.kind === "reload-project" && !reloadProject)) {
        askAbout({ ...result, cleanChangedPaths: [] });
      }
      return reads.failed.length > 0 ? fail(reads.failed, null) : null;
    } catch (error) {
      // Stopped before the snapshot moved on: every changed file keeps its old time.
      return fail(paths.map((path) => ({ path, reason: reloadFailedReason({ stopped: error }) })), errorText(error));
    } finally {
      hold.release();
    }
  }, [applyOpenDocuments, askAbout, bump, documentService, filesChangedOnDiskRef, noteRegistryReread, projectDocumentRef, projectSaveState, projectService, readOpenDocuments, setProjectDocument, sourceControlRef]);

  const promptRef = useRef<ExternalChangeClassification | null>(null);
  useLayoutEffect(() => {
    promptRef.current = externalChangePrompt;
  }, [externalChangePrompt]);
  /**
   * Keep Edits (or closing the prompt): changed Code sources on disk are overwritten by the next save. Keeping the
   * unsaved edits answers only for their documents: the changed ones without unsaved edits are asked about next.
   */
  const dismissExternalChange = useCallback(() => {
    const prompt = promptRef.current;
    const next = prompt?.kind === "dirty-disk" ? promptForRemaining(prompt, [], prompt.cleanChangedPaths) : null;
    if (prompt) {
      const code = [...new Set([...prompt.dirtyChangedPaths, ...prompt.cleanChangedPaths, ...prompt.changedPaths])]
        .filter((path) => isCodeAssetPath(path) && !next?.cleanChangedPaths.includes(path));
      if (code.length > 0) void projectService.keepCodeEditsOverDisk(code);
    }
    setExternalChangePrompt(next);
  }, [projectService]);

  /** Project close: the snapshot and any open reload prompt go with it. */
  const resetExternalChanges = useCallback(() => {
    mtimeSnapshotRef.current = null;
    setExternalChangePrompt(null);
  }, []);

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "confirmExternalChangeReloadProject"
      | "confirmExternalChangeReloadDocs"
      | "dismissExternalChange"
      | "discardDocumentChanges"
      | "followReplacedFolder"
      | "restoreCodeSource"
    > => ({
      confirmExternalChangeReloadProject,
      confirmExternalChangeReloadDocs,
      dismissExternalChange,
      discardDocumentChanges,
      followReplacedFolder,
      restoreCodeSource,
    }),
    [
      followReplacedFolder,
      restoreCodeSource,
      confirmExternalChangeReloadProject,
      confirmExternalChangeReloadDocs,
      dismissExternalChange,
      discardDocumentChanges,
    ],
  );

  return {
    externalChangePrompt,
    captureMtimeSnapshot,
    captureMtimesAfterSave,
    runForegroundRescanRef,
    resetExternalChanges,
    applyPulledChanges,
    askAboutCodeSourceConflicts,
    followCodeSources,
    followModelFiles,
    actions,
  };
}
