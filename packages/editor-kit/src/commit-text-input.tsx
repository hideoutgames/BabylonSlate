import { useState } from "react";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";
import { useDraftFlush } from "./text-draft";

export interface CommitTextInputProps {
  value: string;
  /** The typed text, once per finished edit that changed it; the caller trims or refuses it. */
  onCommit: (value: string) => void;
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
export function CommitTextInput({ value, onCommit, id, className, placeholder, disabled, "aria-label": ariaLabel, "data-testid": testId }: CommitTextInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    if (draft === null) return false;
    setDraft(null);
    if (draft === value) return false;
    onCommit(draft);
    return true;
  };
  // Save All commits text still being typed, as leaving the field does.
  useDraftFlush(finish);
  return (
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
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { finish(); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
          // Blurring after the reset commits nothing: the field shows the stored text again.
          const input = event.currentTarget;
          requestAnimationFrame(() => input.blur());
        }
      }}
    />
  );
}
