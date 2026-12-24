import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Alert, AlertAction, AlertDescription } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";

/** Long enough to read; the notice never blocks editing meanwhile. */
const NOTICE_DURATION_MS = 8000;

export type FloatingNoticeContent = { tone: "info" | "error"; text: string };

/**
 * Floating, non-blocking result of an action that has no place of its own to report in, until **Dismiss** or a few
 * seconds pass. Portaled after any open dialog, so it shows above it. A new `notice` object starts the time again.
 */
export function FloatingNotice({ notice, onDismiss, "data-testid": testId }: {
  notice: FloatingNoticeContent;
  onDismiss: () => void;
  "data-testid": string;
}) {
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
        data-testid={testId}
      >
        <AlertDescription>{notice.text}</AlertDescription>
        <AlertAction>
          <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-[var(--touch-control)]" data-testid={`${testId}-dismiss`} onClick={onDismiss}>
            Dismiss
          </Button>
        </AlertAction>
      </Alert>
    </div>,
    document.body,
  );
}
