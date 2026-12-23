import {
  fnv1a,
  normalizeProjectAppearance,
  projectCoverDataUrl,
  projectCoverFromDataUrl,
  storedProjectAppearance,
  type ProjectAppearance,
  type ProjectFolderHandle,
  type ProjectMetadata,
  type ProjectStorage,
  type StorageTier,
} from "@haptic/core";
import type { EngineSettings } from "@haptic/vfs";

export type ListedProject = ProjectFolderHandle & {
  /** Display name from recents / metadata; folder `name` stays the I/O identity. */
  label: string;
  lastOpenedAt?: string;
  createdAt?: string;
  appearance?: ProjectAppearance;
  /** Project settings enable source control (cached in recents). */
  sourceControl?: boolean;
};

export type UpdateListedProjectOptions = {
  name: string;
  /** Omit to preserve the current badge; supply icon/color without image and coverFile to remove a photo. */
  appearance?: ProjectAppearance;
};

/** Chosen folders the list keeps; Open brings an older one back. Projects in app storage are never dropped: they can only be reached here. */
export const MAX_EXTERNAL_RECENTS = 20;

/** Cache metadata before entering the editor without changing the folder identity. */
export function recentProjectsWithOpenedProject(
  recents: EngineSettings["recents"],
  handle: ProjectFolderHandle,
  metadata: ProjectMetadata,
  lastOpenedAt: string,
  sourceControl: boolean,
): EngineSettings["recents"] {
  let external = 0;
  return [
    {
      id: handle.id,
      name: metadata.name,
      tier: handle.tier,
      lastOpenedAt,
      createdAt: metadata.createdAt,
      bookmark: handle.tier === "external" ? handle.id : null,
      // The picture stays out of app settings; `syncRecentProjectCover` keeps a copy in derived storage.
      ...(metadata.appearance ? { appearance: storedProjectAppearance(metadata.appearance) } : {}),
      sourceControl,
    },
    ...recents.filter((recent) => recent.id !== handle.id),
  ].filter((recent) => recent.tier !== "external" || ++external <= MAX_EXTERNAL_RECENTS);
}

/**
 * Derived-storage file holding a recent project's picture, so Homepage shows it without opening the folder. Named by a
 * hash: an id holds the folder's name or whole path, which can be longer than a file name may be.
 */
export function recentProjectCoverPath(id: string): string {
  return `recent-covers/${[0, 1, 2, 3].map((index) => fnv1a(`${index}:${id}`)).join("")}`;
}

/** Writes the recent's picture copy from `appearance.image`, or removes it when there is none. */
export async function syncRecentProjectCover(derived: ProjectStorage, id: string, appearance: ProjectAppearance | undefined): Promise<void> {
  const cover = appearance?.image ? projectCoverFromDataUrl(appearance.image) : null;
  const path = recentProjectCoverPath(id);
  if (cover) {
    await derived.mkdir("recent-covers", true);
    await derived.writeBinary(path, cover.bytes);
  } else if (await derived.exists(path)) {
    await derived.remove(path);
  }
}

/** Moves a recent's picture copy to the project's new folder id, as `moveRecentProject` moves its entry. */
export async function moveRecentProjectCover(derived: ProjectStorage, from: string, to: string): Promise<void> {
  const [source, target] = [recentProjectCoverPath(from), recentProjectCoverPath(to)];
  if (await derived.exists(source)) {
    await derived.writeBinary(target, await derived.readBinary(source));
    await derived.remove(source);
  } else if (await derived.exists(target)) {
    await derived.remove(target);
  }
}

/** Listed projects with each recent's picture loaded from derived storage; a missing copy shows the icon. */
export async function withRecentProjectCovers(derived: ProjectStorage, projects: ListedProject[]): Promise<ListedProject[]> {
  return Promise.all(projects.map(async (project) => {
    const file = project.appearance?.coverFile;
    if (!file) return project;
    try {
      const bytes = await derived.readBinary(recentProjectCoverPath(project.id));
      return { ...project, appearance: { ...project.appearance!, image: projectCoverDataUrl(file, bytes) } };
    } catch {
      return project;
    }
  }));
}

/**
 * Removing a project in the app's own storage (browser storage, App Documents,
 * the desktop Projects Folder) deletes it; a chosen folder only leaves the list.
 */
export function removeDeletesProject(tier: StorageTier): boolean {
  return tier !== "external";
}

/** The recents that can still be opened, in their order. Stored projects no recent names are listed from their `project.json`. */
export function listedProjectsFromRecents(
  recents: Array<{
    id: string;
    name: string;
    tier: ProjectFolderHandle["tier"];
    lastOpenedAt?: string;
    createdAt?: string;
    appearance?: ProjectAppearance;
    sourceControl?: boolean;
  }>,
  stored: ProjectFolderHandle[],
): ListedProject[] {
  const byId = new Map(stored.map((project) => [project.id, project]));
  // Storage enumerates every app-owned folder, so a missing one was deleted (e.g. in Files); external folders cannot be enumerated.
  return recents.filter((recent) => recent.tier === "external" || byId.has(recent.id)).map((recent) => {
    const handle = byId.get(recent.id) ?? {
      id: recent.id,
      name: recent.name,
      tier: recent.tier,
    };
    return {
      ...handle,
      label: recent.name,
      ...(recent.lastOpenedAt ? { lastOpenedAt: recent.lastOpenedAt } : {}),
      ...(recent.createdAt ? { createdAt: recent.createdAt } : {}),
      ...(recent.appearance ? { appearance: recent.appearance } : {}),
      ...(recent.sourceControl ? { sourceControl: true } : {}),
    };
  });
}

/** A stored project with no recent (a clone that never opened, a folder added outside Haptic), from its `project.json` text. */
export function listedProjectFromManifest(handle: ProjectFolderHandle, manifest: string): ListedProject {
  const raw = JSON.parse(manifest) as { metadata?: Partial<Record<keyof ProjectMetadata, unknown>>; settings?: { sourceControl?: { mode?: unknown } } } | null;
  const { name, createdAt, appearance: storedAppearance } = raw?.metadata ?? {};
  const appearance = normalizeProjectAppearance(storedAppearance);
  const sourceControl = raw?.settings?.sourceControl?.mode;
  return {
    ...handle,
    label: typeof name === "string" && name.trim() ? name.trim() : handle.name,
    ...(typeof createdAt === "string" ? { createdAt } : {}),
    ...(appearance ? { appearance: storedProjectAppearance(appearance) } : {}),
    ...(typeof sourceControl === "string" && sourceControl !== "off" ? { sourceControl: true } : {}),
  };
}

export type HomepageProjectLocationFilter = "on-this-device" | "chosen-folder";

export type HomepageProjectSortMode =
  | "name-asc"
  | "name-desc"
  | "last-opened-desc"
  | "last-opened-asc"
  | "created-desc"
  | "created-asc";

export const HOMEPAGE_PROJECT_SORT_OPTIONS: ReadonlyArray<{
  mode: HomepageProjectSortMode;
  label: string;
}> = [
  { mode: "name-asc", label: "Name A–Z" },
  { mode: "name-desc", label: "Name Z–A" },
  { mode: "last-opened-desc", label: "Last Opened (Newest)" },
  { mode: "last-opened-asc", label: "Last Opened (Oldest)" },
  { mode: "created-desc", label: "Created (Newest)" },
  { mode: "created-asc", label: "Created (Oldest)" },
];

function locationFilterForTier(
  tier: StorageTier,
): HomepageProjectLocationFilter {
  return tier === "external" ? "chosen-folder" : "on-this-device";
}

function matchesListedProjectSearch(
  project: ListedProject,
  search: string,
): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const haystacks = [project.label, project.name];
  return haystacks.some((value) => value.toLowerCase().includes(query));
}

export function filterListedProjects(
  projects: ListedProject[],
  options: {
    search: string;
    locationFilters: HomepageProjectLocationFilter[];
  },
): ListedProject[] {
  const filters = options.locationFilters;
  return projects.filter((project) => {
    if (
      filters.length > 0 &&
      !filters.includes(locationFilterForTier(project.tier))
    ) {
      return false;
    }
    return matchesListedProjectSearch(project, options.search);
  });
}

const NAME_COMPARE: Intl.CollatorOptions = { sensitivity: "base" };

function compareProjectNames(left: ListedProject, right: ListedProject): number {
  const byLabel = left.label.localeCompare(
    right.label,
    undefined,
    NAME_COMPARE,
  );
  if (byLabel !== 0) return byLabel;
  const byName = left.name.localeCompare(
    right.name,
    undefined,
    NAME_COMPARE,
  );
  if (byName !== 0) return byName;
  return left.id.localeCompare(right.id);
}

function dateMs(iso: string | undefined): number {
  if (!iso) return 0;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
}

export function sortListedProjects(
  projects: readonly ListedProject[],
  mode: HomepageProjectSortMode,
): ListedProject[] {
  return [...projects].sort((left, right) => {
    let primary = 0;
    switch (mode) {
      case "name-asc":
      case "name-desc":
        primary = compareProjectNames(left, right);
        if (mode === "name-desc") primary = -primary;
        break;
      case "last-opened-asc":
      case "last-opened-desc":
        primary = dateMs(left.lastOpenedAt) - dateMs(right.lastOpenedAt);
        if (mode === "last-opened-desc") primary = -primary;
        break;
      case "created-asc":
      case "created-desc":
        primary = dateMs(left.createdAt) - dateMs(right.createdAt);
        if (mode === "created-desc") primary = -primary;
        break;
    }
    if (primary !== 0) return primary;
    const byName = compareProjectNames(left, right);
    if (byName !== 0) return byName;
    return left.id.localeCompare(right.id);
  });
}
