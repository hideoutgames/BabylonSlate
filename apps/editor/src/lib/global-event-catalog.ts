import {
  GLOBAL_EVENT_ASSET_TYPE,
  normalizeGlobalEventPayload,
  type GlobalEventField,
} from "@haptic/core";

/** One Global Event as graphs see it: its asset guid, event name and fields in order. */
export interface GlobalEventCatalogEntry {
  guid: string;
  name: string;
  fields: GlobalEventField[];
}

/**
 * Every Global Event in the project (enabled plugins' included, as the registry lists them), sorted by name: an open
 * tab's unsaved document first, else the header snapshot saved with the asset, so nothing needs loading.
 */
export function collectGlobalEventCatalog(
  assets: readonly { path: string; header: { guid: string; type: string; name: string; payload?: unknown } }[],
  documents: readonly { ref: { path: string }; content?: unknown }[] = [],
): GlobalEventCatalogEntry[] {
  const open = new Map(documents.map((doc) => [doc.ref.path, doc.content]));
  const entries: GlobalEventCatalogEntry[] = [];
  for (const asset of assets) {
    if (asset.header.type !== GLOBAL_EVENT_ASSET_TYPE || !asset.header.guid) continue;
    const payload = normalizeGlobalEventPayload(open.get(asset.path) ?? asset.header.payload, asset.header.name);
    entries.push({ guid: asset.header.guid, name: payload.name, fields: payload.fields });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name) || a.guid.localeCompare(b.guid));
}

/** A Global Event's fields as the `pins` rows its nodes keep (signature rows, `GraphClassMemberPin` shaped). */
export function globalEventNodePins(fields: readonly GlobalEventField[]): Array<GlobalEventField & { direction: "in" }> {
  return fields.map((field) => ({ ...field, direction: "in" as const }));
}
