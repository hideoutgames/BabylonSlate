import { useId, useState } from "react";
import { FieldError } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { endFieldEdit, escapeIsDialogs } from "./keyboard-focus";
import { useDraftFlush } from "./text-draft";

export interface CommitTextInputProps {
  value: string;
  /** The typed text, once per finished edit that changed it; the caller trims or refuses it. */
  onCommit: (value: string) => void;
  /** Why the typed text cannot apply, or null: refused text is not committed and the reason shows under the field. */
  validate?: (value: string) => string | null;
  id?: string;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * A single-line text edited in place that applies once, on Enter, leaving the field or Save All; Escape restores.
 * After the edit the field shows `value` again, so text the caller refuses shows the stored text.
 */
export function CommitTextInput({ value, onCommit, validate, id, className, placeholder, disabled: disabledByHost, "aria-label": ariaLabel, "data-testid": testId }: CommitTextInputProps) {
  const readOnly = useEditorReadOnly();
  const disabled = disabledByHost || readOnly;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const finish = () => {
    if (draft === null) return false;
    setDraft(null);
    if (draft === value) return false;
    const refused = validate?.(draft) ?? null;
    setError(refused);
    if (refused) return false;
    onCommit(draft);
    return true;
  };
  // Save All commits text still being typed, as leaving the field does.
  useDraftFlush(finish);
  const input = (
    <Input
      id={id}
      aria-label={ariaLabel}
      className={cn("min-h-[var(--chrome-row,28px)] min-w-0 flex-1", className)}
      value={draft ?? value}
      placeholder={placeholder}
      disabled={disabled}
      spellCheck={false}
      autoComplete="off"
      data-testid={testId}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      onChange={(event) => {
        setDraft(event.target.value);
        setError(null);
      }}
      onBlur={() => { finish(); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || escapeIsDialogs(event, draft !== null)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          endFieldEdit(event.currentTarget);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
          setError(null);
          // Blurring after the reset commits nothing: the field shows the stored text again.
          const input = event.currentTarget;
          requestAnimationFrame(() => endFieldEdit(input));
        }
      }}
    />
  );
  if (!validate) return input;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {input}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
