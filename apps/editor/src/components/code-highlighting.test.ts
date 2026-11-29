import { describe, expect, it } from "vitest";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { highlightTree, tags, type Tag } from "@lezer/highlight";
import { codeHighlight, codeLanguage, SEMANTIC_CLASS, semanticMarks } from "./code-highlighting";

/** Every token kind the Code editor colours, with the theme token it takes. */
const COLOURED: [string, Tag, string][] = [
  ["control keyword", tags.controlKeyword, "--code-keyword"],
  ["operator keyword", tags.operatorKeyword, "--code-keyword"],
  ["keyword", tags.keyword, "--code-keyword"],
  ["declaration keyword", tags.definitionKeyword, "--code-modifier"],
  ["modifier", tags.modifier, "--code-modifier"],
  ["module keyword", tags.moduleKeyword, "--code-modifier"],
  ["this", tags.self, "--code-self"],
  ["boolean", tags.bool, "--code-literal"],
  ["null", tags.null, "--code-literal"],
  ["number", tags.number, "--code-number"],
  ["string", tags.string, "--code-string"],
  ["template string", tags.special(tags.string), "--code-string"],
  ["escape", tags.escape, "--code-escape"],
  ["interpolation brace", tags.special(tags.brace), "--code-escape"],
  ["regular expression", tags.regexp, "--code-regexp"],
  ["line comment", tags.lineComment, "--code-comment"],
  ["block comment", tags.blockComment, "--code-comment"],
  ["doc comment", tags.docComment, "--code-doc-comment"],
  ["type name", tags.typeName, "--code-type"],
  ["type definition", tags.definition(tags.typeName), "--code-type"],
  ["class name", tags.className, "--code-type"],
  ["class definition", tags.definition(tags.className), "--code-type"],
  ["namespace", tags.namespace, "--code-namespace"],
  ["function call", tags.function(tags.variableName), "--code-function"],
  ["method call", tags.function(tags.propertyName), "--code-function"],
  ["function definition", tags.function(tags.definition(tags.variableName)), "--code-function"],
  ["method definition", tags.function(tags.definition(tags.propertyName)), "--code-function"],
  ["property", tags.propertyName, "--code-property"],
  ["private property", tags.special(tags.propertyName), "--code-property"],
  ["field definition", tags.definition(tags.propertyName), "--code-variable"],
  ["variable definition", tags.definition(tags.variableName), "--code-variable"],
  ["arithmetic operator", tags.arithmeticOperator, "--code-operator"],
  ["comparison operator", tags.compareOperator, "--code-operator"],
  ["assignment", tags.definitionOperator, "--code-operator"],
  ["arrow", tags.function(tags.punctuation), "--code-operator"],
  ["dot", tags.derefOperator, "--code-punctuation"],
  ["paren", tags.paren, "--code-punctuation"],
  ["brace", tags.brace, "--code-punctuation"],
  ["bracket", tags.squareBracket, "--code-punctuation"],
  ["separator", tags.separator, "--code-punctuation"],
  ["invalid", tags.invalid, "text-destructive"],
];

/** The class each token of `source` gets, by its text. */
function classesOf(source: string): Map<string, string> {
  const classes = new Map<string, string>();
  highlightTree(codeLanguage(true).language.parser.parse(source), codeHighlight, (from, to, className) => {
    classes.set(source.slice(from, to), className);
  });
  return classes;
}

function marked(source: string, engineApi = true): { text: string; className: string }[] {
  const state = EditorState.create({ doc: source, extensions: [codeLanguage(true)] });
  ensureSyntaxTree(state, state.doc.length, 5_000);
  return semanticMarks(state, 0, state.doc.length, engineApi).map((range) => ({
    text: source.slice(range.from, range.to),
    className: String(range.value.spec.class),
  }));
}

describe("Code editor highlighting", () => {
  it.each(COLOURED)("colours %s", (_name, tag, token) => {
    expect(codeHighlight.style([tag])).toContain(token);
  });

  it("colours declared names, modifiers and super as their kinds", () => {
    const classes = classesOf("class Door extends Actor {\n  override speed = 1;\n  open() { super.open(); }\n}\nfunction shut() {}\n");
    expect(classes.get("speed")).toBe("text-(--code-variable)");
    expect(classes.get("shut")).toBe("text-(--code-function) font-semibold");
    expect(classes.get("Door")).toBe("text-(--code-type) font-semibold");
    expect(classes.get("override")).toBe("text-(--code-modifier)");
    expect(classes.get("super")).toBe("text-(--code-self) italic");
  });

  it("marks Engine, its namespaces and Math as namespaces, nothing else named Engine, and declared methods", () => {
    const source = [
      "const a = Engine.Transform.getActorLocation();",
      "const b = Math.max(1, 2);",
      "const c = this.Engine;",
      'const d = "Engine";',
      "const e = { Engine: 1 };",
      "const f = undefined;",
      "/** Docs. */",
      "/* Plain. */",
      "class Door extends Actor { open() {} shut = 1; }",
    ].join("\n");
    expect(marked(source)).toEqual([
      { text: "Engine", className: SEMANTIC_CLASS.namespace },
      { text: "Transform", className: SEMANTIC_CLASS.namespace },
      { text: "Math", className: SEMANTIC_CLASS.namespace },
      { text: "undefined", className: SEMANTIC_CLASS.literal },
      { text: "/** Docs. */", className: SEMANTIC_CLASS.docComment },
      { text: "Actor", className: SEMANTIC_CLASS.type },
      { text: "open", className: SEMANTIC_CLASS.method },
    ]);
  });

  it("leaves Engine plain where the source has no engine API (an Execute Script body)", () => {
    expect(marked("Engine.Transform; Math.PI;", false).map((mark) => mark.text)).toEqual(["Math"]);
  });
});
