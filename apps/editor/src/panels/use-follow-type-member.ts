import { useState } from "react";
import { useDocumentActions } from "../context/document-context";
import type { TypeMemberValuesRewrite } from "../context/document-context-types";

/**
 * Stored values holding an Enum member or Structure field the tab removed are rewritten (`rewriteTypeMemberValues`):
 * an Enum member's take the first member left, a Structure field's lose the field. `rewriteError` says why the last
 * rewrite could not run. A rename needs nothing: values hold ids.
 */
export function useFollowTypeMember(documentId: string) {
  const { rewriteTypeMemberValues } = useDocumentActions();
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const followMember = (typeGuid: string, memberName: string, change: TypeMemberValuesRewrite["change"]) => {
    setRewriteError(null);
    rewriteTypeMemberValues({ typeDocumentId: documentId, typeGuid, memberName, change }).catch((error: unknown) => {
      setRewriteError(`Values using ${memberName} could not be updated: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  return { followMember, rewriteError };
}
