import { LanguageSupport, StreamLanguage, syntaxTree, type LRLanguage } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { shader } from "@codemirror/legacy-modes/mode/clike";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { styleTags, tags, tagHighlighter } from "@lezer/highlight";

export const glslLanguage = StreamLanguage.define(shader);

/**
 * `super` reads as `this` (the grammar tags it an atom). A method's declared name, which the grammar tags like a
 * field's, is marked by `semanticMarks`: a contextual rule added here would rank below the grammar's own.
 */
const EXTRA_TAGS = styleTags({ super: tags.self });

const languages = new Map<boolean, LanguageSupport>();

/**
 * JavaScript or TypeScript with the extra tag. The language keeps lang-javascript's data facet, so its keyword
 * and local-name completions still apply.
 */
export function codeLanguage(typescript: boolean): LanguageSupport {
  let support = languages.get(typescript);
  if (!support) {
    const base = javascript({ typescript });
    support = new LanguageSupport((base.language as LRLanguage).configure({ props: [EXTRA_TAGS] }), base.support);
    languages.set(typescript, support);
  }
  return support;
}

/** The colour of each token kind: a `--code-*` token from the editor theme. */
export const codeHighlight = tagHighlighter([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], class: "text-(--code-keyword)" },
  { tag: [tags.definitionKeyword, tags.modifier, tags.moduleKeyword], class: "text-(--code-modifier)" },
  { tag: tags.self, class: "text-(--code-self) italic" },
  { tag: [tags.bool, tags.null, tags.atom], class: "text-(--code-literal)" },
  { tag: tags.number, class: "text-(--code-number)" },
  { tag: tags.string, class: "text-(--code-string)" },
  // `\n` and the `${` `}` around a template string's interpolation.
  { tag: [tags.escape, tags.special(tags.brace)], class: "text-(--code-escape)" },
  { tag: tags.regexp, class: "text-(--code-regexp)" },
  { tag: tags.comment, class: "text-(--code-comment) italic" },
  { tag: tags.docComment, class: "text-(--code-doc-comment)" },
  { tag: [tags.typeName, tags.className], class: "text-(--code-type)" },
  { tag: [tags.definition(tags.typeName), tags.definition(tags.className)], class: "text-(--code-type) font-semibold" },
  { tag: tags.namespace, class: "text-(--code-namespace)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: "text-(--code-function)" },
  {
    tag: [tags.function(tags.definition(tags.variableName)), tags.function(tags.definition(tags.propertyName))],
    class: "text-(--code-function) font-semibold",
  },
  { tag: tags.propertyName, class: "text-(--code-property)" },
  { tag: [tags.definition(tags.variableName), tags.definition(tags.propertyName)], class: "text-(--code-variable)" },
  { tag: [tags.operator, tags.function(tags.punctuation)], class: "text-(--code-operator)" },
  { tag: [tags.punctuation, tags.derefOperator], class: "text-(--code-punctuation)" },
  { tag: tags.invalid, class: "text-destructive underline decoration-wavy" },
]);

/** Classes of the meanings the grammar has no tag for; `js-body-editor` colours them. */
export const SEMANTIC_CLASS = {
  namespace: "cm-haptic-namespace",
  literal: "cm-haptic-literal",
  docComment: "cm-haptic-doc-comment",
  method: "cm-haptic-method",
  type: "cm-haptic-type",
} as const;

const NAMESPACE = Decoration.mark({ class: SEMANTIC_CLASS.namespace });
const LITERAL = Decoration.mark({ class: SEMANTIC_CLASS.literal });
const DOC_COMMENT = Decoration.mark({ class: SEMANTIC_CLASS.docComment });
const METHOD = Decoration.mark({ class: SEMANTIC_CLASS.method });
const TYPE = Decoration.mark({ class: SEMANTIC_CLASS.type });

/**
 * The semantic marks between `from` and `to`: `Math` (and, with `engineApi`, `Engine` and the namespace in
 * `Engine.<Namespace>`) as namespaces, `undefined` as a literal, a `/** … *\/` comment as a doc comment and a
 * method's name where it is declared as a function definition, and the parent a class `extends` as a type.
 * Only names the grammar reads as variables count, so `this.Engine`, a property key or a string never does.
 */
export function semanticMarks(state: EditorState, from: number, to: number, engineApi: boolean): Range<Decoration>[] {
  const marks: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name === "BlockComment") {
        if (state.sliceDoc(node.from, node.from + 3) === "/**" && node.to - node.from > 4) marks.push(DOC_COMMENT.range(node.from, node.to));
        return false;
      }
      if (node.name === "PropertyDefinition") {
        if (node.node.parent?.name === "MethodDeclaration") marks.push(METHOD.range(node.from, node.to));
        return;
      }
      if (node.name !== "VariableName") return;
      const name = state.sliceDoc(node.from, node.to);
      if (node.node.parent?.name === "ClassDeclaration") marks.push(TYPE.range(node.from, node.to));
      else if (name === "undefined") marks.push(LITERAL.range(node.from, node.to));
      else if (name === "Math") marks.push(NAMESPACE.range(node.from, node.to));
      else if (name === "Engine" && engineApi) {
        marks.push(NAMESPACE.range(node.from, node.to));
        const member = node.node.parent;
        const namespace = member?.name === "MemberExpression" && member.firstChild?.from === node.from ? member.getChild("PropertyName") : null;
        if (namespace) marks.push(NAMESPACE.range(namespace.from, namespace.to));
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
