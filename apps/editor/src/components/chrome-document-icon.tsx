import { useSyncExternalStore } from "react";
import { BookOpenTextIcon, FileCodeIcon, FileTextIcon, GitBranchIcon, LayoutGridIcon } from "lucide-react";
import type { ChromeDocumentKind, DocumentRef } from "@haptic/core";
import {
  getTextEditorSession,
  listTextEditorSessions,
  subscribeTextEditorSessions,
} from "../services/text-editor-sessions";

/** The icon of a pinned chrome tab, wherever documents are listed. */
export function ChromeDocumentIcon({ kind, className }: { kind: ChromeDocumentKind; className?: string }) {
  return kind === "source-control" ? <GitBranchIcon className={className} /> : <LayoutGridIcon className={className} />;
}

/** A transient tab's icon: the book for Documentation; for Text Editor, code for code and formula sessions, else text. */
export function TransientDocumentIcon({ documentRef: { kind, path }, className }: { documentRef: DocumentRef; className?: string }) {
  return kind === "documentation"
    ? <BookOpenTextIcon className={className} />
    : <TextEditorDocumentIcon sessionId={path} className={className} />;
}

/** A Text Editor tab's icon: code for code and formula sessions, text otherwise. */
export function TextEditorDocumentIcon({ sessionId, className }: { sessionId: string; className?: string }) {
  useSyncExternalStore(subscribeTextEditorSessions, listTextEditorSessions);
  const mode = getTextEditorSession(sessionId)?.mode;
  return mode === "typescript" || mode === "glsl" || mode === "formula"
    ? <FileCodeIcon className={className} data-icon-mode="code" />
    : <FileTextIcon className={className} data-icon-mode="text" />;
}
