import { useCallback, useMemo } from "react";
import {
  CatalogMenu,
  classListLabels,
  TypeVisualIcon,
  resolveTypeVisual,
} from "@haptic/editor-kit";
import {
  addableComponentsForHost,
  addableProjectItemsForHost,
  type AddComponentItem,
  type AddComponentSelection,
} from "../panels/add-component-catalog";
import {
  RECENTLY_USED_LABEL,
  UI_GROUPS,
  uiElement,
  uiGroupElements,
  uiSearchRank,
} from "../lib/ui-palette";
import { useRecentlyUsedIds, useRecordRecentlyUsed } from "../lib/ui-palette-recents";

const categoryLabel = (category: string) => category;
const PROJECT = "Project";
/** A Scene Layer host's non-UI components, under their own categories. */
const OTHER = "Other";
/** Project assets and classes follow the engine categories. */
const TRAILING_CATEGORIES = [PROJECT] as const;
const LAYER_LEADING_CATEGORIES = [RECENTLY_USED_LABEL, ...UI_GROUPS.map((group) => group.label)];
const LAYER_TRAILING_CATEGORIES = [OTHER, PROJECT] as const;
const LAYER_COLLAPSED_CATEGORIES = [OTHER] as const;
/** Ids of rows that list an item a second time: in Recently Used, or in Common away from its home group. */
const RECENT_PREFIX = "recent:";
const COMMON_PREFIX = "common:";

type AddComponentMenuItem = {
  id: string;
  title: string;
  category: string;
  description: string;
  detail?: string;
  /** Hidden search terms of a 2D element. */
  keywords?: readonly string[];
  /** Search order: 0 a 2D element, 1 another component, 2 a project item. */
  tier: number;
  source: AddComponentItem;
};

const isRepeat = (item: AddComponentMenuItem) =>
  item.id.startsWith(RECENT_PREFIX) || item.id.startsWith(COMMON_PREFIX);

/**
 * Each item once, title prefix matches before other matches. A Scene Layer host lists 2D elements first, then other
 * components, then project items, each ranked so; a world host has one tier.
 */
function filterRankedItems(items: readonly AddComponentMenuItem[], query: string): AddComponentMenuItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items
    .flatMap((item, order) => {
      if (isRepeat(item)) return [];
      const rank = uiSearchRank(needle, item, [item.category, item.detail ?? ""]);
      return rank === null ? [] : [{ item, rank, order }];
    })
    .sort((a, b) => a.item.tier - b.item.tier || a.rank - b.rank || a.order - b.order)
    .map(({ item }) => item);
}

/**
 * Add Node-style popup of addable components, anchored under its button. A Scene Layer host lists Recently Used, the
 * 2D element groups, then every other allowed component under **Other** (collapsed, each row naming its category)
 * and **Project**; its picks join Recently Used.
 */
export function AddComponentMenu({
  open,
  onOpenChange,
  onSelect,
  anchor,
  projectItems = [],
  overlay = false,
  physicsWorld = "3d",
  title = "Add Component",
  "data-testid": testId = "add-component-catalog",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (selection: AddComponentSelection) => void;
  anchor?: { x: number; y: number } | null;
  projectItems?: readonly AddComponentItem[];
  overlay?: boolean;
  physicsWorld?: "2d" | "3d";
  /** Names where the component goes, e.g. `Add Component to Mesh`. */
  title?: string;
  "data-testid"?: string;
}) {
  const recentIds = useRecentlyUsedIds("component");
  const recordRecentlyUsed = useRecordRecentlyUsed("component");
  const offered = useMemo(
    () => [...addableComponentsForHost({ overlay, physicsWorld }), ...addableProjectItemsForHost(projectItems, { overlay, physicsWorld })],
    [overlay, physicsWorld, projectItems],
  );
  const items = useMemo(() => {
    const classes = offered.filter((source) => source.path);
    const classLabels = classListLabels(classes.map(({ label, path }) => ({ name: label, path })));
    const labels = new Map(classes.map((source, index) => [source.id, classLabels[index]!]));
    const menuItem = (source: AddComponentItem, overrides: Partial<AddComponentMenuItem> = {}): AddComponentMenuItem => ({
      id: source.id,
      title: labels.get(source.id) ?? source.label,
      category: source.category,
      description: source.description,
      tier: 1,
      source,
      ...overrides,
    });
    if (!overlay) return offered.map((source) => menuItem(source));
    const projectIds = new Set(projectItems.map((item) => item.id));
    const byId = new Map(offered.map((source) => [source.id, source]));
    const recent = recentIds.flatMap((id) => {
      const source = byId.get(id);
      return source ? [menuItem(source, { id: `${RECENT_PREFIX}${id}`, category: RECENTLY_USED_LABEL })] : [];
    });
    const groups = UI_GROUPS.flatMap((group) =>
      uiGroupElements(group.id, "component").flatMap((element) => {
        const source = byId.get(element.key);
        if (!source) return [];
        const home = element.group === group.id;
        return [menuItem(source, {
          id: home ? source.id : `${COMMON_PREFIX}${source.id}`,
          category: group.label,
          keywords: element.keywords,
          tier: 0,
        })];
      }),
    );
    const rest = offered.flatMap((source) => {
      if (projectIds.has(source.id)) return [menuItem(source, { category: PROJECT, tier: 2 })];
      return uiElement(source.id) ? [] : [menuItem(source, { category: OTHER, detail: source.category })];
    });
    return [...recent, ...groups, ...rest];
  }, [offered, overlay, projectItems, recentIds]);

  const select = useCallback(
    ({ source }: AddComponentMenuItem) => {
      if (overlay) {
        const known = new Set(offered.map((entry) => entry.id));
        recordRecentlyUsed([source.id], (id) => known.has(id));
      }
      onSelect({
        classId: source.classId,
        ...(source.properties ? { properties: source.properties } : {}),
        ...(source.ancestry ? { ancestry: source.ancestry } : {}),
      });
    },
    [offered, onSelect, overlay, recordRecentlyUsed],
  );

  return (
    <CatalogMenu
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      items={items}
      anchor={anchor}
      onSelect={select}
      filterItems={filterRankedItems}
      rankedSearch
      renderLeading={({ source }) => (
        <TypeVisualIcon visual={visualForAddComponentItem(source)} />
      )}
      formatCategory={categoryLabel}
      {...(overlay
        ? {
            leadingCategories: LAYER_LEADING_CATEGORIES,
            trailingCategories: LAYER_TRAILING_CATEGORIES,
            defaultCollapsedCategories: LAYER_COLLAPSED_CATEGORIES,
          }
        : { trailingCategories: TRAILING_CATEGORIES })}
      // An engine component's page; a project's own class has none.
      itemDocumentation={({ source }) => ({ kind: "component", classId: source.classId })}
      searchLabel="Search Components"
      searchPlaceholder="Search components"
      treeLabel="Components"
      data-testid={testId}
    />
  );
}

function visualForAddComponentItem(item: AddComponentItem) {
  if (item.id.startsWith("asset-")) {
    return resolveTypeVisual({ assetType: item.description });
  }
  return resolveTypeVisual({ classId: item.classId, ancestry: item.ancestry });
}
