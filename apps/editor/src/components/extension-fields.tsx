import { useMemo, useState, type ReactNode } from "react";
import {
  EXTENSION_LIST_ITEM_ID, resolveExtensionFieldValue,
  type ExtensionField, type ExtensionFieldValue, type ExtensionFieldValues,
} from "@haptic/assets";
import type { ExtensionJsonValue } from "@haptic/core";
import { AssetPicker, EntryListEditor, LabelHint, PropertyGrid, assetRowIdentity, type PropertyRow } from "@haptic/editor-kit";
import { Field, FieldError, FieldLabel } from "@haptic/ui/components/field";
import { cn } from "@haptic/ui/lib/utils";
import { useRegistryState } from "../context/document-context";
import type { ExtensionPropertyEditor } from "../lib/editor-extension-host";
import { extensionFieldRowId } from "../lib/extension-settings-ui";
import { ExtensionComponentBoundary, useExtensionUiService } from "./extension-ui";
import { LazyCodeBodyEditor } from "./lazy-code-editors";

type ListField = Extract<ExtensionField, { type: "list" }>;
type CustomField = Extract<ExtensionField, { type: "custom" }>;

interface AssetPickRequest {
  title: string;
  assetTypes: readonly string[];
  onPick(guid: string | null): void;
}

/**
 * Asset rows for a form: each row's picker identity from the registry, and one
 * shared AssetPicker that `pick` opens for a row.
 */
export function useExtensionAssetPicker(): {
  identity(guid: string | null): ReturnType<typeof assetRowIdentity>;
  pick(request: AssetPickRequest): void;
  dialog: ReactNode;
} {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const [request, setRequest] = useState<AssetPickRequest | null>(null);
  const assets = useMemo(() => {
    void registryEpoch; // Registry contents change without replacing its instance.
    if (!request) return [];
    return (assetRegistry?.list() ?? []).map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }));
  }, [assetRegistry, registryEpoch, request]);
  const identity = (guid: string | null) => {
    const asset = guid ? assetRegistry?.getByGuid(guid) : undefined;
    return assetRowIdentity(asset ? { name: asset.header.name, type: asset.header.type } : undefined);
  };
  const dialog = <AssetPicker
    open={request !== null}
    onOpenChange={(open) => { if (!open) setRequest(null); }}
    assets={assets}
    allowedTypes={request ? [...request.assetTypes] : undefined}
    title={request?.title}
    allowNone
    onPick={(guid) => {
      request?.onPick(guid);
      setRequest(null);
    }}
    data-testid="extension-field-asset-picker"
  />;
  return { identity, pick: setRequest, dialog };
}

interface RowContext {
  extensionGuid: string;
  idPrefix: string;
  disabled: boolean;
  gridClassName?: string;
  assets: ReturnType<typeof useExtensionAssetPicker>;
  propertyEditor(id: string): ExtensionPropertyEditor | undefined;
  /** The editor that threw for each custom field, until another one is registered. */
  failed: ReadonlyMap<string, ExtensionPropertyEditor>;
  onEditorError(fieldId: string, editor: ExtensionPropertyEditor): void;
}

function fieldRow(field: Exclude<ExtensionField, { type: "code" | "list" }>, value: ExtensionFieldValue, onChange: (value: ExtensionFieldValue) => void, context: RowContext): PropertyRow {
  const base = {
    id: extensionFieldRowId(context.idPrefix, field.id),
    label: field.label,
    disabled: context.disabled,
    ...(field.hint ? { description: field.hint } : {}),
  };
  switch (field.type) {
    case "text":
    case "multiline":
      return { ...base, kind: "text", multiline: field.type === "multiline", value: String(value), defaultValue: field.default, onChange };
    case "number":
      return { ...base, kind: "number", value: Number(value), defaultValue: field.default, min: field.min, max: field.max,
        ...(field.integer ? { precision: 0, sensitivity: 1 } : {}), ...(field.unit ? { unit: field.unit } : {}),
        onChange: (next) => onChange(field.integer ? Math.round(next) : next) };
    case "toggle":
      return { ...base, kind: "boolean", value: value === true, defaultValue: field.default, onChange };
    case "choice":
      return { ...base, kind: "enum", value: String(value), defaultValue: field.default, options: field.options, onChange };
    case "asset": {
      const guid = typeof value === "string" ? value : null;
      return { ...base, kind: "asset", value: guid, defaultValue: field.default, placeholder: "None",
        ...(field.assetTypes.length ? { assetTypes: field.assetTypes } : {}),
        ...context.assets.identity(guid),
        onPick: () => context.assets.pick({ title: `Pick ${field.label}`, assetTypes: field.assetTypes, onPick: onChange }),
        onChange };
    }
    case "vector2": {
      const [x = 0, y = 0] = Array.isArray(value) ? value as number[] : field.default;
      return { ...base, kind: "vector3", axes: ["X", "Y"], value: [x, y, 0], defaultValue: [...field.default, 0] as [number, number, number],
        ...(field.unit ? { unit: field.unit } : {}), onChange: (next) => onChange([next[0], next[1]]) };
    }
    case "vector3": {
      const [x = 0, y = 0, z = 0] = Array.isArray(value) ? value as number[] : field.default;
      return { ...base, kind: "vector3", value: [x, y, z], defaultValue: field.default,
        ...(field.unit ? { unit: field.unit } : {}), onChange: (next) => onChange([next[0], next[1], next[2]]) };
    }
    case "color": {
      const [r = 1, g = 1, b = 1, a = 1] = Array.isArray(value) ? value as number[] : field.default;
      return { ...base, kind: "color4", value: [r, g, b, a], defaultValue: field.default, onChange: (next) => onChange([...next]) };
    }
    case "custom":
      return customRow(field, value, onChange, base, context);
  }
}

function customRow(
  field: CustomField,
  value: ExtensionFieldValue,
  onChange: (value: ExtensionFieldValue) => void,
  base: { id: string; label: string; disabled: boolean; description?: string },
  context: RowContext,
): PropertyRow {
  const Editor = context.propertyEditor(field.editor);
  const usable = Editor !== undefined && context.failed.get(field.id) !== Editor;
  return {
    ...base,
    kind: "custom",
    value,
    defaultValue: field.default,
    onChange: (next) => onChange(next as ExtensionJsonValue),
    ...(usable ? {} : { error: `Property editor ${field.editor} is not available.` }),
    render: ({ id, disabled }) => usable ? <div id={id} className="min-w-0" data-testid={`property-${base.id}`}>
      <ExtensionComponentBoundary resetKey={Editor} fallback={null} onError={() => context.onEditorError(field.id, Editor)}>
        <Editor value={value} onChange={onChange} field={field} readOnly={disabled} />
      </ExtensionComponentBoundary>
    </div> : null,
  };
}

/**
 * One list field: a reorderable block of items, each item's fields in a nested field list; or, when the field names
 * a property editor, that editor. Without that editor (unregistered, or it threw) the built-in list stays usable
 * under an error.
 */
function ExtensionListField({ field, value, onChange, context }: {
  field: ListField;
  value: ExtensionFieldValue;
  onChange(value: ExtensionFieldValue): void;
  context: RowContext;
}) {
  const items = Array.isArray(value) ? value : [];
  const rowId = extensionFieldRowId(context.idPrefix, field.id);
  const Editor = field.editor === undefined ? undefined : context.propertyEditor(field.editor);
  const usable = Editor !== undefined && context.failed.get(field.id) !== Editor;
  const { of } = field;
  const itemKey = (item: ExtensionJsonValue, index: number): string =>
    of.kind === "struct" && item && typeof item === "object" && !Array.isArray(item) && typeof item[EXTENSION_LIST_ITEM_ID] === "string"
      ? item[EXTENSION_LIST_ITEM_ID] : String(index);
  const renderItem = (item: ExtensionJsonValue, index: number, setItem: (item: ExtensionJsonValue) => void) => {
    const idPrefix = `${rowId}-${itemKey(item, index)}`;
    if (of.kind === "value") {
      return <ExtensionFieldList extensionGuid={context.extensionGuid} fields={[of.field]} values={{ [of.field.id]: item }}
        onChange={(_fieldId, next) => setItem(next)} idPrefix={idPrefix} disabled={context.disabled} />;
    }
    const record = item && typeof item === "object" && !Array.isArray(item) ? item : {};
    return <ExtensionFieldList extensionGuid={context.extensionGuid} fields={of.fields} values={record}
      onChange={(fieldId, next) => setItem({ ...record, [fieldId]: next })} idPrefix={idPrefix} disabled={context.disabled} />;
  };
  const label = <FieldLabel>{field.label}</FieldLabel>;
  // A settings page's `settings-row` stacks the list under its label, as other full-width lists there.
  return <Field className={cn("min-w-0", context.gridClassName)} data-testid={`property-row-${rowId}`}>
    {field.hint ? <LabelHint hint={field.hint}>{label}</LabelHint> : label}
    <div role="group" aria-label={field.label} className="min-w-0">
      {usable
        ? <div className="min-w-0" data-testid={`property-${rowId}`}>
          <ExtensionComponentBoundary resetKey={Editor} fallback={null} onError={() => context.onEditorError(field.id, Editor)}>
            {/* Resolving keeps the stored value a valid list: new items get ids, and min and max items hold. */}
            <Editor value={items} onChange={(next) => onChange(resolveExtensionFieldValue(field, next))} field={field} readOnly={context.disabled} />
          </ExtensionComponentBoundary>
        </div>
        : context.disabled
        ? <div className="flex flex-col gap-1" data-testid={`property-${rowId}`}>
          {items.map((item, index) => <div key={itemKey(item, index)} className="rounded-md border border-border px-1 py-0.5">
            {renderItem(item, index, () => {})}
          </div>)}
        </div>
        : <EntryListEditor<ExtensionJsonValue>
          items={items}
          getItemKey={itemKey}
          // Moving and removing keep each item, and with it its id.
          onChange={(next) => onChange(next)}
          // Resolving the list with one more item gives it the item defaults and, in a struct list, a new id.
          onAdd={() => onChange(resolveExtensionFieldValue(field, [...items, undefined]))}
          renderItem={({ item, index, onChange: setItem }) => renderItem(item, index, setItem)}
          minItems={field.minItems}
          maxItems={field.maxItems}
          data-testid={`property-${rowId}`}
        />}
    </div>
    {field.editor !== undefined && !usable ? <FieldError>{`Property editor ${field.editor} is not available.`}</FieldError> : null}
  </Field>;
}

/**
 * Renders an extension's declarative fields with the editor's own controls:
 * runs of ordinary fields as one PropertyGrid; code and list fields as full
 * width blocks; `custom` fields with the property editor the extension registered.
 */
export function ExtensionFieldList({ extensionGuid, fields, values, onChange, idPrefix, disabled = false, gridClassName }: {
  /** The extension declaring the fields, whose registered property editors its `custom` fields use. */
  extensionGuid: string;
  fields: readonly ExtensionField[];
  values: ExtensionFieldValues;
  onChange(fieldId: string, value: ExtensionFieldValue): void;
  idPrefix: string;
  disabled?: boolean;
  /** Wraps each PropertyGrid, such as `settings-row` on settings pages. */
  gridClassName?: string;
}) {
  const assets = useExtensionAssetPicker();
  const service = useExtensionUiService();
  const [failed, setFailed] = useState<ReadonlyMap<string, ExtensionPropertyEditor>>(() => new Map());
  const context: RowContext = {
    extensionGuid, idPrefix, disabled, gridClassName, assets, failed,
    propertyEditor: (id) => service.propertyEditor(extensionGuid, id),
    onEditorError: (fieldId, editor) => setFailed((previous) => new Map(previous).set(fieldId, editor)),
  };
  const parts: ReactNode[] = [];
  let rows: PropertyRow[] = [];
  const flush = () => {
    if (!rows.length) return;
    parts.push(<div key={`grid-${parts.length}`} className={gridClassName}><PropertyGrid rows={rows} /></div>);
    rows = [];
  };
  for (const field of fields) {
    const value = values[field.id] ?? field.default;
    const change = (next: ExtensionFieldValue) => onChange(field.id, next);
    if (field.type === "list") {
      flush();
      parts.push(<ExtensionListField key={field.id} field={field} value={value} onChange={change} context={context} />);
      continue;
    }
    if (field.type !== "code") {
      rows.push(fieldRow(field, value, change, context));
      continue;
    }
    flush();
    const label = <FieldLabel>{field.label}</FieldLabel>;
    parts.push(<Field key={field.id} className="min-w-0">
      {field.hint ? <LabelHint hint={field.hint}>{label}</LabelHint> : label}
      <div className="flex h-64 min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border" role="group" aria-label={field.label}>
        <LazyCodeBodyEditor language={field.language} ariaLabel={field.label} value={String(value)} readOnly={disabled} onChange={change} />
      </div>
    </Field>);
  }
  flush();
  return <>{parts}{assets.dialog}</>;
}
