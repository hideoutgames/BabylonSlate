import { useCallback, useRef, useState, type ReactNode } from "react";
import type { AssetRegistry } from "@haptic/assets";
import { DEFAULT_MSDF_ATLAS_OPTIONS, type MsdfAtlasOptions, type MsdfAtlasReport } from "@haptic/assets/msdf-atlas-options";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { generateAndAttachMsdfAtlas, msdfProgressFraction } from "../lib/font-msdf-atlas";
import type { LockLookup } from "../lib/locked-writes";
import { ImportProgressDialog, type ImportProgress } from "./import-progress-dialog";
import { MsdfAtlasOptionsDialog } from "./msdf-atlas-dialog";

type Target = { guid: string; name: string; regenerate: boolean; payload?: unknown };
type Outcome = { title: string; message: string };

/**
 * **Generate MSDF Atlas…** for one Font: the options dialog, then a cancelable progress dialog while the worker
 * generates, then a notice listing skipped characters or the error. `onGenerated` runs after the atlas is attached.
 */
export function useMsdfAtlasGeneration({
  assetRegistry,
  sourceControl,
  onGenerated,
}: {
  assetRegistry: AssetRegistry | null;
  sourceControl: LockLookup;
  onGenerated?: (fontGuid: string, report: MsdfAtlasReport) => void | Promise<void>;
}): { request: (target: Target) => void; running: boolean; dialogs: ReactNode } {
  const [target, setTarget] = useState<Target | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const job = useRef<AbortController | null>(null);
  // The last options chosen in this editor session prefill the next dialog.
  const lastOptions = useRef<MsdfAtlasOptions>({ ...DEFAULT_MSDF_ATLAS_OPTIONS });

  const run = useCallback(async (font: Target, options: MsdfAtlasOptions) => {
    if (!assetRegistry || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    lastOptions.current = options;
    const title = font.regenerate ? "Regenerating MSDF Atlas" : "Generating MSDF Atlas";
    setProgress({ title, phase: font.name, completed: 0, total: 1, fraction: 0, canceling: false });
    try {
      const report = await generateAndAttachMsdfAtlas(assetRegistry, font.guid, options, {
        sourceControl,
        payload: font.payload,
        signal: controller.signal,
        onProgress: (step) => setProgress((current) => current && {
          ...current,
          phase: step.phase === "encoding" ? `${font.name}: Writing Atlas` : `${font.name}: ${step.completed} / ${step.total} Glyphs`,
          fraction: msdfProgressFraction(step),
        }),
      });
      await onGenerated?.(font.guid, report);
      if (report.missing.length > 0) {
        setOutcome({
          title: "MSDF Atlas Generated",
          message: `${font.name} has no glyph for ${report.missing.length === 1 ? "this character" : `these ${report.missing.length} characters`}, so the atlas skips ${report.missing.length === 1 ? "it" : "them"}: ${report.missing.join(" ")}`,
        });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setOutcome({ title: "MSDF Atlas Not Generated", message: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      job.current = null;
      setProgress(null);
    }
  }, [assetRegistry, onGenerated, sourceControl]);

  const request = useCallback((next: Target) => {
    if (!job.current) setTarget(next);
  }, []);

  const dialogs = (
    <>
      {target ? (
        <MsdfAtlasOptionsDialog
          regenerate={target.regenerate}
          initial={lastOptions.current}
          onOpenChange={(open) => {
            if (!open) setTarget(null);
          }}
          onGenerate={(options) => {
            const font = target;
            setTarget(null);
            void run(font, options);
          }}
        />
      ) : null}
      <ImportProgressDialog
        progress={progress}
        onCancel={() => {
          job.current?.abort();
          setProgress((current) => current && { ...current, canceling: true });
        }}
      />
      <AlertDialog open={outcome !== null} onOpenChange={(open) => { if (!open) setOutcome(null); }}>
        <AlertDialogContent data-testid="msdf-atlas-outcome">
          <AlertDialogHeader>
            <AlertDialogTitle>{outcome?.title}</AlertDialogTitle>
            <AlertDialogDescription>{outcome?.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setOutcome(null)}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  return { request, running: progress !== null, dialogs };
}
