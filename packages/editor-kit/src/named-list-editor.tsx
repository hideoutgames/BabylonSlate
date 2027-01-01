import { useRef, useState, type ReactNode } from "react";
import { Button } from "@haptic/ui/components/button";
import { FieldError } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { CommitTextInput } from "./commit-text-input";
import { useEditorReadOnly } from "./editor-read-only";
import { ListRowActions } from "./list-row-actions";
import { InheritanceReset, inheritedEditorProps, inheritedLabelProps, type ValueInheritance } from "./value-inheritance";

export type NamedListItemRenderArgs = {
  value: string;
  index: number;
  onChange: (value: string) => void;
};

export interface NamedListEditorProps {
  values: readonly string[];
  onChange: (values: string[]) => void;
  title?: string;
  /** The list follows one set elsewhere until edited; its Reset stands beside `title` (a host without one shows its own). */
  inheritance?: ValueInheritance;
  /** Accessible row name, numbered per row. */
  itemLabel?: string;
  addPlaceholder?: string;
  addLabel?: string;
  /** The list holds one of each name: adding one it already has keeps the typed text and says so. */
  uniqueNames?: boolean;
  /** Why the list cannot take a name being added (`Enter a whole number.`), which then stays in its field; undefined when it can. */
  checkName?: (name: string) => string | undefined;
  /** When set, Add is a button only — used for asset-pick rows. */
  onAdd?: () => void;
  /** Extra buttons after the Add button (with `onAdd`), such as an action on the host's selected row. */
  addActions?: ReactNode;
  renderItem?: (args: NamedListItemRenderArgs) => ReactNode;
  "data-testid"?: string;
}

const ROW_CONTROL =
  "min-h-[var(--chrome-row,28px)] pointer-coarse:min-h-[var(--touch-control)]";
/** A name field as tall as the buttons beside it (an Input is 32px on its own). */
const ROW_FIELD = `${ROW_CONTROL} h-[var(--chrome-row,28px)]`;
/** A row's name or item; the row's actions go under it in a panel too narrow for both, sooner beside larger touch buttons. */
const ROW_ITEM = "min-w-[min(100%,5rem)] flex-1 pointer-coarse:min-w-[min(100%,8rem)]";

function moveItem(values: readonly string[], index: number, delta: number): string[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= values.length) return [...values];
  const next = [...values];
  const current = next[index]!;
  next[index] = next[nextIndex]!;
  next[nextIndex] = current;
  return next;
}

/**
 * Reorderable named string rows with a compact up / down / trash cluster. A row's text applies once per edit, never
 * per keystroke: hosts drop blank and repeated names, so a half-typed one would take its row with it. Where the editor
 * is read-only (`useEditorReadOnly`) its own controls are off; a host's `renderItem` and `addActions` see to theirs.
 */
export function NamedListEditor({
  values,
  onChange,
  title,
  inheritance,
  itemLabel = "Name",
  addPlaceholder = "Name",
  addLabel = "Add",
  uniqueNames = false,
  checkName,
  onAdd,
  addActions,
  renderItem,
  "data-testid": testId,
}: NamedListEditorProps) {
  const readOnly = useEditorReadOnly();
  const [draft, setDraft] = useState("");
  /** The name last refused, until the field changes; it may be free again once a row has gone. */
  const [refused, setRefused] = useState<string | null>(null);
  const refusal = (name: string) =>
    uniqueNames && values.includes(name) ? `${itemLabel} "${name}" already exists.` : checkName?.(name);
  const error = refused === null ? undefined : refusal(refused);
  // Row keys follow rows through move and remove; keying by value would
  // remount the input on every keystroke and drop focus.
  const rowKeys = useRef({ next: 0, keys: [] as number[] });
  const keys = rowKeys.current.keys;
  while (keys.length < values.length) keys.push(rowKeys.current.next++);
  keys.length = values.length;
  const rootId = testId ?? "named-list";
  const addDraft = () => {
    const name = draft.trim();
    if (!name) return;
    if (refusal(name)) {
      setRefused(name);
      return;
    }
    onChange([...values, name]);
    setDraft("");
    setRefused(null);
  };

  return (
    <div className="flex flex-col gap-1" data-testid={rootId} {...inheritedEditorProps(inheritance)}>
      {title ? (
        <div className="flex min-w-0 items-center gap-1 px-1 text-sm font-medium" {...inheritedLabelProps}>
          <span className="min-w-0 flex-1">{title}</span>
          <InheritanceReset name={title} inheritance={inheritance} />
        </div>
      ) : null}
      {values.map((value, index) => (
        <div key={keys[index]} className="px-1 py-0.5">
          <div className="flex flex-wrap items-center gap-1">
            {renderItem ? (
              <div className={ROW_ITEM}>
                {renderItem({
                  value,
                  index,
                  onChange: (next) => {
                    const rows = [...values];
                    rows[index] = next;
                    onChange(rows);
                  },
                })}
              </div>
            ) : (
              <CommitTextInput
                id={`${rootId}-${index}-value`}
                aria-label={`${itemLabel} ${index + 1}`}
                className={`${ROW_FIELD} ${ROW_ITEM}`}
                disabled={readOnly}
                value={value}
                onCommit={(text) => {
                  // An empty name is ignored: only the trash button removes a row.
                  const name = text.trim();
                  if (!name || name === value) return;
                  const rows = [...values];
                  rows[index] = name;
                  onChange(rows);
                }}
                data-testid={`${rootId}-${index}-value`}
              />
            )}
            <ListRowActions
              className="ml-auto"
              index={index}
              count={values.length}
              testIdPrefix={rootId}
              touchAdaptive
              onMove={(delta) => {
                const target = index + delta;
                if (target >= 0 && target < keys.length) {
                  [keys[index], keys[target]] = [keys[target]!, keys[index]!];
                }
                onChange(moveItem(values, index, delta));
              }}
              onRemove={() => {
                keys.splice(index, 1);
                onChange(values.filter((_, rowIndex) => rowIndex !== index));
              }}
            />
          </div>
        </div>
      ))}
      {onAdd ? (
        <div className="ml-1 flex flex-wrap gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={`${ROW_CONTROL} w-fit`}
            disabled={readOnly}
            data-testid={`${rootId}-add`}
            onClick={onAdd}
          >
            {addLabel}
          </Button>
          {addActions}
        </div>
      ) : (
        <div className="flex gap-1 px-1 py-0.5">
          <Input
            id={`${rootId}-add-value`}
            aria-label={addLabel}
            className={`${ROW_FIELD} min-w-0 flex-1`}
            disabled={readOnly}
            value={draft}
            placeholder={addPlaceholder}
            aria-invalid={error !== undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setRefused(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") addDraft();
            }}
            data-testid={`${rootId}-add-value`}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={ROW_CONTROL}
            disabled={readOnly}
            data-testid={`${rootId}-add`}
            onClick={addDraft}
          >
            {addLabel}
          </Button>
        </div>
      )}
      {error ? <FieldError className="px-1">{error}</FieldError> : null}
    </div>
  );
}
