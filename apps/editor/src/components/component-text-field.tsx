import { useId } from "react";
import { MultilineTextField, type ValueInheritance } from "@haptic/editor-kit";
import { Field } from "@haptic/ui/components/field";
import { useTextEditorTab } from "../lib/use-text-editor-tab";
import type { TextField } from "../services/text-editor-bindings";

/**
 * A 3D Text, 2D Text or 2D Rich Text component's **Text** in the Scene and
 * Class / Prefab Inspectors: edited in place, or full size in a Text Editor tab.
 * Hosts key it by the component (and actor), so a selection change remounts it.
 */
export function ComponentTextField({ field, id, markup = false, value, disabled, inheritance }: {
  /** The component within its document: the inline field and its Text Editor tab both write through it. */
  field: Extract<TextField, { kind: "scene-component" | "prefab-component" }>;
  /** The field's test id. */
  id: string;
  /** 2D Rich Text: markup completion. */
  markup?: boolean;
  value: string;
  disabled?: boolean;
  /** How the text follows its Class's. */
  inheritance?: ValueInheritance;
}) {
  const editorId = useId();
  const { openInTab, commit: onChange } = useTextEditorTab({
    field,
    title: "Text",
    mode: markup ? "markup" : "text",
    value,
    disabled,
  });
  return (
    <Field>
      <MultilineTextField
        id={editorId}
        label="Text"
        markup={markup}
        disabled={disabled}
        inheritance={inheritance}
        value={value}
        onChange={onChange}
        onOpenInTab={openInTab}
        data-testid={id}
      />
    </Field>
  );
}
