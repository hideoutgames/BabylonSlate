import { ChevronDownIcon } from "lucide-react";
import { SearchDropdown } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import {
  pinTypeDisplayName,
  pinTypeForVariable,
  structFieldNodeFieldId,
  structFieldNodeFields,
  structFieldNodeStructGuid,
} from "@haptic/scripting";
import { titleCaseEnumMember } from "@haptic/scripting-nodes";

/**
 * The field picker drawn in the body of Sort Array by Field and Find Array Item by Field, as Create Event draws its
 * member picker: the fields of the Structure the node's Array holds, by display name, each with its type. Picking one
 * stores its id. With no Structure wired in it is disabled; a stored id the Structure no longer has reads Missing Field.
 */
export function StructFieldPicker({
  nodeId,
  data,
  typeNames,
  disabled = false,
  onPick,
}: {
  nodeId: string;
  /** The node's data: `structGuid`, `fields` and the picked `fieldId`. */
  data: Record<string, unknown>;
  /** Structure and Enum display names by guid, for the field types. */
  typeNames?: Readonly<Record<string, string>>;
  disabled?: boolean;
  onPick: (fieldId: string) => void;
}) {
  const structGuid = structFieldNodeStructGuid(data);
  const fields = structGuid ? structFieldNodeFields(data) : [];
  const fieldId = structFieldNodeFieldId(data);
  const picked = fields.find((field) => field.key === fieldId);
  const missing = Boolean(structGuid && fieldId && !picked);
  const label = !structGuid
    ? "Connect an Array of a Structure"
    : picked ? titleCaseEnumMember(picked.name) : missing ? "Missing Field" : "Choose Field";
  return (
    <div className="nodrag nopan border-t px-3 py-2">
      <SearchDropdown
        title="Field"
        placeholder="Search fields"
        emptyLabel="No matching fields"
        items={fields.map((field) => ({
          id: field.key,
          label: titleCaseEnumMember(field.name),
          description: pinTypeDisplayName(pinTypeForVariable(field), typeNames),
        }))}
        onSelect={(id) => { if (id !== fieldId) onPick(id); }}
        data-testid={`struct-field-picker-${nodeId}`}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || !structGuid}
          aria-label="Field"
          // The pin labels' text size; the button grows with the field's name rather than cutting it short.
          className="w-full min-w-40 justify-between text-sm font-normal"
          data-testid={`struct-field-${nodeId}`}
        >
          <span className={cn(missing ? "text-destructive" : !picked && "text-muted-foreground")}>{label}</span>
          <ChevronDownIcon data-icon="inline-end" />
        </Button>
      </SearchDropdown>
    </div>
  );
}
