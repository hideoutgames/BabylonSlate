import { useEffect, useState } from "react";
import { CircleXIcon } from "lucide-react";
import { ToolbarStrip } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { usePlay } from "../context/play-context";
import { usePausedSessionError } from "../context/simulation-controls-context";
import { EMPTY_SESSION_REPORT_LABELS, resolveSessionReportLabels, sessionReportLocationLabel } from "../lib/session-report-locations";

/**
 * A slim, full-width bar under the main toolbar while a Simulation, or Play stopped in the editor, is paused on an
 * error: the message and where it came from (`Hero › Execute Script`), which the graph the editor opened does not say.
 * **Show Source** opens that place again. It goes when the session resumes or stops.
 */
export function SessionErrorNotice() {
  const error = usePausedSessionError();
  const { openSessionSource, reportLocationSources } = usePlay();
  const [labels, setLabels] = useState(EMPTY_SESSION_REPORT_LABELS);
  useEffect(() => {
    if (!error) return;
    let current = true;
    void resolveSessionReportLabels([error], reportLocationSources, new Map()).then((resolved) => {
      if (current) setLabels(resolved);
    });
    return () => { current = false; };
  }, [error, reportLocationSources]);
  if (!error) return null;
  // An asset still being named, or gone from the project, shows no raw id.
  const location = error.assetGuid && labels.assets.has(error.assetGuid) ? sessionReportLocationLabel(labels, error) : null;
  return (
    <ToolbarStrip className="gap-x-2 gap-y-1 py-1 text-xs" data-testid="session-error">
      <CircleXIcon aria-hidden className="size-4 shrink-0 text-destructive" />
      <span role="status" aria-atomic="true" className="line-clamp-3 min-w-0 flex-1 basis-64 break-words" data-testid="session-error-message">
        <span className="font-medium">{error.message}</span>
        {location ? <span className="ms-2 text-muted-foreground">{location}</span> : null}
      </span>
      {error.assetGuid ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ms-auto shrink-0 pointer-coarse:min-h-[var(--touch-control)]"
          data-testid="session-error-show"
          onClick={() => { void openSessionSource({ severity: "error", ...error }); }}
        >
          Show Source
        </Button>
      ) : null}
    </ToolbarStrip>
  );
}
