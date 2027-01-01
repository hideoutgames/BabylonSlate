/** Containing folder of an asset path (`assets/Player/Jump.hasset` is in `assets/Player`). */
function assetFolder(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/**
 * Labels for a list of assets: a label another entry shares gets its folder after it, `Jump (assets/Player)`, or its
 * whole path when they share the folder too; a unique label, and an entry without a path, stay as they are. `path` is
 * written as given.
 */
export function assetListLabels(entries: readonly { label: string; path?: string }[]): string[] {
  const byLabel = new Map<string, number>();
  for (const entry of entries) byLabel.set(entry.label, (byLabel.get(entry.label) ?? 0) + 1);
  const folders = new Map<string, number>();
  for (const entry of entries) {
    if (byLabel.get(entry.label)! < 2 || !entry.path) continue;
    const key = `${entry.label}\n${assetFolder(entry.path)}`;
    folders.set(key, (folders.get(key) ?? 0) + 1);
  }
  return entries.map((entry) => {
    if (byLabel.get(entry.label)! < 2 || !entry.path) return entry.label;
    const folder = assetFolder(entry.path);
    const location = folder && folders.get(`${entry.label}\n${folder}`)! < 2 ? folder : entry.path;
    return `${entry.label} (${location})`;
  });
}
