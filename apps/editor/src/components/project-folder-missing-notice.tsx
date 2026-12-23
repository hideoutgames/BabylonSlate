import { FolderXIcon } from "lucide-react";
import { ToolbarStrip } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { useProjectFolderPresence } from "../context/project-folder-presence-context";

/**
 * A slim, full-width bar under the main toolbar while the open project's folder cannot be found (moved, deleted, its
 * drive unplugged, its permission revoked). It sits in the shell's flow, so it pushes the workspace down instead of
 * covering panels. Editing goes on in memory, Auto-Save waits and Save All writes nothing. **Try Again** checks the
 * folder again (still gone replaces the message); **Choose Folder…**, where storage can pick one, rebinds the
 * project to the folder's new location (only this project's folder is taken). It goes once the folder is back.
 *
 * Only the message is a live region: it is announced when the bar appears and when its text changes, never for a
 * check that finds nothing new (a probe does not change the text).
 */
export function ProjectFolderMissingNotice() {
  const { presence, state } = useProjectFolderPresence();
  if (!presence || !state.missing) return null;
  return (
    <ToolbarStrip className="gap-x-2 gap-y-1 py-1 text-xs" data-testid="project-folder-missing">
      <FolderXIcon aria-hidden className="size-4 shrink-0 text-destructive" />
      <span role="status" aria-atomic="true" className="min-w-0 flex-1 basis-64" data-testid="project-folder-missing-message">
        {state.problem ?? (
          <>
            <span className="font-medium">{`The project folder "${state.folderName}" cannot be found. Auto-Save is paused.`}</span>
            {" Your changes stay open in the editor."}
          </>
        )}
      </span>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {state.canChooseFolder ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="pointer-coarse:min-h-[var(--touch-control)]"
            disabled={state.busy}
            data-testid="project-folder-missing-choose"
            onClick={() => void presence.chooseFolder()}
          >
            Choose Folder…
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-[var(--touch-control)]"
          disabled={state.busy}
          data-testid="project-folder-missing-retry"
          onClick={() => void presence.tryAgain()}
        >
          Try Again
        </Button>
      </div>
    </ToolbarStrip>
  );
}
