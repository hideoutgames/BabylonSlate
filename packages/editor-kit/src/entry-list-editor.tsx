import type { Key, ReactNode } from "react";
import { Button } from "@haptic/ui/components/button";
import { FieldGroup } from "@haptic/ui/components/field";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { ListRowActions } from "./list-row-actions";
import { InheritanceReset, inheritedEditorProps, inheritedLabelProps, type ValueInheritance } from "./value-inheritance";

export type EntryListItemRenderArgs<T> = {
  item: T;
  index: number;
  onChange: (value: T) => void;
};

export type EntryListEditorProps<T> = {
  items: readonly T[];
  /** Preserve row-local state and focus when entries move. */
  getItemKey?: (item: T, index: number) => Key;
  onChange: (items: T[]) => void;
  renderItem: (args: EntryListItemRenderArgs<T>) => ReactNode;
  /** Full-width identity above compact controls and row actions. */
  renderItemHeader?: (args: EntryListItemRenderArgs<T>) => ReactNode;
  title?: string;
  /** The list follows one set elsewhere until edited; its Reset stands beside `title` (a host without one shows its own). */
  inheritance?: ValueInheritance;
  minItems?: number;
  maxItems?: number;
  addLabel?: string;
  /** Count copy next to Add (`1 item` / `2 items`). Map uses entry/entries. */
  countNoun?: { one: string; other: string };
  /** Compact desktop actions with separate coarse-pointer targets. */
  touchAdaptive?: boolean;
  /**
   * Column headings, which make the entries table rows: a hairline between them in place of a box around each, and
   * the headings as wide as an entry beside its actions. `renderItem` lays its cells out in the same columns.
   */
  columnHeadings?: ReactNode;
  "data-testid"?: string;
} & (
  { onCreate: () => T; onAdd?: never } | { onCreate?: never; onAdd: () => void }
);

function moveItem<T>(items: readonly T[], index: number, delta: number): T[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.length) return [...items];
  const next = [...items];
  const current = next[index]!;
  next[index] = next[nextIndex]!;
  next[nextIndex] = current;
  return next;
}

/** Reorderable typed rows with a compact up / down / trash cluster. */
export function EntryListEditor<T>({
  items,
  getItemKey,
  onChange,
  onCreate,
  onAdd,
  renderItem,
  renderItemHeader,
  title,
  inheritance,
  minItems = 0,
  maxItems = Number.POSITIVE_INFINITY,
  addLabel = "Add",
  countNoun = { one: "item", other: "items" },
  touchAdaptive = !!renderItemHeader,
  columnHeadings,
  "data-testid": testId,
}: EntryListEditorProps<T>) {
  const readOnly = useEditorReadOnly();
  const rootId = testId ?? "entry-list";
  const countLabel = `${items.length} ${
    items.length === 1 ? countNoun.one : countNoun.other
  }`;

  // A table's rows share one grid, so the headings line up with cells that end where the actions start.
  // (`FieldGroup` is a size container, which cannot take part in it.)
  const table = columnHeadings !== undefined;
  const Row = table ? "div" : FieldGroup;

  return (
    <div className={table ? "grid grid-cols-[minmax(0,1fr)_auto] gap-1" : "flex flex-col gap-1"} data-testid={rootId} {...inheritedEditorProps(inheritance)}>
      {title ? (
        <div className={cn("flex min-w-0 items-center gap-1 text-sm font-medium", table && "col-span-full")} {...inheritedLabelProps}>
          <span className="min-w-0 flex-1">{title}</span>
          <InheritanceReset name={title} inheritance={inheritance} />
        </div>
      ) : null}
      {items.length > 0 && table ? <div className="col-span-full grid grid-cols-subgrid">{columnHeadings}</div> : null}
      {items.map((item, index) => {
        const args: EntryListItemRenderArgs<T> = {
          item,
          index,
          onChange: (next) => {
            const rows = [...items];
            rows[index] = next;
            onChange(rows);
          },
        };
        return (
          <Row
            key={getItemKey?.(item, index) ?? index}
            data-testid={`${rootId}-${index}-row`}
            className={
              table
                ? "col-span-full grid grid-cols-subgrid gap-1 border-b border-border/60 pb-1"
                : "gap-1 rounded-md border border-border px-1 py-0.5"
            }
          >
            {renderItemHeader?.(args)}
            <div
              className={cn(
                "items-center gap-1",
                table ? "col-span-full grid grid-cols-subgrid" : "flex",
                renderItemHeader ? "flex-wrap" : "flex-nowrap",
              )}
            >
              <div
                className={cn("min-w-0 flex-1", renderItemHeader && "basis-32")}
              >
                {renderItem(args)}
              </div>
              <ListRowActions
                index={index}
                count={items.length}
                removeDisabled={items.length <= minItems}
                testIdPrefix={rootId}
                touchAdaptive={touchAdaptive}
                onMove={(delta) => onChange(moveItem(items, index, delta))}
                onRemove={() =>
                  onChange(items.filter((_, rowIndex) => rowIndex !== index))
                }
              />
            </div>
          </Row>
        );
      })}
      <div className={cn("flex items-center gap-2", table && "col-span-full")}>
        <Button
          type="button"
          variant="outline"
          size={touchAdaptive ? "sm" : "touch"}
          className={cn("w-fit", touchAdaptive && "pointer-coarse:min-h-[var(--touch-control)]")}
          data-testid={`${rootId}-add`}
          disabled={readOnly || items.length >= maxItems}
          onClick={() => {
            if (onAdd) onAdd();
            else if (onCreate) onChange([...items, onCreate()]);
          }}
        >
          {addLabel}
        </Button>
        <span
          className="text-xs text-muted-foreground"
          data-testid={`${rootId}-count`}
        >
          {countLabel}
        </span>
      </div>
    </div>
  );
}
