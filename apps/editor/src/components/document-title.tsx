import { useContext } from "react";
import {
  documentKindLabel,
  isAssetDocumentKind,
  isChromeDocumentKind,
  isTransientDocumentKind,
  type DocumentRef,
} from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { SourceControlStateContext } from "../context/document-context-hooks";
import { LockGlyph, lockHolderLabel } from "./source-control-markers";
import { UnsavedMarker } from "./unsaved-marker";

export interface DocumentLock {
  state: "mine" | "theirs";
  ownerName?: string;
}

/**
 * The source control lock on a document's asset, or null for chrome and
 * transient documents and while source control is off. Reads the source
 * control state, which changes with every lock taken, released or polled, so
 * the component that calls it re-renders then and its parents do not. Outside
 * the document provider (isolated component tests) there is no lock.
 */
// The hook belongs with the title that shows it.
// eslint-disable-next-line react-refresh/only-export-components
export function useDocumentLock(ref: DocumentRef): DocumentLock | null {
  const sourceControl = useContext(SourceControlStateContext)?.sourceControl;
  if (!sourceControl || isChromeDocumentKind(ref.kind) || isTransientDocumentKind(ref.kind)) return null;
  const state = sourceControl.lockStateForPath(ref.path);
  if (!state) return null;
  const ownerName = sourceControl.lockForPath(ref.path)?.ownerName;
  return ownerName === undefined ? { state } : { state, ownerName };
}

/**
 * A document tab's tooltip: the asset's name and its type (`main (Scene)`),
 * then who holds its lock. Chrome documents have none; transient documents
 * show their name, which a fixed-width tab can cut.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function documentTooltip(ref: DocumentRef, lock: DocumentLock | null): string | undefined {
  if (isChromeDocumentKind(ref.kind)) return undefined;
  const name = isAssetDocumentKind(ref.kind) ? `${ref.label} (${documentKindLabel(ref.kind)})` : ref.label;
  return lock ? `${name}\n${lockHolderLabel(lock.state, lock.ownerName)}` : name;
}

/**
 * A document's name as every document list shows it: the name, cut with an
 * ellipsis when it does not fit, the unsaved "*" right after it with no space
 * (`main*`; never cut), then the lock glyph. `lockClassName` places the lock
 * (the Open Documents menu pushes it to the row's end).
 */
export function DocumentTitle({
  docRef,
  dirty,
  lock,
  className,
  lockClassName,
}: {
  docRef: DocumentRef;
  dirty: boolean;
  lock: DocumentLock | null;
  className?: string;
  lockClassName?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1", className)} data-testid="document-title">
      <span className="flex min-w-0 items-center">
        <span className="min-w-0 truncate" data-testid="document-title-name">{docRef.label}</span>
        {dirty ? <UnsavedMarker plain className="text-current" data-testid="document-title-unsaved" /> : null}
      </span>
      {lock ? (
        <LockGlyph
          state={lock.state}
          ownerName={lock.ownerName}
          data-testid="document-title-lock"
          className={lockClassName}
        />
      ) : null}
    </span>
  );
}
