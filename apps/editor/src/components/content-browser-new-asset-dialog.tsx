import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ChevronRightIcon, FolderIcon } from "lucide-react";
import type { FolderNode } from "@haptic/assets";
import {
  SearchDropdown,
  SearchInput,
  AssetPicker,
  AssetPickerControl,
  LabelHint,
  TreeView,
  TypeVisualIcon,
  resolveTypeVisual,
  walkAncestry,
  type SearchDialogItem,
} from "@haptic/editor-kit";
import { contentEntryNameError } from "@haptic/assets";
import { MAX_CLASS_INHERITANCE_DEPTH } from "@haptic/object-model";
import { Button } from "@haptic/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";
import {
  CREATABLE_ASSET_TYPE_GROUPS,
  buildParentClassTreeRows,
  parentClassPickerScope,
  classParentLookup,
  creatableAssetTypeDescription,
  creatableAssetTypeLabel,
  type CreatableAssetType,
} from "../lib/content-browser-helpers";
import { CONTENT_BROWSER_FOLDER_COLOR } from "./content-browser-folder-tile";
import { FolderPickerDialog } from "./folder-picker-dialog";
import { extensionAssetTypeVisual, type ExtensionAssetTypeDescriptor } from "../lib/extension-asset-types";
import { hasTouchInput } from "../lib/touch-input";
import { usePhoneLayout, usePhoneTouchSizing } from "../shell/use-platform-layout";

export type NewAssetClassAssetRef = {
  path?: string;
  header: { type: string; name: string; parentClass?: string | null };
};

export interface ContentBrowserNewAssetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Chosen beforehand in the New Asset type menu. */
  type: CreatableAssetType;
  /** An extension asset type chosen instead; it replaces `type` while set. */
  extensionType?: ExtensionAssetTypeDescriptor | null;
  name: string;
  onNameChange: (name: string) => void;
  parentClass: string;
  onParentClassChange: (parentClass: string) => void;
  /** A new Material's starter graph: empty, or built-in water's look for a Water asset's Custom Material. */
  waterStarter?: boolean;
  onWaterStarterChange?: (water: boolean) => void;
  definitionGuid?: string | null;
  onDefinitionGuidChange?: (guid: string | null) => void;
  definitionAssets?: readonly { guid: string; name: string; type: string }[];
  /** A 2D or 3D Timeline Clip's Timeline Asset; null creates one named after the clip. */
  timelineAssetGuid?: string | null;
  onTimelineAssetGuidChange?: (guid: string | null) => void;
  timelineAssets?: readonly { guid: string; name: string; type: string }[];
  /** A 3D Animation Graph's Skeleton: its pickers offer only Animations on it. */
  skeletonGuid?: string | null;
  onSkeletonGuidChange?: (guid: string | null) => void;
  skeletonAssets?: readonly { guid: string; name: string; type: string }[];
  /** Project + enabled-plugin Class assets for the Parent Class tree. */
  classAssets?: readonly NewAssetClassAssetRef[];
  /** Why the name is taken: by a file in the folder, or by another Class's id. */
  takenNameError?: string | null;
  /** Content Browser folder the asset is written to (`assets/Characters`). */
  destinationFolder?: string;
  /** Picks another folder from the Location button; without it Location is read-only. */
  onDestinationFolderChange?: (folder: string) => void;
  /** One tree per content root, for the Location picker. */
  folderTrees?: readonly FolderNode[];
  /** Folders the Location picker shows muted (read-only roots). */
  isFolderDisabled?: (path: string) => boolean;
  busy?: boolean;
  error?: string | null;
  onCreate: () => void;
}

/**
 * Phones put a row's label beside its control so the form leaves room for the
 * Parent Class tree. The label column fits "Parent Class", so the Name,
 * Location and Parent Class controls line up.
 */
// `min-w-24` too: a Field stretches its children (`*:w-full`), which overrides a plain width.
const PHONE_ROW_LABEL = "w-24 min-w-24 shrink-0 whitespace-nowrap";
const PHONE_ROW_FIELD = "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 [&>[data-slot=field-error]]:col-start-2";

/** Where the asset is written; a button that opens the folder picker when the caller allows a change. */
function NewAssetLocation({
  folder,
  busy,
  onChange,
  folderTrees,
  isFolderDisabled,
  inline = false,
}: {
  /** Label beside the control (phones) instead of above it. */
  inline?: boolean;
  folder: string;
  busy: boolean;
  onChange?: (folder: string) => void;
  folderTrees: readonly FolderNode[];
  isFolderDisabled?: (path: string) => boolean;
}) {
  const [picking, setPicking] = useState(false);
  const path = (
    <>
      <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-left" title={folder} data-testid="new-asset-location-path">{folder}</span>
    </>
  );
  return (
    <FieldGroup>
      <Field className={cn(inline && PHONE_ROW_FIELD)}>
        <FieldLabel htmlFor={onChange ? "new-asset-location" : undefined} className={cn(inline && PHONE_ROW_LABEL)}>Location</FieldLabel>
        {onChange ? (
          <Button
            id="new-asset-location"
            type="button"
            variant="outline"
            size="sm"
            className="w-full justify-start gap-1.5 font-normal"
            aria-label={`Location: ${folder}. Choose Location`}
            disabled={busy}
            onClick={() => setPicking(true)}
            data-testid="new-asset-location"
          >
            {path}
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        ) : (
          <div className="flex min-h-[var(--chrome-row,28px)] min-w-0 items-center gap-1.5 text-sm" data-testid="new-asset-location">
            {path}
          </div>
        )}
      </Field>
      {picking && onChange ? (
        <FolderPickerDialog
          open
          onOpenChange={setPicking}
          title="Choose Location"
          confirmLabel="Choose"
          folderTrees={folderTrees}
          initialPath={folder}
          isDisabled={isFolderDisabled}
          onConfirm={(next) => {
            onChange(next);
            setPicking(false);
          }}
          data-testid="new-asset-location-picker"
        />
      ) : null}
    </FieldGroup>
  );
}

/** New Asset menu id of the Folder entry, which is no asset type. */
export const NEW_ASSET_FOLDER_ID = "folder";

/** New Asset menu category of the Folder entry, above every asset type group. */
export const NEW_ASSET_STRUCTURE_GROUP = "Structure";

const NEW_ASSET_TYPE_ITEMS: SearchDialogItem[] = [
  // First, in its own category: a folder is made at once and renamed inline,
  // with no dialog. Grey like the Content Browser's folder tiles.
  {
    id: NEW_ASSET_FOLDER_ID,
    label: "Folder",
    group: NEW_ASSET_STRUCTURE_GROUP,
    keywords: "New Folder Directory",
    leading: (
      <TypeVisualIcon
        visual={{
          ...resolveTypeVisual({ family: "folder" }),
          icon: FolderIcon,
          iconKey: "Folder",
          colorVar: CONTENT_BROWSER_FOLDER_COLOR,
        }}
      />
    ),
  },
  ...CREATABLE_ASSET_TYPE_GROUPS.flatMap((group) =>
    group.types.map((type) => ({
      id: type,
      label: creatableAssetTypeLabel(type),
      group: group.label,
      keywords: type,
      leading: <TypeVisualIcon visual={resolveTypeVisual({ assetType: type })} />,
    })),
  ),
];

/**
 * Compact searchable menu: Folder under Structure, then the creatable types
 * grouped by category, then enabled extensions' asset types under their
 * categories. Folder creates a folder; a type opens the New Asset dialog.
 */
export function ContentBrowserNewAssetMenu({
  open,
  onOpenChange,
  anchor,
  onSelect,
  extensionTypes = [],
  onSelectExtension,
  onNewFolder,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Viewport point for a menu opened from empty grid space; `null` opens under the trigger. */
  anchor: { x: number; y: number } | null;
  onSelect: (type: CreatableAssetType) => void;
  extensionTypes?: readonly ExtensionAssetTypeDescriptor[];
  onSelectExtension?: (type: ExtensionAssetTypeDescriptor) => void;
  /** The Folder entry: creates a folder in the open folder and renames it inline. */
  onNewFolder: () => void;
  children: ReactElement;
}) {
  const items = useMemo(() => extensionTypes.length === 0 || !onSelectExtension ? NEW_ASSET_TYPE_ITEMS : [
    ...NEW_ASSET_TYPE_ITEMS,
    ...extensionTypes.map((type): SearchDialogItem => ({
      id: type.type,
      label: type.title,
      group: type.category,
      keywords: `${type.extensionName} ${type.id}`,
      leading: <TypeVisualIcon visual={extensionAssetTypeVisual(type)} />,
    })),
  ], [extensionTypes, onSelectExtension]);
  return (
    <SearchDropdown
      open={open}
      onOpenChange={onOpenChange}
      anchor={anchor}
      title="New Asset"
      placeholder="Search Asset Types"
      emptyLabel="No asset types match the search."
      items={items}
      onSelect={(id) => {
        const extensionType = extensionTypes.find((type) => type.type === id);
        if (id === NEW_ASSET_FOLDER_ID) onNewFolder();
        else if (extensionType) onSelectExtension?.(extensionType);
        else onSelect(id as CreatableAssetType);
      }}
      data-testid="new-asset-type-menu"
    >
      {children}
    </SearchDropdown>
  );
}

export function ContentBrowserNewAssetDialog({
  open,
  onOpenChange,
  type: builtInType,
  extensionType = null,
  name,
  onNameChange,
  parentClass,
  onParentClassChange,
  waterStarter = false,
  onWaterStarterChange,
  definitionGuid = null,
  onDefinitionGuidChange,
  definitionAssets = [],
  timelineAssetGuid = null,
  onTimelineAssetGuidChange,
  timelineAssets = [],
  skeletonGuid = null,
  onSkeletonGuidChange,
  skeletonAssets = [],
  classAssets = [],
  takenNameError = null,
  destinationFolder,
  onDestinationFolderChange,
  folderTrees = [],
  isFolderDisabled,
  busy = false,
  error = null,
  onCreate,
}: ContentBrowserNewAssetDialogProps) {
  const phone = usePhoneLayout();
  const touchSizing = usePhoneTouchSizing();
  const [parentSearch, setParentSearch] = useState("");
  const [definitionPickerOpen, setDefinitionPickerOpen] = useState(false);
  const [timelinePickerOpen, setTimelinePickerOpen] = useState(false);
  const [skeletonPickerOpen, setSkeletonPickerOpen] = useState(false);
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());
  const detailsRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Built-in options (Parent Class, Material starter, Data Definition, Timeline Asset) never apply to an extension type.
  const type = extensionType ? null : builtInType;
  const selectedVisual = extensionType ? extensionAssetTypeVisual(extensionType) : resolveTypeVisual({ assetType: builtInType });
  const isData = type === "DataTree";
  // A Class and a Code asset pick their parent from the same tree; a Code asset's lists Code parents only.
  const isClassType = type === "Class" || type === "Code";
  const parentLabel = type === "Code" ? "Parent" : "Parent Class";
  const isClip = type === "TimelineClip2D" || type === "TimelineClip3D";
  // The same rule as Rename, so a created name can always be renamed back.
  const nameError = name.trim() ? contentEntryNameError(name) : null;
  const nameInvalid = Boolean(takenNameError) || Boolean(nameError);
  const typeLabel = extensionType ? extensionType.title : creatableAssetTypeLabel(builtInType);
  const typeDescription = extensionType
    ? extensionType.description ?? `Added by ${extensionType.extensionName}.`
    : creatableAssetTypeDescription(builtInType);

  useEffect(() => {
    if (open) setParentSearch("");
  }, [open]);

  const canCreate = !busy && !nameInvalid && Boolean(name.trim());

  const parentOf = useMemo(() => classParentLookup(classAssets), [classAssets]);
  const parentRows = useMemo(
    () =>
      buildParentClassTreeRows(classAssets, {
        search: parentSearch,
        maxDepth: MAX_CLASS_INHERITANCE_DEPTH,
        ...parentClassPickerScope(type ?? "Class"),
      }),
    [classAssets, parentSearch, type],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="content-browser-new-asset-dialog"
        // Desktop starts in Name; touch skips the text field so the keyboard
        // does not cover the dialog.
        initialFocus={() => (phone || hasTouchInput() ? detailsRef.current : nameRef.current)}
        className={cn(
          "max-w-none sm:max-w-none",
          phone
            ? "editor-dialog-large"
            : "h-[80dvh] w-[max(50vw,min(36rem,calc(100vw-2rem)))]",
        )}
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
      >
        {/* The default header height; on a coarse pointer it holds the 44px close button. */}
        <DialogHeader className="shrink-0 border-b py-2 pl-3 pointer-coarse:min-h-13 pointer-coarse:pt-3 pointer-coarse:pb-1">
          <DialogTitle>New Asset</DialogTitle>
        </DialogHeader>
        <aside
          ref={detailsRef}
          tabIndex={-1}
          data-testid="new-asset-details"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain outline-none"
        >
          <div
            className={cn(
              "flex shrink-0 flex-col gap-3 p-3",
              isClassType && "border-b",
            )}
          >
            {phone ? (
              // One compact line on phones: the type name always shows; the
              // description takes what is left and keeps its full text as a title.
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                  <TypeVisualIcon visual={selectedVisual} />
                </span>
                <p className="max-w-[70%] shrink-0 truncate font-medium">{typeLabel}</p>
                <p
                  className="min-w-0 flex-1 truncate text-sm text-muted-foreground"
                  title={typeDescription}
                  data-testid="new-asset-type-description"
                >
                  {typeDescription}
                </p>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                  <TypeVisualIcon visual={selectedVisual} />
                </span>
                <div className="min-w-0 flex flex-col gap-1">
                  <p className="truncate font-medium">{typeLabel}</p>
                  <p className="text-sm text-muted-foreground" data-testid="new-asset-type-description">
                    {typeDescription}
                  </p>
                </div>
              </div>
            )}
            <FieldGroup>
              <Field data-invalid={nameInvalid || undefined} className={cn(phone && PHONE_ROW_FIELD)}>
                <FieldLabel htmlFor="new-asset-name" className={cn(phone && PHONE_ROW_LABEL)}>{type === "Code" ? "Class Name" : "Name"}</FieldLabel>
                <Input
                  ref={nameRef}
                  id="new-asset-name"
                  data-testid="new-asset-name"
                  className="min-h-[var(--chrome-row,28px)]"
                  value={name}
                  aria-invalid={nameInvalid || undefined}
                  aria-describedby={nameInvalid ? "new-asset-name-error" : undefined}
                  onChange={(event) => onNameChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (canCreate) onCreate();
                    }
                  }}
                />
                {nameError ? (
                  <FieldError id="new-asset-name-error" data-testid="new-asset-name-invalid">
                    {nameError}
                  </FieldError>
                ) : takenNameError ? (
                  <FieldError id="new-asset-name-error" data-testid="new-asset-name-taken">
                    {takenNameError}
                  </FieldError>
                ) : null}
              </Field>
            </FieldGroup>
            {type === "Material" ? (
              <FieldGroup>
                <Field><LabelHint hint="Water starts from the built-in water's look, to edit and use as a Water asset's Custom Material."><FieldLabel>Starter</FieldLabel></LabelHint>
                  <ToggleGroup value={[waterStarter ? "water" : "empty"]} onValueChange={(values) => { const value = values[0]; if (value === "empty" || value === "water") onWaterStarterChange?.(value === "water"); }} variant="outline" size="sm" aria-label="Starter">
                    <ToggleGroupItem value="empty">Empty</ToggleGroupItem>
                    <ToggleGroupItem value="water">Water</ToggleGroupItem>
                  </ToggleGroup>
                </Field>
              </FieldGroup>
            ) : null}
            {isData ? (
              <FieldGroup><Field><FieldLabel>Default Definition</FieldLabel>
                <AssetPickerControl value={definitionGuid}>
                  <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => setDefinitionPickerOpen(true)} data-testid="new-asset-definition" disabled={busy}>
                    {definitionAssets.find(asset => asset.guid === definitionGuid)?.name ?? "None"}
                  </Button>
                </AssetPickerControl>
                <AssetPicker open={definitionPickerOpen} onOpenChange={setDefinitionPickerOpen} assets={[...definitionAssets]} allowedTypes={["DataDefinition"]} allowNone title="Choose Default Definition" onPick={guid => { onDefinitionGuidChange?.(guid); setDefinitionPickerOpen(false); }} />
              </Field></FieldGroup>
            ) : null}
            {isClip ? (
              <FieldGroup><Field><LabelHint hint="Scripts reach the clip through this Timeline Asset."><FieldLabel>Timeline Asset</FieldLabel></LabelHint>
                <AssetPickerControl value={timelineAssetGuid}>
                  <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => setTimelinePickerOpen(true)} data-testid="new-asset-timeline" disabled={busy}>
                    {timelineAssets.find((asset) => asset.guid === timelineAssetGuid)?.name ?? "New Timeline Asset"}
                  </Button>
                </AssetPickerControl>
                {timelineAssetGuid ? null : (
                  <FieldDescription>
                    {`Required. A new Timeline Asset named ${name.trim() || "after the clip"}${name.trim() ? " Timeline" : ""} is created beside the clip.`}
                  </FieldDescription>
                )}
                {timelineAssetGuid ? (
                  <Button variant="ghost" size="sm" className="self-start" onClick={() => onTimelineAssetGuidChange?.(null)} data-testid="new-asset-timeline-new" disabled={busy}>
                    New Timeline Asset Instead
                  </Button>
                ) : null}
                <AssetPicker open={timelinePickerOpen} onOpenChange={setTimelinePickerOpen} assets={[...timelineAssets]} allowedTypes={["Timeline"]} title="Choose Timeline Asset"
                  onPick={(guid) => { if (guid) onTimelineAssetGuidChange?.(guid); setTimelinePickerOpen(false); }} />
              </Field></FieldGroup>
            ) : null}
            {type === "AnimationGraph3D" || type === "BlendSpace" ? (
              <FieldGroup><Field><FieldLabel>Skeleton</FieldLabel>
                <AssetPickerControl value={skeletonGuid}>
                  <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => setSkeletonPickerOpen(true)} data-testid="new-asset-skeleton" disabled={busy}>
                    {skeletonAssets.find((asset) => asset.guid === skeletonGuid)?.name ?? "None"}
                  </Button>
                </AssetPickerControl>
                <AssetPicker open={skeletonPickerOpen} onOpenChange={setSkeletonPickerOpen} assets={[...skeletonAssets]} allowedTypes={["Skeleton"]} allowNone title="Choose Skeleton"
                  onPick={(guid) => { onSkeletonGuidChange?.(guid); setSkeletonPickerOpen(false); }} />
              </Field></FieldGroup>
            ) : null}
            {destinationFolder ? (
              <NewAssetLocation
                folder={destinationFolder}
                busy={busy}
                onChange={onDestinationFolderChange}
                folderTrees={folderTrees}
                isFolderDisabled={isFolderDisabled}
                inline={phone}
              />
            ) : null}
          </div>
          {isClassType ? (
            // Takes the height the form leaves, never under five rows; below
            // that the details scroll as a whole.
            <div className="flex flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
                <FieldLabel className={phone ? PHONE_ROW_LABEL : "shrink-0 whitespace-nowrap"}>{parentLabel}</FieldLabel>
                <SearchInput
                  value={parentSearch}
                  onChange={setParentSearch}
                  placeholder="Search Classes"
                  aria-label={`Search ${parentLabel}`}
                  className={cn(
                    "min-h-[var(--chrome-row,28px)]",
                    touchSizing && "h-11",
                  )}
                  data-testid="new-asset-parent-search"
                />
              </div>
              {/* The tree sits out of flow so its rows never stretch the
                  details: the box keeps at least five rows' height. */}
              <div className="relative min-h-40 flex-1">
                <div className="absolute inset-0">
                <TreeView
                  data-testid="new-asset-parent"
                  aria-label={parentLabel}
                  selectedId={parentClass}
                  emptyLabel="No parent classes match the search."
                  nodes={parentRows.filter((row) => parentSearch || !walkAncestry(row.id, parentOf).slice(1).some((id) => collapsedParents.has(id))).map((row) => ({
                    id: row.id,
                    label: row.id,
                    depth: row.depth,
                    hasChildren: parentRows.some((child) => child.parentClassId === row.id),
                    expanded: Boolean(parentSearch) || !collapsedParents.has(row.id),
                    muted: !row.selectable,
                    icon: <TypeVisualIcon visual={resolveTypeVisual({ classId: row.id, parentClass: row.parentClassId, ancestry: walkAncestry(row.id, parentOf), family: "class" })} />,
                  }))}
                  onSelect={(id) => { if (parentRows.find((row) => row.id === id)?.selectable) onParentClassChange(id); }}
                  onToggleExpanded={(id) => setCollapsedParents((previous) => {
                    const next = new Set(previous);
                    if (next.has(id)) next.delete(id); else next.add(id);
                    return next;
                  })}
                />
                </div>
              </div>
            </div>
          ) : null}
        </aside>
        {error ? <Alert variant="destructive"><AlertTitle>Could Not Create Asset</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
        <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/40 px-4 py-3">
          <Button
            type="button"
            variant="outline"
            size={touchSizing ? "touch" : "default"}
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size={touchSizing ? "touch" : "default"}
            disabled={!canCreate}
            data-testid="content-browser-new-asset-create"
            onClick={() => onCreate()}
          >
            {busy ? "Creating…" : "Create"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
