import { isClassAssetType } from "@haptic/core";
import { enumMemberId, structFieldKey } from "@haptic/scripting";
import { useCallback, useEffect, useMemo, type RefObject } from "react";
import type { AssetDocumentKind, ProjectDocument } from "@haptic/core";
import { documentId, removeAlwaysPackageFolders, isAssetDocumentKind } from "@haptic/core";
import {
  clearDeletedAssetRefs,
  clearDeletedRefsFromProjectSettings,
  normalizeAudioPayload,
  replaceClassAssetReferences,
  type ClassAssetReplacement,
  type OwnAssetWrite,
} from "@haptic/assets";
import { journalCheckpointLine, journalDiscardLine, journalRepathLine, type EditSession } from "@haptic/edit";
import {
  classIdFromClassAsset,
  isEngineClassId,
} from "../lib/class-asset-lookup";
import { commandHoldsId } from "../lib/command-ids";
import { refreshMtimeSnapshotAfterEditorSave } from "../lib/external-change";
import type { JournalBuffer } from "../lib/journal-buffer";
import { assertWritableUnderLock, lockedWriteRefusal } from "../lib/locked-writes";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import type { ProjectSaveState } from "../lib/project-save-state";
import { assertFilesChangeable } from "../lib/file-change-refusal";
import type { DocumentContent, DocumentService, OpenDocument } from "../services/document-service";
import type { PlayContentService } from "../services/play-content-service";
import type { ProjectService } from "../services/project-service";
import type { SourceControlService } from "../services/source-control-service";
import { storedValueTypes, typeMemberValueRewriter, typedValueHolderGuids } from "../services/member-reference-scan";
import { classParentsAfter, refuseUnfollowedCodeClassName, withoutParentComponents } from "../services/project-reference-repair";
import type { DocumentActions, TypeMemberValuesRewrite } from "./document-context-types";

/** Thrown from `beforeWrite` when the Enum or Structure is the only asset a member rewrite would write. */
const NOTHING_TO_REWRITE = Symbol("nothing to rewrite");

/** The Enum or Structure payload without `request`'s member or field (by id); null when it does not hold it. */
function changedTypePayload(content: unknown, request: TypeMemberValuesRewrite): Record<string, unknown> | null {
  const list = request.change.kind === "removeEnumMember" ? "members" : "fields";
  if (!content || typeof content !== "object" || !Array.isArray((content as Record<string, unknown>)[list])) return null;
  const payload = content as Record<string, unknown>;
  const rows = payload[list] as unknown[];
  const change = request.change;
  const removed = (row: unknown) => {
    if (!row || typeof row !== "object" || typeof (row as { name?: unknown }).name !== "string") return false;
    const named = row as { id?: string; name: string };
    return change.kind === "removeEnumMember" ? enumMemberId(named) === change.memberId : structFieldKey(named) === change.fieldId;
  };
  if (!rows.some(removed)) return null;
  return { ...payload, [list]: rows.filter((row) => !removed(row)) };
}

export interface AssetFileOperationDeps {
  documentService: DocumentService;
  projectService: ProjectService;
  editSessionRef: RefObject<EditSession>;
  journalBuffer: JournalBuffer;
  sourceControlRef: RefObject<SourceControlService>;
  projectDocumentRef: RefObject<ProjectDocument | null>;
  projectSaveState: RefObject<ProjectSaveState>;
  setProjectDocument: (document: ProjectDocument | null) => void;
  /** Re-derives the document context value. */
  bump: () => void;
  captureLayoutForId: (id: string) => void;
  moveDockLayouts: (oldId: string, newId: string) => void;
  captureAllLayouts: () => void;
  collectGraphTypeSchemas: PlayContentService["collectGraphTypeSchemas"];
  captureMtimeSnapshot: () => Promise<void>;
  enqueueProjectWrite: <T>(operation: () => Promise<T>) => Promise<T>;
  cancelDebouncedSave: () => void;
  scheduleDebouncedSave: () => void;
  writeProjectInQueue: (next: ProjectDocument) => Promise<void>;
  /** `content` is now what the file at `path` holds: its open tab's saved content. */
  noteFileWritten: (path: string, content: DocumentContent) => void;
  /**
   * Brings the instances of every open Scene and Scene Layer up to their templates: a deleted Class
   * changes its subclasses' lineage, and a deleted Prefab leaves its instances unlinked.
   */
  syncPrefabInstances: () => Promise<void>;
  /** Clean Code tabs take what another app had put in the `.ts` files an operation rewrote or moved (`only`: that one's). */
  followCodeSources: (only?: string) => Promise<void>;
}

/**
 * Asset file operations that reach open documents: rename and move (the one
 * repath path for tabs, Undo, journal and dock layouts), Class reference
 * replacement, delete repair and an Audio asset's clips. Each one that reads
 * a file and writes it back runs in the project write queue: a Save All
 * between the two would have its edit overwritten by the older copy. Every
 * callback keeps its identity for the provider's lifetime.
 */
export function useAssetFileOperations({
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
  captureMtimeSnapshot,
  enqueueProjectWrite,
  cancelDebouncedSave,
  scheduleDebouncedSave,
  writeProjectInQueue,
  noteFileWritten,
  syncPrefabInstances,
  followCodeSources,
}: AssetFileOperationDeps) {
  /**
   * The one rename path: the tab, its undo history, crash-journal lines, Focus
   * state and Anim mode move to the new id together. DocumentService also
   * notifies the project session store (camera, graph pan/zoom, module cards)
   * through `subscribeDocumentIdentity`.
   */
  const repathDocument = useCallback(
    (kind: AssetDocumentKind, oldPath: string, newPath: string) => {
      if (oldPath !== newPath) documentService.assertAuthoringWritable();
      const oldId = documentId({ kind, path: oldPath });
      const wasOpen = oldPath !== newPath && !!documentService.getDocument(oldId);
      // The workspace remounts under the new id; keep its live dock layout.
      if (wasOpen) captureLayoutForId(oldId);
      const moved = documentService.repathDocument(kind, oldPath, newPath);
      if (moved) {
        const { newId } = moved;
        editSessionRef.current.rekeyDocument(oldId, newId);
        const guid = projectService.guid;
        if (wasOpen && guid) {
          // Unsaved edits journalled under the old id replay onto the moved
          // file, together with any later Undo journalled under the new id.
          // The marker goes through the batch buffer so it lands after the
          // buffered edits it renames.
          journalBuffer.append(
            guid,
            journalRepathLine(oldId, newId, new Date().toISOString()),
          );
        }
        moveDockLayouts(oldId, newId);
        // The move's own write hides an earlier outside edit of the `.ts` from the next rescan.
        if (wasOpen && kind === "code") void enqueueProjectWrite(() => followCodeSources(newPath));
      }
      bump();
    },
    [
      bump,
      captureLayoutForId,
      documentService,
      enqueueProjectWrite,
      followCodeSources,
      journalBuffer,
      moveDockLayouts,
      projectService,
      editSessionRef,
    ],
  );

  /**
   * Open tabs follow files a file operation rewrote (`DocumentService.applyFileRewrite`): `rewrite` runs on every
   * tab's content as it is now, so an edit or a first read made while the files were written follows too. Returns the
   * tabs whose content changed.
   */
  const followFileRewrite = useCallback((
    rewrite: (content: DocumentContent, doc: OpenDocument) => DocumentContent,
    written: (path: string) => boolean = () => true,
  ): Set<string> => {
    const changed = new Set<string>();
    for (const doc of documentService.getOpenDocumentsOrdered()) {
      if (!isAssetDocumentKind(doc.ref.kind) || doc.ref.kind === "trace") continue;
      if (documentService.applyFileRewrite(doc.id, (content) => rewrite(content, doc), written(doc.ref.path))) changed.add(doc.id);
    }
    return changed;
  }, [documentService]);

  /**
   * Drops the Undo history, of open and closed tabs alike, that holds an id a file operation removed or renamed: also a
   * tab whose content names it nowhere (the actor that did was deleted) would bring it back with Undo.
   */
  const dropHistoryHolding = useCallback((ids: ReadonlySet<string>, only: (documentId: string) => boolean = () => true) => {
    if (ids.size === 0) return;
    const clear = new WeakSet<object>();
    editSessionRef.current.dropDocumentsWhere((id, command) => only(id) && commandHoldsId(command, ids, clear));
  }, [editSessionRef]);

  /** The journal follows tabs a file operation rewrote: a clean one's records are retired (its file holds it), a dirty one gets a checkpoint. */
  const journalRewritten = useCallback(async (ids: ReadonlySet<string>) => {
    const journalGuid = projectService.guid;
    if (!journalGuid || ids.size === 0) return;
    const at = new Date().toISOString();
    for (const id of ids) {
      const doc = documentService.getDocument(id);
      if (!doc) continue;
      if (doc.dirty) {
        const checkpoint = journalCheckpointLine(id, doc.content, at);
        checkpoint.command.assetGuid = projectService.registry?.getByPath(doc.ref.path)?.header.guid;
        journalBuffer.append(journalGuid, checkpoint);
      } else {
        journalBuffer.append(journalGuid, journalDiscardLine(id, at));
      }
    }
    await journalBuffer.flush(journalGuid);
  }, [documentService, journalBuffer, projectService]);

  /**
   * Tabs whose content a file operation rewrote (a reference repaired or
   * replaced): as for an asset rename, their Undo history is dropped, so no
   * old edit command brings back what the operation removed.
   */
  const retireRewrittenHistory = useCallback(async (ids: ReadonlySet<string>) => {
    for (const id of ids) editSessionRef.current.dropDocument(id);
    await journalRewritten(ids);
  }, [editSessionRef, journalRewritten]);

  /**
   * An operation on one asset changed its file at once: its open tab follows, also while Play is stopped, keeping its
   * unsaved edits, and loses its Undo history.
   */
  const followAssetFileRewrite = useCallback(async (path: string, rewrite: NonNullable<OwnAssetWrite["rewrite"]>) => {
    const doc = documentService.getOpenDocumentsOrdered().find((entry) => isAssetDocumentKind(entry.ref.kind) && entry.ref.path === path);
    if (!doc) return;
    documentService.followFileWrite(doc.id, (content) => rewrite(content as Record<string, unknown>));
    await retireRewrittenHistory(new Set([doc.id]));
    bump();
  }, [bump, documentService, retireRewrittenHistory]);

  // An import adds to the file of an asset the project has: a Font's MSDF atlas, the bones a rig adds to its Skeleton.
  useEffect(() => projectService.onOwnAssetWrite(({ path, rewrite }) => {
    if (!rewrite) return;
    followAssetFileRewrite(path, rewrite).catch((error: unknown) => { console.error("[editor] an open document could not follow its file", error); });
  }), [followAssetFileRewrite, projectService]);

  // Clip writes put the tab's settings into the file with the clip's sound, at once.
  const writeAudioClipChunk = useCallback<DocumentActions["writeAudioClipChunk"]>((path, chunkId, bytes, mime, payload) => enqueueProjectWrite(async () => {
    assertWritableUnderLock(sourceControlRef.current, path);
    await projectService.writeAudioClipChunk(path, chunkId, bytes, mime, payload);
    noteFileWritten(path, payload);
  }), [enqueueProjectWrite, noteFileWritten, projectService, sourceControlRef]);

  const removeAudioClipChunk = useCallback<DocumentActions["removeAudioClipChunk"]>((path, chunkId, payload) => enqueueProjectWrite(async () => {
    assertWritableUnderLock(sourceControlRef.current, path);
    await projectService.removeAudioClipChunk(path, chunkId, payload);
    noteFileWritten(path, payload);
    // The sound is gone from the file, and its chunk id goes to the next clip added: Undo must not list the clip again.
    await followAssetFileRewrite(path, (content) => {
      const audio = normalizeAudioPayload(content);
      const clips = audio.clips.filter((clip) => clip.chunkId !== chunkId);
      return clips.length === audio.clips.length ? content : { ...audio, clips };
    });
  }), [enqueueProjectWrite, followAssetFileRewrite, noteFileWritten, projectService, sourceControlRef]);

  const replaceClassReferencesBeforeDelete = useCallback((
    replacements: readonly ClassAssetReplacement[],
    deletingGuids: ReadonlySet<string>,
    onProgress?: (currentName: string) => Promise<void>,
  ) => enqueueProjectWrite(async () => {
    const registry = projectService.registry;
    const typesOf = storedValueTypes(registry, documentService.getOpenDocumentsOrdered());
    const assets = registry?.list() ?? [];
    const parentAfter = classParentsAfter(replacements, assets);
    const leavingComponents = new Set(assets.filter((asset) => parentAfter(asset).leavesComponents).map((asset) => asset.path));
    const openChanges = documentService.getOpenDocumentsOrdered().flatMap((doc) => {
      if (!isAssetDocumentKind(doc.ref.kind) || doc.ref.kind === "trace" || !doc.content) return [];
      const asset = registry?.getByPath(doc.ref.path);
      if (asset && deletingGuids.has(asset.header.guid)) return [];
      refuseUnfollowedCodeClassName(doc.ref.path, doc.content, replacements, typesOf(doc.ref.path));
      const walked = replaceClassAssetReferences(doc.content, replacements, typesOf(doc.ref.path));
      if (!walked.changed) return [];
      if ((asset && registry?.getRoot(asset.rootId)?.readOnly) || isPluginDocumentReadOnly(projectService.plugins, doc.ref.path)) {
        throw new Error(`${doc.ref.path} is read-only and still references a selected Class.`);
      }
      return [{ doc, content: walked.value }];
    });
    await projectService.replaceClassReferencesBeforeDelete(replacements, deletingGuids, onProgress, {
      // As a rename: a referrer someone else has locked refuses the whole replacement before any file changes.
      beforeWrite: (paths) => {
        for (const path of new Set([...paths, ...openChanges.map(({ doc }) => doc.ref.path)])) {
          const error = sourceControlRef.current.refuseIfTheirs(path);
          if (error) throw new Error(`${path}: ${error}`);
        }
      },
    });
    // The referrer files now name the replacement. Open tabs follow at once,
    // so a failed Project Settings write below cannot leave a tab whose next
    // Save writes the old reference back.
    await retireRewrittenHistory(followFileRewrite((content, doc) => {
      const guid = registry?.getByPath(doc.ref.path)?.header.guid;
      if (guid && deletingGuids.has(guid)) return content;
      const walked = replaceClassAssetReferences(content, replacements, typesOf(doc.ref.path)).value;
      return leavingComponents.has(doc.ref.path) ? withoutParentComponents(walked) : walked;
    }));
    await followCodeSources();
    bump();
    const current = projectDocumentRef.current;
    if (current) {
      const settings = replaceClassAssetReferences(current.settings, replacements);
      if (settings.changed) {
        await onProgress?.("Project Settings");
        const next = { ...current, settings: settings.value };
        await writeProjectInQueue(next);
        setProjectDocument(next);
      }
    }
  }), [bump, documentService, enqueueProjectWrite, followCodeSources, followFileRewrite, projectService, retireRewrittenHistory, setProjectDocument, projectDocumentRef, sourceControlRef, writeProjectInQueue]);

  const rewriteTypeMemberValues = useCallback((request: TypeMemberValuesRewrite) => enqueueProjectWrite(async () => {
    // The tab refused its own edit then, so its values must not follow it, and no open tab could.
    assertFilesChangeable(documentService.getAuthoringLock());
    cancelDebouncedSave();
    try {
      const registry = projectService.registry;
      if (!registry) return { assets: 0, keptMapKeys: 0 };
      const change = request.change;
      const loaded = () => documentService.getOpenDocumentsOrdered().filter((doc) =>
        doc.content && isAssetDocumentKind(doc.ref.kind) && doc.ref.kind !== "trace" && doc.id !== request.typeDocumentId);
      const rewriter = typeMemberValueRewriter(change.kind === "removeEnumMember"
        ? { target: { kind: "enumMember", enumGuid: request.typeGuid, memberId: change.memberId }, replacement: change.replacement }
        : { target: { kind: "structField", structGuid: request.typeGuid, fieldId: change.fieldId } }, registry, loaded());
      const openChanges = loaded().filter((doc) => rewriter(doc.content, doc.ref.path).content !== null);
      for (const { ref } of openChanges) {
        const asset = registry.getByPath(ref.path);
        if ((asset && registry.getRoot(asset.rootId)?.readOnly) || isPluginDocumentReadOnly(projectService.plugins, ref.path)) {
          throw new Error(`${ref.path} is read-only and still uses ${request.memberName}.`);
        }
      }
      const openPaths = new Set(loaded().map((doc) => doc.ref.path));
      const typePath = registry.getByGuid(request.typeGuid)?.path;
      const typeTab = documentService.getDocument(request.typeDocumentId);
      const dropMemberHistory = () => dropHistoryHolding(
        new Set([change.kind === "removeEnumMember" ? change.memberId : change.fieldId]),
        (id) => id !== request.typeDocumentId,
      );
      let keptMapKeys = 0;
      let written: string[];
      try {
        // As an asset rename: every asset that can hold a value of the type (`typedValueHolderGuids`), and the Enum or
        // Structure itself, together or not at all.
        written = await projectService.rewriteAssetDocuments(
          [...typedValueHolderGuids(registry, request.typeGuid), ...openChanges.flatMap((doc) => registry.getByPath(doc.ref.path)?.header.guid ?? []), request.typeGuid],
          (content, asset) => {
            if (asset.header.guid === request.typeGuid) return changedTypePayload(content, request) as typeof content | null;
            const result = rewriter(content, asset.path);
            // An open tab's Map keys are counted from its current content below.
            if (!openPaths.has(asset.path)) keptMapKeys += result.keptMapKeys;
            return result.content as typeof content | null;
          },
          {
            beforeWrite: (paths) => {
              assertFilesChangeable(documentService.getAuthoringLock());
              if (paths.every((path) => path === typePath) && openChanges.length === 0) throw NOTHING_TO_REWRITE;
              const locked = new Set([...paths, ...openChanges.map((doc) => doc.ref.path), ...(typeTab ? [typeTab.ref.path] : [])]);
              for (const path of locked) {
                const error = sourceControlRef.current.refuseIfTheirs(path);
                if (error) throw new Error(`${path}: ${error}`);
              }
            },
          },
        );
      } catch (error) {
        if (error !== NOTHING_TO_REWRITE) throw error;
        // No document holds the member now, but a step recorded earlier can.
        dropMemberHistory();
        if (change.kind === "removeEnumMember") await retireRewrittenHistory(new Set([request.typeDocumentId]));
        bump();
        return { assets: 0, keptMapKeys: 0 };
      }
      // The rewrite is the editor's own write, not an external change.
      await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot);
      for (const open of loaded()) keptMapKeys += rewriter(open.content, open.ref.path).keptMapKeys;
      // Open tabs follow, as after a rename. The type's own tab made this edit: only its saved content changes.
      const rewritten = followFileRewrite((content, doc) => ((doc.id === request.typeDocumentId
        ? changedTypePayload(content, request)
        : rewriter(content, doc.ref.path).content) ?? content) as DocumentContent);
      // Not undoable, as an asset rename: old edit commands must not bring the old values back, nor an Enum's tab the
      // member without them. A Structure field's delete stays its tab's own Undo step.
      if (change.kind === "removeEnumMember") rewritten.add(request.typeDocumentId);
      else rewritten.delete(request.typeDocumentId);
      await retireRewrittenHistory(rewritten);
      dropMemberHistory();
      if (change.kind === "removeStructField") await journalRewritten(new Set([request.typeDocumentId]));
      bump();
      const users = new Set([...written.filter((path) => path !== typePath), ...openChanges.map((doc) => doc.ref.path)]);
      return { assets: users.size, keptMapKeys };
    } finally {
      if (documentService.getDirtyDocuments().length || projectSaveState.current.isDirty(projectDocumentRef.current)) scheduleDebouncedSave();
    }
  }), [bump, cancelDebouncedSave, captureMtimeSnapshot, documentService, dropHistoryHolding, enqueueProjectWrite, followFileRewrite, journalRewritten, projectService, retireRewrittenHistory, scheduleDebouncedSave, projectDocumentRef, projectSaveState, sourceControlRef]);

  const renameAsset = useCallback((guid: string, newName: string) => enqueueProjectWrite(async () => {
    cancelDebouncedSave();
    try {
      const registry = projectService.registry;
      const before = registry?.getByGuid(guid);
      if (!registry || !before) throw new Error("The asset is unavailable.");
      const nextPath = registry.renamedAssetPath(guid, newName, { classIdTaken: isEngineClassId });
      const replacements: ClassAssetReplacement[] = isClassAssetType(before.header.type)
        ? [{ guid, classId: classIdFromClassAsset(before), replacement: { guid, classId: classIdFromClassAsset({ ...before, path: nextPath }) } }]
        : [];
      // Read before the rename: the tabs still hold values typed by the Classes' ids of now.
      const typesOf = storedValueTypes(registry, documentService.getOpenDocumentsOrdered());
      const openChanges = documentService.getOpenDocumentsOrdered().flatMap((doc) => {
        if (!doc.content || !isAssetDocumentKind(doc.ref.kind) || doc.ref.kind === "trace") return [];
        // An unsaved draft too: the tab follows the rename from what it holds now.
        refuseUnfollowedCodeClassName(doc.ref.path, doc.content, replacements, typesOf(doc.ref.path));
        const walked = replaceClassAssetReferences(doc.content, replacements, typesOf(doc.ref.path));
        if (!walked.changed) return [];
        const asset = registry.getByPath(doc.ref.path);
        if ((asset && registry.getRoot(asset.rootId)?.readOnly) || isPluginDocumentReadOnly(projectService.plugins, doc.ref.path)) {
          throw new Error(`${doc.ref.path} is read-only and still references this Class.`);
        }
        return [{ doc }];
      });
      const renamed = await projectService.renameAsset(guid, newName, {
        beforeWrite: async (paths) => {
          for (const path of new Set([...paths, ...openChanges.map(({ doc }) => doc.ref.path)])) {
            const error = sourceControlRef.current.refuseIfTheirs(path);
            if (error) throw new Error(error);
          }
          const projectGuid = projectService.guid;
          if (!projectGuid || openChanges.length === 0) return;
          const at = new Date().toISOString();
          for (const { doc } of openChanges) {
            const checkpoint = journalCheckpointLine(doc.id, doc.content, at);
            checkpoint.command.assetGuid = registry.getByPath(doc.ref.path)?.header.guid;
            checkpoint.command.classReferences = replacements.map(({ guid: classGuid, classId }) => ({ guid: classGuid, classId }));
            journalBuffer.append(projectGuid, checkpoint);
          }
          // Snapshots still name the old Class. Recovery resolves GUIDs against
          // disk, so a failed rename cannot leave rewritten recovery content.
          await journalBuffer.flush(projectGuid, { rejectOnError: true });
        },
      });
      // The rename moved files and may have rewritten project.json: neither is external.
      await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot);
      // Every open tab, from its current content: an edit or a first read
      // while the rename wrote can add a reference the walk above missed.
      const rewritten = new Set([...openChanges.map(({ doc }) => doc.id), ...followFileRewrite((content, doc) => {
        const walked = replaceClassAssetReferences(content, replacements, typesOf(doc.ref.path));
        return walked.changed ? walked.value : content;
      })]);
      // Content Browser file operations are not undoable. Old edit commands,
      // also those of a tab closed meanwhile, must not reintroduce the Class
      // id that no longer exists.
      for (const id of rewritten) editSessionRef.current.dropDocument(id);
      dropHistoryHolding(new Set(replacements.flatMap(({ classId, replacement }) => replacement?.classId === classId ? [] : [classId])));
      // The checkpoints above guard the rename until it lands. A referrer the rename left clean holds what its file now
      // holds, so its records (the checkpoint included) are retired: otherwise the next open offers to recover a saved file.
      const journalGuid = projectService.guid;
      if (journalGuid) {
        const at = new Date().toISOString();
        let retired = false;
        for (const id of rewritten) {
          if (documentService.getDocument(id)?.dirty !== false) continue;
          journalBuffer.append(journalGuid, journalDiscardLine(id, at));
          retired = true;
        }
        // Written before the rename reports done, as its checkpoints were: a reload right after must not find them alone.
        if (retired) await journalBuffer.flush(journalGuid);
      }
      // The registry stamped the file's payload name; an open tab follows it, without the history that holds the old one.
      const retitled = new Set<string>();
      for (const doc of documentService.getOpenDocumentsOrdered()) {
        if ((doc.ref.path === before.path || doc.ref.path === renamed.path) && documentService.applyAssetRename(doc.id, renamed.header.name)) retitled.add(doc.id);
      }
      await retireRewrittenHistory(retitled);
      await followCodeSources();
      const current = projectDocumentRef.current;
      if (current && replacements.length) {
        const settings = replaceClassAssetReferences(current.settings, replacements);
        if (settings.changed) setProjectDocument({ ...current, settings: settings.value });
      }
      bump();
      return renamed;
    } finally {
      if (documentService.getDirtyDocuments().length || projectSaveState.current.isDirty(projectDocumentRef.current)) scheduleDebouncedSave();
    }
  }), [bump, cancelDebouncedSave, captureMtimeSnapshot, documentService, dropHistoryHolding, enqueueProjectWrite, followCodeSources, followFileRewrite, journalBuffer, projectService, retireRewrittenHistory, scheduleDebouncedSave, setProjectDocument, editSessionRef, projectDocumentRef, projectSaveState, sourceControlRef]);

  const repairAfterAssetDelete = useCallback(
    (
      deletedGuids: ReadonlySet<string>,
      deletedClassNames: ReadonlySet<string> = new Set(),
      onProgress?: (currentName: string) => Promise<void>,
      deletedFolders: readonly string[] = [],
    ) => enqueueProjectWrite(async () => {
      const schemas = collectGraphTypeSchemas();
      const definitionFields = (guid: string) => schemas.structs?.[guid]?.fields;
      const unrepaired = await projectService.clearDeletedAssetReferences(deletedGuids, {
        deletedClassNames,
        onProgress,
        // A referrer someone else has locked keeps its reference and is reported with the others.
        refuse: (path) => lockedWriteRefusal(sourceControlRef.current, path),
      });
      const kept = new Set(unrepaired.map((entry) => entry.path));
      // Not undoable, as an asset rename: Undo must not bring a deleted asset's reference back.
      await retireRewrittenHistory(followFileRewrite((content) => {
        const walked = clearDeletedAssetRefs(content, deletedGuids, deletedClassNames, definitionFields);
        return walked.changed ? walked.value : content;
      }, (path) => !kept.has(path)));
      dropHistoryHolding(new Set([...deletedGuids, ...deletedClassNames]));
      await followCodeSources();
      const current = projectDocumentRef.current;
      await onProgress?.("Refreshing Assets");
      await projectService.remountRegistry();
      // The subclasses of a deleted Class have another parent now: their open instances drop its rows.
      if (deletedClassNames.size > 0) await syncPrefabInstances();
      const paths = projectService.registry?.listDocumentPaths({
        rootId: "project",
      });
      if (current) {
        await onProgress?.("Saving Project");
        const cleared = clearDeletedRefsFromProjectSettings(
          current.settings,
          deletedGuids,
          deletedClassNames,
        ).value;
        const settings = {
          ...cleared,
          alwaysPackageFolders: removeAlwaysPackageFolders(cleared.alwaysPackageFolders, deletedFolders),
        };
        const next = {
          ...current,
          settings,
          ...(paths ? { scenes: paths.scenes, graphs: paths.graphs } : {}),
        };
        setProjectDocument(next);
        captureAllLayouts();
        await writeProjectInQueue(next);
      }
      bump();
      // Everything else is repaired first; the delete then reports what was not.
      if (unrepaired.length > 0) {
        const cause = unrepaired[0]!.error;
        throw new Error(
          `References to the deleted assets remain in ${unrepaired.map((entry) => entry.path).join(", ")}: ${cause instanceof Error ? cause.message : String(cause)}`,
          { cause },
        );
      }
    }),
    [
      bump,
      captureAllLayouts,
      collectGraphTypeSchemas,
      dropHistoryHolding,
      enqueueProjectWrite,
      followCodeSources,
      followFileRewrite,
      projectService,
      retireRewrittenHistory,
      setProjectDocument,
      projectDocumentRef,
      sourceControlRef,
      syncPrefabInstances,
      writeProjectInQueue,
    ],
  );

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "repathDocument"
      | "renameAsset"
      | "replaceClassReferencesBeforeDelete"
      | "repairAfterAssetDelete"
      | "rewriteTypeMemberValues"
      | "writeAudioClipChunk"
      | "removeAudioClipChunk"
    > => ({
      repathDocument,
      renameAsset,
      replaceClassReferencesBeforeDelete,
      repairAfterAssetDelete,
      rewriteTypeMemberValues,
      writeAudioClipChunk,
      removeAudioClipChunk,
    }),
    [
      repathDocument,
      renameAsset,
      replaceClassReferencesBeforeDelete,
      repairAfterAssetDelete,
      rewriteTypeMemberValues,
      writeAudioClipChunk,
      removeAudioClipChunk,
    ],
  );

  return { actions, dropHistoryHolding, retireRewrittenHistory };
}
