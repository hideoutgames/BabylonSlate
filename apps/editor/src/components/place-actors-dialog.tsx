import { useMemo, useState } from "react";
import { ArrowUpDownIcon, FolderIcon } from "lucide-react";
import {
  CatalogCard,
  CatalogCardGrid,
  CatalogDialog,
  CatalogResultRow,
  CatalogSection,
  TypeVisualIcon,
  resolveTypeVisual,
  useCatalogFilter,
  type CatalogCategory,
  type CatalogCategoryGroup,
  type ThumbnailVersions,
  PhosphorFunnelSimpleIcon,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Separator } from "@haptic/ui/components/separator";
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
import { useEditorSessionState } from "../context/editor-session-state-context";
import {
  featuredPlaceActors,
  visualForPlaceActor,
  placeActorsForHost,
  uiElementForPlaceItem,
  type PlaceActorItem,
  type PlaceActorsAssetSort as AssetSort,
  type PlaceActorsView,
} from "../lib/place-actors";
import {
  RECENTLY_USED_LABEL,
  UI_GROUPS,
  uiGroupElements,
  uiPaletteSections,
  uiSearchRank,
  type UIGroupId,
} from "../lib/ui-palette";
import { useRecentlyUsedIds } from "../lib/ui-palette-recents";
import { CatalogNoMatches } from "./catalog-no-matches";
import { useThumbnailUrls, type LoadThumbnail } from "../lib/use-thumbnail-urls";

const ALL = "all";
const FEATURED = "featured";
const ENGINE = "Engine";
const MODELS = "Models";
const PROJECT = "Project";
const ALL_FOLDERS = "";
/** A Scene Layer's default page: every 2D element, by group. */
const UI_ALL = "ui-all";
/** A Scene Layer's page of the engine actors that are not 2D elements. */
const NON_UI = "non-ui";
const uiCategoryId = (group: UIGroupId) => `ui-${group}`;

const INITIAL_VIEW: PlaceActorsView = {
  search: "",
  category: FEATURED,
  typeFilters: [],
  projectFolder: ALL_FOLDERS,
  modelFolder: ALL_FOLDERS,
  projectSort: "name",
  modelSort: "name",
  scrollTop: 0,
};

const SORT_OPTIONS: ReadonlyArray<{ id: AssetSort; label: string }> = [
  { id: "name", label: "Name" },
  { id: "type", label: "Type" },
  { id: "folder", label: "Folder" },
];

const initialView = (overlay: boolean): PlaceActorsView =>
  overlay ? { ...INITIAL_VIEW, category: UI_ALL } : INITIAL_VIEW;

function assetGuid(item: PlaceActorItem): string | null {
  return item.kind.type === "asset" ? item.kind.guid : null;
}

function assetType(item: PlaceActorItem): string {
  return item.kind.type === "asset" ? (item.kind.assetType ?? "") : "";
}

/** `ParticleSystem` → `Particle System`, matching Content Browser type names. */
function typeLabel(type: string): string {
  return type.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

/** Containing folder of an asset path (`assets/props/Tree.model.hasset` → `assets/props`). */
function assetFolder(item: PlaceActorItem): string {
  const path = item.kind.type === "asset" ? item.kind.path : undefined;
  if (!path) return "";
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function sortAssets(items: readonly PlaceActorItem[], sort: AssetSort): PlaceActorItem[] {
  const byName = (a: PlaceActorItem, b: PlaceActorItem) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
  const key = sort === "type" ? assetType : sort === "folder" ? assetFolder : null;
  return [...items].sort((a, b) => (key ? key(a).localeCompare(key(b)) : 0) || byName(a, b));
}

/** Filter and Sort for Models and Project, in the search row; inactive while a search lists results. */
function AssetControls({
  scope,
  items,
  typeFilters,
  onTypeFiltersChange,
  folder,
  onFolderChange,
  sort,
  onSortChange,
  disabled,
}: {
  scope: string;
  items: readonly PlaceActorItem[];
  typeFilters?: string[];
  onTypeFiltersChange?: (types: string[]) => void;
  folder: string;
  onFolderChange: (folder: string) => void;
  sort: AssetSort;
  onSortChange: (sort: AssetSort) => void;
  disabled: boolean;
}) {
  const types = useMemo(
    () => [...new Set(items.map(assetType))].filter(Boolean).sort((a, b) => a.localeCompare(b)),
    [items],
  );
  const folders = useMemo(
    () => [...new Set(items.map(assetFolder))].sort((a, b) => a.localeCompare(b)),
    [items],
  );
  const prefix = `place-actors-${scope}`;
  const filterTypes = typeFilters && onTypeFiltersChange && types.length > 1;
  const filterFolders = folders.length > 1;
  const activeFilters = (typeFilters?.length ?? 0) + (folder === ALL_FOLDERS ? 0 : 1);
  const sortOptions = typeFilters ? SORT_OPTIONS : SORT_OPTIONS.filter((option) => option.id !== "type");

  return (
    <div className="flex shrink-0 items-center gap-2" data-testid={`${prefix}-toolbar`}>
      {filterTypes || filterFolders ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={
              <Button
                type="button"
                variant={activeFilters > 0 ? "secondary" : "outline"}
                size="sm"
                data-testid={`${prefix}-filter`}
                aria-label={activeFilters > 0 ? `Filter (${activeFilters})` : "Filter"}
              />
            }
          >
            <PhosphorFunnelSimpleIcon data-icon="inline-start" />
            {`Filter${activeFilters > 0 ? ` (${activeFilters})` : ""}`}
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="min-w-44"
            data-popup-picker=""
            data-testid={`${prefix}-filter-menu`}
          >
            {filterTypes ? (
              <DropdownMenuGroup>
                <DropdownMenuLabel>Asset Types</DropdownMenuLabel>
                {types.map((type) => (
                  <DropdownMenuCheckboxItem
                    key={type}
                    checked={typeFilters.includes(type)}
                    data-testid={`${prefix}-filter-${type}`}
                    onCheckedChange={(checked) =>
                      onTypeFiltersChange(
                        checked === true
                          ? [...typeFilters.filter((entry) => entry !== type), type]
                          : typeFilters.filter((entry) => entry !== type),
                      )
                    }
                  >
                    <TypeVisualIcon visual={resolveTypeVisual({ assetType: type })} className="size-4" />
                    {typeLabel(type)}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            ) : null}
            {filterTypes && filterFolders ? <DropdownMenuSeparator /> : null}
            {filterFolders ? (
              <DropdownMenuGroup>
                <DropdownMenuLabel>Folder</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={folder} onValueChange={(value) => onFolderChange(value as string)}>
                  <DropdownMenuRadioItem value={ALL_FOLDERS}>All Folders</DropdownMenuRadioItem>
                  {folders.filter(Boolean).map((entry) => (
                    <DropdownMenuRadioItem key={entry} value={entry} data-testid={`${prefix}-folder-${entry}`}>
                      <FolderIcon className="size-4 text-muted-foreground" />
                      {entry}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          render={<Button type="button" variant="outline" size="sm" data-testid={`${prefix}-sort`} aria-label="Sort" />}
        >
          <ArrowUpDownIcon data-icon="inline-start" />
          Sort
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44" data-popup-picker="">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Sort By</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sort} onValueChange={(value) => onSortChange(value as AssetSort)}>
              {sortOptions.map((option) => (
                <DropdownMenuRadioItem key={option.id} value={option.id} data-testid={`${prefix}-sort-${option.id}`}>
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function FilteredEmpty({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
      No assets match these filters.
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        Clear Filters
      </Button>
    </div>
  );
}

/** Search text of a place item: its title, category, asset type and folder. */
const itemSearchText = (item: PlaceActorItem) =>
  `${item.title} ${item.category} ${assetType(item)} ${assetFolder(item)}`;

/**
 * A Scene Layer's search: 2D elements by how well they match (title, then group, description and keywords), then
 * Project and Models, then the other engine actors, each in catalog order.
 */
function searchLayerItems(
  ui: readonly PlaceActorItem[],
  content: readonly PlaceActorItem[],
  nonUi: readonly PlaceActorItem[],
  search: string,
): PlaceActorItem[] {
  const needle = search.trim().toLowerCase();
  const rankedUi = ui
    .flatMap((item, order) => {
      const element = uiElementForPlaceItem(item);
      const rank = uiSearchRank(needle, { title: item.title, ...element }, [item.category]);
      return rank === null ? [] : [{ item, rank, order }];
    })
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ item }) => item);
  const matches = (item: PlaceActorItem) => itemSearchText(item).toLowerCase().includes(needle);
  return [...rankedUi, ...content.filter(matches), ...nonUi.filter(matches)];
}

export function PlaceActorsDialog({
  open,
  onOpenChange,
  onSelect,
  projectItems,
  overlay = false,
  title = "Place Actors",
  anchor,
  loadThumbnail,
  thumbnailVersions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (item: PlaceActorItem) => void;
  projectItems: PlaceActorItem[];
  overlay?: boolean;
  /** Names where a pick goes, e.g. `Place In Menu Box`. */
  title?: string;
  /** Viewport point the popup opens from; centered without one. */
  anchor?: { x: number; y: number } | null;
  loadThumbnail?: LoadThumbnail;
  thumbnailVersions?: ThumbnailVersions;
}) {
  // Search, category, filters, sort and scroll reopen as the user left them
  // for the rest of the project session (memory only), however the popup
  // closed, and separately for Scene Layers. `view.scrollTop` is the offset
  // restored on open; scrolling writes the store only, never re-renders.
  const session = useEditorSessionState();
  const [view, setView] = useState(
    () => session.loadPlaceActorsView(overlay) ?? initialView(overlay),
  );
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setView(session.loadPlaceActorsView(overlay) ?? initialView(overlay));
  }
  const change = (patch: Partial<Omit<PlaceActorsView, "scrollTop">>) => {
    const next = { ...view, ...patch };
    setView(next);
    session.savePlaceActorsView(overlay, {
      ...next,
      scrollTop: session.loadPlaceActorsView(overlay)?.scrollTop ?? next.scrollTop,
    });
  };
  const { search, typeFilters, projectFolder, modelFolder, projectSort, modelSort } = view;
  const recentIds = useRecentlyUsedIds("place");

  const items = useMemo(
    () => [...placeActorsForHost({ overlay }), ...projectItems],
    [overlay, projectItems],
  );
  const featured = useMemo(() => featuredPlaceActors(items), [items]);
  const models = useMemo(() => items.filter((item) => item.category === MODELS), [items]);
  const project = useMemo(() => items.filter((item) => item.category === PROJECT), [items]);

  // A Scene Layer's palette: its 2D elements by group, its other engine actors, and what Recently Used still finds.
  const layer = useMemo(() => {
    if (!overlay) return null;
    const ui = items.filter((item) => uiElementForPlaceItem(item));
    const byKey = new Map(ui.map((item) => [uiElementForPlaceItem(item)!.key, item]));
    const nonUi = items.filter(
      (item) => !uiElementForPlaceItem(item) && item.category !== MODELS && item.category !== PROJECT,
    );
    const groupItems = (id: UIGroupId) =>
      uiGroupElements(id, "place").flatMap((element) => byKey.get(element.key) ?? []);
    const sections = uiPaletteSections("place").map(({ group, elements }) => ({
      group,
      items: elements.flatMap((element) => byKey.get(element.key) ?? []),
    }));
    const byId = new Map(items.map((item) => [item.id, item]));
    const recent = recentIds.flatMap((id) => byId.get(id) ?? []);
    return { ui, nonUi, groupItems, sections, recent };
  }, [items, overlay, recentIds]);

  const bySearch = useCatalogFilter(items, search, itemSearchText);
  const layerSearch = useMemo(
    () =>
      layer && search.trim()
        ? searchLayerItems(layer.ui, [...project, ...models], layer.nonUi, search)
        : [],
    [layer, models, project, search],
  );
  const searchResults = layer ? layerSearch : bySearch;
  const searching = search.trim().length > 0;

  const { categories, groups } = useMemo(() => {
    if (layer) {
      const shown = new Set((searching ? layerSearch : items).map((item) => item.id));
      const count = (list: readonly PlaceActorItem[]) => list.filter((item) => shown.has(item.id)).length;
      const content = [
        ...(project.length ? [{ id: PROJECT, label: PROJECT, count: count(project) }] : []),
        ...(models.length ? [{ id: MODELS, label: MODELS, count: count(models) }] : []),
      ];
      const list: CatalogCategory[] = [
        { id: UI_ALL, label: "All UI", count: count(layer.ui) },
        ...UI_GROUPS.map((group) => ({
          id: uiCategoryId(group.id),
          label: group.label,
          count: count(layer.groupItems(group.id)),
        })),
        ...content,
        { id: NON_UI, label: "Non-UI", count: count(layer.nonUi) },
      ];
      const grouped: CatalogCategoryGroup[] = [
        { label: "UI", ids: [UI_ALL, ...UI_GROUPS.map((group) => uiCategoryId(group.id))] },
        ...(content.length ? [{ label: "Content", ids: content.map((entry) => entry.id) }] : []),
        { label: "Other", ids: [NON_UI] },
      ];
      return { categories: list, groups: grouped };
    }
    const counted = searching ? bySearch : items;
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.category, 0);
    for (const item of counted) counts.set(item.category, counts.get(item.category)! + 1);
    const content = [MODELS, PROJECT].filter((id) => counts.has(id));
    const engine = [...counts.keys()].filter((id) => !content.includes(id));
    const list: CatalogCategory[] = [
      ...content.map((id) => ({ id, label: id, count: counts.get(id) })),
      { id: ALL, label: "All", count: counted.length },
      { id: FEATURED, label: "Featured" },
      ...engine.map((id) => ({ id, label: id, count: counts.get(id) })),
    ];
    const grouped: CatalogCategoryGroup[] = [
      ...(content.length ? [{ label: "Content", ids: content }] : []),
      { label: ENGINE, ids: [ALL, FEATURED, ...engine] },
    ];
    return { categories: list, groups: grouped };
  }, [bySearch, items, layer, layerSearch, models, project, searching]);
  // All: engine entries in sidebar category order, then Project and Models by name.
  const allSections = useMemo(() => {
    const engine = [...new Set(items.map((item) => item.category))].filter(
      (category) => category !== MODELS && category !== PROJECT,
    );
    return [
      {
        label: ENGINE,
        items: engine.flatMap((category) => items.filter((item) => item.category === category)),
      },
      { label: PROJECT, items: sortAssets(project, "name") },
      { label: MODELS, items: sortAssets(models, "name") },
    ].filter((section) => section.items.length > 0);
  }, [items, models, project]);
  // A remembered category can disappear with its last asset.
  const activeCategory = categories.some((category) => category.id === view.category)
    ? view.category
    : layer ? UI_ALL : FEATURED;

  const visibleModels = useMemo(
    () =>
      sortAssets(
        models.filter((item) => modelFolder === ALL_FOLDERS || assetFolder(item) === modelFolder),
        modelSort,
      ),
    [modelFolder, modelSort, models],
  );
  const visibleProject = useMemo(
    () =>
      sortAssets(
        project.filter(
          (item) =>
            (typeFilters.length === 0 || typeFilters.includes(assetType(item))) &&
            (projectFolder === ALL_FOLDERS || assetFolder(item) === projectFolder),
        ),
        projectSort,
      ),
    [project, projectFolder, projectSort, typeFilters],
  );

  const thumbnails = useThumbnailUrls(
    useMemo(() => models.flatMap((item) => assetGuid(item) ?? []), [models]),
    loadThumbnail,
    thumbnailVersions,
    open && !searching && activeCategory === MODELS,
  );

  const row = (item: PlaceActorItem, index: number, description?: string) => (
    <CatalogResultRow
      key={item.id}
      size="compact"
      data-testid={`place-actors-item-${item.id}`}
      title={item.title}
      description={description}
      leading={<TypeVisualIcon visual={visualForPlaceActor(item)} />}
      striped={index % 2 === 1}
      onSelect={() => onSelect(item)}
    />
  );
  const card = (item: PlaceActorItem, subtitle?: string, imageUrl?: string, testId = `place-actors-item-${item.id}`) => (
    <CatalogCard
      key={item.id}
      data-testid={testId}
      title={item.title}
      subtitle={subtitle}
      visual={visualForPlaceActor(item)}
      imageUrl={imageUrl}
      onSelect={() => onSelect(item)}
    />
  );
  const assetLine = (item: PlaceActorItem) =>
    [typeLabel(assetType(item)), assetFolder(item)].filter(Boolean).join(" · ");
  const uiGroup = layer
    ? UI_GROUPS.find((group) => uiCategoryId(group.id) === activeCategory)
    : undefined;

  let body;
  if (searching) {
    body =
      searchResults.length === 0 ? (
        <CatalogNoMatches search={search} />
      ) : (
        <div role="group" aria-label="Search Results" className="flex flex-col">
          {searchResults.map((item, index) =>
            row(item, index, item.kind.type === "asset" ? assetLine(item) : item.category),
          )}
        </div>
      );
  } else if (layer && activeCategory === UI_ALL) {
    body = (
      <div role="group" aria-label="All UI" className="flex flex-col gap-3">
        {layer.recent.length > 0 ? (
          <CatalogSection label={RECENTLY_USED_LABEL} data-testid="place-actors-recent">
            <CatalogCardGrid label={RECENTLY_USED_LABEL} size="compact">
              {layer.recent.map((item) =>
                card(item, undefined, undefined, `place-actors-recent-${item.id}`),
              )}
            </CatalogCardGrid>
          </CatalogSection>
        ) : null}
        {layer.sections.map(({ group, items: groupItems }) => (
          <CatalogSection key={group.id} label={group.label} data-testid={`place-actors-section-${group.id}`}>
            <CatalogCardGrid label={group.label} size="compact">
              {groupItems.map((item) => card(item))}
            </CatalogCardGrid>
          </CatalogSection>
        ))}
      </div>
    );
  } else if (layer && uiGroup) {
    body = (
      <CatalogCardGrid label={uiGroup.label} size="compact">
        {layer.groupItems(uiGroup.id).map((item) => card(item))}
      </CatalogCardGrid>
    );
  } else if (layer && activeCategory === NON_UI) {
    const engineCategories = [...new Set(layer.nonUi.map((item) => item.category))];
    body = (
      <div role="group" aria-label="Non-UI" className="flex flex-col gap-2">
        {engineCategories.map((category) => (
          <CatalogSection key={category} label={category} data-testid={`place-actors-non-ui-${category}`}>
            <div className="flex flex-col">
              {layer.nonUi
                .filter((item) => item.category === category)
                .map((item, index) => row(item, index))}
            </div>
          </CatalogSection>
        ))}
      </div>
    );
  } else if (activeCategory === ALL) {
    body = (
      <div role="group" aria-label="All" className="flex flex-col gap-2">
        {allSections.map((section, sectionIndex) => (
          <div
            key={section.label}
            role="group"
            aria-label={section.label}
            className="flex flex-col"
            data-testid={`place-actors-all-${section.label}`}
          >
            {sectionIndex > 0 ? <Separator className="mb-2" /> : null}
            <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
              {section.label}
            </p>
            {section.items.map((item, index) =>
              row(item, index, item.kind.type === "asset" ? assetLine(item) : item.category),
            )}
          </div>
        ))}
      </div>
    );
  } else if (activeCategory === FEATURED) {
    body = (
      <CatalogCardGrid label="Featured" size="compact">
        {featured.map((item) => card(item))}
      </CatalogCardGrid>
    );
  } else if (activeCategory === MODELS) {
    body = (
      <CatalogCardGrid label={MODELS} size="compact">
        {visibleModels.map((item) =>
          card(item, assetFolder(item) || undefined, thumbnails[assetGuid(item) ?? ""]),
        )}
      </CatalogCardGrid>
    );
  } else if (activeCategory === PROJECT) {
    body =
      visibleProject.length === 0 ? (
        <FilteredEmpty
          onClear={() => change({ typeFilters: [], projectFolder: ALL_FOLDERS })}
        />
      ) : (
        <div role="group" aria-label={PROJECT} className="flex flex-col">
          {visibleProject.map((item, index) => row(item, index, assetLine(item)))}
        </div>
      );
  } else {
    body = (
      <div role="group" aria-label={activeCategory} className="flex flex-col">
        {items
          .filter((item) => item.category === activeCategory)
          .map((item, index) => row(item, index))}
      </div>
    );
  }

  // Filter and Sort share the fixed search row, so they never scroll away.
  const controls =
    activeCategory === MODELS ? (
      <AssetControls
        scope="models"
        items={models}
        folder={modelFolder}
        onFolderChange={(folder) => change({ modelFolder: folder })}
        sort={modelSort}
        onSortChange={(sort) => change({ modelSort: sort })}
        disabled={searching}
      />
    ) : activeCategory === PROJECT ? (
      <AssetControls
        scope="project"
        items={project}
        typeFilters={typeFilters}
        onTypeFiltersChange={(types) => change({ typeFilters: types })}
        folder={projectFolder}
        onFolderChange={(folder) => change({ projectFolder: folder })}
        sort={projectSort}
        onSortChange={(sort) => change({ projectSort: sort })}
        disabled={searching}
      />
    ) : null;

  return (
    <CatalogDialog
      open={open}
      onOpenChange={onOpenChange}
      presentation="popup"
      anchor={anchor}
      title={title}
      categories={categories}
      groups={groups}
      activeCategoryId={activeCategory}
      onCategoryChange={(id) => change({ category: id, search: "" })}
      search={search}
      onSearchChange={(value) => change({ search: value })}
      searchPlaceholder={overlay ? "Search 2D Elements" : "Search actors and assets"}
      searchAccessory={controls}
      initialScrollTop={view.scrollTop}
      onBodyScroll={(scrollTop) =>
        session.savePlaceActorsView(overlay, { ...view, scrollTop })
      }
      data-testid="place-actors-catalog"
    >
      {body}
    </CatalogDialog>
  );
}
