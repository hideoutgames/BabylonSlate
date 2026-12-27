/**
 * The project's Animation Graphs as the Class graphs that use them see them: each one's Enum variables by name. Get and
 * Set Anim Graph Variable take the Enum of the variable they name from here (`anim-variable-nodes.ts`).
 */
import { isAnimGraphAssetType } from "@haptic/core";

export type AnimGraphCatalogEntry = { guid: string; enums: Readonly<Record<string, string>> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An Animation Graph's Enum variables, name to Enum guid, from its document or its header payload. */
export function animGraphEnumVariables(content: unknown): Record<string, string> {
  const enums: Record<string, string> = Object.create(null) as Record<string, string>;
  const variables = isRecord(content) && Array.isArray(content.variables) ? content.variables : [];
  for (const row of variables) {
    if (!isRecord(row) || row.typeId !== "enum" || typeof row.name !== "string" || typeof row.typeClassId !== "string" || !row.typeClassId) continue;
    const name = row.name.trim();
    if (name && !(name in enums)) enums[name] = row.typeClassId;
  }
  return enums;
}

/** Every Animation Graph of the project, an open tab's unsaved variables before its header's, sorted by guid. */
export function collectAnimGraphCatalog(
  assets: readonly { path: string; header: { guid: string; type: string; payload?: unknown } }[],
  documents: readonly { ref: { path: string }; content?: unknown }[] = [],
): AnimGraphCatalogEntry[] {
  const open = new Map(documents.flatMap((doc) => doc.content ? [[doc.ref.path, doc.content] as const] : []));
  return assets
    .filter((asset) => isAnimGraphAssetType(asset.header.type) && asset.header.guid)
    .map((asset) => ({ guid: asset.header.guid, enums: animGraphEnumVariables(open.get(asset.path) ?? asset.header.payload) }))
    .sort((a, b) => (a.guid < b.guid ? -1 : a.guid > b.guid ? 1 : 0));
}
