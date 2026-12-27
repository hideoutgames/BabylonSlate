import { useCallback, useMemo, useState } from "react";
import { FolderIcon } from "lucide-react";
import { normalizeAlwaysPackageFolders } from "@haptic/core";
import { NamedListEditor } from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { useRegistryState } from "../context/document-context";
import { folderPathLabel, folderTreePaths } from "../lib/content-browser-tree";
import { FolderPickerDialog } from "./folder-picker-dialog";

export interface AlwaysPackageFoldersFieldProps {
  folders: readonly string[];
  onChange: (folders: string[]) => void;
}

/** Project Settings list of the folders whose assets always ship, with a folder picker to add one. */
export function AlwaysPackageFoldersField({ folders, onChange }: AlwaysPackageFoldersFieldProps) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const [picking, setPicking] = useState(false);
  const folderTrees = useMemo(
    () => (assetRegistry ? assetRegistry.listRoots().map((root) => {
      const tree = assetRegistry.folderTree(root.id);
      // On disk every root's folder is `assets`; its label tells a plugin's or Engine Content's from another's.
      return { ...tree, name: root.label ?? tree.name };
    }) : []),
    // The registry mutates in place; its epoch says when to read it again.
    [assetRegistry, registryEpoch],
  );
  const existing = useMemo(() => new Set(folderTrees.flatMap(folderTreePaths)), [folderTrees]);
  const listed = useMemo(() => new Set(folders), [folders]);
  const isListed = useCallback((path: string) => listed.has(path), [listed]);
  return (
    <>
      <NamedListEditor
        values={folders}
        onChange={onChange}
        itemLabel="Folder"
        addLabel="Add Folder"
        onAdd={() => setPicking(true)}
        data-testid="settings-always-package-folders"
        renderItem={({ value, index }) => (
          <div
            className="flex min-h-[var(--chrome-row,28px)] min-w-0 items-center gap-2 text-sm"
            data-testid={`settings-always-package-folders-${index}`}
          >
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={folderPathLabel(value)}>{folderPathLabel(value)}</span>
            {existing.has(value) ? null : (
              <Badge variant="destructive" data-testid={`settings-always-package-folders-${index}-missing`}>
                Missing Folder
              </Badge>
            )}
          </div>
        )}
      />
      {picking ? (
        <FolderPickerDialog
          open
          onOpenChange={setPicking}
          title="Add Always Package Folder"
          confirmLabel="Add Folder"
          folderTrees={folderTrees}
          isDisabled={isListed}
          onConfirm={(path) => {
            onChange(normalizeAlwaysPackageFolders([...folders, path]));
            setPicking(false);
          }}
          data-testid="settings-always-package-folders-picker"
        />
      ) : null}
    </>
  );
}
