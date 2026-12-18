import { useState } from "react";
import { useDocumentActions } from "../context/document-context";
import type { EnumMemberValuesRewrite } from "../context/document-context-types";

/**
 * Stored values holding an Enum member the tab removed are reset to the first member left
 * (`rewriteEnumMemberValues`); `rewriteError` says why the last reset could not run. A rename needs nothing:
 * values hold the member's id.
 */
export function useFollowEnumMember(documentId: string) {
  const { rewriteEnumMemberValues } = useDocumentActions();
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const followMember = (enumGuid: string, member: { id: string; name: string }, change: EnumMemberValuesRewrite["change"]) => {
    setRewriteError(null);
    const memberName = member.name;
    rewriteEnumMemberValues({ enumDocumentId: documentId, enumGuid, memberId: member.id, memberName, change }).catch((error: unknown) => {
      setRewriteError(`Values using ${memberName} could not be updated: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  return { followMember, rewriteError };
}
