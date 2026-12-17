import { unzipSync, zipSync } from "fflate";
import type { ProjectStorage, ProjectDocument } from "@haptic/core";
import { stableStringify } from "./bytes";

export type ManifestKind = "project" | "plugin";

export interface ProjectTreeFile {
  path: string;
  data: Uint8Array;
}

export interface HprojectManifest {
  kind: ManifestKind;
  guid: string;
  name: string;
  engineVersion: string;
  version: number;
  startupScene?: string;
  [key: string]: unknown;
}

export const PROJECT_MANIFEST_FILE = "project.json";
export const PLUGIN_MANIFEST_FILE = "plugin.json";
export const LAYOUT_FILE = "layout.json";
export const ASSETS_DIR = "assets";
export const BLOBS_DIR = "assets/.blobs";
export const PLUGINS_DIR = "plugins";

/**
 * Directory backend: read/write project tree through ProjectStorage.
 */
export async function writeProjectTree(
  storage: ProjectStorage,
  files: ProjectTreeFile[],
  /** Called after each file is written. */
  onFileWritten?: () => void,
): Promise<void> {
  for (const file of files) {
    const dir = file.path.includes("/")
      ? file.path.slice(0, file.path.lastIndexOf("/"))
      : "";
    if (dir) {
      await storage.mkdir(dir, true);
    }
    await storage.writeBinary(file.path, file.data);
    onFileWritten?.();
  }
}

export async function readProjectTree(
  storage: ProjectStorage,
  root = "",
  /** Folders with one of these names are left out, unread, at any depth. */
  skipFolders: ReadonlySet<string> = new Set(),
): Promise<ProjectTreeFile[]> {
  const out: ProjectTreeFile[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await storage.readdir(dir || ".");
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDir) {
        if (skipFolders.has(entry.name)) continue;
        await walk(path);
      } else {
        out.push({ path, data: await storage.readBinary(path) });
      }
    }
  }

  await walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * fflate DOS dates use local getters; UTC midnight 1980 fails west of UTC.
 * Local noon stays in 1980–2099 and keeps encoded bytes golden-stable.
 */
export const SAFE_ZIP_MTIME = new Date(1980, 0, 1, 12, 0, 0);

/**
 * Zip backend: encode a project tree to a zip (Export Project download).
 * Uses a fixed mtime so encoded bytes are golden-stable.
 */
export function encodeProjectZip(files: ProjectTreeFile[]): Uint8Array {
  const record: Record<string, Uint8Array> = {};
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    record[file.path] = file.data;
  }
  return zipSync(record, { level: 6, mtime: SAFE_ZIP_MTIME });
}

export function decodeProjectZip(bytes: Uint8Array): ProjectTreeFile[] {
  const record = unzipSync(bytes);
  return Object.entries(record)
    .map(([path, data]) => ({ path, data }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * A Git repository's own data: history, Large File Storage objects and a config that can hold
 * credentials in its remote URLs. Never part of a project's files.
 */
const GIT_REPOSITORY_FOLDERS: ReadonlySet<string> = new Set([".git"]);

/**
 * Export Project: directory tree → zip bytes (ignores derived data by construction). The backup
 * holds the project's own files only: no `.git` folder, at the root or inside a plugin or
 * extension. `.gitignore` and `.gitattributes` are project files and stay.
 */
export async function exportProjectZip(
  storage: ProjectStorage,
  snapshot?: ProjectDocument,
): Promise<Uint8Array> {
  const files = await readProjectTree(storage, "", GIT_REPOSITORY_FOLDERS);
  if (snapshot) {
    const manifest = files.find((file) => file.path === PROJECT_MANIFEST_FILE);
    if (!manifest) throw new Error("Project manifest is missing");
    manifest.data = new TextEncoder().encode(stableStringify({
      ...JSON.parse(new TextDecoder().decode(manifest.data)), ...snapshot,
    }));
  }
  return encodeProjectZip(files);
}

/**
 * Rewrite only project name and identity when instantiating from a template (§7.1).
 * A project names itself in `metadata.name`; a plugin manifest keeps its top-level `name`.
 */
export function rewriteProjectIdentity(
  files: ProjectTreeFile[],
  options: { guid: string; name: string },
): ProjectTreeFile[] {
  return files.map((file) => {
    if (file.path !== PROJECT_MANIFEST_FILE && file.path !== PLUGIN_MANIFEST_FILE) {
      return file;
    }
    const json = JSON.parse(new TextDecoder().decode(file.data)) as Record<
      string,
      unknown
    >;
    json.guid = options.guid;
    if (file.path === PLUGIN_MANIFEST_FILE) json.name = options.name;
    if (json.metadata && typeof json.metadata === "object") {
      const metadata = json.metadata as Record<string, unknown>;
      metadata.name = options.name;
      metadata.updatedAt = new Date().toISOString();
    }
    return {
      path: file.path,
      data: new TextEncoder().encode(stableStringify(json)),
    };
  });
}

/** Copy a template tree into destination storage with a new name/guid. */
export async function createProjectFromTemplate(options: {
  templateFiles: ProjectTreeFile[];
  destination: ProjectStorage;
  guid: string;
  name: string;
  /** Called after each template file is written; one call per entry of `templateFiles`. */
  onFileWritten?: () => void;
}): Promise<void> {
  const rewritten = rewriteProjectIdentity(options.templateFiles, {
    guid: options.guid,
    name: options.name,
  });
  await writeProjectTree(options.destination, rewritten, options.onFileWritten);
}
