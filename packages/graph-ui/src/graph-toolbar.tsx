import { Fragment, useState, type ReactNode, type Ref } from "react";
import { EllipsisIcon, PlusIcon, SquareDashedMousePointerIcon, XIcon } from "lucide-react";
import { TablerHandStopIcon, TablerPointer2Icon } from "@haptic/editor-kit";
import { IconBlade, IconBladeFilled } from "@tabler/icons-react";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { Separator } from "@haptic/ui/components/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import {
  ariaKeyShortcuts,
  ContextMenuOverlay,
  ShortcutKeys,
  useContextMenuGesture,
  type ContextMenuState,
  type KeyChord,
} from "@haptic/editor-kit";
import { IslandIconButton } from "./island-icon-button";
import type { GraphToolMode } from "./graph-tool-mode";
import type { GraphToolbarAction } from "./graph-toolbar-layout";

/**
 * Right edge of the graph's left column ("+", tool rail, zoom) plus the gap after it: where
 * the full Add Node menu starts, and what the top-right island must stay clear of.
 */
export const GRAPH_TOOL_COLUMN_EDGE = 56;
/** The islands' and the full Add Node menu's inset from the graph's edges. */
export const GRAPH_ISLAND_INSET = 10;

const TOOL_MODES: readonly {
  mode: GraphToolMode;
  label: string;
  icon: ReactNode;
  activeIcon?: ReactNode;
  testId: string;
}[] = [
  { mode: "pointer", label: "Pointer", icon: <TablerPointer2Icon />, testId: "graph-tool-pointer" },
  { mode: "dragSelect", label: "Drag Select", icon: <SquareDashedMousePointerIcon />, testId: "graph-tool-drag-select" },
  { mode: "pan", label: "Pan", icon: <TablerHandStopIcon />, testId: "graph-tool-pan" },
  // The active icon is filled; the canvas cursor copies it (`graph-editor.tsx`).
  { mode: "cutLinks", label: "Cut Links", icon: <IconBlade />, activeIcon: <IconBladeFilled />, testId: "graph-cut-links" },
];

/**
 * The top-left column: Add Node alone in its island (an X that closes the full menu while
 * it is open), then the tool rail: one exclusive group of Pointer, Drag Select, Pan and Cut Links.
 * While the menu is open the rail is dimmed and its buttons are disabled.
 */
export function GraphToolColumn({
  addNode,
  menuOpen,
  onToggleMenu,
  mode,
  onModeChange,
  cutLinksShortcut,
}: {
  /** Whether Add Node is offered (the host has nodes to add). */
  addNode: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  mode: GraphToolMode;
  onModeChange: (mode: GraphToolMode) => void;
  /** The chord that switches Cut Links on and off, shown on its button. */
  cutLinksShortcut?: KeyChord;
}) {
  return (
    <div
      className="pointer-events-none absolute z-10 flex flex-col gap-1.5"
      style={{ top: GRAPH_ISLAND_INSET, left: GRAPH_ISLAND_INSET }}
    >
      {addNode ? (
        <div className="pointer-events-auto toolbar-island self-start" data-graph-overlay="" data-testid="graph-add-node-island">
          <IslandIconButton
            label={menuOpen ? "Close Add Node" : "Add Node"}
            side="right"
            className="toolbar-island-tool"
            aria-pressed={menuOpen}
            // Counts as inside the open menu, so pressing it closes the menu once, through its click.
            data-popup-picker=""
            onClick={onToggleMenu}
            data-testid="graph-add-node"
          >
            {menuOpen ? <XIcon /> : <PlusIcon />}
          </IslandIconButton>
        </div>
      ) : null}
      <div
        role="group"
        aria-label="Graph Tools"
        className={cn("pointer-events-auto toolbar-island toolbar-island-vertical self-start", menuOpen && "opacity-45")}
        data-graph-overlay=""
        data-inactive={menuOpen ? "true" : undefined}
        data-testid="graph-tool-rail"
      >
        {TOOL_MODES.map((tool) => (
          <IslandIconButton
            key={tool.mode}
            label={tool.label}
            shortcut={tool.mode === "cutLinks" ? cutLinksShortcut : undefined}
            side="right"
            className="toolbar-island-tool"
            aria-pressed={mode === tool.mode}
            disabled={menuOpen}
            onClick={() => onModeChange(tool.mode)}
            data-testid={tool.testId}
          >
            {mode === tool.mode && tool.activeIcon ? tool.activeIcon : tool.icon}
          </IslandIconButton>
        ))}
      </div>
    </div>
  );
}

/** An entry of a toolbar action's hold menu, run on its own. */
export interface GraphToolbarMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** The chord of the graph command the entry runs, shown beside it. */
  shortcut?: KeyChord;
  onSelect: () => void;
  testId: string;
}

export interface GraphToolbarActionButton {
  id: GraphToolbarAction;
  label: string;
  hint?: string;
  /** The chord of the graph command the button runs, shown on it. */
  shortcut?: KeyChord;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
  testId: string;
  /**
   * More of the action: a long-press (touch, pen) or right-click on its button opens these, and the release after
   * a hold does not also click it. In the More menu they follow the action. Disabled with it.
   */
  menu?: readonly GraphToolbarMenuItem[];
}

function GraphToolbarActionIconButton({ action }: { action: GraphToolbarActionButton }) {
  const items = action.menu ?? [];
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const gesture = useContextMenuGesture({
    enabled: items.length > 0 && !action.disabled,
    exclusive: true,
    suppressClickAfterHold: true,
    onMenu: (x, y) =>
      setMenu({
        open: true,
        x,
        y,
        items: items.map((item) => ({
          id: item.id,
          label: item.label,
          icon: item.icon,
          shortcut: item.shortcut,
          onSelect: item.onSelect,
          testId: item.testId,
        })),
      }),
  });
  return (
    <>
      <IslandIconButton
        label={action.label}
        hint={action.hint}
        shortcut={action.shortcut}
        side="bottom"
        disabled={action.disabled}
        onClick={action.onClick}
        data-testid={action.testId}
        {...(items.length > 0 ? gesture : {})}
      >
        {action.icon}
      </IslandIconButton>
      {items.length > 0 ? <ContextMenuOverlay menu={menu} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** An entry's chord in the More menu, as a menu draws it. */
function MoreMenuShortcut({ chord }: { chord: KeyChord | undefined }) {
  if (!chord) return null;
  return (
    <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
      <ShortcutKeys chord={chord} decorative />
    </DropdownMenuShortcut>
  );
}

const ACTION_GROUPS: readonly (readonly GraphToolbarAction[])[] = [["copy", "paste", "duplicate"], ["delete", "breakLinks"], ["format"]];

/**
 * The top-right island: Copy, Paste, Duplicate | Delete, Break Links | Format | the host's extras.
 * `overflow` actions sit in its More menu (narrow graphs, `graphToolbarOverflow`), each followed by its hold menu's
 * entries (Format Whole Graph after Format).
 */
export function GraphActionsIsland({
  actions,
  overflow,
  extra,
  extraRef,
}: {
  /** The actions the host shows, in any order. */
  actions: readonly GraphToolbarActionButton[];
  overflow: readonly GraphToolbarAction[];
  extra?: ReactNode;
  extraRef?: Ref<HTMLDivElement>;
}) {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const hidden = new Set(overflow);
  // Keyed by group, so the host's extras keep their element (and its measurement) as actions move.
  const groups: { key: string; node: ReactNode }[] = ACTION_GROUPS.flatMap((group) => {
    const shown = group.flatMap((id) => {
      const action = byId.get(id);
      return action && !hidden.has(id) ? [action] : [];
    });
    if (shown.length === 0) return [];
    return [{
      key: group.join("-"),
      node: shown.map((action) => <GraphToolbarActionIconButton key={action.id} action={action} />),
    }];
  });
  const moreActions = ACTION_GROUPS.flat().flatMap((id) => {
    const action = byId.get(id);
    return action && hidden.has(id) ? [action] : [];
  });
  if (moreActions.length > 0) {
    groups.push({ key: "more", node: (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={<Button type="button" variant="outline" size="icon-sm" aria-label="More" data-testid="graph-toolbar-more" />}
              />
            }
          >
            <EllipsisIcon />
          </TooltipTrigger>
          <TooltipContent side="bottom">More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          {moreActions.flatMap((action) => [
            <DropdownMenuItem
              key={action.id}
              disabled={action.disabled}
              onClick={action.onClick}
              aria-keyshortcuts={action.shortcut ? ariaKeyShortcuts(action.shortcut) : undefined}
              data-testid={`graph-toolbar-more-${action.id}`}
            >
              {action.icon}
              {action.label}
              <MoreMenuShortcut chord={action.shortcut} />
            </DropdownMenuItem>,
            // A dropdown has no hold, so the action's hold menu follows it here.
            ...(action.menu ?? []).map((item) => (
              <DropdownMenuItem
                key={`${action.id}:${item.id}`}
                disabled={action.disabled}
                onClick={item.onSelect}
                aria-keyshortcuts={item.shortcut ? ariaKeyShortcuts(item.shortcut) : undefined}
                data-testid={`graph-toolbar-more-${item.id}`}
              >
                {item.icon}
                {item.label}
                <MoreMenuShortcut chord={item.shortcut} />
              </DropdownMenuItem>
            )),
          ])}
        </DropdownMenuContent>
      </DropdownMenu>
    ) });
  }
  if (extra) {
    groups.push({ key: "extra", node: (
      <div ref={extraRef} className="flex items-center gap-0.5">
        {extra}
      </div>
    ) });
  }
  if (groups.length === 0) return null;
  return (
    <div
      className="pointer-events-auto toolbar-island absolute z-10"
      style={{ top: GRAPH_ISLAND_INSET, right: GRAPH_ISLAND_INSET }}
      data-graph-overlay=""
      data-testid="graph-toolbar"
    >
      {groups.map((group, index) => (
        <Fragment key={group.key}>
          {index > 0 ? <Separator orientation="vertical" /> : null}
          {group.node}
        </Fragment>
      ))}
    </div>
  );
}
