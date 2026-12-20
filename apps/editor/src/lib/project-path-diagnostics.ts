/**
 * Project files whose paths break on Windows, found in a project as it is on disk (made on another host, or arriving
 * from outside the editor): names that differ only by letter case in one folder, names Windows does not allow, and
 * paths over the portable length. The editor refuses to make any of them (`portablePathProblem`, the registry's path
 * reservation); a project that already holds them opens as it is, with a warning for each, and nothing is renamed.
 */
import { foldNameCase, MAX_PORTABLE_PATH_LENGTH, portableNameProblem, portablePathMessage } from "@haptic/core";
import type { AssetRegistry } from "@haptic/assets";
import type { Diagnostic } from "@haptic/scripting";

/** Two or more names in one folder that differ only by letter case: one name on macOS, Windows and iOS disks. */
export const PATH_CASE_COLLISION_CODE = "path.case_collision";
/** A name Windows does not allow: a forbidden character, a device name, a trailing period or space, over 255 characters. */
export const PATH_WINDOWS_NAME_CODE = "path.windows_name";
/** A path longer than the portable limit. */
export const PATH_TOO_LONG_CODE = "path.too_long";

/** The graph id the rows carry: they belong to no graph. */
export const PROJECT_FILES_GRAPH_ID = "project-files";

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Every path and every folder above it, once. */
function withFolders(paths: Iterable<string>): string[] {
  const all = new Set<string>();
  for (const path of paths) {
    for (let at = path; at; at = parentOf(at)) {
      if (all.has(at)) break;
      all.add(at);
    }
  }
  return [...all].sort();
}

/** One warning row per problem, in path order; `paths` are project paths (the folders above them are implied). */
export function projectPathDiagnostics(paths: Iterable<string>): Diagnostic[] {
  const entries = withFolders(paths);
  const rows: Diagnostic[] = [];
  const at = (path: string) => ({ severity: "warning" as const, assetGuid: path, graphId: PROJECT_FILES_GRAPH_ID });
  const groups = new Map<string, string[]>();
  for (const path of entries) {
    const key = `${foldNameCase(parentOf(path))}\u0000${foldNameCase(nameOf(path))}`;
    groups.set(key, [...(groups.get(key) ?? []), path]);
    const kind = portableNameProblem(nameOf(path));
    if (kind) rows.push({ ...at(path), code: PATH_WINDOWS_NAME_CODE, message: `${path}: ${portablePathMessage(path, { kind, name: nameOf(path) })}` });
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const names = group.map((path) => `"${nameOf(path)}"`).join(", ");
    rows.push({
      ...at(group[0]!), code: PATH_CASE_COLLISION_CODE,
      message: `${names} in ${parentOf(group[0]!) || "the project folder"} differ only by letter case, so they are one name on Windows, macOS and iOS and only one would survive a copy there. Rename all but one.`,
    });
  }
  // The shortest path over the limit stands for everything under it.
  for (const path of entries) {
    if (path.length <= MAX_PORTABLE_PATH_LENGTH || parentOf(path).length > MAX_PORTABLE_PATH_LENGTH) continue;
    rows.push({
      ...at(path), code: PATH_TOO_LONG_CODE,
      message: `The path ${path} is ${path.length} characters long, over the ${MAX_PORTABLE_PATH_LENGTH} that keep the project usable on Windows. Rename it, or move it nearer the top of the project.`,
    });
  }
  return rows.sort((a, b) => (a.assetGuid < b.assetGuid ? -1 : a.assetGuid > b.assetGuid ? 1 : a.code < b.code ? -1 : 1));
}

/** The project root's files as the registry indexes them: assets, Code sources, and files it could not list. */
export function projectRootFilePaths(registry: AssetRegistry): string[] {
  const root = registry.listRoots().find((entry) => entry.id === "project");
  if (!root) return [];
  const inRoot = (path: string) => path === root.pathPrefix || path.startsWith(`${root.pathPrefix}/`);
  const folders: string[] = [];
  const walk = (node: ReturnType<AssetRegistry["folderTree"]>) => {
    folders.push(node.path);
    for (const child of node.children) walk(child);
  };
  walk(registry.folderTree(root.id));
  return [
    ...registry.list({ rootId: root.id }).map((asset) => asset.path),
    ...[...registry.sourceFilePaths()].filter(inRoot),
    ...registry.listUnreadableAssets().map((entry) => entry.path).filter(inRoot),
    ...registry.listGuidConflicts().map((entry) => entry.path).filter(inRoot),
    // Folders hold no file of their own, but an empty one's name counts too.
    ...folders.filter((path) => path !== root.pathPrefix),
  ];
}
