import { useEditorReadOnly } from "./editor-read-only";
import { ResetButton } from "./reset-button";

/**
 * How a value with an editor of its own (a list, a text area) follows one set elsewhere, such as its Class's: its field
 * is slightly greyed until it overrides that value, then has its full colour and Reset. Property rows say the same with
 * `PropertyRow.inherits`.
 */
export interface ValueInheritance {
  overridden: boolean;
  /** Drops the override: the value follows again. */
  onReset: () => void;
}

/** Marks an editor (every part of it but its `inheritedLabelProps` line) as following (`property-grid.css`). */
export function inheritedEditorProps(inheritance: ValueInheritance | undefined) {
  return { "data-inherited-editor": inheritance && !inheritance.overridden ? "" : undefined };
}

export const inheritedLabelProps = { "data-inherited-label": "" };

/** Reset on such an editor's label line; it keeps no width while the value follows, as on a property row. */
export function InheritanceReset({ name, inheritance }: { name: string; inheritance: ValueInheritance | undefined }) {
  const readOnly = useEditorReadOnly();
  if (!inheritance || readOnly) return null;
  return <ResetButton name={name} data-row-reset="" data-inheritance-reset="" disabled={!inheritance.overridden} onClick={inheritance.onReset} />;
}
