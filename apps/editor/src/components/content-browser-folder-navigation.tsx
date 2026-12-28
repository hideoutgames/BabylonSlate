import { useMemo, type RefObject } from "react";
import { FolderPlusIcon, type LucideIcon } from "lucide-react";
import type { IndexedAsset } from "@haptic/assets";
import {
  ContextMenuOverlay,
  TreeFolderIcon,
  TreeView,
  TypeVisualIcon,
  useContextMenu,
  useContextMenuGesture,
  type TreeViewProps,
  type TypeVisual,
} from "@haptic/editor-kit";
import type { useKeybindings } from "../context/keybind-context";
import { isFolderTreeRoot, type ContentBrowserTreeRow } from "../lib/content-browser-helpers";
import { contentBrowserFolderOps, type ContentBrowserRoot } from "../lib/plugin-ui";
import type { ContentBrowserChangeStatuses, ContentBrowserTileLock } from "./content-browser-grid-tiles";
import { LockBadge, StatusMarker } from "./source-control-markers";
import { UnsavedMarker } from "./unsaved-marker";

/** True for a press on empty tree space: below the rows or beside them, not on a row. */
function isEmptyTreeTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !target.closest('[role="treeitem"]');
}

interface ContentBrowserFolderNavigationProps {
  touchSizing: boolean;
  keybinds: ReturnType<typeof useKeybindings>;
  busy: boolean;
  selectedRootWritable: boolean;
  /** Creates a folder in the open folder and renames it inline in the tree. */
  onNewFolder: () => void;
  browserRows: ContentBrowserTreeRow[];
  assetsByGuid: ReadonlyMap<string, IndexedAsset>;
  browserRoots: ContentBrowserRoot[];
  rootPrefixes: string[];
  /** Plugin content root icons, keyed by root path. */
  pluginRootIcons: ReadonlyMap<string, LucideIcon | undefined>;
  typeVisualFor: (asset: IndexedAsset) => TypeVisual;
  /** Locks of the asset rows, by path, as the tiles show them. */
  locks: Readonly<Record<string, ContentBrowserTileLock>>;
  /** Integrated mode's added and modified assets, as the tiles show them. */
  changes: ContentBrowserChangeStatuses;
  /** Asset paths whose rows show the unsaved "*", as the tiles do. */
  unsavedPaths: ReadonlySet<string>;
  treeSelectedId: string;
  treeSelectedIds: string[];
  onSelect: NonNullable<TreeViewProps["onSelect"]>;
  onToggleExpanded: (id: string) => void;
  onReparent: NonNullable<TreeViewProps["onReparent"]>;
  renamingId: string | null;
  onRenameRequest: (id: string) => void;
  onRenameDone: (id: string, name: string | null) => void;
  /** Opens an asset row's asset (double-click outside its name, or Enter), as its grid tile does. */
  onOpenAsset: (asset: IndexedAsset) => void;
  /** Opens a row's menu, the one its grid tile has; a content root's is the empty grid's. */
  onRowMenu: (row: ContentBrowserTreeRow, clientX: number, clientY: number) => void;
  /** Lets asset tiles dragged out of the grid drop onto the rows. */
  dropHandle: NonNullable<TreeViewProps["dropHandle"]>;
  /** The tree with the empty space under it. */
  areaRef: RefObject<HTMLDivElement | null>;
}

/**
 * The folder tree, for the desktop sidebar or the phone Folders sheet, with a
 * New Folder menu on its empty space (right-click or long press).
 */
export function ContentBrowserFolderNavigation({
  touchSizing,
  keybinds,
  busy,
  selectedRootWritable,
  onNewFolder,
  browserRows,
  assetsByGuid,
  browserRoots,
  rootPrefixes,
  pluginRootIcons,
  typeVisualFor,
  locks,
  changes,
  unsavedPaths,
  treeSelectedId,
  treeSelectedIds,
  onSelect,
  onToggleExpanded,
  onReparent,
  renamingId,
  onRenameRequest,
  onRenameDone,
  onOpenAsset,
  onRowMenu,
  dropHandle,
  areaRef,
}: ContentBrowserFolderNavigationProps) {
  const treeNodes = useMemo(
    () =>
      browserRows.map((row) => {
        const PluginGlyph = pluginRootIcons.get(row.id);
        const asset = row.guid ? assetsByGuid.get(row.guid) : undefined;
        const renamable =
          !isFolderTreeRoot(row.path, rootPrefixes) &&
          !contentBrowserFolderOps(row.path, browserRoots).readOnly;
        const lock = asset ? locks[asset.path] : undefined;
        const change = asset ? changes.get(asset.path) : undefined;
        return {
          id: row.id,
          label: row.label,
          renamable,
          ...(asset ? { renameValue: asset.header.name } : {}),
          depth: row.depth,
          hasChildren: row.hasChildren,
          expanded: row.expanded,
          icon:
            row.kind === "folder" ? (
              PluginGlyph ? <PluginGlyph /> : <TreeFolderIcon open={row.hasChildren && row.expanded} />
            ) : asset ? (
              <TypeVisualIcon visual={typeVisualFor(asset)} />
            ) : undefined,
          // Folders are never marked.
          ...(asset && unsavedPaths.has(asset.path) ? { labelSuffix: <UnsavedMarker /> } : {}),
          // Part of the row's name, as on its tile: Forest Modified, Rock Locked by Bob.
          ...(change || lock
            ? {
                preview: (
                  <span className="flex items-center gap-1">
                    {change ? <StatusMarker status={change} /> : null}
                    {lock ? <LockBadge state={lock.state} ownerName={lock.ownerName} size="sm" /> : null}
                  </span>
                ),
              }
            : {}),
        };
      }),
    [assetsByGuid, browserRoots, browserRows, changes, locks, pluginRootIcons, rootPrefixes, typeVisualFor, unsavedPaths],
  );

  const emptyMenuItems = useMemo(
    () => [
      {
        id: "new-folder",
        label: "New Folder",
        shortcut: keybinds.get("edit.newFolder")?.[0],
        icon: <FolderPlusIcon />,
        // Like the grid menu: a read-only root offers no action that would do nothing.
        disabled: busy || !selectedRootWritable,
        onSelect: onNewFolder,
      },
    ],
    [busy, keybinds, onNewFolder, selectedRootWritable],
  );
  const { menu, closeMenu, openMenuAt } = useContextMenu({ items: emptyMenuItems });
  const emptyBind = useContextMenuGesture({ exclusive: true, onMenu: (clientX, clientY) => openMenuAt(clientX, clientY) });

  return (
    <>
      <div
        ref={areaRef}
        className="min-h-0 flex-1"
        data-testid="content-browser-tree-area"
        onContextMenu={(event) => {
          if (isEmptyTreeTarget(event.target)) emptyBind.onContextMenu(event);
        }}
        onPointerDown={(event) => {
          if (isEmptyTreeTarget(event.target)) emptyBind.onPointerDown(event);
        }}
        onPointerMove={emptyBind.onPointerMove}
        onPointerUp={emptyBind.onPointerUp}
        onPointerCancel={emptyBind.onPointerCancel}
      >
        <TreeView
          aria-label="Folders"
          nodes={treeNodes}
          selectedId={treeSelectedId}
          selectedIds={treeSelectedIds}
          touchRows={touchSizing}
          onSelect={onSelect}
          onToggleExpanded={onToggleExpanded}
          onReparent={onReparent}
          dropHandle={dropHandle}
          renamingId={renamingId}
          onRenameRequest={onRenameRequest}
          onRenameDone={onRenameDone}
          onActivate={(id) => {
            // Folder rows have no activation; asset rows open like their tiles.
            const row = browserRows.find((candidate) => candidate.id === id);
            const asset = row?.guid ? assetsByGuid.get(row.guid) : undefined;
            if (asset) onOpenAsset(asset);
          }}
          onContextMenu={(id, clientX, clientY) => {
            const row = browserRows.find((candidate) => candidate.id === id);
            if (row) onRowMenu(row, clientX, clientY);
          }}
          emptyLabel="No Folders"
          data-testid="content-browser-folder-tree"
        />
      </div>
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
    </>
  );
}
