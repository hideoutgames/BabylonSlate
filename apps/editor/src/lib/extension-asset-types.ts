import { EXTENSION_GRAPH_PAYLOAD_KEY, extensionAssetType, isExtensionAssetType, isExtensionJsonValue, type ExtensionJsonValue } from "@haptic/core";
import {
  emptyExtensionGraphDocument, extensionFieldAssetReferences, extensionGraphAssetReferences, extensionSectionFields,
  normalizeExtensionGraphDocument, resolveExtensionFieldValues,
  type ExtensionDescriptor, type ExtensionField, type ExtensionFieldValues, type ExtensionGraphDocument, type ExtensionSettingsSection,
} from "@haptic/assets";
import { resolveTypeVisual, type TypeVisual, PhosphorPuzzlePieceIcon } from "@haptic/editor-kit";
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
        ? [`"${displayName}" is Editor Only, so its gameplay asset types do not reach games. Turn off its Editor Only to use them in games.`] : []),
      ...(editorOnly && contributes.graphTypes?.length ? [`"${displayName}" is Editor Only, so its graph types do not compile. Turn off its Editor Only to compile them.`] : []),
      ...(contributes.assetTypes ?? []).filter((declared) => declared.graph !== undefined && !graphTypeIds.has(declared.graph))
        .map((declared) => `"${displayName}" declares asset type "${declared.title}" with graph type "${declared.graph}", which it does not declare, so those assets cannot open. Declare the graph type, or change the asset type's graph.`),
    ];
  });
}

export function findExtensionAssetType(types: readonly ExtensionAssetTypeDescriptor[], type: string): ExtensionAssetTypeDescriptor | undefined {
  return isExtensionAssetType(type) ? types.find((entry) => entry.type === type) : undefined;
}

/** The payload a new asset of the type starts with: every field's default, and an empty graph for a graph type. */
export function newExtensionAssetPayload(type: ExtensionAssetTypeDescriptor): ExtensionFieldValues {
  const values = resolveExtensionFieldValues(type.fields);
  return type.graph ? { ...values, [EXTENSION_GRAPH_PAYLOAD_KEY]: graphPayload(emptyExtensionGraphDocument(type.graph)) } : values;
}

/**
 * A stored payload resolved against the type: every field's value and, for a
 * graph type, the reserved `graph` key kept as stored (an empty graph when it
 * is not a JSON object; its readers normalize it). Other keys are dropped.
 */
export function resolveExtensionAssetPayload(type: ExtensionAssetTypeDescriptor, payload: Readonly<Record<string, unknown>> = {}): ExtensionFieldValues {
  const values = resolveExtensionFieldValues(type.fields, payload);
  if (!type.graph) return values;
  const graph = payload[EXTENSION_GRAPH_PAYLOAD_KEY];
  const stored = graph && typeof graph === "object" && !Array.isArray(graph) && isExtensionJsonValue(graph);
  return { ...values, [EXTENSION_GRAPH_PAYLOAD_KEY]: stored ? structuredClone(graph) : graphPayload(emptyExtensionGraphDocument(type.graph)) };
}

/** Header `dependencies` of an asset of the type: its asset fields' guids, and its graph's for a graph type. */
export function extensionAssetPayloadReferences(type: ExtensionAssetTypeDescriptor, payload: Readonly<Record<string, unknown>>): string[] {
  const graph = type.graph
    ? extensionGraphAssetReferences(normalizeExtensionGraphDocument(payload[EXTENSION_GRAPH_PAYLOAD_KEY], type.graph), type.graph)
    : [];
  return [...new Set([...extensionFieldAssetReferences(type.fields, payload), ...graph])];
}

/** A graph document as the JSON payload value it is stored as. */
function graphPayload(document: ExtensionGraphDocument): ExtensionJsonValue {
  return structuredClone(document) as unknown as ExtensionJsonValue;
}

/** The Content Browser and tab visual of an extension asset; without its type (extension off) a plain one. */
export function extensionAssetTypeVisual(type: ExtensionAssetTypeDescriptor | undefined): TypeVisual {
  const icon = resolvePluginIcon(type?.iconKey);
  return {
    ...resolveTypeVisual({ family: "struct" }), icon: icon ?? PhosphorPuzzlePieceIcon, iconKey: icon ? type!.iconKey! : "Puzzle",
    // Tiles name the type by its title, never by its `extension.<guid>.<id>` header type.
    classKind: type?.title ?? "Extension Asset",
  };
}
