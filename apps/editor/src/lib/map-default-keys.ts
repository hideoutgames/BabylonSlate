import { useState } from "react";
import type { PropertyRow } from "@haptic/editor-kit";
import { nextCopyName } from "@haptic/assets";
import type { EnumMemberChoices } from "./graph-inspector";

/** A Map holds one value per key, so an entry whose key another one has already would never be read. */
export const DUPLICATE_MAP_KEY_MESSAGE = "Another entry already uses this key. Choose a different key.";

type KeyedEntry = { key: unknown };

/** What two keys share when a Map holds them as one: a primitive by type and value, a vector or structure by its values. */
function keyIdentity(key: unknown): string {
  const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, item]) => [name, ordered(item)]))
      : value;
  return `${typeof key}:${JSON.stringify(ordered(key))}`;
}

/** The entries whose key an earlier one has. */
export function repeatedMapKeys(entries: readonly KeyedEntry[]): ReadonlySet<number> {
  const seen = new Set<string>();
  const repeated = new Set<number>();
  for (const [index, entry] of entries.entries()) {
    const identity = keyIdentity(entry.key);
    if (seen.has(identity)) repeated.add(index);
    seen.add(identity);
  }
  return repeated;
}

/** A key no other entry has, where its type lets one be made up, else `seed`: Add Entry does not repeat a key. */
export function nextMapKey(
  key: { typeId: string; typeClassId?: string },
  entries: readonly KeyedEntry[],
  enumMembers: EnumMemberChoices | undefined,
  seed: unknown,
): unknown {
  const keys = entries.map((entry) => entry.key);
  switch (key.typeId) {
    case "string": return nextCopyName("Key", keys.filter((entry): entry is string => typeof entry === "string"));
    case "int":
    case "float": return Math.max(-1, ...keys.filter((entry): entry is number => typeof entry === "number")) + 1;
    case "bool": return keys.includes(false) && !keys.includes(true);
    case "enum": return enumMembers?.[key.typeClassId ?? ""]?.find((member) => !keys.includes(member.id))?.id ?? seed;
    default: return seed;
  }
}

/**
 * Editing the keys of a Map's default entries. A key another entry has is refused: the entry keeps the key it had and
 * its row says why, until its key is edited again. Entries stored with a repeated key say the same.
 */
export function useMapKeyEdits(entries: readonly KeyedEntry[]) {
  const [refused, setRefused] = useState<{ index: number; key: string } | null>(null);
  const repeated = repeatedMapKeys(entries);
  const refusedAt = (index: number) => refused?.index === index && index in entries && refused.key === keyIdentity(entries[index]!.key);
  return {
    /** `commit`, unless another entry has the new key. */
    change: (index: number, commit: (key: unknown) => void) => (key: unknown) => {
      const identity = keyIdentity(key);
      if (entries.some((entry, position) => position !== index && keyIdentity(entry.key) === identity)) {
        setRefused({ index, key: keyIdentity(entries[index]?.key) });
        return;
      }
      setRefused(null);
      commit(key);
    },
    /** The entry's key rows, which commit when an edit ends (a key typed over another on the way is no repeat) and carry the error. */
    rows: (index: number, rows: readonly PropertyRow[]): PropertyRow[] => rows.map((row, position) => ({
      ...row,
      ...(row.kind === "text" || row.kind === "number" ? { commitOnEnd: true } : {}),
      ...(position === 0 && (repeated.has(index) || refusedAt(index)) ? { error: DUPLICATE_MAP_KEY_MESSAGE } : {}),
    }) as PropertyRow),
  };
}
