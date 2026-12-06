import { createContext } from "react";
import { assetTypeForDocumentKind, isAssetDocumentKind, isExtensionPlaceholderAssetType } from "@haptic/core";
import type { DocumentationOwner } from "@haptic/editor-kit";
import type { DockviewDocumentKind } from "./default-layout";

/** The asset type whose editor a DockView shell shows, for its windows' Open Documentation; null outside asset editors. */
export const DockAssetTypeContext = createContext<string | null>(null);

/** The asset type an editor of `kind` edits, or null for the Source Control document. */
export function dockAssetType(kind: DockviewDocumentKind): string | null {
  if (!isAssetDocumentKind(kind)) return null;
  const type = assetTypeForDocumentKind(kind);
  return isExtensionPlaceholderAssetType(type) ? null : type;
}

/**
 * Asset editors whose Inspector rows are not the asset type's own settings: actors and their components (each
 * component card names its own page), and a Class's members, which are the user's.
 */
const OWN_ROW_KINDS = new Set<DockviewDocumentKind>(["scene", "scene-layer", "graph", "prefab"]);

/** What the PropertyGrid rows of an editor of `kind` document: the asset type's page, where its rows are its settings. */
export function dockDocumentationOwner(kind: DockviewDocumentKind): DocumentationOwner | null {
  const type = dockAssetType(kind);
  return type && !OWN_ROW_KINDS.has(kind) ? { kind: "assetType", type } : null;
}
