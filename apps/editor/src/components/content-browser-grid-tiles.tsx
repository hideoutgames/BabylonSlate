import { memo, useCallback, type PointerEvent } from "react";
import type { LucideIcon } from "lucide-react";
import type { IndexedAsset } from "@haptic/assets";
import type { TypeVisual } from "@haptic/editor-kit";
import { contentBrowserTileStyle } from "../lib/content-browser-grid";
import { ContentBrowserAssetTile } from "./content-browser-asset-tile";
import { ContentBrowserFolderTile } from "./content-browser-folder-tile";

export type ContentBrowserGridItem =
  | { kind: "folder"; path: string; name: string }
  | { kind: "asset"; asset: IndexedAsset };

export type ContentBrowserTileHit =
  | { kind: "asset"; guid: string }
  | { kind: "folder"; path: string };

type TileSelectEvent = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

/**
 * Reference-stable tile handlers. Cells call them with their own identity, so
 * a memoized cell does not re-render when the workspace rebuilds its callbacks.
 */
export type ContentBrowserGridActions = {
  select: (hit: ContentBrowserTileHit, event: TileSelectEvent) => void;
  openFolder: (path: string) => void;
  openAsset: (asset: IndexedAsset) => void;
  openFolderMenu: (path: string, clientX: number, clientY: number) => void;
  openAssetMenu: (guid: string, clientX: number, clientY: number) => void;
  /** A press on an asset tile, which may turn into a drag. */
  pressAsset?: (guid: string, event: PointerEvent<HTMLElement>) => void;
  /** Ends a tile's inline rename with the new name, or null to keep it. */
  finishRename: (hit: ContentBrowserTileHit, name: string | null) => void;
};

export type ContentBrowserTileLock = {
  state: "mine" | "theirs";
  ownerName?: string;
};

/** Integrated mode: what the working copy changed about an asset since the last commit, by asset path. */
export type ContentBrowserChangeStatuses = ReadonlyMap<string, "added" | "modified">;

export type ContentBrowserGridTilesProps = {
  items: readonly ContentBrowserGridItem[];
  firstIndex: number;
  lastIndex: number;
  columnCount: number;
  height: number;
  selectedGuids: ReadonlySet<string>;
  selectedFolderPaths: ReadonlySet<string>;
  thumbnailUrls: Readonly<Record<string, string>>;
  /** Asset guids and paths with compile errors. */
  compileErrors: ReadonlySet<string>;
  /** Texture guids whose encode is running (memory only: their headers do not change). */
  encodingTextures: ReadonlySet<string>;
  /** Paths of never-saved assets and of assets with unsaved edits in an open tab. */
  unsavedPaths: ReadonlySet<string>;
  typeVisualFor: (asset: IndexedAsset) => TypeVisual;
  folderIcons: ReadonlyMap<string, LucideIcon | undefined>;
  sourceControlEnabled: boolean;
  /** Locks of mounted assets, keyed by asset path. */
  locks: Readonly<Record<string, ContentBrowserTileLock>>;
  /** Added and modified assets; one map per sync snapshot, read per mounted tile. */
  changes: ContentBrowserChangeStatuses;
  /** The tile showing an inline rename. */
  renaming: ContentBrowserTileHit | null;
  /** Select mode: every tile shows its selection mark. */
  selecting: boolean;
  /** Path of the tile Tab stops at. */
  tabStop: string | null;
  actions: ContentBrowserGridActions;
};

/**
 * Mounted Content Browser tiles inside the windowed spacer. Memoized so a
 * workspace render that leaves the grid inputs unchanged (typing ahead of the
 * deferred search, dialogs, menus) skips every tile.
 */
export const ContentBrowserGridTiles = memo(function ContentBrowserGridTiles({
  items,
  firstIndex,
  lastIndex,
  columnCount,
  height,
  selectedGuids,
  selectedFolderPaths,
  thumbnailUrls,
  compileErrors,
  encodingTextures,
  unsavedPaths,
  typeVisualFor,
  folderIcons,
  sourceControlEnabled,
  locks,
  changes,
  renaming,
  selecting,
  tabStop,
  actions,
}: ContentBrowserGridTilesProps) {
  const cells = [];
  const end = Math.min(lastIndex, items.length);
  for (let index = firstIndex; index < end; index++) {
    const item = items[index]!;
    if (item.kind === "folder") {
      cells.push(
        <FolderGridCell
          key={item.path}
          index={index}
          columnCount={columnCount}
          path={item.path}
          name={item.name}
          icon={folderIcons.get(item.path)}
          selected={selectedFolderPaths.has(item.path)}
          renaming={renaming?.kind === "folder" && renaming.path === item.path}
          selecting={selecting}
          tabStop={tabStop === item.path}
          actions={actions}
        />,
      );
      continue;
    }
    const { asset } = item;
    const guid = asset.header.guid;
    const lock = locks[asset.path];
    cells.push(
      <AssetGridCell
        key={guid}
        index={index}
        columnCount={columnCount}
        asset={asset}
        selected={selectedGuids.has(guid)}
        thumbnailUrl={thumbnailUrls[guid] ?? null}
        typeVisual={typeVisualFor(asset)}
        hasCompileError={compileErrors.has(guid) || compileErrors.has(asset.path)}
        encoding={encodingTextures.has(guid)}
        unsaved={unsavedPaths.has(asset.path)}
        sourceControlEnabled={sourceControlEnabled}
        lockState={lock?.state ?? null}
        lockOwnerName={lock?.ownerName}
        changeStatus={changes.get(asset.path) ?? null}
        renaming={renaming?.kind === "asset" && renaming.guid === guid}
        selecting={selecting}
        tabStop={tabStop === asset.path}
        actions={actions}
      />,
    );
  }
  return (
    <div className="relative" style={{ height }}>
      {cells}
    </div>
  );
});

const FolderGridCell = memo(function FolderGridCell({
  index,
  columnCount,
  path,
  name,
  icon,
  selected,
  renaming,
  selecting,
  tabStop,
  actions,
}: {
  index: number;
  columnCount: number;
  path: string;
  name: string;
  icon: LucideIcon | undefined;
  selected: boolean;
  renaming: boolean;
  selecting: boolean;
  tabStop: boolean;
  actions: ContentBrowserGridActions;
}) {
  const onSelect = useCallback(
    (event: TileSelectEvent) => actions.select({ kind: "folder", path }, event),
    [actions, path],
  );
  const onOpen = useCallback(() => actions.openFolder(path), [actions, path]);
  const onLongPressMenu = useCallback(
    (clientX: number, clientY: number) =>
      actions.openFolderMenu(path, clientX, clientY),
    [actions, path],
  );
  const onRenameDone = useCallback(
    (next: string | null) => actions.finishRename({ kind: "folder", path }, next),
    [actions, path],
  );
  return (
    <div style={contentBrowserTileStyle(index, columnCount)}>
      <ContentBrowserFolderTile
        path={path}
        name={name}
        icon={icon}
        selected={selected}
        selecting={selecting}
        onSelect={onSelect}
        onOpen={onOpen}
        onLongPressMenu={onLongPressMenu}
        renaming={renaming}
        tabStop={tabStop}
        onRenameDone={onRenameDone}
      />
    </div>
  );
});

const AssetGridCell = memo(function AssetGridCell({
  index,
  columnCount,
  asset,
  selected,
  thumbnailUrl,
  typeVisual,
  hasCompileError,
  encoding,
  unsaved,
  sourceControlEnabled,
  lockState,
  lockOwnerName,
  changeStatus,
  renaming,
  selecting,
  tabStop,
  actions,
}: {
  index: number;
  columnCount: number;
  asset: IndexedAsset;
  selected: boolean;
  thumbnailUrl: string | null;
  typeVisual: TypeVisual;
  hasCompileError: boolean;
  encoding: boolean;
  unsaved: boolean;
  sourceControlEnabled: boolean;
  lockState: "mine" | "theirs" | null;
  lockOwnerName: string | undefined;
  changeStatus: "added" | "modified" | null;
  renaming: boolean;
  selecting: boolean;
  tabStop: boolean;
  actions: ContentBrowserGridActions;
}) {
  const guid = asset.header.guid;
  const onSelect = useCallback(
    (event: TileSelectEvent) => actions.select({ kind: "asset", guid }, event),
    [actions, guid],
  );
  const onOpen = useCallback(() => actions.openAsset(asset), [actions, asset]);
  const onLongPressMenu = useCallback(
    (clientX: number, clientY: number) =>
      actions.openAssetMenu(guid, clientX, clientY),
    [actions, guid],
  );
  const onPress = useCallback((event: PointerEvent<HTMLElement>) => actions.pressAsset?.(guid, event), [actions, guid]);
  const onRenameDone = useCallback(
    (next: string | null) => actions.finishRename({ kind: "asset", guid }, next),
    [actions, guid],
  );
  return (
    <div style={contentBrowserTileStyle(index, columnCount)}>
      <ContentBrowserAssetTile
        asset={asset}
        selected={selected}
        thumbnailUrl={thumbnailUrl}
        typeVisual={typeVisual}
        hasCompileError={hasCompileError}
        encoding={encoding}
        unsaved={unsaved}
        onSelect={onSelect}
        selecting={selecting}
        onOpen={onOpen}
        sourceControlEnabled={sourceControlEnabled}
        lockState={lockState}
        lockOwnerName={lockOwnerName}
        changeStatus={changeStatus}
        onLongPressMenu={onLongPressMenu}
        onPress={onPress}
        renaming={renaming}
        tabStop={tabStop}
        onRenameDone={onRenameDone}
      />
    </div>
  );
});
