import {
  isInputAssetType,
  normalizeInputAssetPayload,
} from "@haptic/core";

/** Open documents win so unsaved dimension changes update graph pins immediately. */
export function inputAssetCatalog(
  assets: readonly {
    path: string;
    header: { guid: string; name: string; type: string; payload?: unknown };
  }[],
  documents: readonly { ref: { path: string }; content?: unknown }[] = [],
) {
  return assets.flatMap((asset) => {
    if (!isInputAssetType(asset.header.type)) return [];
    const content =
      documents.find((doc) => doc.ref.path === asset.path)?.content ??
      asset.header.payload;
    return [
      {
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
        valueType: normalizeInputAssetPayload(asset.header.type, content)
          .valueType,
      },
    ];
  });
}

/** Containing folder of an asset path, as Place Actors shows it (`assets/Player/Jump.hasset` → `assets/Player`). */
function assetFolder(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/**
 * Labels for a list of Input assets: a label another entry shares gets ` · <folder>` (its path when the folder is
 * shared too), as Place Actors tells same-named assets apart; a unique label stays as it is.
 */
export function inputAssetLabels(entries: readonly { label: string; path?: string }[]): string[] {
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
    return `${entry.label} · ${location}`;
  });
}
