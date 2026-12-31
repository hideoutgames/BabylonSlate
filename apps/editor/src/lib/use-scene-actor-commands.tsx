import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import { actorSubtrees, isSceneWorkspaceKind, type SerializedScene } from "@haptic/core";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { useDocumentActions, useOpenDocument } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { useKeybindCommand } from "../context/keybind-context";
import { useSceneEditing } from "../context/scene-editing-context";
import { getAppSettingsSnapshot } from "../context/app-settings-context";
import { addNewSceneActors } from "./new-actor-z-order";
import { duplicateSceneActors, withoutSceneActors } from "./place-actors";
import { copySceneActors, copySceneAttachments, pasteSceneActors } from "./scene-actor-clipboard";

export interface SceneActorCommands {
  copyActors: (ids: readonly string[]) => void;
  pasteActors: () => Promise<void>;
  canPaste: boolean;
  /**
   * Duplicates the actors and their attached children as one group (references between them point at the copies) and
   * selects the copies of `ids`.
   */
  duplicateActors: (ids: readonly string[]) => void;
  /** Deletes the actors and their attached children as one change. */
  removeActors: (ids: readonly string[]) => void;
  /**
   * Delete from `actorId`'s menu or a Delete key press: with several actors
   * selected it asks whether to delete them all or only `actorId`.
   */
  deleteActor: (actorId: string) => void;
  /** The delete choice dialog; render it once in the surface that uses these commands. */
  deleteDialog: ReactNode;
}

/**
 * The Scene or Scene Layer actor edits behind Copy, Paste, Duplicate and
 * Delete, and their keys. Each surface that edits the selection (Outliner,
 * Viewport) calls it once with its own focus region, so a key acts only where
 * the keyboard focus is; `onDeleteWithoutActors` handles Delete with no actor
 * selected (the Outliner's folders).
 */
export function useSceneActorCommands({
  focusWithinRef,
  enabled = true,
  onDeleteWithoutActors,
}: {
  focusWithinRef: RefObject<Element | null>;
  enabled?: boolean | (() => boolean);
  onDeleteWithoutActors?: () => void;
}): SceneActorCommands {
  const { documentId } = useDocumentWorkspace();
  const { applySceneChange } = useDocumentActions();
  const { selectedActorIds, setSelectedActorIds } = useSceneEditing();
  const sessionState = useEditorSessionState();
  const doc = useOpenDocument(documentId);
  const scene = isSceneWorkspaceKind(doc?.ref.kind) ? (doc.content as SerializedScene | null) : null;
  const overlay = doc?.ref.kind === "scene-layer";
  // Handlers read the Scene when they run, so they keep their identity across Scene edits.
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const [, setClipboardRevision] = useState(0);
  const [deleteChoice, setDeleteChoice] = useState<{ actorId: string; selectedIds: string[] } | null>(null);

  const copyActors = useCallback((ids: readonly string[]) => {
    const currentScene = sceneRef.current;
    if (!currentScene || ids.length === 0) return;
    const copied = copySceneActors(currentScene, ids);
    sessionState.copyActors(copied, overlay, documentId, copySceneAttachments(currentScene, copied));
    setClipboardRevision((revision) => revision + 1);
  }, [sessionState, overlay, documentId]);

  const pasteActors = useCallback(async () => {
    const currentScene = sceneRef.current;
    if (!currentScene) return;
    const copies = pasteSceneActors(currentScene, sessionState.readCopiedActors(overlay), sessionState.readCopiedAttachments(documentId));
    if (copies.length === 0) return;
    const stack = getAppSettingsSnapshot().settings.viewportStackNewActors2D;
    const applied = await applySceneChange(documentId, addNewSceneActors(currentScene, copies, { copies: true, stack }));
    // As Duplicate does: a copy attached to another copy moves and deletes with it.
    const pasted = new Set(copies.map((copy) => copy.id));
    if (applied) setSelectedActorIds(copies.filter((copy) => !copy.parentId || !pasted.has(copy.parentId)).map((copy) => copy.id));
  }, [sessionState, overlay, applySceneChange, documentId, setSelectedActorIds]);

  const duplicateActors = useCallback((ids: readonly string[]) => {
    const currentScene = sceneRef.current;
    if (!currentScene || ids.length === 0) return;
    // In Scene order, which is the order a layout container places its children in.
    const sourceIds = actorSubtrees(currentScene, ids).map((actor) => actor.id);
    const copies = duplicateSceneActors(currentScene, sourceIds);
    if (copies.length === 0) return;
    const stack = getAppSettingsSnapshot().settings.viewportStackNewActors2D;
    void applySceneChange(documentId, addNewSceneActors(currentScene, copies, { copies: true, stack }));
    const copyOf = new Map(sourceIds.map((id, index) => [id, copies[index]?.id]));
    setSelectedActorIds(ids.flatMap((id) => copyOf.get(id) ?? []));
  }, [applySceneChange, documentId, setSelectedActorIds]);

  // The selection drops the deleted actors when the document changes (SceneEditingProvider).
  const removeActors = useCallback((ids: readonly string[]) => {
    const currentScene = sceneRef.current;
    setDeleteChoice(null);
    if (!currentScene) return;
    const doomed = new Set(actorSubtrees(currentScene, ids).map((actor) => actor.id));
    void applySceneChange(documentId, withoutSceneActors(currentScene, doomed));
  }, [applySceneChange, documentId]);

  const deleteActor = useCallback((actorId: string) => {
    if (selectedActorIds.length > 1) setDeleteChoice({ actorId, selectedIds: [...selectedActorIds] });
    else removeActors([actorId]);
  }, [removeActors, selectedActorIds]);

  const keys = { enabled: () => sceneRef.current !== null && (typeof enabled === "function" ? enabled() : enabled), focusWithinRef };
  useKeybindCommand("edit.copy", () => copyActors(selectedActorIds), keys);
  const edits = { ...keys, edits: true };
  useKeybindCommand("edit.paste", () => { void pasteActors(); }, edits);
  useKeybindCommand("edit.duplicate", () => duplicateActors(selectedActorIds), edits);
  useKeybindCommand("edit.delete", () => {
    const first = selectedActorIds[0];
    if (first) deleteActor(first);
    else onDeleteWithoutActors?.();
  }, edits);

  const deleting = deleteChoice ? scene?.actors.find((actor) => actor.id === deleteChoice.actorId) : undefined;
  const deleteDialog = deleteChoice && deleting ? (
    <AlertDialog open onOpenChange={(open) => { if (!open) setDeleteChoice(null); }}>
      <AlertDialogContent data-testid="delete-actors-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Scene Objects</AlertDialogTitle>
          <AlertDialogDescription>
            Delete all {deleteChoice.selectedIds.length} selected objects,
            or only {deleting.name}? Attached children are also deleted.
            Either choice can be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
          <AlertDialogAction size="sm" variant="outline" onClick={() => removeActors([deleting.id])}>
            Delete This Object
          </AlertDialogAction>
          <AlertDialogAction size="sm" onClick={() => removeActors(deleteChoice.selectedIds)}>
            Delete Selected ({deleteChoice.selectedIds.length})
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ) : null;

  return {
    copyActors,
    pasteActors,
    canPaste: sessionState.hasCopiedActors(overlay),
    duplicateActors,
    removeActors,
    deleteActor,
    deleteDialog,
  };
}
