import { useId, useState } from "react";
import { Field, FieldDescription, FieldLabel } from "@haptic/ui/components/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { useEditorReadOnly } from "./editor-read-only";
import { EntryListEditor } from "./entry-list-editor";
import { ResetButton } from "./reset-button";
import { inheritedEditorProps, inheritedLabelProps } from "./value-inheritance";

export type ArrayPropertyOption<T> = {
  /** Stable identity used by the picker; values may be strings, numbers, or objects. */
  id: string;
  label: string;
  value: T;
  disabled?: boolean;
};

export type ArrayPropertyProps<T> = {
  label: string;
  value: readonly T[];
  options: readonly ArrayPropertyOption<T>[];
  onChange: (value: T[]) => void;
  /** Defaults to Object.is. Supply a value identity comparison for object arrays. */
  isEqual?: (left: T, right: T) => boolean;
  unique?: boolean;
  /** Host-owned compatibility rule. index equals value.length when adding. */
  isOptionAllowed?: (option: T, index: number, value: readonly T[]) => boolean;
  minItems?: number;
  maxItems?: number;
  defaultValue?: readonly T[];
  /** `defaultValue` is set elsewhere (a Class's): the list is slightly greyed until it differs (`PropertyRow.inherits`). */
  inherits?: boolean;
  description?: string;
  emptyLabel?: string;
  itemLabel?: string;
  addLabel?: string;
  disabled?: boolean;
  "data-testid"?: string;
};

/** Reorderable array property with typed choices and optional uniqueness/compatibility constraints. */
export function ArrayProperty<T>({
  label, value, options, onChange, isEqual = Object.is, unique = false,
  isOptionAllowed, minItems = 0, maxItems = Number.POSITIVE_INFINITY,
  defaultValue, inherits = false, description, emptyLabel = "None", itemLabel = "Item",
  addLabel = "Add Item", disabled: disabledByHost = false, "data-testid": testId = "array-property",
}: ArrayPropertyProps<T>) {
  const readOnly = useEditorReadOnly();
  const disabled = disabledByHost || readOnly;
  const id = useId();
  const [rowIdentity, setRowIdentity] = useState(() => ({
    value, keys: value.map((_, index) => index), nextKey: value.length,
  }));
  if (rowIdentity.value !== value) {
    // Retained values keep their rows when reordered; replacements reuse the
    // unmatched row at their position instead of remounting its focused picker.
    const used = new Set<number>();
    const retained = value.map((item) => {
      const index = rowIdentity.value.findIndex((previous, candidate) =>
        !used.has(rowIdentity.keys[candidate]!) && isEqual(previous, item));
      if (index < 0) return undefined;
      const key = rowIdentity.keys[index]!;
      used.add(key);
      return key;
    });
    let nextKey = rowIdentity.nextKey;
    const keys = retained.map((key, index) => {
      if (key !== undefined) return key;
      const previous = rowIdentity.keys[index];
      if (previous !== undefined && !used.has(previous)) {
        used.add(previous);
        return previous;
      }
      return nextKey++;
    });
    setRowIdentity({ value, keys, nextKey });
  }
  const minimum = Number.isFinite(minItems) ? Math.max(0, Math.floor(minItems)) : 0;
  const maximum = Number.isFinite(maxItems) ? Math.max(minimum, Math.floor(maxItems)) : Number.POSITIVE_INFINITY;
  const optionFor = (item: T) => options.find((option) => isEqual(option.value, item));
  const allowed = (option: ArrayPropertyOption<T>, index: number) =>
    !option.disabled &&
    (!unique || !value.some((item, other) => other !== index && isEqual(item, option.value))) &&
    (isOptionAllowed?.(option.value, index, value) ?? true);
  const nextOption = options.find((option) => allowed(option, value.length));
  const atDefault = defaultValue !== undefined && value.length === defaultValue.length &&
    value.every((item, index) => isEqual(item, defaultValue[index]!));
  const change = (next: T[]) => {
    if (!disabled) onChange(next);
  };

  return (
    <Field data-testid={testId} data-disabled={disabled || undefined} aria-labelledby={`${id}-label`} className="gap-1"
      {...inheritedEditorProps(inherits ? { overridden: !atDefault, onReset: () => {} } : undefined)}>
      <div className="flex min-w-0 items-center gap-1" {...inheritedLabelProps}>
        <FieldLabel id={`${id}-label`} className="min-w-0 flex-1">{label}</FieldLabel>
        {defaultValue !== undefined ? <ResetButton
          name={label} data-row-reset="" data-inheritance-reset="" disabled={disabled || atDefault} onClick={() => change([...defaultValue])}
        /> : null}
      </div>
      <fieldset disabled={disabled} className="min-w-0">
        <legend className="sr-only">{label}</legend>
        {value.length === 0 ? <FieldDescription>{emptyLabel}</FieldDescription> : null}
        <EntryListEditor
          items={value} onChange={change} minItems={minimum}
          maxItems={nextOption ? maximum : value.length}
          onCreate={() => nextOption!.value}
          getItemKey={unique ? (_, index) => rowIdentity.keys[index]! : undefined}
          addLabel={addLabel} touchAdaptive data-testid={`${testId}-entries`}
          renderItem={({ item, index, onChange: update }) => {
            const selected = optionFor(item);
            return <Select
              value={selected?.id ?? null} disabled={disabled}
              items={options.map((option) => ({ value: option.id, label: option.label }))}
              onValueChange={(next) => {
                const option = options.find((entry) => entry.id === next);
                if (!disabled && option && allowed(option, index)) {
                  // Hosts may collapse other rows after a choice (e.g. Instant).
                  // Associate the new value with this row before that change.
                  setRowIdentity((previous) => ({
                    ...previous,
                    value: previous.value.map((item, row) => row === index ? option.value : item),
                  }));
                  update(option.value);
                }
              }}
            >
              <SelectTrigger size="sm" className="w-full pointer-coarse:min-h-[var(--touch-control)]" aria-label={`${label} ${itemLabel} ${index + 1}`}>
                <SelectValue placeholder="Select Item" />
              </SelectTrigger>
              <SelectContent><SelectGroup>
                {options.map((option) => <SelectItem key={option.id} value={option.id} disabled={!allowed(option, index)}>{option.label}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>;
          }}
        />
      </fieldset>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}
