import { useEffect, useState } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { PROJECT_TAKEN_MESSAGE, subscribeProjectTaken } from "@haptic/vfs";

/**
 * Floating notice that stays while this tab's project was opened in another
 * tab (Open Here there): the editor is read-only, unsaved edits stay in memory
 * unsaved, and **Close Project** leaves without writing.
 */
export function ProjectTakenNotice({ onCloseProject }: { onCloseProject: () => void }) {
  const [taken, setTaken] = useState(false);
  useEffect(() => subscribeProjectTaken(() => setTaken(true)), []);
  if (!taken) return null;
  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-[calc(var(--safe-bottom,0px)+3rem)] z-40 flex justify-center">
      <Alert role="status" className="pointer-events-auto max-w-sm shadow-md" data-testid="project-taken-notice">
        <AlertTitle>Opened in Another Tab</AlertTitle>
        <AlertDescription>{PROJECT_TAKEN_MESSAGE}</AlertDescription>
        <AlertAction>
          <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-[var(--touch-control)]" onClick={onCloseProject}>
            Close Project
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
