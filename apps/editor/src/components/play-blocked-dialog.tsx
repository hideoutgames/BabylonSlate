import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { isBlockingError, type Diagnostic } from "@haptic/scripting";
import { PLAY_LAUNCH_ATTRIBUTE } from "../lib/keep-keyboard-focus";
import { recordErrorScreen } from "../lib/page-error-trail";
import {
  EMPTY_SESSION_REPORT_LABELS,
  resolveSessionReportLabels,
  sessionReportLocationLabel,
  type SessionReportLabels,
  type SessionReportLocationSources,
} from "../lib/session-report-locations";
import { DiagnosticResultRow } from "./diagnostic-result-row";

export type PlayBlockedDialogProps = {
  open: boolean;
  diagnostics: Diagnostic[];
  title: string;
  description: string;
  onOpenChange: (open: boolean) => void;
  onNavigate: (d: Diagnostic) => void;
  /** Offers **Play Anyway** (with **Cancel**); without it Play cannot run and the dialog offers only **Close**. */
  onPlayAnyway?: () => void;
  /** Resolves each row's asset name and node title, as the Preview Session Report does; without it rows show raw ids. */
  locationSources?: SessionReportLocationSources;
};

/**
 * The errors that stop Play, one row each, as Compiler Results and the Preview Session Report show them: the message,
 * then the code and where it is (`Hero › Print String`); choosing a row goes to its source. Compile errors offer Play
 * Anyway, a missing required asset does not.
 */
export function PlayBlockedDialog({
  open,
  diagnostics,
  title,
  description,
  onOpenChange,
  onNavigate,
  onPlayAnyway,
  locationSources,
}: PlayBlockedDialogProps) {
  // The errors that stop Play; one that does not (`ref.missing_pin`) stays in Compiler Results only.
  const errors = useMemo(() => diagnostics.filter(isBlockingError), [diagnostics]);
  const [labels, setLabels] = useState<SessionReportLabels>(EMPTY_SESSION_REPORT_LABELS);
  useEffect(() => {
    if (!open || !locationSources) return;
    let current = true;
    void resolveSessionReportLabels(errors, locationSources, new Map()).then((resolved) => {
      if (current) setLabels(resolved);
    });
    return () => { current = false; };
  }, [open, errors, locationSources]);
  const first = errors[0] ? `${errors[0].code}: ${errors[0].message}` : "";
  useEffect(() => {
    if (open) recordErrorScreen(title, `${errors.length} error${errors.length === 1 ? "" : "s"}${first ? `, first ${first}` : ""}`);
  }, [open, title, errors.length, first]);
  // The Play button is disabled while Play starts, which drops its focus before this dialog can note where to return it.
  const focusLost = useRef(false);
  useLayoutEffect(() => {
    if (open) focusLost.current = document.activeElement === document.body;
  }, [open]);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        // A column, so the list takes the height left over and scrolls while the buttons stay in view.
        className="flex max-h-[85svh] flex-col overflow-hidden"
        data-testid="play-blocked-dialog"
        finalFocus={() => (focusLost.current ? document.querySelector<HTMLElement>(`[${PLAY_LAUNCH_ATTRIBUTE}]`) : null) ?? true}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {errors.map((d, i) => (
            <div key={`${d.code}-${i}`} className="min-h-11 shrink-0">
              <DiagnosticResultRow
                severity="error"
                message={d.message}
                code={d.code}
                // A Code asset's message starts with its line; an Execute Script's does not.
                location={d.assetGuid
                  ? sessionReportLocationLabel(labels, d.message.startsWith(`Line ${d.bodyLine}: `) ? { ...d, bodyLine: undefined } : d)
                  : undefined}
                nodeId={d.nodeId}
                wrapMessage
                testId="play-blocked-row"
                onSelect={() => onNavigate(d)}
                onOpen={() => onNavigate(d)}
              />
            </div>
          ))}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{onPlayAnyway ? "Cancel" : "Close"}</AlertDialogCancel>
          {onPlayAnyway ? (
            <AlertDialogAction
              data-testid="play-anyway"
              onClick={() => {
                onPlayAnyway();
              }}
            >
              Play Anyway
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
