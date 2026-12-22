import { useMemo, type ReactNode } from "react";
import { FileIcon, FolderIcon, SettingsIcon } from "lucide-react";
import { resolveTypeVisual, TypeVisualIcon, type TypeVisual } from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { useExtensionAssetTypes } from "../components/use-extension-asset-types";
import { useRegistryState } from "../context/document-context";
import { classParentLookup, visualForIndexedAsset } from "../lib/content-browser-helpers";

/** An asset's icon by its path, or null for a path the registry does not index (a deleted asset, another file). */
export type AssetVisualLookup = (path: string) => TypeVisual | null;

/** Icons as the Content Browser shows them, a Class with its parent's; stable until the registry changes. */
// The lists' hook lives with their shared parts.
// eslint-disable-next-line react-refresh/only-export-components
export function useAssetVisuals(): AssetVisualLookup {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const extensionAssetTypes = useExtensionAssetTypes();
  return useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    let parents: ReturnType<typeof classParentLookup> | undefined;
    const parentOf = (id: string) => (parents ??= classParentLookup(assetRegistry?.list() ?? []))(id);
    return (path) => {
      const asset = assetRegistry?.getByPath(path);
      return asset ? visualForIndexedAsset(asset, parentOf, extensionAssetTypes) : null;
    };
  }, [assetRegistry, extensionAssetTypes, registryEpoch]);
}

/** A listed file's icon: the asset's own, else its type's, or that of a folder, Project Settings or a plain file. */
export function ListedFileIcon({ path, type, visualOf }: { path: string; type: string | null; visualOf?: AssetVisualLookup }) {
  if (type && type !== "Folder" && type !== "Project") return <TypeVisualIcon visual={visualOf?.(path) ?? resolveTypeVisual({ assetType: type })} />;
  const Glyph = type === "Folder" ? FolderIcon : type === "Project" ? SettingsIcon : FileIcon;
  return <Glyph className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

/** The heading of a list in the Changes, History and Locks windows: its name, then how many it holds. */
export function ListHeading({ children, count, countTestId }: { children: ReactNode; count?: number; countTestId?: string }) {
  return (
    <div className="flex min-h-[var(--chrome-row,28px)] shrink-0 items-center gap-1.5 px-2 text-xs font-semibold text-muted-foreground">
      {children}
      {count === undefined ? null : <Badge variant="secondary" data-testid={countTestId}>{count}</Badge>}
    </div>
  );
}
