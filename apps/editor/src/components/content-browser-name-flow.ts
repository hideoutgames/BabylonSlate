import {
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  contentEntryNameError,
  type AssetRegistry,
  type IndexedAsset,
} from "@haptic/assets";
import { caseOnlyNameMessage, safeFolderName } from "@haptic/core";
import { primeSoftKeyboard } from "@haptic/editor-kit";
import type { useDocumentActions, useSourceControl } from "../context/document-context";
import { fileChangeRefusal } from "../lib/file-change-refusal";
import { applyLockTransfers } from "../lib/source-control-file-ops";
import {
  freeFolderName,
  parentFolderPath,
  remapPathAfterFolderMove,
  takenFolderName,
  takenRenameName,
  type ContentBrowserTreeRow,
} from "../lib/content-browser-helpers";
import { contentBrowserFolderOps, type ContentBrowserRoot } from "../lib/plugin-ui";
import type { ContentBrowserGridItem, ContentBrowserTileHit } from "./content-browser-grid-tiles";
import type { ContentBrowserNameDialog, NameEntry } from "./content-browser-name-dialog";
import { remapFolderSelection } from "./content-browser-move-flow";

/** Starting name of a folder New Folder creates before it is renamed inline. */
export const NEW_FOLDER_NAME = "NewFolder";

/** Where a new folder's inline rename opens: its grid tile or its tree row. */
export type NewFolderPlace = "grid" | "tree";

/** What New Folder and Rename read from the Content Browser and act through. */
export interface ContentBrowserNameFlowDeps extends Pick<
  ReturnType<typeof useDocumentActions>,
  "getAuthoringLock" | "noteAssetsCreated" | "refreshAssetRegistry" | "renameAsset" | "repathProjectFolder"
> {
  /** Owned by the workspace, which also reads it to tell which operation dialog is open. */
  nameDialog: NameEntry | null;
  setNameDialog: Dispatch<SetStateAction<NameEntry | null>>;
  assetRegistry: AssetRegistry | null;
  allAssets: IndexedAsset[];
  referenceAssets: IndexedAsset[];
  existingFolderPaths: string[];
  browserRows: ContentBrowserTreeRow[];
  browserRoots: ContentBrowserRoot[];
  /** The open folder's tiles; Rename edits a listed tile in place. */
  gridItems: readonly ContentBrowserGridItem[];
  selectedFolderPath: string;
  setSelectedFolderPath: Dispatch<SetStateAction<string>>;
  setSelectedGuids: Dispatch<SetStateAction<Set<string>>>;
  setSelectedFolderPaths: Dispatch<SetStateAction<Set<string>>>;
  /** The open folder's content root and path, where New Folder writes. */
  selectedRoot: ReturnType<typeof contentBrowserFolderOps>;
  /** Expands the tree down to a folder so its row shows. */
  revealFolder: (path: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  operationError: string | null;
  setOperationError: (error: string | null) => void;
  refuseTheirsAssetPaths: (paths: string[]) => boolean;
  repairDocumentPath: (oldPath: string, newPath: string, type: string) => void;
  transferFolderLocks: (fromPath: string, nextFolder: string) => Promise<void>;
  sourceControl: ReturnType<typeof useSourceControl>["sourceControl"];
}

function isGridItem(items: readonly ContentBrowserGridItem[], target: ContentBrowserTileHit): boolean {
  return items.some((item) =>
    target.kind === "folder"
      ? item.kind === "folder" && item.path === target.path
      : item.kind === "asset" && item.asset.header.guid === target.guid,
  );
}

/**
 * New Folder (created as `NewFolder`, then renamed inline in its grid tile or
 * tree row), and Rename inline in a grid tile or tree row. The name dialog
 * takes a refused name, or a Rename whose tile the open folder does not list.
 */
export function useContentBrowserNameFlow(deps: ContentBrowserNameFlowDeps) {
  const {
    nameDialog,
    setNameDialog,
    assetRegistry,
    allAssets,
    existingFolderPaths,
    browserRows,
    browserRoots,
    gridItems,
    selectedFolderPath,
    setSelectedFolderPath,
    setSelectedGuids,
    setSelectedFolderPaths,
    selectedRoot,
    revealFolder,
    busy,
    setBusy,
    operationError,
    setOperationError,
    noteAssetsCreated,
    refreshAssetRegistry,
    renameAsset,
    repathProjectFolder,
    refuseTheirsAssetPaths,
    getAuthoringLock,
    repairDocumentPath,
    transferFolderLocks,
    sourceControl,
  } = deps;
  const [treeRenamingId, setTreeRenamingId] = useState<string | null>(null);
  /** A folder or asset in the open folder `parent`, renamed inline in its grid tile. */
  const [gridRenaming, setGridRenaming] = useState<{ target: ContentBrowserTileHit; parent: string } | null>(null);
  // Leaving the folder ends the rename; the item keeps its name.
  const gridRenamingTarget = gridRenaming?.parent === selectedFolderPath ? gridRenaming.target : null;

  /** "Already used", or, for a name that differs from the one there only by letter case, why that counts too. */
  const takenMessage = (kind: "asset" | "folder", typed: string, existing: string) =>
    existing === typed ? "That name is already used in this folder." : caseOnlyNameMessage(kind, existing);
  const nameEntryError = (entry: NameEntry): string | null => {
    const invalid = contentEntryNameError(entry.value);
    if (invalid) return invalid;
    if (entry.kind === "rename") {
      const asset = assetRegistry?.getByGuid(entry.guid);
      if (!asset) return null;
      // Only the shown name can be taken: the file name follows by the file-name rule, numbered on a collision.
      const taken = takenRenameName(allAssets, asset.path, entry.value);
      if (taken !== null) return takenMessage("asset", entry.value.trim(), taken);
      // The path the file would get, as Rename checks it (a path Windows cannot hold is refused).
      try {
        assetRegistry?.renamedAssetPath(entry.guid, entry.value);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return null;
    }
    const parent = parentFolderPath(entry.path);
    const taken = takenFolderName(existingFolderPaths, parent, entry.value, entry.path);
    // The folder itself is left out (`entry.path`): its own name in another case is a case-only rename of it.
    if (taken !== null) return takenMessage("folder", safeFolderName(entry.value), taken);
    const from = contentBrowserFolderOps(entry.path, browserRoots);
    if (from.readOnly) return null;
    const dest = contentBrowserFolderOps(parentFolderPath(entry.path, from.pathPrefix), browserRoots);
    return assetRegistry?.folderMoveError(from.rootId, from.relative, dest.relative, safeFolderName(entry.value)) ?? null;
  };
  /** A folder takes the name the file-name rule gives (`safeFolderName`); when that differs from the text, it is shown before the rename. */
  const nameEntryNote = (entry: NameEntry): string | null => {
    if (entry.kind !== "rename-folder" || !entry.value.trim()) return null;
    const safe = safeFolderName(entry.value);
    return safe !== entry.value.trim() ? `The folder is named ${safe}.` : null;
  };
  const nameDialogError = nameDialog ? nameEntryError(nameDialog) : null;
  const nameDialogNote = nameDialog && !nameDialogError ? nameEntryNote(nameDialog) : null;

  const submitNameEntry = useCallback(async (nameDialog: NameEntry) => {
    if (!assetRegistry || busy) return;
    setOperationError(null);
    setBusy(true);
    try {
      const refusal = fileChangeRefusal(getAuthoringLock());
      if (refusal) throw new Error(refusal);
      if (nameDialog.kind === "rename-folder") {
        const fromPath = nameDialog.path;
        const from = contentBrowserFolderOps(fromPath, browserRoots);
        if (from.readOnly) return;
        const destPath = parentFolderPath(fromPath, from.pathPrefix);
        const dest = contentBrowserFolderOps(destPath, browserRoots);
        if (!nameDialog.value.trim()) return;
        const newName = safeFolderName(nameDialog.value);
        const nextFolder = `${destPath}/${newName}`;
        const contained = allAssets.filter(
          (asset) =>
            asset.path === fromPath || asset.path.startsWith(`${fromPath}/`),
        );
        if (refuseTheirsAssetPaths(contained.map((asset) => asset.path))) {
          return;
        }
        await assetRegistry.moveFolder(
          from.rootId,
          from.relative,
          dest.relative,
          newName,
        );
        repathProjectFolder(fromPath, nextFolder);
        for (const asset of contained) {
          repairDocumentPath(
            asset.path,
            remapPathAfterFolderMove(asset.path, fromPath, nextFolder),
            asset.header.type,
          );
        }
        setSelectedFolderPath((current) =>
          remapPathAfterFolderMove(current, fromPath, nextFolder),
        );
        setSelectedFolderPaths((current) => remapFolderSelection(current, fromPath, nextFolder));
        await refreshAssetRegistry();
        setNameDialog(null);
        await transferFolderLocks(fromPath, nextFolder);
      } else if (nameDialog.kind === "rename") {
        const before = assetRegistry.getByGuid(nameDialog.guid);
        if (!before) return;
        if (refuseTheirsAssetPaths([before.path])) return;
        const renamed = await renameAsset(
          nameDialog.guid,
          nameDialog.value.trim(),
        );
        repairDocumentPath(before.path, renamed.path, renamed.header.type);
        await refreshAssetRegistry();
        setNameDialog(null);
        await applyLockTransfers(
          [{ from: before.path, to: renamed.path }],
          (path) => sourceControl.lockStateForPath(path),
          (from, to) => sourceControl.transferLock(from, to),
        );
      }
      setNameDialog(null);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [
    assetRegistry,
    busy,
    renameAsset,
    allAssets,
    refreshAssetRegistry,
    refuseTheirsAssetPaths,
    getAuthoringLock,
    repairDocumentPath,
    repathProjectFolder,
    browserRoots,
    sourceControl,
    transferFolderLocks,
    setBusy,
    setNameDialog,
    setOperationError,
    setSelectedFolderPath,
    setSelectedFolderPaths,
  ]);

  const confirmNameDialog = () => {
    if (!nameDialog || nameDialogError) return Promise.resolve();
    return submitNameEntry(nameDialog);
  };

  /**
   * Creates a free `NewFolder` (`NewFolder_1`, …) in the open folder, selects
   * it and opens its inline rename, like a new Class function.
   */
  const createFolder = useCallback(async (place: NewFolderPlace) => {
    if (!assetRegistry || busy || selectedRoot.readOnly) return;
    // The rename field mounts after the write, outside the tap: iOS would
    // focus it without its keyboard, so hold the keyboard open from here.
    primeSoftKeyboard();
    const name = freeFolderName(existingFolderPaths, selectedFolderPath, NEW_FOLDER_NAME);
    const relative = selectedRoot.relative ? `${selectedRoot.relative}/${name}` : name;
    const path = `${selectedRoot.pathPrefix}/${relative}`;
    setOperationError(null);
    setBusy(true);
    try {
      await assetRegistry.createFolder(selectedRoot.rootId, relative);
      // The mounted registry recorded the folder on write: no rescan.
      noteAssetsCreated();
      setSelectedGuids(new Set());
      setSelectedFolderPaths(new Set([path]));
      if (place === "tree") {
        revealFolder(path);
        setTreeRenamingId(path);
      } else {
        setGridRenaming({ target: { kind: "folder", path }, parent: selectedFolderPath });
      }
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [
    assetRegistry,
    busy,
    existingFolderPaths,
    noteAssetsCreated,
    revealFolder,
    selectedFolderPath,
    selectedRoot,
    setBusy,
    setOperationError,
    setSelectedFolderPaths,
    setSelectedGuids,
  ]);

  // Inline renames committed while another operation finishes (a previous
  // rename's registry refresh, an import) wait for it instead of being dropped.
  const [waitingRenames, setWaitingRenames] = useState<NameEntry[]>([]);
  useEffect(() => {
    if (busy || waitingRenames.length === 0) return;
    const [next, ...rest] = waitingRenames;
    setWaitingRenames(rest);
    // Checked again: the operation it waited for may have taken the name.
    if (nameEntryError(next!) || nameEntryNote(next!)) setNameDialog(next!);
    else void submitNameEntry(next!);
    // nameEntryError reads the same registry state submitNameEntry does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, waitingRenames, submitNameEntry]);

  /**
   * Inline renames commit directly; an invalid name reopens in the dialog with its error, and a folder
   * name the file-name rule changes reopens there with the name it gets, never changing silently.
   */
  const commitInlineRename = (entry: NameEntry) => {
    if (nameEntryError(entry) || nameEntryNote(entry)) setNameDialog(entry);
    else if (busy) setWaitingRenames((waiting) => [...waiting, entry]);
    else void submitNameEntry(entry);
  };

  const finishTreeRename = (id: string, name: string | null) => {
    setTreeRenamingId(null);
    if (name === null || !assetRegistry) return;
    const row = browserRows.find((item) => item.id === id);
    if (!row) return;
    if (row.kind === "folder") commitInlineRename({ kind: "rename-folder", path: row.path, value: name });
    else if (row.guid) commitInlineRename({ kind: "rename", guid: row.guid, value: name });
  };

  /**
   * Rename from a menu or the shortcut: inline in the item's grid tile, like a
   * new folder, or in the name dialog when the open folder does not list it.
   */
  const startRename = useCallback((target: ContentBrowserTileHit) => {
    if (isGridItem(gridItems, target)) {
      setGridRenaming({ target, parent: selectedFolderPath });
      return;
    }
    if (target.kind === "folder") {
      setNameDialog({ kind: "rename-folder", path: target.path, value: target.path.slice(target.path.lastIndexOf("/") + 1) });
      return;
    }
    const asset = assetRegistry?.getByGuid(target.guid);
    if (!asset) return;
    setNameDialog({
      kind: "rename",
      guid: target.guid,
      value: asset.header.name,
    });
  }, [assetRegistry, gridItems, selectedFolderPath, setNameDialog]);

  /** Cancelling or keeping the text leaves the name as it was. */
  const finishGridRename = (target: ContentBrowserTileHit, name: string | null) => {
    setGridRenaming(null);
    if (name === null || !assetRegistry) return;
    commitInlineRename(
      target.kind === "folder"
        ? { kind: "rename-folder", path: target.path, value: name }
        : { kind: "rename", guid: target.guid, value: name },
    );
  };

  const dialogProps: ComponentProps<typeof ContentBrowserNameDialog> = {
    nameDialog,
    setNameDialog,
    nameDialogError,
    nameDialogNote,
    operationError,
    busy,
    confirmNameDialog,
  };

  return {
    createFolder,
    treeRenamingId,
    setTreeRenamingId,
    finishTreeRename,
    startRename,
    gridRenamingTarget,
    finishGridRename,
    dialogProps,
  };
}
