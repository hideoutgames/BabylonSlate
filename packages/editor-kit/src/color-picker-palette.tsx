import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { MoreHorizontalIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { uniquePaletteName, type ColorPalette, type ColorPaletteSwatch, type PaletteRgba } from "@haptic/core";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { Button } from "@haptic/ui/components/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import type { ColorPaletteContextValue } from "./color-palette-context";
import { swatchHex, swatchMatches } from "./color-palette-swatch";
import { ContextMenuOverlay } from "./context-menu-overlay";
import { NamePromptDialog } from "./name-prompt-dialog";
import { NestedMenu, type NestedMenuItem } from "./nested-menu";
import { POPUP_PICKER_ATTRIBUTE } from "./use-popup-outside-dismiss";
import { useContextMenu } from "./use-context-menu";

const CHECKERBOARD = "conic-gradient(var(--muted) 0.25turn, var(--border) 0 0.5turn, var(--muted) 0 0.75turn, var(--border) 0) 0 0 / 6px 6px";

/** The name every new palette starts from (Add Color with no palettes, New Palette). */
export const DEFAULT_PALETTE_NAME = "Palette";

function swatchBackground(color: PaletteRgba): string {
  const channel = (value: number) => Math.max(0, Math.min(1, value)) * 255;
  const css = `rgb(${channel(color[0])} ${channel(color[1])} ${channel(color[2])} / ${Math.max(0, Math.min(1, color[3]))})`;
  return `linear-gradient(${css}, ${css}), ${CHECKERBOARD}`;
}

type PaletteDialog =
  | { kind: "newPalette" }
  | { kind: "renamePalette"; palette: ColorPalette }
  | { kind: "deletePalette"; palette: ColorPalette }
  | { kind: "renameSwatch"; paletteId: string; swatch: ColorPaletteSwatch };

export interface ColorPickerPaletteSectionProps {
  palettes: ColorPaletteContextValue;
  /** The picker's draft color. */
  color: PaletteRgba;
  withAlpha: boolean;
  /** Puts a swatch's color in the draft; the picker stays open until Done. */
  onPick: (color: PaletteRgba) => void;
  /** Closes the picker without committing (before Project Settings opens). */
  onClosePicker: () => void;
  /** A prompt or confirmation of this section is open over the picker. */
  onBlockingChange: (blocking: boolean) => void;
  testId: string;
}

/**
 * The picker's **Palette** section: the project's palettes, the active one's swatches, **Add Color**, a swatch
 * context menu and the **Palette Actions** menu. Only rendered under a `ColorPaletteProvider` with a project.
 */
export function ColorPickerPaletteSection({
  palettes: context,
  color,
  withAlpha,
  onPick,
  onClosePicker,
  onBlockingChange,
  testId,
}: ColorPickerPaletteSectionProps) {
  const { palettes, activePaletteId, setActivePaletteId, actions, openProjectSettings } = context;
  const labelId = useId();
  const active = palettes.find((palette) => palette.id === activePaletteId) ?? palettes[0] ?? null;
  const [dialog, setDialog] = useState<PaletteDialog | null>(null);
  const menuTarget = useRef<ColorPaletteSwatch | null>(null);
  const prefix = `${testId}-palette`;

  useEffect(() => {
    onBlockingChange(dialog !== null);
  }, [dialog, onBlockingChange]);
  useEffect(() => () => onBlockingChange(false), [onBlockingChange]);

  const draftColor = (): PaletteRgba => [color[0], color[1], color[2], withAlpha ? color[3] : 1];
  const addColor = () => {
    if (!actions) return;
    const paletteId = active?.id ?? actions.createPalette(DEFAULT_PALETTE_NAME);
    actions.addSwatch(paletteId, draftColor());
  };

  const swatchMenu = useContextMenu({
    enabled: Boolean(actions && active),
    items: (): NestedMenuItem[] => {
      const swatch = menuTarget.current;
      if (!swatch || !active || !actions) return [];
      return [
        { id: "rename", label: "Rename", testId: `${prefix}-swatch-rename`, onSelect: () => setDialog({ kind: "renameSwatch", paletteId: active.id, swatch }) },
        { id: "update", label: "Update to Current Color", testId: `${prefix}-swatch-update`, onSelect: () => actions.updateSwatch(active.id, swatch.id, { color: draftColor() }) },
        { id: "duplicate", label: "Duplicate", testId: `${prefix}-swatch-duplicate`, onSelect: () => actions.duplicateSwatch(active.id, swatch.id) },
        { type: "separator", id: "remove-separator" },
        { id: "remove", label: "Remove", variant: "destructive", testId: `${prefix}-swatch-remove`, onSelect: () => actions.removeSwatch(active.id, swatch.id) },
      ];
    },
  });
  const targetSwatch = (target: EventTarget | null) => {
    const id = target instanceof Element ? target.closest<HTMLElement>("[data-swatch-id]")?.dataset.swatchId : undefined;
    menuTarget.current = active?.swatches.find((swatch) => swatch.id === id) ?? null;
    return menuTarget.current !== null;
  };

  const actionItems: NestedMenuItem[] = [
    ...(actions ? [
      { id: "new", label: "New Palette", testId: `${prefix}-new`, onSelect: () => setDialog({ kind: "newPalette" }) },
      { id: "rename", label: "Rename Palette", disabled: !active, testId: `${prefix}-rename`, onSelect: () => active && setDialog({ kind: "renamePalette", palette: active }) },
      { id: "duplicate", label: "Duplicate Palette", disabled: !active, testId: `${prefix}-duplicate`, onSelect: () => { if (active) actions.duplicatePalette(active.id); } },
      {
        id: "delete", label: "Delete Palette", variant: "destructive", disabled: !active, testId: `${prefix}-delete`,
        onSelect: () => {
          if (!active) return;
          if (active.swatches.length > 0) setDialog({ kind: "deletePalette", palette: active });
          else actions.deletePalette(active.id);
        },
      },
      { type: "separator", id: "file-separator" },
      { id: "export", label: "Export Palette", disabled: !active, testId: `${prefix}-export`, onSelect: () => { if (active) void actions.exportPalette(active.id); } },
      { id: "load", label: "Load Palette", testId: `${prefix}-load`, onSelect: () => { void actions.loadPalette(); } },
    ] satisfies NestedMenuItem[] : []),
    ...(openProjectSettings ? [
      ...(actions ? [{ type: "separator", id: "settings-separator" } as const] : []),
      {
        id: "settings", label: "Edit Palettes in Project Settings", testId: `${prefix}-settings`,
        onSelect: () => {
          onClosePicker();
          openProjectSettings();
        },
      },
    ] : []),
  ];
  const names = (except?: string) => palettes.filter((palette) => palette.id !== except).map((palette) => palette.name);

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2 border-t border-border pt-3" data-testid={prefix}>
      <div className="flex items-center gap-1.5">
        <span id={labelId} className="text-xs font-medium">Palette</span>
        {active ? (
          <Select value={active.id} onValueChange={(id) => { if (typeof id === "string") setActivePaletteId(id); }}>
            <SelectTrigger size="sm" aria-labelledby={labelId} className="min-w-0 flex-1 pointer-coarse:min-h-[var(--touch-control)]" data-testid={`${prefix}-select`}>
              <SelectValue>{() => active.name}</SelectValue>
            </SelectTrigger>
            <SelectContent {...{ [POPUP_PICKER_ATTRIBUTE]: "" }} data-testid={`${prefix}-options`}>
              <SelectGroup>
                {palettes.map((palette) => (
                  <SelectItem key={palette.id} value={palette.id} className="pointer-coarse:min-h-[var(--touch-control)]">{palette.name}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : <span className="flex-1" />}
        {actionItems.length > 0 ? (
          <Tooltip>
            <NestedMenu
              items={actionItems}
              align="end"
              contentTestId={`${prefix}-actions-menu`}
              trigger={
                <TooltipTrigger
                  render={
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Palette Actions"
                      className="pointer-coarse:size-[var(--touch-control)]" data-testid={`${prefix}-actions`} />
                  }
                />
              }
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </NestedMenu>
            <TooltipContent>Palette Actions</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {!active ? (
        <p className="text-xs text-muted-foreground" data-testid={`${prefix}-empty`}>
          No palettes yet. Add Color creates one.
        </p>
      ) : active.swatches.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid={`${prefix}-empty`}>
          This palette has no colors yet.
        </p>
      ) : (
        <div
          className="flex flex-wrap gap-1"
          data-testid={`${prefix}-swatches`}
          onContextMenu={(event) => {
            if (targetSwatch(event.target)) swatchMenu.bind.onContextMenu(event);
          }}
          onPointerDown={(event) => {
            if (targetSwatch(event.target)) swatchMenu.bind.onPointerDown(event);
          }}
          onPointerMove={swatchMenu.bind.onPointerMove}
          onPointerUp={swatchMenu.bind.onPointerUp}
          onPointerCancel={swatchMenu.bind.onPointerCancel}
        >
          {active.swatches.map((swatch, index) => {
            const hex = swatchHex(swatch.color);
            const selected = swatchMatches(swatch.color, color, withAlpha);
            return (
              <Tooltip key={swatch.id}>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`${swatch.name} ${hex}`}
                      aria-pressed={selected}
                      data-swatch-id={swatch.id}
                      data-testid={`${prefix}-swatch-${index}`}
                      className={cn(
                        "size-[18px] rounded-sm p-0 pointer-coarse:size-[var(--touch-control)] pointer-coarse:p-1.5",
                        selected && "ring-2 ring-ring",
                      )}
                      onClick={() => onPick(withAlpha ? [...swatch.color] : [swatch.color[0], swatch.color[1], swatch.color[2], color[3]])}
                    />
                  }
                >
                  <span aria-hidden="true" className="size-full rounded-[3px] border border-border"
                    style={{ background: swatchBackground(swatch.color) } as CSSProperties} />
                </TooltipTrigger>
                <TooltipContent>{`${swatch.name} ${hex}`}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      )}
      {actions ? (
        <Button type="button" variant="outline" size="sm" className="w-fit pointer-coarse:min-h-[var(--touch-control)]" data-testid={`${prefix}-add`} onClick={addColor}>
          <PlusIcon data-icon="inline-start" />
          Add Color
        </Button>
      ) : null}
      <ContextMenuOverlay menu={swatchMenu.menu} onClose={swatchMenu.closeMenu} contentTestId={`${prefix}-swatch-menu`} />
      {actions && dialog?.kind === "newPalette" ? (
        <NamePromptDialog open onOpenChange={(open) => { if (!open) setDialog(null); }}
          title="New Palette" label="Name" confirmLabel="Create" initialValue={uniquePaletteName(DEFAULT_PALETTE_NAME, names())}
          data-testid={`${prefix}-name-dialog`}
          onSubmit={(name) => { actions.createPalette(name); }} />
      ) : null}
      {actions && dialog?.kind === "renamePalette" ? (
        <NamePromptDialog open onOpenChange={(open) => { if (!open) setDialog(null); }}
          title="Rename Palette" label="Name" confirmLabel="Rename" initialValue={dialog.palette.name}
          data-testid={`${prefix}-name-dialog`}
          validate={(name) => names(dialog.palette.id).some((taken) => taken.toLowerCase() === name.toLowerCase()) ? `A palette named ${name} already exists.` : null}
          onSubmit={(name) => actions.renamePalette(dialog.palette.id, name)} />
      ) : null}
      {actions && dialog?.kind === "renameSwatch" ? (
        <NamePromptDialog open onOpenChange={(open) => { if (!open) setDialog(null); }}
          title="Rename Color" label="Name" confirmLabel="Rename" initialValue={dialog.swatch.name}
          data-testid={`${prefix}-name-dialog`}
          onSubmit={(name) => actions.updateSwatch(dialog.paletteId, dialog.swatch.id, { name })} />
      ) : null}
      {actions && dialog?.kind === "deletePalette" ? (
        <DeletePaletteDialog palette={dialog.palette} onCancel={() => setDialog(null)}
          onConfirm={() => {
            actions.deletePalette(dialog.palette.id);
            setDialog(null);
          }} />
      ) : null}
    </div>
  );
}

/** Confirms deleting a palette that still has colors. */
export function DeletePaletteDialog({ palette, onCancel, onConfirm }: { palette: ColorPalette; onCancel: () => void; onConfirm: () => void }) {
  const count = palette.swatches.length;
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialogContent data-testid="delete-palette-dialog">
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <Trash2Icon />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete Palette?</AlertDialogTitle>
          <AlertDialogDescription>
            {`${palette.name} and its ${count === 1 ? "color" : `${count} colors`} leave the project. Color fields keep the colors they already use. Palette Color values that use them become Missing Color and read as white.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
          <AlertDialogAction size="sm" variant="destructive" data-testid="delete-palette-confirm" onClick={onConfirm}>
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
