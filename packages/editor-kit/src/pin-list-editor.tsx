import { useId, useState } from "react";
import { CopyPlusIcon, PlusIcon } from "lucide-react";
import { VALUE_UNITS, assetTypeLabel, humanizePropertyLabel, normalizeTag, normalizeValueUnit, typeAcceptsUnit, type DelegateSignatureType } from "@haptic/core";
import { nextCopyName } from "@haptic/assets";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { ValueButton } from "./value-button";
import { EditableName } from "./inline-rename";
import { LabelHint } from "./label-hint";
import { DocumentationHeading } from "./documentation-heading";
import { TagPicker } from "./tag-picker";
import { VariableTypeFields, type VariableContainer } from "./variable-type-fields";
import { Button } from "@haptic/ui/components/button";
import { ListRowActions } from "./list-row-actions";
import { Checkbox } from "@haptic/ui/components/checkbox";
import {
  Field,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { NamedListEditor } from "./named-list-editor";
import { TypeColorMark } from "./type-color-mark";
import { PinTypeMenu, PinTypePicker } from "./pin-type-picker";
import { ClassPicker, type ClassPickerEntry } from "./class-picker";
import { AssetPicker, type AssetPickerEntry } from "./asset-picker";
import { AssetPickerControl } from "./asset-picker-control";
import { SearchDropdown } from "./search-dropdown";
import {
  PickerIdentity,
  classRowIdentity,
  typeAssetRowIdentity,
} from "./picker-identity";
import {
  ASSET_REF_PICKER_TYPES,
  pinPickerColorVar,
  pinPickerKeepsTypeClassId,
  pinPickerShape,
  type PinPickerType,
} from "./pin-types";
import {
  DelegateSignatureField,
  type DelegateSignatureEntry,
} from "./delegate-signature-field";

export type PinListRow = {
  container?: VariableContainer;
  keyTypeId?: string;
  keyTypeClassId?: string;
  id: string;
  name: string;
  type: PinPickerType | string;
  direction?: "in" | "out";
  optional?: boolean;
  defaultValue?: string;
  enumValues?: readonly string[];
  typeClassId?: string;
  /** Number and vector rows: display unit (`VALUE_UNITS`). */
  unit?: string;
  /** Delegate rows: the input types of the signature named by `typeClassId`. */
  signature?: readonly DelegateSignatureType[];
  /** Function inputs: Pass-By-Reference. */
  byReference?: boolean;
};

/** One Asset Type choice of an asset row. */
export type PinListAssetType = { id: string; label: string; description: string };

const BUILT_IN_ASSET_TYPES: readonly PinListAssetType[] = ASSET_REF_PICKER_TYPES.map((assetType) => ({
  id: assetType,
  label: assetTypeLabel(assetType),
  description: "Asset",
}));

export type PinListEditorProps = {
  rows: PinListRow[];
  onChange: (rows: PinListRow[]) => void;
  /**
   * Called instead of `onChange` by a row's Duplicate, with the original's id
   * and the rows holding its copy (a new id, a free name, right after it), so
   * a host that stores more than the row can copy the rest.
   */
  onDuplicate?: (sourceId: string, rows: PinListRow[]) => void;
  title?: string;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  showDirection?: boolean;
  showOptional?: boolean;
  showDefault?: boolean;
  showContainer?: boolean;
  /** Offer a Unit for number and vector rows (function inputs, event parameters). */
  showUnit?: boolean;
  /** Offer Pass-By-Reference for every row except exec (function inputs). */
  showPassByReference?: boolean;
  /** Keep the list compact when another panel owns the selected row details. */
  showDetails?: boolean;
  addPosition?: "top" | "bottom";
  types?: readonly string[];
  classEntries?: readonly ClassPickerEntry[];
  typeAssets?: readonly AssetPickerEntry[];
  structAssetType?: "Structure" | "DataDefinition";
  /** Signatures a Delegate row can take (Event Dispatchers of every Class). */
  delegateSignatures?: readonly DelegateSignatureEntry[];
  /** Asset rows' Asset Type choices (`id` is the stored type); the built-in Content Browser types when absent. */
  assetTypes?: readonly PinListAssetType[];
  itemLabel?: string;
  testIdPrefix?: string;
  readOnly?: boolean;
  /**
   * Why a row's new name is refused (trimmed, empty included), given the other rows; the inline
   * rename stays open showing it. Hosts whose names are lookups pass `memberNameError` here.
   */
  validateName?: (name: string, others: readonly PinListRow[]) => string | null;
  "data-testid"?: string;
};

function isReferencePinType(type: string): boolean {
  return type === "object" || type === "class";
}

function isAssetPinType(type: string): boolean {
  return type === "asset";
}

function isTypeAssetPinType(type: string): boolean {
  return type === "struct" || type === "enum";
}

function typeAssetAllowedTypes(type: string, structAssetType?: string): string[] {
  return type === "enum" ? ["Enum"] : structAssetType ? [structAssetType] : ["Structure", "DataDefinition"];
}

function patchRow(
  rows: PinListRow[],
  id: string,
  patch: Partial<PinListRow>,
): PinListRow[] {
  return rows.map((row) => {
    if (row.id !== id) return row;
    const resolved = patch.type === "tagContainer" ? { ...patch, type: "struct", typeClassId: "engine:TagContainer" } : patch;
    const next = { ...row, ...resolved };
    const dropsClassId =
      !("typeClassId" in resolved) &&
      !pinPickerKeepsTypeClassId(row.type, String(resolved.type));
    if ("type" in resolved && (dropsClassId || (row.typeClassId === "engine:TagContainer" && patch.type !== "tagContainer" && patch.typeClassId === undefined))) {
      delete next.typeClassId;
    }
    if (!next.unit || !typeAcceptsUnit(String(next.type))) delete next.unit;
    // A Delegate starts with No Inputs; any other type has no signature.
    if (next.type !== "delegate") delete next.signature;
    else if (!next.signature) next.signature = [];
    return next;
  });
}

function moveRow(
  rows: PinListRow[],
  index: number,
  delta: number,
): PinListRow[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= rows.length) return rows;
  const next = [...rows];
  const current = next[index]!;
  next[index] = next[nextIndex]!;
  next[nextIndex] = current;
  return next;
}

/** `NewField`, then `NewField_1`, … so new rows never collide with existing names. */
function nextPinRowName(rows: readonly PinListRow[], itemLabel: string): string {
  return nextCopyName(`New${itemLabel.replace(/\s+/g, "")}`, rows.map((row) => row.name));
}

function addPin(
  rows: PinListRow[],
  id: string,
  name: string,
  type: string,
  direction: "in" | "out" | undefined,
): PinListRow[] {
  const row: PinListRow = { id, name, type: "float", ...(direction ? { direction } : {}) };
  return patchRow([...rows, row], id, { type });
}

/** A copy of the row (new id, free name) right after it. */
function duplicatePin(rows: PinListRow[], index: number, id: string): PinListRow[] {
  const row = rows[index];
  if (!row) return rows;
  const copy: PinListRow = {
    ...structuredClone(row),
    id,
    name: nextCopyName(row.name, rows.map((entry) => entry.name)),
  };
  return [...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)];
}

/** Compact Unreal-like pin rows: color chip, renameable name, type picker, move/remove. Add picks a type first; Duplicate beside it copies the selected row. */
export function PinListEditor({
  rows,
  onChange,
  onDuplicate,
  title,
  selectedId,
  onSelect,
  showDirection = false,
  showOptional = true,
  showDefault = true,
  showContainer = false,
  showUnit = false,
  showPassByReference = false,
  showDetails = true,
  addPosition = "bottom",
  types,
  classEntries = [],
  typeAssets,
  structAssetType,
  delegateSignatures = [],
  assetTypes = BUILT_IN_ASSET_TYPES,
  itemLabel = "Pin",
  testIdPrefix = "pin",
  readOnly: readOnlyByHost = false,
  validateName,
  "data-testid": testId = "pin-list-editor",
}: PinListEditorProps) {
  const inheritedReadOnly = useEditorReadOnly();
  const readOnly = readOnlyByHost || inheritedReadOnly;
  // Two lists with the same rows can be mounted at once, one in each open tab.
  const listId = useId();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const effectiveSelectedId = selectedId === undefined ? localSelectedId : selectedId;
  const structLabel = structAssetType === "DataDefinition" ? "Data Definition" : structAssetType ?? "Structure / Data Definition";
  const [classPickRowId, setClassPickRowId] = useState<string | null>(null);
  const [typeAssetPickRowId, setTypeAssetPickRowId] = useState<string | null>(
    null,
  );
  const hasTypeAssets = typeAssets !== undefined;
  const typeAssetList = typeAssets ?? [];

  const select = (id: string) => {
    if (selectedId === undefined) setLocalSelectedId(id);
    onSelect?.(id);
  };
  const commitAdd = (type: string, direction?: "in" | "out") => {
    const id = `p_${crypto.randomUUID()}`;
    onChange(addPin(rows, id, nextPinRowName(rows, itemLabel), type, direction));
    select(id);
    setRenamingId(id);
  };
  const commitDuplicate = (index: number) => {
    const id = `p_${crypto.randomUUID()}`;
    const next = duplicatePin(rows, index, id);
    if (onDuplicate) onDuplicate(rows[index]!.id, next);
    else onChange(next);
    select(id);
  };

  const classPickRow = classPickRowId
    ? rows.find((row) => row.id === classPickRowId)
    : undefined;
  const typeAssetPickRow = typeAssetPickRowId
    ? rows.find((row) => row.id === typeAssetPickRowId)
    : undefined;

  const addButton = (label: string, testSuffix: string, direction?: "in" | "out") => (
    <PinTypeMenu
      key={testSuffix}
      title={`${label} Type`}
      types={types}
      labels={{ struct: structLabel }}
      onSelect={(type) => commitAdd(type, direction)}
      data-testid={`${testIdPrefix}-${testSuffix}-menu`}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="pointer-coarse:min-h-[var(--touch-control)]"
        data-testid={`${testIdPrefix}-${testSuffix}`}
      >
        <PlusIcon data-icon="inline-start" />
        {label}
      </Button>
    </PinTypeMenu>
  );
  // Duplicate sits beside Add and acts on the selected row, so the rows keep their room for names.
  const selectedIndex = rows.findIndex((row) => row.id === effectiveSelectedId);
  const addField = readOnly ? null : (
    <div className="flex flex-wrap items-center gap-1">
      {showDirection
        ? [addButton("Add Input", "add-input", "in"), addButton("Add Output", "add-output", "out")]
        : addButton(`Add ${itemLabel}`, "add")}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="pointer-coarse:min-h-[var(--touch-control)]"
        disabled={selectedIndex < 0}
        onClick={() => commitDuplicate(selectedIndex)}
        data-testid={`${testIdPrefix}-duplicate`}
      >
        <CopyPlusIcon data-icon="inline-start" />
        Duplicate
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      {title ? <DocumentationHeading label={title} className="text-sm font-medium">{title}</DocumentationHeading> : null}
      {addPosition === "top" ? addField : null}
      {rows.map((row, index) => {
        const selected = effectiveSelectedId === row.id;
        const classId = row.typeClassId?.trim() || "Object";
        const classIdentity = classRowIdentity(
          classEntries.find((entry) => entry.id === classId),
          classId,
        );
        const typeAsset = typeAssetList.find(
          (asset) => asset.guid === row.typeClassId,
        );
        const typeAssetIdentity = typeAssetRowIdentity(
          typeAsset,
          row.typeClassId,
          row.type === "enum" ? "Enum" : structAssetType ?? "Record",
        );
        const showClassType = isReferencePinType(row.type);
        const showAssetType = isAssetPinType(row.type);
        const showTypeAsset = isTypeAssetPinType(row.type) && hasTypeAssets;
        const showSignature = row.type === "delegate";
        const showDefaultField =
          showDefault && !showClassType && !showAssetType && !showTypeAsset && !showSignature;
        const showEnumValues = row.type === "enum" && !hasTypeAssets;
        const showUnitField = showUnit && typeAcceptsUnit(String(row.type));
        const showByReference = showPassByReference && row.type !== "exec";
        const showExtras =
          selected &&
          showDetails &&
          !readOnly &&
          (showContainer || showOptional || showUnitField || showByReference ||
            showDefaultField ||
            showClassType ||
            showAssetType ||
            showTypeAsset ||
            showSignature ||
            showEnumValues);
        return (
          <div
            key={row.id}
            // Too narrow for a readable name (a small panel, a large Text Size), the row's actions go under it.
            className="flex flex-wrap items-center gap-1"
          >
            <div className="flex min-w-[min(100%,8rem)] flex-1 flex-col gap-1">
            <div
              className={cn(
                "flex min-h-[var(--chrome-row,28px)] items-center gap-1.5 rounded-sm pl-2 pr-0.5 transition-colors motion-reduce:transition-none pointer-coarse:min-h-[var(--touch-control)]",
                selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
              )}
              data-testid={`${testIdPrefix}-row-${row.id}`}
              onClick={() => select(row.id)}
              onFocus={() => select(row.id)}
            >
              <TypeColorMark
                colorVar={pinPickerColorVar(row.type === "struct" && row.typeClassId === "engine:TagContainer" ? "tagContainer" : row.type)}
                shape={pinPickerShape(row.type)}
              />
              <EditableName
                value={pinRowLabel(row)}
                aria-label={`${itemLabel} ${index + 1} name`}
                data-testid={`${testIdPrefix}-${row.id}-name`}
                disabled={readOnly}
                editing={renamingId === row.id}
                onEditingChange={(editing) => setRenamingId(editing ? row.id : null)}
                validate={validateName ? (name) => validateName(name, rows.filter((entry) => entry.id !== row.id)) : undefined}
                onRename={(name) => { if (name !== pinRowLabel(row)) onChange(patchRow(rows, row.id, { name })); }}
                className={cn(renamingId === row.id && "min-w-24", selected && "font-medium")}
              />
              <PinTypePicker
                compact
                // A long type is cut short, so the name keeps its room, and gives way further while the name is typed.
                className={cn("max-w-[45%]", renamingId === row.id && "min-w-0 shrink")}
                disabled={readOnly}
                labels={{ struct: structLabel }}
                value={row.type === "struct" && row.typeClassId === "engine:TagContainer" ? "tagContainer" : row.type}
                types={types}
                onChange={(type) => {
                  if (readOnly) return;
                  onChange(patchRow(rows, row.id, { type }));
                }}
                aria-label={`${pinRowLabel(row)} Type`}
                data-testid={`${testIdPrefix}-${row.id}-type`}
              />
            </div>
            {showExtras ? (
              <div className="flex flex-wrap items-center gap-2 px-1 pb-1">
                {showContainer ? (
                  <VariableTypeFields
                    showType={false}
                    value={{ ...row, typeId: row.type, container: row.container ?? "single" }}
                    classEntries={classEntries}
                    typeAssets={typeAssets}
                    structAssetType={structAssetType}
                    types={types}
                    onChange={({ typeId, ...next }) => onChange(patchRow(rows, row.id, { ...next, type: typeId }))}
                  />
                ) : null}
                {showOptional ? (
                  <Field orientation="horizontal">
                    <Checkbox
                      id={`${listId}-${row.id}-optional`}
                      checked={row.optional === true}
                      onCheckedChange={(checked) =>
                        onChange(
                          patchRow(rows, row.id, { optional: checked === true }),
                        )
                      }
                      data-testid={`${testIdPrefix}-${row.id}-optional`}
                    />
                    <FieldLabel htmlFor={`${listId}-${row.id}-optional`}>
                      Optional
                    </FieldLabel>
                  </Field>
                ) : null}
                {showByReference ? (
                  <Field orientation="horizontal" className="w-auto">
                    <Checkbox
                      id={`${listId}-${row.id}-by-reference`}
                      checked={row.byReference === true}
                      onCheckedChange={(checked) =>
                        onChange(patchRow(rows, row.id, { byReference: checked === true }))
                      }
                      data-testid={`${testIdPrefix}-${row.id}-by-reference`}
                    />
                    <LabelHint hint="The Call takes a variable, and the function's writes change that variable.">
                      <FieldLabel htmlFor={`${listId}-${row.id}-by-reference`}>
                        Pass-By-Reference
                      </FieldLabel>
                    </LabelHint>
                  </Field>
                ) : null}
                {showUnitField ? (
                  <Field orientation="horizontal" className="w-auto">
                    <FieldLabel htmlFor={`${listId}-${row.id}-unit`}>Unit</FieldLabel>
                    <Select
                      value={normalizeValueUnit(row.unit) ?? "none"}
                      onValueChange={(unit) =>
                        onChange(patchRow(rows, row.id, { unit: normalizeValueUnit(unit) }))
                      }
                    >
                      <SelectTrigger
                        id={`${listId}-${row.id}-unit`}
                        size="sm"
                        className="w-32 text-xs"
                        data-testid={`${testIdPrefix}-${row.id}-unit`}
                      >
                        <SelectValue>
                          {(value: unknown) => VALUE_UNITS.find((unit) => unit.value === value)?.label ?? "None"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {VALUE_UNITS.map((unit) => (
                          <SelectItem key={unit.value} value={unit.value}>{unit.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
                {showSignature ? (
                  <DelegateSignatureField
                    id={`${listId}-${row.id}-signature`}
                    entries={delegateSignatures}
                    value={row}
                    onChange={(signature) => onChange(patchRow(rows, row.id, signature))}
                    data-testid={`${testIdPrefix}-${row.id}-signature`}
                  />
                ) : null}
                {showClassType ? (
                  <Field className="min-w-32 flex-1">
                    <FieldLabel htmlFor={`${listId}-${row.id}-class-type`}>
                      Class Type
                    </FieldLabel>
                    <ValueButton
                      id={`${listId}-${row.id}-class-type`}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-7 justify-start pointer-coarse:min-h-[var(--touch-control)]"
                      data-testid={`${testIdPrefix}-${row.id}-class-type`}
                      onClick={() => setClassPickRowId(row.id)}
                    >
                      <PickerIdentity
                        label={classIdentity.displayLabel ?? classId}
                        description={classIdentity.displayType}
                        tooltip={classIdentity.displayTooltip}
                        visual={classIdentity.visual}
                      />
                    </ValueButton>
                  </Field>
                ) : showAssetType ? (
                  <Field className="min-w-32 flex-1">
                    <FieldLabel>Asset Type</FieldLabel>
                    <SearchDropdown
                      title="Asset Type"
                      items={assetTypes.map((assetType) => ({ ...assetType }))}
                      onSelect={(id) =>
                        onChange(patchRow(rows, row.id, { typeClassId: id }))
                      }
                      data-testid={`${testIdPrefix}-${row.id}-asset-type-picker`}
                    >
                      <ValueButton
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-auto min-h-7 justify-start pointer-coarse:min-h-[var(--touch-control)]"
                        aria-label={`${pinRowLabel(row)} Asset Type`}
                        data-testid={`${testIdPrefix}-${row.id}-asset-type`}
                      >
                        {row.typeClassId?.trim()
                          ? assetTypes.find((assetType) => assetType.id === row.typeClassId)?.label ?? row.typeClassId
                          : "Pick Type"}
                      </ValueButton>
                    </SearchDropdown>
                  </Field>
                ) : showTypeAsset ? (
                  <Field className="min-w-32 flex-1">
                    <FieldLabel htmlFor={`${listId}-${row.id}-type-asset`}>
                      {row.type === "enum" ? "Enum Type" : `${structLabel} Type`}
                    </FieldLabel>
                    <AssetPickerControl value={row.typeClassId}>
                      <Button
                        id={`${listId}-${row.id}-type-asset`}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-auto min-h-7 justify-start pointer-coarse:min-h-[var(--touch-control)] w-full"
                        data-testid={`${testIdPrefix}-${row.id}-type-asset`}
                        onClick={() => setTypeAssetPickRowId(row.id)}
                      >
                        <PickerIdentity
                          label={typeAssetIdentity.displayLabel ?? "None"}
                          description={typeAssetIdentity.displayType}
                          visual={typeAssetIdentity.visual}
                        />
                      </Button>
                    </AssetPickerControl>
                  </Field>
                ) : showDefaultField ? (
                  <Field className="min-w-32 flex-1">
                    <FieldLabel htmlFor={`${listId}-${row.id}-default`}>
                      Default
                    </FieldLabel>
                    {row.type === "tag" ? <TagPicker
                      mode="single"
                      id={`${listId}-${row.id}-default`}
                      value={normalizeTag(Number(row.defaultValue ?? 0))}
                      onChange={(tag) => onChange(patchRow(rows, row.id, { defaultValue: String(tag) }))}
                      data-testid={`${testIdPrefix}-${row.id}-default`}
                    /> : <Input
                      id={`${listId}-${row.id}-default`}
                      className="h-7 min-h-7"
                      value={row.defaultValue ?? ""}
                      data-testid={`${testIdPrefix}-${row.id}-default`}
                      onChange={(event) =>
                        onChange(
                          patchRow(rows, row.id, {
                            defaultValue: event.target.value,
                          }),
                        )
                      }
                    />}
                  </Field>
                ) : null}
                {showEnumValues ? (
                  <NamedListEditor
                    values={[...(row.enumValues ?? [])]}
                    onChange={(enumValues) =>
                      onChange(patchRow(rows, row.id, { enumValues }))
                    }
                    title="Enum Values"
                    addPlaceholder="Value"
                    addLabel="Add Value"
                    data-testid={`${testIdPrefix}-${row.id}-enum-values`}
                  />
                ) : null}
              </div>
            ) : null}
            </div>
            {readOnly ? null : (
              <ListRowActions
                // Beside the row itself: a selected row's settings below it must not move them.
                className="ml-auto self-start"
                index={index}
                count={rows.length}
                name={pinRowLabel(row)}
                testIdPrefix={testIdPrefix}
                rowId={row.id}
                onMove={(delta) => onChange(moveRow(rows, index, delta))}
                onRemove={() =>
                  onChange(rows.filter((entry) => entry.id !== row.id))
                }
              />
            )}
          </div>
        );
      })}
      {addPosition === "bottom" ? addField : null}
      <ClassPicker
        open={classPickRowId !== null}
        onOpenChange={(open) => {
          if (!open) setClassPickRowId(null);
        }}
        classes={[...classEntries]}
        allowNone={false}
        title="Pick Class Type"
        onPick={(classId) => {
          if (classPickRow && classId) {
            onChange(patchRow(rows, classPickRow.id, { typeClassId: classId }));
          }
          setClassPickRowId(null);
        }}
        data-testid={`${testId}-class-picker`}
      />
      <AssetPicker
        open={typeAssetPickRowId !== null}
        onOpenChange={(open) => {
          if (!open) setTypeAssetPickRowId(null);
        }}
        assets={[...typeAssetList]}
        allowedTypes={
          typeAssetPickRow
            ? typeAssetAllowedTypes(String(typeAssetPickRow.type), structAssetType)
            : undefined
        }
        allowNone
        title={
          typeAssetPickRow?.type === "enum"
            ? "Pick Enum Type"
            : `Pick ${structLabel} Type`
        }
        onPick={(guid) => {
          if (typeAssetPickRow) {
            onChange(
              patchRow(rows, typeAssetPickRow.id, {
                typeClassId: guid ?? undefined,
              }),
            );
          }
          setTypeAssetPickRowId(null);
        }}
        data-testid={`${testId}-type-asset-picker`}
      />
    </div>
  );
}

/**
 * A row's name as the graph's pins show it: an execution pin's stored name (`exec`, `then`) in Title Case, as the canvas
 * draws it; any other pin's name exactly as typed.
 */
function pinRowLabel(row: PinListRow): string {
  return row.type === "exec" ? humanizePropertyLabel(row.name) : row.name;
}
