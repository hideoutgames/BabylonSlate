import { useCallback, useRef } from "react";
import { FolderIcon, TriangleAlertIcon } from "lucide-react";
import type { FolderNode } from "@haptic/assets";
import { TypeVisualIcon, type TypeVisual } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import {
  contentBrowserMoveDialogTitle,
  contentBrowserSelectionMoves,
  folderPathLabel,
  type MoveKind,
} from "../lib/content-browser-helpers";
import { FolderTreePicker } from "./folder-tree-picker";

export interface ContentBrowserMoveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: MoveKind;
  operation?: "move" | "copy";
  name: string;
  currentFolderPath: string;
  /** One tree per content root offered as a destination. */
  folderTrees: readonly FolderNode[];
  destinationPath: string;
  onDestinationChange: (path: string) => void;
  onConfirm: () => void;
  busy?: boolean;
  error?: string | null;
  typeVisual?: TypeVisual | null;
  itemCount?: number;
  /** Selected asset files and (outermost) folders. */
  assetPaths: readonly string[];
  folderPaths: readonly string[];
  /** Content root prefixes; a Copy leaves items outside the destination's root where they are. */
  rootPaths?: readonly string[];
  /** Root prefixes of read-only content, which nothing moves into or out of. */
  readOnlyRootPaths?: readonly string[];
  /** Existing asset and folder paths, so a Move never lands on a taken name. */
  existingPaths?: ReadonlySet<string>;
  /** The project's assets, whose shown names and types decide where a moved asset fits. */
  assets?: Parameters<typeof contentBrowserSelectionMoves>[0]["assets"];
  /** How moving to the chosen destination changes plugin behaviour; shown, never blocking. */
  warnings?: readonly string[];
}

export function ContentBrowserMoveDialog({
  open,
  onOpenChange,
  kind,
  operation = "move",
  name,
  currentFolderPath,
  folderTrees,
  destinationPath,
  onDestinationChange,
  onConfirm,
  busy = false,
  error = null,
  typeVisual = null,
  itemCount,
  assetPaths,
  folderPaths,
  rootPaths,
  readOnlyRootPaths,
  existingPaths,
  assets,
  warnings = [],
}: ContentBrowserMoveDialogProps) {
  const resolvedItemCount = itemCount ?? folderPaths.length + assetPaths.length;
  const destinationError = useCallback(
    (path: string) =>
      contentBrowserSelectionMoves({
        destinationPath: path,
        operation,
        assetPaths,
        folderPaths,
        rootPaths,
        readOnlyRootPaths,
        existingPaths,
        assets,
      }).error,
    [assetPaths, assets, existingPaths, folderPaths, operation, readOnlyRootPaths, rootPaths],
  );
  const destinationProblem = destinationError(destinationPath);
  const title = contentBrowserMoveDialogTitle({
    operation,
    itemCount: resolvedItemCount,
    folderCount: folderPaths.length,
    assetCount: assetPaths.length,
  });

  const isIllegalDestination = useCallback(
    (path: string) => destinationError(path) !== null,
    [destinationError],
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        data-testid="content-browser-move-dialog"
        // Touch opens keyboard-free so the folder tree pans at once (FolderPickerDialog).
        initialFocus={(interaction) => (interaction === "keyboard" ? searchRef.current : bodyRef.current)}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div
          className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2"
          data-testid="content-browser-move-item"
        >
          {resolvedItemCount > 1 ? (
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : kind === "folder" ? (
            <FolderIcon className="size-4 shrink-0 text-primary" />
          ) : typeVisual ? (
            <TypeVisualIcon visual={typeVisual} />
          ) : null}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {folderPathLabel(currentFolderPath)}
            </p>
          </div>
        </div>
        <FolderTreePicker
          folderTrees={folderTrees}
          selectedPath={destinationPath}
          onSelect={onDestinationChange}
          isDisabled={isIllegalDestination}
          searchTestId="content-browser-move-search"
          treeTestId="content-browser-move-tree"
          searchRef={searchRef}
          bodyRef={bodyRef}
        />
        <p className="text-sm text-muted-foreground" data-testid="content-browser-move-destination">
          Destination: <span className="text-foreground">{folderPathLabel(destinationPath)}</span>
        </p>
        {destinationProblem ? (
          <p className="text-xs text-muted-foreground" data-testid="content-browser-move-problem">
            Choose a different folder. {destinationProblem}
          </p>
        ) : warnings.length > 0 ? (
          <Alert data-testid="content-browser-move-warnings">
            <TriangleAlertIcon className="text-(--warning)" />
            <AlertTitle>Plugin Content Changes</AlertTitle>
            <AlertDescription>
              <ul className="flex flex-col gap-1">
                {warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
        {error ? <Alert variant="destructive"><AlertTitle>Could Not {operation === "copy" ? "Copy" : "Move"} Items</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="content-browser-move-confirm"
            disabled={busy || destinationProblem !== null}
            onClick={() => onConfirm()}
          >
            {busy ? operation === "copy" ? "Copying…" : "Moving…" : operation === "copy" ? "Copy" : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
