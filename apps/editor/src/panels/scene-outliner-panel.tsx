import { isClassAssetType, overlayActorVisibility, overlayVisibilityDrawn, withOverlayActorVisibility } from "@haptic/core";
import { SimulationOutliner } from "./simulation-outliner";
import { useSimulationInspectionStore } from "../context/simulation-inspection-context";
import { usePlaySimulationDocumentId } from "../context/play-context";
import type { IDockviewPanelProps } from "dockview-react";
import type { IndexedAsset } from "@haptic/assets";
import {
  memo,
  type ComponentProps,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ContextMenuOverlay,
  NamePromptDialog,
  NestedMenu,
  PanelFrame,
  TreeView,
  primeSoftKeyboard,
  useContextMenu,
  type ContextMenuState,
  type NestedMenuItem,
  type TreeDropPlacement,
  type TreeSelectOptions,
  type TreeViewNode,
  TablerMovieIcon,
  TablerClickIcon,
  resolveActorTypeVisual,
  useEditorReadOnly,
  readOnlyMenuItems,
} from "@haptic/editor-kit";
import {
  actorSubtrees,
  folderSubtree,
  newGuid,
  nextFolderId,
  type SerializedActor,
  type SerializedOutlinerFolder,
  type SerializedScene,
} from "@haptic/core";
import { isSceneWorkspaceKind } from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { Button } from "@haptic/ui/components/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import { Toggle } from "@haptic/ui/components/toggle";
import {
  CopyIcon,
  ClipboardPasteIcon,
  CopyPlusIcon,
  DiamondIcon,
  EyeIcon,
  EyeOffIcon,
  FocusIcon,
  FolderPlusIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SquareArrowOutUpRightIcon,
  Trash2Icon,
  UnlockIcon,
  PlusIcon,
} from "lucide-react";
import { GraphDropHint, type GraphDropHintState } from "@haptic/graph-ui";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
  useThumbnailVersions,
} from "../context/document-context";
import { useOptionalSceneTools } from "../context/scene-tools-context";
import { addTimelineObjects, withTimelineClip } from "../lib/timeline-track-edits";
import { useSceneActorCommands } from "../lib/use-scene-actor-commands";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  FALLBACK_PLACE_POSITION,
  useSceneEditing,
  selectionAfterLockChange,
} from "../context/scene-editing-context";
import { IconActionButton } from "../components/icon-action-button";
import { PanelHeaderAction, PanelHeaderSearch } from "../components/panel-header-controls";
import { useExtensionMenuItems } from "../components/use-extension-menu-items";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { QUIET_ROW_ACTION } from "../lib/row-action-classes";
import { PlaceActorsDialog } from "../components/place-actors-dialog";
import { anchorBelow } from "../lib/menu-anchor";
import { getAppSettingsSnapshot } from "../context/app-settings-context";
import { addNewSceneActors, droppedCopyPosition } from "../lib/new-actor-z-order";
import {
  duplicateSceneActor,
  placementMergeKey,
  type PlaceActorItem,
  withoutSceneActors,
} from "../lib/place-actors";
import {
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/content-browser-helpers";
import {
  actorRowId,
  applyOutlinerDropMoves,
  applyOutlinerRowSelect,
  folderRowId,
  outlinerRowTarget,
  outlinerTreeDropMoves,
} from "../lib/outliner-drop";
import { usePlaceActorItems } from "../lib/use-place-actor-items";
import { selectedPlaceContainer } from "../lib/add-into-container";
import { replaceSceneContainer, sceneReplaceTarget, wrapActorsRefusal, wrapSceneActors } from "../lib/wrap-and-replace";
import { replaceWithMenuItem, wrapWithMenuItem } from "../lib/wrap-and-replace-menu";
import { useProjectPlaceActors } from "../lib/use-project-place-actors";
import { useRangeAnchor } from "../lib/range-anchor";
import { useRetainedValue } from "../lib/use-retained-value";
import { flattenOutliner, sameOutlinerStructure } from "../lib/outliner-structure";
import type { ActorLabelNames } from "../lib/scene-actor-labels";

const NO_MENU_ITEMS: NestedMenuItem[] = [];
const NO_MENU_ROW: OutlinerMenuRow = { rowId: "", previous: [] };
const NO_PLACE_ACTOR_ITEMS: PlaceActorItem[] = [];

/** The panel callbacks a row's controls run; each closes over the render that made it. */
interface OutlinerRowHandlers {
  toggleFlag: (actorId: string, flag: "visible" | "locked") => void;
  /**
   * `previous` comes with a right-click or a hold: the row selection it
   * replaced, empty when the row was already selected. The ⋯ button leaves
   * the selection alone and passes none.
   */
  actorMenuItems: (actorId: string, previous?: readonly string[]) => NestedMenuItem[];
  folderMenuItems: (folderId: string, previous?: readonly string[]) => NestedMenuItem[];
}

/** The row a right-click or a hold opened the menu on, and the row selection that replaced. */
interface OutlinerMenuRow {
  rowId: string;
  previous: readonly string[];
}

/**
 * What a row's controls call. The panel keeps one stable instance whose
 * members run the latest handlers, so rows keep their elements while the
 * selection, clipboard and scene callbacks change underneath them. A menu's
 * items close over the scene and selection they were built from, so a row
 * whose menu is open subscribes to `revision` and rebuilds them when that
 * state changes: a click always acts on the current Scene.
 */
interface OutlinerRowActions extends OutlinerRowHandlers {
  subscribe: (listener: () => void) => () => void;
  getRevision: () => number;
}

type RowActionSize = "touch-icon" | "icon-sm";

const subscribeToNothing = () => () => {};

/**
 * The items of a row menu: rebuilt from the latest handlers each time the
 * menu opens or what they were built from changes, and kept while it fades
 * out so the closing popup is not an empty box.
 */
function useRowMenuItems(
  menuOpen: boolean,
  actions: OutlinerRowActions,
  build: () => NestedMenuItem[],
): NestedMenuItem[] {
  useSyncExternalStore(
    menuOpen ? actions.subscribe : subscribeToNothing,
    actions.getRevision,
  );
  return useRetainedValue(menuOpen ? build() : null, NO_MENU_ITEMS);
}

/**
 * Visibility, lock and menu controls of an actor row. The menu's items are
 * built when it opens rather than for every row on every selection change.
 */
/** Three in a row: with Touch Target Size they grow taller, and stay as wide as they are so the actor's name keeps its room. */
const rowActionWidth = (touchSizing: boolean) => touchSizing ? "w-[44px] pointer-coarse:w-[44px] min-w-0 pointer-coarse:min-w-0" : "w-[1.75rem] min-w-0";

/** The menu items that change no Scene. */
const READ_ONLY_MENU_ITEMS = ["open-actor", "select-row", "select-actor", "frame-actor", "copy-actors"];

const ActorRowActions = memo(function ActorRowActions({
  actorId,
  label,
  muted,
  locked,
  touchSizing,
  actionSize,
  actions,
}: {
  actorId: string;
  label: string;
  muted: boolean;
  locked: boolean;
  touchSizing: boolean;
  actionSize: RowActionSize;
  actions: OutlinerRowActions;
}) {
  const readOnly = useEditorReadOnly();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuItems = useRowMenuItems(menuOpen, actions, () => actions.actorMenuItems(actorId));
  return (
    <>
      <IconActionButton
        edits
        label={`Toggle visibility of ${label}`}
        size={actionSize}
        variant="ghost"
        onClick={() => actions.toggleFlag(actorId, "visible")}
        data-testid={`outliner-visibility-${actorId}`}
        aria-pressed={!muted}
        className={cn("outliner-flag", rowActionWidth(touchSizing), QUIET_ROW_ACTION)}
        data-active={muted}
      >
        {muted ? <EyeOffIcon /> : <EyeIcon />}
      </IconActionButton>
      <Toggle
        aria-label={`${locked ? "Unlock" : "Lock"} ${label}`}
        title={`${locked ? "Unlock" : "Lock"} ${label}`}
        size={touchSizing ? "touch" : "sm"}
        disabled={readOnly}
        onPressedChange={() => actions.toggleFlag(actorId, "locked")}
        data-testid={`outliner-lock-${actorId}`}
        pressed={locked}
        className={cn("outliner-flag px-0", rowActionWidth(touchSizing), QUIET_ROW_ACTION)}
        data-active={locked}
      >
        {locked ? <LockIcon /> : <UnlockIcon />}
      </Toggle>
      <NestedMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
        items={menuItems}
        trigger={
          <Button
            type="button"
            variant="ghost"
            size={actionSize}
            aria-label={`Actor menu for ${label}`}
            className={cn(rowActionWidth(touchSizing), QUIET_ROW_ACTION)}
            data-testid={`outliner-menu-${actorId}`}
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />
    </>
  );
});

/** The menu control of a folder row; its items are built when it opens. */
const FolderRowActions = memo(function FolderRowActions({
  rowId,
  folderId,
  label,
  actionSize,
  actions,
}: {
  rowId: string;
  folderId: string;
  label: string;
  actionSize: RowActionSize;
  actions: OutlinerRowActions;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuItems = useRowMenuItems(menuOpen, actions, () => actions.folderMenuItems(folderId));
  return (
    <NestedMenu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      items={menuItems}
      trigger={
        <Button
          type="button"
          variant="ghost"
          size={actionSize}
          aria-label={`Folder menu for ${label}`}
          className={QUIET_ROW_ACTION}
          data-testid={`outliner-menu-${rowId}`}
        >
          <MoreHorizontalIcon />
        </Button>
      }
    />
  );
});

/** The same menu at the pointer, from a right-click or a hold on the row. */
function RowContextMenu({ row, menu, onClose, actions }: {
  row: OutlinerMenuRow;
  menu: ContextMenuState | null;
  onClose: () => void;
  actions: OutlinerRowActions;
}) {
  const items = useRowMenuItems(menu !== null, actions, () => rowMenuItems(actions, row));
  return <ContextMenuOverlay menu={menu && { ...menu, items }} onClose={onClose} />;
}

function rowMenuItems(actions: OutlinerRowHandlers, { rowId, previous }: OutlinerMenuRow): NestedMenuItem[] {
  const target = outlinerRowTarget(rowId);
  if (!target) return [];
  return target.kind === "folder" ? actions.folderMenuItems(target.id, previous) : actions.actorMenuItems(target.id, previous);
}

const MemoPlaceActorsDialog = memo(PlaceActorsDialog);

/**
 * Place Actors with its own thumbnail subscription: each captured thumbnail
 * re-renders this host, not the Outliner, and the dialog sees the versions
 * only while it is open (it loads thumbnails only then).
 */
function PlaceActorsDialogHost(
  props: Omit<ComponentProps<typeof PlaceActorsDialog>, "thumbnailVersions">,
) {
  const thumbnailVersions = useThumbnailVersions();
  return (
    <MemoPlaceActorsDialog
      {...props}
      thumbnailVersions={props.open ? thumbnailVersions : undefined}
    />
  );
}

/**
 * The Scene the Outliner rows are built from: kept while an edit leaves the
 * rows as they are (`sameOutlinerStructure`), so a Details scrub or gizmo
 * drag reuses every row and the tree element.
 */
function useOutlinerStructure(scene: SerializedScene | null): SerializedScene | null {
  const structure = useRef(scene);
  const current = structure.current;
  if (current !== scene && !(current && scene && sameOutlinerStructure(current, scene))) {
    structure.current = scene;
  }
  return structure.current;
}

export function SceneOutlinerPanel(props: IDockviewPanelProps) {
  const { documentId } = useDocumentWorkspace();
  const simulationDocumentId = usePlaySimulationDocumentId();
  const store = useSimulationInspectionStore();
  return store && simulationDocumentId === documentId
    ? <SimulationOutliner store={store} panel={props} />
    : <AuthoringSceneOutlinerPanel {...props} />;
}

function AuthoringSceneOutlinerPanel(_props: IDockviewPanelProps) {
  void _props;
  const readOnly = useEditorReadOnly();
  const touchSizing = usePhoneTouchSizing();
  const actionSize = touchSizing ? "touch-icon" : "icon-sm";
  const { documentId } = useDocumentWorkspace();
  const {
    applySceneChange,
    openDocument,
    loadAssetThumbnail,
  } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const {
    selectedActorIds,
    selectActor,
    setSelectedActorIds,
    frameActor,
    viewportDropApi,
  } = useSceneEditing();
  const keybinds = useKeybindings();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [placeOpen, setPlaceOpen] = useState(false);
  const [placeAnchor, setPlaceAnchor] = useState<{ x: number; y: number } | null>(null);
  /** The container a Scene Layer's entries go into: the one selected as Place Actors opened, so it can take several. */
  const [placeContainerId, setPlaceContainerId] = useState<string | null>(null);
  const addActorButtonRef = useRef<HTMLButtonElement>(null);
  const outlinerRef = useRef<HTMLDivElement>(null);
  const [renameFolderId, setRenameFolderId] = useState<string | null>(null);
  const [renamingRowId, setRenamingRowId] = useState<string | null>(null);
  const [deleteFolderId, setDeleteFolderId] = useState<string | null>(null);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);

  const doc = useOpenDocument(documentId);
  const scene = isSceneWorkspaceKind(doc?.ref.kind)
    ? (doc.content as SerializedScene)
    : null;
  const overlay = doc?.ref.kind === "scene-layer";
  const hasScene = scene !== null;
  // Row handlers run after render and read the Scene then, so they keep their
  // identity across Scene edits and the tree element survives them.
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const structureScene = useOutlinerStructure(scene);
  // Timeline mode: the clip the Timeline window shows, which rows can join.
  const sceneTools = useOptionalSceneTools();
  const timelineTarget = sceneTools?.timelineDropTarget ?? null;
  const timelineClip = timelineTarget
    ? scene?.timelineClips?.find((clip) => clip.id === sceneTools?.timelineClipId) ?? null
    : null;
  const timelineActorIds = useMemo(
    () => new Set(timelineClip?.objects.map((object) => object.actorId) ?? []),
    [timelineClip],
  );

  const findActorById = useCallback(
    (id: string): SerializedActor | undefined =>
      sceneRef.current?.actors.find((actor) => actor.id === id),
    [],
  );
  const selectedActorIdSet = useMemo(
    () => new Set(selectedActorIds),
    [selectedActorIds],
  );
  // Registry entries can change without replacing the registry instance.
  const classAssetById = useMemo(() => {
    void registryEpoch;
    const assets = new Map<string, IndexedAsset>();
    for (const asset of assetRegistry?.list() ?? []) {
      if (!isClassAssetType(asset.header.type)) continue;
      const classId = classIdFromClassAsset(asset);
      if (!assets.has(classId)) assets.set(classId, asset);
    }
    return assets;
  }, [assetRegistry, registryEpoch]);

  const parentOf = useMemo(() => {
    void registryEpoch;
    return classParentLookup(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);

  // What actor labels name: a Class or Prefab, or the asset an actor was made from. A rename of one relabels rows.
  const labelNames = useMemo<ActorLabelNames>(() => {
    void registryEpoch;
    return {
      classAssetName: (classId) => classAssetById.get(classId)?.header.name,
      assetName: (guid) => assetRegistry?.getByGuid?.(guid)?.header.name,
    };
  }, [assetRegistry, classAssetById, registryEpoch]);

  const nodes = useMemo(
    () =>
      structureScene ? flattenOutliner(structureScene, { collapsed, search, parentOf, names: labelNames }) : [],
    [collapsed, labelNames, parentOf, structureScene, search],
  );
  const lockedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const actor of structureScene?.actors ?? []) {
      if (actor.locked) ids.add(actor.id);
    }
    return ids;
  }, [structureScene]);

  const mutate = useCallback(
    (next: SerializedScene) => {
      void applySceneChange(documentId, next);
    },
    [applySceneChange, documentId],
  );

  const addToTimelineClip = useCallback((ids: readonly string[]) => {
    const currentScene = sceneRef.current;
    if (!currentScene || !timelineClip) return;
    const next = addTimelineObjects(timelineClip, ids, () => crypto.randomUUID());
    if (next !== timelineClip) mutate(withTimelineClip(currentScene, next));
  }, [mutate, timelineClip]);

  // Copy, Paste, Duplicate and Delete, shared with the viewport; their keys act with focus in the Outliner.
  const {
    copyActors,
    pasteActors,
    canPaste,
    duplicateActors,
    deleteActor,
    deleteDialog,
  } = useSceneActorCommands({
    focusWithinRef: outlinerRef,
    onDeleteWithoutActors: () => {
      if (selectedFolderIds.length === 1) setDeleteFolderId(selectedFolderIds[0]!);
    },
  });

  const selectedRowIds = useMemo(
    () => [
      ...selectedFolderIds.map((id) => folderRowId(id)),
      ...selectedActorIds.map((id) => actorRowId(id)),
    ],
    [selectedActorIds, selectedFolderIds],
  );
  const selectedRowId = selectedRowIds[0] ?? null;

  const rangeAnchor = useRangeAnchor();
  const setSelectedRowId = useCallback(
    (rowId: string | null, options?: TreeSelectOptions) => {
      if (!rowId) {
        setSelectedFolderIds([]);
        selectActor(null);
        return;
      }
      const next = applyOutlinerRowSelect(
        rowId,
        options,
        nodes.map((node) => node.id),
        selectedRowIds,
        rangeAnchor(selectedRowIds, rowId, options?.range),
      );
      setSelectedFolderIds(next.folderIds);
      if (next.actorIds.length === 0) {
        selectActor(null);
        return;
      }
      if (options?.range || options?.additive || next.actorIds.length > 1) {
        setSelectedActorIds(next.actorIds);
        return;
      }
      selectActor(next.actorIds[0] ?? null);
    },
    [nodes, rangeAnchor, selectActor, selectedRowIds, setSelectedActorIds],
  );

  // The Place Actors list covers every placeable asset and Class graph, so it
  // is built only while the dialog is open; closed, it keeps the last list so
  // the dialog fades out intact, and the next open rebuilds it.
  const { items: openProjectItems, graphForPath } = useProjectPlaceActors({
    enabled: placeOpen,
    overlay,
  });
  const projectItems = useRetainedValue(openProjectItems, NO_PLACE_ACTOR_ITEMS);
  const placeItems = usePlaceActorItems({ documentId, scene, overlay, graphForPath });
  // A newly selected actor inside a collapsed parent or folder (one just placed into a container, or picked in the
  // viewport) opens its way down, so the selection shows. A just-placed actor joins the scene after its selection,
  // so ids not found yet wait for the next structure change.
  const pendingRevealRef = useRef<readonly string[]>([]);
  useEffect(() => {
    pendingRevealRef.current = selectedActorIds;
  }, [selectedActorIds]);
  useEffect(() => {
    const current = structureScene;
    if (!current || pendingRevealRef.current.length === 0) return;
    const actorsById = new Map(current.actors.map((actor) => [actor.id, actor]));
    const foldersById = new Map(current.folders.map((folder) => [folder.id, folder]));
    const found = pendingRevealRef.current.filter((id) => actorsById.has(id));
    pendingRevealRef.current = pendingRevealRef.current.filter((id) => !actorsById.has(id));
    const hidden = new Set<string>();
    for (const id of found) {
      const seen = new Set<string>();
      let actor = actorsById.get(id);
      while (actor && !seen.has(actor.id)) {
        seen.add(actor.id);
        const parentId = actor.parentId;
        if (!parentId) {
          let folderId = actor.folderId;
          while (folderId && !hidden.has(folderRowId(folderId))) {
            hidden.add(folderRowId(folderId));
            folderId = foldersById.get(folderId)?.parentFolderId ?? null;
          }
          break;
        }
        hidden.add(actorRowId(parentId));
        actor = actorsById.get(parentId);
      }
    }
    setCollapsed((collapsedRows) =>
      [...hidden].some((rowId) => collapsedRows.has(rowId))
        ? new Set([...collapsedRows].filter((rowId) => !hidden.has(rowId)))
        : collapsedRows,
    );
  }, [selectedActorIds, structureScene]);

  /** Place Actors pops up under the Add Actor button, from a click or its shortcut. */
  const openPlaceActors = useCallback(() => {
    const button = addActorButtonRef.current;
    setPlaceAnchor(button && button.getClientRects().length > 0 ? anchorBelow(button) : null);
    // In a Scene Layer, a pick goes into the one selected container.
    const actors = overlay ? sceneRef.current?.actors : undefined;
    setPlaceContainerId(actors ? selectedPlaceContainer(actors, selectedActorIds)?.id ?? null : null);
    setPlaceOpen(true);
  }, [overlay, selectedActorIds]);
  const placeContainer = placeContainerId ? scene?.actors.find((actor) => actor.id === placeContainerId) ?? null : null;
  // The dialog keeps focus until its exit animation ends, outside the
  // outliner's focus gate, so an immediate Delete would be ignored.
  const focusTree = useCallback(
    () => outlinerRef.current?.querySelector<HTMLElement>('[role="tree"]')?.focus({ preventScroll: true }),
    [],
  );
  const addActor = useCallback(
    (item: PlaceActorItem, { keepOpen }: { keepOpen: boolean }) => {
      const placement = viewportDropApi?.placementAtViewCenter() ??
        { position: FALLBACK_PLACE_POSITION, normal: null };
      placeItems([item], [placement.position], () => {
        if (keepOpen) return;
        setPlaceOpen(false);
        focusTree();
      }, placement.normal, { containerId: placeContainerId });
    },
    [focusTree, placeContainerId, placeItems, viewportDropApi],
  );
  const canDropActor = useCallback(
    (clientX: number, clientY: number) => viewportDropApi?.containsClientPoint(clientX, clientY) ?? false,
    [viewportDropApi],
  );
  const dropActor = useCallback(
    (item: PlaceActorItem, clientX: number, clientY: number, { keepOpen }: { keepOpen: boolean }) => {
      if (!keepOpen) setPlaceOpen(false);
      const placement = viewportDropApi?.placementAtClient(clientX, clientY);
      if (placement) placeItems([item], [placement.position], keepOpen ? undefined : focusTree, placement.normal);
    },
    [focusTree, placeItems, viewportDropApi],
  );
  const placeTarget = useMemo(
    () => placeContainer ? {
      name: placeContainer.name,
      visual: resolveActorTypeVisual({ classId: placeContainer.classId, components: placeContainer.components }),
      onClear: () => setPlaceContainerId(null),
    } : null,
    [placeContainer],
  );

  const toggleFlag = useCallback(
    (actorId: string, flag: "visible" | "locked") => {
      const currentScene = sceneRef.current;
      if (!currentScene) return;
      const current = currentScene.actors.find((actor) => actor.id === actorId);
      if (!current) return;
      const nextValue = !current[flag];
      // A Scene Layer actor's eye switches its Visibility between Visible and Collapsed (Hidden shows as hidden too).
      const layerVisibility = flag === "visible" && currentScene.overlayEditor;
      const shown = !overlayVisibilityDrawn(overlayActorVisibility(current));
      mutate({
        ...currentScene,
        actors: currentScene.actors.map((actor) => actor.id !== actorId ? actor
          : layerVisibility ? withOverlayActorVisibility(actor, shown ? "visible" : "collapsed") : { ...actor, [flag]: nextValue }),
      });
      if (flag === "locked") {
        setSelectedActorIds(
          selectionAfterLockChange(selectedActorIds, actorId, nextValue),
        );
      }
    },
    [mutate, selectedActorIds, setSelectedActorIds],
  );

  const addFolder = useCallback(() => {
    const currentScene = sceneRef.current;
    if (!currentScene) return;
    const id = nextFolderId(currentScene);
    const selected = outlinerRowTarget(selectedRowId);
    // Creating from a selected folder nests inside it, like Content Browser.
    const parentFolderId = selected?.kind === "folder" ? selected.id : null;
    const taken = new Set(currentScene.folders.map((folder) => folder.name));
    let name = "New Folder";
    let suffix = 2;
    while (taken.has(name)) {
      name = `New Folder ${suffix}`;
      suffix += 1;
    }
    mutate({
      ...currentScene,
      folders: [...currentScene.folders, { id, name, parentFolderId }],
    });
    setSelectedRowId(folderRowId(id));
  }, [mutate, selectedRowId, setSelectedRowId]);

  const renameFolder = useCallback(
    (folderId: string, name: string) => {
      const scene = sceneRef.current;
      if (!scene) return;
      const trimmed = name.trim();
      if (!trimmed) return;
      mutate({
        ...scene,
        folders: scene.folders.map((folder) =>
          folder.id === folderId ? { ...folder, name: trimmed } : folder,
        ),
      });
    },
    [mutate],
  );

  const finishRowRename = useCallback(
    (rowId: string, name: string | null) => {
      setRenamingRowId(null);
      const target = outlinerRowTarget(rowId);
      const scene = sceneRef.current;
      if (!scene || name === null || !target) return;
      if (target.kind === "folder") {
        renameFolder(target.id, name);
        return;
      }
      mutate({
        ...scene,
        actors: scene.actors.map((actor) =>
          actor.id === target.id ? { ...actor, name } : actor,
        ),
      });
    },
    [mutate, renameFolder],
  );

  /** Keep each choice in one scene mutation so undo restores the whole operation. */
  const removeFolder = useCallback(
    (folderId: string, deleteContents: boolean) => {
      const currentScene = sceneRef.current;
      if (!currentScene) return;
      const folder = currentScene.folders.find((entry) => entry.id === folderId);
      if (!folder) return;
      const promoteTo = folder.parentFolderId;
      const doomedFolders = new Set(
        (deleteContents ? folderSubtree(currentScene, folderId) : [folder]).map(
          (entry) => entry.id,
        ),
      );
      const doomedRoots: string[] = [];
      if (deleteContents) {
        // Attachment children appear beneath their parent actor, even when
        // their own folderId is unset or names a different folder, so only
        // the actors listed in a folder themselves decide.
        const present = new Set(currentScene.actors.map((actor) => actor.id));
        for (const actor of currentScene.actors) {
          if (actor.parentId !== null && present.has(actor.parentId)) continue;
          if (actor.folderId === null || !doomedFolders.has(actor.folderId))
            continue;
          doomedRoots.push(actor.id);
        }
      }
      const doomedActors = new Set(actorSubtrees(currentScene, doomedRoots).map((actor) => actor.id));
      mutate({
        ...currentScene,
        folders: currentScene.folders
          .filter((entry) => !doomedFolders.has(entry.id))
          .map((entry) =>
            entry.parentFolderId === folderId
              ? { ...entry, parentFolderId: promoteTo }
              : entry,
          ),
        actors: withoutSceneActors(currentScene, doomedActors).actors
          .map((actor) =>
            actor.folderId === folderId
              ? { ...actor, folderId: promoteTo }
              : actor,
          ),
      });
      setDeleteFolderId(null);
      setSelectedRowId(null);
    },
    [mutate, setSelectedRowId],
  );

  /**
   * Drop on a folder groups; drop on an actor attaches; drop on empty space
   * clears both. Before/after a row inserts as a sibling of that row instead.
   * A selected drag moves collapsed roots only so parent+child picks cannot
   * double-move or duplicate rows.
   */
  const reparentRow = useCallback(
    (
      dragRowId: string,
      targetRowId: string | null,
      placement?: TreeDropPlacement,
    ) => {
      const scene = sceneRef.current;
      if (!scene) return;
      const moves = outlinerTreeDropMoves({
        dragRowId,
        targetRowId,
        selectedRowIds,
        scene,
        placement,
      });
      if (moves.length === 0) return;
      mutate(applyOutlinerDropMoves(scene, moves));
    },
    [mutate, selectedRowIds],
  );

  const dropActorRow = useCallback(
    (rowId: string, clientX: number, clientY: number) => {
      const scene = sceneRef.current;
      if (!scene) return;
      const target = outlinerRowTarget(rowId);
      if (target?.kind !== "actor") return;
      if (timelineTarget?.containsClientPoint(clientX, clientY)) {
        timelineTarget.addActors(selectedActorIdSet.has(target.id) ? selectedActorIds : [target.id]);
        return;
      }
      if (!viewportDropApi?.containsClientPoint(clientX, clientY)) return;
      const source = scene.actors.find((actor) => actor.id === target.id);
      if (!source) return;
      const placement = viewportDropApi.placementAtClient(clientX, clientY);
      if (!placement) return;
      const copy = duplicateSceneActor(scene, source, {
        position: droppedCopyPosition(scene, source, placement.position),
        parentId: null,
      });
      const mergeKey = placementMergeKey(copy.id);
      const stack = getAppSettingsSnapshot().settings.viewportStackNewActors2D;
      void applySceneChange(documentId, addNewSceneActors(scene, [copy], { copies: true, stack }), { mergeKey });
      if (placement.normal) {
        viewportDropApi.restOnSurface([{ actorId: copy.id, point: placement.position, normal: placement.normal }], mergeKey);
      }
      selectActor(copy.id);
    },
    [applySceneChange, documentId, timelineTarget, selectActor, selectedActorIdSet, selectedActorIds, viewportDropApi],
  );

  const moveActorDropHint = useCallback(
    (rowId: string, clientX: number, clientY: number) => {
      const target = outlinerRowTarget(rowId);
      if (target?.kind !== "actor") {
        setDropHint({ clientX, clientY, allowed: false });
        return;
      }
      if (timelineTarget?.containsClientPoint(clientX, clientY)) {
        setDropHint({ clientX, clientY, allowed: true, label: `Add to ${timelineTarget.clipName()}` });
        return;
      }
      const actor = sceneRef.current?.actors.find((actor) => actor.id === target.id);
      const name = actor?.name ?? "Actor";
      setDropHint({
        clientX,
        clientY,
        allowed: Boolean(
          actor && viewportDropApi?.containsClientPoint(clientX, clientY),
        ),
        label: name,
      });
    },
    [timelineTarget, viewportDropApi],
  );

  // Extension entries read the rows the menu was opened on when they run.
  const extensionActorIdsRef = useRef<string[]>([]);
  const extensionFolderIdRef = useRef<string | null>(null);
  const scenePath = doc?.ref.path ?? null;
  const actorExtensionItems = useExtensionMenuItems("outliner.actor", useCallback(() => ({
    scene: scenePath,
    actors: extensionActorIdsRef.current.flatMap((id) => {
      const actor = findActorById(id);
      return actor ? [{ id, name: actor.name, classId: actor.classId }] : [];
    }),
  }), [findActorById, scenePath]));
  const folderExtensionItems = useExtensionMenuItems("outliner.folder", useCallback(() => {
    const folder = sceneRef.current?.folders.find((entry) => entry.id === extensionFolderIdRef.current);
    return { scene: scenePath, folder: folder ? { id: folder.id, name: folder.name } : null };
  }, [scenePath]));

  /** Wrap With: one change that puts the actors in a new container, which is selected. */
  const wrapActors = useCallback((ids: readonly string[], classId: string) => {
    const currentScene = sceneRef.current;
    if (!currentScene) return;
    const containerId = newGuid();
    const next = wrapSceneActors(currentScene, ids, classId, containerId);
    if (!next) return;
    mutate(next);
    setSelectedActorIds([containerId]);
  }, [mutate, setSelectedActorIds]);
  /** Replace With: one change that swaps the actor's container component in place. */
  const replaceContainer = useCallback((actorId: string, classId: string) => {
    const currentScene = sceneRef.current;
    const next = currentScene ? replaceSceneContainer(currentScene, actorId, classId) : undefined;
    if (next) mutate(next);
  }, [mutate]);

  /**
   * Select / Deselect in the menu of a right-click or a hold, like the Class
   * tree and the Assets window: Select adds the row to the selection the
   * gesture replaced (touch has no modifier keys), Deselect takes it out of a group.
   */
  const selectMenuItems = useCallback(
    (rowId: string, testId: string, previous: readonly string[]): NestedMenuItem[] => {
      if (previous.length === 0 && !(selectedRowIds.length > 1 && selectedRowIds.includes(rowId))) return [];
      return [{
        id: "select-row",
        label: previous.length > 0 ? "Select" : "Deselect",
        icon: <TablerClickIcon />,
        testId,
        onSelect: () => {
          if (previous.length === 0) {
            setSelectedRowId(rowId, { additive: true });
            return;
          }
          const next = applyOutlinerRowSelect(rowId, { additive: true }, [], previous);
          setSelectedFolderIds(next.folderIds);
          setSelectedActorIds(next.actorIds);
        },
      }];
    },
    [selectedRowIds, setSelectedActorIds, setSelectedRowId],
  );

  const actorMenuItems = useCallback((actorId: string, previous?: readonly string[]): NestedMenuItem[] => {
    extensionActorIdsRef.current = selectedActorIdSet.has(actorId) ? [...selectedActorIds] : [actorId];
    const currentScene = sceneRef.current;
    // Wrap With and Replace With are Scene Layer hierarchy actions (UMG's designer).
    const wrapIds = selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId];
    const hierarchyItems: NestedMenuItem[] = overlay && currentScene ? [
      wrapWithMenuItem(`outliner-${actorId}`, wrapActorsRefusal(currentScene, wrapIds)?.reason ?? null, (classId) => wrapActors(wrapIds, classId)),
    ] : [];
    const replaceTarget = overlay && currentScene ? sceneReplaceTarget(currentScene, actorId) : undefined;
    if (replaceTarget) {
      hierarchyItems.push(replaceWithMenuItem(`outliner-${actorId}`, replaceTarget.component.classId, replaceTarget.refusal?.reason ?? null,
        (classId) => replaceContainer(actorId, classId)));
    }
    const actor = findActorById(actorId);
    const classAsset = actor ? classAssetById.get(actor.classId) : undefined;
    const items: NestedMenuItem[] = [];
    if (classAsset) {
      items.push({
        id: "open-actor",
        label: "Open Actor",
        icon: <SquareArrowOutUpRightIcon />,
        testId: `outliner-open-actor-${actorId}`,
        onSelect: () => {
          void openDocument({
            kind: "graph",
            path: classAsset.path,
            label: classAsset.header.name,
          });
        },
      });
    }
    items.push(
      ...(previous ? selectMenuItems(actorRowId(actorId), `outliner-select-${actorId}`, previous) : [{
        id: "select-actor",
        label: selectedActorIdSet.has(actorId) ? "Deselect" : "Select",
        icon: <TablerClickIcon />,
        testId: `outliner-select-${actorId}`,
        onSelect: () => selectActor(actorId, true),
      }]),
      {
        id: "frame-actor",
        label: "Frame Selection",
        icon: <FocusIcon />,
        shortcut: keybinds.get("viewport.frameSelection")?.[0],
        testId: `outliner-frame-${actorId}`,
        onSelect: () => frameActor(...(selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId])),
      },
      ...(timelineClip ? [{
        id: "add-to-timeline-clip",
        label: "Add to Timeline Clip",
        icon: <TablerMovieIcon />,
        testId: `outliner-add-to-timeline-${actorId}`,
        disabled: (selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId]).every((id) => timelineActorIds.has(id)),
        onSelect: () => addToTimelineClip(selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId]),
      }] : []),
      {
        id: "copy-actors",
        label: "Copy",
        icon: <CopyIcon />,
        shortcut: keybinds.get("edit.copy")?.[0],
        onSelect: () => copyActors(selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId]),
      },
      {
        id: "paste-actors",
        label: "Paste",
        icon: <ClipboardPasteIcon />,
        shortcut: keybinds.get("edit.paste")?.[0],
        disabled: !canPaste,
        onSelect: () => { void pasteActors(); },
      },
      {
        id: "duplicate-actor",
        label: "Duplicate",
        icon: <CopyPlusIcon />,
        shortcut: keybinds.get("edit.duplicate")?.[0],
        testId: `outliner-duplicate-${actorId}`,
        // Like Copy: the whole selection when this row is in it, otherwise just this row.
        onSelect: () => duplicateActors(selectedActorIdSet.has(actorId) ? selectedActorIds : [actorId]),
      },
      ...hierarchyItems,
      {
        id: "rename-actor",
        label: "Rename",
        icon: <PencilIcon />,
        shortcut: keybinds.get("edit.rename")?.[0],
        testId: `outliner-rename-${actorId}`,
        onSelect: () => {
          primeSoftKeyboard();
          setRenamingRowId(actorRowId(actorId));
        },
      },
      { type: "separator", id: "delete-separator" },
      {
        id: "delete-actor",
        label: "Delete",
        icon: <Trash2Icon />,
        variant: "destructive",
        shortcut: keybinds.get("edit.delete")?.[0],
        testId: `outliner-delete-${actorId}`,
        onSelect: () => deleteActor(actorId),
      },
    );
    return [...(readOnly ? readOnlyMenuItems(items, READ_ONLY_MENU_ITEMS) : items), ...actorExtensionItems];
  }, [
    findActorById,
    actorExtensionItems,
    addToTimelineClip,
    canPaste,
    copyActors,
    pasteActors,
    readOnly,
    classAssetById,
    duplicateActors,
    frameActor,
    keybinds,
    openDocument,
    overlay,
    deleteActor,
    replaceContainer,
    selectActor,
    selectMenuItems,
    selectedActorIdSet,
    selectedActorIds,
    timelineActorIds,
    timelineClip,
    wrapActors,
  ]);

  const folderMenuItems = useCallback(
    (folderId: string, previous?: readonly string[]): NestedMenuItem[] => {
      extensionFolderIdRef.current = folderId;
      const items: NestedMenuItem[] = [
      ...(previous ? selectMenuItems(folderRowId(folderId), `outliner-select-folder-${folderId}`, previous) : []),
      {
        id: "rename-folder",
        label: "Rename",
        icon: <PencilIcon />,
        shortcut: keybinds.get("edit.rename")?.[0],
        testId: `outliner-rename-folder-${folderId}`,
        onSelect: () => setRenameFolderId(folderId),
      },
      { type: "separator", id: "delete-separator" },
      {
        id: "delete-folder",
        label: "Delete",
        icon: <Trash2Icon />,
        variant: "destructive",
        shortcut: keybinds.get("edit.delete")?.[0],
        testId: `outliner-delete-folder-${folderId}`,
        onSelect: () => setDeleteFolderId(folderId),
      },
      ];
      return [...(readOnly ? readOnlyMenuItems(items, READ_ONLY_MENU_ITEMS) : items), ...folderExtensionItems];
    },
    [folderExtensionItems, keybinds, readOnly, selectMenuItems],
  );

  const searchRef = useRef<HTMLInputElement>(null);
  const outlinerKeys = { enabled: Boolean(scene), focusWithinRef: outlinerRef };
  useKeybindCommand("edit.find", () => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, outlinerKeys);
  // The rows as listed: what a search or a collapsed parent hides stays unselected.
  useKeybindCommand("edit.selectAll", () => {
    const actorIds = nodes.flatMap((node) => {
      const target = outlinerRowTarget(node.id);
      return target?.kind === "actor" ? [target.id] : [];
    });
    if (actorIds.length === 0) return;
    setSelectedFolderIds([]);
    setSelectedActorIds(actorIds);
  }, outlinerKeys);
  const outlinerEdits = { ...outlinerKeys, edits: true };
  useKeybindCommand("edit.newFolder", addFolder, outlinerEdits);
  useKeybindCommand("scene.placeActor", openPlaceActors, outlinerEdits);
  useKeybindCommand(
    "edit.rename",
    () => {
      if (selectedActorIds.length === 1 && selectedFolderIds.length === 0)
        setRenamingRowId(actorRowId(selectedActorIds[0]!));
      else if (selectedActorIds.length === 0 && selectedFolderIds.length === 1)
        setRenameFolderId(selectedFolderIds[0]!);
    },
    outlinerEdits,
  );

  const deletingFolder = deleteFolderId
    ? scene?.folders.find((folder) => folder.id === deleteFolderId)
    : undefined;

  const renamingFolder: SerializedOutlinerFolder | undefined = renameFolderId
    ? scene?.folders.find((folder) => folder.id === renameFolderId)
    : undefined;

  // Row controls are rebuilt with the rows, not with the selection: they call
  // the latest handlers through `rowActions`, so a click re-renders the tree
  // without recreating every row's controls or its menu.
  const latestRowHandlers = useRef<OutlinerRowHandlers>({
    toggleFlag,
    actorMenuItems,
    folderMenuItems,
  });
  const menuRevision = useRef(0);
  const menuListeners = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    latestRowHandlers.current = { toggleFlag, actorMenuItems, folderMenuItems };
  });
  // The menu builders close over the scene, selection, clipboard and registry
  // views; when any changes they are new callbacks. An open menu's items were
  // built from the old ones, so tell its row to rebuild them before anything
  // can be clicked: Duplicate or Delete then edits the current Scene.
  useLayoutEffect(() => {
    menuRevision.current += 1;
    for (const listener of [...menuListeners.current]) listener();
  }, [actorMenuItems, folderMenuItems]);
  const rowActions = useMemo<OutlinerRowActions>(
    () => ({
      toggleFlag: (actorId, flag) => latestRowHandlers.current.toggleFlag(actorId, flag),
      actorMenuItems: (actorId, previous) => latestRowHandlers.current.actorMenuItems(actorId, previous),
      folderMenuItems: (folderId, previous) => latestRowHandlers.current.folderMenuItems(folderId, previous),
      subscribe: (listener) => {
        menuListeners.current.add(listener);
        return () => {
          menuListeners.current.delete(listener);
        };
      },
      getRevision: () => menuRevision.current,
    }),
    [],
  );
  const { menu: rowMenu, closeMenu: closeRowMenu, openMenuAt } = useContextMenu({ items: [] });
  const [menuRow, setMenuRow] = useState(NO_MENU_ROW);
  const openRowMenu = useCallback((rowId: string, clientX: number, clientY: number) => {
    // On an unselected row the selection moves to it; on a selected one the menu keeps the group.
    const inGroup = selectedRowIds.includes(rowId);
    const row = { rowId, previous: inGroup ? [] : selectedRowIds };
    if (!inGroup) setSelectedRowId(rowId);
    setMenuRow(row);
    openMenuAt(clientX, clientY, rowMenuItems(rowActions, row));
  }, [openMenuAt, rowActions, selectedRowIds, setSelectedRowId]);
  const treeNodes = useMemo(
    () =>
      nodes.map((node): TreeViewNode => {
        const target = outlinerRowTarget(node.id);
        if (target?.kind === "folder") {
          return {
            ...node,
            trailing: (
              <FolderRowActions
                rowId={node.id}
                folderId={target.id}
                label={node.label}
                actionSize={actionSize}
                actions={rowActions}
              />
            ),
          };
        }
        const actorId = target?.id ?? node.id;
        // An icon, so the actor's name keeps the row's width; the clip's name is its label. It sits with
        // the row's actions, which never shrink, so it stays full size in a narrow Outliner.
        const timelineBadge = timelineClip && timelineActorIds.has(actorId) ? (
          <span
            role="img"
            aria-label={`In ${timelineClip.name}`}
            title={`In ${timelineClip.name}`}
            className="flex shrink-0 items-center text-muted-foreground"
            data-testid={`outliner-timeline-badge-${actorId}`}
          >
            <DiamondIcon className="size-3 shrink-0" aria-hidden="true" />
          </span>
        ) : null;
        return {
          ...node,
          trailing: (
            <>
              {timelineBadge}
              <ActorRowActions
                actorId={actorId}
                label={node.label}
                muted={node.muted === true}
                locked={lockedIds.has(actorId)}
                touchSizing={touchSizing}
                actionSize={actionSize}
                actions={rowActions}
              />
            </>
          ),
        };
      }),
    [actionSize, lockedIds, nodes, touchSizing, rowActions, timelineActorIds, timelineClip],
  );

  // Other documents' edits re-render this panel through the document
  // context; an unchanged outline (`useOutlinerStructure`), selection and
  // registry reuse every row.
  const tree = useMemo(
    () => (
      <TreeView
        aria-label="Actors"
        touchRows={touchSizing}
        nodes={treeNodes}
        selectedId={selectedRowId}
        selectedIds={selectedRowIds}
        onSelect={setSelectedRowId}
        onActivate={(id) => {
          const target = outlinerRowTarget(id);
          if (target?.kind === "actor") frameActor(target.id);
        }}
        renamingId={renamingRowId}
        onRenameRequest={setRenamingRowId}
        onRenameDone={finishRowRename}
        onToggleExpanded={(id) =>
          setCollapsed((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onReparent={reparentRow}
        onContextMenu={openRowMenu}
        // Dropped on a Timeline it adds tracks, on a graph a reference.
        onExternalDrop={readOnly ? undefined : dropActorRow}
        onExternalDragMove={moveActorDropHint}
        onExternalDragEnd={() => setDropHint(null)}
        emptyLabel={
          hasScene
            ? search.trim()
              ? "No Matching Actors"
              : "No Actors Yet"
            : "Open a Scene"
        }
        data-testid="outliner-tree"
      />
    ),
    [
      dropActorRow,
      finishRowRename,
      frameActor,
      moveActorDropHint,
      openRowMenu,
      readOnly,
      touchSizing,
      renamingRowId,
      reparentRow,
      hasScene,
      search,
      selectedRowId,
      selectedRowIds,
      setSelectedRowId,
      treeNodes,
    ],
  );

  return (
    <PanelFrame data-testid="scene-outliner-panel">
      <RowContextMenu row={menuRow} menu={rowMenu} onClose={closeRowMenu} actions={rowActions} />
      <div ref={outlinerRef} className="flex h-full min-h-0 flex-col">
        {/* In the touch layout a panel too narrow for a readable search beside the buttons puts them under it, 8px apart:
            each reaches 4px past its top and bottom. */}
        <div className="flex shrink-0 items-center gap-1 px-2 pt-0.5 pb-1.5 pointer-coarse:flex-wrap pointer-coarse:gap-y-2 pointer-coarse:[&>.editor-search-input]:min-w-[min(100%,7rem)]">
          <PanelHeaderSearch
            ref={searchRef}
            placeholder="Search actors"
            aria-label="Search actors"
            value={search}
            onChange={setSearch}
            data-testid="outliner-search"
          />
          <PanelHeaderAction
            edits
            label="New Folder"
            shortcut={keybinds.get("edit.newFolder")?.[0]}
            onClick={addFolder}
            disabled={!scene}
            data-testid="outliner-add-folder"
          >
            <FolderPlusIcon />
          </PanelHeaderAction>
          <PanelHeaderAction
            edits
            label="Add Actor"
            shortcut={keybinds.get("scene.placeActor")?.[0]}
            ref={addActorButtonRef}
            onClick={openPlaceActors}
            disabled={!scene}
            data-testid="outliner-add-actor"
          >
            <PlusIcon />
          </PanelHeaderAction>
        </div>
        <div className="min-h-0 flex-1">
          {tree}
        </div>
      </div>
      <PlaceActorsDialogHost
        open={placeOpen}
        onOpenChange={setPlaceOpen}
        anchor={placeAnchor}
        target={placeTarget}
        onPlace={addActor}
        onDrop={dropActor}
        canDropAt={canDropActor}
        projectItems={projectItems}
        overlay={overlay}
        loadThumbnail={loadAssetThumbnail}
      />
      <GraphDropHint hint={dropHint} testId="outliner-drop-hint" />
      {deleteDialog}
      {deletingFolder ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteFolderId(null);
          }}
        >
          <AlertDialogContent data-testid="outliner-delete-folder-dialog">
            <AlertDialogHeader>
              <AlertDialogMedia className="bg-destructive/10 text-destructive">
                <Trash2Icon />
              </AlertDialogMedia>
              <AlertDialogTitle>Delete Folder</AlertDialogTitle>
              <AlertDialogDescription>
                Delete {deletingFolder.name} only and move its contents up one
                level, or delete the folder and everything inside it? Either
                choice can be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
              <AlertDialogAction
                size="sm"
                variant="outline"
                onClick={() => removeFolder(deletingFolder.id, false)}
              >
                Folder Only
              </AlertDialogAction>
              <AlertDialogAction
                size="sm"
                variant="destructive"
                onClick={() => removeFolder(deletingFolder.id, true)}
              >
                Folder and Contents
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
      {renamingFolder ? (
        <NamePromptDialog
          open
          onOpenChange={(open) => {
            if (!open) setRenameFolderId(null);
          }}
          title="Rename Folder"
          label="Name"
          confirmLabel="Rename"
          data-testid="outliner-rename-folder-dialog"
          onSubmit={(name) => {
            renameFolder(renamingFolder.id, name);
            setRenameFolderId(null);
          }}
        />
      ) : null}
    </PanelFrame>
  );
}
