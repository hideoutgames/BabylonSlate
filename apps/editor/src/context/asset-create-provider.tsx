import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import {
  AssetCreateProvider,
  useAssetOpen,
  type AssetCreateApi,
} from "@haptic/editor-kit";
import type { MaterialDomain } from "@haptic/shader-graph";
import {
  useActiveDocumentId,
  useDocumentActions,
  useRegistryState,
} from "./document-context";
import { assetTypeLabel, type WaterShading } from "@haptic/core";
import { classIdFromClassAsset } from "../lib/content-browser-helpers";
import {
  createPickerAsset,
  createPickerExtensionAsset,
  isNewClassParentAllowed,
  isPickerCreatableAssetType,
} from "../lib/create-project-asset";
import { findExtensionAssetType } from "../lib/extension-asset-types";

/**
 * Supplies AssetPicker / ClassPicker "Create New" rows. New assets go next to
 * the request's owner document (default: the active document); the picker
 * assigns them, then opens them (`openCreated`), as New Asset does.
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
  const assetOpen = useAssetOpen();
  const latest = useRef({ noteAssetsCreated, getOpenDocuments, activeDocumentId, assetOpen });
  useLayoutEffect(() => {
    latest.current = { noteAssetsCreated, getOpenDocuments, activeDocumentId, assetOpen };
  });

  const value = useMemo<AssetCreateApi>(() => {
    /** Class ids of the Classes created here: pickers know a Class by its id, tabs by its guid. */
    const createdClasses = new Map<string, string>();
    const extensionTypeFor = (type: string) => findExtensionAssetType(extensionService.getSnapshot().assetTypes, type);
    const create = async (request: {
      type: string;
      name?: string;
      parentClass?: string;
      materialDomain?: MaterialDomain;
      waterMaterial?: WaterShading;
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
      typeLabel: (type) => assetTypeLabel(type, extensionTypeFor(type)?.title),
      createAsset: async (request) => (await create(request)).header.guid,
      createClass: async ({ parentClass, name, ownerPath }) => {
        const created = await create({ type: "Class", name, parentClass, ownerPath });
        const classId = classIdFromClassAsset(created);
        createdClasses.set(classId, created.header.guid);
        return classId;
      },
      openCreated: (id) => {
        const { assetOpen: tabs, getOpenDocuments: documents } = latest.current;
        const guid = createdClasses.get(id) ?? id;
        // One Scene is open at a time: a new one would close the Scene whose field just took it.
        if (assetRegistry?.getByGuid(guid)?.header.type === "Scene" && documents().some(({ ref }) => ref.kind === "scene")) return;
        if (tabs?.canOpen(guid)) tabs.openAsset(guid);
      },
      canCreateClass: (parentClass) =>
        assetRegistry
          ? isNewClassParentAllowed(parentClass, assetRegistry.list())
          : false,
    };
  }, [assetRegistry, extensionService]);

  return <AssetCreateProvider value={value}>{children}</AssetCreateProvider>;
}
