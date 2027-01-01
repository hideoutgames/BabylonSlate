import type { PanelPlacement } from "@haptic/core";
import {
  gridPanelPlacement,
  insertPanelIntoGrid,
  outermostReferenceDepth,
  unusedGroupId,
  type DockGrid,
} from "./dock-grid-placement";
import { withDockGaps } from "./dock-host-size";
import {
  dockLayoutHostWidth,
  resolveDockInitialWidth,
  type DockWindowDefinition,
  type DockWindowDirection,
} from "./window-catalog";

export interface DockWindowPanel {
  id: string;
  group?: { id: string; panels?: Array<{ id: string }> };
  api: {
    close: () => void;
    setActive?: () => void;
    width?: number;
    height?: number;
  };
}

export interface DockWindowApi {
  width?: number;
  getPanel: (id: string) => DockWindowPanel | undefined;
  panels?: Iterable<DockWindowPanel> | DockWindowPanel[];
  addPanel: (options: {
    id: string;
    component: string;
    title?: string;
    position?: {
      referencePanel?: DockWindowPanel | string;
      direction?: DockWindowDirection;
      index?: number;
    };
    initialWidth?: number;
    initialHeight?: number;
  }) => DockWindowPanel | void;
  /** The serialized layout; a dock without it places windows by `adjacentGroupInDirection` alone. */
  toJSON?: () => { grid: DockGrid; panels: Record<string, unknown>; activeGroup?: string };
  fromJSON?: (
    layout: { grid: DockGrid; panels: Record<string, unknown>; activeGroup?: string },
    options: { reuseExistingPanels: boolean },
  ) => void;
  adjacentGroupInDirection?: (
    group: { id: string },
    direction: "left" | "right" | "up" | "down",
  ) => { id: string; panels?: Array<{ id: string }> } | undefined;
}

type AdjacentNav = "left" | "right" | "up" | "down";

/** Scan direction from this panel → addPanel direction relative to the neighbor. */
const NAV_TO_ADD: Record<AdjacentNav, DockWindowDirection> = {
  left: "right",
  right: "left",
  up: "below",
  down: "above",
};

const PRIMARY_SURFACES = ["viewport", "graph"] as const;

/** Scan from a reference panel → addPanel direction for the found neighbor. */
const NAV_FROM_REFERENCE: Record<AdjacentNav, DockWindowDirection> = {
  left: "left",
  right: "right",
  up: "above",
  down: "below",
};

export function listDockPanels(api: DockWindowApi): DockWindowPanel[] {
  const panels = api.panels;
  if (!panels) return [];
  return Array.isArray(panels) ? panels : [...panels];
}

export function isDockWindowOpen(api: DockWindowApi, id: string): boolean {
  return api.getPanel(id) !== undefined;
}

function panelSize(panel: DockWindowPanel): Pick<PanelPlacement, "width" | "height"> {
  const width = panel.api.width;
  const height = panel.api.height;
  return {
    ...(typeof width === "number" ? { width } : {}),
    ...(typeof height === "number" ? { height } : {}),
  };
}

function catalogPlacement(
  api: DockWindowApi,
  def: DockWindowDefinition | undefined,
  size: Pick<PanelPlacement, "width" | "height">,
): PanelPlacement | null {
  const fallback = def?.defaultPosition;
  if (!fallback) return null;
  if (!api.getPanel(fallback.referencePanelId)) return null;
  return {
    referencePanelId: fallback.referencePanelId,
    direction: fallback.direction,
    ...size,
  };
}

function placementFromCatalogReference(
  api: DockWindowApi,
  panel: DockWindowPanel,
  def: DockWindowDefinition | undefined,
  size: Pick<PanelPlacement, "width" | "height">,
): PanelPlacement | null {
  const catalogId = def?.defaultPosition?.referencePanelId;
  if (!catalogId || catalogId === panel.id) return null;
  const catalog = api.getPanel(catalogId);
  if (!catalog?.group || !panel.group || !api.adjacentGroupInDirection) {
    return null;
  }
  for (const nav of Object.keys(NAV_FROM_REFERENCE) as AdjacentNav[]) {
    const adjacent = api.adjacentGroupInDirection(catalog.group, nav);
    const inGroup =
      adjacent?.id === panel.group.id ||
      adjacent?.panels?.some((entry) => entry.id === panel.id);
    if (!inGroup) continue;
    return {
      referencePanelId: catalogId,
      direction: NAV_FROM_REFERENCE[nav],
      ...size,
    };
  }
  return null;
}

function collectAdjacentPlacements(
  api: DockWindowApi,
  panel: DockWindowPanel,
  size: Pick<PanelPlacement, "width" | "height">,
): PanelPlacement[] {
  if (!panel.group || !api.adjacentGroupInDirection) return [];
  const found: PanelPlacement[] = [];
  for (const nav of Object.keys(NAV_TO_ADD) as AdjacentNav[]) {
    const adjacent = api.adjacentGroupInDirection(panel.group, nav);
    const reference = adjacent?.panels?.[0];
    if (!reference) continue;
    found.push({
      referencePanelId: reference.id,
      direction: NAV_TO_ADD[nav],
      ...size,
    });
  }
  return found;
}

function pickAdjacentPlacement(
  adjacents: PanelPlacement[],
  def?: DockWindowDefinition,
): PanelPlacement | undefined {
  const preferredIds = [
    def?.defaultPosition?.referencePanelId,
    ...PRIMARY_SURFACES,
  ].filter((id): id is string => Boolean(id));
  for (const id of preferredIds) {
    const match = adjacents.find((entry) => entry.referencePanelId === id);
    if (match) return match;
  }
  return adjacents[0];
}

/**
 * Where window `id` sits, to show it there again once hidden: beside the
 * window or split that takes its space when it closes (`gridPanelPlacement`).
 * A window outside the docked grid (floating) is placed by its neighbours on
 * screen. `grid` lets a caller placing every window read the layout once.
 * Sizes hold each window's share of the gaps, as the dock reckons when it
 * gives a closed window's space away: so showing it again undoes that exactly.
 */
export function capturePanelPlacement(
  api: DockWindowApi,
  id: string,
  def?: DockWindowDefinition,
  grid: DockGrid | undefined = api.toJSON?.().grid,
): PanelPlacement | null {
  const panel = api.getPanel(id);
  if (!panel) return null;
  if (grid) {
    const preferred = [def?.defaultPosition?.referencePanelId, ...PRIMARY_SURFACES]
      .filter((entry): entry is string => Boolean(entry) && entry !== id);
    const placed = gridPanelPlacement(withDockGaps({ grid }).grid, id, preferred);
    if (placed) return placed;
  }

  const size = panelSize(panel);
  const others = listDockPanels(api).filter((entry) => entry.id !== id);
  const sibling = others.find(
    (entry) =>
      entry.group && panel.group && entry.group.id === panel.group.id,
  );
  if (sibling) {
    return { referencePanelId: sibling.id, direction: "within", ...size };
  }

  const fromCatalog = placementFromCatalogReference(api, panel, def, size);
  if (fromCatalog) return fromCatalog;

  const adjacent = pickAdjacentPlacement(
    collectAdjacentPlacements(api, panel, size),
    def,
  );
  if (adjacent) return adjacent;

  return catalogPlacement(api, def, size);
}

/**
 * The placement to open at: the remembered one while its reference window is
 * open, else the catalog default beside the outermost split holding its
 * reference, while that is open, else none.
 */
function resolveOpenPlacement(
  api: DockWindowApi,
  def: DockWindowDefinition,
  placement?: PanelPlacement | null,
): PanelPlacement | null {
  if (placement && api.getPanel(placement.referencePanelId)) return placement;
  const fallback = def.defaultPosition;
  if (fallback && api.getPanel(fallback.referencePanelId)) {
    const width = resolveDockInitialWidth(fallback, dockLayoutHostWidth(api));
    const grid = api.toJSON?.().grid;
    const depth = grid ? outermostReferenceDepth(grid, fallback.referencePanelId, fallback.direction) : 0;
    return {
      referencePanelId: fallback.referencePanelId,
      direction: fallback.direction,
      ...(depth > 0 ? { referenceDepth: depth } : {}),
      ...(typeof width === "number" ? { width } : {}),
      ...(typeof fallback.initialHeight === "number" ? { height: fallback.initialHeight } : {}),
    };
  }
  return null;
}

/**
 * Relays the dock with window `def` inserted at `placement`, taking its size
 * from the window or split beside it (`insertPanelIntoGrid`). False when the
 * dock cannot be relaid that way, for `addPanel` to place it instead.
 */
function insertDockWindow(
  api: DockWindowApi,
  def: DockWindowDefinition,
  placement: PanelPlacement,
): boolean {
  if (!api.toJSON || !api.fromJSON) return false;
  const layout = withDockGaps(api.toJSON());
  const groupId = unusedGroupId(layout.grid, def.id);
  const grid = insertPanelIntoGrid(layout.grid, placement, def.id, groupId);
  if (!grid) return false;
  api.fromJSON(
    {
      ...layout,
      grid,
      panels: { ...layout.panels, [def.id]: { id: def.id, contentComponent: def.component, title: def.title } },
      activeGroup: groupId,
    },
    { reuseExistingPanels: true },
  );
  return true;
}

export function openDockWindow(
  api: DockWindowApi,
  def: DockWindowDefinition,
  placement?: PanelPlacement | null,
): void {
  const existing = api.getPanel(def.id);
  if (existing) {
    existing.api.setActive?.();
    return;
  }

  const target = resolveOpenPlacement(api, def, placement);
  if (target && insertDockWindow(api, def, target)) {
    api.getPanel(def.id)?.api.setActive?.();
    return;
  }
  const reference = target ? api.getPanel(target.referencePanelId) : undefined;
  const panel = api.addPanel({
    id: def.id,
    component: def.component,
    title: def.title,
    ...(target && reference
      ? {
          position: {
            referencePanel: reference,
            direction: target.direction,
            ...(target.direction === "within" && typeof target.index === "number" ? { index: target.index } : {}),
          },
        }
      : {}),
    ...(typeof target?.width === "number" ? { initialWidth: target.width } : {}),
    ...(typeof target?.height === "number" ? { initialHeight: target.height } : {}),
  });
  if (panel) {
    panel.api.setActive?.();
  }
}

export function closeDockWindow(
  api: DockWindowApi,
  id: string,
  def?: DockWindowDefinition,
): PanelPlacement | null {
  if (!isDockWindowOpen(api, id)) return null;
  if (listDockPanels(api).length <= 1) return null;
  const placement = capturePanelPlacement(api, id, def);
  api.getPanel(id)?.api.close();
  return placement;
}

export function toggleDockWindow(
  api: DockWindowApi,
  def: DockWindowDefinition,
  rememberedPlacement?: PanelPlacement | null,
): { open: boolean; placement: PanelPlacement | null } {
  if (isDockWindowOpen(api, def.id)) {
    if (listDockPanels(api).length <= 1) {
      return { open: true, placement: capturePanelPlacement(api, def.id, def) };
    }
    const placement = closeDockWindow(api, def.id, def);
    return { open: false, placement };
  }
  openDockWindow(api, def, rememberedPlacement);
  return { open: true, placement: rememberedPlacement ?? null };
}
