import { StreamLanguage, syntaxTree, type LanguageSupport } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { shader } from "@codemirror/legacy-modes/mode/clike";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { tags, tagHighlighter } from "@lezer/highlight";

export const glslLanguage = StreamLanguage.define(shader);

const languages = new Map<boolean, LanguageSupport>();

/** JavaScript or TypeScript, one instance each, so every code view and preview shares its parser. */
export function codeLanguage(typescript: boolean): LanguageSupport {
  let support = languages.get(typescript);
  if (!support) {
    support = javascript({ typescript });
    languages.set(typescript, support);
  }
  return support;
}

/**
 * The colour of each token kind, as JetBrains Rider colours it: a `--code-*` token from the editor theme. Rider
 * colours every keyword alike (`this`, `super`, `true`, `null`, `class`, `override`…), doc comments as comments, and
 * leaves names, operators and punctuation in the text colour, so those take no class. Nothing is bold or italic.
 */
export const codeHighlight = tagHighlighter([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.modifier,
      tags.moduleKeyword, tags.self, tags.bool, tags.null, tags.atom],
    class: "text-(--code-keyword)",
  },
  { tag: tags.number, class: "text-(--code-number)" },
  { tag: tags.string, class: "text-(--code-string)" },
  // `\n`, the `${` `}` around a template string's interpolation, and regular expressions.
  { tag: [tags.escape, tags.special(tags.brace), tags.regexp], class: "text-(--code-escape)" },
  { tag: tags.comment, class: "text-(--code-comment)" },
  { tag: [tags.typeName, tags.className, tags.namespace], class: "text-(--code-type)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: "text-(--code-function)" },
  { tag: tags.propertyName, class: "text-(--code-property)" },
  { tag: tags.invalid, class: "text-destructive underline decoration-wavy" },
]);

/** Classes of the meanings the grammar has no tag for, by the token they take; `js-body-editor` colours them. */
export const SEMANTIC_CLASS = {
  keyword: "cm-haptic-keyword",
  type: "cm-haptic-type",
  function: "cm-haptic-function",
} as const;

const KEYWORD = Decoration.mark({ class: SEMANTIC_CLASS.keyword });
const TYPE = Decoration.mark({ class: SEMANTIC_CLASS.type });
const FUNCTION = Decoration.mark({ class: SEMANTIC_CLASS.function });

/**
 * The semantic marks between `from` and `to`: `Math` (and, with `engineApi`, `Engine` and the namespace in
 * `Engine.<Namespace>`) and the parent a class `extends` as types, `undefined` as a keyword, and a method's name
 * where it is declared as a function. Only names the grammar reads as variables count, so `this.Engine`, a
 * property key or a string never does.
 */
export function semanticMarks(state: EditorState, from: number, to: number, engineApi: boolean): Range<Decoration>[] {
  const marks: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name === "PropertyDefinition") {
        if (node.node.parent?.name === "MethodDeclaration") marks.push(FUNCTION.range(node.from, node.to));
        return;
      }
      if (node.name !== "VariableName") return;
      const name = state.sliceDoc(node.from, node.to);
      if (node.node.parent?.name === "ClassDeclaration") marks.push(TYPE.range(node.from, node.to));
      else if (name === "undefined") marks.push(KEYWORD.range(node.from, node.to));
      else if (name === "Math") marks.push(TYPE.range(node.from, node.to));
      else if (name === "Engine" && engineApi) {
        marks.push(TYPE.range(node.from, node.to));
        const member = node.node.parent;
        const namespace = member?.name === "MemberExpression" && member.firstChild?.from === node.from ? member.getChild("PropertyName") : null;
        if (namespace) marks.push(TYPE.range(namespace.from, namespace.to));
      }
    },
  });
  return marks;
}

function visibleMarks(view: EditorView, engineApi: boolean): DecorationSet {
  return Decoration.set(view.visibleRanges.flatMap(({ from, to }) => semanticMarks(view.state, from, to, engineApi)), true);
}

/**
 * Semantic colouring on top of the grammar's: rebuilt for the visible lines only, and only when the document,
 * the viewport or the syntax tree changed.
 */
export function semanticHighlighting(engineApi: boolean): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = visibleMarks(view, engineApi);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = visibleMarks(update.view, engineApi);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });
}
