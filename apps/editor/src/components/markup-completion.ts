import { pickedCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSection } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { applyMarkupSuggestion, markupAutocompleteAt } from "@haptic/editor-kit";

/** The edit that picking suggestion `itemId` for the fragment `from`..`to` makes, and the caret after it. */
export function markupCompletionChange(doc: string, from: number, to: number, itemId: string): {
  from: number; to: number; insert: string; caret: number;
} {
  const applied = applyMarkupSuggestion(doc, { replaceFrom: from, replaceTo: to, items: [] }, itemId);
  // Every suggestion keeps the text before `from` and after `to`; only the span between changes.
  return { from, to, insert: applied.value.slice(from, applied.value.length - (doc.length - to)), caret: applied.caret };
}

function applyItem(itemId: string) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const change = markupCompletionChange(view.state.doc.toString(), from, to, itemId);
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      selection: { anchor: change.caret },
      scrollIntoView: true,
      userEvent: "input.complete",
      annotations: pickedCompletion.of(completion),
    });
  };
}

/**
 * 2D Rich Text tag completion for the code editor, from the same tag knowledge
 * as `markupAutocompleteAt`: inside an open `[` tag always, and in running text
 * only when asked for (the Complete key or button), which lists every tag.
 */
export function markupCompletions(context: CompletionContext): CompletionResult | null {
  const doc = context.state.doc.toString();
  const session = markupAutocompleteAt(doc, context.pos);
  // In running text the fragment is empty: typing prose never opens the list.
  const inTag = session.replaceFrom < session.replaceTo;
  if ((!inTag && !context.explicit) || session.items.length === 0) return null;
  const sections = new Map<string, CompletionSection>();
  const options = session.items.map((item): Completion => {
    let section: CompletionSection | undefined;
    if (item.group) {
      section = sections.get(item.group) ?? { name: item.group, rank: sections.size };
      sections.set(item.group, section);
    }
    return { label: item.label, detail: item.description, section, apply: applyItem(item.id) };
  });
  return { from: session.replaceFrom, to: session.replaceTo, options, filter: false, update: followTyping };
}

/**
 * Typing on with a list open asks again as typing does, so a list asked for in
 * running text closes at the next letter instead of following the prose. An
 * empty result rather than null keeps CodeMirror from asking again as if the
 * Complete key had been pressed.
 */
function followTyping(_current: CompletionResult, _from: number, _to: number, context: CompletionContext): CompletionResult {
  return markupCompletions(context) ?? { from: context.pos, options: [], filter: false, update: followTyping };
}
