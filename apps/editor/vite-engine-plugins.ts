import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { zipSync } from "fflate";
import type { Plugin } from "vite";
import { BUILT_IN_PLUGIN_GUIDS } from "@haptic/assets/engine-content";
import { leftOutOfPackage } from "@haptic/assets/package-files";

interface TreeFile {
  path: string;
  data: Uint8Array;
}

/** A bundled plugin's files, but for those its package would leave out (`leftOutOfPackage`): a `.DS_Store` or a key beside it never ships. */
function readTree(dir: string, prefix = ""): TreeFile[] {
  const out: TreeFile[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (leftOutOfPackage(rel, entry.isDirectory())) continue;
    if (entry.isDirectory()) {
      out.push(...readTree(abs, rel));
    } else if (entry.isFile()) {
      out.push({ path: rel, data: new Uint8Array(readFileSync(abs)) });
    }
  }
  return out;
}

function readHassetHeader(bytes: Uint8Array): {
  type?: string;
  guid?: string;
  name?: string;
  engineVersion?: string;
  chunks?: Array<{ locator: { inline?: { offset: number; length: number } } }>;
} {
  if (bytes.byteLength < 12) return {};
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== "HAPT") return {};
  const headerLen = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(8, true);
  const json = new TextDecoder().decode(bytes.subarray(12, 12 + headerLen));
  try {
    return JSON.parse(json) as {
      type?: string;
      guid?: string;
      name?: string;
      engineVersion?: string;
      chunks?: Array<{ locator: { inline?: { offset: number; length: number } } }>;
    };
  } catch {
    return {};
  }
}

/** Part objects end in an extension every host serves as bytes; see `emitAddressableFile`. */
export const CONTENT_PART_EXTENSION = ".bin";

/** Preserve the file address space while making every ordinary catalog/chunk read a whole HTTP object. */
function emitAddressableFile(file: TreeFile, publicDir: string) {
  const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const boundaries = new Set([0, file.data.byteLength]);
  if (file.path.endsWith(".hasset")) {
    const header = readHassetHeader(file.data);
    if (!header.guid || file.data.byteLength < 12) throw new Error(`Invalid engine asset: ${file.path}`);
    const headerEnd = 12 + new DataView(file.data.buffer, file.data.byteOffset, file.data.byteLength).getUint32(8, true);
    if (headerEnd > file.data.byteLength) throw new Error(`Truncated engine asset header: ${file.path}`);
    boundaries.add(12);
    boundaries.add(headerEnd);
    for (const chunk of header.chunks ?? []) {
      if (!chunk.locator.inline) continue;
      const start = headerEnd + chunk.locator.inline.offset;
      const end = start + chunk.locator.inline.length;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < headerEnd || end < start || end > file.data.byteLength) {
        throw new Error(`Invalid engine asset chunk: ${file.path}`);
      }
      boundaries.add(start);
      boundaries.add(end);
    }
  }
  const points = [...boundaries].sort((a, b) => a - b);
  const parts = points.slice(1).map((end, index) => {
    const offset = points[index]!;
    const bytes = file.data.subarray(offset, end);
    const sha256 = hash(bytes);
    // The extension is required: Capacitor's iOS scheme handler answers any path without one with index.html.
    const output = `content/${sha256}${CONTENT_PART_EXTENSION}`;
    writeFileSync(path.join(publicDir, output), bytes);
    return { offset, length: bytes.byteLength, file: output, sha256 };
  });
  return { path: file.path, size: file.data.byteLength, revision: hash(file.data), parts };
}

function pluginSettingsOf(files: TreeFile[]) {
  const settings = files
    .filter((file) => file.path.endsWith(".hasset"))
    .map((file) => ({ file, header: readHassetHeader(file.data) }))
    .filter((entry) => entry.header.type === "PluginSettings")
    .sort((a, b) => a.file.path.length - b.file.path.length)[0];
  if (!settings?.header.guid) {
    throw new Error("Engine plugin folder is missing PluginSettings");
  }
  return settings as typeof settings & { header: { guid: string } };
}

function packPluginZip(files: TreeFile[]): Uint8Array {
  const settings = pluginSettingsOf(files);
  const record: Record<string, Uint8Array> = {};
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    if (file.path === "plugin.json" || file.path.endsWith("/plugin.json")) {
      continue;
    }
    record[file.path] = file.data;
  }
  const manifest = {
    kind: "plugin",
    guid: settings.header.guid,
    name: settings.header.name ?? settings.header.guid,
    engineVersion: settings.header.engineVersion ?? "0.0.0",
    version: 1,
  };
  record["plugin.json"] = new TextEncoder().encode(`${JSON.stringify(manifest)}\n`);
  // Local noon: fflate DOS dates use local getters; UTC midnight 1980 fails west of UTC.
  return zipSync(record, { level: 6, mtime: new Date(1980, 0, 1, 12, 0, 0) });
}

/**
 * Emit lightweight catalogs and immutable payload objects; ZIPs remain explicit export downloads. `plugins` lists the
 * archives; built-in plugins have none and appear only in `files`.
 */
export function enginePluginsVitePlugin(options: {
  sourceDir: string;
  publicDir: string;
}): Plugin {
  async function packAll(): Promise<void> {
    mkdirSync(options.publicDir, { recursive: true });
    mkdirSync(path.join(options.publicDir, "content"), { recursive: true });
    let ids: string[];
    try {
      ids = readdirSync(options.sourceDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch {
      ids = [];
    }
    const index: Array<{ id: string; file: string }> = [];
    const catalogFiles: Array<ReturnType<typeof emitAddressableFile>> = [];
    for (const id of ids) {
      const files = readTree(path.join(options.sourceDir, id));
      if (files.length === 0) continue;
      // A built-in plugin (Engine Content) is never exported or installed as an archive, so it ships no `.hplugin`:
      // its bytes would only double the app bundle. It is served from the catalog parts alone.
      if (!BUILT_IN_PLUGIN_GUIDS.has(pluginSettingsOf(files).header.guid)) {
        const file = `${id}.hplugin`;
        writeFileSync(path.join(options.publicDir, file), packPluginZip(files));
        index.push({ id, file });
      }
      for (const entry of files) catalogFiles.push(emitAddressableFile({ ...entry, path: `${id}/${entry.path}` }, options.publicDir));
    }
    writeFileSync(
      path.join(options.publicDir, "index.json"),
      `${JSON.stringify({ version: 1, plugins: index, files: catalogFiles })}\n`,
    );
    // Parts are immutable and content-addressed: drop only those the new index no longer lists, after it is written.
    const listed = new Set(catalogFiles.flatMap((file) => file.parts.map((part) => path.basename(part.file))));
    for (const name of readdirSync(path.join(options.publicDir, "content"))) {
      if (!listed.has(name)) rmSync(path.join(options.publicDir, "content", name), { recursive: true, force: true });
    }
  }

  return {
    name: "haptic-engine-plugins",
    // Pack during config resolution so the dev server's publicDir whitelist
    // snapshot (built before configureServer) includes the generated
    // index.json and *.hplugin files.
    async configResolved() {
      await packAll();
    },
    configureServer(server) {
      const sourceRoot = path.resolve(options.sourceDir);
      server.watcher.add(sourceRoot);
      // Rebuild the catalog and payload objects when an engine plugin changes.
      server.watcher.on("all", (_event, file) => {
        const changed = path.resolve(file);
        if (changed !== sourceRoot && !changed.startsWith(`${sourceRoot}${path.sep}`)) return;
        packAll().catch((error: unknown) => {
          server.config.logger.error(
            `Engine plugin catalog rebuild failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      });
    },
  };
}
