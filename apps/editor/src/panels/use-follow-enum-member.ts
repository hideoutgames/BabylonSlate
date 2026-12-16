import { useState } from "react";
import { useDocumentActions } from "../context/document-context";
import type { EnumMemberValuesRewrite } from "../context/document-context-types";

/**
 * Stored values follow an Enum member the tab removed or renamed
 * (`rewriteEnumMemberValues`); `rewriteError` says why the last one could not.
 */
export function useFollowEnumMember(documentId: string) {
  const { rewriteEnumMemberValues } = useDocumentActions();
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const followMember = (enumGuid: string, memberName: string, change: EnumMemberValuesRewrite["change"]) => {
    setRewriteError(null);
    rewriteEnumMemberValues({ enumDocumentId: documentId, enumGuid, memberName, change }).catch((error: unknown) => {
      setRewriteError(`Values using ${memberName} could not be updated: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  return { followMember, rewriteError };
}
