import { useEffect } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { useDocumentActions, useEditorShellState } from "../context/document-context";

/** Long enough to read; the notice never blocks editing meanwhile. */
const NOTICE_DURATION_MS = 8000;

/**
 * Floating, non-blocking notice over a document: its last edit applied but
 * was larger than the Undo memory limit, so it cleared the Undo history; or an
 * Undo or Redo that changes other files too was refused.
 */
export function UndoHistoryNotice({ documentId }: { documentId: string }) {
  const { dismissUndoHistoryNotice } = useDocumentActions();
  const { undoHistoryNotice } = useEditorShellState();
  const notice = undoHistoryNotice?.documentId === documentId ? undoHistoryNotice : null;
  const sequence = notice?.sequence ?? null;
  useEffect(() => {
    if (sequence === null) return;
    const timer = setTimeout(dismissUndoHistoryNotice, NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [dismissUndoHistoryNotice, sequence]);
  if (!notice) return null;
  const { refused } = notice;
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex justify-end">
      <Alert role="status" className="pointer-events-auto max-w-sm shadow-md" data-testid="undo-history-notice">
        <AlertTitle>{refused ? `Can't ${refused.direction === "undo" ? "Undo" : "Redo"}` : "Can't Be Undone"}</AlertTitle>
        <AlertDescription>
          {refused ? refused.reason : "This edit can't be undone because it is larger than the Undo Memory Limit."}
        </AlertDescription>
        <AlertAction>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pointer-coarse:min-h-[var(--touch-control)]"
            data-testid="undo-history-notice-dismiss"
            onClick={dismissUndoHistoryNotice}
          >
            Dismiss
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
