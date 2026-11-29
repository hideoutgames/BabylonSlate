import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { commitOnFocusLeave, MarkupAutocompleteTextarea, useEditorReadOnly, useTextDraft } from "@haptic/editor-kit";
import { Textarea } from "@haptic/ui/components/textarea";
import { cn } from "@haptic/ui/lib/utils";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import {
  commitTextBinding,
  readTextBinding,
  textBindingContext,
  textBindingNeedsOpenSource,
} from "../services/text-editor-bindings";
import {
  getTextEditorSession,
  patchTextEditorSession,
  subscribeTextEditorSessions,
  type TextEditorSession,
} from "../services/text-editor-sessions";
import { KeyboardAwareEditorArea } from "./keyboard-aware-editor-area";
import { LazyCodeBodyEditor } from "./lazy-code-editors";

/**
 * A Text Editor tab's page: one Inspector field's value edited full size.
 * It reads and writes the field's document through the session's binding, so
 * it keeps working after the field unmounts or the document's tab closes.
 * Like the field, it keeps a draft and commits it when focus leaves the
 * editor, when the tab stops being active, and when it closes.
 */
export function TextEditorWorkspace({ sessionId, active }: { sessionId: string; active: boolean }) {
  const getSnapshot = useCallback(() => getTextEditorSession(sessionId), [sessionId]);
  const session = useSyncExternalStore(subscribeTextEditorSessions, getSnapshot);
  // A session ends only with its tab or the project, which unmount this page.
  return session ? <TextEditorPage session={session} active={active} /> : null;
}

const SOURCE_MISSING = "The source of this text no longer exists.";
const SCENE_CLOSED = "Open the Scene to edit this text.";

function TextEditorPage({ session, active }: { session: TextEditorSession; active: boolean }) {
  const inheritedReadOnly = useEditorReadOnly();
  const actions = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const source = useOpenDocument(session.sourceDocumentId);
  // The entry is mutated in place: key on its content and kind.
  const content = source?.content ?? null;
  const sourceRef = source?.ref;
  const loaded = sourceRef !== undefined && content !== null;

  // The text in the document now; undefined while it is not open, or when the field is gone.
  const live = useMemo(() => {
    void registryEpoch; // A Class's inherited components follow its parents' headers.
    if (!sourceRef || content === null) return undefined;
    return readTextBinding(session.binding, { ref: sourceRef, content }, {
      assets: assetRegistry?.list() ?? [],
      openDocuments: actions.getOpenDocuments(),
    });
  }, [actions, assetRegistry, content, registryEpoch, session.binding, sourceRef]);
  const missing = loaded && live === undefined;
  const sceneClosed = !loaded && textBindingNeedsOpenSource(session.binding);
  const value = live ?? session.value;
  useEffect(() => {
    if (live !== undefined) patchTextEditorSession(session.id, { value: live });
  }, [live, session.id]);

  // Without a mounted field, the names and error come from the document where they can.
  const derived = useMemo(
    () => sourceRef && content !== null && !session.fieldMounted
      ? textBindingContext(session.binding, { ref: sourceRef, content })
      : undefined,
    [content, session.binding, session.fieldMounted, sourceRef],
  );
  const names = derived?.names ?? session.names;
  const error = session.fieldMounted ? session.error : derived?.error ?? null;
  useEffect(() => {
    if (derived) patchTextEditorSession(session.id, { names: derived.names });
  }, [derived, session.id]);

  const readOnly = session.readOnly || inheritedReadOnly || missing || sceneClosed;
  // The last state seen: closing the tab removes the session before this page unmounts and commits.
  const latest = useRef({ session, readOnly, actions, assetRegistry });
  useLayoutEffect(() => {
    latest.current = { session, readOnly, actions, assetRegistry };
  });
  const onCommit = useCallback((next: string) => {
    const current = latest.current;
    if (current.readOnly) return;
    // What the tab shows if the document then closes, or its field turns out to be gone.
    patchTextEditorSession(current.session.id, { value: next });
    void commitTextBinding(current.session.binding, next, current.actions, () => current.assetRegistry?.list() ?? []);
  }, []);
  const { draft, setDraft, commit } = useTextDraft(value, onCommit);
  const hostRef = useRef<HTMLDivElement>(null);

  // A hidden tab may not fire blur, so leaving the tab commits.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) commit();
    wasActive.current = active;
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      const editor = hostRef.current?.querySelector<HTMLElement>("textarea, [contenteditable='true']");
      editor?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active, commit]);

  const code = session.mode === "typescript" || session.mode === "glsl";
  const testId = "text-editor-workspace-editor";
  const state = missing ? SOURCE_MISSING : sceneClosed ? SCENE_CLOSED : null;
  return (
    <KeyboardAwareEditorArea
      ref={hostRef}
      className={cn("gap-2 bg-background", !code && "p-3")}
      data-testid="text-editor-workspace"
      data-mode={session.mode}
      onBlur={commitOnFocusLeave(commit)}
    >
      {state ? (
        <p role="status" className={cn("text-sm text-muted-foreground", code && "px-3 pt-2")} data-testid="text-editor-workspace-state">
          {state}
        </p>
      ) : null}
      {code ? (
        <LazyCodeBodyEditor
          language={session.mode === "glsl" ? "glsl" : "typescript"}
          value={draft}
          onChange={setDraft}
          names={names}
          readOnly={readOnly}
          ariaLabel={session.title}
          autoFocus={active}
        />
      ) : session.mode === "markup" ? (
        <MarkupAutocompleteTextarea
          value={draft}
          onChange={setDraft}
          readOnly={readOnly}
          aria-label={session.title}
          className="min-h-0 flex-1 resize-none font-mono text-sm field-sizing-fixed"
          data-testid={testId}
        />
      ) : (
        <Textarea
          value={draft}
          readOnly={readOnly}
          aria-label={session.title}
          spellCheck={session.mode === "formula" ? false : undefined}
          autoCapitalize={session.mode === "formula" ? "off" : undefined}
          className={cn("min-h-0 flex-1 resize-none field-sizing-fixed", session.mode === "formula" && "font-mono text-sm")}
          onChange={(event) => setDraft(event.target.value)}
          data-testid={testId}
        />
      )}
      {error ? (
        <p role="alert" className={cn("text-sm text-destructive", code && "px-3 pb-2")} data-testid="text-editor-workspace-error">
          {error}
        </p>
      ) : null}
    </KeyboardAwareEditorArea>
  );
}
