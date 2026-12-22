/**
 * Duplicating a Class gives the copy its own member ids, so member ids stay unique across the project and a copy
 * reparented under its original never declares a member twice (`member.duplicate_id`). Every reference inside the
 * copy to one of its own members (a Get, a Call, a dispatcher node, a function graph key, a custom event's node and
 * its wires) follows, as do its nodes bound to its own Class id.
 */

import { remapStoredId } from "./wrapped-ids";

type Json = unknown;

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The ids a Class document declares: its variables, functions, custom events and dispatchers, and the custom events
 * placed on its Event Graph without a member (their node id is their identity). An inherited event override names
 * its parent's event and declares nothing.
 */
export function declaredClassMemberIds(document: Json): string[] {
  if (!isRecord(document)) return [];
  const ids = new Set<string>();
  for (const member of Array.isArray(document.members) ? document.members : []) {
    if (!isRecord(member) || typeof member.id !== "string") continue;
    if (member.kind === "variable" || member.kind === "function" || member.kind === "event" || member.kind === "dispatcher") {
      ids.add(member.id);
    }
  }
  for (const node of Array.isArray(document.nodes) ? document.nodes : []) {
    if (!isRecord(node) || node.type !== "flow.event.custom" || typeof node.id !== "string") continue;
    const data = isRecord(node.data) ? node.data : {};
    if (data.eventQualifier === "Inherited" || data.componentId) continue;
    ids.add(node.id);
  }
  return [...ids];
}

/**
 * The member ids an Enum document or the field ids a Structure or Data Definition document declares. A member or field without one (name
 * identity) has none to renew. These ids are UUIDs, so a folder copy's values naming a copied Enum's members or keyed by
 * a copied Structure's or Data Definition's fields (Data Tree entry values and their `schema` snapshots included) follow
 * through `remapClassMemberIds`.
 */
export function declaredTypeMemberIds(document: Json): string[] {
  if (!isRecord(document)) return [];
  const rows = Array.isArray(document.members) ? document.members
    : (document.kind === "structure" || document.kind === "dataDefinition") && Array.isArray(document.fields) ? document.fields : [];
  return rows.flatMap((row) => isRecord(row) && typeof row.id === "string" && row.id && !row.id.startsWith("engine:") ? [row.id] : []);
}

/**
 * `value` with every id in `ids` replaced by its new id, wherever a string or an object key (as function graphs are
 * keyed) is one or wraps one (`unwrapId`: an Enum's pins, a pin's value, an override key), and every `classId` naming
 * `selfClass.from` replaced by `selfClass.to`. Returns `value` itself when nothing changes.
 */
export function remapClassMemberIds<T>(
  value: T,
  ids: ReadonlyMap<string, string>,
  selfClass?: { from: string; to: string },
): T {
  const walk = (entry: Json, key?: string): Json => {
    if (typeof entry === "string") {
      if (key === "classId" && selfClass && entry === selfClass.from) return selfClass.to;
      return remapStoredId(entry, "member", ids);
    }
    if (Array.isArray(entry)) {
      let changed = false;
      const next = entry.map((item) => {
        const mapped = walk(item);
        if (mapped !== item) changed = true;
        return mapped;
      });
      return changed ? next : entry;
    }
    if (!isRecord(entry)) return entry;
    // A Save Field node names a field of the project's default Save Game, which no copy of its Data Definition replaces.
    if (typeof entry.type === "string" && entry.type.startsWith("saveGame.")) return entry;
    let changed = false;
    const next: Record<string, Json> = {};
    for (const [field, item] of Object.entries(entry)) {
      const nextKey = remapStoredId(field, "member", ids);
      const mapped = walk(item, field);
      if (nextKey !== field || mapped !== item) changed = true;
      next[nextKey] = mapped;
    }
    return changed ? next : entry;
  };
  return walk(value) as T;
}
