import { PuzzleIcon } from "lucide-react";
import { extensionAssetType, isExtensionAssetType } from "@haptic/core";
import {
  extensionSectionFields, resolveExtensionFieldValues,
  type ExtensionDescriptor, type ExtensionField, type ExtensionFieldValues, type ExtensionSettingsSection,
} from "@haptic/assets";
import { resolveTypeVisual, type TypeVisual } from "@haptic/editor-kit";
import { extensionGraphTypes, type ExtensionGraphTypeDescriptor } from "./extension-graph-types";
import { resolvePluginIcon } from "./plugin-icons";

/** An asset type an enabled extension declares, as New Asset, the Content Browser and its editor use it. */
export interface ExtensionAssetTypeDescriptor {
  /** Header type: `extension.<extensionGuid>.<id>`, with `.graph` appended when the type declares a graph. */
  type: string;
  extensionGuid: string;
  extensionName: string;
  /** Manifest id, which game code filters assets by. */
  id: string;
  title: string;
  /** New Asset category: the declared one, else the extension's display name. */
  category: string;
  description?: string;
  /** The type's icon, else the extension's. */
  iconKey: string | null;
  editorOnly: boolean;
  sections: ExtensionSettingsSection[];
  fields: ExtensionField[];
  /** The graph type its assets are graphs of, when it declares one. */
  graph?: ExtensionGraphTypeDescriptor;
}

/** Asset types of the enabled, valid packages of a resolved order, in that order. */
export function extensionAssetTypes(order: readonly ExtensionDescriptor[]): ExtensionAssetTypeDescriptor[] {
  return order.flatMap((entry) => {
    if (entry.invalid) return [];
    const graphTypes = extensionGraphTypes([entry]);
    return (entry.settings.contributes.assetTypes ?? []).map((declared): ExtensionAssetTypeDescriptor => {
      const graph = declared.graph === undefined ? undefined : graphTypes.find((graphType) => graphType.id === declared.graph);
      return {
        type: extensionAssetType(entry.extensionGuid, declared.id, Boolean(declared.graph)),
        extensionGuid: entry.extensionGuid,
        extensionName: entry.settings.displayName,
        id: declared.id,
        title: declared.title,
        category: declared.category ?? entry.settings.displayName,
        ...(declared.description ? { description: declared.description } : {}),
        iconKey: declared.iconKey ?? entry.settings.iconKey,
        editorOnly: declared.editorOnly,
        sections: declared.sections,
        fields: extensionSectionFields(declared.sections),
        ...(graph ? { graph } : {}),
      };
    });
  });
}

/**
 * Gameplay asset types and graph types reach games through the game library, which an Editor Only package does not
 * have; an asset type whose graph type is not declared cannot open or compile.
 */
export function extensionAssetTypeDiagnostics(order: readonly ExtensionDescriptor[]): string[] {
  return order.filter((entry) => !entry.invalid).flatMap((entry) => {
    const { displayName, editorOnly, contributes } = entry.settings;
    const graphTypeIds = new Set(contributes.graphTypes?.map((graphType) => graphType.id));
    return [
      ...(editorOnly && contributes.assetTypes?.some((declared) => !declared.editorOnly)
        ? [`${displayName}: its gameplay asset types reach games only while Editor Only is off.`] : []),
      ...(editorOnly && contributes.graphTypes?.length ? [`${displayName}: its graph types compile only while Editor Only is off.`] : []),
      ...(contributes.assetTypes ?? []).filter((declared) => declared.graph !== undefined && !graphTypeIds.has(declared.graph))
        .map((declared) => `${displayName}: asset type ${declared.title} names graph type ${declared.graph}, which the extension does not declare.`),
    ];
  });
}

export function findExtensionAssetType(types: readonly ExtensionAssetTypeDescriptor[], type: string): ExtensionAssetTypeDescriptor | undefined {
  return isExtensionAssetType(type) ? types.find((entry) => entry.type === type) : undefined;
}

/** The payload a new asset of the type starts with: every field's default. */
export function newExtensionAssetPayload(type: ExtensionAssetTypeDescriptor): ExtensionFieldValues {
  return resolveExtensionFieldValues(type.fields);
}

/** The Content Browser and tab visual of an extension asset; without its type (extension off) a plain one. */
export function extensionAssetTypeVisual(type: ExtensionAssetTypeDescriptor | undefined): TypeVisual {
  const icon = resolvePluginIcon(type?.iconKey);
  return { ...resolveTypeVisual({ family: "struct" }), icon: icon ?? PuzzleIcon, iconKey: icon ? type!.iconKey! : "Puzzle" };
}
