import { useRef } from "react";
import { Trash2Icon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { Badge } from "@haptic/ui/components/badge";
import type { MemberReferenceScanResult } from "../services/member-reference-scan";

export type DeleteReferencesRequest = {
  /** What is deleted, as the title names it: a member's name, or `3 Members`. */
  label: string;
  /** More than one thing is deleted. */
  plural?: boolean;
  /** The delete also removes the nodes in this asset that use it, as Class members do. */
  removesOwnReferences?: boolean;
  /** An Enum member's delete: the member the values holding it are set to, which cannot be undone. */
  resetsValuesTo?: string;
  /** What the scan found; null when it could not finish, so the targets may be referenced. */
  result: MemberReferenceScanResult | null;
};

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

/** What the delete does to the references it found. */
function deleteReferencesDescription(request: DeleteReferencesRequest): string {
  const { result, label, plural, removesOwnReferences, resetsValuesTo } = request;
  const it = plural ? "them" : "it";
  const name = plural ? "these members" : label;
  if (resetsValuesTo !== undefined) {
    const reset = `Values using ${label} are set to ${resetsValuesTo}. It cannot be undone.`;
    if (!result) return `References to ${label} could not be checked. ${reset}`;
    if (result.total === 0) return `Some assets could not be checked, so ${label} may still be used. ${reset}`;
    return `${label} is used ${count(result.total, "time", "times")} in ${count(result.byAsset.length, "asset", "assets")}. ${reset}`;
  }
  if (!result) {
    return `References to ${name} could not be checked. Deleting ${it} may leave references broken.`;
  }
  if (result.total === 0) {
    return `Some assets could not be checked, so ${name} may still be referenced. Deleting ${it} may leave references broken.`;
  }
  const subject = plural ? "These members are" : `${label} is`;
  const found = `${subject} referenced ${count(result.total, "time", "times")} in ${count(result.byAsset.length, "asset", "assets")}.`;
  const own = result.byAsset.some((entry) => entry.isThisAsset);
  const other = result.byAsset.some((entry) => !entry.isThisAsset);
  if (removesOwnReferences && own && other) {
    return `${found} Deleting ${it} removes those nodes in this asset and leaves the references in other assets broken.`;
  }
  if (removesOwnReferences && own) return `${found} Deleting ${it} also removes those nodes.`;
  return `${found} Deleting ${it} leaves those references broken.`;
}

/**
 * Confirms a delete of something other things reference (undoable, unless it resets an Enum member's values): the count,
 * the referencing assets, **Cancel** (focused) and **Delete**. When the scan
 * failed, or found nothing but could not read every asset, it says references
 * could not be checked and lists nothing. Open while `request` is set; Escape
 * and an outside press cancel.
 */
export function DeleteReferencesDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: DeleteReferencesRequest | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {request ? (
        <AlertDialogContent initialFocus={cancelRef} data-testid="delete-references-dialog">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <Trash2Icon />
            </AlertDialogMedia>
            <AlertDialogTitle className="break-words">Delete {request.label}?</AlertDialogTitle>
            <AlertDialogDescription data-testid="delete-references-description">
              {deleteReferencesDescription(request)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {request.result && request.result.byAsset.length > 0 ? <ul
            className="flex max-h-40 min-w-0 flex-col divide-y overflow-y-auto overscroll-y-contain rounded-md border bg-muted/30 text-sm"
            aria-label="Referencing Assets"
            data-testid="delete-references-list"
          >
            {request.result.byAsset.map((entry) => (
              <li
                key={entry.assetGuid}
                className="flex min-h-[var(--chrome-row,28px)] min-w-0 items-center gap-2 px-2.5 py-1"
                data-testid={`delete-references-asset-${entry.assetGuid}`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {entry.assetName}
                  {entry.isThisAsset ? <span className="text-muted-foreground"> (This Asset)</span> : null}
                </span>
                <Badge variant="outline" className="tabular-nums">{entry.count}</Badge>
              </li>
            ))}
          </ul> : null}
          {request.resetsValuesTo !== undefined && request.result?.keptMapKeys ? (
            <p className="text-xs text-muted-foreground" data-testid="delete-references-kept-keys">
              {request.result.keptMapKeys === 1
                ? `1 Map entry keeps ${request.label} as its key, because its Map already has ${request.resetsValuesTo}.`
                : `${request.result.keptMapKeys} Map entries keep ${request.label} as their key, because their Map already has ${request.resetsValuesTo}.`}
            </p>
          ) : null}
          {request.result && request.result.total > 0 && request.result.unchecked > 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="delete-references-unchecked">
              Some assets could not be checked.
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel ref={cancelRef} size="sm" data-testid="delete-references-cancel">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction size="sm" variant="destructive" onClick={onConfirm} data-testid="delete-references-confirm">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
