import { useEffect, useState } from "react";
import { recordErrorScreen } from "../lib/page-error-trail";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { Button } from "@haptic/ui/components/button";
import { useDocumentActions, useEditorShellState } from "../context/document-context";
import type { SaveFailed, SaveFailedPurpose } from "../context/document-context-types";
import { useRetainedValue } from "../lib/use-retained-value";

const LOCKED = "Someone else has locked these files, so your changes to them weren't saved. Everything else was saved.";
const NOT_WRITTEN = "These new assets could not be written, so they stay unsaved in the editor. Everything else was saved.";
const MOVED = "These assets were renamed or moved during the save, so your changes to them weren't saved. Save again to write them where they are now. Everything else was saved.";
const MIXED = "Some files weren't saved, for the reasons below. Everything else was saved.";

const PURPOSE_NOTES: Record<SaveFailedPurpose, string> = {
  save: "",
  play: " Play didn't start: discard these changes, wait until the lock is released, or choose Play Without Saving.",
  preview: " Preview Build plays saved files only, so it didn't start until these changes are saved or discarded.",
  packaging: " Packaging uses the saved project, so it didn't start until these changes are saved or discarded.",
};

function description(failed: SaveFailed): string {
  const reasons = [failed.documents.length > 0 && LOCKED, failed.assets.length > 0 && NOT_WRITTEN, failed.moved.length > 0 && MOVED].filter((reason) => reason !== false);
  const note = failed.purpose === "play" && reasons.length === 1 && reasons[0] === MOVED ? " Play didn't start until these changes are saved." : PURPOSE_NOTES[failed.purpose];
  return `${reasons.length === 1 ? reasons[0] : MIXED}${note}`;
}

const EMPTY: SaveFailed = { documents: [], assets: [], moved: [], purpose: "save" };

/**
 * **Save Failed**: a Save All the user asked for (Save All, the close
 * prompt's Save All, Play's save) left documents unsaved because someone else
 * has locked their files, new assets unsaved because their files could not
 * be written, or documents unsaved because their asset was renamed or moved
 * meanwhile. One prompt names every such file with its lock's holder, the
 * write error or that it moved. **Discard Changes** (offered for locked documents) reloads
 * them from disk; **Ignore** (and Escape) keeps everything in the editor,
 * still unsaved: a new asset stays in memory for the next Save All.
 */
export function SaveFailedDialog() {
  const { saveFailed } = useEditorShellState();
  const { dismissSaveFailed, discardDocumentChanges } = useDocumentActions();
  const shown = useRetainedValue(saveFailed, EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const failedCount = saveFailed?.documents.length ?? 0;
  const failedAssets = saveFailed?.assets.length ?? 0;
  const movedCount = saveFailed?.moved.length ?? 0;
  useEffect(() => {
    if (failedCount) recordErrorScreen("Save Failed", `${failedCount} document${failedCount === 1 ? "" : "s"} locked by someone else were not saved`);
  }, [failedCount]);
  useEffect(() => {
    if (failedAssets) recordErrorScreen("Save Failed", `${failedAssets} new asset${failedAssets === 1 ? "" : "s"} could not be written`);
  }, [failedAssets]);
  useEffect(() => {
    if (movedCount) recordErrorScreen("Save Failed", `${movedCount} document${movedCount === 1 ? "" : "s"} moved during the save were not saved`);
  }, [movedCount]);
  const ignore = () => {
    setError(false);
    dismissSaveFailed();
  };
  const discard = async () => {
    setBusy(true);
    setError(false);
    try {
      if (await discardDocumentChanges(shown.documents.map((doc) => doc.path))) dismissSaveFailed();
      else setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog open={saveFailed !== null} onOpenChange={(next) => { if (!next && !busy) ignore(); }}>
      <AlertDialogContent data-testid="save-failed-dialog" data-purpose={shown.purpose}>
        <AlertDialogHeader>
          <AlertDialogTitle>Save Failed</AlertDialogTitle>
          <AlertDialogDescription>{description(shown)}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-48 divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-sm" data-testid="save-failed-files">
          {shown.documents.map((doc) => (
            <li key={doc.id} className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-1.5" title={doc.path}>
              <span className="min-w-0 truncate">{doc.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">Locked by {doc.holder}</span>
            </li>
          ))}
          {shown.assets.map((asset) => (
            <li key={asset.path} className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-1.5" title={`${asset.path}: ${asset.error}`}>
              <span className="min-w-0 truncate">{asset.label}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">{asset.error}</span>
            </li>
          ))}
          {shown.moved.map((doc) => (
            <li key={doc.path} className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-1.5" title={doc.path}>
              <span className="min-w-0 truncate">{doc.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">Renamed or moved</span>
            </li>
          ))}
        </ul>
        {error ? (
          <p role="alert" className="text-sm text-destructive" data-testid="save-failed-discard-error">
            The changes could not be discarded now. Try again once Play, a Simulation or a pull has finished.
          </p>
        ) : null}
        <AlertDialogFooter>
          {shown.documents.length > 0 ? (
            <Button variant="secondary" data-testid="save-failed-discard" disabled={busy} onClick={() => void discard()}>
              Discard Changes
            </Button>
          ) : null}
          <AlertDialogAction data-testid="save-failed-ignore" disabled={busy} onClick={ignore}>
            Ignore
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
