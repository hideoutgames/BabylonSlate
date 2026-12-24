import { collisionResponseTo, type CollisionResponse } from "@haptic/core";
import { setCollisionResponses, type CollisionResponsesValue } from "./collision-responses-field";
import { MIXED_VALUES_LABEL } from "./numeric-expression";
import { hasOwnValue, offersReset, resetRow, type PropertyRow, type Vector3Value } from "./property-grid";
import type { MarginValue } from "./margin-values";

export interface MergePropertyRowsOptions {
  /** What rows match by across items; the row id by default. Items whose ids carry their own id (`actor-1-mesh-scale`) pass the shared part. */
  key?: (row: PropertyRow) => string;
  /**
   * Runs one edit's per-item changes. A host that persists each item's change
   * from the state it rendered must apply them to one working copy and commit
   * once here, so the edit is one undo step and no item overwrites another.
   */
  batch: (apply: () => void) => void;
}

type Row<K extends PropertyRow["kind"]> = Extract<PropertyRow, { kind: K }>;

function same(values: readonly unknown[]): boolean {
  const first = JSON.stringify(values[0]);
  return values.every((value) => JSON.stringify(value) === first);
}

/** Whether rows of one key can be edited as one: same kind and the same choices. */
function compatible(rows: readonly PropertyRow[]): boolean {
  const kind = rows[0]!.kind;
  if (!rows.every((row) => row.kind === kind)) return false;
  switch (kind) {
    case "custom":
      return false;
    case "enum":
      return same(rows.map((row) => (row as Row<"enum">).options.map((option) => option.value)));
    case "alignment":
      return same(rows.map((row) => [(row as Row<"alignment">).axis, (row as Row<"alignment">).options.map((option) => option.value)]));
    case "anchor-grid":
      return same(rows.map((row) => (row as Row<"anchor-grid">).options.map((option) => option.value)));
    case "asset":
      return same(rows.map((row) => (row as Row<"asset">).assetTypes ?? null));
    case "vector3":
      return same(rows.map((row) => ((row as Row<"vector3">).axes ?? ["X", "Y", "Z"]).length));
    case "flags":
      return same(rows.map((row) => (row as Row<"flags">).bitCount ?? null));
    case "collision-responses":
      return same(rows.map((row) => (row as Row<"collision-responses">).labels));
    case "value-range":
      return same(rows.map((row) => (row as Row<"value-range">).rangeKind));
    case "value-curve":
      return same(rows.map((row) => (row as Row<"value-curve">).curveKind));
    default:
      return true;
  }
}

/**
 * The Inspector rows a multi-selection shares: rows every item has under the
 * same key, of the same kind and with the same choices, in the first item's
 * order. A row whose values differ is `mixed` and shows `Mixed Values`; an
 * edit runs each item's own `onChange` inside `batch`. Number, slider, vector,
 * margin, range and `color4` rows carry each item's value, so typed math and
 * scrubs change each from its own (`Mixed Values+4`) and Escape puts each
 * back; a flags edit sets or clears only the bits, and a Collision Responses
 * edit only the layers, it changed, on each item. A custom row stays with a
 * single item: its rendered control writes only its own. One item's rows come
 * back unchanged.
 */
export function mergePropertyRows(
  items: readonly (readonly PropertyRow[])[],
  { key = (row) => row.id, batch }: MergePropertyRowsOptions,
): PropertyRow[] {
  if (items.length === 0) return [];
  if (items.length === 1) return [...items[0]!];
  const byKey = items.map((rows) => new Map(rows.map((row) => [key(row), row])));
  const merged: PropertyRow[] = [];
  for (const first of items[0]!) {
    const rows = byKey.map((map) => map.get(key(first)));
    if (rows.some((row) => !row)) continue;
    const all = rows as PropertyRow[];
    if (!compatible(all)) continue;
    merged.push(mergeRow(all, batch));
  }
  return merged;
}

function mergeRow(rows: PropertyRow[], batch: (apply: () => void) => void): PropertyRow {
  const first = rows[0]!;
  const values = rows.map((row) => row.value);
  // Rows that can be blank, and whether each is.
  const blankable = rows.every((row) => "empty" in row && row.empty !== undefined);
  const blank = rows.map((row) => "empty" in row && row.empty === true);
  const mixed = !same(values) || !same(blank) || rows.some((row) => row.mixed);
  const defaults = rows.map((row) => ("defaultValue" in row ? row.defaultValue : undefined));
  const base = {
    ...first,
    ...("empty" in first && first.empty !== undefined ? { empty: blankable ? blank.every(Boolean) : undefined } : {}),
    mixed,
    disabled: rows.some((row) => row.disabled) || undefined,
    status: same(rows.map((row) => row.status)) ? first.status : undefined,
    error: rows.find((row) => row.error)?.error,
    labelAccessory: undefined,
  };
  const each = (apply: (row: PropertyRow, index: number) => void) => batch(() => { rows.forEach(apply); });
  /** A cancelled edit gives the blank items no value again, not the one it began from. */
  const restore = blank.includes(true) ? {
    emptyItems: blank,
    onItemValuesRestore: (values: readonly unknown[], empty: readonly boolean[]) => each((row, index) => {
      if (empty[index]) row.onReset?.();
      else (row as { onChange?: (value: unknown) => void }).onChange?.(values[index]);
    }),
  } : {};
  if (rows.every((row) => row.inherits) || blankable) {
    // Each item follows its own Class: together they follow only while every one does, and Reset gives each its own value back.
    // Rows that can be blank are together while every one is, and Reset blanks each.
    base.overridden = rows.some(hasOwnValue);
    // Disabled, it offers Reset only where each item with its own value does alone.
    base.onReset = base.disabled && rows.some((row) => hasOwnValue(row) && !offersReset(row)) ? undefined
      : () => each((row) => { if (hasOwnValue(row) && offersReset(row)) resetRow(row); });
  } else {
    base.inherits = undefined;
    base.overridden = undefined;
    base.onReset = undefined;
  }
  if ("defaultValue" in base && !same(defaults)) delete (base as { defaultValue?: unknown }).defaultValue;

  switch (first.kind) {
    case "info":
      return { ...(base as Row<"info">), value: mixed ? MIXED_VALUES_LABEL : first.value };
    case "number":
    case "slider":
    case "range":
    case "value-range":
    case "color4": {
      const typed = rows as Array<PropertyRow & { onChange: (value: unknown) => void; onCommit?: (value: unknown) => void }>;
      return {
        ...base,
        onChange: (value: unknown) => each((_, index) => typed[index]!.onChange(value)),
        onCommit: (value: unknown) => each((_, index) => typed[index]!.onCommit?.(value)),
        itemValues: values,
        onItemValuesChange: (next: unknown[]) => each((_, index) => typed[index]!.onChange(next[index])),
        onItemValuesCommit: (next: unknown[]) => each((_, index) => typed[index]!.onCommit?.(next[index])),
        ...restore,
      } as PropertyRow;
    }
    case "vector3": {
      const typed = rows as Row<"vector3">[];
      // Only the shown axes: a 2D row's hidden Z may differ without the row being mixed.
      const axisCount = ((first as Row<"vector3">).axes ?? ["X", "Y", "Z"]).length;
      const mixedAxes = Array.from({ length: axisCount }, (_, axis) =>
        !same(typed.map((row) => row.value[axis])) || !same(blank) || typed.some((row) => row.mixedAxes?.[axis] ?? row.mixed === true));
      const withAxis = (value: Vector3Value, axis: number, next: number) => {
        const copy = [...value] as Vector3Value;
        copy[axis] = next;
        return copy;
      };
      return {
        ...(base as Row<"vector3">),
        mixed: mixedAxes.some(Boolean),
        mixedAxes,
        ...(typed.some((row) => row.disabledAxes) ? {
          disabledAxes: Array.from({ length: axisCount }, (_, axis) => typed.some((row) => row.disabledAxes?.[axis] === true)),
        } : {}),
        onChange: (value: Vector3Value) => each((_, index) => typed[index]!.onChange(value)),
        onCommit: (value: Vector3Value) => each((_, index) => typed[index]!.onCommit?.(value)),
        onAxisChange: (axis: number, next: number) => each((_, index) => {
          const row = typed[index]!;
          if (row.onAxisChange) row.onAxisChange(axis, next);
          else row.onChange(withAxis(row.value, axis, next));
        }),
        linked: typed.every((row) => row.linked === true),
        itemLinked: typed.map((row) => row.linked === true),
        onLinkedChange: typed.every((row) => row.onLinkedChange)
          ? (linked: boolean) => each((_, index) => typed[index]!.onLinkedChange!(linked))
          : undefined,
        itemValues: typed.map((row) => row.value),
        onItemValuesChange: (next: Vector3Value[]) => each((_, index) => typed[index]!.onChange(next[index]!)),
        onItemValuesCommit: (next: Vector3Value[]) => each((_, index) => typed[index]!.onCommit?.(next[index]!)),
        ...restore,
      };
    }
    case "alignment": {
      const typed = rows as Row<"alignment">[];
      // Unset rows that inherit different values show different alignments.
      const inherited = !same(typed.map((row) => row.value === null ? row.inheritedValue ?? null : null));
      return {
        ...(base as Row<"alignment">),
        mixed: mixed || inherited,
        onChange: (value: string | null) => each((_, index) => typed[index]!.onChange(value)),
      };
    }
    case "margin": {
      const typed = rows as Row<"margin">[];
      const mixedSides = [0, 1, 2, 3].map((side) =>
        !same(typed.map((row) => row.value[side])) || typed.some((row) => row.mixedSides?.[side] ?? row.mixed === true));
      return {
        ...(base as Row<"margin">),
        mixed: mixedSides.some(Boolean),
        mixedSides,
        onChange: (value: MarginValue) => each((_, index) => typed[index]!.onChange(value)),
        onCommit: (value: MarginValue) => each((_, index) => typed[index]!.onCommit?.(value)),
        itemValues: typed.map((row) => row.value),
        onItemValuesChange: (next: MarginValue[]) => each((_, index) => typed[index]!.onChange(next[index]!)),
        onItemValuesCommit: (next: MarginValue[]) => each((_, index) => typed[index]!.onCommit?.(next[index]!)),
      };
    }
    case "flags": {
      const typed = rows as Row<"flags">[];
      // Bits every item has; a changed bit is set or cleared on each item, the rest stay its own.
      const common = typed.reduce((bits, row) => bits & row.value, ~0);
      return {
        ...(base as Row<"flags">),
        value: common,
        // A whole value: Paste and Reset.
        onChange: (value: number) => each((_, index) => typed[index]!.onChange(value)),
        onBitsChange: (set: number, clear: number) => each((_, index) => {
          const row = typed[index]!;
          row.onChange((row.value | set) & ~clear);
        }),
      };
    }
    case "collision-responses": {
      const typed = rows as Row<"collision-responses">[];
      const mixedLayers = (first as Row<"collision-responses">).labels.map((_, layer) =>
        !same(typed.map((row) => collisionResponseTo(row.value, (1 << layer) >>> 0))) || typed.some((row) => row.mixedLayers?.[layer] === true));
      return {
        ...(base as Row<"collision-responses">),
        mixedLayers,
        // A whole table: Paste and Reset.
        onChange: (value: CollisionResponsesValue) => each((_, index) => typed[index]!.onChange(value)),
        onLayersChange: (layers: readonly number[], response: CollisionResponse) => each((_, index) => {
          const row = typed[index]!;
          row.onChange(setCollisionResponses(row.value, layers, response));
        }),
      };
    }
    case "asset": {
      const typed = rows as Row<"asset">[];
      return {
        ...(base as Row<"asset">),
        onChange: (value: string | null) => each((_, index) => typed[index]!.onChange(value)),
      };
    }
    default: {
      const typed = rows as Array<PropertyRow & { onChange: (value: unknown) => void; onCommit?: (value: unknown) => void }>;
      const withCommit = typed.some((row) => row.onCommit)
        ? { onCommit: (value: unknown) => each((_, index) => typed[index]!.onCommit?.(value)) }
        : {};
      return {
        ...base,
        onChange: (value: unknown) => each((_, index) => typed[index]!.onChange(value)),
        ...withCommit,
      } as PropertyRow;
    }
  }
}
