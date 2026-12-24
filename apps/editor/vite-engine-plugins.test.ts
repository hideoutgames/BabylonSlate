import { EventEmitter } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { enginePluginsVitePlugin } from "./vite-engine-plugins";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("enginePluginsVitePlugin", () => {
  it("packs engine plugins during config resolution so the dev public-file snapshot sees them", async () => {
    const dest = mkdtempSync(join(tmpdir(), "engine-plugins-"));
    try {
      const plugin = enginePluginsVitePlugin({
        sourceDir: join(REPO_ROOT, "engine-plugins"),
        publicDir: dest,
      });
      await (plugin.configResolved as () => Promise<void>)();
      const files = readdirSync(dest);
      expect(files).toContain("index.json");
      const index = JSON.parse(readFileSync(join(dest, "index.json"), "utf8")) as {
        version: number; plugins: Array<{ id: string; file: string }>;
        files: Array<{ path: string; parts: Array<{ file: string }> }>;
      };
      expect(index.plugins.length).toBeGreaterThan(0);
      for (const entry of index.plugins) {
        expect(files).toContain(entry.file);
      }
      for (const file of index.files) {
        expect(file.parts.length).toBeGreaterThan(0);
        for (const part of file.parts) {
          // Capacitor's iOS handler serves index.html for any path without an extension.
          expect(part.file).toMatch(/^content\/[a-f0-9]{64}\.bin$/);
          expect(readFileSync(join(dest, part.file)).byteLength).toBeGreaterThan(0);
        }
      }
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it("serves built-in Engine Content from catalog parts only, with no archive", async () => {
    const dest = mkdtempSync(join(tmpdir(), "engine-plugins-builtin-"));
    try {
      const plugin = enginePluginsVitePlugin({ sourceDir: join(REPO_ROOT, "engine-plugins"), publicDir: dest });
      await (plugin.configResolved as () => Promise<void>)();
      const index = JSON.parse(readFileSync(join(dest, "index.json"), "utf8")) as {
        plugins: Array<{ id: string; file: string }>; files: Array<{ path: string }>;
      };
      expect(index.plugins.map((entry) => entry.id)).not.toContain("engine-content");
      expect(readdirSync(dest)).not.toContain("engine-content.hplugin");
      // Other bundled plugins keep their archives.
      expect(index.plugins.map((entry) => entry.id)).toContain("starter-content");
      expect(index.files.map((file) => file.path)).toContain("engine-content/assets/Fonts/Onest.hasset");
      expect(index.files.some((file) => file.path.startsWith("engine-content/assets/.blobs/"))).toBe(true);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it("gives every emitted file an extension", async () => {
    // Capacitor's iOS scheme handler (CapacitorRouter.route in @capacitor/ios) answers any path whose last segment has
    // no extension with the app's index.html, so an extension-less file is unreadable in the iOS app.
    const dest = mkdtempSync(join(tmpdir(), "engine-plugins-extensions-"));
    try {
      await (enginePluginsVitePlugin({ sourceDir: join(REPO_ROOT, "engine-plugins"), publicDir: dest }).configResolved as () => Promise<void>)();
      const files = readdirSync(dest, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(dest, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
      expect(files.length).toBeGreaterThan(2);
      expect(files.filter((file) => !/\.[A-Za-z0-9]+$/.test(file.slice(file.lastIndexOf("/") + 1)))).toEqual([]);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it("leaves out the files a plugin's package leaves out, in the archive and the catalog", async () => {
    const root = mkdtempSync(join(tmpdir(), "engine-plugins-private-"));
    try {
      const sourceDir = join(root, "source");
      const publicDir = join(root, "public");
      cpSync(join(REPO_ROOT, "engine-plugins/starter-content"), join(sourceDir, "starter-content"), { recursive: true });
      mkdirSync(join(sourceDir, "starter-content/.idea"));
      for (const name of [".DS_Store", ".env", "signing.p12", "assets/.DS_Store", ".idea/workspace.xml"]) writeFileSync(join(sourceDir, "starter-content", name), "private");
      await (enginePluginsVitePlugin({ sourceDir, publicDir }).configResolved as () => Promise<void>)();
      const index = JSON.parse(readFileSync(join(publicDir, "index.json"), "utf8")) as { files: Array<{ path: string }> };
      const packed = Object.keys(unzipSync(new Uint8Array(readFileSync(join(publicDir, "starter-content.hplugin")))));
      for (const paths of [packed, index.files.map((file) => file.path.slice("starter-content/".length))]) {
        expect(paths).toContain("starter-content.plugin.hasset");
        expect(paths.filter((path) => /DS_Store|env$|p12$|idea/.test(path))).toEqual([]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("removes part objects a rebuilt catalog no longer lists", async () => {
    const root = mkdtempSync(join(tmpdir(), "engine-plugins-stale-"));
    try {
      const publicDir = join(root, "public");
      mkdirSync(join(publicDir, "content"), { recursive: true });
      const stale = "a".repeat(64);
      writeFileSync(join(publicDir, "content", stale), "old part without an extension");
      const plugin = enginePluginsVitePlugin({ sourceDir: join(REPO_ROOT, "engine-plugins"), publicDir });
      await (plugin.configResolved as () => Promise<void>)();
      const index = JSON.parse(readFileSync(join(publicDir, "index.json"), "utf8")) as {
        files: Array<{ parts: Array<{ file: string }> }>;
      };
      const listed = new Set(index.files.flatMap((file) => file.parts.map((part) => part.file)));
      const present = readdirSync(join(publicDir, "content")).map((name) => `content/${name}`);
      expect(present).not.toContain(`content/${stale}`);
      expect(new Set(present)).toEqual(listed);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rebuilds the catalog when a watched engine plugin file changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "engine-plugins-watch-"));
    try {
      const sourceDir = join(root, "source");
      const publicDir = join(root, "public");
      cpSync(join(REPO_ROOT, "engine-plugins"), sourceDir, { recursive: true });
      const plugin = enginePluginsVitePlugin({ sourceDir, publicDir });
      await (plugin.configResolved as () => Promise<void>)();
      const watcher = Object.assign(new EventEmitter(), { add: () => undefined });
      const errors: string[] = [];
      (plugin.configureServer as (server: unknown) => void)({
        watcher,
        config: { logger: { error: (message: string) => errors.push(message) } },
      });
      const [id] = readdirSync(sourceDir);
      const added = join(sourceDir, id!, "notes.txt");
      writeFileSync(added, "notes");
      watcher.emit("all", "add", added);
      await new Promise((resolve) => setImmediate(resolve));
      const index = JSON.parse(readFileSync(join(publicDir, "index.json"), "utf8")) as {
        files: Array<{ path: string }>;
      };
      expect(errors).toEqual([]);
      expect(index.files.map((file) => file.path)).toContain(`${id}/notes.txt`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
