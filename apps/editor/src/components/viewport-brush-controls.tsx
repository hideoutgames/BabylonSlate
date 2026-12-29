import type { SerializedScene } from "@haptic/core";
import {
  NestedMenu,
  NumericDragField,
  POPUP_PICKER_ATTRIBUTE,
  PropertyGrid,
  popupMenuFrame,
  usePopupOutsideDismiss,
  type NestedMenuItem,
  type PropertyRow,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@haptic/ui/components/dialog";
import { Separator } from "@haptic/ui/components/separator";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { ChevronDownIcon, MountainIcon, TreesIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useSceneEditing } from "../context/scene-editing-context";
import { useSceneTools } from "../context/scene-tools-context";
import { anchorBelow } from "../lib/menu-anchor";
import { foliageBrushRows, foliagePlacementRows, landscapeBrushRows } from "../lib/scene-brush-rows";
import { FOLIAGE_TOOL_GROUPS, LANDSCAPE_TOOL_GROUPS, type FoliageTool, type LandscapeTool } from "../lib/scene-brush-tools";
import { BRUSH_TARGET_LABEL_MAX_PX, type ViewportToolbarCollapse } from "../lib/viewport-toolbar-layout";

export type BrushMode = "landscape" | "foliage";

export interface ViewportBrush {
  mode: BrushMode;
  scene: SerializedScene | null;
  disabled?: boolean;
}

/** Landscape or Foliage tools for the viewport rail: grouped exclusive toggles with separators between groups. */
export function BrushRailTools({ brush }: { brush: ViewportBrush }) {
  const tools = useSceneTools();
  const landscape = brush.mode === "landscape";
  const groups = landscape ? LANDSCAPE_TOOL_GROUPS : FOLIAGE_TOOL_GROUPS;
  const active = landscape ? tools.landscapeTool : tools.foliageTool;
  const setTool = (value: string) => {
    if (landscape) tools.setLandscapeTool(value as LandscapeTool);
    else tools.setFoliageTool(value as FoliageTool);
  };
  return groups.map((group, index) => (
    <Fragment key={group[0]!.value}>
      {index > 0 ? <Separator orientation="horizontal" /> : null}
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        orientation="vertical"
        aria-label="Brush Tool"
        disabled={brush.disabled}
        value={group.some((tool) => tool.value === active) ? [active] : []}
        onValueChange={(values) => {
          if (values[0]) setTool(values[0]);
        }}
      >
        {group.map(({ value, label, icon: Icon }) => (
          <Tooltip key={value}>
            <TooltipTrigger
              render={
                <ToggleGroupItem value={value} className="toolbar-island-tool" aria-label={label} data-testid={`scene-brush-tool-${value}`}>
                  <Icon />
                </ToggleGroupItem>
              }
            />
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>
    </Fragment>
  ));
}

function landscapeTargets(scene: SerializedScene | null) {
  return scene?.actors.flatMap((actor) => actor.components
    .filter((component) => component.classId === "LandscapeComponent")
    .map((component) => ({ id: `${actor.id}/${component.id}`, actorId: actor.id, label: actor.name }))) ?? [];
}

/**
 * The brush target (the landscape to sculpt, or the Foliage Group to paint) and the brush fields
 * for the top-left island. The fields edit the same brush as the Landscape and Foliage Settings
 * windows.
 */
export function BrushIslandControls({ brush, collapse }: { brush: ViewportBrush; collapse: ViewportToolbarCollapse }) {
  const tools = useSceneTools();
  const { selectActor } = useSceneEditing();
  const landscape = brush.mode === "landscape";
  const disabled = brush.disabled;

  const targets = landscape
    ? landscapeTargets(brush.scene)
    : (brush.scene?.settings.foliageGroups ?? []).map((group) => ({ id: group.id, actorId: null, label: group.name }));
  const targetId = landscape ? tools.landscapeSelection : tools.groupId;
  const target = targets.find((entry) => entry.id === targetId)?.label;
  const targetName = target ?? (landscape ? "No Landscape" : "No Foliage Group");
  const TargetIcon = landscape ? MountainIcon : TreesIcon;
  const targetItems: NestedMenuItem[] = targets.length
    ? [{
        type: "radio-group",
        id: "brush-target",
        value: targetId ?? "",
        onValueChange: (value) => {
          const entry = targets.find((candidate) => candidate.id === value);
          if (!entry) return;
          if (landscape) {
            if (entry.actorId) selectActor(entry.actorId);
            tools.setLandscapeSelection(entry.id);
          } else {
            tools.setGroupId(entry.id);
          }
        },
        items: targets.map((entry) => ({ id: entry.id, label: entry.label, value: entry.id, testId: `scene-brush-target-${entry.id}` })),
      }]
    : [{ type: "label", id: "no-targets", label: landscape ? "No Landscapes" : "No Foliage Groups" }];

  const rows = landscape
    ? landscapeBrushRows(tools.landscapeBrush, tools.setLandscapeBrush)
    : foliageBrushRows(tools.foliageBrush, tools.setFoliageBrush);
  const placement = landscape ? [] : foliagePlacementRows(tools.foliageBrush, tools.setFoliageBrush);
  // Collapsed, only Radius stays inline; Foliage always keeps placement behind the caret.
  const inline = collapse === 2 ? rows.slice(0, 1) : rows;
  const popup = [...rows.slice(inline.length), ...placement];

  return (
    <>
      <NestedMenu
        items={targetItems}
        size="chrome"
        align="start"
        contentTestId="scene-brush-target-menu"
        contentClassName="w-max min-w-44 whitespace-nowrap"
        trigger={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={`${landscape ? "Landscape" : "Foliage Group"}: ${targetName}`}
            data-testid="scene-brush-target"
            data-empty={target ? undefined : "true"}
          />
        }
      >
        <TargetIcon />
        {collapse === 0 ? (
          <span className="truncate" style={{ maxWidth: BRUSH_TARGET_LABEL_MAX_PX }}>{targetName}</span>
        ) : null}
        <ChevronDownIcon className="toolbar-island-caret" />
      </NestedMenu>
      <Separator orientation="vertical" />
      {inline.map((row) => <BrushInlineField key={row.id} row={row} disabled={disabled} />)}
      {popup.length ? <BrushSettingsButton rows={popup} disabled={disabled} /> : null}
    </>
  );
}

function BrushInlineField({ row, disabled }: { row: PropertyRow; disabled?: boolean }) {
  if (row.kind !== "number" && row.kind !== "slider") return null;
  return (
    <div className="w-24 shrink-0 px-0.5">
      <NumericDragField
        label={row.label}
        value={row.value}
        min={row.min}
        max={row.max}
        disabled={disabled}
        onChange={row.onChange}
        data-testid={`scene-brush-${row.id}`}
      />
    </div>
  );
}

// Height is the clamp budget; the popup itself is as tall as its rows.
const POPUP_SIZE = { width: 280, height: 220 };

/** A caret that opens the brush settings that do not fit inline, as a context popup under it. */
function BrushSettingsButton({ rows, disabled }: { rows: PropertyRow[]; disabled?: boolean }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const open = anchor !== null;
  const closedRef = useRef(false);
  useEffect(() => {
    if (open) closedRef.current = false;
  }, [open]);
  const dismiss = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    setAnchor(null);
  };
  usePopupOutsideDismiss(open, dismiss);
  const label = `More Brush Settings: ${rows.map((row) => row.label).join(", ")}`;
  const placed = open ? popupMenuFrame(anchor, POPUP_SIZE) : undefined;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              ref={buttonRef}
              type="button"
              size="sm"
              variant="outline"
              className="toolbar-island-caret-button"
              disabled={disabled}
              aria-label={label}
              aria-haspopup="dialog"
              aria-expanded={open}
              data-testid="scene-brush-settings"
              onClick={() => {
                if (open) dismiss();
                else if (buttonRef.current) setAnchor(anchorBelow(buttonRef.current));
              }}
            />
          }
        >
          <ChevronDownIcon className="toolbar-island-caret" />
        </TooltipTrigger>
        <TooltipContent>More Brush Settings</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={(next) => { if (!next) dismiss(); }}>
        <DialogContent
          data-testid="scene-brush-settings-popup"
          {...{ [POPUP_PICKER_ATTRIBUTE]: "" }}
          showCloseButton={false}
          overlayClassName="catalog-menu-overlay bg-transparent"
          className="catalog-menu-popup max-w-none translate-x-0 translate-y-0 rounded-lg sm:max-w-none"
          bodyClassName="flex flex-col gap-1.5 px-1 py-2"
          style={placed ? { left: placed.left, top: placed.top, width: placed.width } : undefined}
        >
          <DialogTitle className="px-1.5 text-[11px] font-medium text-muted-foreground">Brush Settings</DialogTitle>
          <DialogDescription className="sr-only">{rows.map((row) => row.label).join(", ")}</DialogDescription>
          <PropertyGrid rows={rows} readOnly={disabled} />
        </DialogContent>
      </Dialog>
    </>
  );
}
