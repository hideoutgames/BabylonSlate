import { useDataEntryPaths } from "../context/data-tree-catalog-context";
import { isClassAssetType } from "@haptic/core";
import { useMemo } from "react";
import { isEditorGraphHost } from "@haptic/core";
import { useExtensionAssetTypes } from "../components/use-extension-asset-types";
import { useProjectState, useRegistryState } from "../context/document-context";
import { subclassClassEntries } from "../lib/component-property-rows";
import {
  fontAssetHasFacetype,
  fontAssetHasMsdfJson,
  fontAssetHasMsdfPng,
  textFontPixelSize,
} from "../lib/play-fonts";
import { collectEnumMembers } from "../lib/graph-inspector";
import { classParentLookup } from "../lib/content-browser-helpers";
import {
  collectGraphTypeAssets,
  typeAssetPickerEntries,
  typeSchemasFromGraphAssets,
} from "../lib/logic-graph-document";
import { collectDataGraphAssets } from "../lib/data-graph";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { embeddedScriptHost } from "../lib/embedded-script";
import { engineScriptInterfaceAssets } from "../lib/engine-script-interfaces";

const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;
const DATA_KINDS = ["data-tree"] as const;

/**
 * The registry and open-document catalogs the Inspector reads for the
 * document at `docPath`: its index entry and Class ancestry, picker and Class
 * lists, Data and type catalogs, and the asset lookups property rows use.
 */
export function useInspectorCatalogs(docPath: string | undefined, docKind?: string) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { projectDocument } = useProjectState();
  const indexed = useMemo(() => {
    void registryEpoch;
    return docPath === undefined ? undefined : assetRegistry?.getByPath(docPath);
  }, [assetRegistry, docPath, registryEpoch]);
  // A Scene or Scene Layer script's parent is `Scene` / `SceneLayer`.
  const parentClass = embeddedScriptHost(docKind, indexed)?.parentClass ?? indexed?.header.parentClass ?? null;
  const parentOf = useMemo(
    () => {
      void registryEpoch;
      return classParentLookup(assetRegistry?.list() ?? []);
    },
    [assetRegistry, registryEpoch],
  );
  const editorGraph = isEditorGraphHost({
    parentClass,
    parentOf,
    assetType: indexed?.header.type,
  });
  // Registry-derived pickers and class lists: rebuilt when the registry
  // changes, not on every edit of the inspected document.
  const registryViews = useMemo(() => {
    void registryEpoch;
    const assets = assetRegistry?.list() ?? [];
    return {
      interfaceAssets: assets
        .filter((asset) => asset.header.type === "ScriptInterface")
        .map((asset) => ({
          guid: asset.header.guid,
          name: asset.header.name,
          type: asset.header.type,
        })),
      pickerAssets: assets.map((asset) => ({
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
      })),
      objectClassEntries: subclassClassEntries("Object", assets, { editorGraph }),
      classAssets: assets.filter((asset) => isClassAssetType(asset.header.type)),
    };
  }, [assetRegistry, editorGraph, registryEpoch]);
  const { pickerAssets, objectClassEntries, classAssets } = registryViews;
  const interfaceAssets = useMemo(
    () => [...engineScriptInterfaceAssets(parentClass, parentOf), ...registryViews.interfaceAssets],
    [parentClass, parentOf, registryViews.interfaceAssets],
  );
  // Other open tabs' unsaved content these catalogs read, by kind.
  const typeDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const dataDocuments = useOpenDocumentsOfKinds(DATA_KINDS);
  const dataAssets = useMemo(() => {
    void registryEpoch;
    return collectDataGraphAssets(assetRegistry?.list() ?? [], dataDocuments);
  }, [assetRegistry, dataDocuments, registryEpoch]);
  // Open Enum tabs' unsaved members win over saved headers.
  const enumMembers = useMemo(() => {
    void registryEpoch;
    return collectEnumMembers(typeDocuments, assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch, typeDocuments]);
  const typeCatalog = useMemo(
    () => {
      void registryEpoch;
      return collectGraphTypeAssets({
        assets: assetRegistry?.list() ?? [],
        openDocuments: typeDocuments,
      });
    },
    [assetRegistry, registryEpoch, typeDocuments],
  );
  const dataEntryPaths = useDataEntryPaths();
  const typeSchemas = useMemo(
    () => typeSchemasFromGraphAssets(typeCatalog, dataEntryPaths),
    [typeCatalog, dataEntryPaths],
  );
  const typeAssets = typeAssetPickerEntries(typeCatalog);
  const extensionAssetTypes = useExtensionAssetTypes();
  const assetLabel = (guid: string | null | undefined) => {
    if (!guid) return undefined;
    return (
      assetRegistry?.getByGuid?.(guid)?.header.name ??
      pickerAssets.find((asset) => asset.guid === guid)?.name
    );
  };
  const assetType = (guid: string | null | undefined) => {
    if (!guid) return undefined;
    return (
      assetRegistry?.getByGuid?.(guid)?.header.type ??
      pickerAssets.find((asset) => asset.guid === guid)?.type
    );
  };
  const fontHasFacetype = (guid: string | null | undefined) => {
    if (!guid) return false;
    return fontAssetHasFacetype(
      assetRegistry?.getByGuid?.(guid)?.header.payload,
    );
  };
  const fontHasMsdfJson = (guid: string | null | undefined) => {
    if (!guid) return false;
    return fontAssetHasMsdfJson(
      assetRegistry?.getByGuid?.(guid)?.header.payload,
    );
  };
  const fontHasMsdfPng = (guid: string | null | undefined) => {
    if (!guid) return false;
    return fontAssetHasMsdfPng(
      assetRegistry?.getByGuid?.(guid)?.header.payload,
    );
  };
  const fontPixelSize = (guid: string | null | undefined) =>
    textFontPixelSize(guid, projectDocument?.settings.fonts.defaultFontGuid, (target) => assetRegistry?.getByGuid?.(target)?.header.payload);
  return {
    indexed,
    parentClass,
    parentOf,
    editorGraph,
    interfaceAssets,
    pickerAssets,
    objectClassEntries,
    classAssets,
    dataAssets,
    enumMembers,
    typeCatalog,
    typeSchemas,
    typeAssets,
    extensionAssetTypes,
    assetLabel,
    assetType,
    fontHasFacetype,
    fontHasMsdfJson,
    fontHasMsdfPng,
    fontPixelSize,
    defaultFontGuid: projectDocument?.settings.fonts.defaultFontGuid ?? null,
  };
}

export type InspectorCatalogs = ReturnType<typeof useInspectorCatalogs>;
