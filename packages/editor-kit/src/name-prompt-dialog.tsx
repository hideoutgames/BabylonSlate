import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import {
  Field,
  FieldError,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";

export interface NamePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  description?: string;
  confirmLabel?: string;
  initialValue?: string;
  onSubmit: (name: string) => void;
  /** Return a message to keep the prompt open with an invalid name. */
  validate?: (name: string) => string | null;
  "data-testid"?: string;
}

/** Touch-friendly name prompt that replaces `window.prompt`. */
export function NamePromptDialog({
  open,
  onOpenChange,
  title,
  label,
  description,
  confirmLabel = "Add",
  initialValue = "",
  onSubmit,
  validate,
  "data-testid": testId,
}: NamePromptDialogProps) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Reseed while rendering when the dialog opens or its initial value changes.
  const [seededFrom, setSeededFrom] = useState<{ open: boolean; initialValue: string } | null>(null);
  if (seededFrom?.open !== open || seededFrom.initialValue !== initialValue) {
    setSeededFrom({ open, initialValue });
    if (open) {
      setDraft(initialValue);
      setError(null);
    }
  }

  const submit = () => {
    const name = draft.trim();
    if (!name) return;
    const message = validate?.(name);
    if (message) {
      setError(message);
      return;
    }
    onSubmit(name);
    onOpenChange(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid={testId ?? "name-prompt-dialog"}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="name-prompt-input">{label}</FieldLabel>
          <Input
            id="name-prompt-input"
            className="min-h-[var(--chrome-row,28px)]"
            value={draft}
            // The dialog focuses it as it opens: typing replaces an existing name, as renaming in place does.
            onFocus={(event) => event.currentTarget.select()}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "name-prompt-error" : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              // Enter that confirms an IME candidate is not a submit.
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            data-testid="name-prompt-input"
          />
          {error ? (
            <FieldError id="name-prompt-error">{error}</FieldError>
          ) : null}
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="name-prompt-cancel">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            data-testid="name-prompt-confirm"
            disabled={!draft.trim()}
            onClick={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
