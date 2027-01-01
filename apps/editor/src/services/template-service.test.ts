import { describe, expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { decodeProjectZip } from "@haptic/assets";
import { createEmptyProject } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { importTemplateArchive } from "./template-service";

const library = vi.hoisted(() => ({ storage: null as MemoryStorageAdapter | null }));
vi.mock("@haptic/vfs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/vfs")>();
  return { ...actual, createTemplateStorage: async () => library.storage! };
});

describe("Add Template", () => {
  it("stores a ZIP in the library without its Git repository data", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Templates");
    library.storage = storage;
    const encode = (text: string) => new TextEncoder().encode(text);
    await importTemplateArchive("Shared.zip", zipSync({
      "project.json": encode(JSON.stringify(createEmptyProject("Shared"))),
      ".git/config": encode("[remote \"origin\"]\n\turl = https://git.example.test/author/shared.git\n"),
      ".git/objects/ab/cdef": encode("history"),
      "plugins/x/.git/HEAD": encode("ref: refs/heads/main\n"),
      ".gitignore": encode("layout.json\n"),
    }));

    const paths = decodeProjectZip(await storage.readBinary("Shared.zip")).map((file) => file.path);
    expect(paths).toEqual([".gitignore", "project.json"]);
  });

  it("refuses a ZIP with two names that differ only by case, naming both, and keeps nothing of it", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Templates");
    library.storage = storage;
    const text = new TextEncoder().encode("{}");
    await expect(importTemplateArchive("Pair.zip", zipSync({
      "project.json": new TextEncoder().encode(JSON.stringify(createEmptyProject("Pair"))), "assets/Hero.hasset": text, "assets/hero.hasset": text,
    }))).rejects.toThrow('"assets/Hero.hasset" and "assets/hero.hasset" differ only by case');
    expect(await storage.exists("Pair.zip")).toBe(false);
  });

  it("names a template added from a project backup after the project", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Templates");
    library.storage = storage;
    await importTemplateArchive("My_Game-Project.zip", zipSync({
      "project.json": new TextEncoder().encode(JSON.stringify(createEmptyProject("My Game"))),
    }));
    expect(await storage.exists("My_Game.zip")).toBe(true);
  });
});
