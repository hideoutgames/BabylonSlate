import { describe, expect, it } from "vitest";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { highlightTree, tags, type Tag } from "@lezer/highlight";
import { codeHighlight, codeLanguage, SEMANTIC_CLASS, semanticMarks } from "./code-highlighting";

/** Every token kind the Code editor colours, with the theme token it takes, as Rider Dark and Rider Light group them. */
const COLOURED: [string, Tag, string][] = [
  ["control keyword", tags.controlKeyword, "--code-keyword"],
  ["operator keyword", tags.operatorKeyword, "--code-keyword"],
  ["keyword", tags.keyword, "--code-keyword"],
  ["declaration keyword", tags.definitionKeyword, "--code-keyword"],
  ["modifier", tags.modifier, "--code-keyword"],
  ["module keyword", tags.moduleKeyword, "--code-keyword"],
  ["this", tags.self, "--code-keyword"],
  ["super", tags.atom, "--code-keyword"],
  ["boolean", tags.bool, "--code-keyword"],
  ["null", tags.null, "--code-keyword"],
  ["number", tags.number, "--code-number"],
  ["string", tags.string, "--code-string"],
  ["template string", tags.special(tags.string), "--code-string"],
  ["escape", tags.escape, "--code-escape"],
  ["interpolation brace", tags.special(tags.brace), "--code-escape"],
  ["regular expression", tags.regexp, "--code-escape"],
  ["line comment", tags.lineComment, "--code-comment"],
  ["block comment", tags.blockComment, "--code-comment"],
  ["doc comment", tags.docComment, "--code-comment"],
  ["type name", tags.typeName, "--code-type"],
  ["type definition", tags.definition(tags.typeName), "--code-type"],
  ["class name", tags.className, "--code-type"],
  ["class definition", tags.definition(tags.className), "--code-type"],
  ["namespace", tags.namespace, "--code-type"],
  ["function call", tags.function(tags.variableName), "--code-function"],
  ["method call", tags.function(tags.propertyName), "--code-function"],
  ["function definition", tags.function(tags.definition(tags.variableName)), "--code-function"],
  ["property", tags.propertyName, "--code-property"],
  ["private property", tags.special(tags.propertyName), "--code-property"],
  ["field definition", tags.definition(tags.propertyName), "--code-property"],
  ["invalid", tags.invalid, "text-destructive"],
];

/** Kinds Rider leaves in the text colour: a class here would paint them. */
const TEXT: [string, Tag][] = [
  ["variable", tags.variableName],
  ["variable definition", tags.definition(tags.variableName)],
  ["arithmetic operator", tags.arithmeticOperator],
  ["assignment", tags.definitionOperator],
  ["arrow", tags.function(tags.punctuation)],
  ["dot", tags.derefOperator],
  ["paren", tags.paren],
  ["brace", tags.brace],
  ["separator", tags.separator],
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

  it.each(TEXT)("leaves %s in the text colour", (_name, tag) => {
    expect(codeHighlight.style([tag])).toBeNull();
  });

  it("colours declarations and keywords plainly, with nothing bold or italic", () => {
    const classes = classesOf("/** Doc. */\nclass Door extends Actor {\n  override speed = 1;\n  open() { super.open(); }\n}\nfunction shut() { return this; }\n");
    expect(classes.get("/** Doc. */")).toBe("text-(--code-comment)");
    expect(classes.get("speed")).toBe("text-(--code-property)");
    expect(classes.get("shut")).toBe("text-(--code-function)");
    expect(classes.get("Door")).toBe("text-(--code-type)");
    expect(classes.get("override")).toBe("text-(--code-keyword)");
    expect(classes.get("super")).toBe("text-(--code-keyword)");
    expect(classes.get("this")).toBe("text-(--code-keyword)");
    expect([...classes.values()].filter((className) => /italic|font-/.test(className))).toEqual([]);
  });

  it("marks Engine, its namespaces, Math and a class's parent as types, undefined as a keyword and declared methods as functions", () => {
    const source = [
      "const a = Engine.Transform.getActorLocation();",
      "const b = Math.max(1, 2);",
      "const c = this.Engine;",
      'const d = "Engine";',
      "const e = { Engine: 1 };",
      "const f = undefined;",
      "class Door extends Actor { open() {} shut = 1; }",
    ].join("\n");
    expect(marked(source)).toEqual([
      { text: "Engine", className: SEMANTIC_CLASS.type },
      { text: "Transform", className: SEMANTIC_CLASS.type },
      { text: "Math", className: SEMANTIC_CLASS.type },
      { text: "undefined", className: SEMANTIC_CLASS.keyword },
      { text: "Actor", className: SEMANTIC_CLASS.type },
      { text: "open", className: SEMANTIC_CLASS.function },
    ]);
  });

  it("leaves Engine plain where the source has no engine API (an Execute Script body)", () => {
    expect(marked("Engine.Transform; Math.PI;", false).map((mark) => mark.text)).toEqual(["Math"]);
  });
});
