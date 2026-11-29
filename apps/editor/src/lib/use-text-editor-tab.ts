import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { isAssetDocumentKind, parseDocumentId } from "@haptic/core";
import { useEditorReadOnly } from "@haptic/editor-kit";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  commitTextBinding,
  textFieldKey,
  type TextBinding,
  type TextField,
} from "../services/text-editor-bindings";
import {
  getTextEditorSession,
  patchTextEditorSession,
  textEditorSessionId,
  upsertTextEditorSession,
  type TextEditorMode,
  type TextEditorSession,
} from "../services/text-editor-sessions";

export interface TextEditorTabOptions {
  /** What the field edits within its document. */
  field: TextField;
  /** The field label, e.g. "Formula". */
  title: string;
  mode: TextEditorMode;
  /** The field's committed value. */
  value: string;
  disabled?: boolean;
  names?: readonly string[];
  error?: string | null;
}

export interface TextEditorTab {
  /** The field's `onOpenInTab`: opens (or activates) a tab that edits the value full size. */
  openInTab: () => void;
  /** Writes text into the field's document: the field's own `onChange`, and the tab's. */
  commit: (value: string) => void;
}

/** A Text Editor tab's document id for a session. */
export function textEditorDocumentId(sessionId: string): string {
  return `text-editor:${sessionId}`;
}

const NO_NAMES: readonly string[] = [];

/** Mounted fields per session: a field shown in two Inspectors, or remounting, keeps the session's field state. */
const mountedFields = new Map<string, number>();

/**
 * Binds an Inspector field to its Text Editor tab and returns the field's
 * `onOpenInTab` and `onChange`. Both edit the document through the field's
 * binding, so the tab keeps editing it after the field unmounts or the
 * document's tab closes; while mounted, the field keeps the tab's title,
 * completion names, error and read-only state current. Inspector fields only:
 * it reads the owning document from the surrounding `DocumentWorkspaceProvider`.
 */
export function useTextEditorTab({
  field,
  title,
  mode,
  value,
  disabled = false,
  names = NO_NAMES,
  error = null,
}: TextEditorTabOptions): TextEditorTab {
  const sourceDocumentId = useDocumentWorkspace().documentId;
  const sourceDocument = useOpenDocument(sourceDocumentId);
  const actions = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const inheritedReadOnly = useEditorReadOnly();
  const id = textEditorSessionId(sourceDocumentId, textFieldKey(field));

  const fieldJson = JSON.stringify(field);
  const binding = useMemo<TextBinding | null>(() => {
    const parsed = sourceDocument?.ref ?? parseDocumentId(sourceDocumentId);
    if (!parsed || !isAssetDocumentKind(parsed.kind)) return null;
    return { source: { kind: parsed.kind, path: parsed.path }, field: JSON.parse(fieldJson) as TextField };
  }, [fieldJson, sourceDocument?.ref, sourceDocumentId]);

  const sessionFor = useCallback((): TextEditorSession | null => binding ? {
    id,
    sourceDocumentId,
    title,
    mode,
    binding,
    value,
    readOnly: disabled,
    names,
    error,
    fieldMounted: true,
  } : null, [binding, disabled, error, id, mode, names, sourceDocumentId, title, value]);

  // Keep an open tab's session current while the field is mounted.
  useEffect(() => {
    const session = sessionFor();
    if (session && getTextEditorSession(id)) upsertTextEditorSession(session);
  }, [id, sessionFor]);

  // A field leaving (selection change, deletion, its document closing) keeps the tab;
  // the tab then reads and writes the document itself.
  useEffect(() => {
    mountedFields.set(id, (mountedFields.get(id) ?? 0) + 1);
    return () => {
      const count = (mountedFields.get(id) ?? 1) - 1;
      if (count > 0) {
        mountedFields.set(id, count);
        return;
      }
      mountedFields.delete(id);
      patchTextEditorSession(id, { fieldMounted: false, error: null });
    };
  }, [id]);

  const latest = useRef({ binding, readOnly: disabled || inheritedReadOnly, actions, assetRegistry });
  useLayoutEffect(() => {
    latest.current = { binding, readOnly: disabled || inheritedReadOnly, actions, assetRegistry };
  });
  const commit = useCallback((next: string) => {
    const { binding: current, readOnly, actions: documentActions, assetRegistry: registry } = latest.current;
    if (!current || readOnly) return;
    void commitTextBinding(current, next, documentActions, () => registry?.list() ?? []);
  }, []);

  const label = sourceDocument?.ref.label;
  const { openTransientDocument } = actions;
  const openInTab = useCallback(() => {
    const session = sessionFor();
    if (!session) return;
    upsertTextEditorSession(session);
    openTransientDocument({ kind: "text-editor", path: id, label: label ? `${title}: ${label}` : title });
  }, [id, label, openTransientDocument, sessionFor, title]);

  return useMemo(() => ({ openInTab, commit }), [commit, openInTab]);
}
