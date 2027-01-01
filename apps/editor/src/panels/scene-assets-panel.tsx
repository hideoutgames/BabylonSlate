import type { IDockviewPanelProps } from "dockview-react";
import type { SurfacePlacement } from "@haptic/render";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowUpDownIcon,
  FolderIcon,
  LayoutGridIcon,
  PlusIcon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import {
  documentKindForAssetType,
  isSceneWorkspaceKind,
  type SerializedScene,
} from "@haptic/core";
import {
  CatalogCard,
  CatalogCardGrid,
  ContextMenuOverlay,
  PanelFrame,
  SearchInput,
  TreeView,
  TypeVisualIcon,
  CatalogSectionHeading,
  WINDOWED_SLICE_OVERSCAN,
  doubleTapWindowMs,
  useContextMenu,
  type NestedMenuItem,
  type TreeSelectOptions,
  type TreeViewNode,
  PhosphorFunnelSimpleIcon,
  PhosphorListDashesIcon,
  TablerClickIcon,
  PhosphorPuzzlePieceIcon,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import { GraphDropHint, type GraphDropHintState } from "@haptic/graph-ui";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
  useThumbnailVersions,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { usePlaySimulationDocumentId } from "../context/play-context";
import { useOptionalProjectSearch } from "../context/project-search-context";
import { useSceneEditing } from "../context/scene-editing-context";
import { useGridTabStop } from "../lib/use-grid-tab-stop";
import type { AssetsPanelPreferences } from "../lib/editor-session-state";
import type { PlaceActorItem } from "../lib/place-actors";
import { pluginRootId } from "../lib/plugin-ui";
import {
  DEFAULT_SCENE_ASSET_KINDS,
  SCENE_ASSET_KIND_LABELS,
  changedSceneAssetKinds,
  draggedSceneAssetIds,
  filterSceneAssets,
  sceneAssetDropPositions,
  sceneAssetFilterKinds,
  sceneAssetFolders,
  sceneAssetItems,
  sceneAssetSections,
  selectSceneAsset,
  sortSceneAssets,
  type SceneAssetItem,
  type SceneAssetSelection,
  type SceneAssetSort,
} from "../lib/scene-assets";
import { selectedPlaceContainer } from "../lib/add-into-container";
import { folderPathLabel } from "../lib/content-browser-tree";
import { useDockPanelShown } from "../lib/use-dock-panel-shown";
import { useDragOutGestures } from "../lib/use-drag-out-gestures";
import { usePlaceActorItems } from "../lib/use-place-actor-items";
import { useProjectPlaceActors } from "../lib/use-project-place-actors";
import { useRetainedValue } from "../lib/use-retained-value";
import { useThumbnailUrls } from "../lib/use-thumbnail-urls";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";

/** Matches `CatalogCardGrid` (`minmax(4.5rem, 1fr)` + `gap-1.5` + `p-2`). */
const SCENE_ASSET_CARD_MIN_WIDTH_PX = 72;
const SCENE_ASSET_CARD_GAP_PX = 6;
const SCENE_ASSET_CARD_PAD_PX = 8;
/** `CatalogCard` picture height over its width, and the header height below it. */
const SCENE_ASSET_CARD_PICTURE_RATIO = 3 / 4;
const SCENE_ASSET_CARD_FOOTER_PX = 28;
/** Mount every card below this threshold without virtualization overhead. */
const SCENE_ASSET_VIRTUALIZE_THRESHOLD = 48;

/** A section heading's height (`CatalogSectionHeading`). */
const SCENE_ASSET_HEADING_PX = 20;

/** One row of the cards grid: a section heading spanning every column, or a row of cards. */
type CardGridRow =
  | { kind: "heading"; label: string }
  | { kind: "cards"; entries: SceneAssetItem[] };

type CardGridWindow = {
  rows: CardGridRow[];
  /** First mounted row. */
  firstRow: number;
  /** One past the last mounted row. */
  lastRow: number;
  columns: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
};

/**
 * The rows of the cards grid to mount for a scroll offset: headings and card rows, each a grid row, `gap` apart.
 * Null below the windowing threshold or before the body is measured: every card mounts then.
 */
function computeSceneAssetGridWindow(
  sections: ReadonlyArray<{ label: string | null; items: SceneAssetItem[] }>,
  itemCount: number,
  viewportWidth: number,
  viewportHeight: number,
  scrollTop: number,
): CardGridWindow | null {
  if (itemCount < SCENE_ASSET_VIRTUALIZE_THRESHOLD || viewportWidth <= 0 || viewportHeight <= 0) {
    return null;
  }
  const innerWidth = Math.max(0, viewportWidth - SCENE_ASSET_CARD_PAD_PX * 2);
  const columns = Math.max(
    1,
    Math.floor((innerWidth + SCENE_ASSET_CARD_GAP_PX) / (SCENE_ASSET_CARD_MIN_WIDTH_PX + SCENE_ASSET_CARD_GAP_PX)),
  );
  const cardWidth = Math.max(
    SCENE_ASSET_CARD_MIN_WIDTH_PX,
    (innerWidth - (columns - 1) * SCENE_ASSET_CARD_GAP_PX) / columns,
  );
  const cardRowHeight = Math.ceil(cardWidth * SCENE_ASSET_CARD_PICTURE_RATIO + SCENE_ASSET_CARD_FOOTER_PX);
  const rows: CardGridRow[] = [];
  for (const section of sections) {
    if (section.label !== null) rows.push({ kind: "heading", label: section.label });
    for (let index = 0; index < section.items.length; index += columns) {
      rows.push({ kind: "cards", entries: section.items.slice(index, index + columns) });
    }
  }
  const heights = rows.map((row) => row.kind === "heading" ? SCENE_ASSET_HEADING_PX : cardRowHeight);
  const offsets: number[] = [];
  let total = 0;
  for (const height of heights) {
    offsets.push(total);
    total += height + SCENE_ASSET_CARD_GAP_PX;
  }
  total = Math.max(0, total - SCENE_ASSET_CARD_GAP_PX);
  const top = Math.max(0, scrollTop - SCENE_ASSET_CARD_PAD_PX);
  const bottom = top + viewportHeight;
  let first = 0;
  while (first < rows.length - 1 && offsets[first + 1]! <= top) first += 1;
  let last = first;
  while (last < rows.length && offsets[last]! < bottom) last += 1;
  const firstRow = Math.max(0, first - WINDOWED_SLICE_OVERSCAN);
  const lastRow = Math.min(rows.length, last + WINDOWED_SLICE_OVERSCAN);
  const mountedEnd = lastRow > 0 ? offsets[lastRow - 1]! + heights[lastRow - 1]! : 0;
  return {
    rows,
    firstRow,
    lastRow,
    columns,
    topSpacerPx: offsets[firstRow] ?? 0,
    bottomSpacerPx: Math.max(0, total - mountedEnd),
  };
}

const NO_PLACE_ACTOR_ITEMS: PlaceActorItem[] = [];
const NO_SELECTION: SceneAssetSelection = { ids: [], anchor: null };

const SORT_OPTIONS: ReadonlyArray<{ id: SceneAssetSort; label: string }> = [
  { id: "name", label: "Name" },
  { id: "type", label: "Type" },
  { id: "folder", label: "Folder" },
];

/** Kinds whose assets have captured thumbnails; the rest keep their type icon. */
const THUMBNAIL_KINDS: ReadonlySet<SceneAssetItem["kind"]> = new Set([
  "model",
  "actor",
  "layer-actor",
  "sprite",
  "tilemap",
]);

function hasThumbnail(entry: SceneAssetItem): boolean {
  return entry.guid !== null && THUMBNAIL_KINDS.has(entry.kind);
}

function PluginMark({ name }: { name: string }) {
  return (
    <span
      role="img"
      aria-label={`Plugin: ${name}`}
      title={`Plugin: ${name}`}
      className="flex shrink-0 text-muted-foreground"
      data-testid="scene-assets-plugin-mark"
    >
      <PhosphorPuzzlePieceIcon aria-hidden className="size-2.5" />
    </span>
  );
}

type CardProps = {
  entry: SceneAssetItem;
  selected: boolean;
  /** The grid's one Tab stop; arrow keys reach the other cards. */
  tabStop: boolean;
  imageUrl?: string;
  onSelect: (
    id: string,
    event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>,
  ) => void;
  onPointerDown: (id: string, event: ReactPointerEvent) => void;
  onContextMenu: (id: string, clientX: number, clientY: number) => void;
};

const AssetCard = memo(function AssetCard({
  entry,
  selected,
  tabStop,
  imageUrl,
  onSelect,
  onPointerDown,
  onContextMenu,
}: CardProps) {
  return (
    <CatalogCard
      role="option"
      tabIndex={tabStop ? 0 : -1}
      data-grid-key={entry.id}
      aria-selected={selected}
      title={entry.label}
      visual={entry.visual}
      imageUrl={imageUrl}
      selected={selected}
      titleAdornment={entry.pluginName ? <PluginMark name={entry.pluginName} /> : null}
      onSelect={(event) => onSelect(entry.id, event)}
      onPointerDown={(event) => onPointerDown(entry.id, event)}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(entry.id, event.clientX, event.clientY);
      }}
      className="cursor-grab"
      data-testid={`scene-assets-card-${entry.id}`}
    />
  );
});

/**
 * Scene and Scene Layer Design mode: the project's placeable Models, Actor
 * Classes, Prefabs, Sprites and Tilemaps (a Scene Layer adds its built-in 2D
 * elements first) as compact cards or a list. Asset Types chooses which kinds
 * are listed (Sprites and Tilemaps start hidden); Search, Folder and Show
 * Plugin Content narrow it further; picks follow the Outliner's
 * multi-selection; drag one entry or the selection onto the Viewport, or use
 * Place, to add actors.
 */
export function SceneAssetsPanel({ api }: IDockviewPanelProps) {
  const touchSizing = usePhoneTouchSizing();
  const actionSize = touchSizing ? "touch-icon" : "icon-sm";
  const { documentId } = useDocumentWorkspace();
  const doc = useOpenDocument(documentId);
  const scene = isSceneWorkspaceKind(doc?.ref.kind) ? (doc.content as SerializedScene) : null;
  const overlay = doc?.ref.kind === "scene-layer";
  const simulating = usePlaySimulationDocumentId() === documentId;
  const shown = useDockPanelShown(api);
  const { openDocument, loadAssetThumbnail } = useDocumentActions();
  const thumbnailVersions = useThumbnailVersions();
  const { assetRegistry, registryEpoch, pluginDescriptors } = useRegistryState();
  const projectSearch = useOptionalProjectSearch();
  const { viewportDropApi, selectedActorIds } = useSceneEditing();
  const sessionState = useEditorSessionState();

  const [preferences, setPreferences] = useState<AssetsPanelPreferences>(() =>
    sessionState.readAssetsPanelPreferences(),
  );
  const updatePreferences = useCallback(
    (next: Partial<AssetsPanelPreferences>) => {
      sessionState.writeAssetsPanelPreferences(next);
      setPreferences((current) => ({ ...current, ...next }));
    },
    [sessionState],
  );
  const { view, sort, showPluginContent, shownKinds } = preferences;
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState("");
  const [selection, setSelection] = useState<SceneAssetSelection>(NO_SELECTION);
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [gridMetrics, setGridMetrics] = useState<{ width: number; height: number; scrollTop: number }>({
    width: 0,
    height: 0,
    scrollTop: 0,
  });

  // Built only while the panel is on screen; hidden, it keeps the last list.
  const { items: shownProjectItems, graphForPath } = useProjectPlaceActors({
    enabled: shown && Boolean(scene),
    overlay,
  });
  const projectItems = useRetainedValue(shownProjectItems, NO_PLACE_ACTOR_ITEMS);

  const allEntries = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const names = new Map(
      pluginDescriptors.map((plugin) => [pluginRootId(plugin.pluginGuid), plugin.settings.displayName]),
    );
    return sceneAssetItems({
      projectItems,
      assets: assetRegistry?.list() ?? [],
      overlay,
      pluginName: (rootId) => names.get(rootId) ?? null,
    });
  }, [assetRegistry, overlay, pluginDescriptors, projectItems, registryEpoch]);
  const byId = useMemo(() => new Map(allEntries.map((entry) => [entry.id, entry])), [allEntries]);
  // The Folder filter offers the folders of the shown types and plugins.
  const folders = useMemo(
    () =>
      sceneAssetFolders(filterSceneAssets(allEntries, { search: "", shownKinds, showPluginContent, folder: "" })),
    [allEntries, showPluginContent, shownKinds],
  );
  const visible = useMemo(
    () => sortSceneAssets(filterSceneAssets(allEntries, { search, shownKinds, showPluginContent, folder }), sort),
    [allEntries, folder, search, showPluginContent, shownKinds, sort],
  );
  const orderedIds = useMemo(() => visible.map((entry) => entry.id), [visible]);
  // Entries hidden by search or filters leave the selection: Place and drag act on what is shown.
  const selectedIds = useMemo(() => {
    const shownIds = new Set(orderedIds);
    return selection.ids.filter((id) => shownIds.has(id));
  }, [orderedIds, selection.ids]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const cardsShown = Boolean(scene) && view === "cards" && visible.length > 0;
  const shouldWindowCards = cardsShown && visible.length >= SCENE_ASSET_VIRTUALIZE_THRESHOLD;

  const sections = useMemo(() => sceneAssetSections(visible), [visible]);
  const cardWindow = useMemo(
    () =>
      shouldWindowCards
        ? computeSceneAssetGridWindow(sections, visible.length, gridMetrics.width, gridMetrics.height, gridMetrics.scrollTop)
        : null,
    [gridMetrics.height, gridMetrics.scrollTop, gridMetrics.width, sections, shouldWindowCards, visible.length],
  );

  const cardIds = useMemo(() => sections.flatMap((section) => section.items.map((entry) => entry.id)), [sections]);
  const mountedCardIds = useMemo(() => cardWindow
    ? cardWindow.rows.slice(cardWindow.firstRow, cardWindow.lastRow).flatMap((row) => (row.kind === "cards" ? row.entries.map((entry) => entry.id) : []))
    : cardIds, [cardIds, cardWindow]);
  const grid = useGridTabStop(scrollRef, cardIds, mountedCardIds, (id) => selectedSet.has(id));

  // Only decode thumbnails for cards in or adjacent to the visible window (or visible filtered set when unwindowed).
  const thumbnailGuids = useMemo(() => {
    const slice = cardWindow
      ? cardWindow.rows
          .slice(Math.max(0, cardWindow.firstRow - 1), cardWindow.lastRow + 1)
          .flatMap((row) => (row.kind === "cards" ? row.entries : []))
      : visible;
    return slice.filter(hasThumbnail).map((entry) => entry.guid!).sort();
  }, [cardWindow, visible]);
  const thumbnails = useThumbnailUrls(
    thumbnailGuids,
    loadAssetThumbnail,
    thumbnailVersions,
    shown && view === "cards",
  );

  const placeItems = usePlaceActorItems({ documentId, scene, overlay, graphForPath });
  const readOnly = useEditorReadOnly();
  const canPlace = Boolean(scene) && !simulating && !readOnly;
  // In a Scene Layer, Place puts entries into the one selected container; a drag still lands where it drops.
  const placeContainer = overlay && scene ? selectedPlaceContainer(scene.actors, selectedActorIds) : null;
  const placeContainerId = placeContainer?.id ?? null;
  const placeAt = useCallback(
    (ids: readonly string[], placement: SurfacePlacement, containerId: string | null = null) => {
      if (!canPlace || !scene) return;
      const entries = ids.flatMap((id) => byId.get(id) ?? []);
      if (entries.length === 0) return;
      const plane = overlay || scene.viewportMode === "2d" ? "xy" : "xz";
      placeItems(
        entries.map((entry) => entry.item),
        sceneAssetDropPositions(placement.position, entries.length, plane),
        undefined,
        placement.normal,
        { containerId },
      );
    },
    [byId, canPlace, overlay, placeItems, scene],
  );
  const placeAtViewCenter = useCallback(
    (ids: readonly string[]) => placeAt(ids, viewportDropApi.placementAtViewCenter(), placeContainerId),
    [placeAt, placeContainerId, viewportDropApi],
  );

  const select = useCallback(
    (id: string, options?: TreeSelectOptions) => {
      const shownIds = new Set(orderedIds);
      setSelection((current) =>
        selectSceneAsset(id, options, orderedIds, {
          ids: current.ids.filter((entry) => shownIds.has(entry)),
          anchor: current.anchor,
        }),
      );
    },
    [orderedIds],
  );

  const dragLabel = useCallback(
    (id: string) => {
      const ids = draggedSceneAssetIds(id, selectedIds, orderedIds);
      return ids.length === 1 ? (byId.get(ids[0]!)?.label ?? "Asset") : `${ids.length} Assets`;
    },
    [byId, orderedIds, selectedIds],
  );
  const onDragMove = useCallback(
    (id: string, clientX: number, clientY: number) => {
      setDropHint({
        clientX,
        clientY,
        allowed: canPlace && viewportDropApi.containsClientPoint(clientX, clientY),
        label: dragLabel(id),
      });
    },
    [canPlace, dragLabel, viewportDropApi],
  );
  const onDrop = useCallback(
    (id: string, clientX: number, clientY: number) => {
      setDropHint(null);
      if (!canPlace || !viewportDropApi.containsClientPoint(clientX, clientY)) return;
      const placement = viewportDropApi.placementAtClient(clientX, clientY);
      if (!placement) return;
      placeAt(draggedSceneAssetIds(id, selectedIds, orderedIds), placement);
    },
    [canPlace, orderedIds, placeAt, selectedIds, viewportDropApi],
  );
  const onDragEnd = useCallback(() => setDropHint(null), []);

  /**
   * The menu of an entry acts on the group when the entry is part of one, on
   * the entry alone otherwise, like the Class tree. `previous` is the
   * selection a hold or right-click on an unselected entry replaced: Select
   * adds the entry to it, since touch has no modifier keys.
   */
  const menuItemsFor = useCallback(
    (id: string, groupIds: readonly string[], previous: readonly string[]): NestedMenuItem[] => {
      const entry = byId.get(id);
      if (!entry) return [];
      const count = groupIds.length;
      const openKind = entry.path && entry.item.kind.type === "asset"
        ? documentKindForAssetType(entry.item.kind.assetType ?? "")
        : null;
      return [
        {
          id: "place",
          label: placeContainer
            ? `Place ${count > 1 ? `${count} Assets ` : ""}in ${placeContainer.name}`
            : count > 1 ? `Place ${count} Assets` : overlay ? "Place in Scene Layer" : "Place in Scene",
          icon: <PlusIcon />,
          disabled: !canPlace,
          testId: "scene-assets-menu-place",
          onSelect: () => placeAtViewCenter(groupIds),
        },
        ...(count > 1
          ? [{
              id: "deselect",
              label: "Deselect",
              icon: <TablerClickIcon />,
              testId: "scene-assets-menu-deselect",
              onSelect: () => {
                const rest = groupIds.filter((entryId) => entryId !== id);
                setSelection({ ids: rest, anchor: rest[rest.length - 1] ?? null });
              },
            }]
          : previous.length > 0
            ? [{
                id: "select",
                label: "Select",
                icon: <TablerClickIcon />,
                testId: "scene-assets-menu-select",
                onSelect: () => setSelection({ ids: [...previous, id], anchor: id }),
              }]
            : []),
        { type: "separator" as const, id: "asset-separator" },
        {
          id: "open",
          label: "Open",
          icon: <SquareArrowOutUpRightIcon />,
          disabled: count !== 1 || !openKind,
          testId: "scene-assets-menu-open",
          onSelect: () => {
            if (openKind && entry.path) void openDocument({ kind: openKind, path: entry.path, label: entry.title });
          },
        },
        {
          id: "reveal",
          label: "Show in Content Browser",
          icon: <FolderIcon />,
          disabled: count !== 1 || !entry.guid || !entry.path || !projectSearch,
          testId: "scene-assets-menu-reveal",
          onSelect: () => {
            if (entry.guid && entry.path) projectSearch?.revealAsset(entry.guid, entry.path);
          },
        },
      ];
    },
    [byId, canPlace, openDocument, overlay, placeAtViewCenter, placeContainer, projectSearch],
  );
  const { menu, closeMenu, openMenuAt } = useContextMenu({ items: [] });
  const openEntryMenu = useCallback(
    (id: string, clientX: number, clientY: number) => {
      // A hold or right-click on an unselected entry replaces the selection; on a selected one it keeps the group.
      const inGroup = selectedSet.has(id);
      const groupIds = inGroup ? draggedSceneAssetIds(id, selectedIds, orderedIds) : [id];
      if (!inGroup) setSelection({ ids: [id], anchor: id });
      openMenuAt(clientX, clientY, menuItemsFor(id, groupIds, inGroup ? [] : selectedIds));
    },
    [menuItemsFor, openMenuAt, orderedIds, selectedIds, selectedSet],
  );

  const gestures = useDragOutGestures(scrollRef, {
    dragEnabled: canPlace,
    onDragMove,
    onDrop,
    onDragEnd,
    onLongPress: openEntryMenu,
  });

  const onCardSelect = useCallback(
    (id: string, event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>) => {
      const modifier = event.ctrlKey || event.metaKey;
      if ("key" in event && event.key === "Enter" && !modifier && !event.shiftKey) {
        placeAtViewCenter(draggedSceneAssetIds(id, selectedIds, orderedIds));
        return;
      }
      select(id, event.shiftKey ? { range: true } : modifier ? { additive: true } : undefined);
      if ("key" in event || event.shiftKey || modifier) return;
      const now = event.timeStamp;
      const last = lastTapRef.current;
      if (last && last.id === id && now - last.at <= doubleTapWindowMs()) {
        lastTapRef.current = null;
        placeAtViewCenter([id]);
      } else {
        lastTapRef.current = { id, at: now };
      }
    },
    [orderedIds, placeAtViewCenter, select, selectedIds],
  );

  const treeNodes = useMemo<TreeViewNode[]>(
    () =>
      visible.map((entry) => ({
        id: entry.id,
        label: entry.label,
        depth: 0,
        hasChildren: false,
        expanded: false,
        icon: <TypeVisualIcon visual={entry.visual} />,
        trailing: (
          <span className="flex shrink-0 items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
            {entry.pluginName ? <PluginMark name={entry.pluginName} /> : null}
            {entry.group ?? SCENE_ASSET_KIND_LABELS[entry.kind]}
          </span>
        ),
      })),
    [visible],
  );

  const filterKinds = sceneAssetFilterKinds(overlay);
  const changedKinds = changedSceneAssetKinds(overlay, shownKinds);
  const activeFilters = changedKinds.length + (showPluginContent ? 0 : 1) + (folder ? 1 : 0);
  const setKindShown = (kind: SceneAssetItem["kind"], shown: boolean) => {
    // The store is written synchronously, so it already holds a toggle this render has not shown yet.
    const rest = sessionState.readAssetsPanelPreferences().shownKinds.filter((entry) => entry !== kind);
    updatePreferences({ shownKinds: shown ? [...rest, kind] : rest });
  };
  const clearFilters = () => {
    setSearch("");
    setFolder("");
    updatePreferences({ showPluginContent: true, shownKinds: DEFAULT_SCENE_ASSET_KINDS });
  };
  const chips: Array<{ id: string; label: string; clear: () => void }> = [
    ...changedKinds.map(({ kind, label, shown }) => ({
      id: `kind-${kind}`,
      label: `${label} ${shown ? "Shown" : "Hidden"}`,
      clear: () => setKindShown(kind, !shown),
    })),
    ...(showPluginContent
      ? []
      : [{ id: "plugins", label: "Plugins Hidden", clear: () => updatePreferences({ showPluginContent: true }) }]),
    ...(folder ? [{ id: "folder", label: folderPathLabel(folder), clear: () => setFolder("") }] : []),
  ];
  const count = visible.length === allEntries.length
    ? `${allEntries.length} ${allEntries.length === 1 ? "Asset" : "Assets"}`
    : `${visible.length} of ${allEntries.length} Assets`;

  useLayoutEffect(() => {
    if (!shouldWindowCards) return;
    const container = scrollRef.current;
    if (!container) return;
    const measure = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      const scrollTop = container.scrollTop;
      setGridMetrics((prev) =>
        prev.width === width && prev.height === height && prev.scrollTop === scrollTop
          ? prev
          : { width, height, scrollTop },
      );
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [shouldWindowCards]);

  let body;
  if (!scene) {
    body = <p className="p-3 text-sm text-muted-foreground">Open a Scene</p>;
  } else if (allEntries.length === 0) {
    body = (
      <Empty className="py-10" data-testid="scene-assets-empty">
        <EmptyHeader>
          <EmptyTitle>No Assets Yet</EmptyTitle>
          <EmptyDescription>
            Import a Model, or create a Class whose parent is Actor, a Sprite or a Tilemap, to list it here.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else if (visible.length === 0) {
    // At the defaults, Clear Filters would change nothing: point at the hidden types instead.
    const filtered = search.trim() !== "" || activeFilters > 0;
    body = (
      <Empty className="py-10" data-testid="scene-assets-no-matches">
        <EmptyHeader>
          <EmptyTitle>No Matches</EmptyTitle>
          <EmptyDescription>
            {filtered ? "No assets match these filters." : "No assets of the shown types. Show more Asset Types in Filter."}
          </EmptyDescription>
        </EmptyHeader>
        {filtered ? (
          <EmptyContent>
            <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
              Clear Filters
            </Button>
          </EmptyContent>
        ) : null}
      </Empty>
    );
  } else if (view === "list") {
    body = (
      <TreeView
        nodes={treeNodes}
        selectedIds={selectedIds}
        onSelect={select}
        onActivate={(id) => placeAtViewCenter([id])}
        onContextMenu={openEntryMenu}
        onExternalDrop={canPlace ? onDrop : undefined}
        dragOutSideways
        onExternalDragMove={onDragMove}
        onExternalDragEnd={onDragEnd}
        touchRows={touchSizing}
        aria-label="Assets"
        data-testid="scene-assets-list"
      />
    );
  } else {
    // Headings span the grid and start a new row; windowed, only the rows near the view mount.
    const rows: CardGridRow[] = cardWindow
      ? cardWindow.rows.slice(cardWindow.firstRow, cardWindow.lastRow)
      : sections.flatMap((section): CardGridRow[] => [
          ...(section.label !== null ? [{ kind: "heading" as const, label: section.label }] : []),
          { kind: "cards" as const, entries: section.items },
        ]);
    body = (
        <CatalogCardGrid
          label="Assets"
          role="listbox"
          aria-multiselectable
          data-testid="scene-assets-grid"
          style={
            cardWindow
              ? {
                  paddingTop: cardWindow.topSpacerPx,
                  paddingBottom: cardWindow.bottomSpacerPx,
                }
              : undefined
          }
        >
          {rows.flatMap((row) =>
            row.kind === "heading"
              ? [
                  <div key={`heading-${row.label}`} role="presentation" className="col-span-full" data-testid={`scene-assets-section-${row.label}`}>
                    <CatalogSectionHeading>{row.label}</CatalogSectionHeading>
                  </div>,
                ]
              : row.entries.map((entry) => (
                  <AssetCard
                    key={entry.id}
                    entry={entry}
                    selected={selectedSet.has(entry.id)}
                    tabStop={grid.stop === entry.id}
                    imageUrl={entry.guid ? thumbnails[entry.guid] : undefined}
                    onSelect={onCardSelect}
                    onPointerDown={gestures.pointerDown}
                    onContextMenu={openEntryMenu}
                  />
                )),
          )}
        </CatalogCardGrid>
    );
  }

  return (
    <PanelFrame data-testid="scene-assets-panel">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-col gap-1 px-2 pt-0.5 pb-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <div className="min-w-16 flex-1">
              <SearchInput
                className={touchSizing ? "h-11" : "h-7"}
                placeholder="Search"
                aria-label="Search assets"
                value={search}
                onChange={setSearch}
                data-testid="scene-assets-search"
              />
            </div>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant={activeFilters > 0 ? "secondary" : "ghost"}
                          size={actionSize}
                          aria-label={activeFilters > 0 ? `Filter (${activeFilters})` : "Filter"}
                          data-testid="scene-assets-filter"
                        />
                      }
                    />
                  }
                >
                  <PhosphorFunnelSimpleIcon />
                </TooltipTrigger>
                <TooltipContent>Filter</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="min-w-52" data-testid="scene-assets-filter-menu">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Asset Types</DropdownMenuLabel>
                  {filterKinds.map(({ kind, label }) => (
                    <DropdownMenuCheckboxItem
                      key={kind}
                      checked={shownKinds.includes(kind)}
                      data-testid={`scene-assets-filter-${kind}`}
                      onCheckedChange={(checked) => setKindShown(kind, checked === true)}
                    >
                      {label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Plugins</DropdownMenuLabel>
                  <DropdownMenuCheckboxItem
                    checked={showPluginContent}
                    data-testid="scene-assets-show-plugins"
                    onCheckedChange={(checked) => updatePreferences({ showPluginContent: checked === true })}
                  >
                    <PhosphorPuzzlePieceIcon className="size-4 text-muted-foreground" />
                    Show Plugin Content
                  </DropdownMenuCheckboxItem>
                </DropdownMenuGroup>
                {folders.length > 0 ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Folder</DropdownMenuLabel>
                      <DropdownMenuRadioGroup value={folder} onValueChange={(value) => setFolder(value as string)}>
                        <DropdownMenuRadioItem value="">All Folders</DropdownMenuRadioItem>
                        {folders.map((entry) => (
                          <DropdownMenuRadioItem key={entry} value={entry} data-testid={`scene-assets-folder-${entry}`}>
                            <FolderIcon className="size-4 text-muted-foreground" />
                            {folderPathLabel(entry)}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size={actionSize}
                          aria-label="Sort"
                          data-testid="scene-assets-sort"
                        />
                      }
                    />
                  }
                >
                  <ArrowUpDownIcon />
                </TooltipTrigger>
                <TooltipContent>Sort</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="min-w-40">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Sort By</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={sort}
                    onValueChange={(value) => updatePreferences({ sort: value as SceneAssetSort })}
                  >
                    {SORT_OPTIONS.map((option) => (
                      <DropdownMenuRadioItem key={option.id} value={option.id} data-testid={`scene-assets-sort-${option.id}`}>
                        {option.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[view]}
              onValueChange={(value) => {
                const next = value[0] as AssetsPanelPreferences["view"] | undefined;
                if (next) updatePreferences({ view: next });
              }}
              aria-label="View"
            >
              <ToggleGroupItem value="cards" aria-label="Cards" title="Cards" data-testid="scene-assets-view-cards">
                <LayoutGridIcon />
              </ToggleGroupItem>
              <ToggleGroupItem value="list" aria-label="List" title="List" data-testid="scene-assets-view-list">
                <PhosphorListDashesIcon />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex min-h-5 flex-wrap items-center gap-1 px-1 text-[11px] text-muted-foreground">
            <span className="mr-auto tabular-nums" data-testid="scene-assets-count">{count}</span>
            {chips.map((chip) => (
              <Button
                key={chip.id}
                type="button"
                variant="outline"
                size="xs"
                className="h-5 rounded-full px-1.5 text-[10px]"
                aria-label={`Remove filter ${chip.label}`}
                onClick={chip.clear}
                data-testid={`scene-assets-chip-${chip.id}`}
              >
                {chip.label}
                <XIcon data-icon="inline-end" />
              </Button>
            ))}
          </div>
        </div>
        {/* One scroll container for every state, so the drag gestures keep their touch listener. */}
        <div
          ref={scrollRef}
          className={cardsShown ? "min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-2 touch-pan-y" : "min-h-0 flex-1"}
          onFocus={grid.onFocus}
          onKeyDown={cardsShown ? grid.onKeyDown : undefined}
          onScroll={(event) => {
            gestures.cancelPending();
            if (!shouldWindowCards) return;
            const nextScrollTop = event.currentTarget.scrollTop;
            setGridMetrics((prev) => {
              const prevWindow = computeSceneAssetGridWindow(sections, visible.length, prev.width, prev.height, prev.scrollTop);
              const nextWindow = computeSceneAssetGridWindow(sections, visible.length, prev.width, prev.height, nextScrollTop);
              if (
                prevWindow &&
                nextWindow &&
                prevWindow.firstRow === nextWindow.firstRow &&
                prevWindow.lastRow === nextWindow.lastRow &&
                prevWindow.columns === nextWindow.columns
              ) {
                return prev;
              }
              return { ...prev, scrollTop: nextScrollTop };
            });
          }}
          onClick={(event) => {
            // Empty space between and around the cards clears the selection.
            if (cardsShown && !(event.target as Element).closest('[role="option"]')) setSelection(NO_SELECTION);
          }}
          data-testid="scene-assets-body"
        >
          {body}
        </div>
        {selectedIds.length > 0 ? (
          <div
            className="flex shrink-0 items-center gap-1.5 border-t border-border/60 px-2 py-1"
            data-testid="scene-assets-selection"
          >
            <span className="mr-auto text-xs text-muted-foreground tabular-nums">
              {`${selectedIds.length} Selected`}
            </span>
            <Button
              type="button"
              variant="outline"
              size={touchSizing ? "touch" : "xs"}
              onClick={() => setSelection(NO_SELECTION)}
              data-testid="scene-assets-deselect"
            >
              Deselect
            </Button>
            <Button
              type="button"
              size={touchSizing ? "touch" : "xs"}
              disabled={!canPlace}
              onClick={() => placeAtViewCenter(selectedIds)}
              data-testid="scene-assets-place"
            >
              {selectedIds.length > 1 ? `Place (${selectedIds.length})` : "Place"}
            </Button>
          </div>
        ) : null}
      </div>
      <ContextMenuOverlay menu={menu} onClose={closeMenu} contentTestId="scene-assets-menu" />
      <GraphDropHint hint={dropHint} testId="scene-assets-drop-hint" />
    </PanelFrame>
  );
}
