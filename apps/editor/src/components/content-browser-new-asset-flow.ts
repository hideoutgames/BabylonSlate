import {
  useCallback,
  useMemo,
  useState,
  type ComponentProps,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  contentEntryNameError,
  type AssetRegistry,
  type FolderNode,
  type IndexedAsset,
} from "@haptic/assets";
import { isClassAssetType, type WaterShading } from "@haptic/core";
import type { useDocumentActions } from "../context/document-context";
import type { OpenDocument } from "../services/document-service";
import { followedScene, readAuthoringDimension } from "../lib/authoring-dimension";
import {
  ASSETS_ROOT,
  takenNameMessage,
  takenNewAssetName,
  type CreatableAssetType,
} from "../lib/content-browser-helpers";
import { contentBrowserFolderOps, type ContentBrowserRoot } from "../lib/plugin-ui";
import { collectClassGraphsForPalette, collectGraphTypeAssets, typeSchemasFromGraphAssets } from "../lib/logic-graph-document";
import { classIdForGraphPath } from "../services/script-compiler";
import { createExtensionAsset, createProjectAsset, isNewClassParentAllowed } from "../lib/create-project-asset";
import { classParentLookup, newAssetFileSuffix } from "../lib/class-asset-lookup";
import type { ExtensionAssetTypeDescriptor } from "../lib/extension-asset-types";
import { useExtensionAssetTypes } from "./use-extension-asset-types";
import type {
  ContentBrowserNewAssetDialogProps,
  ContentBrowserNewAssetMenu,
} from "./content-browser-new-asset-dialog";

/** What New Asset reads from the Content Browser and acts through. */
export interface ContentBrowserNewAssetFlowDeps extends Pick<
  ReturnType<typeof useDocumentActions>,
  "getOpenDocuments" | "noteAssetsCreated"
> {
  /**
   * Owned by the workspace with the type, which it also reads to tell which
   * operation dialog is open and whether the open documents are read.
   */
  newAssetOpen: boolean;
  setNewAssetOpen: Dispatch<SetStateAction<boolean>>;
  newAssetType: CreatableAssetType;
  setNewAssetType: Dispatch<SetStateAction<CreatableAssetType>>;
  assetRegistry: AssetRegistry | null;
  allAssets: IndexedAsset[];
  referenceAssets: IndexedAsset[];
  openDocuments: OpenDocument[];
  browserRoots: ContentBrowserRoot[];
  folderTrees: FolderNode[];
  isReadOnlyFolder: (path: string) => boolean;
  selectedFolderPath: string;
  setSelectedFolderPath: Dispatch<SetStateAction<string>>;
  setSelectedGuids: Dispatch<SetStateAction<Set<string>>>;
  setSelectedFolderPaths: Dispatch<SetStateAction<Set<string>>>;
  selectedRootWritable: boolean;
  activeDocumentId: string | null;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  operationError: string | null;
  setOperationError: (error: string | null) => void;
  openOrFocusDocument: (asset: IndexedAsset) => Promise<void>;
  /** Selects a just-created asset, first clearing a Filter or search that would hide it. */
  revealCreatedAsset: (asset: IndexedAsset) => void;
  /** The project's new-scene camera framing (`projectSceneCameraFraming`): a Pixel Art Optimized project's. */
  sceneCameraFraming: import("@haptic/core").SceneCameraFraming | null;
  /** The project's Startup Scene, whose 2D or 3D a new Scene or Class takes while no Scene is open. */
  startupSceneGuid?: string | null;
  /** The project's Pixels per Unit, which a new Sprite takes. */
  pixelsPerUnit?: number;
  /** What the project's Water Style draws water with, which the Water starter of a Material does too. */
  waterShading: WaterShading;
}

/** New Asset: the type menu, the New Asset dialog and the asset it creates. */
export function useContentBrowserNewAssetFlow(deps: ContentBrowserNewAssetFlowDeps) {
  const {
    newAssetOpen,
    setNewAssetOpen,
    newAssetType,
    setNewAssetType,
    assetRegistry,
    allAssets,
    referenceAssets,
    openDocuments,
    browserRoots,
    folderTrees,
    isReadOnlyFolder,
    selectedFolderPath,
    setSelectedFolderPath,
    setSelectedGuids,
    setSelectedFolderPaths,
    selectedRootWritable,
    activeDocumentId,
    getOpenDocuments,
    busy,
    setBusy,
    operationError,
    setOperationError,
    noteAssetsCreated,
    openOrFocusDocument,
    revealCreatedAsset,
    sceneCameraFraming,
    startupSceneGuid,
    pixelsPerUnit,
    waterShading,
  } = deps;
  const [newAssetMenuOpen, setNewAssetMenuOpen] = useState(false);
  const [newAssetMenuAnchor, setNewAssetMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  const [newAssetName, setNewAssetName] = useState("");
  // Starts as the open folder; the dialog's Location can move it elsewhere.
  const [newAssetFolder, setNewAssetFolder] = useState(ASSETS_ROOT);
  const [newAssetParent, setNewAssetParent] = useState("Object");
  const [newDataDefinition, setNewDataDefinition] = useState<string | null>(null);
  // A new 2D or 3D Timeline Clip's Timeline Asset; null makes one named after the clip.
  const [newTimelineAsset, setNewTimelineAsset] = useState<string | null>(null);
  // A new 3D Animation Graph's Skeleton; null leaves it unset.
  const [newSkeleton, setNewSkeleton] = useState<string | null>(null);
  const [newWaterStarter, setNewWaterStarter] = useState(false);
  // An extension asset type chosen in the menu; it replaces `newAssetType` while set.
  const [newExtensionType, setNewExtensionType] = useState<ExtensionAssetTypeDescriptor | null>(null);
  const extensionAssetTypes = useExtensionAssetTypes();

  const newDataTypes = useMemo(() => newAssetOpen && (newAssetType === "DataDefinition" || newAssetType === "DataTree")
    ? collectGraphTypeAssets({ assets: allAssets, openDocuments })
    : { structures: [], enums: [], dataDefinitions: [] }, [newAssetOpen, newAssetType, allAssets, openDocuments]);
  const newAssetTakenError = useMemo(() => {
    if (!newAssetOpen) return null;
    // Only the shown name can be taken: a colliding file name or class id is numbered by the file-name rule.
    const type = newExtensionType?.type ?? newAssetType;
    const taken = takenNewAssetName(allAssets, newAssetFolder, type, newAssetName);
    if (taken !== null) return takenNameMessage("asset", newAssetName.trim(), taken);
    // The path the file would get: one Windows cannot hold is refused (`AssetRegistry.newAssetPath`).
    const destination = contentBrowserFolderOps(newAssetFolder, browserRoots);
    const name = newAssetName.trim();
    if (!assetRegistry || !name || contentEntryNameError(name) || destination.readOnly) return null;
    try {
      assetRegistry.newAssetPath(destination.rootId, destination.relative, name, newAssetFileSuffix(type), { classAsset: isClassAssetType(type) });
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return null;
  }, [allAssets, assetRegistry, browserRoots, newAssetFolder, newAssetName, newAssetOpen, newAssetType, newExtensionType]);

  const openNewAssetMenu = useCallback((anchor: { x: number; y: number } | null = null) => {
    if (busy || !selectedRootWritable) return;
    setNewAssetMenuAnchor(anchor);
    setNewAssetMenuOpen(true);
  }, [busy, selectedRootWritable]);
  const openNewAssetDialog = useCallback((type: CreatableAssetType) => {
    if (busy || !selectedRootWritable) return;
    setNewAssetType(type);
    setNewExtensionType(null);
    setNewAssetName("");
    // The last dialog's choices stay while they still exist: a Class or Data Definition deleted since is not offered again.
    // A Code asset extends only engine bases with a Code lifecycle and other Code assets.
    if (isClassAssetType(type)) setNewAssetParent((parent) => isNewClassParentAllowed(parent, referenceAssets, type) ? parent : type === "Code" ? "Actor" : "Object");
    setNewDataDefinition((guid) => guid && allAssets.some((asset) => asset.header.guid === guid) ? guid : null);
    setNewTimelineAsset(allAssets.find((asset) => asset.header.type === "Timeline")?.header.guid ?? null);
    setNewSkeleton(null);
    setNewAssetFolder(selectedFolderPath);
    setNewAssetOpen(true);
  }, [allAssets, busy, referenceAssets, selectedFolderPath, selectedRootWritable, setNewAssetOpen, setNewAssetType]);
  const openNewExtensionAssetDialog = useCallback((type: ExtensionAssetTypeDescriptor) => {
    if (busy || !selectedRootWritable) return;
    setNewExtensionType(type);
    setNewAssetName("");
    setNewAssetFolder(selectedFolderPath);
    setNewAssetOpen(true);
  }, [busy, selectedFolderPath, selectedRootWritable, setNewAssetOpen]);

  const handleCreateAsset = useCallback(async () => {
    const destination = contentBrowserFolderOps(newAssetFolder, browserRoots);
    if (!assetRegistry || newAssetTakenError || destination.readOnly) return;
    const name = newAssetName.trim();
    if (!name || contentEntryNameError(name)) return;
    setBusy(true);
    setOperationError(null);
    try {
      if (newExtensionType) {
        const created = await createExtensionAsset({
          registry: assetRegistry,
          pending: true,
          rootId: destination.rootId,
          folderRelative: destination.relative,
          type: newExtensionType,
          name,
        });
        setNewAssetOpen(false);
        if (newAssetFolder !== selectedFolderPath) {
          setSelectedFolderPath(newAssetFolder);
          setSelectedGuids(new Set());
          setSelectedFolderPaths(new Set());
        }
        noteAssetsCreated();
        revealCreatedAsset(created);
        await openOrFocusDocument(created);
        return;
      }
      const type = newAssetType;
      // A clip needs its Timeline Asset first: the chosen one, or a new one beside it.
      let timelineAsset: string | undefined;
      if (type === "TimelineClip2D" || type === "TimelineClip3D") {
        timelineAsset = newTimelineAsset ?? (await createProjectAsset({
          registry: assetRegistry,
          pending: true,
          rootId: destination.rootId,
          folderRelative: destination.relative,
          type: "Timeline",
          name: `${name} Timeline`,
        })).header.guid;
      }
      const documents = getOpenDocuments();
      const activeDocument = documents.find((doc) => doc.id === activeDocumentId);
      const dimension = type === "Scene" || type === "Class"
        ? await readAuthoringDimension(followedScene(documents, activeDocumentId, startupSceneGuid, assetRegistry), assetRegistry) : undefined;
      // New assets stay unsaved, in memory, until Save All.
      const created = await createProjectAsset({
        registry: assetRegistry,
        pending: true,
        rootId: destination.rootId,
        folderRelative: destination.relative,
        type,
        name,
        parentClass: isClassAssetType(type) ? newAssetParent : null,
        waterMaterial: type === "Material" && newWaterStarter ? waterShading : undefined,
        defaultDefinitionGuid: newDataDefinition,
        typeSchemas: type === "DataDefinition" || type === "DataTree" ? typeSchemasFromGraphAssets(newDataTypes) : undefined,
        classParentOf: classParentLookup(referenceAssets),
        parentGraphs:
          type === "Class"
            ? collectClassGraphsForPalette({
                assets: referenceAssets,
                openDocuments: getOpenDocuments(),
                classIdForPath: classIdForGraphPath,
              })
            : undefined,
        // A Class made from a Scene Layer's tab starts its component for that layer, which is always 2D.
        physicsWorld: type !== "Class" ? undefined : activeDocument?.ref.kind === "scene-layer" ? "2d" : dimension?.physicsWorld,
        sceneDimension: type === "Scene" ? dimension : undefined,
        timelineAsset,
        skeletonGuid: type === "AnimationGraph3D" || type === "BlendSpace" ? newSkeleton : undefined,
        sceneCameraFraming: type === "Scene" ? sceneCameraFraming : undefined,
        pixelsPerUnit: type === "Sprite" ? pixelsPerUnit : undefined,
      });
      setNewAssetOpen(false);
      // A Location changed in the dialog shows the folder the asset went to.
      if (newAssetFolder !== selectedFolderPath) {
        setSelectedFolderPath(newAssetFolder);
        setSelectedGuids(new Set());
        setSelectedFolderPaths(new Set());
      }
      // The mounted registry indexed the asset on write; a remount would
      // rescan every root while the new tile waits.
      noteAssetsCreated();
      revealCreatedAsset(created);
      await openOrFocusDocument(created);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [
    activeDocumentId,
    revealCreatedAsset,
    assetRegistry,
    browserRoots,
    referenceAssets,
    startupSceneGuid,
    sceneCameraFraming,
    pixelsPerUnit,
    waterShading,
    newAssetFolder,
    newAssetName,
    newAssetTakenError,
    newAssetParent,
    newDataDefinition,
    newDataTypes,
    newTimelineAsset,
    newSkeleton,
    newWaterStarter,
    newAssetType,
    newExtensionType,
    getOpenDocuments,
    noteAssetsCreated,
    openOrFocusDocument,
    selectedFolderPath,
    setBusy,
    setNewAssetOpen,
    setOperationError,
    setSelectedFolderPath,
    setSelectedFolderPaths,
    setSelectedGuids,
  ]);

  // The workspace adds the Folder entry's action, which the name flow owns.
  const menuProps: Omit<ComponentProps<typeof ContentBrowserNewAssetMenu>, "children" | "onNewFolder"> = {
    open: newAssetMenuOpen,
    onOpenChange: (open) => {
      if (open) setNewAssetMenuAnchor(null);
      setNewAssetMenuOpen(open);
    },
    anchor: newAssetMenuAnchor,
    onSelect: openNewAssetDialog,
    extensionTypes: extensionAssetTypes,
    onSelectExtension: openNewExtensionAssetDialog,
  };
  const dialogProps: ContentBrowserNewAssetDialogProps = {
    open: newAssetOpen,
    onOpenChange: (open) => {
      setNewAssetOpen(open);
      if (open) setNewAssetName("");
    },
    type: newAssetType,
    extensionType: newExtensionType,
    name: newAssetName,
    onNameChange: setNewAssetName,
    parentClass: newAssetParent,
    waterStarter: newWaterStarter,
    onWaterStarterChange: setNewWaterStarter,
    definitionGuid: newDataDefinition,
    onDefinitionGuidChange: setNewDataDefinition,
    definitionAssets: newDataTypes.dataDefinitions.map(definition => ({ guid: definition.guid, name: definition.name, type: "DataDefinition" })),
    timelineAssetGuid: newTimelineAsset,
    onTimelineAssetGuidChange: setNewTimelineAsset,
    timelineAssets: allAssets.filter((asset) => asset.header.type === "Timeline").map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: "Timeline" })),
    skeletonGuid: newSkeleton,
    onSkeletonGuidChange: setNewSkeleton,
    skeletonAssets: allAssets.filter((asset) => asset.header.type === "Skeleton").map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: "Skeleton" })),
    onParentClassChange: setNewAssetParent,
    // Every registry Class may be a parent, those of roots the browser does not list (an extension's generated Classes) too.
    classAssets: referenceAssets.filter((asset) => isClassAssetType(asset.header.type)),
    takenNameError: newAssetTakenError,
    destinationFolder: newAssetFolder,
    onDestinationFolderChange: setNewAssetFolder,
    folderTrees,
    isFolderDisabled: isReadOnlyFolder,
    error: operationError,
    busy,
    onCreate: () => {
      void handleCreateAsset();
    },
  };

  return { openNewAssetMenu, menuProps, dialogProps };
}
