import type { ComponentProps } from "react";
import { useEditorReadOnly } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";

/** A `Button` whose press edits the document (or opens a menu that does): off where the editor is read-only. */
export function EditButton({ disabled, ...props }: ComponentProps<typeof Button>) {
  const readOnly = useEditorReadOnly();
  return <Button {...props} disabled={disabled || readOnly} />;
}
