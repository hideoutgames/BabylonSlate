import { useCallback, useMemo, useRef, useState } from "react";
import { PlusIcon, UploadIcon } from "lucide-react";
import { GraphDropHint, type GraphDropHintState } from "@haptic/graph-ui";
import { FolderBreadcrumbs, type ContextMenuGestureBind } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent } from "@haptic/ui/components/empty";
import { isContentBrowserEmptyGridDoubleClickTarget } from "../lib/content-browser-helpers";
import { ASSETS_ROOT_LABEL } from "../lib/content-browser-tree";
import { PROJECT_CONTENT_ROOT_ID, type ContentBrowserRoot } from "../lib/plugin-ui";
import type { useContentBrowserGridWindow } from "../lib/use-content-browser-grid-window";
import { useGridTabStop } from "../lib/use-grid-tab-stop";
import { useDragOutGestures } from "../lib/use-drag-out-gestures";
import {
  ContentBrowserGridTiles,
  type ContentBrowserGridActions,
  type ContentBrowserGridTilesProps,
} from "./content-browser-grid-tiles";
import type { ContentBrowserTileDrag } from "./content-browser-tile-drag";

type GridWindow = ReturnType<typeof useContentBrowserGridWindow>;

interface ContentBrowserAssetPaneProps {
  /** The open folder's content root, where the breadcrumbs start. */
  folderRoot: ContentBrowserRoot;
  selectedFolderPath: string;
  touchSizing: boolean;
  onNavigate: (path: string) => void;
  attachScroller: GridWindow["attachScroller"];
  /** The typed search is ahead of the one the grid shows. */
  searchPending: boolean;
  emptyGridBind: ContextMenuGestureBind;
  /** Select mode: a tap toggles a tile, and empty space neither clears the selection nor opens New Asset. */
  selecting: boolean;
  onClearSelection: () => void;
  canOpenSelection: boolean;
  onOpenSelection: () => void;
  onOpenNewAssetMenu: (anchor: { x: number; y: number }) => void;
  onImport: () => Promise<void>;
  gridItems: ContentBrowserGridTilesProps["items"];
  gridSearch: string;
  typeFilters: string[];
  onClearFilters: () => void;
  selectedRootWritable: boolean;
  busy: boolean;
  slice: GridWindow["slice"];
  spacerHeight: number;
  selectedGuids: ContentBrowserGridTilesProps["selectedGuids"];
  selectedFolderPaths: ContentBrowserGridTilesProps["selectedFolderPaths"];
  thumbnailUrls: ContentBrowserGridTilesProps["thumbnailUrls"];
  compileErrorGuids: ContentBrowserGridTilesProps["compileErrors"];
  encodingTextures: ContentBrowserGridTilesProps["encodingTextures"];
  unsavedPaths: ContentBrowserGridTilesProps["unsavedPaths"];
  typeVisualFor: ContentBrowserGridTilesProps["typeVisualFor"];
  pluginRootIcons: ContentBrowserGridTilesProps["folderIcons"];
  sourceControlEnabled: boolean;
  tileLocks: ContentBrowserGridTilesProps["locks"];
  changeStatuses: ContentBrowserGridTilesProps["changes"];
  renaming: ContentBrowserGridTilesProps["renaming"];
  gridActions: ContentBrowserGridActions;
  /** Asset tiles drag onto the folder tree beside the grid. */
  tileDrag: ContentBrowserTileDrag;
}

/**
 * The asset pane: folder breadcrumbs over the windowed tile grid or its
 * empty state. A fragment, so the resizable pane stays the parent.
 */
export function ContentBrowserAssetPane({
  folderRoot,
  selectedFolderPath,
  touchSizing,
  onNavigate,
  attachScroller,
  searchPending,
  emptyGridBind,
  selecting,
  onClearSelection,
  canOpenSelection,
  onOpenSelection,
  onOpenNewAssetMenu,
  onImport,
  gridItems,
  gridSearch,
  typeFilters,
  onClearFilters,
  selectedRootWritable,
  busy,
  slice,
  spacerHeight,
  selectedGuids,
  selectedFolderPaths,
  thumbnailUrls,
  compileErrorGuids,
  encodingTextures,
  unsavedPaths,
  typeVisualFor,
  pluginRootIcons,
  sourceControlEnabled,
  tileLocks,
  changeStatuses,
  renaming,
  gridActions,
  tileDrag,
}: ContentBrowserAssetPaneProps) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const attachPane = useCallback((element: HTMLDivElement | null) => {
    paneRef.current = element;
    return attachScroller(element);
  }, [attachScroller]);
  const paths = useMemo(() => gridItems.map((item) => (item.kind === "folder" ? item.path : item.asset.path)), [gridItems]);
  const mounted = useMemo(() => paths.slice(slice.firstIndex, slice.lastIndex), [paths, slice.firstIndex, slice.lastIndex]);
  const itemAt = useMemo(() => new Map(gridItems.map((item, index) => [paths[index]!, item])), [gridItems, paths]);
  const grid = useGridTabStop(paneRef, paths, mounted, (path) => {
    const item = itemAt.get(path);
    return item?.kind === "asset" ? selectedGuids.has(item.asset.header.guid) : selectedFolderPaths.has(path);
  });
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);
  const { pointerDown, cancelPending } = useDragOutGestures(paneRef, {
    dragEnabled: tileDrag.enabled,
    onDragMove: (guid, clientX, clientY) => setDropHint({ clientX, clientY, ...tileDrag.over(guid, clientX, clientY) }),
    onDrop: tileDrag.drop,
    onDragEnd: () => {
      tileDrag.end();
      setDropHint(null);
    },
  });
  const tileActions = useMemo<ContentBrowserGridActions>(() => ({
    ...gridActions,
    pressAsset: pointerDown,
    // The hold that opened the menu is over: the same finger drags nothing.
    openAssetMenu: (...args) => {
      cancelPending();
      gridActions.openAssetMenu(...args);
    },
    // A rename a key ended still holds the focus here; the grid takes it as its field goes. A click away has moved it.
    finishRename: (...args) => {
      const pane = paneRef.current;
      if (pane?.contains(document.activeElement)) pane.focus({ preventScroll: true });
      gridActions.finishRename(...args);
    },
  }), [cancelPending, gridActions, pointerDown]);
  return (
    <>
      <div className="shrink-0 px-1.5 pt-1">
        <FolderBreadcrumbs
          root={{ path: folderRoot.pathPrefix, label: folderRoot.id === PROJECT_CONTENT_ROOT_ID ? ASSETS_ROOT_LABEL : folderRoot.label }}
          path={selectedFolderPath}
          touch={touchSizing}
          onNavigate={onNavigate}
        />
      </div>
      <div
        ref={attachPane}
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain"
        data-testid="content-browser-asset-grid"
        role="group"
        aria-label="Assets"
        aria-busy={searchPending || undefined}
        // The tiles hold the Tab stop; the grid itself takes the focus only from a rename, or with no tile to give it to.
        tabIndex={paths.length > 0 ? -1 : 0}
        onFocus={grid.onFocus}
        onClick={() => {
          if (!selecting) onClearSelection();
        }}
        onKeyDown={(event) => {
          grid.onKeyDown(event);
          if (event.key !== "Enter" || event.defaultPrevented) return;
          const target = event.target;
          if (
            target instanceof HTMLElement &&
            (target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.isContentEditable)
          ) {
            return;
          }
          // The toolbar Open action: open one asset or enter one folder. Select mode opens nothing.
          if (selecting || !canOpenSelection) return;
          event.preventDefault();
          onOpenSelection();
        }}
        onDoubleClick={(event) => {
          if (selecting || !isContentBrowserEmptyGridDoubleClickTarget(event.target)) {
            return;
          }
          onOpenNewAssetMenu({ x: event.clientX, y: event.clientY });
        }}
        onScroll={cancelPending}
        onContextMenu={emptyGridBind.onContextMenu}
        onPointerDown={emptyGridBind.onPointerDown}
        onPointerMove={emptyGridBind.onPointerMove}
        onPointerUp={emptyGridBind.onPointerUp}
        onPointerCancel={emptyGridBind.onPointerCancel}
      >
        {gridItems.length === 0 ? (
          <Empty data-testid="content-browser-empty-copy" className="border-0 py-10">
            <EmptyHeader>
              <EmptyTitle>{gridSearch.trim() || typeFilters.length ? "No Matching Assets" : "This Folder Is Empty"}</EmptyTitle>
              <EmptyDescription>{gridSearch.trim() || typeFilters.length ? "Try another search or clear the filters." : "Add an asset or import files to get started."}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {gridSearch.trim() || typeFilters.length ? (
                <Button variant="outline" size={touchSizing ? "touch" : "sm"} onClick={onClearFilters}>Clear Filters</Button>
              ) : selectedRootWritable ? (
                <div className="flex items-center gap-2">
                  <Button size={touchSizing ? "touch" : "sm"} disabled={busy} onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onOpenNewAssetMenu({ x: rect.left, y: rect.bottom + 4 }); }}><PlusIcon data-icon="inline-start" />New Asset</Button>
                  <Button variant="outline" size={touchSizing ? "touch" : "sm"} disabled={busy} onClick={() => void onImport()}><UploadIcon data-icon="inline-start" />Import</Button>
                </div>
              ) : null}
            </EmptyContent>
          </Empty>
        ) : (
          <ContentBrowserGridTiles
            items={gridItems}
            firstIndex={slice.firstIndex}
            lastIndex={slice.lastIndex}
            columnCount={slice.columnCount}
            height={spacerHeight}
            selectedGuids={selectedGuids}
            selectedFolderPaths={selectedFolderPaths}
            thumbnailUrls={thumbnailUrls}
            compileErrors={compileErrorGuids}
            encodingTextures={encodingTextures}
            unsavedPaths={unsavedPaths}
            typeVisualFor={typeVisualFor}
            folderIcons={pluginRootIcons}
            sourceControlEnabled={sourceControlEnabled}
            locks={tileLocks}
            changes={changeStatuses}
            renaming={renaming}
            selecting={selecting}
            tabStop={grid.stop}
            actions={tileActions}
          />
        )}
      </div>
      <GraphDropHint hint={dropHint} testId="content-browser-drop-hint" />
    </>
  );
}
