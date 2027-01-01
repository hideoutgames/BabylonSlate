import { useEffect, useMemo, useState } from "react";
import { SearchInput, TreeView, classTooltip, TypeVisualIcon, resolveTypeVisual, walkAncestry } from "@haptic/editor-kit";
import { MAX_CLASS_INHERITANCE_DEPTH } from "@haptic/object-model";
import { FieldLabel } from "@haptic/ui/components/field";
import { cn } from "@haptic/ui/lib/utils";
import { buildParentClassTreeRows, classParentLookup, parentClassPickerScope } from "../lib/content-browser-helpers";

export type ParentClassPickerAsset = {
  path?: string;
  header: { type: string; name: string; parentClass?: string | null };
};

/**
 * The parent tree New Asset shows for a Class and a Code asset, and the Code Inspector's Parent
 * dialog: a labelled search line above a collapsible tree that fills the height it is given (never
 * under five rows). `type` decides what it lists (`parentClassPickerScope`): a Class's parents are
 * the engine bases, Classes and Code assets; a Code asset's the Code engine bases and Code assets.
 */
export function ParentClassPicker({
  type,
  assets,
  value,
  onChange,
  label,
  labelClassName,
  touchSizing = false,
  open = true,
}: {
  type: "Class" | "Code";
  assets: readonly ParentClassPickerAsset[];
  value: string;
  onChange: (classId: string) => void;
  label: string;
  /** The label's width, so it lines up with the fields above it. */
  labelClassName?: string;
  touchSizing?: boolean;
  /** Clears the search each time the surface around it opens. */
  open?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (open) setSearch("");
  }, [open]);
  const parentOf = useMemo(() => classParentLookup(assets), [assets]);
  const rows = useMemo(
    () => buildParentClassTreeRows(assets, { search, maxDepth: MAX_CLASS_INHERITANCE_DEPTH, ...parentClassPickerScope(type) }),
    [assets, search, type],
  );
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <FieldLabel className={labelClassName ?? "shrink-0 whitespace-nowrap"}>{label}</FieldLabel>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search Classes"
          aria-label={`Search ${label}`}
          className={cn("min-h-[var(--chrome-row,28px)]", touchSizing && "h-11")}
          data-testid="new-asset-parent-search"
        />
      </div>
      {/* The tree sits out of flow so its rows never stretch the
          surface around it: the box keeps at least five rows' height. */}
      <div className="relative min-h-40 flex-1">
        <div className="absolute inset-0">
          <TreeView
            data-testid="new-asset-parent"
            aria-label={label}
            selectedId={value}
            emptyLabel="No parent classes match the search."
            nodes={rows.filter((row) => search || !walkAncestry(row.id, parentOf).slice(1).some((id) => collapsed.has(id))).map((row) => ({
              id: row.id,
              label: row.label,
              tooltip: classTooltip(row.label, row.id),
              depth: row.depth,
              hasChildren: rows.some((child) => child.parentClassId === row.id),
              expanded: Boolean(search) || !collapsed.has(row.id),
              muted: !row.selectable,
              icon: <TypeVisualIcon visual={resolveTypeVisual({ classId: row.id, parentClass: row.parentClassId, ancestry: walkAncestry(row.id, parentOf), family: "class" })} />,
            }))}
            onSelect={(id) => { if (rows.find((row) => row.id === id)?.selectable) onChange(id); }}
            onToggleExpanded={(id) => setCollapsed((previous) => {
              const next = new Set(previous);
              if (next.has(id)) next.delete(id); else next.add(id);
              return next;
            })}
          />
        </div>
      </div>
    </div>
  );
}
