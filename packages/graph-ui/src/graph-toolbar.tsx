import { Fragment, type ReactNode, type Ref } from "react";
import { EllipsisIcon, HandIcon, MousePointer2Icon, PlusIcon, SquareDashedMousePointerIcon, XIcon } from "lucide-react";
import { IconBlade, IconBladeFilled } from "@tabler/icons-react";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { Separator } from "@haptic/ui/components/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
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

const TOOL_MODES: readonly { mode: GraphToolMode; label: string; icon: ReactNode; testId: string }[] = [
  { mode: "pointer", label: "Pointer", icon: <MousePointer2Icon />, testId: "graph-tool-pointer" },
  { mode: "dragSelect", label: "Drag Select", icon: <SquareDashedMousePointerIcon />, testId: "graph-tool-drag-select" },
  { mode: "pan", label: "Pan", icon: <HandIcon />, testId: "graph-tool-pan" },
];

/**
 * The top-left column: Add Node alone in its island (an X that closes the full menu while
 * it is open), then the tool rail: Pointer, Drag Select and Pan, then Cut Links. While the
 * menu is open the rail is dimmed and its buttons are disabled.
 */
export function GraphToolColumn({
  addNode,
  menuOpen,
  onToggleMenu,
  mode,
  onModeChange,
  cutLinks,
}: {
  /** Whether Add Node is offered (the host has nodes to add). */
  addNode: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  mode: GraphToolMode;
  onModeChange: (mode: GraphToolMode) => void;
  /** Null when the host hides Cut Links. */
  cutLinks: { on: boolean; onToggle: () => void } | null;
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
            side="right"
            aria-pressed={mode === tool.mode}
            disabled={menuOpen}
            onClick={() => onModeChange(tool.mode)}
            data-testid={tool.testId}
          >
            {tool.icon}
          </IslandIconButton>
        ))}
        {cutLinks ? (
          <>
            <Separator orientation="horizontal" />
            <IslandIconButton
              label="Cut Links"
              side="right"
              aria-pressed={cutLinks.on}
              disabled={menuOpen}
              onClick={cutLinks.onToggle}
              data-testid="graph-cut-links"
            >
              {cutLinks.on ? <IconBladeFilled /> : <IconBlade />}
            </IslandIconButton>
          </>
        ) : null}
      </div>
    </div>
  );
}

export interface GraphToolbarActionButton {
  id: GraphToolbarAction;
  label: string;
  hint?: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
  testId: string;
}

const ACTION_GROUPS: readonly (readonly GraphToolbarAction[])[] = [["copy", "paste"], ["delete", "breakLinks"], ["format"]];

/**
 * The top-right island: Copy, Paste | Delete, Break Links | Format | the host's extras.
 * `overflow` actions sit in its More menu (narrow graphs, `graphToolbarOverflow`).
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
      node: shown.map((action) => (
        <IslandIconButton
          key={action.id}
          label={action.label}
          hint={action.hint}
          side="bottom"
          disabled={action.disabled}
          onClick={action.onClick}
          data-testid={action.testId}
        >
          {action.icon}
        </IslandIconButton>
      )),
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
          {moreActions.map((action) => (
            <DropdownMenuItem
              key={action.id}
              disabled={action.disabled}
              onClick={action.onClick}
              data-testid={`graph-toolbar-more-${action.id}`}
            >
              {action.icon}
              {action.label}
            </DropdownMenuItem>
          ))}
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
