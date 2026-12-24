import { useState } from "react";
import { useDocumentActions } from "../context/document-context";
import type { TypeMemberDelete } from "../context/document-context-types";

/**
 * Deletes an Enum member or Structure field with everything that uses it, as one Undo step of the tab
 * (`deleteTypeMember`): an Enum member's values take the first member left, a Structure field's lose the field.
 * `deleteError` says why the last delete could not run; it changed nothing then.
 */
export function useDeleteTypeMember(documentId: string) {
  const { deleteTypeMember } = useDocumentActions();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteMember = (typeGuid: string, memberName: string, change: TypeMemberDelete["change"], onDeleted: () => void) => {
    setDeleteError(null);
    deleteTypeMember({ typeDocumentId: documentId, typeGuid, memberName, change }).then(onDeleted, (error: unknown) => {
      setDeleteError(`${memberName} could not be deleted: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  return { deleteMember, deleteError };
}
