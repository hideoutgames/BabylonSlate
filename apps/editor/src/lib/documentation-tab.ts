import { useCallback, useRef } from "react";
import { documentId } from "@haptic/core";
import { announceDocumentationOpened, type OpenDocumentationOptions } from "@haptic/editor-kit";
import { useActiveDocumentId, useDocumentActions } from "../context/document-context";
import type { DocumentActions } from "../context/document-context-types";
import {
  createDocumentationSession,
  documentationTabLabel,
  latestDocumentationSession,
  navigateDocumentationSession,
} from "../services/documentation-sessions";

type TabActions = Pick<DocumentActions, "getOpenDocuments" | "openTransientDocument">;

/** A Documentation tab's document id. */
export function documentationDocumentId(sessionId: string): string {
  return documentId({ kind: "documentation", path: sessionId });
}

/**
 * Shows the page at `href` (a site path with its fragment) in a Documentation tab and brings it to the front: the
 * open one in front most recently, or a new one when there is none or `options.newTab` asks for it. It returns to
 * `activeId` when it closes. Open dialogs, popups and menus close (`announceDocumentationOpened`), and the tab
 * takes focus.
 */
export function openDocumentationPage(
  actions: TabActions,
  activeId: string | null,
  href: string,
  options: OpenDocumentationOptions = {},
): string {
  announceDocumentationOpened();
  const open = new Set(actions.getOpenDocuments().map((doc) => doc.id));
  const reused = options.newTab ? undefined : latestDocumentationSession((id) => open.has(documentationDocumentId(id)));
  if (reused) navigateDocumentationSession(reused.id, href, activeId === documentationDocumentId(reused.id) ? undefined : activeId);
  const session = reused ?? createDocumentationSession(href, activeId);
  return actions.openTransientDocument({
    kind: "documentation",
    path: session.id,
    label: documentationTabLabel(session.title),
  });
}

/** `openDocumentationPage` for the editor's own tabs. */
export function useOpenDocumentationPage(): (href: string, options?: OpenDocumentationOptions) => void {
  const actions = useDocumentActions();
  const activeId = useActiveDocumentId();
  const active = useRef(activeId);
  active.current = activeId;
  return useCallback(
    (href: string, options?: OpenDocumentationOptions) => {
      openDocumentationPage(actions, active.current, href, options);
    },
    [actions],
  );
}
