import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { transformSummary } from "../lib/transform-value-rows";
import { enumMemberLabel, type EnumMemberChoices } from "../lib/graph-inspector";
import type { IDockviewPanelProps } from "dockview-react";
import { buildDataTreeIndex, type DataTreeEntry, holdsSearchWords, searchWords } from "@haptic/core";
import { createDataEntryForDefinition, dataEntryNeedsDefinitionApply, dataEntryStructuralIssue, curveKindForStruct, rangeKindForStruct, reconcileDataEntry, structFieldKey, type StructField } from "@haptic/scripting";
import { normalizePaletteColorValue, normalizeTag, type ColorPalette, type PaletteRgba, type TagContainer, type TagDefinition } from "@haptic/core";
import { AssetPicker, CommitTextInput, ContextMenuOverlay, CurvePreview, MISSING_PALETTE_COLOR_LABEL, NestedMenu, NumberField, PanelFrame, PropertyGrid, PropertySectionTitle, SearchInput, SearchDropdown, TagPicker, TreeView, TypeVisualIcon, WindowedList, formatRangeSummary, humanizePropertyLabel, normalizeRangeFieldValue, paletteColorSummary, resolveTypeVisual, swatchHex, tagDisplayName, primeSoftKeyboard, useColorPalettes, useContextMenu, useTags, type CurveEditorValue, type NestedMenuItem, type RangeFieldValue, type TreeViewNode, useListRowHeight, ValueButton } from "@haptic/editor-kit";
import { ArrowUpIcon, BetweenHorizontalStartIcon, ChevronDownIcon, DatabaseIcon, ListPlusIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@haptic/ui/components/alert-dialog";
import { cn } from "@haptic/ui/lib/utils";
import { useDataAssetEditing } from "../context/data-asset-editing-context";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import { DataValueEditor } from "../components/data-value-editor";
import { DataTreeEntryField, DataTreeEntryPicker } from "../components/data-tree-entry-picker";
import { DiagnosticResultRow } from "../components/diagnostic-result-row";
import { diagnosticLocation } from "../lib/diagnostic-details";
import { IconActionButton } from "../components/icon-action-button";
import { QUIET_ROW_ACTION } from "../lib/row-action-classes";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { useHeldRows } from "../lib/use-held-rows";
import { useRetainedValue } from "../lib/use-retained-value";

/** An Enum cell value as the grid shows it, the name its list has (`enumMemberLabel`). */
function dataEnumLabel(field: Pick<StructField, "typeClassId">, name: string): string {
  return enumMemberLabel(field.typeClassId ?? "", name);
}

const TOUCH_ACTION = "pointer-coarse:min-h-[var(--touch-control)]";
const TOUCH_ICON_ACTION = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";
const DEFINITION_VISUAL = resolveTypeVisual({ assetType: "DataDefinition" });
const GRID_CONTROL = "h-6 min-h-6 w-full rounded-sm border-transparent bg-transparent px-1 text-xs shadow-none hover:border-input focus-visible:border-ring focus-visible:bg-control focus-visible:ring-1 dark:bg-transparent pointer-coarse:h-[var(--touch-control)]";

function DefinitionButton({ label, name, assigned, disabled, onClick, testId, touchClassName = TOUCH_ACTION }: {
  label: string; name: string; assigned: boolean; disabled: boolean; onClick: () => void; testId?: string; touchClassName?: string;
}) {
  return <Button variant="outline" size="sm" className={cn("min-w-0 flex-1 justify-start", touchClassName)} aria-label={label} title={name} data-testid={testId} disabled={disabled} onClick={onClick}>
    <TypeVisualIcon visual={DEFINITION_VISUAL} className={assigned ? undefined : "opacity-50"} />
    <span className={cn("min-w-0 flex-1 truncate text-left", !assigned && "text-muted-foreground")}>{name}</span>
    <ChevronDownIcon data-icon="inline-end" />
  </Button>;
}
type TreeState = ReturnType<typeof useDataAssetEditing>;
type Migration = ReturnType<typeof reconcileDataEntry> | null | undefined;
function migrationBlocked(migration: Migration): boolean {
  return Boolean(migration && dataEntryStructuralIssue(migration));
}
function requiresApply(migration: Migration): boolean {
  return Boolean(migration && dataEntryNeedsDefinitionApply(migration));
}
/** The values an entry's cells show: with its Definition's added fields filled in, unless a conflict blocks that. */
function shownValues(entry: DataTreeEntry, migration: Migration): Record<string, unknown> {
  return migrationBlocked(migration) ? entry.values : migration?.entry.values ?? entry.values;
}
function pickerEntries(index: TreeState["index"]) {
  return index?.orderedEntries.map((entry) => ({ id: entry.id, path: index.pathById.get(entry.id)!, effectiveDefinitionGuid: index.effectiveDefinitionById.get(entry.id) ?? null })) ?? [];
}
function OperationError({ message }: { message: string | null }) {
  return message ? <Alert variant="destructive"><AlertTitle>Data Edit Failed</AlertTitle><AlertDescription>{message}</AlertDescription></Alert> : null;
}
function DataEmpty({ title, children }: { title: string; children: string }) {
  return <Empty className="p-4"><EmptyHeader><EmptyTitle>{title}</EmptyTitle><EmptyDescription>{children}</EmptyDescription></EmptyHeader></Empty>;
}
const CELL_AXES: Readonly<Record<string, readonly string[]>> = {
  vec2: ["x", "y"], vec3: ["x", "y", "z"], vec4: ["x", "y", "z", "w"], quat: ["x", "y", "z", "w"], rotator: ["pitch", "yaw", "roll"],
};
function numbersOf(value: unknown, keys: readonly string[]): number[] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const numbers = keys.map((key) => (value as Record<string, unknown>)[key]);
  return numbers.every((entry) => typeof entry === "number") ? numbers as number[] : undefined;
}
/** A color or palette color cell's text: the hex a color field shows, or the swatch's name. */
function colorCellText(field: StructField, value: unknown, palettes: readonly ColorPalette[]): string | undefined {
  if (field.typeId === "color") {
    const channels = numbersOf(value, ["x", "y", "z", "w"]);
    return channels && swatchHex(channels as unknown as PaletteRgba);
  }
  const summary = field.typeId === "paletteColor" ? paletteColorSummary(palettes, normalizePaletteColorValue(value)) : undefined;
  return summary && (summary.state === "set" ? `${summary.paletteName} › ${summary.name}` : summary.state === "missing" ? MISSING_PALETTE_COLOR_LABEL : "—");
}
/** What a cell that does not edit in place shows: names and numbers as the field's own editor writes them, never stored ids. */
function previewValue(field: StructField, value: unknown, { enums, palettes, assetName }: CellNames): string {
  if (value === undefined || value === null) return "—";
  if (field.container !== "array" && field.container !== "map") {
    if (field.typeId === "enum") return value === "" ? "—" : enumCellLabel(field, value, enums) ?? "Missing Member";
    if (field.typeId === "transform") return transformSummary(value);
    const color = colorCellText(field, value, palettes);
    if (color) return color;
    // Two decimals, as ranges and the Inspector's fields.
    const components = numbersOf(value, CELL_AXES[field.typeId] ?? []);
    if (components?.length) return components.map((entry) => entry.toFixed(2).replace("-", "−")).join(", ");
  }
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return assetName(value) ?? value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index++; }
      else if (quoted || value === "") quoted = !quoted;
      else value += character;
    } else if (!quoted && (character === "\t" || character === "\n" || character === "\r")) {
      row.push(value); value = "";
      if (character !== "\t") {
        rows.push(row); row = [];
        if (character === "\r" && text[index + 1] === "\n") index++;
      }
    } else value += character;
  }
  if (quoted) throw new Error("The pasted table has an unclosed quoted value.");
  if (value || row.length || !rows.length) { row.push(value); rows.push(row); }
  if (rows.some((entry) => entry.length !== rows[0]!.length)) throw new Error("Paste a rectangular table with the same number of columns in every row.");
  return rows;
}
function parseCell(text: string, field: StructField, enums: EnumMemberChoices): unknown {
  const label = humanizePropertyLabel(field.name);
  if (field.container === "array" || field.container === "map") throw new Error(`${label}: Edit collection values in Values.`);
  if (field.typeId === "string") return text;
  if (field.typeId === "float" || field.typeId === "int") {
    const value = Number(text.trim());
    if (!text.trim() || !Number.isFinite(value) || (field.typeId === "int" && !Number.isSafeInteger(value))) throw new Error(`${label}: Enter a valid ${field.typeId === "int" ? "integer" : "number"}.`);
    return value;
  }
  if (field.typeId === "bool") {
    const value = text.trim().toLocaleLowerCase();
    if (value === "true" || value === "1") return true;
    if (value === "false" || value === "0") return false;
    throw new Error(`${label}: Enter True or False.`);
  }
  if (field.typeId === "enum") {
    // Pasted text names a member by name or label (or is a copied id); the value stored is its id.
    const value = (enums[field.typeClassId ?? ""] ?? []).find((entry) => entry.id === text.trim() || entry.name === text.trim() || dataEnumLabel(field, entry.name) === text.trim());
    if (value !== undefined) return value.id;
    throw new Error(`${label}: Choose an existing Enum value.`);
  }
  throw new Error(`${label}: Edit this field in Values.`);
}
function tsvCell(value: unknown): string {
  const text = value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function tagContainerValue(value: unknown): TagContainer {
  return value && typeof value === "object" && Array.isArray((value as TagContainer).Tags) ? value as TagContainer : { Tags: [] };
}
function enumCellLabel(field: StructField, value: unknown, enums: EnumMemberChoices): string | undefined {
  const member = (enums[field.typeClassId ?? ""] ?? []).find((entry) => entry.id === value);
  return member && dataEnumLabel(field, member.name);
}
const CELL_COLLATOR = new Intl.Collator(undefined, { numeric: true });
type CellSortKey = readonly (number | string)[];
/** What turns stored ids into the names a cell shows. */
interface CellNames { enums: EnumMemberChoices; palettes: readonly ColorPalette[]; assetName: (guid: string) => string | undefined }
/** What a column sorts a cell by: its number, a vector's components, a range's ends, else the text it shows, never a stored id. */
function cellSortKey(field: StructField, value: unknown, names: CellNames, tags: readonly TagDefinition[]): CellSortKey {
  if (value === undefined || value === null) return [""];
  if (field.container !== "array" && field.container !== "map") {
    if (field.typeId === "enum") return [enumCellLabel(field, value, names.enums) ?? ""];
    if (field.typeId === "tag") return [tagDisplayName(tags, normalizeTag(Number(value)))];
    if (field.typeId === "struct") {
      if (field.typeClassId === "engine:TagContainer") return [tagContainerValue(value).Tags.map((tag) => tagDisplayName(tags, tag)).join(", ")];
      if (curveKindForStruct(field.typeClassId)) return [""];
      const rangeKind = rangeKindForStruct(field.typeClassId);
      if (rangeKind) {
        const { Min, Max } = normalizeRangeFieldValue(rangeKind, value as RangeFieldValue);
        return typeof Min === "number" && typeof Max === "number" ? [Min, Max] : [formatRangeSummary(rangeKind, value as RangeFieldValue)];
      }
    }
    const components = numbersOf(value, CELL_AXES[field.typeId] ?? []);
    if (components?.length) return components;
  }
  return [typeof value === "number" ? value : previewValue(field, value, names)];
}
function compareCellSortKeys(left: CellSortKey, right: CellSortKey): number {
  for (const [position, a] of left.entries()) {
    const b = right[position] ?? "";
    const order = typeof a === "number" && typeof b === "number" ? a - b : CELL_COLLATOR.compare(String(a), String(b));
    if (order) return order;
  }
  return 0;
}
function DataEntryCell({ field, value, label, editable, enums, onChange, preview }: {
  /** A Data Definition's field also holds its limits. */
  field: StructField & { min?: number; max?: number }; value: unknown; label: string; editable: boolean;
  enums: EnumMemberChoices; onChange: (value: unknown) => void; preview: string;
}) {
  const { entries: tags } = useTags();
  const collection = field.container === "array" || field.container === "map";
  const tagContainer = field.typeId === "struct" && field.typeClassId === "engine:TagContainer";
  const tagValue = tagContainerValue(value);
  if (!collection && field.typeId === "tag") {
    const tag = normalizeTag(Number(value ?? 0));
    if (!editable) return <span title={tagDisplayName(tags, tag)} className="block truncate px-1">{tagDisplayName(tags, tag)}</span>;
    return <TagPicker mode="single" value={tag} onChange={onChange} aria-label={label} className={cn(GRID_CONTROL, "justify-start gap-1 font-normal")} />;
  }
  if (!collection && tagContainer) {
    const names = tagValue.Tags.map((tag) => tagDisplayName(tags, tag)).join(", ") || "No Tags";
    if (!editable) return <span title={names} className="block truncate px-1">{names}</span>;
    return <TagPicker mode="multiple" value={tagValue} onChange={onChange} aria-label={label} className={cn(GRID_CONTROL, "justify-start gap-1 font-normal")} />;
  }
  const rangeKind = !collection && field.typeId === "struct" ? rangeKindForStruct(field.typeClassId) : undefined;
  if (rangeKind) {
    // Ranges edit in Values; the cell shows Min – Max, as collapsed Inspector rows do.
    const summary = formatRangeSummary(rangeKind, normalizeRangeFieldValue(rangeKind, value as RangeFieldValue), field.unit);
    return <span title={summary} className="block truncate px-1 tabular-nums" data-testid="data-range-cell">{summary}</span>;
  }
  const curveKind = !collection && field.typeId === "struct" ? curveKindForStruct(field.typeClassId) : undefined;
  if (curveKind) {
    // Curves edit in Values; the cell shows the same preview as a collapsed Inspector row.
    const curve = value && typeof value === "object" && Array.isArray((value as CurveEditorValue).Keys) ? value as CurveEditorValue : { Keys: [] };
    return <span title={`${curve.Keys.length} ${curve.Keys.length === 1 ? "Key" : "Keys"}`} className="flex h-full items-center px-1" data-testid="data-curve-cell"><CurvePreview kind={curveKind} value={curve} /></span>;
  }
  if (!editable || collection) return <span title={preview} className="block truncate px-1 text-muted-foreground">{preview}</span>;
  if (field.typeId === "float" || field.typeId === "int") return <NumberField aria-label={label} className={cn(GRID_CONTROL, "tabular-nums")} value={typeof value === "number" ? value : 0} min={field.min} max={field.max} onChange={(next) => onChange(field.typeId === "int" ? Math.trunc(next) : next)} />;
  if (field.typeId === "bool") return <span className="flex px-1"><Checkbox aria-label={label} checked={value === true} onCheckedChange={(checked) => onChange(checked === true)} /></span>;
  if (field.typeId === "string") return <CommitTextInput aria-label={label} className={GRID_CONTROL} value={typeof value === "string" ? value : ""} onCommit={onChange} />;
  if (field.typeId === "enum") {
    const members = enums[field.typeClassId ?? ""] ?? [];
    const member = enumCellLabel(field, value, enums);
    // A value naming a member the Enum no longer has stays until another is chosen.
    const shown = member ?? (value === undefined || value === null || value === "" ? "Choose" : "Missing Member");
    return <SearchDropdown title={label} items={members.map((entry) => ({ id: entry.id, label: dataEnumLabel(field, entry.name) }))} onSelect={onChange}>
      <Button size="xs" variant="ghost" aria-label={label} className="w-full justify-start gap-1 px-1 font-normal pointer-coarse:h-[var(--touch-control)]"><span className={cn("min-w-0 flex-1 truncate text-left", !member && shown === "Missing Member" ? "text-destructive" : undefined)}>{shown}</span><ChevronDownIcon className="size-3 text-muted-foreground" /></Button>
    </SearchDropdown>;
  }
  return <span title={preview} className="block truncate px-1 text-muted-foreground">{preview}</span>;
}

function useTreeActions(state: TreeState) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const pending = useRef(0);
  const keybinds = useKeybindings();
  const siblingPositions = useMemo(() => {
    const positions = new Map<string, number>();
    for (const siblings of state.index?.childrenByParentId.values() ?? []) siblings.forEach((entry, position) => positions.set(entry.id, position));
    return positions;
  }, [state.index]);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    pending.current++; setBusy(true); setError(null);
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { pending.current--; setBusy(pending.current > 0); }
  }, []);
  const menuItems = useCallback((id: string): NestedMenuItem[] => {
    const entry = state.index?.byId.get(id);
    const siblings = state.index?.childrenByParentId.get(entry?.parentId ?? null) ?? [];
    const position = siblingPositions.get(id) ?? -1;
    const disabled = state.readOnly || busy || !entry;
    return [
      { id: "add-child", label: "Add Child", disabled, onSelect: () => void run(() => state.addEntry(id)) },
      { id: "rename-entry", label: "Rename", disabled, onSelect: () => setRenamingId(id) },
      { id: "move-entry", label: "Move to", disabled, onSelect: () => setMoveId(id) },
      { id: "move-up", label: "Move Up", disabled: disabled || position <= 0, onSelect: () => void run(() => state.moveEntry(id, siblings[position - 1]!.id, "before")) },
      { id: "move-down", label: "Move Down", disabled: disabled || position >= siblings.length - 1, onSelect: () => void run(() => state.moveEntry(id, siblings[position + 1]!.id, "after")) },
      { type: "separator", id: "entry-separator" },
      { id: "duplicate-entry", label: "Duplicate Subtree", shortcut: keybinds.get("edit.duplicate")?.[0], disabled, onSelect: () => void run(() => state.duplicateEntry(id)) },
      { id: "remove-entry", label: "Remove Subtree", disabled, variant: "destructive", onSelect: () => setRemoveId(id) },
    ];
  }, [state, busy, siblingPositions, run, keybinds]);
  const movePath = moveId ? state.index?.pathById.get(moveId) : undefined;
  const destinations = useMemo(() => moveId ? pickerEntries(state.index).filter((entry) => entry.id !== moveId && (!movePath || !entry.path.startsWith(`${movePath}/`))) : [], [state.index, moveId, movePath]);
  const removedPath = removeId ? state.index?.pathById.get(removeId) : undefined;
  const removeCount = removedPath ? state.index!.orderedEntries.filter((entry) => entry.id === removeId || state.index!.pathById.get(entry.id)!.startsWith(`${removedPath}/`)).length : 0;
  const dialogs = <>
    <DataTreeEntryPicker open={moveId !== null} onOpenChange={(open) => { if (!open) setMoveId(null); }} title="Move Entry to" entries={destinations} includeRoot testId="data-tree-move-picker" onPick={(path) => {
      if (moveId) void run(() => state.moveEntry(moveId, path ? state.index?.idByPath.get(path) ?? null : null));
      setMoveId(null);
    }} />
    <AlertDialog open={removeId !== null} onOpenChange={(open) => { if (!open) setRemoveId(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Remove Subtree</AlertDialogTitle><AlertDialogDescription>Remove {removedPath ?? "this entry"}{removeCount > 1 ? ` and ${removeCount - 1} descendant${removeCount === 2 ? "" : "s"}` : ""}? Undo restores these entries and their values.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { if (removeId) void run(() => state.removeEntry(removeId)); setRemoveId(null); }}>Remove</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
  // The new entry renames after its write; a tap primes the on-screen keyboard first.
  const addAndRename = (parentId: string | null) => {
    primeSoftKeyboard();
    void run(async () => setRenamingId(await state.addEntry(parentId)));
  };
  const finishRename = (id: string, name: string | null) => {
    setRenamingId(null);
    if (!name || !state.tree) return;
    const issue = buildDataTreeIndex({ ...state.tree, entries: state.tree.entries.map((entry) => entry.id === id ? { ...entry, name } : entry) }).issues[0]?.message;
    if (issue) { setError(issue); return; }
    void run(() => state.renameEntry(id, name));
  };
  return { error, busy, run, menuItems, dialogs, renamingId, setRenamingId, addAndRename, finishRename };
}

const NO_ROW_MENU_ITEMS: NestedMenuItem[] = [];
/** The current row menu builder; context reaches an open menu through the memoized rows. */
const DataTreeRowMenuItemsContext = createContext<(id: string) => NestedMenuItem[]>(() => NO_ROW_MENU_ITEMS);

/** An entry's menu; its items are built when it opens and kept while it closes. */
function DataTreeRowMenu({ entryId, name, actionSize }: {
  entryId: string;
  name: string;
  actionSize: "touch-icon" | "icon-sm";
}) {
  const menuItems = useContext(DataTreeRowMenuItemsContext);
  const [open, setOpen] = useState(false);
  const items = useRetainedValue(open ? menuItems(entryId) : null, NO_ROW_MENU_ITEMS);
  return <NestedMenu size="chrome" open={open} onOpenChange={setOpen} items={items} trigger={<Button variant="ghost" size={actionSize} className={QUIET_ROW_ACTION} aria-label={`Entry Menu for ${name}`}><MoreHorizontalIcon className="size-3.5" /></Button>} />;
}

export function DataTreeHierarchyPanel(_props: IDockviewPanelProps) {
  void _props;
  const state = useDataAssetEditing();
  const { tree, index, catalog, readOnly, selectedEntryId, collapsedIds } = state;
  const actions = useTreeActions(state);
  const [query, setQuery] = useState("");
  const [definitionPicker, setDefinitionPicker] = useState(false);
  const context = useContextMenu({ items: [] });
  // Sized like the Outliner: compact rows and controls, 44px only on touch phones.
  const touchSizing = usePhoneTouchSizing();
  const actionSize = touchSizing ? "touch-icon" : "icon-sm";
  // Duplicate Subtree on the selected entry while the tree has focus.
  const treeRef = useRef<HTMLDivElement>(null);
  useKeybindCommand("edit.duplicate", () => { if (selectedEntryId) void actions.run(() => state.duplicateEntry(selectedEntryId)); }, {
    focusWithinRef: treeRef,
    enabled: () => Boolean(selectedEntryId && index?.byId.has(selectedEntryId)) && !readOnly && !actions.busy && actions.renamingId === null,
  });
  useEffect(() => { if (state.focusRequest) setQuery(""); }, [state.focusRequest]);
  const visible = useMemo(() => {
    if (!index) return [];
    const words = searchWords(query);
    const searching = words.length > 0;
    const included = new Set<string>();
    if (searching) for (const entry of index.orderedEntries) {
      if (!holdsSearchWords(index.pathById.get(entry.id)!.toLowerCase(), words)) continue;
      let current: DataTreeEntry | undefined = entry;
      while (current && !included.has(current.id)) { included.add(current.id); current = current.parentId ? index.byId.get(current.parentId) : undefined; }
    }
    let collapsedPath: string | null = null;
    return index.orderedEntries.filter((entry) => {
      const path = index.pathById.get(entry.id)!;
      if (searching) return included.has(entry.id);
      if (collapsedPath && path.startsWith(`${collapsedPath}/`)) return false;
      collapsedPath = collapsedIds.has(entry.id) ? path : null;
      return true;
    });
  }, [index, query, collapsedIds]);
  // Row menus build their items only while open, from the actions in context, so a selection or
  // toggle does not build a menu for every visible entry.
  const nodes = useMemo<TreeViewNode[]>(() => visible.map((entry) => {
    const children = index!.childrenByParentId.get(entry.id)?.length ?? 0;
    return { id: entry.id, label: entry.name, depth: index!.pathById.get(entry.id)!.split("/").length - 1, hasChildren: children > 0, expanded: Boolean(query.trim()) || !collapsedIds.has(entry.id),
      icon: <BetweenHorizontalStartIcon className="size-3.5" />, renamable: !readOnly,
      preview: children ? <span className="text-xs tabular-nums text-muted-foreground">{children}</span> : undefined,
      trailing: <DataTreeRowMenu entryId={entry.id} name={entry.name} actionSize={actionSize} />,
    };
  }), [visible, index, collapsedIds, query, readOnly, actionSize]);
  if (!tree) return <PanelFrame><DataEmpty title="Data Tree Unavailable">Reopen the asset to reload its data.</DataEmpty></PanelFrame>;
  const definition = tree.defaultDefinitionGuid ? state.definitions.get(tree.defaultDefinitionGuid) : null;
  // The header and Tree Root stay put; only the tree scrolls, inside the panel.
  return <PanelFrame data-testid="data-tree-hierarchy-panel">
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1 border-b border-border/60 bg-panel-header p-1">
        <div className="flex items-center gap-2 pl-1"><span className="shrink-0 text-xs text-muted-foreground">Default Definition</span><DefinitionButton label="Tree Default Definition" testId="data-tree-default-definition" assigned={Boolean(definition)} name={definition?.name ?? (tree.defaultDefinitionGuid ? "Missing Definition" : "None")} disabled={readOnly || actions.busy} touchClassName={touchSizing ? "h-11" : undefined} onClick={() => setDefinitionPicker(true)} /></div>
        <div className="flex items-center gap-1">
          <SearchInput value={query} onChange={setQuery} placeholder="Search Tree" aria-label="Search Tree" className={cn("min-w-0 flex-1", touchSizing ? "h-11" : "h-7")} />
          <IconActionButton label="Add Root" variant="ghost" size={actionSize} disabled={readOnly || actions.busy} onClick={() => actions.addAndRename(null)}><PlusIcon /></IconActionButton>
          <IconActionButton label="Add Child" variant="ghost" size={actionSize} disabled={readOnly || actions.busy || !selectedEntryId} onClick={() => { if (selectedEntryId) actions.addAndRename(selectedEntryId); }}><ListPlusIcon /></IconActionButton>
        </div>
      </div>
      {actions.error ? <div className="shrink-0 p-1"><OperationError message={actions.error} /></div> : null}
      <div className="shrink-0 px-1 pt-1"><Button variant="ghost" size="sm" className={cn("w-full justify-start gap-1 rounded-sm px-1 text-[13px] font-normal", touchSizing ? "h-11" : "h-7", !state.browseBranchId && !selectedEntryId ? "bg-accent font-medium" : "hover:bg-accent/50")} onClick={() => state.browse(null)}><span className="flex size-5 items-center justify-center text-muted-foreground"><DatabaseIcon className="size-3.5" /></span>Tree Root<span className="ml-auto pr-1 text-xs tabular-nums text-muted-foreground">{tree.entries.length}</span></Button></div>
      <div ref={treeRef} className="min-h-0 flex-1">
        {!index ? <DataEmpty title="Invalid Hierarchy">Resolve the issues in Validation before editing this tree. Stored entries are preserved.</DataEmpty> : <DataTreeRowMenuItemsContext.Provider value={actions.menuItems}><TreeView nodes={nodes} selectedId={selectedEntryId} data-testid="data-tree-hierarchy" aria-label="Data Tree" touchRows={touchSizing} emptyLabel={tree.entries.length ? "No Matching Entries" : "No Entries"} onSelect={(id) => state.selectEntry(id)} onToggleExpanded={(id) => state.setCollapsedIds((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; })} onActivate={(id) => state.browse(id)} renamingId={actions.renamingId} onRenameRequest={readOnly ? undefined : actions.setRenamingId} onRenameDone={actions.finishRename} onReparent={readOnly ? undefined : (id, targetId, placement) => void actions.run(() => state.moveEntry(id, targetId, placement))} onContextMenu={(id, x, y) => { state.selectEntry(id, false); context.openMenuAt(x, y, actions.menuItems(id)); }} /></DataTreeRowMenuItemsContext.Provider>}
      </div>
    </div>
    <AssetPicker open={definitionPicker} onOpenChange={setDefinitionPicker} title="Choose Tree Default Definition" allowedTypes={["DataDefinition"]} assets={catalog.types.dataDefinitions.map((entry) => ({ ...entry, type: "DataDefinition" }))} allowNone onPick={(guid) => { setDefinitionPicker(false); void actions.run(() => state.setDefaultDefinition(guid)); }} />
    <ContextMenuOverlay menu={context.menu} onClose={context.closeMenu} />
    {actions.dialogs}
  </PanelFrame>;
}

export function DataTreeEntriesPanel(_props: IDockviewPanelProps) {
  void _props;
  const state = useDataAssetEditing();
  const { tree, index, catalog, readOnly, selectedEntryId, browseBranchId, focusRequest } = state;
  const actions = useTreeActions(state);
  const { entries: tags } = useTags();
  const gridId = useId();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [definitionFilter, setDefinitionFilter] = useState("auto");
  const [descendants, setDescendants] = useState(false);
  const [sort, setSort] = useState<{ field: string; direction: 1 | -1 } | null>(null);
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(() => new Set());
  const handledFocus = useRef<number | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(69);
  const hasTree = Boolean(tree);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => { const height = header.getBoundingClientRect().height; if (height > 0) setHeaderHeight(height); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(header);
    return () => observer?.disconnect();
  }, [hasTree]);
  const entries = useMemo(() => {
    if (!index) return [];
    if (!descendants) return index.childrenByParentId.get(browseBranchId) ?? [];
    const path = browseBranchId ? index.pathById.get(browseBranchId) : "";
    return index.orderedEntries.filter((entry) => !path || index.pathById.get(entry.id)!.startsWith(`${path}/`));
  }, [index, browseBranchId, descendants]);
  const definitionGuids = useMemo(() => [...new Set(entries.map((entry) => index!.effectiveDefinitionById.get(entry.id) ?? null))], [entries, index]);
  const guid = definitionFilter === "auto" ? definitionGuids.length === 1 ? definitionGuids[0] : undefined : definitionFilter === "none" ? null : definitionFilter;
  const definition = guid ? state.definitions.get(guid) : undefined;
  const visibleFields = useMemo(() => definition?.fields.filter((field) => !hiddenColumns.has(field.id ?? field.name)) ?? [], [definition, hiddenColumns]);
  const palettes = useColorPalettes()?.palettes;
  const cellNames = useMemo((): CellNames => ({
    enums: catalog.enumMembers, palettes: palettes ?? [], assetName: (assetGuid) => catalog.byGuid.get(assetGuid)?.header.name,
  }), [catalog.enumMembers, catalog.byGuid, palettes]);
  // Typing in the search reads a row's cells once.
  const cellTexts = useMemo(() => ({ byValues: new WeakMap<object, string>(), definitions: state.definitions, cellNames, tags }), [state.definitions, cellNames, tags]);
  const matching = useMemo(() => {
    const words = searchWords(query);
    /** Every value of an entry as its cells show it (`cellSortKey`), so no stored id is found. */
    const cellText = (entry: DataTreeEntry): string => {
      const values = shownValues(entry, state.entryInfo.get(entry.id)?.migration);
      let text = cellTexts.byValues.get(values);
      if (text === undefined) {
        const entryFields = cellTexts.definitions.get(index?.effectiveDefinitionById.get(entry.id) ?? "")?.fields ?? [];
        text = entryFields.map((field) => cellSortKey(field, values[structFieldKey(field)], cellNames, tags).join(" ")).join("\n").toLowerCase();
        cellTexts.byValues.set(values, text);
      }
      return text;
    };
    const result = entries.filter((entry) => {
      if (definitionFilter !== "auto" && index?.effectiveDefinitionById.get(entry.id) !== guid) return false;
      if (filter !== "all" && !state.entryInfo.get(entry.id)?.issues.some((issue) => issue.severity === filter)) return false;
      const path = index?.pathById.get(entry.id)?.toLowerCase() ?? "";
      const inValues = words.filter((word) => !path.includes(word));
      return inValues.length === 0 || holdsSearchWords(cellText(entry), inValues);
    });
    const field = definition?.fields.find((candidate) => structFieldKey(candidate) === sort?.field);
    if (!sort || (sort.field !== "$name" && !field)) return result;
    const sortKey = (entry: DataTreeEntry): CellSortKey => field
      ? cellSortKey(field, shownValues(entry, state.entryInfo.get(entry.id)?.migration)[sort.field], cellNames, tags)
      : [descendants ? index?.pathById.get(entry.id) ?? "" : entry.name];
    return result.map((entry) => ({ entry, key: sortKey(entry) }))
      .sort((a, b) => sort.direction * compareCellSortKeys(a.key, b.key)).map(({ entry }) => entry);
  }, [entries, definitionFilter, index, guid, filter, state.entryInfo, query, sort, descendants, cellTexts, definition, cellNames, tags]);
  const { rows: filtered, rowsProps } = useHeldRows(matching, index?.byId);
  const selected = selectedEntryId ? index?.byId.get(selectedEntryId) : undefined;
  const selectedIndex = filtered.findIndex((entry) => entry.id === selectedEntryId);
  const rowHeight = useListRowHeight();
  const gridColumns = `minmax(160px, 1.5fr) ${definition ? visibleFields.map(() => "minmax(120px, 1fr)").join(" ") : "minmax(130px, 1fr) minmax(60px, .4fr)"} minmax(105px, 1fr)`;
  useEffect(() => { setDefinitionFilter("auto"); setQuery(""); setFilter("all"); }, [browseBranchId]);
  useEffect(() => {
    if (!focusRequest || handledFocus.current === focusRequest.sequence) return;
    handledFocus.current = focusRequest.sequence;
    setQuery(""); setFilter("all"); setDefinitionFilter("auto");
    const effective = index?.effectiveDefinitionById.get(focusRequest.entryId);
    if (effective && definitionGuids.length > 1) setDefinitionFilter(effective);
    const field = effective ? state.definitions.get(effective)?.fields.find((entry) => focusRequest.path === entry.name || focusRequest.path.startsWith(`${entry.name}.`)) : undefined;
    if (field) setHiddenColumns((previous) => { const next = new Set(previous); next.delete(field.id ?? field.name); return next; });
  }, [focusRequest, index, definitionGuids, state.definitions]);
  const editCell = (entryId: string, field: StructField, value: unknown) => {
    state.selectEntry(entryId, false);
    void actions.run(() => state.updateValues([{ entryId, values: { [structFieldKey(field)]: value }, expectedDefinitionGuid: definition?.guid }], { mergeKey: `data:${entryId}:${field.id ?? field.name}` }));
  };
  const pasteCells = (entryIndex: number, columnIndex: number, text: string) => void actions.run(async () => {
    if (!definition) throw new Error("Filter to one available Definition before pasting values.");
    const cells = parseTsv(text);
    if (entryIndex + cells.length > filtered.length || columnIndex + cells[0]!.length > visibleFields.length) throw new Error("The pasted table exceeds the visible entries or columns. Add entries or show more columns, then retry.");
    const targets = cells.map((values, offset) => ({ entryId: filtered[entryIndex + offset]!.id, expectedDefinitionGuid: definition.guid, values: Object.fromEntries(values.map((value, fieldIndex) => {
      const field = visibleFields[columnIndex + fieldIndex]!;
      return [structFieldKey(field), parseCell(value, field, catalog.enumMembers)];
    })) }));
    await state.updateValues(targets, { validate: true });
    state.selectEntry(targets[0]!.entryId, false);
  });
  const sortColumn = (field: string) => setSort((previous) => ({ field, direction: previous?.field === field && previous.direction === 1 ? -1 : 1 }));
  if (!tree) return <PanelFrame><DataEmpty title="Data Tree Unavailable">Reopen the asset to reload its data.</DataEmpty></PanelFrame>;
  const entryOptions = pickerEntries(state.index);
  const branchPath = browseBranchId ? index?.pathById.get(browseBranchId) ?? "" : "";
  return <PanelFrame data-testid="data-tree-entries-panel">
    <div ref={headerRef} className="sticky top-0 z-20 flex flex-col gap-1.5 border-b border-border bg-panel-header p-2">
      <div className="flex items-center gap-1"><IconActionButton label="Parent" variant="ghost" className={TOUCH_ICON_ACTION} disabled={!browseBranchId} onClick={() => state.browse(index?.byId.get(browseBranchId ?? "")?.parentId ?? null)}><ArrowUpIcon /></IconActionButton><div className="min-w-0 flex-1"><DataTreeEntryField value={branchPath} onChange={(path) => state.browse(path ? index?.idByPath.get(path) ?? null : null)} entries={entryOptions} includeRoot hideLabel label="Browse Branch" testId="data-tree-browse-branch" /></div><span className="shrink-0 pl-1 text-xs tabular-nums text-muted-foreground">{filtered.length === entries.length ? filtered.length : `${filtered.length} / ${entries.length}`} {entries.length === 1 ? "Entry" : "Entries"}</span></div>
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="outline" size="sm" className={TOUCH_ACTION} disabled={readOnly || actions.busy} onClick={() => void actions.run(async () => { await state.addEntry(browseBranchId); setQuery(""); setFilter("all"); setDefinitionFilter("auto"); })}><PlusIcon data-icon="inline-start" />New Entry</Button>
        <NestedMenu size="chrome" trigger={<Button variant="ghost" size="sm" className={TOUCH_ACTION} disabled={!selected}>Entry<ChevronDownIcon data-icon="inline-end" /></Button>} items={selected ? actions.menuItems(selected.id) : []} />
        <NestedMenu size="chrome" trigger={<Button variant="ghost" size="sm" className={TOUCH_ACTION}>View<ChevronDownIcon data-icon="inline-end" /></Button>} items={[
          { type: "checkbox", id: "descendants", label: "Include Descendants", checked: descendants, onCheckedChange: setDescendants },
          { type: "submenu", id: "filter", label: "Filter", items: [{ type: "radio-group", id: "filter-choice", value: filter, onValueChange: setFilter, items: [{ id: "all", value: "all", label: "All Entries" }, { id: "error", value: "error", label: "Errors" }, { id: "warning", value: "warning", label: "Warnings" }] }] },
          { type: "submenu", id: "columns", label: "Columns", disabled: !definition, items: (definition?.fields ?? []).map((field) => ({ type: "checkbox", id: field.id ?? field.name, label: humanizePropertyLabel(field.name), checked: !hiddenColumns.has(field.id ?? field.name), closeOnClick: false, onCheckedChange: (checked) => setHiddenColumns((previous) => { const next = new Set(previous); if (checked) next.delete(field.id ?? field.name); else next.add(field.id ?? field.name); return next; }) })) },
          { id: "clear-sort", label: "Clear Sort", disabled: !sort, onSelect: () => setSort(null) },
          { id: "copy-entry", label: "Copy Entry Values", disabled: !selected || !visibleFields.length || index?.effectiveDefinitionById.get(selected.id) !== definition?.guid, onSelect: () => void actions.run(async () => {
            if (!selected) return;
            if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is not available in this browser.");
            const values = shownValues(selected, state.entryInfo.get(selected.id)?.migration);
            await navigator.clipboard.writeText(visibleFields.map((field) => tsvCell(values[structFieldKey(field)])).join("\t"));
          }) },
        ]} />
        <SearchDropdown title="Filter Definition" items={[{ id: "auto", label: "All Definitions" }, ...definitionGuids.map((entry) => ({ id: entry ?? "none", label: entry ? state.definitions.get(entry)?.name ?? "Missing Definition" : "No Definition" }))]} onSelect={setDefinitionFilter}><ValueButton size="sm" variant="ghost" className={cn("max-w-48", TOUCH_ACTION)} aria-label="Filter Definition"><TypeVisualIcon visual={DEFINITION_VISUAL} /><span className="min-w-0 truncate">{definitionFilter === "auto" ? definition?.name ?? "All Definitions" : definition?.name ?? "No Definition"}</span><ChevronDownIcon data-icon="inline-end" /></ValueButton></SearchDropdown>
        <SearchInput value={query} onChange={setQuery} placeholder="Search Entries" aria-label="Search Entries" className="ml-auto h-7 min-h-7 min-w-32 flex-1 pointer-coarse:min-h-[var(--touch-control)]" />
      </div>
    </div>
    <OperationError message={actions.error} />
    {!index ? <DataEmpty title="Invalid Hierarchy">Resolve the issues in Validation before editing entries.</DataEmpty> : entries.length === 0 ? <DataEmpty title="No Entries">Add an entry to this branch.</DataEmpty> : filtered.length === 0 ? <DataEmpty title="No Matching Entries">Change the search or filter to show entries.</DataEmpty> : <div role="grid" aria-label="Branch Entries" aria-rowcount={filtered.length + 1} aria-colcount={definition ? visibleFields.length + 2 : 4} aria-activedescendant={selectedIndex >= 0 ? `${gridId}-${selectedEntryId}` : undefined} tabIndex={0} className="min-w-full outline-none" style={{ width: Math.max(420, 265 + (definition ? visibleFields.length * 120 : 190)) }} onKeyDown={(event) => {
      if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
      let next: number;
      if (event.key === "ArrowDown") next = Math.min(filtered.length - 1, selectedIndex + 1);
      else if (event.key === "ArrowUp") next = Math.max(0, selectedIndex - 1);
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = filtered.length - 1;
      else if (event.key === "Enter" && selected) { event.preventDefault(); state.focusField(selected.id, ""); return; }
      else return;
      event.preventDefault(); state.selectEntry(filtered[next]?.id ?? null, false);
    }}>
      <div role="row" className="sticky z-10 grid h-7 items-center border-b border-border bg-panel-header text-xs text-muted-foreground pointer-coarse:h-[var(--touch-control)]" style={{ gridTemplateColumns: gridColumns, top: headerHeight }}>
        <span role="columnheader" aria-sort={sort?.field === "$name" ? sort.direction === 1 ? "ascending" : "descending" : "none"}><Button variant="ghost" size="xs" aria-label="Sort by Entry Name" className="w-full justify-start px-2 pointer-coarse:min-h-[var(--touch-control)]" onClick={() => sortColumn("$name")}>{descendants ? "Path" : "Name"}{sort?.field === "$name" ? sort.direction === 1 ? " ↑" : " ↓" : ""}</Button></span>
        {definition ? visibleFields.map((field) => <span role="columnheader" key={field.id ?? field.name} aria-sort={sort?.field === structFieldKey(field) ? sort.direction === 1 ? "ascending" : "descending" : "none"}><Button variant="ghost" size="xs" className="w-full justify-start truncate px-2 pointer-coarse:min-h-[var(--touch-control)]" aria-label={`Sort by ${humanizePropertyLabel(field.name)}`} onClick={() => sortColumn(structFieldKey(field))}>{humanizePropertyLabel(field.name)}{sort?.field === structFieldKey(field) ? sort.direction === 1 ? " ↑" : " ↓" : ""}</Button></span>) : <><span role="columnheader" className="px-2">Definition</span><span role="columnheader" className="px-2">Children</span></>}
        <span role="columnheader" className="px-2">Status</span>
      </div>
      <div role="rowgroup" {...rowsProps}><WindowedList itemCount={filtered.length} rowHeight={rowHeight} activeIndex={selectedIndex}>{(entryIndex) => {
        const entry = filtered[entryIndex]!;
        const info = state.entryInfo.get(entry.id);
        const migration = info?.migration;
        const issues = info?.issues ?? [];
        const errors = issues.filter((issue) => issue.severity === "error").length;
        const warnings = issues.length - errors;
        const needsApply = requiresApply(migration);
        const status = needsApply ? "Definition Changed" : errors ? `${errors} Error${errors === 1 ? "" : "s"}` : warnings ? `${warnings} Warning${warnings === 1 ? "" : "s"}` : "";
        const values = shownValues(entry, migration);
        const effective = index.effectiveDefinitionById.get(entry.id);
        return <div key={entry.id} id={`${gridId}-${entry.id}`} role="row" aria-rowindex={entryIndex + 2} aria-selected={selectedEntryId === entry.id} data-testid={`data-tree-entry-${entry.id}`} className={cn("grid h-full cursor-default items-center border-b border-border/40 text-xs", selectedEntryId === entry.id ? "bg-accent" : cn(entryIndex % 2 === 1 && "bg-list-stripe", "hover:bg-accent/40"))} style={{ gridTemplateColumns: gridColumns }} onClick={() => state.selectEntry(entry.id, false)} onDoubleClick={() => state.browse(entry.id)}>
          <span role="gridcell" className="truncate px-2 font-medium" title={index.pathById.get(entry.id)}>{descendants ? index.pathById.get(entry.id) : entry.name}</span>
          {definition ? visibleFields.map((field, columnIndex) => <div key={field.id ?? field.name} role="gridcell" className="min-w-0 px-1" onDoubleClick={(event) => event.stopPropagation()} onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            if (!/[\t\r\n]/.test(text)) return;
            event.preventDefault(); pasteCells(entryIndex, columnIndex, text);
          }}><DataEntryCell field={field} value={values[structFieldKey(field)]} label={`${entry.name} ${humanizePropertyLabel(field.name)}`} editable={!readOnly && !needsApply && !migrationBlocked(migration)} enums={catalog.enumMembers} onChange={(value) => editCell(entry.id, field, value)} preview={previewValue(field, values[structFieldKey(field)], cellNames)} /></div>) : <><span role="gridcell" className="truncate px-2 text-muted-foreground">{effective ? state.definitions.get(effective)?.name ?? "Missing Definition" : "None"}</span><span role="gridcell" className="px-2 tabular-nums text-muted-foreground">{index.childrenByParentId.get(entry.id)?.length ?? 0}</span></>}
          <span role="gridcell" className={cn("truncate px-2", errors ? "text-destructive" : needsApply || warnings ? "text-(--warning)" : "text-muted-foreground")}>{status}</span>
        </div>;
      }}</WindowedList></div>
    </div>}
    {actions.dialogs}
  </PanelFrame>;
}

/** Where the entry's Definition comes from while it has none of its own, and what it is there. */
function inheritedDefinition(state: TreeState, entry: DataTreeEntry): string {
  // None on an ancestor is passed, as `inheritedDataDefinition` resolves it.
  let ancestor = entry.parentId ? state.index?.byId.get(entry.parentId) : undefined;
  while (ancestor) {
    if (typeof ancestor.definitionGuid === "string") return `Inherited from ${state.index?.pathById.get(ancestor.id)}.`;
    ancestor = ancestor.parentId ? state.index?.byId.get(ancestor.parentId) : undefined;
  }
  return "Inherited from the tree's default Definition.";
}

export function DataTreeValuesPanel(_props: IDockviewPanelProps) {
  void _props;
  const state = useDataAssetEditing();
  const { index, catalog, selectedEntryId, readOnly, focusRequest } = state;
  const actions = useTreeActions(state);
  const entry = selectedEntryId ? index?.byId.get(selectedEntryId) : undefined;
  const effective = entry ? index?.effectiveDefinitionById.get(entry.id) : null;
  const definition = effective ? state.definitions.get(effective) : undefined;
  const migration = entry ? state.entryInfo.get(entry.id)?.migration : null;
  const issues = entry ? state.entryInfo.get(entry.id)?.issues ?? [] : [];
  const [review, setReview] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [definitionPicker, setDefinitionPicker] = useState(false);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const recursive = issues.some((issue) => issue.code === "recursive-schema");
  const defaults = useMemo(() => definition && !recursive ? createDataEntryForDefinition(definition.guid, definition.fields, catalog.schemas).values : {}, [definition, catalog.schemas, recursive]);
  const editable = !readOnly && !requiresApply(migration) && !migrationBlocked(migration);
  const changed = Boolean(migration?.changes.some((change) => change.kind !== "removed"));
  // Stored values of fields the Definition no longer has: kept for recovery until discarded.
  const retained = migration?.changes.filter((change) => change.kind === "removed").map((change) => change.path) ?? [];
  const discardRetained = () => { void actions.run(() => state.applyDefinition(entry!.id, { discardRetained: true })); setReview(false); setDiscard(false); };
  useEffect(() => { setReview(false); setDiscard(false); }, [selectedEntryId]);
  useEffect(() => {
    if (!focusRequest || focusRequest.entryId !== selectedEntryId) return;
    const fields = Array.from(fieldsRef.current?.querySelectorAll<HTMLElement>("[data-data-field]") ?? []);
    const field = fields.find((item) => item.dataset.dataField === focusRequest.path) ?? fields.find((item) => focusRequest.path.startsWith(`${item.dataset.dataField}.`)) ?? fields[0];
    const control = field?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled]), select:not([disabled])") ?? field?.querySelector<HTMLElement>('[id^="property-"]:not([disabled]), button:not([disabled]), [tabindex]');
    field?.scrollIntoView?.({ block: "nearest" }); control?.focus();
  }, [focusRequest, selectedEntryId]);
  if (!entry) return <PanelFrame data-testid="data-tree-values-panel"><DataEmpty title={index ? "Select an Entry" : "Invalid Hierarchy"}>{index ? "Select an entry to edit its owned values and Definition." : "Resolve the issues in Validation before editing this tree."}</DataEmpty></PanelFrame>;
  const entryPath = index?.pathById.get(entry.id) ?? entry.name;
  const fieldCount = definition && !recursive ? definition.fields.length : 0;
  return <PanelFrame data-testid="data-tree-values-panel">
    <div className="flex flex-col" ref={fieldsRef}>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-panel-header px-2 py-1.5">
        <BetweenHorizontalStartIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium" title={entry.name}>{entry.name}</span>
          {entryPath !== entry.name ? <span className="truncate text-xs text-muted-foreground" title={entryPath}>{entryPath}</span> : null}
        </div>
        <NestedMenu size="chrome" items={actions.menuItems(entry.id)} trigger={<Button variant="ghost" size="icon-xs" className={TOUCH_ICON_ACTION} aria-label="Selected Entry Menu"><MoreHorizontalIcon className="size-3.5" /></Button>} />
      </div>
      <PropertyGrid rows={[{
        id: "entry-definition", kind: "asset", label: "Definition", value: effective ?? null,
        displayLabel: definition?.name ?? (effective ? "Missing Definition" : undefined), displayType: "Data Definition", visual: { assetType: "DataDefinition" }, placeholder: "None",
        assetTypes: ["DataDefinition"], disabled: readOnly || actions.busy,
        description: entry.definitionGuid === undefined ? inheritedDefinition(state, entry) : undefined,
        inherits: true, overridden: entry.definitionGuid !== undefined,
        onReset: readOnly || actions.busy ? undefined : () => void actions.run(() => state.setEntryDefinition(entry.id, undefined)),
        onPick: () => setDefinitionPicker(true),
        onChange: (guid) => void actions.run(() => state.setEntryDefinition(entry.id, guid)),
      }]} />
      {actions.error || changed || retained.length || recursive ? <div className="flex flex-col gap-2 px-2 pb-2">
        <OperationError message={actions.error} />
        {changed ? <Alert><AlertTitle>Definition Changed</AlertTitle><AlertDescription>{requiresApply(migration) ? "Review the field changes before editing this entry." : "Edit or reset changed values to match the Definition."}<Button size="sm" variant="outline" className={cn(TOUCH_ACTION, "mt-1.5 flex")} disabled={readOnly} onClick={() => setReview(true)}>Review Changes</Button></AlertDescription></Alert> : null}
        {retained.length ? <Alert data-testid="data-retained-values"><AlertTitle>Retained Values</AlertTitle><AlertDescription>{retained.length === 1 ? "1 stored value is" : `${retained.length} stored values are`} no longer in the Definition and kept for recovery.<Button size="sm" variant="outline" className={cn(TOUCH_ACTION, "mt-1.5 flex")} disabled={readOnly || actions.busy} onClick={() => setDiscard(true)}>Discard Retained Values</Button></AlertDescription></Alert> : null}
        {recursive ? <Alert variant="destructive"><AlertTitle>Recursive Definition</AlertTitle><AlertDescription>Remove the circular record reference before editing these values.</AlertDescription></Alert> : null}
      </div> : null}
      <PropertySectionTitle aside={issues.length ? <span className="font-normal text-destructive">{issues.length} {issues.length === 1 ? "Issue" : "Issues"}</span> : fieldCount ? <span className="font-normal tabular-nums text-muted-foreground">{fieldCount}</span> : null}>Values</PropertySectionTitle>
      {!definition ? <DataEmpty title={effective ? "Definition Missing" : "Untyped Entry"}>{effective ? "Restore or choose a Data Definition to edit these values. Stored values are preserved." : "Choose a Definition to edit typed values. This entry can still contain children; stored values are preserved."}</DataEmpty> : (recursive ? [] : definition.fields).map((field) => <DataValueEditor key={`${entry.id}:${field.id ?? field.name}`} field={field} value={shownValues(entry, migration)[structFieldKey(field)]} defaultValue={defaults[structFieldKey(field)]} onChange={(value) => void actions.run(() => state.updateValues([{ entryId: entry.id, values: { [structFieldKey(field)]: value }, expectedDefinitionGuid: definition.guid }], { mergeKey: `data:${entry.id}:${field.id ?? field.name}` }))} label={humanizePropertyLabel(field.name)} path={field.name} disabled={!editable} catalog={catalog} issues={issues} />)}
    </div>
    <AssetPicker open={definitionPicker} onOpenChange={setDefinitionPicker} title="Pick Entry Definition" allowedTypes={["DataDefinition"]} assets={catalog.types.dataDefinitions.map((item) => ({ ...item, type: "DataDefinition" }))} allowNone onPick={(guid) => { setDefinitionPicker(false); void actions.run(() => state.setEntryDefinition(entry.id, guid)); }} />
    <AlertDialog open={review} onOpenChange={setReview}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Update Entry Fields</AlertDialogTitle><AlertDialogDescription>Apply the current Data Definition to this entry. Removed fields remain stored for recovery. Values belong to this entry; changing them does not change its children. Undo restores the previous values.</AlertDialogDescription></AlertDialogHeader>
      <ul className="max-h-64 overflow-y-auto rounded-md border border-border bg-muted/30 p-2 text-sm">{migration?.changes.map((change, position) => <li key={position} className="py-1">{humanizePropertyLabel(change.kind)}: {change.previousPath ? `${change.previousPath} → ` : ""}{change.path}</li>)}</ul>
      {migrationBlocked(migration) ? <Alert variant="destructive"><AlertTitle>Resolve Definition Conflicts</AlertTitle><AlertDescription>{migration?.issues.filter((issue) => issue.severity === "error").map((issue) => issue.message).join(" ")}</AlertDescription></Alert> : null}
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>{retained.length ? <AlertDialogAction variant="outline" disabled={readOnly} onClick={() => { setReview(false); setDiscard(true); }}>Discard Retained Values</AlertDialogAction> : null}<AlertDialogAction disabled={readOnly || migrationBlocked(migration)} onClick={() => { void actions.run(() => state.applyDefinition(entry.id)); setReview(false); }}>Apply Changes</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Discard Retained Values</AlertDialogTitle><AlertDialogDescription>Remove the stored values of fields that are no longer in the Data Definition, and apply its field changes to this entry. Undo restores them.</AlertDialogDescription></AlertDialogHeader>
      <ul className="max-h-64 overflow-y-auto rounded-md border border-border bg-muted/30 p-2 text-sm">{retained.map((path) => <li key={path} className="py-1">{path}</li>)}</ul>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={readOnly} onClick={discardRetained}>Discard</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    {actions.dialogs}
  </PanelFrame>;
}

export function DataTreeValidationPanel(_props: IDockviewPanelProps) {
  void _props;
  const state = useDataAssetEditing();
  const { validation, index, focusRequest } = state;
  const errors = validation.filter((issue) => issue.severity === "error").length;
  const openIssue = (issue: (typeof validation)[number]) => {
    if (issue.entryId) state.focusField(issue.entryId, issue.path);
    else state.documents.activateDockPanel("data-tree-hierarchy");
  };
  return <PanelFrame data-testid="data-tree-validation-panel">
    <div className="sticky top-0 z-10 flex h-7 items-center border-b border-border bg-panel-header px-2 text-xs text-muted-foreground">{errors} {errors === 1 ? "Error" : "Errors"}, {validation.length - errors} {validation.length - errors === 1 ? "Warning" : "Warnings"}</div>
    {validation.length === 0 ? <DataEmpty title="No Issues">The hierarchy and typed entries are valid.</DataEmpty> : <WindowedList itemCount={validation.length} rowHeight={44}>{(position) => {
      const issue = validation[position]!;
      return <div className={cn("h-full", position % 2 === 1 && "bg-list-stripe")}><DiagnosticResultRow severity={issue.severity} message={issue.message} location={diagnosticLocation(issue.entryId ? index?.pathById.get(issue.entryId) : "Tree", issue.path ? humanizePropertyLabel(issue.path) : undefined)} selected={focusRequest?.entryId === issue.entryId && focusRequest?.path === issue.path} onSelect={() => openIssue(issue)} onOpen={() => openIssue(issue)} testId="data-validation-issue" /></div>;
    }}</WindowedList>}
  </PanelFrame>;
}
