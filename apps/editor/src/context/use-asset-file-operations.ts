import { isClassAssetType } from "@haptic/core";
import { enumMemberId, structFieldKey } from "@haptic/scripting";
import { useCallback, useMemo, type RefObject } from "react";
import type { AssetDocumentKind, ProjectDocument } from "@haptic/core";
import { documentId, removeAlwaysPackageFolders, isAssetDocumentKind } from "@haptic/core";
import {
  clearDeletedAssetRefs,
  clearDeletedRefsFromProjectSettings,
  replaceClassAssetReferences,
  type ClassAssetReplacement,
} from "@haptic/assets";
import { journalCheckpointLine, journalDiscardLine, journalRepathLine, type EditSession } from "@haptic/edit";
import {
  classIdFromClassAsset,
  isEngineClassId,
} from "../lib/class-asset-lookup";
import { refreshMtimeSnapshotAfterEditorSave } from "../lib/external-change";
import type { JournalBuffer } from "../lib/journal-buffer";
import { lockedWriteRefusal } from "../lib/locked-writes";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import type { ProjectSaveState } from "../lib/project-save-state";
import type { DocumentService } from "../services/document-service";
import type { PlayContentService } from "../services/play-content-service";
import type { ProjectService } from "../services/project-service";
import type { SourceControlService } from "../services/source-control-service";
import { typeMemberValueRewriter, typedValueHolderGuids } from "../services/member-reference-scan";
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
  saveProjectNow: (next: ProjectDocument) => Promise<void>;
  /**
   * Brings the instances of every open Scene and Scene Layer up to their templates: a deleted Class
   * changes its subclasses' lineage, and a deleted Prefab leaves its instances unlinked.
   */
  syncPrefabInstances: () => Promise<void>;
}

/**
 * Asset file operations that reach open documents: rename and move (the one
 * repath path for tabs, Undo, journal and dock layouts), Class reference
 * replacement and delete repair. Every callback keeps its identity for the
 * provider's lifetime.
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
  saveProjectNow,
  syncPrefabInstances,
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
      }
      bump();
    },
    [
      bump,
      captureLayoutForId,
      documentService,
      journalBuffer,
      moveDockLayouts,
      projectService,
      editSessionRef,
    ],
  );

  /**
   * Tabs whose content a file operation rewrote (a reference repaired or
   * replaced): as for an asset rename, their Undo history is dropped, so no
   * old edit command brings back what the operation removed, and their journal
   * records are retired (a clean tab holds what its file holds) or replaced by
   * a checkpoint of the rewritten content (a dirty one).
   */
  const retireRewrittenHistory = useCallback(async (ids: ReadonlySet<string>) => {
    for (const id of ids) editSessionRef.current.dropDocument(id);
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
  }, [documentService, editSessionRef, journalBuffer, projectService]);

  const replaceClassReferencesBeforeDelete = useCallback(async (
    replacements: readonly ClassAssetReplacement[],
    deletingGuids: ReadonlySet<string>,
    onProgress?: (currentName: string) => Promise<void>,
  ) => {
    const registry = projectService.registry;
    const schemas = collectGraphTypeSchemas();
    const definitionFields = (guid: string) => schemas.structs?.[guid]?.fields;
    const openChanges = documentService.getOpenDocumentsOrdered().flatMap((doc) => {
      if (!isAssetDocumentKind(doc.ref.kind) || doc.ref.kind === "trace" || !doc.content) return [];
      const asset = registry?.getByPath(doc.ref.path);
      if (asset && deletingGuids.has(asset.header.guid)) return [];
      const walked = replaceClassAssetReferences(doc.content, replacements, definitionFields);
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
    // from their current content, so a failed Project Settings write below
    // cannot leave a tab whose next Save writes the old reference back.
    const rewritten = new Set<string>();
    for (const { doc } of openChanges) {
      const open = documentService.getDocument(doc.id);
      if (!open?.content) continue;
      const walked = replaceClassAssetReferences(open.content, replacements, definitionFields);
      if (!walked.changed) continue;
      documentService.applyFileRewrite(open.id, walked.value);
      rewritten.add(open.id);
    }
    await retireRewrittenHistory(rewritten);
    bump();
    const current = projectDocumentRef.current;
    if (current) {
      const settings = replaceClassAssetReferences(current.settings, replacements);
      if (settings.changed) {
        await onProgress?.("Project Settings");
        const next = { ...current, settings: settings.value };
        await saveProjectNow(next);
        setProjectDocument(next);
      }
    }
  }, [bump, collectGraphTypeSchemas, documentService, projectService, retireRewrittenHistory, saveProjectNow, setProjectDocument, projectDocumentRef, sourceControlRef]);

  const rewriteTypeMemberValues = useCallback((request: TypeMemberValuesRewrite) => enqueueProjectWrite(async () => {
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
        if (error === NOTHING_TO_REWRITE) return { assets: 0, keptMapKeys: 0 };
        throw error;
      }
      // The rewrite is the editor's own write, not an external change.
      await refreshMtimeSnapshotAfterEditorSave(captureMtimeSnapshot);
      // Open tabs follow from their current content, unsaved edits included, as after a rename.
      const rewritten = new Set<string>();
      for (const open of loaded()) {
        const result = rewriter(open.content, open.ref.path);
        keptMapKeys += result.keptMapKeys;
        if (result.content === null) continue;
        documentService.applyFileRewrite(open.id, result.content as NonNullable<typeof open.content>);
        rewritten.add(open.id);
      }
      const typeOpen = documentService.getDocument(request.typeDocumentId);
      const typeNext = changedTypePayload(typeOpen?.content, request);
      if (typeOpen && typeNext) documentService.applyFileRewrite(typeOpen.id, typeNext as NonNullable<typeof typeOpen.content>);
      // Not undoable, as an asset rename: old edit commands must not bring the old values back.
      await retireRewrittenHistory(rewritten);
      bump();
      const users = new Set([...written.filter((path) => path !== typePath), ...openChanges.map((doc) => doc.ref.path)]);
      return { assets: users.size, keptMapKeys };
    } finally {
      if (documentService.getDirtyDocuments().length || projectSaveState.current.isDirty(projectDocumentRef.current)) scheduleDebouncedSave();
    }
  }), [bump, cancelDebouncedSave, captureMtimeSnapshot, documentService, enqueueProjectWrite, projectService, retireRewrittenHistory, scheduleDebouncedSave, projectDocumentRef, projectSaveState, sourceControlRef]);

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
      const schemas = collectGraphTypeSchemas();
      const definitionFields = (definitionGuid: string) => schemas.structs?.[definitionGuid]?.fields;
      const openChanges = documentService.getOpenDocumentsOrdered().flatMap((doc) => {
        if (!doc.content || !isAssetDocumentKind(doc.ref.kind) || doc.ref.kind === "trace") return [];
        const walked = replaceClassAssetReferences(doc.content, replacements, definitionFields);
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
      const rewritten = new Set(openChanges.map(({ doc }) => doc.id));
      for (const open of documentService.getOpenDocumentsOrdered()) {
        if (!open.content || !isAssetDocumentKind(open.ref.kind) || open.ref.kind === "trace") continue;
        const walked = replaceClassAssetReferences(open.content, replacements, definitionFields);
        if (!walked.changed) continue;
        documentService.applyFileRewrite(open.id, walked.value);
        rewritten.add(open.id);
      }
      // Content Browser file operations are not undoable. Old edit commands,
      // also those of a tab closed meanwhile, must not reintroduce the Class
      // id that no longer exists.
      for (const id of rewritten) editSessionRef.current.dropDocument(id);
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
      // The registry stamped the file's payload name; an open tab follows it.
      for (const doc of documentService.getOpenDocumentsOrdered()) {
        if (doc.ref.path === before.path || doc.ref.path === renamed.path) documentService.applyAssetRename(doc.id, renamed.header.name);
      }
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
  }), [bump, cancelDebouncedSave, captureMtimeSnapshot, collectGraphTypeSchemas, documentService, enqueueProjectWrite, journalBuffer, projectService, scheduleDebouncedSave, setProjectDocument, editSessionRef, projectDocumentRef, projectSaveState, sourceControlRef]);

  const repairAfterAssetDelete = useCallback(
    async (
      deletedGuids: ReadonlySet<string>,
      deletedClassNames: ReadonlySet<string> = new Set(),
      onProgress?: (currentName: string) => Promise<void>,
      deletedFolders: readonly string[] = [],
      authoredParents: ReadonlySet<string> = new Set(),
    ) => {
      const schemas = collectGraphTypeSchemas();
      const definitionFields = (guid: string) => schemas.structs?.[guid]?.fields;
      // Open Classes that fall back to Object from a deleted Class with authored components, read before the repair.
      const leavingAuthoredLineage = new Set((projectService.registry?.list() ?? [])
        .filter((asset) => asset.header.type === "Class" && authoredParents.has(asset.header.parentClass ?? ""))
        .map((asset) => asset.path));
      const unrepaired = await projectService.clearDeletedAssetReferences(deletedGuids, {
        deletedClassNames,
        authoredParents,
        onProgress,
        // A referrer someone else has locked keeps its reference and is reported with the others.
        refuse: (path) => lockedWriteRefusal(sourceControlRef.current, path),
      });
      const repaired = new Set<string>();
      for (const doc of documentService.getOpenDocumentsOrdered()) {
        if (!isAssetDocumentKind(doc.ref.kind) || !doc.content) continue;
        await onProgress?.(doc.ref.path);
        const walked = clearDeletedAssetRefs(
          doc.content,
          deletedGuids,
          deletedClassNames,
          definitionFields,
        );
        if (doc.ref.kind === "graph" && leavingAuthoredLineage.has(doc.ref.path) &&
          !Array.isArray((walked.value as { components?: unknown }).components)) {
          documentService.applyFileRewrite(doc.id, { ...(walked.value as object), components: [] } as typeof doc.content);
          repaired.add(doc.id);
          continue;
        }
        if (!walked.changed) continue;
        documentService.applyFileRewrite(doc.id, walked.value);
        repaired.add(doc.id);
      }
      // Not undoable, as an asset rename: Undo must not bring a deleted asset's reference back.
      await retireRewrittenHistory(repaired);
      const current = projectDocumentRef.current;
      await onProgress?.("Refreshing Assets");
      await projectService.remountRegistry();
      // The subclasses of a deleted Class now inherit from Object: their open instances drop its rows.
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
        await saveProjectNow(next);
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
    },
    [
      bump,
      captureAllLayouts,
      collectGraphTypeSchemas,
      documentService,
      projectService,
      retireRewrittenHistory,
      saveProjectNow,
      setProjectDocument,
      projectDocumentRef,
      sourceControlRef,
      syncPrefabInstances,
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
    > => ({
      repathDocument,
      renameAsset,
      replaceClassReferencesBeforeDelete,
      repairAfterAssetDelete,
      rewriteTypeMemberValues,
    }),
    [
      repathDocument,
      renameAsset,
      replaceClassReferencesBeforeDelete,
      repairAfterAssetDelete,
      rewriteTypeMemberValues,
    ],
  );

  return { actions };
}
