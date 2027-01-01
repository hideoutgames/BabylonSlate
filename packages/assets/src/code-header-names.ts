import { CODE_ASSET_TYPE, formatMemberName } from "@haptic/core";
import type { HassetHeader } from "./hasset";

/** A member or pin of a Code header: its id ends in the name its source gives it (`code:takeHP`, `code:takeHP:byHP`). */
type NamedRow = { id?: unknown; name?: unknown; pins?: unknown; implementsInterface?: unknown };

/** The name a row has in the source, which its id holds; "" for a Return Value and a value without a label. */
function sourceName(row: NamedRow): string {
  const source = typeof row.id === "string" && row.id.startsWith("code:") ? row.id.slice(row.id.lastIndexOf(":") + 1) : "";
  return /^[\p{L}_$]/u.test(source) ? source : "";
}

/** `rows` and their pins with `change` made to each whose id holds its name. */
function namedRows(rows: unknown, change: (row: NamedRow, source: string) => NamedRow): unknown {
  if (!Array.isArray(rows)) return rows;
  return (rows as NamedRow[]).map((row) => {
    // An interface function's implementation has the interface's name and pins, which its source does not give.
    if (typeof row !== "object" || row === null || row.implementsInterface) return row;
    const source = sourceName(row);
    const next = source ? change(row, source) : row;
    return Array.isArray(row.pins) ? { ...next, pins: namedRows(row.pins, change) } : next;
  });
}

/** A Code header's payload with `change` made to its methods, fields, dispatchers and their inputs. */
function namedMembers<T extends object>(payload: T, change: (row: NamedRow, source: string) => NamedRow): T {
  const { functions, variables, dispatchers } = payload as Record<string, unknown>;
  const named = { functions, variables, dispatchers };
  return { ...payload, ...Object.fromEntries(Object.entries(named).filter(([, rows]) => Array.isArray(rows) && rows.length > 0).map(([key, rows]) => [key, namedRows(rows, change)])) };
}

/**
 * The members a save writes to a Code asset's header: without the name of any whose id holds the source's name, since a
 * name graphs show is never stored (`codeHeaderWithSourceNames` makes it).
 */
export function codeHeaderMembersToStore<T extends object>(members: T): T {
  return namedMembers(members, ({ name, ...row }) => {
    void name;
    return row;
  });
}

/**
 * A Code asset's header with the names graphs show for its methods, fields, dispatchers and their inputs, made from the
 * names its source gives them, which their ids hold. The compiled class is named from its source on every compile and a
 * graph's nodes take their names from here, so the two agree. Returns `header` itself when it has nothing to name.
 */
export function codeHeaderWithSourceNames(header: HassetHeader): HassetHeader {
  if (header.type !== CODE_ASSET_TYPE || !header.payload) return header;
  const { functions, variables, dispatchers } = header.payload;
  if (![functions, variables, dispatchers].some((rows) => Array.isArray(rows) && rows.length > 0)) return header;
  return { ...header, payload: namedMembers(header.payload, (row, source) => ({ ...row, name: formatMemberName(source) })) };
}
