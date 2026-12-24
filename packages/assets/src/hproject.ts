import { unzipSync, zipSync } from "fflate";
import { DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, mapWithConcurrency, type ProjectStorage, type ProjectDocument } from "@haptic/core";
import { stableStringify } from "./bytes";
import { FOLDER_MARKER_NAME } from "./registry-types";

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

/** Files of a tree read or written at once: each call costs milliseconds, more over a network or a native bridge. */
const TREE_CONCURRENCY = 8;

/**
 * Refuses a tree holding two file or folder paths that differ only by case: the macOS and Windows disks keep
 * one name for both, so writing them would silently leave one file with the other's bytes.
 */
function refuseCaseOnlyPairs(files: readonly ProjectTreeFile[]): void {
  const seen = new Map<string, string>();
  for (const { path } of files) {
    const parts = path.split("/");
    for (let depth = 1; depth <= parts.length; depth++) {
      const prefix = parts.slice(0, depth).join("/");
      const key = prefix.toLowerCase();
      const other = seen.get(key);
      if (other === undefined) seen.set(key, prefix);
      else if (other !== prefix) {
        const [first, second] = [other.split("/"), prefix.split("/")];
        // Name the outermost segment that differs: the folder, when two folders collide.
        const at = first.findIndex((part, index) => part !== second[index]);
        const a = first.slice(0, at + 1).join("/");
        const b = second.slice(0, at + 1).join("/");
        throw new Error(`"${a}" and "${b}" differ only by case, so they would be one file on macOS and Windows. Rename one of them, then try again.`);
      }
    }
  }
}

/**
 * Writes the files, several at a time, `project.json` after every other: a project that has it is complete. The folders
 * are created first, one after another, as some hosts create a second one of a name for two writes that need it at once.
 */
export async function writeProjectTree(
  storage: ProjectStorage,
  files: ProjectTreeFile[],
  /** Called after each file is written. */
  onFileWritten?: () => void,
): Promise<void> {
  refuseCaseOnlyPairs(files);
  // A path given twice has its last bytes, and is written once.
  files = [...new Map(files.map((file) => [file.path, file])).values()];
  const folders = new Set(files.map(({ path }) => path.slice(0, Math.max(0, path.lastIndexOf("/")))));
  for (const folder of folders) if (folder) await storage.mkdir(folder, true);
  const write = async (file: ProjectTreeFile) => {
    await storage.writeBinary(file.path, file.data);
    onFileWritten?.();
  };
  const isManifest = ({ path }: ProjectTreeFile) => path === PROJECT_MANIFEST_FILE;
  await mapWithConcurrency(files.filter((file) => !isManifest(file)), TREE_CONCURRENCY, write);
  for (const manifest of files.filter(isManifest)) await write(manifest);
}

export async function readProjectTree(
  storage: ProjectStorage,
  root = "",
  /** Entries this holds for are left out, unread, at any depth: a folder with everything in it. */
  skip?: (path: string, isDir: boolean) => boolean,
): Promise<ProjectTreeFile[]> {
  const paths: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await storage.readdir(dir || ".");
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (skip?.(path, entry.isDir)) continue;
      if (entry.isDir) {
        await walk(path);
      } else {
        paths.push(path);
      }
    }
  }

  await walk(root);
  const out: ProjectTreeFile[] = [];
  await mapWithConcurrency(paths, TREE_CONCURRENCY, async (path) => { out.push({ path, data: await storage.readBinary(path) }); });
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

/**
 * An entry's path as `fflate` gives it, with a UTF-8 name read as one. A ZIP can write UTF-8 without the flag that
 * marks it (macOS Finder does), and `fflate` reads such a name byte for byte.
 */
export function zipEntryPath(name: string): string {
  if (!/^[\0-\xff]*[\x80-\xff][\0-\xff]*$/.test(name)) return name;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(name, (char) => char.charCodeAt(0)));
  } catch {
    return name;
  }
}

export function decodeProjectZip(bytes: Uint8Array): ProjectTreeFile[] {
  const record = unzipSync(bytes);
  return Object.entries(record)
    .map(([name, data]) => ({ path: zipEntryPath(name), data }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Whether a file or folder name is a Git repository's own data: the `.git` folder with its history, Large File Storage
 * objects and a config that can hold credentials in its remote URLs, or a `.git` file (a submodule's or worktree's
 * pointer), in any case, as a disk that ignores case reads them. Never part of a project's files; `.gitignore` and
 * `.gitattributes` are.
 */
export function isGitRepositoryEntry(name: string): boolean {
  return name.toLowerCase() === ".git";
}

function entryName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** `files` without a Git repository's data at any depth (`isGitRepositoryEntry`). */
export function withoutGitRepositoryData(files: ProjectTreeFile[]): ProjectTreeFile[] {
  return files.filter((file) => !file.path.split("/").some(isGitRepositoryEntry));
}

/** Private keys and signing files, by the names key tools give them. */
const PRIVATE_KEY_FILE = /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|\.(?:pem|key|p12|pfx|mobileprovision)$/i;

/**
 * The files a plugin or extension folder ships in its package. Left out, unread, as they may hold credentials or only
 * matter on this disk: every file and folder whose name starts with a dot (`.git`, `.env`, `.npmrc`, `.DS_Store`),
 * except the content store `assets/.blobs` and the markers that keep empty content folders, and private key files.
 */
export async function readPackageTree(storage: ProjectStorage, folderPath: string): Promise<ProjectTreeFile[]> {
  return readProjectTree(storage, folderPath, (path, isDir) => {
    const name = entryName(path);
    if (name.startsWith(".")) return isDir ? path !== `${folderPath}/${BLOBS_DIR}` : name !== FOLDER_MARKER_NAME;
    return !isDir && PRIVATE_KEY_FILE.test(name);
  });
}

/**
 * Export Project: directory tree → zip bytes (ignores derived data by construction). The backup
 * holds the project's own files only: no Git repository data, at the root or inside a plugin or
 * extension.
 */
export async function exportProjectZip(
  storage: ProjectStorage,
  snapshot?: ProjectDocument,
): Promise<Uint8Array> {
  const files = await readProjectTree(storage, "", (path) => isGitRepositoryEntry(entryName(path)));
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
 * A project's Source Control starts Off, as a new project's does: the template's repository is not the new
 * project's, and it brings no Git history.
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
    if (file.path === PROJECT_MANIFEST_FILE && json.settings && typeof json.settings === "object") {
      (json.settings as Record<string, unknown>).sourceControl = { ...DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS };
    }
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

/** Copy a template tree, without its Git repository data, into destination storage with a new name/guid. */
export async function createProjectFromTemplate(options: {
  templateFiles: ProjectTreeFile[];
  destination: ProjectStorage;
  guid: string;
  name: string;
  /** Called after each template file is written; one call per entry of `templateFiles` that is not Git data. */
  onFileWritten?: () => void;
}): Promise<void> {
  const rewritten = rewriteProjectIdentity(withoutGitRepositoryData(options.templateFiles), {
    guid: options.guid,
    name: options.name,
  });
  await writeProjectTree(options.destination, rewritten, options.onFileWritten);
}
