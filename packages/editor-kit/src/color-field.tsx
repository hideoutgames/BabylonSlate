import { useId, useState } from "react";
import { FieldError } from "@haptic/ui/components/field";
import { useEditorReadOnly } from "./editor-read-only";
import { NumericDragField } from "./numeric-drag-field";
import { SelectAllInput } from "./select-all-input";
import { useDraftFlush } from "./text-draft";
import { MIXED_VALUES_LABEL } from "./numeric-expression";
import { ColorPicker } from "./color-picker";
import { colorFromHex, colorToHex, parseHexColor, type ColorValue } from "./color-hex";


const FULL_HEX = /^#?[0-9a-fA-F]{6}$/;

export interface ColorFieldProps {
  id?: string;
  "aria-label"?: string;
  value: ColorValue | null;
  onChange: (value: ColorValue) => void;
  /** 0–1 opacity; when set, a trailing A field edits it. */
  alpha?: number;
  onAlphaChange?: (alpha: number) => void;
  /**
   * Called instead of `onChange` and `onAlphaChange` when the picker's Done changes color and alpha together, for a
   * host that writes one RGBA value (two calls would each start from the old value).
   */
  onRgbaChange?: (value: [number, number, number, number]) => void;
  /** A multi-selection's colors differ: the hex field reads `Mixed Values` until one is picked. */
  mixed?: boolean;
  /** A multi-selection's alphas differ. */
  alphaMixed?: boolean;
  /** Their own alphas, `alpha`'s first: with `onAlphaItemsChange` a mixed A field edits each from its own. */
  alphaItemValues?: readonly number[];
  onAlphaItemsChange?: (alphas: number[]) => void;
  disabled?: boolean;
  "data-testid"?: string;
}

/** Color picker swatch plus a pasteable `#rrggbb` field and optional alpha. */
export function ColorField({
  id,
  "aria-label": ariaLabel,
  value,
  onChange,
  alpha,
  onAlphaChange,
  onRgbaChange,
  mixed = false,
  alphaMixed = false,
  alphaItemValues,
  onAlphaItemsChange,
  disabled: disabledByHost,
  "data-testid": testId,
}: ColorFieldProps) {
  const readOnly = useEditorReadOnly();
  const disabled = disabledByHost || readOnly;
  const committed = value && !mixed ? colorToHex(value) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const errorId = useId();
  const withAlpha = alpha !== undefined && onAlphaChange !== undefined;
  // A `#rgb` draft applies on blur or Enter. Typing `#00ff00` passes through
  // `#00f`, which must not apply blue on the way.
  // Returns whether it applied a colour (a full hex already applied while typing).
  const finishDraft = () => {
    if (draft === null) return false;
    const parsed = parseHexColor(draft);
    const applies = parsed !== undefined && !FULL_HEX.test(draft.trim());
    if (!parsed) {
      if (draft.trim()) setError(true);
    } else if (applies) {
      onChange(parsed);
    }
    setDraft(null);
    return applies;
  };
  // Save All applies a short hex still being typed, as leaving the field does.
  useDraftFlush(finishDraft);

  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-invalid={error || undefined}
    >
      <div className="flex min-w-0 items-center gap-1">
        <ColorPicker
          id={id}
          aria-label={ariaLabel}
          className="w-13 shrink-0"
          value={[...(value ?? [0, 0, 0]), alpha ?? 1]}
          withAlpha={withAlpha}
          mixed={mixed || (withAlpha && alphaMixed)}
          disabled={disabled}
          onChange={(next) => {
            setDraft(null);
            setError(false);
            const rgb: ColorValue = [next[0], next[1], next[2]];
            const rgbChanged = mixed || !value || rgb.some((channel, index) => channel !== value[index]);
            const alphaChanged = withAlpha && (alphaMixed || next[3] !== alpha);
            if (rgbChanged && alphaChanged && onRgbaChange) {
              onRgbaChange([...rgb, next[3]]);
              return;
            }
            if (rgbChanged) onChange(rgb);
            if (alphaChanged) onAlphaChange?.(next[3]);
          }}
          data-testid={testId}
        />
        <SelectAllInput
          id={id ? `${id}-hex` : undefined}
          className="h-[var(--chrome-row,28px)] min-w-0 flex-1 px-2 md:text-xs"
          value={draft ?? committed}
          placeholder={mixed ? MIXED_VALUES_LABEL : undefined}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          aria-label={ariaLabel ? `${ariaLabel} Hex` : "Hex"}
          aria-invalid={error || undefined}
          aria-describedby={error ? errorId : undefined}
          data-testid={testId ? `${testId}-hex` : undefined}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            setError(false);
            if (FULL_HEX.test(raw.trim())) onChange(colorFromHex(raw));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) finishDraft();
          }}
          onBlur={finishDraft}
        />
        {alpha !== undefined ? (
          // The phone layout widens the scrub handle to 44px; keep room to type.
          <div className="w-16 shrink-0 max-md:w-28">
            <NumericDragField
              label="A"
              id={id ? `${id}-alpha` : undefined}
              aria-label={ariaLabel ? `${ariaLabel} Alpha` : "Alpha"}
              value={alpha}
              mixed={alphaMixed}
              itemValues={alphaItemValues}
              onItemsChange={onAlphaItemsChange}
              min={0}
              max={1}
              sensitivity={0.01}
              disabled={disabled}
              onChange={(next) => onAlphaChange?.(next)}
              data-testid={testId ? `${testId}-alpha` : undefined}
            />
          </div>
        ) : null}
      </div>
      {error && (
        <FieldError id={errorId}>
          Use a 3- or 6-digit hex color. Restored the last valid color.
        </FieldError>
      )}
    </div>
  );
}
