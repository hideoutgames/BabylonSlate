import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { normalizeFontPayload, type IndexedAsset } from "@haptic/assets";
import { KEYBOARD_SCOPE_ATTRIBUTE } from "../lib/keep-keyboard-focus";
import { filterAssets } from "../lib/content-browser-filter-sort";
import type { FileLock } from "@haptic/source-control";
import {
  animationRootMotionBone,
  normalizeAnimationPayload,
  normalizeSkeletonPayload,
} from "@haptic/assets";
import { animationRetargetMatchingClips } from "@haptic/render";
import {
  ContextMenuOverlay,
  AssetPicker,
  useDocumentationGesture,
  type TreeViewDropHandle,
} from "@haptic/editor-kit";
import { AssetReferenceDialog } from "./asset-reference-dialog";
import { openOrFocusAssetDocument } from "../lib/open-asset-document";
import {
  ASSET_DOCUMENT_KINDS,
  CODE_ASSET_TYPE,
  documentKindForAssetType,
  CONTENT_BROWSER_ID,
  nearestTextureFiltering,
  projectSceneCameraFraming,
  resolveWaterStyling,
  waterStyleDefinition,
  type DocumentKind,
} from "@haptic/core";
import { Button } from "@haptic/ui/components/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@haptic/ui/components/resizable";
import { cn } from "@haptic/ui/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import {
  useActiveDocumentId,
  useDocumentActions,
  useDocumentKindsRevision,
  useEditorShellState,
  useIntegratedSync,
  useProjectState,
  useRegistryState,
  useSaveState,
  useSourceControl,
  useTabOrder,
  useThumbnailVersions,
} from "../context/document-context";
import type { OpenDocument } from "../services/document-service";
import { useOptionalPlay } from "../context/play-context";
import {
  applyLockTransfers,
  folderMoveLockTransfers,
  refuseTheirsPaths,
} from "../lib/source-control-file-ops";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import { useProjectSearch } from "../context/project-search-context";
import { useValidation } from "../context/validation-context";
import { assetChangeStatuses, type ChangeRow } from "../lib/source-control-changes";
import { contentBrowserFolderOps } from "../lib/plugin-ui";
import {
  ASSETS_ROOT,
  allContentBrowserTilesSelected,
  applyContentBrowserTileSelect,
  parentFolderPath,
  toggleAllContentBrowserTiles,
  type ContentBrowserSortMode,
  type CreatableAssetType,
  type DeleteTarget,
} from "../lib/content-browser-helpers";
import { revealAssetFromTarget } from "../lib/search-navigation";
import { retargetSkeletons, writeRetargetedAnimations } from "../lib/animation-retarget";
import { assignableSkeletons, planAssignSkeleton, withOpenDocumentPayloads } from "../lib/assign-skeleton";
import { asRecord } from "../lib/as-record";
import {
  contentBrowserColumnCount,
  scrollContentBrowserTileIntoView,
} from "../lib/content-browser-grid";
import type { ContentBrowserChangeStatuses, ContentBrowserGridActions, ContentBrowserTileLock } from "./content-browser-grid-tiles";
import { contentBrowserSourceControlMenu } from "./content-browser-source-control-menu";
import { useOptionalSourceControlActions } from "./source-control-actions";
import { ForceUnlockDialog } from "./source-control-force-unlock-dialog";
import { ContentBrowserMoveDialog } from "./content-browser-move-dialog";
import { ContentBrowserCopyProgressDialog } from "./content-browser-copy-progress-dialog";
import { UnsavedDocumentsDialog } from "./source-control-unsaved-dialog";
import { ImportProgressDialog } from "./import-progress-dialog";
import { useMsdfAtlasGeneration } from "./use-msdf-atlas-generation";
import { ExecuteScriptImportDialog } from "./execute-script-import-dialog";
import { ContentBrowserNewAssetDialog } from "./content-browser-new-asset-dialog";
import { ContentBrowserSelectionActions } from "./content-browser-selection-actions";
import { usePhoneLayout, usePhoneTouchSizing } from "../shell/use-platform-layout";
import { ContentBrowserDeleteDialogs } from "./content-browser-delete-dialogs";
import { ContentBrowserNameDialog, type NameEntry } from "./content-browser-name-dialog";
import { ContentBrowserResultDialogs } from "./content-browser-result-dialogs";
import { useContentBrowserModel } from "./content-browser-model";
import { useContentBrowserTreeState } from "./content-browser-tree-state";
import { treeAssetLocksKey, useContentBrowserMountedTiles } from "./content-browser-mounted-tiles";
import { useContentBrowserDeleteFlow } from "./content-browser-delete-flow";
import { useContentBrowserMoveFlow, type MoveTarget } from "./content-browser-move-flow";
import { useContentBrowserImportFlow } from "./content-browser-import-flow";
import { useContentBrowserNameFlow } from "./content-browser-name-flow";
import { useContentBrowserNewAssetFlow } from "./content-browser-new-asset-flow";
import { useContentBrowserContextMenus } from "./content-browser-context-menus";
import { ContentBrowserToolbar } from "./content-browser-toolbar";
import { ContentBrowserFolderNavigation } from "./content-browser-folder-navigation";
import { ContentBrowserAssetPane } from "./content-browser-asset-pane";
import { useContentBrowserTileDrag } from "./content-browser-tile-drag";

const ALL_DOCUMENT_KINDS: readonly DocumentKind[] = ["content-browser", ...ASSET_DOCUMENT_KINDS];
const NO_CHANGE_ROWS: readonly ChangeRow[] = [];
const NO_DOCUMENT_KINDS: readonly DocumentKind[] = [];
const NO_OPEN_DOCUMENTS: OpenDocument[] = [];
const NO_NAMES: string[] = [];

type ContentBrowserWorkspaceBodyProps = {
  hidden: boolean;
  actions: ReturnType<typeof useDocumentActions>;
  registry: ReturnType<typeof useRegistryState>;
  projectDocument: ReturnType<typeof useProjectState>["projectDocument"];
  thumbnailVersions: ReturnType<typeof useThumbnailVersions>;
  thumbnailsEnabled: boolean;
  sourceControl: ReturnType<typeof useSourceControl>["sourceControl"];
  integratedSync: ReturnType<typeof useIntegratedSync>;
  /** Integrated mode's added and modified assets, one map per change in the sync's rows. */
  changeStatuses: ContentBrowserChangeStatuses;
  /** Assets whose tile shows the unsaved "*": never saved, or with unsaved edits in an open tab. */
  unsavedPaths: ReadonlySet<string>;
  /** Show Changes, Show History and Revert for the Source Control submenu; null outside the editor route. */
  sourceControlActions: ReturnType<typeof useOptionalSourceControlActions>;
  activeDocumentId: string | null;
  tabOrder: readonly string[];
  diagnostics: ReturnType<typeof useValidation>["diagnostics"];
};

function ContentBrowserWorkspaceBody({
  hidden,
  actions,
  registry,
  projectDocument,
  thumbnailVersions,
  thumbnailsEnabled,
  sourceControl,
  integratedSync,
  changeStatuses,
  unsavedPaths,
  sourceControlActions,
  activeDocumentId,
  tabOrder,
  diagnostics,
}: ContentBrowserWorkspaceBodyProps) {
  const phone = usePhoneLayout();
  // Phone toolbar buttons are icon-only; their size follows Compact Mode.
  const touchSizing = usePhoneTouchSizing();
  const phoneIconSize = touchSizing ? "touch-icon" : "icon-sm";
  const [foldersOpen, setFoldersOpen] = useState(false);
  useEffect(() => {
    if (hidden || !phone) setFoldersOpen(false);
  }, [hidden, phone]);
  const { projectGuid, assetRegistry, registryEpoch, encodingTextures, pluginDescriptors, showPluginContent } = registry;
  const extensionSnapshot = useSyncExternalStore(registry.extensionService.subscribe, registry.extensionService.getSnapshot);
  const {
    refreshAssetRegistry,
    noteAssetsCreated,
    renameAsset,
    repathDocument,
    repathProjectFolder,
    openDocument,
    closeDocumentsForPaths,
    repairAfterAssetDelete,
    replaceClassReferencesBeforeDelete,
    getOpenDocuments,
    getAuthoringLock,
    setActiveDocument,
    loadAssetThumbnail,
    writeAssetThumbnail,
    readAssetChunk,
    ensureAssetDocument,
    applyAssetDocumentChange,
    saveAll,
  } = actions;
  const play = useOptionalPlay();
  const { pendingTarget, clearPendingTarget } = useProjectSearch();
  const compileErrorGuids = useMemo(() => {
    void registryEpoch;
    const set = new Set<string>();
    for (const d of diagnostics) {
      if (d.severity === "error") set.add(d.assetGuid);
    }
    // A Code asset whose `.ts` source is missing is broken before anything compiles it.
    for (const asset of assetRegistry?.list({ type: CODE_ASSET_TYPE }) ?? []) {
      if (assetRegistry?.isCodeSourceMissing(asset.path)) set.add(asset.header.guid);
    }
    return set;
  }, [assetRegistry, diagnostics, registryEpoch]);

  useEffect(() => {
    if (activeDocumentId !== CONTENT_BROWSER_ID) return;
    if (!sourceControl.enabled) return;
    sourceControl.requestRefresh();
  }, [activeDocumentId, sourceControl, sourceControl.enabled]);

  const [selectedFolderPath, setSelectedFolderPath] = useState(ASSETS_ROOT);
  const [search, setSearch] = useState("");
  const [typeFilters, setTypeFilters] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<ContentBrowserSortMode>("name-asc");
  const [selectedGuids, setSelectedGuids] = useState<Set<string>>(new Set());
  const [selectedFolderPaths, setSelectedFolderPaths] = useState<Set<string>>(
    () => new Set(),
  );
  /** The asset Find or New Asset just selected, until the grid has scrolled to its tile. */
  const revealGuidRef = useRef<string | null>(null);
  const [tileAnchorKey, setTileAnchorKey] = useState<string | null>(null);
  // Select mode, as in the Project Browser: a tap toggles a tile and nothing opens.
  const [selecting, setSelecting] = useState(false);
  const endSelectMode = useCallback(() => {
    setSelecting(false);
    setSelectedGuids(new Set());
    setSelectedFolderPaths(new Set());
  }, []);
  const leaveSelectMode = useCallback(() => setSelecting(false), []);
  const enterSelectMode = useCallback(
    (guids: readonly string[], folderPaths: readonly string[]) => {
      setSelecting(true);
      setSelectedGuids(new Set(guids));
      setSelectedFolderPaths(new Set(folderPaths));
    },
    [],
  );
  // The dialog states the flows share stay here: they decide which operation
  // dialog is open and whether the open documents are read.
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [newAssetOpen, setNewAssetOpen] = useState(false);
  const [newAssetType, setNewAssetType] =
    useState<CreatableAssetType>("Scene");
  const [nameDialog, setNameDialog] = useState<NameEntry | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [referenceGuid, setReferenceGuid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  /** What to know of the assets the last Create made, such as a Material whose bumps look upside down. */
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [forceUnlockTarget, setForceUnlockTarget] = useState<FileLock | null>(null);
  // Open tabs mutate in place, so the dialogs that read their unsaved content
  // follow the document revisions, but only while one of them is showing.
  const dialogNeedsOpenDocuments = deleteTarget !== null || referenceGuid !== null ||
    (newAssetOpen && (newAssetType === "DataDefinition" || newAssetType === "DataTree"));
  const openDocumentsRevision = useDocumentKindsRevision(dialogNeedsOpenDocuments ? ALL_DOCUMENT_KINDS : NO_DOCUMENT_KINDS);
  const openDocuments = useMemo(() => {
    void openDocumentsRevision;
    return dialogNeedsOpenDocuments ? getOpenDocuments() : NO_OPEN_DOCUMENTS;
  }, [dialogNeedsOpenDocuments, openDocumentsRevision, getOpenDocuments]);
  const [retargetPickerOpen, setRetargetPickerOpen] = useState(false);
  const [assignSkeletonPickerOpen, setAssignSkeletonPickerOpen] = useState(false);
  const [retargetErrors, setRetargetErrors] = useState<string[] | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const menuTargetGuidsRef = useRef<string[]>([]);
  const menuTargetFoldersRef = useRef<string[]>([]);
  const operationDialog = newAssetOpen ? "create" : nameDialog ? "name" : moveTarget ? "move" : deleteTarget ? "delete" : null;

  useEffect(() => {
    if (operationDialog) setOperationError(null);
  }, [operationDialog]);

  useEffect(() => {
    if (!pendingTarget) return;
    const reveal = revealAssetFromTarget(pendingTarget);
    if (!reveal) return;
    const folder = reveal.path.includes("/")
      ? reveal.path.slice(0, reveal.path.lastIndexOf("/"))
      : ASSETS_ROOT;
    setSelectedFolderPath(folder || ASSETS_ROOT);
    setTypeFilters([]);
    setSearch("");
    setSelectedGuids(new Set([reveal.guid]));
    revealGuidRef.current = reveal.guid;
    setSelectedFolderPaths(new Set());
    clearPendingTarget();
  }, [clearPendingTarget, pendingTarget]);

  const {
    browserRoots,
    rootPrefixes,
    readOnlyRootPrefixes,
    pluginRootIcons,
    selectedRoot,
    selectedRootWritable,
    folderRoot,
    isReadOnlyFolder,
    folderTrees,
    sortedFolderTrees,
    allAssets,
    treeAssets,
    referenceAssets,
    assetsByGuid,
    classParentOf,
    typeNameFor,
    typeVisualFor,
    gridSearch,
    searchPending,
    gridItems,
    orderedTileHits,
    existingFolderPaths,
    existingContentPaths,
    typeChips,
  } = useContentBrowserModel({
    assetRegistry,
    registryEpoch,
    pluginDescriptors,
    extensions: extensionSnapshot.entries,
    showPluginContent,
    projectDocument,
    selectedFolderPath,
    setSelectedFolderPath,
    search,
    typeFilters,
    sortMode,
  });

  const handleRetargetSkeleton = useCallback(
    async (skeletonGuid: string | null) => {
      setRetargetPickerOpen(false);
      if (!skeletonGuid || !assetRegistry) return;
      // As they are being edited: an Assign Skeleton that is not saved yet lives in the open documents only.
      const documents = getOpenDocuments();
      const assetFor = (guid: string) => {
        const asset = assetRegistry.getByGuid(guid);
        return asset && withOpenDocumentPayloads([asset], documents)[0];
      };
      const skeleton = assetFor(skeletonGuid);
      if (!skeleton || skeleton.header.type !== "Skeleton") return;
      const skeletonPayload = normalizeSkeletonPayload(skeleton.header.payload);
      const sources = menuTargetGuidsRef.current.flatMap((guid) => {
        const asset = assetFor(guid);
        if (!asset || asset.header.type !== "Animation") return [];
        const payload = normalizeAnimationPayload(asset.header.payload);
        // One already on the Skeleton needs no copy.
        if (payload.skeletonGuid === skeleton.header.guid) return [];
        return [{ guid, name: asset.header.name, payload, rootMotionBone: animationRootMotionBone(asset.header.payload) }];
      });
      const engine = play?.ensureSharedEngine();
      if (!engine) {
        setRetargetErrors(["Shared editor Engine is not available."]);
        return;
      }
      setBusy(true);
      try {
        const result = await writeRetargetedAnimations({
          sources,
          targetSkeletonGuid: skeleton.header.guid,
          targetSkeletonName: skeleton.header.name,
          targetModelGuid: skeletonPayload.modelGuid,
          existingNames: allAssets.map((asset) => asset.header.name),
          folderRelative: selectedRoot.relative,
          rootId: selectedRoot.rootId,
          readModelBytes: async (modelGuid) => {
            const model = assetRegistry.getByGuid(modelGuid);
            if (!model) return null;
            return readAssetChunk(model.path, "source");
          },
          probeMatches: (sourceBytes, targetBytes, clipNames) =>
            animationRetargetMatchingClips(engine, sourceBytes, targetBytes, clipNames),
          createAsset: (rootId, relativePath, importResult) =>
            assetRegistry.createAsset(rootId, relativePath, importResult),
        });
        await refreshAssetRegistry();
        if (result.skipped.length > 0) {
          setRetargetErrors(
            result.skipped.map(
              (name) => `${name}: no matching bones on ${skeleton.header.name}`,
            ),
          );
        }
      } catch (error) {
        setRetargetErrors([
          error instanceof Error ? error.message : String(error),
        ]);
      } finally {
        setBusy(false);
      }
    },
    [
      allAssets,
      assetRegistry,
      getOpenDocuments,
      play,
      readAssetChunk,
      refreshAssetRegistry,
      selectedRoot,
    ],
  );

  // Assign Skeleton… edits the Model, its Animations and the target Skeleton as working documents; Save writes them.
  const handleAssignSkeleton = useCallback(
    async (skeletonGuid: string | null) => {
      setAssignSkeletonPickerOpen(false);
      const modelGuid = menuTargetGuidsRef.current[0];
      if (!skeletonGuid || !modelGuid || !assetRegistry) return;
      const plan = planAssignSkeleton(
        // An earlier Assign Skeleton that is not saved yet lives in these documents only.
        withOpenDocumentPayloads(assetRegistry.list().map((asset) => ({
          path: asset.path,
          readOnly: assetRegistry.getRoot(asset.rootId)?.readOnly === true,
          header: asset.header,
        })), getOpenDocuments()),
        modelGuid,
        skeletonGuid,
      );
      if ("error" in plan) {
        setOperationError(plan.error);
        return;
      }
      setBusy(true);
      try {
        for (const edit of plan.edits) {
          const id = await ensureAssetDocument({ kind: edit.kind, path: edit.path, label: edit.name });
          const current = asRecord(getOpenDocuments().find((doc) => doc.id === id)?.content);
          if (!await applyAssetDocumentChange(id, { ...current, ...edit.changes })) {
            throw new Error(`${edit.name} could not be edited. Check its read-only or source-control lock state.`);
          }
        }
      } catch (error) {
        setOperationError(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [applyAssetDocumentChange, assetRegistry, ensureAssetDocument, getOpenDocuments],
  );

  const refuseTheirsAssetPaths = useCallback(
    (paths: string[]): boolean => {
      const locked = refuseTheirsPaths(paths, (path) =>
        sourceControl.refuseIfTheirs(path),
      );
      if (locked) {
        setOpenError(locked);
        return true;
      }
      return false;
    },
    [sourceControl],
  );

  const transferFolderLocks = useCallback(
    async (fromPath: string, nextFolder: string) => {
      await applyLockTransfers(
        folderMoveLockTransfers(allAssets, fromPath, nextFolder),
        (path) => sourceControl.lockStateForPath(path),
        (from, to) => sourceControl.transferLock(from, to),
      );
    },
    [allAssets, sourceControl],
  );

  const {
    browserRows,
    treeSelectedId,
    treeSelectedIds,
    handleTreeSelect,
    toggleFolderExpanded,
    revealFolder,
  } = useContentBrowserTreeState({
    folderTrees: sortedFolderTrees,
    treeAssets,
    assetsByGuid,
    selectedFolderPath,
    setSelectedFolderPath,
    selectedGuids,
    setSelectedGuids,
    selectedFolderPaths,
    setSelectedFolderPaths,
  });

  const selectGridTile = useCallback(
    (
      hit: { kind: "asset"; guid: string } | { kind: "folder"; path: string },
      event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
    ) => {
      const next = applyContentBrowserTileSelect(
        hit,
        {
          // Select mode toggles on a plain tap.
          additive: selecting || event.ctrlKey || event.metaKey,
          range: event.shiftKey,
        },
        orderedTileHits,
        {
          selectedGuids,
          selectedFolderPaths,
          anchorKey: tileAnchorKey,
        },
      );
      // Select mode's Shift range adds to the selection instead of replacing it.
      const keep = selecting && event.shiftKey;
      setSelectedGuids(keep ? new Set([...selectedGuids, ...next.guids]) : next.guids);
      setSelectedFolderPaths(keep ? new Set([...selectedFolderPaths, ...next.folderPaths]) : next.folderPaths);
      setTileAnchorKey(next.anchorKey);
    },
    [orderedTileHits, selectedFolderPaths, selectedGuids, selecting, tileAnchorKey],
  );

  const { scrollerRef, attachScroller, slice, spacerHeight, thumbnailUrls, tileLocks } = useContentBrowserMountedTiles({
    view: JSON.stringify([selectedFolderPath, gridSearch, typeFilters]),
    gridItems,
    hidden,
    classParentOf,
    sourceControl,
    thumbnailsEnabled,
    thumbnailVersions,
    loadAssetThumbnail,
  });

  const treeLocksKey = sourceControl.enabled ? treeAssetLocksKey(browserRows, sourceControl) : "{}";
  const treeLocks = useMemo(
    () => JSON.parse(treeLocksKey) as Record<string, ContentBrowserTileLock>,
    [treeLocksKey],
  );

  const selectionCount = selectedGuids.size + selectedFolderPaths.size;

  const openIds = useMemo(() => new Set(tabOrder), [tabOrder]);

  const openOrFocusDocument = useCallback(
    async (asset: IndexedAsset) => {
      setSelecting(false);
      try {
        await openOrFocusAssetDocument({
          guid: asset.header.guid,
          getByGuid: () => asset,
          openDocumentIds: openIds,
          setActiveDocument,
          openDocument,
        });
      } catch (error) {
        // Deleted or moved while it loaded.
        if ((error as { name?: unknown } | null)?.name === "AbortError") return;
        setOpenError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
    [openDocument, openIds, setActiveDocument],
  );

  const {
    requestDeleteSnapshot,
    requestDeleteSelection,
    dialogProps: deleteDialogProps,
  } = useContentBrowserDeleteFlow({
    deleteTarget,
    setDeleteTarget,
    assetRegistry,
    allAssets,
    referenceAssets,
    openDocuments,
    folderTrees,
    rootPrefixes,
    browserRoots,
    projectDocument,
    selectedGuids,
    selectedFolderPaths,
    setSelectedFolderPath,
    setSelectedGuids,
    setSelectedFolderPaths,
    busy,
    setBusy,
    setOperationError,
    refuseTheirsAssetPaths,
    getAuthoringLock,
    sourceControl,
    closeDocumentsForPaths,
    replaceClassReferencesBeforeDelete,
    repairAfterAssetDelete,
    onDeleted: leaveSelectMode,
  });

  const repairDocumentPath = useCallback(
    (oldPath: string, newPath: string, type: string) => {
      if (oldPath === newPath) return;
      if (type === "Scene") repathDocument("scene", oldPath, newPath);
      const kind = documentKindForAssetType(type);
      if (kind && kind !== "scene") repathDocument(kind, oldPath, newPath);
    },
    [repathDocument],
  );

  const {
    runCopySteps,
    folderAssetCount,
    openMoveForSnapshot,
    handleTreeReparent,
    tileDropMoves,
    runDropMoves,
    copyProgressDialogProps,
    unsavedCopy,
    dialogKey: moveDialogKey,
    dialogProps: moveDialogProps,
  } = useContentBrowserMoveFlow({
    moveTarget,
    setMoveTarget,
    assetRegistry,
    allAssets,
    folderTrees,
    browserRows,
    browserRoots,
    rootPrefixes,
    readOnlyRootPrefixes,
    existingContentPaths,
    classParentOf,
    pluginDescriptors,
    projectDocument,
    selectedFolderPath,
    setSelectedFolderPath,
    selectedGuids,
    setSelectedGuids,
    selectedFolderPaths,
    setSelectedFolderPaths,
    menuTargetGuidsRef,
    menuTargetFoldersRef,
    busy,
    setBusy,
    operationError,
    setOperationError,
    refuseTheirsAssetPaths,
    getAuthoringLock,
    getOpenDocuments,
    loadAssetThumbnail,
    writeAssetThumbnail,
    repairDocumentPath,
    transferFolderLocks,
    repathProjectFolder,
    refreshAssetRegistry,
    saveAll,
    sourceControl,
  });

  const treeDropHandle = useRef<TreeViewDropHandle | null>(null);
  const folderTreeRef = useRef<HTMLDivElement>(null);
  const tileDrag = useContentBrowserTileDrag({
    // On a phone the tree is in a sheet over the grid: there is nothing to drop on.
    enabled: !phone && !busy,
    tree: treeDropHandle,
    moves: tileDropMoves,
    run: runDropMoves,
    label: (guid) => {
      const count = selectedGuids.has(guid) ? selectedGuids.size + selectedFolderPaths.size : 1;
      return count > 1 ? `${count} Items` : assetRegistry?.getByGuid(guid)?.header.name ?? "Asset";
    },
  });

  const {
    importAbortRef,
    updateImportProgress,
    setImportProgress,
    setImportErrors,
    importErrors,
    importedFileCount,
    importInputRef,
    handleImport,
    handleImportInputChange,
    progressDialogProps: importProgressDialogProps,
    executeScriptReview,
    answerExecuteScriptReview,
  } = useContentBrowserImportFlow({
    assetRegistry,
    sourceControl,
    selectedRoot,
    existingFolderPaths,
    play,
    nearestTextures: projectDocument ? nearestTextureFiltering(projectDocument.settings.twoD) : false,
    busy,
    setBusy,
    refreshAssetRegistry,
  });

  const {
    createFolder,
    treeRenamingId,
    setTreeRenamingId,
    finishTreeRename,
    startRename,
    gridRenamingTarget,
    finishGridRename,
    dialogProps: nameDialogProps,
  } = useContentBrowserNameFlow({
    nameDialog,
    setNameDialog,
    assetRegistry,
    allAssets,
    referenceAssets,
    existingFolderPaths,
    browserRows,
    browserRoots,
    gridItems,
    selectedFolderPath,
    setSelectedFolderPath,
    setSelectedGuids,
    setSelectedFolderPaths,
    selectedRoot,
    revealFolder,
    busy,
    setBusy,
    operationError,
    setOperationError,
    noteAssetsCreated,
    refreshAssetRegistry,
    renameAsset,
    repathProjectFolder,
    refuseTheirsAssetPaths,
    getAuthoringLock,
    repairDocumentPath,
    transferFolderLocks,
    sourceControl,
  });

  // A new asset is selected; a Filter or search that would hide it clears, as Find in Content Browser does.
  const revealCreatedAsset = useCallback((asset: IndexedAsset) => {
    if (filterAssets([asset], { folderGuids: null, typeFilters, search, typeName: typeNameFor }).length === 0) {
      setTypeFilters([]);
      setSearch("");
    }
    setSelectedGuids(new Set([asset.header.guid]));
    revealGuidRef.current = asset.header.guid;
    setSelectedFolderPaths(new Set());
  }, [search, typeFilters, typeNameFor]);

  const {
    openNewAssetMenu,
    menuProps: newAssetMenuProps,
    dialogProps: newAssetDialogProps,
  } = useContentBrowserNewAssetFlow({
    sceneCameraFraming: projectDocument ? projectSceneCameraFraming(projectDocument.settings) : null,
    startupSceneGuid: projectDocument?.settings.startupSceneGuid,
    pixelsPerUnit: projectDocument?.settings.twoD?.pixelsPerUnit,
    waterShading: waterStyleDefinition(resolveWaterStyling(projectDocument?.settings.render?.water).style).shading,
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
  });

  /** New Folder from the grid, the New Asset menu or the shortcut: the new tile renames inline. */
  const newFolderInGrid = useCallback(() => {
    setFoldersOpen(false);
    // The search could hide the new tile; type filters never hide folders.
    setSearch("");
    void createFolder("grid");
  }, [createFolder]);

  // Scroll the windowed grid to the renaming tile so it mounts and shows its field.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!gridRenamingTarget || !scroller) return;
    const index = gridItems.findIndex((item) =>
      gridRenamingTarget.kind === "folder"
        ? item.kind === "folder" && item.path === gridRenamingTarget.path
        : item.kind === "asset" && item.asset.header.guid === gridRenamingTarget.guid,
    );
    if (index >= 0) scrollContentBrowserTileIntoView(scroller, index);
  }, [gridItems, gridRenamingTarget, scrollerRef]);

  // Then to the asset Find or New Asset selected, once the grid shows, lists it and is measured (`slice.columnCount`).
  useLayoutEffect(() => {
    const guid = revealGuidRef.current;
    const scroller = scrollerRef.current;
    if (!guid || hidden || !scroller) return;
    if (!selectedGuids.has(guid)) {
      revealGuidRef.current = null;
      return;
    }
    if (slice.columnCount !== contentBrowserColumnCount(scroller.clientWidth)) return;
    const index = gridItems.findIndex((item) => item.kind === "asset" && item.asset.header.guid === guid);
    if (index < 0) return;
    revealGuidRef.current = null;
    scrollContentBrowserTileIntoView(scroller, index);
  }, [gridItems, hidden, scrollerRef, selectedGuids, slice.columnCount]);

  // A lock action reports its failure through the service, as the Locks window shows it.
  const runLockAction = useCallback(async (action: () => Promise<void>) => {
    await action();
    if (sourceControl.operationError) setOperationError(sourceControl.operationError);
  }, [sourceControl]);
  const sourceControlMenu = useCallback((guids: readonly string[]) => {
    const assets = guids.flatMap((guid) => {
      const asset = assetRegistry?.getByGuid(guid);
      return asset ? [asset] : [];
    });
    // Engine plugin content is no part of the repository.
    if (assets.length !== guids.length || assets.some((asset) => contentBrowserFolderOps(parentFolderPath(asset.path), browserRoots).readOnly)) return null;
    return contentBrowserSourceControlMenu(
      assets.map((asset) => ({ path: asset.path, name: asset.header.name, type: asset.header.type })),
      {
        sourceControl,
        sync: integratedSync.getSnapshot(),
        actions: sourceControlActions,
        lock: (paths) => void runLockAction(() => sourceControl.lockPaths(paths)),
        release: (paths) => void runLockAction(() => sourceControl.releasePaths(paths)),
        forceUnlock: setForceUnlockTarget,
      },
    );
  }, [assetRegistry, browserRoots, integratedSync, runLockAction, sourceControl, sourceControlActions]);

  const keybinds = useKeybindings();
  const { request: requestMsdf, dialogs: msdfDialogs } = useMsdfAtlasGeneration({ assetRegistry, sourceControl, onGenerated: () => refreshAssetRegistry() });
  const requestMsdfGeneration = useCallback((guid: string) => {
    const asset = assetRegistry?.getByGuid(guid);
    if (!asset || asset.header.type !== "Font") return;
    const font = normalizeFontPayload(asset.header.payload, asset.header.name);
    requestMsdf({ guid, name: font.family, regenerate: font.representations.msdfJson || font.representations.msdfPng });
  }, [assetRegistry, requestMsdf]);
  const {
    menu,
    closeMenu,
    emptyGridMenu,
    closeEmptyGridMenu,
    emptyGridBind,
    openTileMenu,
    openFolderMenu,
    openTreeRowMenu,
    runSelectionAction,
    selectionReadOnly,
  } = useContentBrowserContextMenus({
    menuTargetGuidsRef,
    menuTargetFoldersRef,
    assetRegistry,
    sourceControl,
    projectGuid,
    projectDocument,
    thumbnailsEnabled,
    selectedFolderPath,
    browserRoots,
    rootPrefixes,
    busy,
    keybinds,
    importAbortRef,
    openOrFocusDocument,
    setImportErrors,
    updateImportProgress,
    setImportProgress,
    refreshAssetRegistry,
    noteAssetsCreated,
    setBusy,
    setOperationError,
    setCreateNotice,
    folderAssetCount,
    runCopySteps,
    startRename,
    startTreeRename: setTreeRenamingId,
    setRetargetPickerOpen,
    setAssignSkeletonPickerOpen,
    openMoveForSnapshot,
    setReferenceGuid,
    requestDeleteSnapshot,
    selectedRootWritable,
    setSelectedFolderPath,
    folderTreeFocused: () => folderTreeRef.current?.contains(document.activeElement) ?? false,
    classParentOf,
    getOpenDocuments,
    selectedGuids,
    selectedFolderPaths,
    setSelectedGuids,
    setSelectedFolderPaths,
    openNewAssetMenu,
    onNewFolder: newFolderInGrid,
    handleImport,
    sourceControlMenu,
    requestMsdfGeneration,
    enterSelectMode,
    selecting,
  });

  // Tiles receive reference-stable handlers that forward to the handlers of
  // the latest committed render, so memoized tiles skip unrelated renders.
  const gridHandlersRef = useRef<ContentBrowserGridActions | null>(null);
  useLayoutEffect(() => {
    gridHandlersRef.current = {
      select: selectGridTile,
      // A double-tap in Select mode toggles twice and opens nothing.
      openFolder: (path) => {
        if (selecting) return;
        setSelectedFolderPath(path);
        setSelectedGuids(new Set());
        setSelectedFolderPaths(new Set());
      },
      openAsset: (asset) => {
        if (selecting) return;
        void openOrFocusDocument(asset);
      },
      openFolderMenu,
      openAssetMenu: openTileMenu,
      finishRename: finishGridRename,
    };
  });
  const gridActions = useMemo<ContentBrowserGridActions>(
    () => ({
      select: (hit, event) => gridHandlersRef.current?.select(hit, event),
      openFolder: (path) => gridHandlersRef.current?.openFolder(path),
      openAsset: (asset) => gridHandlersRef.current?.openAsset(asset),
      openFolderMenu: (path, clientX, clientY) =>
        gridHandlersRef.current?.openFolderMenu(path, clientX, clientY),
      openAssetMenu: (guid, clientX, clientY) =>
        gridHandlersRef.current?.openAssetMenu(guid, clientX, clientY),
      finishRename: (hit, name) =>
        gridHandlersRef.current?.finishRename(hit, name),
    }),
    [],
  );

  const workspaceRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The Open Documentation click on an asset opens its asset type's page.
  useDocumentationGesture(workspaceRef, (element) => {
    const rowId = element.closest("[data-row-id]")?.getAttribute("data-row-id");
    const guid = rowId ? browserRows.find((row) => row.id === rowId)?.guid : element.closest("[data-asset-guid]")?.getAttribute("data-asset-guid");
    const type = guid ? assetRegistry?.getByGuid(guid)?.header.type : undefined;
    return type ? { kind: "assetType", type } : null;
  });
  const selectionKeys = { enabled: !busy, focusWithinRef: workspaceRef };
  useKeybindCommand("edit.duplicate", () => runSelectionAction("duplicate"), selectionKeys);
  useKeybindCommand("edit.rename", () => runSelectionAction("rename"), selectionKeys);
  useKeybindCommand("edit.delete", () => runSelectionAction("delete"), selectionKeys);
  useKeybindCommand("edit.selectAll", () => {
    setSelectedGuids(new Set(orderedTileHits.flatMap((hit) => hit.kind === "asset" ? [hit.guid] : [])));
    setSelectedFolderPaths(new Set(orderedTileHits.flatMap((hit) => hit.kind === "folder" ? [hit.path] : [])));
  }, selectionKeys);
  useKeybindCommand("edit.find", () => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, selectionKeys);
  useKeybindCommand("edit.newFolder", newFolderInGrid, { ...selectionKeys, enabled: !busy && selectedRootWritable });
  // Its own commands, which no other surface has, work wherever the focus is while the Content Browser shows.
  const browserKeys = { enabled: !busy, scopeRef: workspaceRef };
  const creationKeys = { ...browserKeys, enabled: !busy && selectedRootWritable };
  useKeybindCommand("browser.references", () => runSelectionAction("show-references"), browserKeys);
  useKeybindCommand("browser.newAsset", () => openNewAssetMenu(), creationKeys);
  useKeybindCommand("browser.import", () => void handleImport(), creationKeys);

  if (!projectDocument) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">
        Open a project to browse assets
      </div>
    );
  }

  if (!assetRegistry || folderTrees.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">
        Loading asset registry…
      </div>
    );
  }

  const selectedFolderToOpen =
    selectionCount === 1 ? [...selectedFolderPaths][0] : undefined;
  const selectedAssetToOpen =
    selectionCount === 1 && selectedGuids.size === 1
      ? assetRegistry.getByGuid([...selectedGuids][0]!)
      : undefined;
  const canOpenSelection =
    Boolean(selectedFolderToOpen) ||
    Boolean(
      selectedAssetToOpen &&
        documentKindForAssetType(selectedAssetToOpen.header.type),
    );
  const openSelection = () => {
    setSelecting(false);
    if (selectedFolderToOpen) {
      setSelectedFolderPath(selectedFolderToOpen);
      setSelectedGuids(new Set());
      setSelectedFolderPaths(new Set());
      return;
    }
    if (selectedAssetToOpen) void openOrFocusDocument(selectedAssetToOpen);
  };

  const selectAll = {
    allSelected: allContentBrowserTilesSelected(orderedTileHits, selectedGuids, selectedFolderPaths),
    empty: orderedTileHits.length === 0,
    onToggle: () => {
      const next = toggleAllContentBrowserTiles(orderedTileHits, selectedGuids, selectedFolderPaths);
      setSelectedGuids(next.guids);
      setSelectedFolderPaths(next.folderPaths);
    },
  };

  const folderNavigation = (
    <ContentBrowserFolderNavigation
      touchSizing={touchSizing}
      keybinds={keybinds}
      busy={busy}
      selectedRootWritable={selectedRootWritable}
      onNewFolder={() => void createFolder("tree")}
      browserRows={browserRows}
      assetsByGuid={assetsByGuid}
      browserRoots={browserRoots}
      rootPrefixes={rootPrefixes}
      pluginRootIcons={pluginRootIcons}
      typeVisualFor={typeVisualFor}
      locks={treeLocks}
      changes={changeStatuses}
      unsavedPaths={unsavedPaths}
      treeSelectedId={treeSelectedId}
      treeSelectedIds={treeSelectedIds}
      onSelect={(id, options) => {
        handleTreeSelect(id, options);
        if (phone) setFoldersOpen(false);
      }}
      onToggleExpanded={toggleFolderExpanded}
      onReparent={handleTreeReparent}
      dropHandle={treeDropHandle}
      areaRef={folderTreeRef}
      renamingId={treeRenamingId}
      onRenameRequest={setTreeRenamingId}
      onRenameDone={finishTreeRename}
      onOpenAsset={(asset) => {
        void openOrFocusDocument(asset);
      }}
      onRowMenu={openTreeRowMenu}
    />
  );

  const assignSkeletonChoices = assignSkeletonPickerOpen && menuTargetGuidsRef.current[0]
    ? assignableSkeletons(withOpenDocumentPayloads(allAssets, getOpenDocuments()), menuTargetGuidsRef.current[0]).map((asset) => ({
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
      }))
    : [];

  const retargetChoices = retargetPickerOpen
    ? retargetSkeletons(withOpenDocumentPayloads(allAssets, getOpenDocuments()), menuTargetGuidsRef.current).map((asset) => ({
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
      }))
    : [];

  return (
    <div
      ref={workspaceRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      data-testid="content-browser-workspace"
      {...{ [KEYBOARD_SCOPE_ATTRIBUTE]: "" }}
      onKeyDown={(event) => {
        // Escape leaves Select mode. Menus, dialogs and inline renames take
        // their own Escape first (portaled ones are outside this element).
        if (!selecting || event.key !== "Escape" || event.defaultPrevented) return;
        const target = event.target;
        if (!(target instanceof Node) || !event.currentTarget.contains(target)) return;
        if (
          target instanceof HTMLElement &&
          (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
        ) {
          return;
        }
        event.preventDefault();
        endSelectMode();
      }}
    >
      {operationError && !operationDialog ? (
        <Alert variant="destructive">
          <AlertTitle>Asset Action Failed</AlertTitle>
          <AlertDescription>{operationError}</AlertDescription>
          <Button variant="outline" size="sm" onClick={() => setOperationError(null)}>Dismiss</Button>
        </Alert>
      ) : null}
      {createNotice ? (
        <Alert data-testid="content-browser-create-notice">
          <AlertTitle>Check the New Material</AlertTitle>
          <AlertDescription>{createNotice}</AlertDescription>
          <Button variant="outline" size="sm" onClick={() => setCreateNotice(null)}>Dismiss</Button>
        </Alert>
      ) : null}
      <ContentBrowserToolbar
        phone={phone}
        touchSizing={touchSizing}
        phoneIconSize={phoneIconSize}
        hidden={hidden}
        foldersOpen={foldersOpen}
        setFoldersOpen={setFoldersOpen}
        browserRows={browserRows}
        selectedFolderPath={selectedFolderPath}
        folderNavigation={folderNavigation}
        busy={busy}
        selectedRootWritable={selectedRootWritable}
        keybinds={keybinds}
        onImport={handleImport}
        newAssetMenu={{ ...newAssetMenuProps, onNewFolder: newFolderInGrid }}
        search={search}
        setSearch={setSearch}
        searchRef={searchRef}
        typeChips={typeChips}
        typeFilters={typeFilters}
        setTypeFilters={setTypeFilters}
        sortMode={sortMode}
        setSortMode={setSortMode}
        selectionCount={selectionCount}
        onOpenSelection={canOpenSelection ? openSelection : undefined}
        onDeselectAll={() => {
          setSelectedGuids(new Set());
          setSelectedFolderPaths(new Set());
        }}
        onRequestDelete={requestDeleteSelection}
        selectionReadOnly={selectionReadOnly}
        selecting={selecting}
        onToggleSelecting={() => (selecting ? endSelectMode() : setSelecting(true))}
        selectAll={selectAll}
        importInputRef={importInputRef}
        onImportFiles={handleImportInputChange}
      />

      <ResizablePanelGroup
        // A changed pane set remounts the group so panes register in tree order.
        key={phone ? "phone" : "docked"}
        orientation="horizontal"
        className={cn(
          "min-h-0 flex-1 overflow-hidden",
          !phone && "content-browser-panes",
        )}
      >
        {!phone ? (
          <>
            <ResizablePanel
              id="content-browser-folders"
              defaultSize="224px"
              minSize="162px"
              className="content-browser-pane"
              style={{ overflow: "hidden" }}
            >
              <aside
                className="flex h-full min-h-0 flex-col gap-1 overflow-hidden bg-sidebar px-0.5 py-1.5"
                data-testid="content-browser-sidebar"
              >
                {folderNavigation}
              </aside>
            </ResizablePanel>
            <ResizableHandle aria-label="Resize Folders" />
          </>
        ) : null}

        <ResizablePanel
          id="content-browser-assets"
          minSize={phone ? 0 : "240px"}
          className="content-browser-pane flex h-full min-h-0 min-w-0 flex-col"
          style={{ overflow: "hidden" }}
        >
          <ContentBrowserAssetPane
            folderRoot={folderRoot}
            selectedFolderPath={selectedFolderPath}
            touchSizing={touchSizing}
            onNavigate={(path) => {
              setSelectedFolderPath(path);
              setSelectedGuids(new Set());
              setSelectedFolderPaths(new Set());
            }}
            attachScroller={attachScroller}
            searchPending={searchPending}
            emptyGridBind={emptyGridBind}
            selecting={selecting}
            onClearSelection={() => {
              setSelectedGuids(new Set());
              setSelectedFolderPaths(new Set());
            }}
            canOpenSelection={canOpenSelection}
            onOpenSelection={openSelection}
            onOpenNewAssetMenu={openNewAssetMenu}
            onImport={handleImport}
            gridItems={gridItems}
            gridSearch={gridSearch}
            typeFilters={typeFilters}
            onClearFilters={() => {
              setSearch("");
              setTypeFilters([]);
            }}
            selectedRootWritable={selectedRootWritable}
            busy={busy}
            slice={slice}
            spacerHeight={spacerHeight}
            selectedGuids={selectedGuids}
            selectedFolderPaths={selectedFolderPaths}
            thumbnailUrls={thumbnailUrls}
            compileErrorGuids={compileErrorGuids}
            encodingTextures={encodingTextures}
            unsavedPaths={unsavedPaths}
            typeVisualFor={typeVisualFor}
            pluginRootIcons={pluginRootIcons}
            sourceControlEnabled={sourceControl.enabled}
            tileLocks={tileLocks}
            changeStatuses={changeStatuses}
            renaming={gridRenamingTarget}
            gridActions={gridActions}
            tileDrag={tileDrag}
          />
        </ResizablePanel>
      </ResizablePanelGroup>

      {phone && (selecting || selectionCount > 0) ? (
        <div
          className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border p-2"
          data-testid="content-browser-phone-selection"
        >
          {canOpenSelection ? (
            <Button
              variant="outline"
              size={touchSizing ? "touch" : "sm"}
              aria-label="Open Selected Item"
              disabled={busy}
              onClick={openSelection}
            >
              <ArrowUpRightIcon data-icon="inline-start" />
              Open
            </Button>
          ) : null}
          <ContentBrowserSelectionActions
            compact
            selectionCount={selectionCount}
            busy={busy}
            onDeselectAll={() => {
              setSelectedGuids(new Set());
              setSelectedFolderPaths(new Set());
            }}
            onRequestDelete={() => requestDeleteSelection()}
            readOnly={selectionReadOnly}
            selectAll={selecting ? selectAll : undefined}
          />
        </div>
      ) : null}

      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
      <ContextMenuOverlay menu={emptyGridMenu} onClose={closeEmptyGridMenu} />

      <ForceUnlockDialog
        lock={forceUnlockTarget}
        onCancel={() => setForceUnlockTarget(null)}
        onConfirm={(lock) => {
          setForceUnlockTarget(null);
          void runLockAction(() => sourceControl.forceUnlock(lock.id));
        }}
      />

      <ContentBrowserNewAssetDialog {...newAssetDialogProps} />

      <ContentBrowserDeleteDialogs {...deleteDialogProps} />

      <ContentBrowserNameDialog {...nameDialogProps} />

      <ContentBrowserCopyProgressDialog {...copyProgressDialogProps} />

      <ContentBrowserMoveDialog key={moveDialogKey} {...moveDialogProps} />

      <UnsavedDocumentsDialog
        open={unsavedCopy !== null}
        names={unsavedCopy?.names ?? NO_NAMES}
        description="Save your changes first, so the copy has them."
        busy={false}
        testId="content-browser-copy"
        onCancel={() => unsavedCopy?.answer(false)}
        onSave={() => unsavedCopy?.answer(true)}
      />

      {referenceGuid ? (
        <AssetReferenceDialog
          key={referenceGuid}
          rootGuid={referenceGuid}
          assets={referenceAssets}
          openDocuments={openDocuments}
          onClose={() => setReferenceGuid(null)}
          onOpenAsset={(asset) => { void openOrFocusDocument(asset); }}
        />
      ) : null}


      <ImportProgressDialog {...importProgressDialogProps} />
      {msdfDialogs}
      <ExecuteScriptImportDialog
        assets={executeScriptReview}
        onConfirm={() => answerExecuteScriptReview(true)}
        onCancel={() => answerExecuteScriptReview(false)}
      />

      <AssetPicker
        open={retargetPickerOpen}
        onOpenChange={setRetargetPickerOpen}
        assets={retargetChoices}
        {...(retargetChoices.length === 0 ? { emptyLabel: "No Other Skeleton" } : {})}
        allowedTypes={["Skeleton"]}
        title="Retarget to Skeleton"
        note="Copies keep their Duration, Events and Root Motion, and stay additive relative to their Rest Pose or First Frame."
        allowNone={false}
        onPick={(guid) => {
          void handleRetargetSkeleton(guid);
        }}
        data-testid="content-browser-retarget-picker"
      />

      <AssetPicker
        open={assignSkeletonPickerOpen}
        onOpenChange={setAssignSkeletonPickerOpen}
        assets={assignSkeletonChoices}
        {...(assignSkeletonChoices.length === 0 ? { emptyLabel: "No Other Skeleton Has Matching Bones" } : {})}
        allowedTypes={["Skeleton"]}
        title="Assign Skeleton"
        allowNone={false}
        onPick={(guid) => {
          void handleAssignSkeleton(guid);
        }}
        data-testid="content-browser-assign-skeleton-picker"
      />

      <ContentBrowserResultDialogs
        retargetErrors={retargetErrors}
        setRetargetErrors={setRetargetErrors}
        importErrors={importErrors}
        setImportErrors={setImportErrors}
        importedFileCount={importedFileCount}
        openError={openError}
        setOpenError={setOpenError}
      />
    </div>
  );
}

/**
 * Skips every render while the browser stays hidden behind another tab: it
 * shows nothing per-edit state can change there. The hide itself still
 * renders (tiles unmount, decode pauses), and showing it renders the current
 * documents, registry, thumbnails, locks and diagnostics. Context updates the
 * body reads itself (search reveals, Play, phone layout) still reach it.
 */
const MemoContentBrowserWorkspaceBody = memo(
  ContentBrowserWorkspaceBody,
  (previous, next) => previous.hidden && next.hidden,
);


export function ContentBrowserWorkspace({
  hidden = false,
}: {
  hidden?: boolean;
} = {}) {
  const actions = useDocumentActions();
  const registry = useRegistryState();
  const { projectDocument } = useProjectState();
  const { thumbnailsEnabled } = useEditorShellState();
  const thumbnailVersions = useThumbnailVersions();
  const { sourceControl } = useSourceControl();
  const integratedSync = useIntegratedSync();
  // Only a change in the rows re-renders: the snapshot keeps them across fetches and operations.
  const changeRows = useSyncExternalStore(integratedSync.subscribe, () => {
    const snapshot = integratedSync.getSnapshot();
    return snapshot.active ? snapshot.rows : NO_CHANGE_ROWS;
  });
  const changeStatuses = useMemo(() => assetChangeStatuses(changeRows), [changeRows]);
  // Both lists keep their identity while the same assets are unsaved, so edits do not rebuild the set.
  const { dirtyDocuments, unsavedAssets } = useSaveState();
  const unsavedPaths = useMemo(
    () => new Set([...unsavedAssets.map((asset) => asset.path), ...dirtyDocuments.map((doc) => doc.ref.path)]),
    [dirtyDocuments, unsavedAssets],
  );
  // Read here, so a hidden browser's memo still skips the renders a new actions value starts.
  const sourceControlActions = useOptionalSourceControlActions();
  const activeDocumentId = useActiveDocumentId();
  const tabOrder = useTabOrder();
  const { diagnostics } = useValidation();
  return (
    <MemoContentBrowserWorkspaceBody
      hidden={hidden}
      actions={actions}
      registry={registry}
      projectDocument={projectDocument}
      thumbnailVersions={thumbnailVersions}
      thumbnailsEnabled={thumbnailsEnabled}
      sourceControl={sourceControl}
      integratedSync={integratedSync}
      changeStatuses={changeStatuses}
      unsavedPaths={unsavedPaths}
      sourceControlActions={sourceControlActions}
      activeDocumentId={activeDocumentId}
      tabOrder={tabOrder}
      diagnostics={diagnostics}
    />
  );
}