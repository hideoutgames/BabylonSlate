import { LockIcon, UserLockIcon } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { isChromeDocumentKind, isTransientDocumentKind, type DocumentRef } from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { SourceControlStateContext } from "../context/document-context-hooks";
import { lockHolderLabel } from "./source-control-markers";

/**
 * DESIGN PROTOTYPE: where a tab shows its document's source control lock.
 * `trailing` (A) ends the label, `leading` (B) replaces the type icon,
 * `badge` (C) overlaps the type icon's corner. Picked for screenshots with
 * `?tabLock=a|b|c`; the final version keeps exactly one and drops the switch.
 */
export type DocumentTabLockStyle = "trailing" | "leading" | "badge";

function readTabLockStyle(): DocumentTabLockStyle {
  if (typeof window === "undefined") return "trailing";
  const option = new URLSearchParams(window.location.search).get("tabLock");
  return option === "b" ? "leading" : option === "c" ? "badge" : "trailing";
}

// eslint-disable-next-line react-refresh/only-export-components
export const DOCUMENT_TAB_LOCK_STYLE: DocumentTabLockStyle = readTabLockStyle();

export interface DocumentLock {
  state: "mine" | "theirs";
  ownerName?: string;
}

/**
 * The lock on a document's asset, or null for chrome and transient documents
 * and while source control is off. Reads the source control context, which
 * ticks on every lock change, so only the component that calls it re-renders
 * when a lock is taken or released.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useDocumentLock(ref: DocumentRef): DocumentLock | null {
  // Optional: the switcher also renders outside the document provider.
  const sourceControl = useContext(SourceControlStateContext)?.sourceControl;
  if (!sourceControl) return null;
  if (isChromeDocumentKind(ref.kind) || isTransientDocumentKind(ref.kind)) return null;
  const state = sourceControl.lockStateForPath(ref.path);
  if (!state) return null;
  const ownerName = sourceControl.lockForPath(ref.path)?.ownerName;
  return ownerName === undefined ? { state } : { state, ownerName };
}

/**
 * A bare lock glyph, without the `LockBadge` chip: a lock for this device's
 * own lock in the text colour, a person and lock in the destructive colour
 * for someone else's. Named and titled for the holder.
 */
export function DocumentLockGlyph({
  lock,
  className,
}: {
  lock: DocumentLock;
  className?: string;
}) {
  const label = lockHolderLabel(lock.state, lock.ownerName);
  const Glyph = lock.state === "mine" ? LockIcon : UserLockIcon;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid="document-tab-lock"
      data-lock-state={lock.state}
      className={cn(
        "document-lock-glyph inline-flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5",
        lock.state === "theirs" && "text-destructive",
        className,
      )}
    >
      <Glyph strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
}

/** Option A: the trailing glyph after the label, before the close button. */
export function DocumentTabLockTrailing({ docRef }: { docRef: DocumentRef }) {
  const lock = useDocumentLock(docRef);
  if (DOCUMENT_TAB_LOCK_STYLE !== "trailing" || !lock) return null;
  return <DocumentLockGlyph lock={lock} />;
}

/** Options B and C: the tab's leading type icon, replaced by or badged with the lock. */
export function DocumentTabLeadingIcon({ docRef, icon }: { docRef: DocumentRef; icon: ReactNode }) {
  const lock = useDocumentLock(docRef);
  if (!lock || DOCUMENT_TAB_LOCK_STYLE === "trailing") return <>{icon}</>;
  if (DOCUMENT_TAB_LOCK_STYLE === "leading") return <DocumentLockGlyph lock={lock} className="size-4 [&_svg]:size-3.5" />;
  const label = lockHolderLabel(lock.state, lock.ownerName);
  const Glyph = lock.state === "mine" ? LockIcon : UserLockIcon;
  return (
    <span className="relative inline-flex size-4 shrink-0">
      {icon}
      <span
        role="img"
        aria-label={label}
        title={label}
        data-testid="document-tab-lock"
        data-lock-state={lock.state}
        className={cn(
          "document-lock-corner absolute -right-0.5 -bottom-0.5 inline-flex size-[10px] items-center justify-center rounded-[2px] [&_svg]:size-[9px]",
          lock.state === "theirs" && "text-destructive",
        )}
      >
        <Glyph strokeWidth={2.75} aria-hidden="true" />
      </span>
    </span>
  );
}

/** The switcher row's trailing glyph, in every option. */
export function DocumentRowLock({ docRef }: { docRef: DocumentRef }) {
  const lock = useDocumentLock(docRef);
  return lock ? <DocumentLockGlyph lock={lock} className={lock.state === "mine" ? "text-muted-foreground" : undefined} /> : null;
}
