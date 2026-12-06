import { isExtensionAssetType } from "@haptic/core";
import { ASSET_REF_PICKER_TYPES } from "@haptic/editor-kit";
import type { ExtensionAssetTypeDescriptor } from "./extension-asset-types";

/** One Asset Type choice of an asset variable, pin or field: `id` is what `typeClassId` stores. */
export interface AssetRefPickerItem {
  id: string;
  label: string;
  description: string;
}

/**
 * The Asset Type choices: the built-in Content Browser types, then the
 * enabled extensions' gameplay asset types (labelled with their title and
 * extension), whose assets game code reads through the extension's library.
 */
export function assetRefPickerItems(extensionTypes: readonly ExtensionAssetTypeDescriptor[]): AssetRefPickerItem[] {
  return [
    ...ASSET_REF_PICKER_TYPES.map((type) => ({ id: type, label: type, description: "Asset" })),
    ...extensionTypes.filter((type) => !type.editorOnly)
      .map((type) => ({ id: type.type, label: type.title, description: type.extensionName })),
  ];
}

/** What an Asset Type control shows for a stored `typeClassId`: an extension type's title, else the id itself. */
export function assetRefTypeLabel(typeClassId: string, extensionTypes: readonly ExtensionAssetTypeDescriptor[]): string {
  if (!isExtensionAssetType(typeClassId)) return typeClassId;
  return extensionTypes.find((type) => type.type === typeClassId)?.title ?? typeClassId;
}

/**
 * Whether a declaration's Loading policy applies: never to an extension asset
 * type, whose assets ship inside its library rather than as files.
 */
export function offersAssetLoadingPolicy(declaration: { typeId?: string; typeClassId?: string; container?: string; keyTypeId?: string; keyTypeClassId?: string }): boolean {
  if (declaration.typeId === "asset" && isExtensionAssetType(declaration.typeClassId ?? "")) return false;
  if (declaration.container === "map" && declaration.keyTypeId === "asset" && isExtensionAssetType(declaration.keyTypeClassId ?? "")) return false;
  return true;
}
