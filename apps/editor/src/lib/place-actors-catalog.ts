/** What Place Actors lists on each page, and how its search ranks it. */
import {
  SCENE_PLACE_COLUMNS,
  uiElementForPlaceItem,
  type PlaceActorItem,
  type PlaceActorsPage,
} from "./place-actors";
import { ASSETS_ROOT, ASSETS_ROOT_LABEL } from "./content-browser-tree";
import { RECENTLY_USED_LABEL, uiPaletteSections, uiSearchRank, type UIGroupId } from "./ui-palette";

export interface PlaceGroup {
  id: string;
  label: string;
  items: PlaceActorItem[];
}

/** The groups of a Scene Layer's 2D elements, as the columns Place Actors shows them in. */
const ELEMENT_COLUMNS: ReadonlyArray<readonly UIGroupId[]> = [
  ["common"],
  ["layout"],
  ["formControls", "input"],
  ["clipAndRepeat", "helpers"],
];

/**
 * Every built-in entry of a page at once: its groups by column, with `recent` heading the first. An element is listed
 * once, in the first group that has it.
 */
export function placeActorColumns(
  page: Exclude<PlaceActorsPage, "project">,
  items: readonly PlaceActorItem[],
  recent: readonly PlaceActorItem[] = [],
): PlaceGroup[][] {
  let groups: Map<string, PlaceGroup>;
  if (page === "elements") {
    const byKey = new Map(items.flatMap((item) => {
      const element = uiElementForPlaceItem(item);
      return element ? [[element.key, item] as const] : [];
    }));
    groups = new Map(uiPaletteSections("place").map(({ group, elements }) =>
      [group.id, { id: group.id, label: group.label, items: elements.flatMap((element) => byKey.get(element.key) ?? []) }]));
  } else {
    groups = new Map(SCENE_PLACE_COLUMNS.flat().map((label) =>
      [label, { id: label, label, items: items.filter((item) => item.category === label) }]));
  }
  const columns = (page === "elements" ? ELEMENT_COLUMNS : SCENE_PLACE_COLUMNS)
    .map((ids) => ids.flatMap((id) => {
      const group = groups.get(id);
      return group && group.items.length > 0 ? [group] : [];
    }))
    .filter((column) => column.length > 0);
  if (recent.length > 0) {
    const group = { id: "recent", label: RECENTLY_USED_LABEL, items: [...recent] };
    if (columns[0]) columns[0].unshift(group);
    else columns.push([group]);
  }
  return columns;
}

/** Asset types by the order the Project page offers them in, with their singular and plural names. */
const ASSET_TYPES: ReadonlyArray<readonly [type: string, one: string, many: string]> = [
  ["Class", "Class", "Classes"],
  ["Code", "Code", "Code"],
  ["Prefab", "Prefab", "Prefabs"],
  ["Model", "Model", "Models"],
  ["Sprite", "Sprite", "Sprites"],
  ["Tilemap", "Tilemap", "Tilemaps"],
  ["ParticleSystem", "Particle System", "Particle Systems"],
  ["Audio", "Audio", "Audio"],
  ["Water", "Water", "Water"],
];

const assetType = (item: PlaceActorItem) => (item.kind.type === "asset" ? item.kind.assetType ?? "" : "");

/** Containing folder of an asset (`assets/props/Tree.model.hasset` → `assets/props`). */
function assetFolder(item: PlaceActorItem): string {
  const path = item.kind.type === "asset" ? item.kind.path : undefined;
  const slash = path?.lastIndexOf("/") ?? -1;
  return slash < 0 ? "" : path!.slice(0, slash);
}

/** A folder as the Content Browser names it: `assets/props` is `Content / props`. */
function folderLabel(folder: string): string {
  const [root = "", ...rest] = folder.split("/");
  return [root === ASSETS_ROOT || root === "" ? ASSETS_ROOT_LABEL : root, ...rest].join(" / ");
}

/** An asset's type, as one of them is called. */
function placeAssetTypeName(item: PlaceActorItem): string {
  const type = assetType(item);
  return ASSET_TYPES.find((entry) => entry[0] === type)?.[1] ?? type;
}

/** An asset's type and folder, in one line. */
export function placeAssetDetail(item: PlaceActorItem): string {
  return `${placeAssetTypeName(item)} in ${folderLabel(assetFolder(item))}`;
}

/** The asset types among `items`, with how many there are of each. */
export function placeAssetTypes(items: readonly PlaceActorItem[]): Array<{ type: string; label: string; count: number }> {
  return ASSET_TYPES.flatMap(([type, , label]) => {
    const count = items.filter((item) => assetType(item) === type).length;
    return count > 0 ? [{ type, label, count }] : [];
  });
}

const byTitle = (a: PlaceActorItem, b: PlaceActorItem) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });

/** The project's assets of one type (every type for null), by folder, each folder's by name. */
export function placeAssetFolders(items: readonly PlaceActorItem[], type: string | null): PlaceGroup[] {
  const folders = new Map<string, PlaceActorItem[]>();
  for (const item of items) {
    if (type !== null && assetType(item) !== type) continue;
    const folder = assetFolder(item);
    folders.set(folder, [...(folders.get(folder) ?? []), item]);
  }
  return [...folders]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([folder, entries]) => ({ id: folder, label: folderLabel(folder), items: entries.sort(byTitle) }));
}

/**
 * Entries matching `query`, best first: by how well the title matches, then the group, description, keywords, asset
 * type or folder. Equal matches list a layer's 2D elements, then the project's assets, then its other actors; in a
 * Scene the engine's actors come before the assets.
 */
export function searchPlaceActors(items: readonly PlaceActorItem[], query: string): PlaceActorItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const layer = items.some((item) => uiElementForPlaceItem(item));
  const tier = (item: PlaceActorItem) =>
    item.kind.type === "asset" ? 1 : layer && !uiElementForPlaceItem(item) ? 2 : 0;
  return items
    .flatMap((item, order) => {
      const extra = item.kind.type === "asset" ? placeAssetDetail(item) : item.category;
      const rank = item.title.toLowerCase() === needle ? -1 : uiSearchRank(needle, item, [extra]);
      return rank === null ? [] : [{ item, rank, tier: tier(item), order }];
    })
    .sort((a, b) => a.rank - b.rank || a.tier - b.tier || a.order - b.order)
    .map(({ item }) => item);
}
