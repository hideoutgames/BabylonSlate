import { Fragment } from "react";
import { SelectableText } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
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
import type { ExternalChangePrompt } from "../context/document-context-types";

/**
 * Changed files as a contained-scrolling list. A path wraps at its folder separators (and anywhere inside a name
 * too long for one line), so the whole path, file name included, stays readable at any popup width.
 */
function ChangedFileList({ paths, testId }: { paths: string[]; testId: string }) {
  return (
    <ul
      className="max-h-48 divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-sm"
      data-testid={testId}
    >
      {paths.map((path) => {
        const folders = path.split("/");
        const name = folders.pop() ?? path;
        return (
          <li key={path} className="px-3 py-1.5 wrap-anywhere">
            <SelectableText>
              {folders.length > 0 ? (
                <span className="text-muted-foreground">
                  {folders.map((folder, index) => (
                    <Fragment key={index}>{folder}/<wbr /></Fragment>
                  ))}
                </span>
              ) : null}
              <span>{name}</span>
            </SelectableText>
          </li>
        );
      })}
    </ul>
  );
}

export function ExternalChangeDialogs({
  prompt,
  onReloadProject,
  onReloadDocs,
  onKeepEdits,
  onDismiss,
}: {
  prompt: ExternalChangePrompt | null;
  onReloadProject: () => void;
  onReloadDocs: (paths: string[]) => void;
  onKeepEdits: () => void;
  onDismiss: () => void;
}) {
  if (!prompt || prompt.kind === "none") return null;

  if (prompt.kind === "reload-project") {
    return (
      <AlertDialog open onOpenChange={(open) => { if (!open) onDismiss(); }}>
        <AlertDialogContent data-testid="external-change-reload-project">
          <AlertDialogHeader>
            <AlertDialogTitle>Reload Project</AlertDialogTitle>
            <AlertDialogDescription>
              Many files changed on disk, or project.json changed. Reload the
              project from disk? Documents with unsaved edits stay as they are.
              Unsaved Project Settings are lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {prompt.error ? <p role="alert" className="text-sm text-destructive wrap-anywhere">{prompt.error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel
              className="min-h-[var(--touch-control)]"
              data-testid="external-change-reload-project-cancel"
            >
              Keep Open
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-[var(--touch-control)]"
              data-testid="external-change-reload-project-confirm"
              onClick={onReloadProject}
            >
              Reload Project
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  if (prompt.kind === "dirty-disk") {
    return (
      <AlertDialog open onOpenChange={(open) => { if (!open) onDismiss(); }}>
        <AlertDialogContent data-testid="external-change-dirty-disk">
          <AlertDialogHeader>
            <AlertDialogTitle>File Changed on Disk</AlertDialogTitle>
            <AlertDialogDescription>
              Unsaved edits will be lost if you reload from disk:
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ChangedFileList paths={prompt.dirtyChangedPaths} testId="external-change-dirty-disk-files" />
          <AlertDialogFooter>
            <Button
              type="button"
              variant="secondary"
              className="min-h-[var(--touch-control)]"
              data-testid="external-change-keep-edits"
              onClick={onKeepEdits}
            >
              Keep Edits
            </Button>
            <AlertDialogAction
              className="min-h-[var(--touch-control)]"
              data-testid="external-change-reload-from-disk"
              onClick={() => onReloadDocs(prompt.dirtyChangedPaths)}
            >
              Reload From Disk
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <AlertDialogContent data-testid="external-change-reload-clean">
        <AlertDialogHeader>
          <AlertDialogTitle>Reload From Disk</AlertDialogTitle>
          <AlertDialogDescription>
            These open files changed on disk:
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ChangedFileList paths={prompt.cleanChangedPaths} testId="external-change-reload-clean-files" />
        <AlertDialogFooter>
          <AlertDialogCancel
            className="min-h-[var(--touch-control)]"
            data-testid="external-change-reload-clean-cancel"
          >
            Keep Open
          </AlertDialogCancel>
          <AlertDialogAction
            className="min-h-[var(--touch-control)]"
            data-testid="external-change-reload-clean-confirm"
            onClick={() => onReloadDocs(prompt.cleanChangedPaths)}
          >
            Reload From Disk
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
