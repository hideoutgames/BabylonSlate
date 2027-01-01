import { CODE_ASSET_TYPE, formatMemberName } from "@haptic/core";
import type { HassetHeader } from "./hasset";

/** A member or pin of a Code header: its id ends in the name its source gives it (`code:takeHP`, `code:takeHP:byHP`). */
type NamedRow = { id?: unknown; name?: unknown; pins?: unknown; implementsInterface?: unknown };

/** The name graphs show for a row's source name; its own name when it has none (a Return Value, an unlabelled value). */
function shownName(row: NamedRow): unknown {
  const source = typeof row.id === "string" && row.id.startsWith("code:") ? row.id.slice(row.id.lastIndexOf(":") + 1) : "";
  return /^[\p{L}_$]/u.test(source) ? formatMemberName(source) : row.name;
}

function withSourceNames(rows: unknown): unknown {
  if (!Array.isArray(rows)) return rows;
  let changed = false;
  const next = (rows as NamedRow[]).map((row) => {
    // An interface function's implementation has the interface's name and pins, which its source does not give.
    if (typeof row !== "object" || row === null || row.implementsInterface) return row;
    const name = shownName(row);
    const pins = withSourceNames(row.pins);
    if (name === row.name && pins === row.pins) return row;
    changed = true;
    return { ...row, name, ...(row.pins === undefined ? {} : { pins }) };
  });
  return changed ? next : rows;
}

/**
 * A Code asset's header with the names graphs show for its methods, fields, dispatchers and their inputs made from the
 * names its source gives them, which the ids hold. The compiled class is named from its source on every compile, and a
 * graph's nodes take their names from this header, so a name stored at the last save is never read: the two agree
 * however long ago the asset was saved. Returns `header` itself when every name is already right, or for another type.
 */
export function codeHeaderWithSourceNames(header: HassetHeader): HassetHeader {
  if (header.type !== CODE_ASSET_TYPE || !header.payload) return header;
  const { functions, variables, dispatchers } = header.payload;
  const named = { functions: withSourceNames(functions), variables: withSourceNames(variables), dispatchers: withSourceNames(dispatchers) };
  if (named.functions === functions && named.variables === variables && named.dispatchers === dispatchers) return header;
  return { ...header, payload: { ...header.payload, ...Object.fromEntries(Object.entries(named).filter(([, rows]) => rows !== undefined)) } };
}
