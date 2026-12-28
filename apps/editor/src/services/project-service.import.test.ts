import { describe, expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { createEmptyProject } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { ProjectService } from "./project-service";

const picker = vi.hoisted(() => ({ files: [] as Array<{ name: string; bytes: Uint8Array }> }));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  pickImportFiles: async () => picker.files,
}));

describe("ProjectService web import", () => {
  it("removes the folder of a failed import, so the next import keeps the name", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const encode = (text: string) => new TextEncoder().encode(text);
    picker.files = [
      { name: "Imported/project.json", bytes: encode(JSON.stringify(createEmptyProject("Imported"))) },
      { name: "Imported/assets/notes.txt", bytes: encode("notes") },
    ];
    const write = storage.writeBinary.bind(storage);
    const failing = vi.spyOn(storage, "writeBinary").mockImplementation(async (path, bytes) => {
      if (path === "assets/notes.txt") throw new Error("Disk full");
      return write(path, bytes);
    });
    await expect(service.openProject("folder")).rejects.toThrow("Disk full");
    expect(await service.listProjects()).toEqual([]);

    failing.mockRestore();
    await service.openProject("folder");
    expect(storage.getCurrentFolder()?.name).toBe("Imported");
    expect(await storage.readText("assets/notes.txt")).toBe("notes");
  });

  it("imports a ZIP without its Git repository data, with Source Control Off", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const encode = (text: string) => new TextEncoder().encode(text);
    const project = createEmptyProject("Shared");
    project.settings.sourceControl = { ...project.settings.sourceControl, mode: "integrated", repositoryUrl: "https://git.example.test/team/shared.git" };
    picker.files = [{
      name: "Shared.zip",
      bytes: zipSync({
        "project.json": encode(JSON.stringify(project)),
        ".git/config": encode("[remote \"origin\"]\n\turl = https://git.example.test/team/shared.git\n"),
        ".git/objects/ab/cdef": encode("history"),
        "plugins/x/.git/HEAD": encode("ref: refs/heads/main\n"),
        ".gitignore": encode("layout.json\n"),
      }),
    }];
    const { document } = (await service.openProject("zip"))!;
    expect(document.settings.sourceControl.mode).toBe("off");
    expect(document.settings.sourceControl.repositoryUrl).toBe("");
    expect(await storage.exists(".git/config")).toBe(false);
    expect(await storage.exists(".git/objects/ab/cdef")).toBe(false);
    expect(await storage.exists("plugins/x/.git/HEAD")).toBe(false);
    expect(await storage.readText(".gitignore")).toBe("layout.json\n");
  });

  it("numbers an imported project past the names the project list shows, not only past folder names", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    const encode = (text: string) => new TextEncoder().encode(text);
    const pick = (name: string) => { picker.files = [{ name: `${name}/project.json`, bytes: encode(JSON.stringify(createEmptyProject(name))) }]; };
    pick("Shell");
    await service.openProject("folder");
    // Renamed: the list shows `Voyage`, the folder stays `Shell`.
    const renamed = JSON.parse(await storage.readText("project.json"));
    renamed.metadata.name = "Voyage";
    await storage.writeText("project.json", JSON.stringify(renamed));
    await service.closeProject();

    pick("voyage");
    const { document } = (await service.openProject("folder"))!;
    expect([storage.getCurrentFolder()?.name, document.metadata.name]).toEqual(["voyage 2", "voyage 2"]);
  });

  it("refuses a picked file that is not a ZIP by name, as an iOS picker offers any file", async () => {
    const service = new ProjectService(new MemoryStorageAdapter("documents"));
    picker.files = [{ name: "cover.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }];
    await expect(service.openProject("zip")).rejects.toThrow("Choose a .zip archive of a Haptic project.");
    expect(await service.listProjects()).toEqual([]);
  });
});
