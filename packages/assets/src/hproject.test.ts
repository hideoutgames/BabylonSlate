import { describe, expect, it, vi } from "vitest";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { createDefaultScene, createEmptyProject, normalizeProjectSettings, SCENE_SCHEMA_VERSION } from "@haptic/core";
import { readGoldenBinary, writeGoldenBinary } from "@haptic/test-kit";
import { decodeAssetDocument, encodeAssetDocument } from "./asset-document";
import {
  createProjectFromTemplate,
  decodeProjectZip,
  encodeProjectZip,
  exportProjectZip,
  zipEntryPath,
  readProjectTree,
  rewriteProjectIdentity,
  writeProjectTree,
} from "./hproject";
import { bytesEqual } from "./test-support/bytes";
import { createEmptyProjectFiles } from "./test-support/project-files";

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const UPDATE = process.env.UPDATE_GOLDENS === "1";

describe("hproject codec", () => {
  it("round-trips directory ↔ zip byte-identically for sorted trees", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Demo.hproject");
    // Pinned so the golden bytes do not change with each engine release.
    const engineVersion = "0.0.0";
    const files = createEmptyProjectFiles({
      guid: "proj-1",
      name: "Demo",
    });
    files.push({
      path: "assets/readme.txt",
      data: new TextEncoder().encode("hello"),
    });
    // The golden carries a real asset so the container covers the shape the
    // editor actually writes, not just manifests.
    files.push({
      path: "assets/main.scene.hasset",
      data: await encodeAssetDocument({
        type: "Scene",
        name: "main.scene",
        guid: "00000000-0000-4000-8000-00000000scene".slice(0, 36),
        version: SCENE_SCHEMA_VERSION,
        payload: { ...createDefaultScene("2d") },
      }, { engineVersion }),
    });
    await writeProjectTree(storage, files);

    const fromDir = await readProjectTree(storage);
    const zip = encodeProjectZip(fromDir);
    const fromZip = decodeProjectZip(zip);
    expect(fromZip.map((f) => f.path)).toEqual(fromDir.map((f) => f.path));
    for (let i = 0; i < fromDir.length; i++) {
      expect(bytesEqual(fromDir[i]!.data, fromZip[i]!.data)).toBe(true);
    }

    expect(bytesEqual(zip, encodeProjectZip(fromZip))).toBe(true);

    const relative = "__fixtures__/demo.hproject.zip";
    if (UPDATE) {
      writeGoldenBinary(FIXTURE_DIR, relative, zip);
    }
    const golden = readGoldenBinary(FIXTURE_DIR, relative);
    expect(bytesEqual(zip, golden)).toBe(true);

    const sceneFromGolden = decodeProjectZip(golden).find(
      (f) => f.path === "assets/main.scene.hasset",
    );
    expect(await decodeAssetDocument(sceneFromGolden!.data)).toMatchObject({
      version: SCENE_SCHEMA_VERSION,
      payload: createDefaultScene("2d"),
    });
  });

  it("preserves the requested backend and shading in an exported project snapshot", async () => {
    const source = new MemoryStorageAdapter();
    await source.openDocumentsProject("Rendering.hproject");
    await writeProjectTree(
      source,
      createEmptyProjectFiles({ guid: "rendering", name: "Rendering" }),
    );
    const snapshot = createEmptyProject("Rendering", {
      render: { mode: "cel" },
    });
    const manifest = decodeProjectZip(await exportProjectZip(source, snapshot)).find(
      (file) => file.path === "project.json",
    )!;
    const reopened = JSON.parse(new TextDecoder().decode(manifest.data));
    expect(normalizeProjectSettings(reopened.settings).render).toMatchObject({
      mode: "cel",
    });
  });

  it("rejects a full backup when a subtree cannot be listed", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Backup");
    await writeProjectTree(storage, createEmptyProjectFiles({ guid: "backup", name: "Backup" }));
    await storage.writeText("assets/source.txt", "must be included");
    const readdir = storage.readdir.bind(storage);
    vi.spyOn(storage, "readdir").mockImplementation(async (path) => {
      if (path === "assets") throw new Error("Provider is offline");
      return readdir(path);
    });
    await expect(exportProjectZip(storage)).rejects.toThrow("Provider is offline");
  });

  it("copies a tree several files at a time, creating each folder once first and project.json last", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Tree");
    const calls: string[] = [];
    let running = 0, most = 0;
    const track = (name: "mkdir" | "writeBinary" | "readBinary") => {
      const call = (storage[name] as (...args: unknown[]) => Promise<unknown>).bind(storage);
      vi.spyOn(storage, name).mockImplementation((async (path: string, ...args: unknown[]) => {
        calls.push(`${name} ${path}`);
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        try { return await call(path, ...args); } finally { running -= 1; }
      }) as never);
    };
    for (const name of ["mkdir", "writeBinary", "readBinary"] as const) track(name);
    const files = ["project.json", ...Array.from({ length: 12 }, (_, index) => `assets/${index}.hasset`), "assets/Deep/a.hasset"]
      .map((path) => ({ path, data: new TextEncoder().encode(path) }));
    let written = 0;
    await writeProjectTree(storage, files, () => { written += 1; });
    expect(written).toBe(files.length);
    expect(calls.slice(0, 2)).toEqual(["mkdir assets", "mkdir assets/Deep"]);
    expect(calls.filter((call) => call.startsWith("mkdir"))).toHaveLength(2);
    expect(calls.at(-1)).toBe("writeBinary project.json");
    expect(most).toBe(8);
    most = 0;
    const read = await readProjectTree(storage);
    expect(most).toBe(8);
    expect(read).toEqual([...files].sort((a, b) => a.path.localeCompare(b.path)));
  });

  it("exports no Git repository data, at the root or inside a plugin, yet keeps the Git ignore and attributes files", async () => {
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("Backup");
    const text = (value: string) => new TextEncoder().encode(value);
    await writeProjectTree(storage, [
      ...createEmptyProjectFiles({ guid: "backup", name: "Backup" }),
      { path: ".git/config", data: text("[remote \"origin\"]\n\turl = https://example.com/repo.git\n") },
      { path: ".git/objects/ab/cdef", data: text("history") },
      { path: ".git/lfs/objects/12/34/1234", data: text("lfs") },
      { path: "plugins/pack/.git/HEAD", data: text("ref: refs/heads/main\n") },
      // A submodule's or worktree's pointer file, and a folder on a disk that ignores case.
      { path: "plugins/module/.git", data: text("gitdir: ../../.git/modules/module\n") },
      { path: "plugins/cased/.GIT/config", data: text("private") },
      { path: ".gitignore", data: text("layout.json\n") },
      { path: ".gitattributes", data: text("*.hasset binary\n") },
      { path: "assets/git.notes.hasset", data: text("asset") },
    ]);

    const paths = decodeProjectZip(await exportProjectZip(storage)).map((file) => file.path);

    expect(paths.filter((path) => path.split("/").some((part) => part.toLowerCase() === ".git"))).toEqual([]);
    expect(paths).toEqual(expect.arrayContaining([".gitignore", ".gitattributes", "assets/git.notes.hasset", "project.json"]));
  });

  it("parameterises manifest kind for plugins", () => {
    const files = createEmptyProjectFiles({
      kind: "plugin",
      guid: "plug-1",
      name: "MyPlugin",
    });
    expect(files.some((f) => f.path === "plugin.json")).toBe(true);
    expect(files.some((f) => f.path === "layout.json")).toBe(false);
  });

  it("creates a project from a template rewriting only name and guid", async () => {
    const template = createEmptyProjectFiles({
      guid: "template-guid",
      name: "Template",
    });
    const dest = new MemoryStorageAdapter("documents");
    await dest.openDocumentsProject("FromTemplate.hproject");
    let written = 0;
    await createProjectFromTemplate({
      templateFiles: template,
      destination: dest,
      guid: "new-guid",
      name: "FromTemplate.hproject",
      onFileWritten: () => written++,
    });
    // One report per file, so a caller's progress counts every file.
    expect(written).toBe(template.length);
    const tree = await readProjectTree(dest);
    const manifest = JSON.parse(
      new TextDecoder().decode(
        tree.find((f) => f.path === "project.json")!.data,
      ),
    ) as { guid: string; name?: string; metadata: { name: string } };
    expect(manifest.guid).toBe("new-guid");
    expect(manifest.metadata.name).toBe("FromTemplate.hproject");
    expect(manifest.name).toBeUndefined();
  });

  it.each([
    [["assets/Hero.hasset", "assets/hero.hasset"], '"assets/Hero.hasset" and "assets/hero.hasset"'],
    [["Assets/a.hasset", "assets/b.hasset"], '"Assets" and "assets"'],
  ])("writes nothing from a tree holding two paths that differ only by case: %j", async (paths, named) => {
    const dest = new MemoryStorageAdapter("documents");
    await dest.openDocumentsProject("Cased");
    const files = [{ path: "project.json", data: new TextEncoder().encode("{}") }, ...paths.map((path) => ({ path, data: new TextEncoder().encode(path) }))];
    await expect(writeProjectTree(dest, files)).rejects.toThrow(`${named} differ only by case, so they would be one file on macOS and Windows. Rename one of them, then try again.`);
    expect(await dest.readdir("")).toEqual([]);
  });

  it("creates a project from a template without its Git repository data, with Source Control Off and the other settings kept", async () => {
    const text = (value: string) => new TextEncoder().encode(value);
    const project = createEmptyProject("Template");
    project.settings.sourceControl = { ...project.settings.sourceControl, mode: "integrated", repositoryUrl: "https://git.example.test/author/template.git", branch: "art" };
    project.settings.twoD = { ...project.settings.twoD, pixelsPerUnit: 32 };
    const template = [
      ...createEmptyProjectFiles({ guid: "template-guid", name: "Template" }).filter((file) => file.path !== "project.json"),
      { path: "project.json", data: text(JSON.stringify({ ...project, guid: "template-guid" })) },
      { path: ".git/config", data: text("[remote \"origin\"]\n\turl = https://git.example.test/author/template.git\n") },
      { path: ".git/objects/ab/cdef", data: text("history") },
      { path: "plugins/x/.git/HEAD", data: text("ref: refs/heads/main\n") },
      // A gitlink: a worktree's `.git` is a file.
      { path: "plugins/y/.git", data: text("gitdir: ../../.git/modules/y\n") },
      { path: ".gitignore", data: text("layout.json\n") },
      { path: ".gitattributes", data: text("*.hasset binary\n") },
    ];
    const dest = new MemoryStorageAdapter("documents");
    await dest.openDocumentsProject("Fresh");
    await createProjectFromTemplate({ templateFiles: template, destination: dest, guid: "new-guid", name: "Fresh" });

    const tree = await readProjectTree(dest);
    expect(tree.map((file) => file.path).filter((path) => path.split("/").includes(".git"))).toEqual([]);
    expect(tree.map((file) => file.path)).toEqual(expect.arrayContaining([".gitignore", ".gitattributes"]));
    const settings = JSON.parse(new TextDecoder().decode(tree.find((file) => file.path === "project.json")!.data)).settings;
    expect(settings.sourceControl).toEqual({ mode: "off", repositoryUrl: "", branch: "main", lockOnEdit: "ask", releaseLocksAfterPush: true });
    expect(settings.twoD.pixelsPerUnit).toBe(32);
  });

  it("rewriteProjectIdentity renames a plugin manifest at its top level and leaves non-manifest files intact", () => {
    const files = [
      {
        path: "assets/x.txt",
        data: new TextEncoder().encode("keep"),
      },
      ...createEmptyProjectFiles({ kind: "plugin", guid: "old", name: "Old" }),
    ];
    const rewritten = rewriteProjectIdentity(files, {
      guid: "new",
      name: "New",
    });
    expect(
      new TextDecoder().decode(
        rewritten.find((f) => f.path === "assets/x.txt")!.data,
      ),
    ).toBe("keep");
    expect(JSON.parse(new TextDecoder().decode(rewritten.find((f) => f.path === "plugin.json")!.data)))
      .toMatchObject({ guid: "new", name: "New" });
  });
});

describe("zipEntryPath", () => {
  // `fflate` gives an unmarked name one character for each byte.
  const bytes = (...values: number[]) => String.fromCharCode(...values);

  it("reads an unmarked UTF-8 name and leaves a name in another encoding as it was", () => {
    expect(zipEntryPath(`assets/Gr${bytes(0xc3, 0xb6, 0xc3, 0x9f)}e.hasset`)).toBe("assets/Größe.hasset");
    // "Größe" in CP437 or Latin-1 is not UTF-8.
    expect(zipEntryPath(`assets/Gr${bytes(0x94, 0xe1)}e.hasset`)).toBe(`assets/Gr${bytes(0x94, 0xe1)}e.hasset`);
    expect(zipEntryPath("assets/Größe.hasset")).toBe("assets/Größe.hasset");
    expect(zipEntryPath("assets/木.hasset")).toBe("assets/木.hasset");
  });

  it("never makes a parent folder or a separator out of bytes that only encode one the long way", () => {
    const dots = `${bytes(0xc0, 0xae, 0xc0, 0xae)}${bytes(0xc0, 0xaf)}evil.txt`;
    expect(zipEntryPath(dots)).toBe(dots);
  });
});
