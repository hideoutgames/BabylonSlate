import { FolderXIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { useProjectFolderPresence } from "../context/project-folder-presence-context";


/**
 * One persistent, non-blocking banner while the open project's folder cannot be found (moved, deleted, its drive
 * unplugged, its permission revoked): editing goes on in memory, Auto-Save waits and Save All writes nothing.
 * **Try Again** checks the folder again; **Choose Folder…**, where storage can pick one, rebinds the project to the
 * folder's new location (only this project's folder is taken). It goes once the folder is back.
 */
export function ProjectFolderMissingNotice() {
  const { presence, state } = useProjectFolderPresence();
  if (!presence || !state.missing) return null;
  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-[calc(var(--safe-bottom,0px)+3rem)] z-40 flex justify-center">
      <Alert variant="destructive" className="pointer-events-auto max-w-md shadow-md" data-testid="project-folder-missing">
        <FolderXIcon />
        <AlertTitle>Project Folder Missing</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <p data-testid="project-folder-missing-message">{`The project folder "${state.folderName}" cannot be found. Auto-Save is paused.`}</p>
          <p>Your changes stay open in the editor. Put the folder back, then choose Try Again.</p>
          {state.problem ? <p role="status" data-testid="project-folder-missing-problem">{state.problem}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {state.canChooseFolder ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="pointer-coarse:min-h-11"
                disabled={state.busy}
                data-testid="project-folder-missing-choose"
                onClick={() => void presence.chooseFolder()}
              >
                Choose Folder…
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              className="pointer-coarse:min-h-11"
              disabled={state.busy}
              data-testid="project-folder-missing-retry"
              onClick={() => void presence.tryAgain()}
            >
              Try Again
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}
