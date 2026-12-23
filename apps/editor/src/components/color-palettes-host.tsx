import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { COLOR_PALETTE_FILE_EXTENSION, type ColorPalette } from "@haptic/core";
import { ColorPaletteProvider, type ColorPaletteActions, type ColorPaletteContextValue } from "@haptic/editor-kit";
import { Alert, AlertAction, AlertDescription } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { pickImportFiles } from "@haptic/vfs";
import { useDocumentActions, useProjectState, useRegistryState } from "../context/document-context";
import { saveExportFile, savedFileNotice } from "../lib/file-export";
import {
  addSwatch,
  appendPalette,
  colorPaletteFileBytes,
  colorPaletteFileName,
  createPalette,
  deletePalette,
  duplicatePalette,
  duplicateSwatch,
  moveSwatch,
  readActivePaletteId,
  readColorPaletteFile,
  removeSwatch,
  renamePalette,
  resolveActivePaletteId,
  updateSwatch,
  writeActivePaletteId,
} from "../services/color-palettes";
import { useOpenProjectSettings } from "./project-settings-opener";

/** Long enough to read; the notice never blocks editing meanwhile. */
const NOTICE_DURATION_MS = 8000;
const NO_PALETTES: ColorPalette[] = [];

type PaletteNotice = { tone: "info" | "error"; text: string };

/**
 * Supplies the open project's color palettes to every color picker below it (`ColorPaletteProvider`), and null
 * while no project is open. Each action writes `colorPalettes` as one Project Settings change, as the Project
 * Settings pages do, so it marks the project unsaved and saves with it. Export and Load report through a floating
 * notice. Children are passed through, so a palette change re-renders only the pickers that read it.
 */
export function ColorPalettesHost({ children }: { children: ReactNode }) {
  const { updateProjectSettings } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const { projectGuid } = useRegistryState();
  const openSettings = useOpenProjectSettings();
  const hasProject = Boolean(projectDocument);
  const palettes = projectDocument?.settings.colorPalettes ?? NO_PALETTES;
  // Consecutive actions in one tap (create a palette, then add to it) build on each other before React renders.
  const latest = useRef(palettes);
  useLayoutEffect(() => {
    latest.current = palettes;
  }, [palettes]);
  const [remembered, setRemembered] = useState<{ guid: string | null; id: string | null }>(() => ({ guid: projectGuid, id: readActivePaletteId(projectGuid) }));
  if (remembered.guid !== projectGuid) setRemembered({ guid: projectGuid, id: readActivePaletteId(projectGuid) });
  const activePaletteId = resolveActivePaletteId(palettes, remembered.guid === projectGuid ? remembered.id : null);
  const [notice, setNotice] = useState<PaletteNotice | null>(null);
  const dismissNotice = useCallback(() => setNotice(null), []);

  const setActivePaletteId = useCallback((paletteId: string) => {
    setRemembered({ guid: projectGuid, id: paletteId });
    writeActivePaletteId(projectGuid, paletteId);
  }, [projectGuid]);

  const actions = useMemo((): ColorPaletteActions => {
    const write = (next: ColorPalette[]) => {
      latest.current = next;
      updateProjectSettings({ colorPalettes: next });
    };
    const created = (edit: { palettes: ColorPalette[]; id: string }) => {
      write(edit.palettes);
      setActivePaletteId(edit.id);
      return edit.id;
    };
    return {
      createPalette: (name) => created(createPalette(latest.current, name)),
      renamePalette: (paletteId, name) => write(renamePalette(latest.current, paletteId, name)),
      deletePalette: (paletteId) => write(deletePalette(latest.current, paletteId)),
      duplicatePalette: (paletteId) => {
        const edit = duplicatePalette(latest.current, paletteId);
        return edit ? created(edit) : "";
      },
      addSwatch: (paletteId, color, name) => {
        const edit = addSwatch(latest.current, paletteId, color, name);
        if (!edit) return "";
        write(edit.palettes);
        return edit.id;
      },
      updateSwatch: (paletteId, swatchId, patch) => write(updateSwatch(latest.current, paletteId, swatchId, patch)),
      duplicateSwatch: (paletteId, swatchId) => {
        const edit = duplicateSwatch(latest.current, paletteId, swatchId);
        if (!edit) return "";
        write(edit.palettes);
        return edit.id;
      },
      removeSwatch: (paletteId, swatchId) => write(removeSwatch(latest.current, paletteId, swatchId)),
      moveSwatch: (paletteId, swatchId, toIndex) => write(moveSwatch(latest.current, paletteId, swatchId, toIndex)),
      addPalette: (source) => created(appendPalette(latest.current, source)),
      exportPalette: async (paletteId) => {
        const palette = latest.current.find((entry) => entry.id === paletteId);
        if (!palette) return;
        setNotice(null);
        try {
          // Called inside the tap, before any await: Safari shares only during one.
          const saved = await saveExportFile(colorPaletteFileBytes(palette), colorPaletteFileName(palette.name), "application/json");
          const text = savedFileNotice(palette.name, saved);
          setNotice(text ? { tone: "info", text } : null);
        } catch {
          setNotice({ tone: "error", text: `Couldn't export ${palette.name}.` });
        }
      },
      loadPalette: async () => {
        setNotice(null);
        let file;
        try {
          [file] = await pickImportFiles({ multiple: false, accept: COLOR_PALETTE_FILE_EXTENSION });
        } catch {
          setNotice({ tone: "error", text: "Couldn't open the palette file." });
          return null;
        }
        if (!file) return null;
        const read = readColorPaletteFile(file);
        if (!read.ok) {
          setNotice({ tone: "error", text: read.error });
          return null;
        }
        return created(appendPalette(latest.current, read.palette));
      },
    };
  }, [setActivePaletteId, updateProjectSettings]);

  const openProjectSettings = useMemo(() => (openSettings ? () => openSettings("colorPalettes") : undefined), [openSettings]);
  const value = useMemo((): ColorPaletteContextValue | null => hasProject
    ? { palettes, activePaletteId, setActivePaletteId, actions, ...(openProjectSettings ? { openProjectSettings } : {}) }
    : null, [actions, activePaletteId, hasProject, openProjectSettings, palettes, setActivePaletteId]);

  return (
    <ColorPaletteProvider value={value}>
      {children}
      {notice ? <ColorPaletteNotice notice={notice} onDismiss={dismissNotice} /> : null}
    </ColorPaletteProvider>
  );
}

/**
 * Floating, non-blocking result of a palette Export or Load, like the editor's other floating notices. Portaled
 * after any open dialog, so it shows above Project Settings or a color picker.
 */
function ColorPaletteNotice({ notice, onDismiss }: { notice: PaletteNotice; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);
  return createPortal(
    <div className="pointer-events-none fixed inset-x-2 bottom-[calc(var(--safe-bottom,0px)+3rem)] z-50 flex justify-center" data-popup-picker="">
      <Alert
        role={notice.tone === "error" ? "alert" : "status"}
        variant={notice.tone === "error" ? "destructive" : "default"}
        className="pointer-events-auto max-w-sm shadow-md"
        data-testid="color-palette-notice"
      >
        <AlertDescription>{notice.text}</AlertDescription>
        <AlertAction>
          <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-[var(--touch-control)]" data-testid="color-palette-notice-dismiss" onClick={onDismiss}>
            Dismiss
          </Button>
        </AlertAction>
      </Alert>
    </div>,
    document.body,
  );
}
