import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  AssetCreateProvider,
  type AssetCreateApi,
} from "@haptic/editor-kit";
import type { MaterialDomain } from "@haptic/shader-graph";
import {
  useActiveDocumentId,
  useDocumentActions,
  useRegistryState,
} from "./document-context";
import {
  classIdFromClassAsset,
  creatableAssetTypeLabel,
} from "../lib/content-browser-helpers";
import {
  createPickerAsset,
  createPickerExtensionAsset,
  isNewClassParentAllowed,
  isPickerCreatableAssetType,
} from "../lib/create-project-asset";
import { findExtensionAssetType } from "../lib/extension-asset-types";

/**
 * Supplies AssetPicker / ClassPicker "Create New" rows. New assets go next to
 * the request's owner document (default: the active document) and are not
 * opened; the picker assigns them.
 */
export function AssetCreateDocumentsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { noteAssetsCreated, getOpenDocuments } = useDocumentActions();
  const { assetRegistry, extensionService } = useRegistryState();
  const activeDocumentId = useActiveDocumentId();
  // Read at create time so tab switches do not re-render every picker; open
  // documents come from the live getter.
  const latest = useRef({ noteAssetsCreated, getOpenDocuments, activeDocumentId });
  useLayoutEffect(() => {
    latest.current = { noteAssetsCreated, getOpenDocuments, activeDocumentId };
  });

  const value = useMemo<AssetCreateApi>(() => {
    const extensionTypeFor = (type: string) => findExtensionAssetType(extensionService.getSnapshot().assetTypes, type);
    const create = async (request: {
      type: string;
      name?: string;
      parentClass?: string;
      materialDomain?: MaterialDomain;
      waterMaterial?: boolean;
      defaultDefinitionGuid?: string | null;
      curve?: unknown;
      ownerPath?: string | null;
    }) => {
      if (!assetRegistry) throw new Error("Open a project to create assets.");
      const { activeDocumentId: activeId } = latest.current;
      const docs = latest.current.getOpenDocuments();
      const ownerPath = request.ownerPath !== undefined
        ? request.ownerPath
        : docs.find((doc) => doc.id === activeId)?.ref.path;
      // An enabled extension's asset type (Create New Dialogue), read when the row is chosen.
      const extensionType = extensionTypeFor(request.type);
      if (extensionType) {
        const created = await createPickerExtensionAsset({ registry: assetRegistry, ownerPath, type: extensionType, name: request.name });
        latest.current.noteAssetsCreated();
        return created;
      }
      if (!isPickerCreatableAssetType(request.type)) {
        throw new Error(`${request.type} assets cannot be created here.`);
      }
      const created = await createPickerAsset({
        registry: assetRegistry,
        ownerPath,
        openDocuments: docs,
        type: request.type,
        name: request.name,
        parentClass: request.parentClass,
        materialDomain: request.materialDomain,
        waterMaterial: request.waterMaterial,
        defaultDefinitionGuid: request.defaultDefinitionGuid,
        curve: request.curve,
      });
      // The mounted registry indexed the new asset on write; a full remount
      // would rescan every root while the picker waits.
      latest.current.noteAssetsCreated();
      return created;
    };
    return {
      canCreate: (type) => Boolean(assetRegistry) && (isPickerCreatableAssetType(type) || extensionTypeFor(type) !== undefined),
      typeLabel: (type) =>
        isPickerCreatableAssetType(type) ? creatableAssetTypeLabel(type) : extensionTypeFor(type)?.title ?? type,
      createAsset: async (request) => (await create(request)).header.guid,
      createClass: async ({ parentClass, name, ownerPath }) =>
        classIdFromClassAsset(
          await create({ type: "Class", name, parentClass, ownerPath }),
        ),
      canCreateClass: (parentClass) =>
        assetRegistry
          ? isNewClassParentAllowed(parentClass, assetRegistry.list())
          : false,
    };
  }, [assetRegistry, extensionService]);

  return <AssetCreateProvider value={value}>{children}</AssetCreateProvider>;
}
