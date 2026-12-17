import { useEffect, useState } from "react";
import { Button } from "@haptic/ui/components/button";
import { SelectableText } from "@haptic/editor-kit";
import { recordErrorScreen } from "../lib/page-error-trail";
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
  onClose: () => void;
};

/**
 * A Play or Simulate that did not start: a refusal (the documents are read-only, no Scene Viewport to simulate in),
 * or a preparation failure while no Output Log window is open.
 */
export function PlayFailedDialog({ title, description = "The game could not be prepared.", reason, onClose }: PlayFailedDialogProps) {
  useEffect(() => { recordErrorScreen(title, reason); }, [title, reason]);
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
        </ProgressDialogFailure>
      </ProgressDialogContent>
    </ProgressDialog>
  );
}
