import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectFolderHandle } from "@haptic/core";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { ProjectService } from "../services/project-service";
import { useProjectList } from "./use-project-list";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { createEmptyProject, type ProjectStorage } from "@haptic/core";

let derived: ProjectStorage;
beforeEach(async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("__haptic_derived__");
  derived = storage;
});

const PROJECTS: ProjectFolderHandle[] = [
  { id: "opfs:Web", name: "Web", tier: "opfs" },
  { id: "documents:Local", name: "Local", tier: "documents" },
  { id: "node:/picked/Picked", name: "Picked", tier: "external" },
];

describe("useProjectList recordRecent", () => {
  it("lets the project open when this device's settings could not be read, and so are not written", async () => {
    const settingsStore = new MemoryAppSettingsStore();
    vi.spyOn(settingsStore, "update").mockRejectedValue(new Error("EBUSY"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result } = renderHook(() => useProjectList({ projectService: {} as ProjectService, settingsStore, route: "home", ensureDerived: async () => derived }));
    await expect(result.current.recordRecent(PROJECTS[2]!, createEmptyProject("Picked").metadata, false)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe("useProjectList removeListedProject", () => {
  it.each([
    [PROJECTS[0]!, 1, ["documents:Local", "node:/picked/Picked"]],
    [PROJECTS[1]!, 1, ["opfs:Web", "node:/picked/Picked"]],
    [PROJECTS[2]!, 0, ["opfs:Web", "documents:Local"]],
  ] as const)("drops the recent of %o and deletes its storage %i time(s)", async (handle, deletes, remaining) => {
    const settingsStore = new MemoryAppSettingsStore();
    await settingsStore.update((settings) => {
      settings.recents = PROJECTS.map((project) => ({
        id: project.id,
        name: project.name,
        tier: project.tier,
        lastOpenedAt: "2026-11-06T00:00:00.000Z",
        bookmark: null,
      }));
    });
    const deleteListedProject = vi.fn(async () => {});
    const projectService = {
      listProjects: vi.fn(async () => PROJECTS.filter((project) => project.tier !== "external")),
      describeStoredProject: vi.fn(async () => null),
      needsReconnect: vi.fn(async () => false),
      deleteListedProject,
    } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));

    await act(() => result.current.actions.removeListedProject(handle));

    expect(deleteListedProject).toHaveBeenCalledTimes(deletes);
    if (deletes) expect(deleteListedProject).toHaveBeenCalledWith(handle);
    expect((await settingsStore.load()).recents.map((recent) => recent.id)).toEqual(remaining);
  });

  it("reads the list again without a deleted project when this device's settings could not be read", async () => {
    const settingsStore = new MemoryAppSettingsStore();
    vi.spyOn(settingsStore, "update").mockRejectedValue(new Error("EBUSY"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const listProjects = vi.fn(async () => []);
    const projectService = { listProjects, needsReconnect: vi.fn(async () => false), deleteListedProject: vi.fn(async () => {}) } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));

    await act(() => result.current.actions.removeListedProject(PROJECTS[1]!));
    expect(listProjects).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    // Remove From List changes nothing but the settings, so there it fails.
    await expect(result.current.actions.removeListedProject(PROJECTS[2]!)).rejects.toThrow("EBUSY");
    warn.mockRestore();
  });

  it("reads the list again with an edited project when this device's settings could not be read, and says so", async () => {
    const settingsStore = new MemoryAppSettingsStore();
    vi.spyOn(settingsStore, "update").mockRejectedValue(new Error("EBUSY"));
    const listProjects = vi.fn(async () => []);
    const projectService = { listProjects, needsReconnect: vi.fn(async () => false), updateListedProject: vi.fn(async () => undefined) } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));
    await act(async () => {
      await expect(result.current.actions.updateListedProject(PROJECTS[1]!, { name: "Renamed" })).rejects.toThrow("EBUSY");
    });
    expect(listProjects).toHaveBeenCalledOnce();
  });

  it("lists every project in app storage, one never opened from here by its project.json, but no folder that is not a project", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const never = await storage.openDocumentsProject("Cloned");
    await storage.writeText("project.json", JSON.stringify({ metadata: { name: "My Clone" } }));
    const damaged = await storage.openDocumentsProject("Damaged");
    await storage.writeText("project.json", "{ not json");
    await storage.openDocumentsProject("Backups");
    await storage.writeText("notes.txt", "not a project");
    const opened = await storage.openDocumentsProject("Opened");
    await storage.writeText("project.json", "{}");
    await storage.releaseFolder();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const settingsStore = new MemoryAppSettingsStore();
    await settingsStore.update((settings) => {
      settings.recents = [{ id: opened.id, name: "Opened Before", tier: "documents", lastOpenedAt: "2026-11-06T00:00:00.000Z", bookmark: null }];
    });
    const projectService = new ProjectService(storage);
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));

    await act(() => result.current.refreshProjectList());
    expect(result.current.listedProjects.map((project) => [project.id, project.label])).toEqual([
      [opened.id, "Opened Before"], [never.id, "My Clone"], [damaged.id, "Damaged"],
    ]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();

    // Its card deletes it, which frees its name.
    await act(() => result.current.actions.removeListedProject(never));
    expect(result.current.listedProjects.map((project) => project.id)).toEqual([opened.id, damaged.id]);
    expect((await storage.listProjects()).map((project) => project.name)).not.toContain("Cloned");
  });

  it("keeps the recent when deleting fails, so the card stays for another try", async () => {
    const settingsStore = new MemoryAppSettingsStore();
    await settingsStore.update((settings) => {
      settings.recents = [{ id: "documents:Local", name: "Local", tier: "documents", lastOpenedAt: "2026-11-06T00:00:00.000Z", bookmark: null }];
    });
    const projectService = {
      listProjects: vi.fn(async () => [PROJECTS[1]!]),
      needsReconnect: vi.fn(async () => false),
      deleteListedProject: vi.fn(async () => { throw new Error("busy"); }),
    } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));

    await expect(act(() => result.current.actions.removeListedProject(PROJECTS[1]!))).rejects.toThrow("busy");
    expect((await settingsStore.load()).recents.map((recent) => recent.id)).toEqual(["documents:Local"]);
  });
});

describe("useProjectList recent pictures", () => {
  it("keeps a recent's picture in derived storage, not in app settings, and drops it with the recent", async () => {
    const settingsStore = new MemoryAppSettingsStore();
    const handle = PROJECTS[0]!;
    const projectService = {
      listProjects: vi.fn(async () => [handle]),
      describeStoredProject: vi.fn(async () => null),
      needsReconnect: vi.fn(async () => false),
      deleteListedProject: vi.fn(async () => {}),
    } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));
    const image = "data:image/webp;base64,UklGRg==";
    const metadata = { ...createEmptyProject("Web").metadata, appearance: { icon: "box", color: "mint", coverFile: "cover.webp" as const, image } };

    await act(() => result.current.recordRecent(handle, metadata, false));
    const [recent] = (await settingsStore.load()).recents;
    expect(recent!.appearance).toEqual({ icon: "box", color: "mint", coverFile: "cover.webp" });
    expect(JSON.stringify(await settingsStore.load())).not.toContain("UklGRg");
    const [copy] = await derived.readdir("recent-covers");
    expect(Array.from(await derived.readBinary(`recent-covers/${copy!.name}`))).toEqual([0x52, 0x49, 0x46, 0x46]);

    await act(() => result.current.refreshProjectList());
    expect(result.current.listedProjects[0]!.appearance).toMatchObject({ coverFile: "cover.webp", image });

    await act(() => result.current.actions.removeListedProject(handle));
    expect(await derived.readdir("recent-covers")).toEqual([]);
  });

  it.each([
    ["a long Japanese name", { id: `opfs:${"\u5192".repeat(28)}`, name: "\u5192".repeat(28), tier: "opfs" }],
    ["a folder path in Cyrillic", { id: `node:/home/anna/${"\u0414\u043e\u043a\u0443\u043c\u0435\u043d\u0442\u044b/".repeat(6)}Game`, name: "Game", tier: "documents" }],
  ] as const)("records, shows and removes the picture of a project with %s", async (_what, handle) => {
    const settingsStore = new MemoryAppSettingsStore();
    const projectService = {
      listProjects: vi.fn(async () => [handle]),
      describeStoredProject: vi.fn(async () => null),
      needsReconnect: vi.fn(async () => false),
      deleteListedProject: vi.fn(async () => {}),
    } as unknown as ProjectService;
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));
    const image = "data:image/webp;base64,UklGRg==";
    const metadata = { ...createEmptyProject(handle.name).metadata, appearance: { icon: "box", color: "mint", coverFile: "cover.webp" as const, image } };

    await act(() => result.current.recordRecent(handle, metadata, false));
    await act(() => result.current.refreshProjectList());
    expect(result.current.listedProjects.map((project) => [project.id, project.appearance?.image])).toEqual([[handle.id, image]]);

    await act(() => result.current.actions.removeListedProject(handle));
    expect(await derived.readdir("recent-covers")).toEqual([]);
    expect((await settingsStore.load()).recents).toEqual([]);
  });

  it("records the recent when its picture's copy cannot be written, so the project still opens", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const settingsStore = new MemoryAppSettingsStore();
    const projectService = {} as unknown as ProjectService;
    vi.spyOn(derived, "writeBinary").mockRejectedValue(new Error("Storage is full"));
    const { result } = renderHook(() => useProjectList({ projectService, settingsStore, route: "home", ensureDerived: async () => derived }));
    const metadata = { ...createEmptyProject("Web").metadata, appearance: { icon: "box", color: "mint", image: "data:image/webp;base64,UklGRg==" } };

    await act(() => result.current.recordRecent(PROJECTS[0]!, metadata, false));
    expect((await settingsStore.load()).recents.map((recent) => recent.id)).toEqual(["opfs:Web"]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
