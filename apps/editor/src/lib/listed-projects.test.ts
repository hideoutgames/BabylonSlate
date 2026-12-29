import { describe, expect, it } from "vitest";
import {
  filterListedProjects,
  listedProjectFromManifest,
  listedProjectsFromRecents,
  recentProjectsWithOpenedProject,
  sortListedProjects,
  type ListedProject,
} from "./listed-projects";

describe("listedProjectsFromRecents", () => {
  it("uses recents order and labels while keeping stored folder names", () => {
    const listed = listedProjectsFromRecents(
      [
        { id: "opfs:Game.hproject", name: "Pretty Game", tier: "opfs" },
        { id: "ext-1", name: "External", tier: "external" },
      ],
      [
        {
          id: "opfs:Game.hproject",
          name: "Game.hproject",
          tier: "opfs",
        },
      ],
    );
    expect(listed).toEqual([
      {
        id: "opfs:Game.hproject",
        name: "Game.hproject",
        tier: "opfs",
        label: "Pretty Game",
      },
      {
        id: "ext-1",
        name: "External",
        tier: "external",
        label: "External",
      },
    ]);
  });

  it("keeps createdAt and lastOpenedAt from recents", () => {
    const listed = listedProjectsFromRecents(
      [
        {
          id: "opfs:Game.hproject",
          name: "Pretty Game",
          tier: "opfs",
          lastOpenedAt: "2026-08-18T12:00:00.000Z",
          createdAt: "2026-03-15T12:00:00.000Z",
          appearance: { icon: "rocket", color: "lilac" },
        },
      ],
      [
        {
          id: "opfs:Game.hproject",
          name: "Game.hproject",
          tier: "opfs",
        },
      ],
    );
    expect(listed[0]).toMatchObject({
      id: "opfs:Game.hproject",
      name: "Game.hproject",
      label: "Pretty Game",
      lastOpenedAt: "2026-08-18T12:00:00.000Z",
      createdAt: "2026-03-15T12:00:00.000Z",
      appearance: { icon: "rocket", color: "lilac" },
    });
  });

  it("omits recents whose app storage folder was deleted outside the editor", () => {
    expect(
      listedProjectsFromRecents(
        [
          { id: "documents:Deleted", name: "Deleted", tier: "documents" },
          { id: "documents:Kept", name: "Kept", tier: "documents" },
          { id: "opfs:Gone", name: "Gone", tier: "opfs" },
          { id: "ext-1", name: "External", tier: "external" },
        ],
        [{ id: "documents:Kept", name: "Kept", tier: "documents" }],
      ).map((project) => project.id),
    ).toEqual(["documents:Kept", "ext-1"]);
  });
});

describe("listedProjectFromManifest", () => {
  const handle = { id: "opfs:Folder", name: "Folder", tier: "opfs" as const };

  it("takes the card's name, badge, creation date and source control from project.json", () => {
    expect(listedProjectFromManifest(handle, JSON.stringify({
      metadata: { name: "My Game", createdAt: "2026-03-15T12:00:00.000Z", appearance: { icon: "rocket", color: "lilac", coverFile: "cover.png" } },
      settings: { sourceControl: { mode: "integrated" } },
    }))).toEqual({
      ...handle, label: "My Game", createdAt: "2026-03-15T12:00:00.000Z",
      appearance: { icon: "rocket", color: "lilac", coverFile: "cover.png" }, sourceControl: true,
    });
  });

  it.each(["null", "{}", '{"metadata":{"name":"  ","createdAt":3,"appearance":"none"},"settings":{"sourceControl":{"mode":"off"}}}'])(
    "lists a project whose project.json says nothing usable by its folder name: %s", (manifest) => {
      expect(listedProjectFromManifest(handle, manifest)).toEqual({ ...handle, label: "Folder" });
    });
});

describe("recentProjectsWithOpenedProject", () => {
  it("preserves the edited project identity after reopening the original folder", () => {
    const result = recentProjectsWithOpenedProject(
      [{ id: "opfs:Original", name: "Old Label", tier: "opfs", lastOpenedAt: "2026-09-08" }],
      { id: "opfs:Original", name: "Original", tier: "opfs" },
      {
        name: "Edited Name", version: "0.0.0", createdAt: "2026-09-01", updatedAt: "2026-09-09",
        appearance: { icon: "mountain", color: "mint" },
      },
      "2026-09-09T12:00:00.000Z",
      true,
    );
    expect(result).toEqual([{
      id: "opfs:Original", name: "Edited Name", tier: "opfs", bookmark: null,
      createdAt: "2026-09-01", lastOpenedAt: "2026-09-09T12:00:00.000Z",
      appearance: { icon: "mountain", color: "mint" }, sourceControl: true,
    }]);
    expect(listedProjectsFromRecents(result, [
      { id: "opfs:Original", name: "Original", tier: "opfs" },
    ])[0]).toMatchObject({
      name: "Original", label: "Edited Name", appearance: { icon: "mountain", color: "mint" },
      sourceControl: true,
    });
  });

  it("keeps every project in app storage, and the 20 most recently opened chosen folders", () => {
    let recents: ReturnType<typeof recentProjectsWithOpenedProject> = [];
    const metadata = { name: "Game", version: "0.0.0", createdAt: "2026-09-01", updatedAt: "2026-09-09" };
    for (let index = 1; index <= 25; index += 1) {
      for (const tier of ["opfs", "external"] as const) {
        recents = recentProjectsWithOpenedProject(recents, { id: `${tier}:${index}`, name: "Game", tier }, metadata, "2026-09-09T12:00:00.000Z", false);
      }
    }
    const ids = (tier: string) => recents.filter((recent) => recent.tier === tier).map((recent) => recent.id);
    expect(ids("opfs")).toHaveLength(25);
    expect(ids("external")).toEqual(Array.from({ length: 20 }, (_, index) => `external:${25 - index}`));
  });
});

function project(
  name: string,
  tier: ListedProject["tier"],
  extras: Partial<ListedProject> = {},
): ListedProject {
  return { id: `${tier}:${name}`, name, tier, label: extras.label ?? name, ...extras };
}

describe("filterListedProjects", () => {
  const mixed = [
    project("Alpha.hproject", "opfs", { label: "Pretty Alpha" }),
    project("Beta.hproject", "external"),
  ];

  it("matches display label and folder name without requiring a query", () => {
    expect(filterListedProjects(mixed, { search: "", locationFilters: [] })).toEqual(
      mixed,
    );
    expect(
      filterListedProjects(mixed, { search: "pretty", locationFilters: [] }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["opfs:Alpha.hproject"]);
    expect(
      filterListedProjects(mixed, { search: "Beta.hpro", locationFilters: [] }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["external:Beta.hproject"]);
  });

  it("finds a project by the words of its name in another order", () => {
    expect(filterListedProjects(mixed, { search: "alpha pretty", locationFilters: [] }).map((entry) => entry.id)).toEqual(["opfs:Alpha.hproject"]);
  });

  it("keeps every location when filters are empty and hides Chosen folder when asked", () => {
    expect(
      filterListedProjects(mixed, {
        search: "",
        locationFilters: ["on-this-device"],
      }).map((entry) => entry.id),
    ).toEqual(["opfs:Alpha.hproject"]);
    expect(
      filterListedProjects(mixed, {
        search: "",
        locationFilters: ["chosen-folder"],
      }).map((entry) => entry.id),
    ).toEqual(["external:Beta.hproject"]);
  });
});

describe("sortListedProjects", () => {
  it("sorts by display name and treats missing dates as oldest", () => {
    const zebra = project("zebra.hproject", "opfs", { label: "Zebra" });
    const alpha = project("alpha.hproject", "opfs", {
      label: "Alpha",
      lastOpenedAt: "2026-08-18T12:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const mid = project("mid.hproject", "opfs", {
      label: "Mid",
      lastOpenedAt: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-03-01T00:00:00.000Z",
    });
    const ids = (mode: Parameters<typeof sortListedProjects>[1]) =>
      sortListedProjects([zebra, alpha, mid], mode).map((entry) => entry.label);

    expect(ids("name-asc")).toEqual(["Alpha", "Mid", "Zebra"]);
    expect(ids("name-desc")).toEqual(["Zebra", "Mid", "Alpha"]);
    expect(ids("last-opened-desc")).toEqual(["Alpha", "Mid", "Zebra"]);
    expect(ids("last-opened-asc")).toEqual(["Zebra", "Mid", "Alpha"]);
    expect(ids("created-desc")).toEqual(["Mid", "Alpha", "Zebra"]);
    expect(ids("created-asc")).toEqual(["Zebra", "Alpha", "Mid"]);
  });
});
