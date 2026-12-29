import { FolderIcon, type LucideIcon } from "lucide-react";
import {
  TYPE_VISUAL_ICON_TILE_SIZE,
  TYPE_VISUAL_ICON_TILE_STROKE_WIDTH,
  useContextMenuGesture,
} from "@haptic/editor-kit";
import {
  Card,
  CardDescription,
  CardHeader,
} from "@haptic/ui/components/card";
import { cn } from "@haptic/ui/lib/utils";
import { ContentBrowserTileName } from "./content-browser-tile-name";
import { ContentBrowserTileSelectMark } from "./content-browser-tile-select-mark";

/** Folder glyph color in grid tiles, also used by the New Asset menu's Folder. */
export const CONTENT_BROWSER_FOLDER_COLOR = "var(--muted-foreground)";

export interface ContentBrowserFolderTileProps {
  path: string;
  name: string;
  icon?: LucideIcon;
  selected: boolean;
  onOpen: () => void;
  onSelect: (event: {
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) => void;
  onLongPressMenu: (clientX: number, clientY: number) => void;
  /** Select mode: the tile shows its selection mark and a tap toggles it. */
  selecting?: boolean;
  /** Shows the name as a focused inline rename (New Folder or Rename). */
  renaming?: boolean;
  /** The grid's one Tab stop; arrow keys reach the other tiles. */
  tabStop?: boolean;
  /** The trimmed new name, or null when cancelled or unchanged. */
  onRenameDone?: (name: string | null) => void;
}

export function ContentBrowserFolderTile({
  path,
  name,
  icon: Icon = FolderIcon,
  selected,
  onOpen,
  onSelect,
  onLongPressMenu,
  selecting = false,
  renaming = false,
  tabStop = true,
  onRenameDone,
}: ContentBrowserFolderTileProps) {
  const editing = renaming && Boolean(onRenameDone);
  // A text field cannot sit inside a button, so a renaming tile is a plain box.
  const Root = editing ? "div" : "button";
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
        {...(editing ? {} : { type: "button" as const, tabIndex: tabStop ? 0 : -1, "data-grid-key": path })}
        data-testid={`content-folder-${path}`}
        data-folder-path={path}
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
      >
        <div className="relative flex h-[116px] w-full shrink-0 items-center justify-center">
          <Icon
            size={TYPE_VISUAL_ICON_TILE_SIZE}
            strokeWidth={TYPE_VISUAL_ICON_TILE_STROKE_WIDTH}
            absoluteStrokeWidth
            color={CONTENT_BROWSER_FOLDER_COLOR}
            className="size-12 shrink-0 overflow-visible"
            aria-hidden
          />
          {selecting ? (
            <ContentBrowserTileSelectMark selected={selected} className="absolute top-1.5 right-1.5" />
          ) : null}
        </div>
        <CardHeader className="min-h-0 w-full flex-1 content-center gap-0 px-2.5">
          <ContentBrowserTileName
            name={name}
            editing={editing}
            onRenameDone={onRenameDone}
            aria-label="Folder Name"
            data-testid={`content-folder-rename-${path}`}
          />
          <CardDescription className="truncate text-[11px] leading-4">
            Folder
          </CardDescription>
        </CardHeader>
      </Root>
    </Card>
  );
}
