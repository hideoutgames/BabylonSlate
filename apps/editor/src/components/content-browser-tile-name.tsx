import { InlineRenameInput, SelectableText } from "@haptic/editor-kit";
import { CardTitle } from "@haptic/ui/components/card";
import { UnsavedMarker } from "./unsaved-marker";

/**
 * A grid tile's name row: the title, or its inline rename field in the same
 * 20px row on every pointer, so the type line under it stays in place.
 */
export function ContentBrowserTileName({
  name,
  renameValue = name,
  editing,
  onRenameDone,
  unsaved = false,
  "aria-label": label,
  "data-testid": testId,
}: {
  name: string;
  /** Shows the unsaved "*" after the name. */
  unsaved?: boolean;
  /** The field's starting text, when it differs from the shown name. */
  renameValue?: string;
  editing: boolean;
  /** The trimmed new name, or null when cancelled or unchanged. */
  onRenameDone?: (name: string | null) => void;
  "aria-label": string;
  "data-testid": string;
}) {
  if (editing) {
    return (
      <InlineRenameInput
        value={renameValue}
        aria-label={label}
        data-testid={testId}
        // The field's border and padding sit in the header's side padding, so
        // the text stays where the title was.
        className="-mx-1 h-5 min-h-5 w-[calc(100%+0.5rem)] flex-none text-xs md:text-xs pointer-coarse:h-5"
        onDone={(next) => onRenameDone?.(next)}
      />
    );
  }
  return (
    <CardTitle className="flex h-5 min-w-0 gap-0.5 text-xs leading-5 font-medium">
      <SelectableText className="min-w-0 truncate">{name}</SelectableText>
      {unsaved ? <UnsavedMarker /> : null}
    </CardTitle>
  );
}
