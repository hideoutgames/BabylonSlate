import { normalizeFontPayload } from "@haptic/assets";
import { isClassAssetType } from "@haptic/core";
import { useCallback, useLayoutEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { FolderPlusIcon, Grid2x2Icon, PlusIcon, UploadIcon } from "lucide-react";
import {
  documentationMenuItem,
  useContextMenu,
  useContextMenuGesture,
  useDocumentation,
  type ContextMenuItem,
} from "@haptic/editor-kit";
import {
  canAssignSkeleton,
  canRetargetSelectedAssets,
  classDocumentShowsPrefab,
  classIdFromClassAsset,
  contentBrowserContextActions,
  CONVERT_TO_2D_ACTIONS,
  isFolderTreeRoot,
} from "../lib/content-browser-helpers";
import { codeExternalEditorHost } from "../lib/code-external-editor";
import { contentBrowserFolderOps } from "../lib/plugin-ui";
import { parentFolderPath, type ContentBrowserTreeRow } from "../lib/content-browser-tree";
import { msdfAtlasWriteBlocker } from "../lib/font-msdf-atlas";
import { isNewClassParentAllowed } from "../lib/create-project-asset";
import { assetHasThumbnail } from "../lib/thumbnail-jobs";
import { contentBrowserTileMenuItems, type ContentBrowserTileMenuDeps } from "./content-browser-tile-menu";
import { useExtensionMenuItems } from "./use-extension-menu-items";

/** The actions that change or add files where the chosen items are, which a read-only root refuses. */
const FILE_CHANGE_ACTIONS: ReadonlySet<string> = new Set(["duplicate", "rename", "move", "copy", "delete"]);

/** What the asset, folder and empty-grid menus and the selection shortcuts read and act through. */
export interface ContentBrowserContextMenusDeps extends ContentBrowserTileMenuDeps {
  selectedRootWritable: boolean;
  /** Opens a folder in the grid. */
  setSelectedFolderPath: Dispatch<SetStateAction<string>>;
  /** Whether the folder tree has keyboard focus: its open folder is then what a shortcut acts on without a selection. */
  folderTreeFocused: () => boolean;
  selectedGuids: Set<string>;
  selectedFolderPaths: Set<string>;
  setSelectedGuids: Dispatch<SetStateAction<Set<string>>>;
  setSelectedFolderPaths: Dispatch<SetStateAction<Set<string>>>;
  openNewAssetMenu: (anchor?: { x: number; y: number } | null) => void;
  /** Creates a folder in the open folder and renames it inline in the grid. */
  onNewFolder: () => void;
  handleImport: () => Promise<void>;
  /** The **Source Control** submenu for a selection of assets, built as the menu opens; null while it is Off. */
  /** Opens the inline name editor on a folder tree row. */
  startTreeRename: (rowId: string) => void;
  sourceControlMenu: (guids: readonly string[]) => ContextMenuItem | null;
  /** Select mode is on: the tile menu offers no **Select**. */
  selecting: boolean;
}

/**
 * The asset and folder context menus, the empty-grid menu (right-click or
 * long press), and the selection actions the keyboard shortcuts run.
 */
/**
 * Convert to 2D, for Textures alone: a Sprite per Texture, one Sprite Animation with a frame per Texture (in name
 * order), and a Sheet Sprite Animation per Texture.
 */
function convertTo2DSubmenu(items: readonly ContextMenuItem[], count: number): ContextMenuItem {
  const labels: Record<(typeof CONVERT_TO_2D_ACTIONS)[number], string> = {
    "create-sprite": count > 1 ? "Create Sprites" : "Create Sprite",
    "create-sprite-animation": "Create Animation",
    "create-sheet-animation": count > 1 ? "Create Sheet Animations" : "Create Sheet Animation",
  };
  return {
    type: "submenu",
    id: "convert-to-2d",
    label: "Convert to 2D",
    icon: <Grid2x2Icon />,
    items: CONVERT_TO_2D_ACTIONS.flatMap((id) => {
      const item = items.find((entry) => entry.id === id);
      return item && item.type !== "submenu" && item.type !== "separator" && item.type !== "checkbox" ? [{ ...item, label: labels[id] }] : [];
    }),
  };
}

export function useContentBrowserContextMenus(deps: ContentBrowserContextMenusDeps) {
  const {
    menuTargetGuidsRef,
    menuTargetFoldersRef,
    assetRegistry,
    sourceControl,
    projectGuid,
    projectDocument,
    thumbnailsEnabled,
    selectedFolderPath,
    browserRoots,
    rootPrefixes,
    busy,
    keybinds,
    importAbortRef,
    openOrFocusDocument,
    setImportErrors,
    updateImportProgress,
    setImportProgress,
    refreshAssetRegistry,
    noteAssetsCreated,
    setBusy,
    setOperationError,
    setCreateNotice,
    folderAssetCount,
    runCopySteps,
    startRename: startGridRename,
    startTreeRename,
    setRetargetPickerOpen,
    setAssignSkeletonPickerOpen,
    openMoveForSnapshot,
    setReferenceGuid,
    requestDeleteSnapshot,
    selectedRootWritable,
    setSelectedFolderPath,
    folderTreeFocused,
    classParentOf,
    getOpenDocuments,
    selectedGuids,
    selectedFolderPaths,
    setSelectedGuids,
    setSelectedFolderPaths,
    openNewAssetMenu,
    onNewFolder,
    handleImport,
    sourceControlMenu,
    requestMsdfGeneration,
    enterSelectMode,
    selecting,
  } = deps;
  /** The tree row the menu opened from, whose Rename edits the name there; null for a grid tile's menu. */
  const menuTreeRowRef = useRef<string | null>(null);
  const startRename = useCallback((target: Parameters<typeof startGridRename>[0]) => {
    if (menuTreeRowRef.current !== null) startTreeRename(menuTreeRowRef.current);
    else startGridRename(target);
  }, [startGridRename, startTreeRename]);
  const tileContextItems = useMemo(
    () => contentBrowserTileMenuItems({
      menuTargetGuidsRef,
      menuTargetFoldersRef,
      assetRegistry,
      sourceControl,
      projectGuid,
      projectDocument,
      thumbnailsEnabled,
      selectedFolderPath,
      browserRoots,
      rootPrefixes,
      busy,
      keybinds,
      importAbortRef,
      openOrFocusDocument,
      setImportErrors,
      updateImportProgress,
      setImportProgress,
      refreshAssetRegistry,
      noteAssetsCreated,
      setBusy,
      setOperationError,
      setCreateNotice,
      folderAssetCount,
      runCopySteps,
      startRename,
      setRetargetPickerOpen,
      setAssignSkeletonPickerOpen,
      openMoveForSnapshot,
      setReferenceGuid,
      requestDeleteSnapshot,
      classParentOf,
      getOpenDocuments,
      requestMsdfGeneration,
      enterSelectMode,
    }),
    [
      classParentOf,
      getOpenDocuments,
      requestMsdfGeneration,
      enterSelectMode,
      assetRegistry,
      sourceControl,
      busy,
      projectGuid,
      projectDocument,
      thumbnailsEnabled,
      folderAssetCount,
      runCopySteps,
      openMoveForSnapshot,
      openOrFocusDocument,
      noteAssetsCreated,
      refreshAssetRegistry,
      requestDeleteSnapshot,
      selectedFolderPath,
      browserRoots,
      rootPrefixes,
      setImportErrors,
      updateImportProgress,
      keybinds,
      menuTargetGuidsRef,
      menuTargetFoldersRef,
      importAbortRef,
      setImportProgress,
      setBusy,
      setOperationError,
      setCreateNotice,
      startRename,
      setRetargetPickerOpen,
      setAssignSkeletonPickerOpen,
      setReferenceGuid,
    ],
  );

  const { menu, closeMenu, openMenuAt } = useContextMenu({
    items: tileContextItems,
  });

  const emptyGridMenuPointRef = useRef<{ x: number; y: number } | null>(null);

  // Extension entries read what the menu was opened on when they run.
  const assetExtensionItems = useExtensionMenuItems("contentBrowser.asset", useCallback(() => ({
    assets: menuTargetGuidsRef.current.flatMap((guid) => {
      const asset = assetRegistry?.getByGuid(guid);
      return asset ? [{ path: asset.path, type: asset.header.type, name: asset.header.name, guid }] : [];
    }),
  }), [assetRegistry, menuTargetGuidsRef]));
  const folderExtensionItems = useExtensionMenuItems("contentBrowser.folder", useCallback(() => ({
    folders: [...menuTargetFoldersRef.current],
  }), [menuTargetFoldersRef]));
  const emptyExtensionItems = useExtensionMenuItems("contentBrowser.empty", useCallback(() => ({
    folder: selectedFolderPath,
  }), [selectedFolderPath]));

  // Disabled like the toolbar buttons, so a read-only root offers no action
  // that would then do nothing.
  const creationDisabled = busy || !selectedRootWritable;
  // Called as they are when an entry is chosen: the menu of a tree's root row opens that folder first.
  const creation = useRef({ onNewFolder, openNewAssetMenu, handleImport });
  useLayoutEffect(() => {
    creation.current = { onNewFolder, openNewAssetMenu, handleImport };
  });
  const folderCreationItems = useCallback(
    (disabled: boolean): ContextMenuItem[] => [
      {
        id: "new-folder",
        label: "New Folder",
        shortcut: keybinds.get("edit.newFolder")?.[0],
        icon: <FolderPlusIcon />,
        disabled,
        onSelect: () => creation.current.onNewFolder(),
      },
      {
        id: "new-asset",
        label: "New Asset",
        shortcut: keybinds.get("browser.newAsset")?.[0],
        icon: <PlusIcon />,
        disabled,
        onSelect: () => creation.current.openNewAssetMenu(emptyGridMenuPointRef.current),
      },
      {
        id: "import",
        label: "Import",
        shortcut: keybinds.get("browser.import")?.[0],
        icon: <UploadIcon />,
        disabled,
        onSelect: () => {
          void creation.current.handleImport();
        },
      },
      ...emptyExtensionItems,
    ],
    [emptyExtensionItems, keybinds],
  );
  const emptyGridItems = useMemo(() => folderCreationItems(creationDisabled), [creationDisabled, folderCreationItems]);
  const {
    menu: emptyGridMenu,
    closeMenu: closeEmptyGridMenu,
    openMenuAt: openEmptyGridMenuAt,
  } = useContextMenu({ items: emptyGridItems });
  const emptyGridBind = useContextMenuGesture({
    exclusive: true,
    onMenu: (clientX, clientY) => {
      closeMenu();
      emptyGridMenuPointRef.current = { x: clientX, y: clientY };
      openEmptyGridMenuAt(clientX, clientY);
    },
  });

  const selectionActionIds = useCallback(
    (guids: string[], folders: string[]) =>
      new Set<string>(
        contentBrowserContextActions({
          assetCount: guids.length,
          folderCount: folders.length,
          // One is enough: the jobs leave out the selected assets that have none.
          canGenerateThumbnails: Boolean(projectGuid && thumbnailsEnabled) && guids.some((guid) => {
            const asset = assetRegistry?.getByGuid(guid);
            if (!asset) return false;
            const type = asset.header.type;
            return type === "Class"
              ? classDocumentShowsPrefab(asset.header.parentClass, classParentOf)
              : assetHasThumbnail(asset.header);
          }),
          canOpenExternally: codeExternalEditorHost() !== null,
          singleAssetType:
            guids.length === 1 && folders.length === 0
              ? assetRegistry?.getByGuid(guids[0]!)?.header.type
              : undefined,
          assetTypes: guids.flatMap((guid) => {
            const type = assetRegistry?.getByGuid(guid)?.header.type;
            return type ? [type] : [];
          }),
          canCreateChildClass: (() => {
            const asset = guids.length === 1 ? assetRegistry?.getByGuid(guids[0]!) : undefined;
            return isClassAssetType(asset?.header.type) && isNewClassParentAllowed(classIdFromClassAsset(asset!), assetRegistry?.list() ?? []);
          })(),
          canGenerateMsdfAtlas: (() => {
            const asset = guids.length === 1 && folders.length === 0 ? assetRegistry?.getByGuid(guids[0]!) : undefined;
            if (asset?.header.type !== "Font") return false;
            const font = normalizeFontPayload(asset.header.payload, asset.header.name);
            return font.pixelSize === 0 && font.representations.source;
          })(),
          selecting,
          canAssignSkeleton: (() => {
            const asset = guids.length === 1 && folders.length === 0 ? assetRegistry?.getByGuid(guids[0]!) : undefined;
            return asset?.header.type === "Model" && canAssignSkeleton(asset.header.payload);
          })(),
          canRetarget: canRetargetSelectedAssets(
            guids.flatMap((guid) => {
              const asset = assetRegistry?.getByGuid(guid);
              if (!asset) return [];
              return [{ type: asset.header.type, payload: asset.header.payload }];
            }),
          ),
        }),
      ),
    [assetRegistry, classParentOf, projectGuid, selecting, thumbnailsEnabled],
  );

  /** The folder of a read-only root (an engine plugin, Engine Content) that holds one of these items, or null. */
  const readOnlyRootOf = useCallback(
    (guids: readonly string[], folders: readonly string[]): string | null => {
      const places = [...folders, ...guids.flatMap((guid) => {
        const path = assetRegistry?.getByGuid(guid)?.path;
        return path ? [parentFolderPath(path)] : [];
      })];
      return places.map((path) => contentBrowserFolderOps(path, browserRoots)).find((root) => root.readOnly)?.pathPrefix ?? null;
    },
    [assetRegistry, browserRoots],
  );
  /** Whether the selection holds something of a read-only root: Delete in the toolbar is off for it as in the menu. */
  const selectionReadOnly = useMemo(
    () => readOnlyRootOf([...selectedGuids], [...selectedFolderPaths]) !== null,
    [readOnlyRootOf, selectedFolderPaths, selectedGuids],
  );

  const docs = useDocumentation();
  const openSelectionMenu = useCallback(
    (
      clientX: number,
      clientY: number,
      extra: { guid?: string; folderPath?: string; treeRowId?: string },
    ) => {
      if (extra.folderPath && isFolderTreeRoot(extra.folderPath, rootPrefixes)) {
        return;
      }
      closeEmptyGridMenu();
      let guids = [...selectedGuids];
      let folders = [...selectedFolderPaths].filter(
        (path) => !isFolderTreeRoot(path, rootPrefixes),
      );
      if (extra.guid && !guids.includes(extra.guid)) {
        guids = [extra.guid];
        folders = [];
        setSelectedGuids(new Set(guids));
        setSelectedFolderPaths(new Set());
      }
      if (extra.folderPath && !folders.includes(extra.folderPath)) {
        guids = [];
        folders = [extra.folderPath];
        setSelectedGuids(new Set());
        setSelectedFolderPaths(new Set(folders));
      }
      menuTargetGuidsRef.current = guids;
      menuTargetFoldersRef.current = folders;
      menuTreeRowRef.current = extra.treeRowId ?? null;
      const actionIds = selectionActionIds(guids, folders);
      const items: ContextMenuItem[] = [];
      const readOnly = readOnlyRootOf(guids, folders) !== null;
      for (const item of tileContextItems) {
        // Textures alone gather their 2D conversions in one submenu, where the first of them would stand.
        if (item.id === CONVERT_TO_2D_ACTIONS[0] && actionIds.has("convert-to-2d")) {
          items.push(convertTo2DSubmenu(tileContextItems, guids.length));
          continue;
        }
        if (!actionIds.has(item.id)) continue;
        // A Font in a read-only root (Engine Content), or locked by someone else, keeps its atlas: as creation in a
        // read-only folder, disabled.
        if ((item.id === "generate-msdf-atlas" || item.id === "import-msdf-atlas") && assetRegistry
          && msdfAtlasWriteBlocker(assetRegistry, guids[0]!, sourceControl) !== null) {
          items.push({ ...item, disabled: true });
          continue;
        }
        // As the empty grid's menu: nothing that a read-only root would only refuse.
        if (readOnly && FILE_CHANGE_ACTIONS.has(item.id)) {
          items.push({ ...item, disabled: true });
          continue;
        }
        if (item.id === "generate-thumbnail") items.push({ ...item, label: guids.length === 1 ? "Generate Thumbnail" : "Generate Thumbnails" });
        else items.push(item);
      }
      let deleteIndex = items.findIndex((item) => item.id === "delete");
      // Source Control sits above Delete, for assets only; it reads the locks and changes as they are now.
      const lockMenu = folders.length === 0 ? sourceControlMenu(guids) : null;
      if (lockMenu) {
        items.splice(deleteIndex < 0 ? items.length : deleteIndex, 0, lockMenu);
        if (deleteIndex >= 0) deleteIndex += 1;
      }
      // One asset: its asset type's page, above Delete.
      const assetType = guids.length === 1 && folders.length === 0 ? assetRegistry?.getByGuid(guids[0]!)?.header.type : undefined;
      const documentation = assetType ? documentationMenuItem(docs, { kind: "assetType", type: assetType }) : null;
      if (documentation) {
        items.splice(deleteIndex < 0 ? items.length : deleteIndex, 0, documentation);
        if (deleteIndex >= 0) deleteIndex += 1;
      }
      if (deleteIndex > 0)
        items.splice(deleteIndex, 0, { type: "separator", id: "delete-separator" });
      // Extension entries apply to a selection of only assets or only folders.
      if (guids.length > 0 && folders.length === 0) items.push(...assetExtensionItems);
      if (folders.length > 0 && guids.length === 0) items.push(...folderExtensionItems);
      openMenuAt(clientX, clientY, items);
    },
    [
      assetExtensionItems,
      folderExtensionItems,
      assetRegistry,
      sourceControl,
      closeEmptyGridMenu,
      docs,
      openMenuAt,
      readOnlyRootOf,
      rootPrefixes,
      selectedFolderPaths,
      selectedGuids,
      tileContextItems,
      selectionActionIds,
      sourceControlMenu,
      menuTargetGuidsRef,
      menuTargetFoldersRef,
      setSelectedGuids,
      setSelectedFolderPaths,
    ],
  );

  const openTileMenu = useCallback(
    (guid: string, clientX: number, clientY: number) => {
      openSelectionMenu(clientX, clientY, { guid });
    },
    [openSelectionMenu],
  );

  const openFolderMenu = useCallback(
    (path: string, clientX: number, clientY: number) => {
      openSelectionMenu(clientX, clientY, { folderPath: path });
    },
    [openSelectionMenu],
  );

  /** A tree row's menu is its grid tile's; a content root has no tile, so its row opens it with the empty grid's menu. */
  const openTreeRowMenu = useCallback(
    (row: ContentBrowserTreeRow, clientX: number, clientY: number) => {
      if (!row.guid && isFolderTreeRoot(row.path, rootPrefixes)) {
        closeMenu();
        setSelectedFolderPath(row.path);
        setSelectedGuids(new Set());
        setSelectedFolderPaths(new Set());
        emptyGridMenuPointRef.current = { x: clientX, y: clientY };
        openEmptyGridMenuAt(clientX, clientY, folderCreationItems(busy || contentBrowserFolderOps(row.path, browserRoots).readOnly));
        return;
      }
      openSelectionMenu(clientX, clientY, { ...(row.guid ? { guid: row.guid } : { folderPath: row.path }), treeRowId: row.id });
    },
    [browserRoots, busy, closeMenu, folderCreationItems, openEmptyGridMenuAt, openSelectionMenu, rootPrefixes, setSelectedFolderPath, setSelectedFolderPaths, setSelectedGuids],
  );

  const runSelectionAction = (actionId: "duplicate" | "rename" | "delete" | "show-references") => {
    const guids = [...selectedGuids];
    // A folder a click in the tree only opened is not selected; its row still has the focus and the menu.
    const chosen = guids.length + selectedFolderPaths.size === 0 && folderTreeFocused() ? [selectedFolderPath] : [...selectedFolderPaths];
    const folders = chosen.filter(
      (path) => !isFolderTreeRoot(path, rootPrefixes),
    );
    if (guids.length + folders.length === 0) return;
    if (!selectionActionIds(guids, folders).has(actionId)) return;
    const readOnly = FILE_CHANGE_ACTIONS.has(actionId) ? readOnlyRootOf(guids, folders) : null;
    if (readOnly) {
      setOperationError(`${readOnly} is read-only.`);
      return;
    }
    menuTargetGuidsRef.current = guids;
    menuTargetFoldersRef.current = folders;
    menuTreeRowRef.current = null;
    tileContextItems.find((item) => item.id === actionId)?.onSelect();
  };

  return {
    menu,
    closeMenu,
    emptyGridMenu,
    closeEmptyGridMenu,
    emptyGridBind,
    openTileMenu,
    openFolderMenu,
    openTreeRowMenu,
    runSelectionAction,
    selectionReadOnly,
  };
}
