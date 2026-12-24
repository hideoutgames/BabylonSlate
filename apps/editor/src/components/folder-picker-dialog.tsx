import { useRef, useState } from "react";
import type { FolderNode } from "@haptic/assets";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { folderPathLabel } from "../lib/content-browser-tree";
import { FolderTreePicker } from "./folder-tree-picker";

export interface FolderPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  confirmLabel: string;
  /** One tree per content root. */
  folderTrees: readonly FolderNode[];
  /** Folder chosen when the dialog opens (the current location); none by default. */
  initialPath?: string | null;
  /** Folders that show muted and cannot be chosen. */
  isDisabled?: (path: string) => boolean;
  onConfirm: (path: string) => void;
  "data-testid"?: string;
}

/** Choose one folder of the registry's content roots. Mount it per use so the choice starts from `initialPath`. */
export function FolderPickerDialog({
  open,
  onOpenChange,
  title,
  confirmLabel,
  folderTrees,
  initialPath = null,
  isDisabled,
  onConfirm,
  "data-testid": testId = "folder-picker-dialog",
}: FolderPickerDialogProps) {
  const [selected, setSelected] = useState<string | null>(initialPath);
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        data-testid={testId}
        // A focused search field holds the iPad keyboard up and the tree does
        // not pan until a tap moves focus; only a keyboard opening starts there.
        initialFocus={(interaction) => (interaction === "keyboard" ? searchRef.current : bodyRef.current)}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <FolderTreePicker
          folderTrees={folderTrees}
          selectedPath={selected}
          onSelect={setSelected}
          isDisabled={isDisabled}
          searchTestId={`${testId}-search`}
          treeTestId={`${testId}-tree`}
          searchRef={searchRef}
          bodyRef={bodyRef}
        />
        <p className="text-sm text-muted-foreground" data-testid={`${testId}-selection`}>
          Folder: <span className="text-foreground">{selected === null ? "None" : folderPathLabel(selected)}</span>
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            data-testid={`${testId}-confirm`}
            disabled={selected === null}
            onClick={() => {
              if (selected !== null) onConfirm(selected);
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
