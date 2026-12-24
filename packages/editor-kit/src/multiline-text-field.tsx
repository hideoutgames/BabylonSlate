import type { ReactNode } from "react";
import { PictureInPicture2Icon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { FieldLabel } from "@haptic/ui/components/field";
import { Textarea } from "@haptic/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorReadOnly } from "./editor-read-only";
import { LabelHint } from "./label-hint";
import { draftArea, useTextDraft } from "./text-draft";
import { InheritanceReset, inheritedEditorProps, inheritedLabelProps, type ValueInheritance } from "./value-inheritance";

/** The pop-out button's icon, chosen in this one place. */
const OpenInTabIcon = PictureInPicture2Icon;

export type MultilineTextFieldProps = {
  /** The property name shown above the field. */
  label: string;
  /** Optional `LabelHint` tooltip for the label. */
  hint?: string;
  value: string;
  /** Called with the committed text: when focus leaves the field, or on unmount with a pending draft. */
  onChange: (value: string) => void;
  disabled?: boolean;
  /** The text follows one set elsewhere (its Class's) until edited. */
  inheritance?: ValueInheritance;
  /** Markup text (2D Rich Text): monospace inline. The tag catalog is in the Text Editor tab, not inline. */
  markup?: boolean;
  /** Code styling and the taller fixed height. */
  code?: boolean;
  /** Id of the inline editor control; the label's `htmlFor`. */
  id?: string;
  className?: string;
  /** Replaces the default inline editor. Receives the draft and a draft setter. */
  renderEditor?: (value: string, onChange: (value: string) => void) => ReactNode;
  /** Present: the Open {label} in Tab button is shown beside the label. */
  onOpenInTab?: () => void;
  "data-testid"?: string;
};

/**
 * A multi-line Inspector property edited in place at a fixed height (it
 * scrolls inside itself), with a label row and, given `onOpenInTab`, a
 * button that opens the value full size in its own document tab.
 */
export function MultilineTextField({
  label,
  hint,
  value,
  onChange,
  disabled,
  inheritance,
  markup,
  code,
  id,
  className,
  renderEditor,
  onOpenInTab,
  "data-testid": testId,
}: MultilineTextFieldProps) {
  const readOnly = useEditorReadOnly();
  const { draft, setDraft, commit } = useTextDraft(value, onChange);
  const editorTestId = testId ? `${testId}-editor` : undefined;
  const height = code ? "h-40" : "h-24";
  const fieldLabel = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
  const openLabel = `Open ${label} in Tab`;

  return (
    <div
      className={cn("flex min-w-0 flex-col gap-2", className)}
      data-testid={testId}
      {...inheritedEditorProps(inheritance)}
      {...draftArea(commit)}
    >
      <div className="flex min-w-0 items-center gap-1" data-testid={testId ? `${testId}-label-row` : undefined} {...inheritedLabelProps}>
        {hint ? <LabelHint hint={hint}>{fieldLabel}</LabelHint> : fieldLabel}
        {onOpenInTab ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="size-6 min-w-6 px-0 text-muted-foreground pointer-coarse:size-[var(--touch-control)]"
                  aria-label={openLabel}
                  // Leaving for the tab commits first, so the tab opens on the text just typed.
                  onClick={() => {
                    commit();
                    onOpenInTab();
                  }}
                  data-testid={testId ? `${testId}-open-tab` : undefined}
                />
              }
            >
              <OpenInTabIcon aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>{openLabel}</TooltipContent>
          </Tooltip>
        ) : null}
        <span className="min-w-0 flex-1" />
        <InheritanceReset name={label} inheritance={inheritance} />
      </div>
      {renderEditor ? (
        <div className={cn("flex min-w-0 flex-col overflow-hidden rounded-lg border border-input", height)}>
          {renderEditor(draft, setDraft)}
        </div>
      ) : (
        <Textarea
          id={id}
          value={draft}
          disabled={disabled}
          readOnly={readOnly}
          spellCheck={markup || code ? false : undefined}
          className={cn("min-h-0 resize-none field-sizing-fixed", (markup || code) && "font-mono", code && "text-xs", height)}
          onChange={(event) => setDraft(event.target.value)}
          data-testid={editorTestId}
        />
      )}
    </div>
  );
}
