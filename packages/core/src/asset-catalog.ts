import { classIdForFileStem } from "./asset-file-name";
import { ASSET_DOCUMENT_KINDS, assetTypeForDocumentKind, isExtensionPlaceholderAssetType, type AssetType } from "./document";

/**
 * One packaged authored asset as the NodeGraph Asset Registry sees it. Editor
 * Play, Preview Build, exported games and editor graph hosts all answer asset
 * queries from a list of these (.agents/reference/architecture/asset-registry.md).
 */
export interface RuntimeAssetCatalogEntry {
  guid: string;
  /** Header name. */
  name: string;
  /** Header type, for example `Texture`, `Class` or `Scene`. */
  type: string;
  /** Authored storage path, for example `assets/Weapons/Rifle.class.hasset`. */
  path: string;
  /** Class and Code assets: the class id. */
  classId?: string;
  /** Class and Code assets: the header parent class. */
  parentClass?: string;
  /** Every header reference (Soft and Hard). */
  dependencies: string[];
  /** Header references needed whenever the asset is acquired (Hard). */
  requiredDependencies: string[];
}

/**
 * Every asset header type an authored or imported asset can have, in document
 * kind order. `Find Assets` can only target types listed here.
 */
export const ASSET_TYPES: readonly AssetType[] = [
  ...new Set(ASSET_DOCUMENT_KINDS.flatMap((kind) => {
    const type = assetTypeForDocumentKind(kind);
    return isExtensionPlaceholderAssetType(type) ? [] : [type];
  })),
];

/**
 * Class id of a Class or Code asset: from its file stem by `classIdForFileStem`, so a file the editor named
 * with ASCII letters has its stem as class id (`Hero_Ship`), one with other letters an ASCII id
 * (`名前` → `Class_ae08bf`), and an older or hand-made name maps the same way (`My Hero` → `My_Hero`).
 */
export function classIdForAssetPath(path: string): string {
  const file = path.split("/").pop() ?? path;
  const stem = file
    .replace(/\.(?:class|code)\.hasset$/, "")
    .replace(/\.hasset$/, "");
  return classIdForFileStem(stem);
}
