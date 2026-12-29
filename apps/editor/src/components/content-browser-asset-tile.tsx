import type { PointerEvent } from "react";
import { isCheckeredThumbnailType, type IndexedAsset } from "@haptic/assets";
import { assetTypeLabel } from "@haptic/core";
import {
  TYPE_VISUAL_ICON_TILE_SIZE,
  TypeVisualIcon,
  useContextMenuGesture,
  type TypeVisual,
} from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import {
  Card,
  CardDescription,
  CardHeader,
} from "@haptic/ui/components/card";
import { cn } from "@haptic/ui/lib/utils";
import {
  compressionBadgeLabel,
  textureCompressionState,
} from "../lib/content-browser-helpers";
import { ContentBrowserTileName } from "./content-browser-tile-name";
import { ContentBrowserTileSelectMark } from "./content-browser-tile-select-mark";
import { LockBadge, StatusMarker } from "./source-control-markers";

export interface ContentBrowserAssetTileProps {
  asset: IndexedAsset;
  selected: boolean;
  onOpen: () => void;
  onSelect: (event: {
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) => void;
  onLongPressMenu: (clientX: number, clientY: number) => void;
  /** A press on the tile, which may turn into a drag. */
  onPress?: (event: PointerEvent<HTMLElement>) => void;
  /** Select mode: the tile shows its selection mark and a tap toggles it. */
  selecting?: boolean;
  thumbnailUrl: string | null;
  hasCompileError?: boolean;
  typeVisual: TypeVisual;
  sourceControlEnabled?: boolean;
  lockState?: "mine" | "theirs" | null;
  lockOwnerName?: string;
  /** Integrated mode: what the working copy changed about the asset since the last commit. */
  changeStatus?: "added" | "modified" | null;
  /** The Texture's encode is running, which its saved header does not say. */
  encoding?: boolean;
  /** Never saved, or edited in an open tab and not saved: the name shows "*". */
  unsaved?: boolean;
  /** Shows the name as a focused inline rename of the file name. */
  renaming?: boolean;
  /** The grid's one Tab stop; arrow keys reach the other tiles. */
  tabStop?: boolean;
  /** The trimmed new name, or null when cancelled or unchanged. */
  onRenameDone?: (name: string | null) => void;
}

const CHECKERBOARD = {
  backgroundImage: "conic-gradient(var(--muted) 0.25turn, var(--background) 0.25turn 0.5turn, var(--muted) 0.5turn 0.75turn, var(--background) 0.75turn)",
  backgroundSize: "12px 12px",
};

export function ContentBrowserAssetTile({
  asset,
  selected,
  onOpen,
  onSelect,
  onLongPressMenu,
  onPress,
  selecting = false,
  thumbnailUrl,
  hasCompileError = false,
  typeVisual,
  sourceControlEnabled = false,
  lockState = null,
  lockOwnerName,
  changeStatus = null,
  encoding = false,
  unsaved = false,
  renaming = false,
  tabStop = true,
  onRenameDone,
}: ContentBrowserAssetTileProps) {
  const editing = renaming && Boolean(onRenameDone);
  // A text field cannot sit inside a button, so a renaming tile is a plain box.
  const Root = editing ? "div" : "button";
  const compression = textureCompressionState(asset, encoding);
  // Exclusive: the grid around the tile has its own empty-space menu.
  // The release that ends a hold opened the menu; it selects nothing.
  const bind = useContextMenuGesture({
    exclusive: true,
    suppressClickAfterHold: true,
    onMenu: (clientX, clientY) => {
      onLongPressMenu(clientX, clientY);
    },
  });

  return (
    <Card
      size="sm"
      className={cn("content-tile relative h-full w-full gap-0 py-0 ring-0", selected && "content-tile-selected")}
    >
      <Root
        {...(editing ? {} : { type: "button" as const, tabIndex: tabStop ? 0 : -1, "data-grid-key": asset.path })}
        data-testid={`content-item-${asset.path}`}
        data-asset-path={asset.path}
        data-asset-guid={asset.header.guid}
        data-selected={selected ? "true" : "false"}
        aria-pressed={selecting || selected ? selected : undefined}
        className="flex h-full w-full flex-col rounded-[10px] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={(event) => {
          event.stopPropagation();
          if (event.button !== 0) return;
          onSelect(event);
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
        {...bind}
        onPointerDown={(event) => {
          bind.onPointerDown(event);
          if (!editing) onPress?.(event);
        }}
      >
        <div className="relative h-[116px] w-full shrink-0">
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt=""
                // The browser's own image drag would end the tile's.
                draggable={false}
                data-testid={`content-item-thumb-${asset.header.guid}`}
                // A Texture fills the picture area; everything else shows whole on the card.
                className={cn("size-full", asset.header.type === "Texture" ? "object-cover" : "object-contain")}
                style={isCheckeredThumbnailType(asset.header.type) ? CHECKERBOARD : undefined}
              />
            ) : (
              <TypeVisualIcon
                visual={typeVisual}
                size={TYPE_VISUAL_ICON_TILE_SIZE}
                data-testid={`content-item-type-icon-${asset.header.guid}`}
              />
            )}
            <div className="absolute inset-x-1 top-1 flex items-start gap-1">
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                {compression ? (
                  <Badge
                    variant="secondary"
                    className="max-w-full text-[10px]"
                    title={compressionBadgeLabel(compression)}
                    data-testid={`texture-compression-${asset.header.guid}`}
                  >
                    <span className="truncate">
                      {compressionBadgeLabel(compression)}
                    </span>
                  </Badge>
                ) : null}
                {hasCompileError ? (
                  <Badge
                    variant="destructive"
                    className="max-w-full text-[10px]"
                    title="Compile Error"
                    data-testid={`compile-error-overlay-${asset.header.guid}`}
                  >
                    <span className="truncate">Compile Error</span>
                  </Badge>
                ) : null}
              </div>
              <div className="flex shrink-0 items-start gap-1">
                {changeStatus ? (
                  <StatusMarker
                    status={changeStatus}
                    variant="badge"
                    data-testid={`content-item-change-${asset.header.guid}`}
                  />
                ) : null}
                {sourceControlEnabled && lockState ? (
                  <LockBadge
                    state={lockState}
                    ownerName={lockOwnerName}
                    data-lock-slot
                  />
                ) : (
                  <span data-lock-slot className="hidden" aria-hidden />
                )}
                {selecting ? <ContentBrowserTileSelectMark selected={selected} /> : null}
              </div>
            </div>
          </div>
        </div>
        <CardHeader className="min-h-0 w-full flex-1 content-center gap-0 px-2.5">
          <ContentBrowserTileName
            name={asset.header.name}
            renameValue={asset.header.name}
            editing={editing}
            onRenameDone={onRenameDone}
            unsaved={unsaved}
            aria-label="Asset Name"
            data-testid={`content-item-rename-${asset.path}`}
          />
          <CardDescription className="truncate text-[11px] leading-4">
            {typeVisual.classKind ?? assetTypeLabel(asset.header.type)}
          </CardDescription>
        </CardHeader>
      </Root>
    </Card>
  );
}
