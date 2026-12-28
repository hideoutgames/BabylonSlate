import { useEffect, useLayoutEffect, useRef } from "react";
import { Annotation, Compartment, EditorState, Prec, Text, type Extension } from "@codemirror/state";
import { useEditorReadOnly, useNonFocusingPress } from "@haptic/editor-kit";
import { Decoration, EditorView, keymap, lineNumbers, tooltips, type Command, type DecorationSet, type KeyBinding } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { syntaxHighlighting, bracketMatching, type Language } from "@codemirror/language";
import { Button } from "@haptic/ui/components/button";
import { codeHighlight, codeLanguage, glslLanguage, SEMANTIC_CLASS, semanticHighlighting } from "./code-highlighting";
import { acceptCompletion, autocompletion, closeCompletion, moveCompletionSelection, startCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { codeCompletions, completingInText } from "./code-completion";
import { markupCompletions } from "./markup-completion";
import { useKeybindings } from "../context/keybind-context";
import { codeMirrorKey } from "../lib/code-editor-keys";
import type { EditorCommandId, ResolvedKeybinds } from "../lib/editor-keybinds";
import { REVEAL_CARET_EVENT, visibleViewportRect } from "../shell/use-on-screen-keyboard-inset";

/**
 * `typescript` also reads plain JavaScript; Execute Script bodies and Text Editor code tabs use it.
 * `markup` is 2D Rich Text: wrapped prose with tag completion, without a grammar, line numbers or bracket matching.
 */
export type CodeBodyLanguage = "javascript" | "typescript" | "glsl" | "markup";

export type JsBodyEditorProps = {
  value: string;
  onChange: (value: string) => void;
  bodyLine?: number;
  /** With `bodyLine`, the column (1-based) the caret goes to; the line's start without one. */
  bodyColumn?: number;
  names?: readonly string[];
  ariaLabel?: string;
  readOnly?: boolean;
  /** Inline in an Inspector field: fills its parent, without the touch symbol bar. */
  compact?: boolean;
  /** Focus the editor once it has loaded. */
  autoFocus?: boolean;
  /**
   * Completions in place of the default ones (`names` plus the document's declarations): a Code
   * asset's `this.` and `this.ctx.` members. Returning null falls back to the default ones.
   */
  completionSource?: (context: CompletionContext) => CompletionResult | null | Promise<CompletionResult | null>;
  /** Problems to underline: `length` characters from a 1-based line and column (a Code asset's diagnostics). */
  marks?: readonly CodeEditorMark[];
  /** The source can call the engine API (a Code asset), so `Engine` and `Engine.<Namespace>` read as namespaces. */
  engineApi?: boolean;
  /** The editor root's test id in place of the language's own. */
  "data-testid"?: string;
};

export type CodeEditorMark = { line: number; column: number; length: number; severity: "error" | "warning" };

const ERROR_MARK = Decoration.mark({ class: "cm-haptic-problem cm-haptic-problem-error" });
const WARNING_MARK = Decoration.mark({ class: "cm-haptic-problem cm-haptic-problem-warning" });

/** The underlines of `marks` in `doc`; a mark past the document's end is left out. */
function problemDecorations(doc: EditorState["doc"], marks: readonly CodeEditorMark[]): DecorationSet {
  const ranges = marks.flatMap((mark) => {
    if (mark.line < 1 || mark.line > doc.lines || mark.length < 1) return [];
    const line = doc.line(mark.line);
    const from = Math.min(line.to, line.from + mark.column - 1);
    const to = Math.min(line.to, from + mark.length);
    return to > from ? [(mark.severity === "warning" ? WARNING_MARK : ERROR_MARK).range(from, to)] : [];
  }).sort((a, b) => a.from - b.from);
  return Decoration.set(ranges);
}

const externalValueSync = Annotation.define<boolean>();

/**
 * The one span that differs between `current` and `next`. An external value
 * (Undo, a reload) replaces only that span, so the caret, selection and
 * scroll outside it stay where they were.
 */
function changedSpan(current: string, next: string): { from: number; to: number; insert: string } {
  let from = 0;
  const shared = Math.min(current.length, next.length);
  while (from < shared && current.charCodeAt(from) === next.charCodeAt(from)) from += 1;
  let currentEnd = current.length;
  let nextEnd = next.length;
  while (currentEnd > from && nextEnd > from && current.charCodeAt(currentEnd - 1) === next.charCodeAt(nextEnd - 1)) {
    currentEnd -= 1;
    nextEnd -= 1;
  }
  return { from, to: currentEnd, insert: next.slice(from, nextEnd) };
}

/** Moving through an open completion list; these keys are not rebindable. */
const COMPLETION_NAVIGATION: readonly KeyBinding[] = [
  { key: "ArrowDown", run: moveCompletionSelection(true) },
  { key: "ArrowUp", run: moveCompletionSelection(false) },
  { key: "PageDown", run: moveCompletionSelection(true, "page") },
  { key: "PageUp", run: moveCompletionSelection(false, "page") },
];

/**
 * The completion keys from the user's Keybinds (Code Editor). The editor owns
 * them, as graph canvases own theirs: the window dispatcher skips text fields.
 * Accept and Dismiss decline when no list is open, so the key keeps its
 * editing meaning (Enter inserts a line); a Dismiss that closed a list stops
 * there, so Escape does not also close a dialog around the editor.
 */
function completionKeys(bindings: ResolvedKeybinds): Extension {
  const bind = (commandId: EditorCommandId, run: Command, stopPropagation = false): KeyBinding[] =>
    (bindings.get(commandId) ?? [])
      .map(codeMirrorKey)
      .filter((key): key is string => key !== null)
      .map((key) => ({ key, run, stopPropagation }));
  return Prec.high(keymap.of([
    ...bind("code.complete", startCompletion),
    ...bind("code.acceptCompletion", acceptCompletion),
    ...bind("code.dismissCompletion", closeCompletion, true),
    ...COMPLETION_NAVIGATION,
  ]));
}

const CODE_KEYS = ["{", "}", "(", ")", "[", "]", ";", "'", '"', "=", "<", ">", "Tab"] as const;
/** What 2D Rich Text tags are written with: `[color=#ff0000]`, `[/b]`. */
const MARKUP_KEYS = ["[", "]", "/", "=", "#"] as const;

const DEFAULT_LABEL: Record<CodeBodyLanguage, string> = {
  javascript: "JavaScript Function Body",
  typescript: "TypeScript Function Body",
  glsl: "GLSL Function Body",
  markup: "Rich Text",
};

/**
 * Touch-friendly code body editor (CodeMirror 6). Screens render it through
 * `LazyCodeBodyEditor`, so CodeMirror loads only when a code body is shown.
 */
export function CodeBodyEditor({ value, onChange, bodyLine, bodyColumn, language, names = [], ariaLabel, readOnly: readOnlyProp = false, compact = false, autoFocus = false, completionSource, marks, engineApi = false, "data-testid": testId }: JsBodyEditorProps & { language: CodeBodyLanguage }) {
  const inheritedReadOnly = useEditorReadOnly();
  const readOnly = readOnlyProp || inheritedReadOnly;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const readOnlyCompartment = useRef(new Compartment());
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const namesRef = useRef(names);
  namesRef.current = names;
  const completionSourceRef = useRef(completionSource);
  completionSourceRef.current = completionSource;
  const keybinds = useKeybindings();
  const keybindsApplied = useRef(keybinds);
  const completionKeysCompartment = useRef(new Compartment());
  const marksCompartment = useRef(new Compartment());
  const marksRef = useRef(marks);
  marksRef.current = marks;

  useEffect(() => {
    if (!hostRef.current) return;
    const markup = language === "markup";
    let grammar: { support: Extension; language: Language } | null = null;
    if (language === "glsl") grammar = { support: glslLanguage, language: glslLanguage };
    else if (!markup) {
      const support = codeLanguage(language === "typescript");
      grammar = { support, language: support.language };
    }
    const source = (context: CompletionContext) => completingInText(context) ? null : completionSourceRef.current?.(context) ??
      (language === "markup" ? markupCompletions(context) : codeCompletions(context, language, namesRef.current));
    const state = EditorState.create({
      doc: value,
      extensions: [
        readOnlyCompartment.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        EditorState.transactionFilter.of((transaction) => readOnlyRef.current && transaction.docChanged &&
          !transaction.annotation(externalValueSync) ? [] : transaction),
        // Completion and other tooltips live in the document body, so a small host
        // (the Inspector's fixed-height box, a scrolling panel) never clips them, and
        // they fit in what the on-screen keyboard leaves visible.
        tooltips({ parent: document.body, tooltipSpace: visibleViewportRect }),
        markup ? EditorView.lineWrapping : lineNumbers(),
        history(),
        grammar ? [grammar.support, syntaxHighlighting(codeHighlight), bracketMatching()] : [],
        // Above the grammar's colours (whose plugin is high precedence), so its marks are the inner spans and win.
        language === "glsl" || markup ? [] : Prec.highest(semanticHighlighting(engineApi)),
        // Its built-in keys would also take Ctrl-Space, Enter and Escape; the Keybinds ones replace them.
        autocompletion({ defaultKeymap: false }),
        grammar ? grammar.language.data.of({ autocomplete: source }) : EditorState.languageData.of(() => [{ autocomplete: source }]),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel ?? DEFAULT_LABEL[language] }),
        completionKeysCompartment.current.of(completionKeys(keybindsApplied.current)),
        marksCompartment.current.of(EditorView.decorations.of(problemDecorations(Text.of(value.split("\n")), marksRef.current ?? []))),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.every((transaction) => transaction.annotation(externalValueSync))) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.theme({
          "&": {
            height: "100%",
            fontSize: "12px",
            backgroundColor: "var(--background)",
            // Names, operators and punctuation keep the scheme's text colour; GLSL and plain text too.
            color: "var(--code-text)",
          },
          ".cm-content": {
            caretColor: "var(--foreground)",
            // Prose has no gutter to set it off from the edge.
            padding: markup ? "8px 6px" : "8px 0",
          },
          ".cm-scroller": { overflow: "auto", fontFamily: "var(--font-mono)", lineHeight: "1.6" },
          ".cm-gutters": { backgroundColor: "var(--sidebar)", color: "var(--muted-foreground)", borderRight: "1px solid var(--border)" },
          ".cm-tooltip": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)" },
          ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" },
          // The touch layout's suggestions are finger targets, like its key bar.
          ":where(.touch-ui) & .cm-tooltip.cm-tooltip-autocomplete > ul[role=listbox]": { maxHeight: "calc(var(--touch-control) * 6)" },
          ":where(.touch-ui) & .cm-tooltip-autocomplete > ul > li": { minHeight: "var(--touch-control)", display: "flex", alignItems: "center" },
          ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--accent)" },
          [`.${SEMANTIC_CLASS.keyword}`]: { color: "var(--code-keyword)" },
          [`.${SEMANTIC_CLASS.type}`]: { color: "var(--code-type)" },
          [`.${SEMANTIC_CLASS.function}`]: { color: "var(--code-function)" },
          // The bracket at the caret and its partner, on a tinted background; one with no partner reads as a problem.
          "& .cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "var(--code-bracket-match)" },
          "& .cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket": { backgroundColor: "transparent", color: "var(--destructive)", outline: "1px solid var(--destructive)", borderRadius: "2px" },
          ".cm-haptic-problem": { textDecoration: "underline wavy", textUnderlineOffset: "3px", textDecorationSkipInk: "none" },
          ".cm-haptic-problem-error": { textDecorationColor: "var(--destructive)" },
          ".cm-haptic-problem-warning": { textDecorationColor: "var(--warning)" },
        }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    if (autoFocus) view.focus();
    // A keyboard-aware page that changed size (the on-screen keyboard opened) brings the caret back.
    const revealCaret = () => view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
    view.dom.addEventListener(REVEAL_CARET_EVENT, revealCaret);
    return () => {
      view.dom.removeEventListener(REVEAL_CARET_EVENT, revealCaret);
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; external value sync handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: readOnlyCompartment.current.reconfigure([
      EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
    ]) });
    if (readOnly && viewRef.current) closeCompletion(viewRef.current);
  }, [readOnly]);

  // In the commit that brings new keys, so no key press between that commit and a later effect reaches the old ones.
  useLayoutEffect(() => {
    if (!viewRef.current || keybindsApplied.current === keybinds) return;
    keybindsApplied.current = keybinds;
    viewRef.current.dispatch({ effects: completionKeysCompartment.current.reconfigure(completionKeys(keybinds)) });
  }, [keybinds]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: changedSpan(current, value),
        annotations: externalValueSync.of(true),
      });
    }
  }, [value]);

  // Underlines follow the problems: a new list replaces them, against the document as it is now.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: marksCompartment.current.reconfigure(EditorView.decorations.of(problemDecorations(view.state.doc, marks ?? []))) });
  }, [marks]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || bodyLine == null || bodyLine < 1) return;
    const line = view.state.doc.line(Math.min(bodyLine, view.state.doc.lines));
    const at = line.from + Math.min(Math.max(0, (bodyColumn ?? 1) - 1), line.length);
    view.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: "center" }),
    });
  }, [bodyLine, bodyColumn]);

  // A key acts on the editor without taking focus from it, so the on-screen keyboard stays up.
  // Only when the editor was not focused (the keyboard closed) does a key focus it.
  const press = useNonFocusingPress();
  const insert = (token: string) => {
    const view = viewRef.current;
    if (readOnly || !view) return;
    view.dispatch({ ...view.state.replaceSelection(token === "Tab" ? "  " : token), scrollIntoView: true });
    if (!view.hasFocus) view.focus();
  };
  const complete = () => {
    const view = viewRef.current;
    if (readOnly || !view) return;
    if (!view.hasFocus) view.focus();
    startCompletion(view);
  };

  return (
    <div className={compact ? "flex h-full min-h-0 min-w-0 flex-1 flex-col" : "flex min-h-40 min-w-0 flex-1 flex-col"} data-testid={testId ?? `${language === "glsl" || language === "markup" ? language : "js"}-body-editor`}>
      <div
        ref={hostRef}
        // min-w-0: long lines scroll inside CodeMirror instead of widening the host.
        className="min-h-0 min-w-0 flex-1 overflow-hidden text-left [&_.cm-editor]:outline-none"
        // Selection intentionally enabled for code editing.
        style={{ userSelect: "text", WebkitUserSelect: "text" }}
      />
      {compact ? null : <div
        // One row that scrolls sideways, so it never takes a second row above the on-screen keyboard.
        className="no-scrollbar hidden shrink-0 touch-pan-x flex-nowrap gap-1 overflow-x-auto overscroll-x-contain border-t p-1 pointer-coarse:flex"
        data-testid="js-accessory-bar"
      >
        <Button type="button" variant="outline" size="touch" className="shrink-0" tabIndex={-1} disabled={readOnly} {...press(complete, readOnly)}>Complete</Button>
        {(language === "markup" ? MARKUP_KEYS : CODE_KEYS).map((token) => (
          <Button
            key={token}
            type="button"
            variant="outline"
            size="touch"
            className="shrink-0"
            tabIndex={-1}
            aria-label={token === "Tab" ? "Tab" : undefined}
            disabled={readOnly}
            {...press(() => insert(token), readOnly)}
          >
            {token === "Tab" ? "⇥" : token}
          </Button>
        ))}
      </div>}
    </div>
  );
}
