import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { Button } from "@haptic/ui/components/button";
import { Progress } from "@haptic/ui/components/progress";
import { SelectableText } from "@haptic/editor-kit";
import { useDocumentActions, useIntegratedSync, useIntegratedSyncState, useSaveState } from "../context/document-context";
import type { AuthoringHold, PulledReloadFailure } from "../context/document-context-types";
import { transferLabel } from "../lib/source-control-labels";
import { useTransferBytes } from "../lib/transfer-bytes";
import { unsavedWorkLabels } from "../lib/dirty-document-prompts";
import { ProgressDialog, ProgressDialogContent, ProgressDialogFailure } from "./progress-dialog-parts";
import type { UnsavedDocumentsDialog } from "./source-control-unsaved-dialog";

/** Where a flow that rewrites working files stands before it runs. */
export type RewriteStart =
  | { kind: "blocked"; reason: string }
  | { kind: "unsaved" }
  | { kind: "confirm" };

/**
 * The steps Pull, Switch Branch and Revert share before and while they
 * rewrite working files: refused while documents are read-only (Play, a
 * Simulation, another rewrite), then the unsaved documents it would reload
 * saved (**Save All**) or discarded (reloaded from disk), then its own
 * confirmation; from there `hold()` keeps documents read-only until its
 * files are reloaded (`applyPulledChanges`), released by `done()` or unmount.
 * `path` limits the documents to one asset's (Revert); otherwise every
 * unsaved document and Project Settings count. A reload that could not load
 * every changed file (`reload`) keeps documents read-only and saves refused
 * until **Retry** loads them (`retryReload`) or **Close Project**
 * (`closeProjectAfterReload`); the flow shows `ReloadFailedDialog` meanwhile.
 */
// The hook and the progress it drives belong together.
// eslint-disable-next-line react-refresh/only-export-components
export function useRewriteFlow<Step extends { kind: string }>({ path, reason, onDone }: {
  path?: string;
  /** Why documents are read-only; Play and Simulation name it when they refuse to start. */
  reason: string;
  onDone: () => void;
}) {
  const { dirtyDocuments, unsavedAssets, projectDirty } = useSaveState();
  const { saveAll, confirmExternalChangeReloadDocs, confirmExternalChangeReloadProject, discardUnsavedAssets, getAuthoringLock, lockAuthoring, applyPulledChanges, withProjectWrites, closeProject } = useDocumentActions();
  const dirty = path === undefined ? dirtyDocuments : dirtyDocuments.filter((doc) => doc.ref.path === path);
  const project = path === undefined && projectDirty;
  // A whole-project rewrite (pull, branch switch) asks about never-saved assets as it does about edits; one file's does not.
  const newAssets = path === undefined ? unsavedAssets : [];
  const unsaved = dirty.length > 0 || newAssets.length > 0 || project;
  const [step, setStep] = useState<Step | RewriteStart>(() => {
    // Open documents could not reload while Play or a Simulation holds them.
    const lock = getAuthoringLock();
    if (lock.readOnly) return { kind: "blocked", reason: lock.reason ?? "Documents are read-only right now." };
    return unsaved ? { kind: "unsaved" } : { kind: "confirm" };
  });
  const [busy, setBusy] = useState(false);
  /** Why the unsaved step's last Save All or Discard left work unsaved. */
  const [unsavedError, setUnsavedError] = useState<string | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const held = useRef<AuthoringHold | null>(null);
  const release = useCallback(() => {
    held.current?.release();
    held.current = null;
  }, []);
  useEffect(() => release, [release]);
  const done = useCallback(() => {
    release();
    onDoneRef.current();
  }, [release]);

  // A save that lands while the prompt is open (Auto-Save) leaves nothing to ask about.
  useEffect(() => {
    if (step.kind === "unsaved" && !unsaved && !busy) setStep({ kind: "confirm" });
  }, [busy, step.kind, unsaved]);

  /** Documents read-only from now until `done()` (the reload releases the hold itself when it applies). */
  const hold = (): AuthoringHold => {
    if (!held.current) {
      const releaseLock = lockAuthoring(reason);
      held.current = { lock: getAuthoringLock(), release: releaseLock };
    }
    return held.current;
  };

  /**
   * Loads the files the flow changed, in its write-queue turn, under its hold:
   * null once they are loaded, else what could not be (the failure holds the
   * documents from then on, released by `done()`).
   */
  const reload = async (paths: readonly string[]): Promise<PulledReloadFailure | null> => {
    const holding = hold();
    const failure = await applyPulledChanges(paths, holding);
    // The reload released it already; again is harmless.
    if (!failure) holding.release();
    held.current = failure ?? null;
    return failure ?? null;
  };

  /** **Retry**: loads the files that were not loaded again, in a write-queue turn of its own. */
  const retryReload = async (paths: readonly string[]): Promise<PulledReloadFailure | null> => {
    setBusy(true);
    try {
      return await withProjectWrites(() => reload(paths));
    } finally {
      setBusy(false);
    }
  };

  /**
   * **Close Project** instead of retrying: nothing stays open with the old
   * content (null once closed). A project that does not close (unsaved work
   * a Revert left elsewhere) tries the reload again, so documents stay held
   * if it fails.
   */
  const closeProjectAfterReload = async (paths: readonly string[]): Promise<PulledReloadFailure | null> => {
    setBusy(true);
    try {
      // The close refuses while documents are read-only.
      release();
      if ((await closeProject()).outcome === "closed") return null;
      return await withProjectWrites(() => reload(paths));
    } finally {
      setBusy(false);
    }
  };

  /** False, and the flow shows why, when a lock arrived since it opened (Play, a pull). */
  const allowed = (): boolean => {
    const lock = getAuthoringLock();
    if (!lock.readOnly || held.current) return true;
    setStep({ kind: "blocked", reason: lock.reason ?? "Documents are read-only right now." });
    return false;
  };

  const saveFirst = async () => {
    setBusy(true);
    setUnsavedError(null);
    try {
      // Documents someone else has locked stay unsaved and listed here, under Save Failed: its
      // Discard Changes moves the flow on, Ignore leaves Discard or Cancel here. So do documents whose
      // asset was renamed or moved during the save: saving again writes them. Migrations
      // that refuse the save open their own prompt; the flow waits for another request.
      const outcome = await saveAll();
      if (outcome === "saved") setStep({ kind: "confirm" });
      else if (outcome !== "locked" && outcome !== "assets-failed" && outcome !== "moved") done();
    } catch (error) {
      setUnsavedError(`Your changes could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const discardFirst = async () => {
    // Read-only documents keep their edits: the flow says why instead.
    if (!allowed()) return;
    setBusy(true);
    setUnsavedError(null);
    try {
      if (newAssets.length > 0) discardUnsavedAssets();
      // The project reload keeps documents with unsaved edits, so those are discarded by reloading them.
      const refusal = project ? await confirmExternalChangeReloadProject() : null;
      if (!allowed()) return;
      if (refusal) throw new Error(refusal);
      const kept = dirty.length > 0 ? await confirmExternalChangeReloadDocs(dirty.map((doc) => doc.ref.path)) : [];
      if (!allowed()) return;
      // A lock that came and went while they were read (a bake) is gone by now: Discard Changes works again.
      if (!kept) throw new Error("Documents were read-only for a moment. Try again.");
      if (kept.length > 0) {
        const names = dirty.filter((doc) => kept.includes(doc.ref.path)).map((doc) => doc.ref.label);
        throw new Error(`${names.join(", ")} could not be read from disk.`);
      }
      setStep({ kind: "confirm" });
    } catch (error) {
      setUnsavedError(`Your changes could not be discarded: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  /** The props of the flow's `UnsavedDocumentsDialog`, less its description and test ids. */
  const unsavedDialog = {
    open: step.kind === "unsaved",
    names: unsavedWorkLabels({ dirtyDocuments: dirty, unsavedAssets: newAssets, projectDirty: project }),
    error: unsavedError,
    busy,
    onCancel: done,
    onDiscard: () => void discardFirst(),
    onSave: () => void saveFirst(),
  } satisfies Partial<ComponentProps<typeof UnsavedDocumentsDialog>>;

  return { step, setStep, busy, setBusy, done, hold, release, allowed, unsavedDialog, reload, retryReload, closeProjectAfterReload };
}

/**
 * The failed state of a flow whose working-copy change went through but
 * whose files the editor could not load: what happened (`summary`, such as
 * "Switched to art"), the files, and what holds until they load. No Close:
 * Escape leaves it open, as a running job's dialog.
 */
export function ReloadFailedDialog({ summary, failure, busy, onRetry, onCloseProject, testId }: {
  summary: string;
  failure: PulledReloadFailure | null;
  busy: boolean;
  onRetry: () => void;
  onCloseProject: () => void;
  testId: string;
}) {
  const count = failure?.files.length ?? 0;
  return (
    <ProgressDialog open={failure !== null}>
      <ProgressDialogContent failed data-testid={testId}>
        <ProgressDialogFailure
          title="Files Not Reloaded"
          description={`${summary}, but ${count === 1 ? "1 file" : `${count} files`} could not be reloaded.${failure?.message ? ` ${failure.message}` : ""}`}
          actions={(
            <>
              <Button variant="outline" size="sm" disabled={busy} data-testid={`${testId}-close-project`} onClick={onCloseProject}>Close Project</Button>
              <Button size="sm" disabled={busy} data-testid={`${testId}-retry`} onClick={onRetry}>Retry</Button>
            </>
          )}
        >
          <ul className="max-h-40 divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-xs" data-testid={`${testId}-files`}>
            {failure?.files.map(({ path, reason }) => (
              <li key={path} className="flex min-w-0 flex-col px-2 py-1" data-testid={`${testId}-file`}>
                <SelectableText className="wrap-anywhere">{path}</SelectableText>
                <span className="text-muted-foreground wrap-anywhere">{reason}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Until they are reloaded, open documents may show their old content, so documents stay read-only and nothing is saved over the new files. Retry, or close the project and open it again.
          </p>
        </ProgressDialogFailure>
      </ProgressDialogContent>
    </ProgressDialog>
  );
}

/** The running operation with its bytes, then what follows it (`after`); the only part of a flow that re-renders as bytes arrive. */
export function RewriteProgress({ after, label }: { after: string; label: string }) {
  const sync = useIntegratedSync();
  const transfer = transferLabel(useIntegratedSyncState(), useTransferBytes(sync.transfer));
  return (
    <div role="status" className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span>{transfer ?? after}</span>
      <Progress value={null} aria-label={label} />
    </div>
  );
}
