import { MAX_PROJECT_NAME_BYTES } from "@haptic/core";

/** The longest file or folder name every host's disk keeps (APFS, NTFS, ext4: 255), in UTF-8 bytes; the asset file-name rule caps by it. */
export { MAX_PROJECT_NAME_BYTES };
/**
 * The longest project path (below the project folder) every adapter accepts, in UTF-8 bytes. The disk's
 * own limit is on the whole path (macOS and iOS: 1,024 bytes), so this leaves room for the project
 * folder's own location; a longer path made on the web could never be opened or saved on desktop.
 */
export const MAX_PROJECT_PATH_BYTES = 512;

const utf8 = new TextEncoder();

/**
 * What a path means in any folder Haptic writes, a project's or the saved games': `""` and `"."` name
 * the root; empty and `.` segments (`a//b`, `./a`, `/a`, `a/`) are dropped; `..`, a backslash or a NUL
 * is refused, as is a name over `MAX_PROJECT_NAME_BYTES`. Returns the canonical path.
 */
export function canonicalRelativePath(path: string, allowRoot = false): string {
  if (path.includes("\\") || path.includes("\0")) {
    throw new Error(`Path holds a backslash or NUL, which no project file can: ${path}`);
  }
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) throw new Error(`Path escapes project root: ${path}`);
  if (parts.length === 0) {
    if (allowRoot) return "";
    throw new Error("Cannot mutate or read the project root as a file");
  }
  const long = parts.find((part) => utf8.encode(part).byteLength > MAX_PROJECT_NAME_BYTES);
  if (long) throw new Error(`The name "${long}" is longer than ${MAX_PROJECT_NAME_BYTES} bytes, which no project file can be.`);
  return parts.join("/");
}

/**
 * The one project path rule every adapter applies, so a path means the same file on every host:
 * `canonicalRelativePath`, and no path over `MAX_PROJECT_PATH_BYTES`. Validate before crossing a
 * native filesystem boundary.
 */
export function projectRelativePath(path: string, allowRoot = false): string {
  const canonical = canonicalRelativePath(path, allowRoot);
  if (utf8.encode(canonical).byteLength > MAX_PROJECT_PATH_BYTES) {
    throw new Error(`The path "${canonical}" is longer than ${MAX_PROJECT_PATH_BYTES} bytes, which no project file can be.`);
  }
  return canonical;
}

export function projectFolderName(name: string): string {
  projectRelativePath(name);
  if (name.includes("/")) throw new Error("Project name must be a single folder name");
  return name;
}

/** Why a write failed when the project folder itself is gone: named, so the person can put it back. */
export function projectFolderMissingMessage(folder: string): string {
  return `The project folder ${folder} is missing: it was deleted or moved outside Haptic. Nothing was saved there. Put the folder back, or close the project.`;
}

/** Listings in one order on every adapter: by name, in UTF-16 code unit order (not the disk's own). */
export function byName<T extends { name: string }>(entries: T[]): T[] {
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
