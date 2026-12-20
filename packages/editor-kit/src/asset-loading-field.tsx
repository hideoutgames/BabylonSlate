import { useId } from "react";
import { assetLoadingPolicy, type AssetLoadingPolicy } from "@haptic/core";
import { Field, FieldLabel } from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { LabelHint } from "./label-hint";

const ASSET_LOADING_OPTIONS: ReadonlyArray<{ value: AssetLoadingPolicy; label: string }> = [
  { value: "hard", label: "Hard (Load With Owner)" },
  { value: "soft", label: "Soft (Load on Demand)" },
];

export type AssetLoadingFieldProps = {
  /** A declaration's stored `loading` (only `"soft"` is persisted); missing means Hard. */
  value?: AssetLoadingPolicy;
  onChange: (policy: AssetLoadingPolicy) => void;
  disabled?: boolean;
  /** Test id of the select trigger. */
  "data-testid"?: string;
};

/**
 * Loading policy of an asset or Class reference declaration. Hard is the
 * default, so hosts persist only Soft and drop the property for Hard.
 */
export function AssetLoadingField({
  value,
  onChange,
  disabled,
  "data-testid": testId,
}: AssetLoadingFieldProps) {
  const id = useId();
  return (
    <Field>
      <LabelHint hint="Soft assets load on first use or through Load Asset nodes.">
        <FieldLabel htmlFor={id}>Loading</FieldLabel>
      </LabelHint>
      <Select
        value={assetLoadingPolicy({ loading: value })}
        items={ASSET_LOADING_OPTIONS}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === "soft" || next === "hard") onChange(next);
        }}
      >
        <SelectTrigger
          id={id}
          className="min-h-[var(--chrome-row,28px)] w-full"
          disabled={disabled}
          data-testid={testId}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {ASSET_LOADING_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}
