import { useEffect, useState } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { SelectableText } from "@haptic/editor-kit";
import type { Diagnostic } from "@haptic/scripting";
import { recordErrorScreen } from "../lib/page-error-trail";
import {
  EMPTY_SESSION_REPORT_LABELS,
  resolveSessionReportLabels,
  sessionReportLocationLabel,
  type SessionReportLabels,
  type SessionReportLocationSources,
} from "../lib/session-report-locations";
import { ProgressDialog, ProgressDialogContent, ProgressDialogFailure, ProgressDialogStatus } from "./progress-dialog-parts";

export type PlayPreparePhase = "saving" | "compiling" | "releasing";

export type PlayPrepareDialogProps = {
  open: boolean;
  phase: PlayPreparePhase;
  dirtyNames: readonly string[];
  title?: string;
  onCancel?: () => void;
};

export function PlayPrepareDialog({
  open,
  phase,
  dirtyNames,
  title = "Preparing Play",
  onCancel,
}: PlayPrepareDialogProps) {
  const [takingLonger, setTakingLonger] = useState(false);
  useEffect(() => {
    setTakingLonger(false);
    if (!open) return;
    const timer = window.setTimeout(() => setTakingLonger(true), 10000);
    return () => window.clearTimeout(timer);
  }, [open]);
  const saving = phase === "saving";
  const names = saving ? dirtyNames.join(", ") : "";
  const label = phase === "releasing" ? "Releasing Authoring View" : !saving
    ? "Compiling Graphs"
    : dirtyNames.length > 0
      ? `Saving ${dirtyNames.length} ${dirtyNames.length === 1 ? "Document" : "Documents"}`
      : "Saving Documents";
  return (
    <ProgressDialog open={open}>
      <ProgressDialogContent data-testid="play-prepare-dialog">
        <ProgressDialogStatus
          title={title}
          phase={label}
          value={null}
          valueLabel={saving ? "1 / 2" : "2 / 2"}
          detail={names || takingLonger ? (
            <div className="-mt-1 flex flex-col gap-1 pl-5.5 text-xs text-muted-foreground/80">
              {names ? <p className="truncate" title={names}>{names}</p> : null}
              {takingLonger ? (
                <p role="status">Taking longer than usual. Large documents can take more time; keep the editor open.</p>
              ) : null}
            </div>
          ) : null}
        />
        <p role="status" data-testid="play-prepare-phase" className="sr-only">
          {label}
        </p>
        {onCancel ? <div className="flex justify-end"><Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button></div> : null}
      </ProgressDialogContent>
    </ProgressDialog>
  );
}

export type PlayFailedDialogProps = {
  title: string;
  /** What happened, above the reason; defaults to a preparation failure. */
  description?: string;
  reason: string;
  /** What caused it, when it lies in the project: each links to its asset, node or line. */
  sources?: readonly Diagnostic[];
  /** Resolves the asset names and node titles of `sources`. */
  locationSources?: SessionReportLocationSources;
  onNavigate?: (source: Diagnostic) => void;
  onClose: () => void;
};

const NO_SOURCES: readonly Diagnostic[] = [];

/**
 * A Play or Simulate that did not start: a refusal (the documents are read-only, no Scene Viewport to simulate in),
 * or a preparation failure while no Output Log window is open. A cause in the project is a link to it.
 */
export function PlayFailedDialog({
  title, description = "The game could not be prepared.", reason, sources = NO_SOURCES, locationSources, onNavigate, onClose,
}: PlayFailedDialogProps) {
  useEffect(() => { recordErrorScreen(title, reason); }, [title, reason]);
  const [labels, setLabels] = useState<SessionReportLabels>(EMPTY_SESSION_REPORT_LABELS);
  useEffect(() => {
    if (sources.length === 0 || !locationSources) return;
    let current = true;
    void resolveSessionReportLabels(sources, locationSources, new Map()).then((resolved) => {
      if (current) setLabels(resolved);
    });
    return () => { current = false; };
  }, [sources, locationSources]);
  return (
    <ProgressDialog onClose={onClose}>
      <ProgressDialogContent failed data-testid="play-failed-dialog">
        <ProgressDialogFailure
          title={title}
          description={description}
          actions={(
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              Close
            </Button>
          )}
        >
          <SelectableText className="block max-h-40 overflow-y-auto rounded-md bg-destructive/5 px-3 py-2 text-xs ring-1 ring-destructive/20">
            {reason}
          </SelectableText>
          {sources.length > 0 && onNavigate ? (
            <ul className="mt-2 flex max-h-28 flex-col items-start overflow-y-auto" aria-label="Causes">
              {sources.map((source, index) => (
                <li key={index} className="max-w-full">
                  <Button
                    type="button"
                    size="sm"
                    variant="link"
                    className="h-auto min-h-7 max-w-full justify-start px-1 whitespace-normal pointer-coarse:min-h-[var(--touch-control)]"
                    data-testid="play-failed-source"
                    data-node-id={source.nodeId}
                    onClick={() => onNavigate(source)}
                  >
                    <ArrowUpRightIcon data-icon="inline-start" />
                    <span className="min-w-0 text-left [overflow-wrap:anywhere]">{sessionReportLocationLabel(labels, source)}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </ProgressDialogFailure>
      </ProgressDialogContent>
    </ProgressDialog>
  );
}
