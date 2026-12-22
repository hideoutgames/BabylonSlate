/**
 * Reading a Code asset's source: its TypeScript types stripped line for line, then the stripped
 * module parsed to find its one `export default class … extends …`, the class's methods and its
 * fields with initialisers, and which members are written with TypeScript's `override` (the strip removes the
 * keyword, so it is read from the authored source's tokens, `findCodeMemberModifiers`). Pure: the caller passes Sucrase's transform and acorn's parser
 * (`code-tools.ts` loads both lazily), so nothing here type checks or transpiles beyond the strip.
 */
import { findCodeMemberModifiers, formatMemberName, isCodeIdentifier, type CodeMemberName } from "@haptic/core";

type AcornParse = (input: string, options: Record<string, unknown>) => unknown;
type SucraseTransform = (code: string, options: Record<string, unknown>) => { code: string };

/** A problem in a Code asset's source, at its 1-based line and column. */
export interface CodeSourceDiagnostic {
  code: string;
  message: string;
  line: number;
  column: number;
  /** A warning never stops the class compiling; absent means an error. */
  severity?: "warning";
  /** How many characters from `column` the problem covers, when it names one token (the editor underlines them). */
  length?: number;
}


/** Whether `diagnostics` hold an error (a warning alone lets the class compile). */
export function hasCodeSourceErrors(diagnostics: readonly CodeSourceDiagnostic[]): boolean {
  return diagnostics.some((entry) => entry.severity !== "warning");
}

/** A source range: 0-based offsets into the authored source. */
export interface CodeSourceRange {
  start: number;
  end: number;
}

export interface CodeMethodParam {
  name: string;
  /** The parameter's annotation as written, or empty. */
  annotation: string;
  optional: boolean;
  /** The default's value when it is a literal (`count = 3`), which a Debug Command lists as the argument's default. */
  defaultValue?: unknown;
}

export interface CodeMethod {
  name: string;
  params: CodeMethodParam[];
  /** The return annotation as written, or empty. */
  returnAnnotation: string;
  /** Whether a `return <value>` statement is in its body (outside nested functions). */
  returnsValue: boolean;
  isAsync: boolean;
  isGenerator: boolean;
  /** Its doc comment has the `@sealed` tag: no child class, graph or Code, may override it. */
  sealed?: true;
  /** Written with TypeScript's `private` (which the strip removes): callable as before, but no child may override it. */
  declaredPrivate?: true;
  line: number;
  column: number;
}

/** A `super.<name>(…)` call in a method, at the authored line and column of `name`. */
export interface CodeSuperCall {
  name: string;
  line: number;
  column: number;
}

export interface CodeField {
  name: string;
  /** The variable the field is stored as on the object (Title Case, as graphs and the Inspector show it). */
  variable: string;
  /** The field's annotation as written, or empty. */
  annotation: string;
  /**
   * The initialiser's value when it is a literal (numbers, strings, booleans, null, arrays and objects of them), or a
   * `new Map()` / `new Map([[key, value], …])` of literals (a `Map`).
   */
  literal?: unknown;
  /** The type a `new Map<K, V>(…)` or `new Array<T>(…)` initialiser names (`Map<string, number>`), when it names one. */
  initialiserType?: string;
  /** True when the initialiser is not a literal, so the object takes its value when its instance is made. */
  computed: boolean;
  line: number;
  column: number;
}

/** One value of an Event Dispatcher: its name as written (a tuple element's label) and its type. */
export interface CodeDispatcherValue {
  /** The tuple element's label, or empty for an unlabelled element. */
  label: string;
  annotation: string;
}

/**
 * An Event Dispatcher the class declares: a public instance field `name = new EventDispatcher<[label: Type, …]>()`,
 * the dispatcher a graph Class declares as a member (never a variable).
 */
export interface CodeDispatcher {
  /** The field's name (`died`). */
  name: string;
  /** The dispatcher's name as graphs show it (Title Case: `Died`). */
  dispatcherName: string;
  /** Its values in order, from the type argument as written. */
  values: CodeDispatcherValue[];
  line: number;
  column: number;
}

/** The value Code declares a dispatcher with: `new EventDispatcher<[…]>()`. */
export const CODE_EVENT_DISPATCHER = "EventDispatcher";

/**
 * A Debug Command's console command as its class declares it: `static override debugCommand = { name, description,
 * category }`, string literals read from the source (never run). Each is optional, as on the Event On Command Run node.
 */
export interface CodeDebugCommand {
  name?: string;
  description?: string;
  category?: string;
  /** Where `debugCommand` is written. */
  line: number;
  column: number;
}

/** The keys `debugCommand` takes. */
export const CODE_DEBUG_COMMAND_KEYS: readonly string[] = ["name", "description", "category"];

/** The static a Debug Command declares its console command with. */
export const CODE_DEBUG_COMMAND_STATIC = "debugCommand";

/** A member of the class as written: what kind it is, its modifiers, and where its name is. */
export interface CodeMember {
  /** Its name, `#` included for a private name; computed names are not members here. */
  name: string;
  kind: "constructor" | "method" | "get" | "set" | "field";
  static: boolean;
  /** `#x`, or `_x` by convention. */
  private: boolean;
  /** Whether it is written with TypeScript's `override`, which the strip removes and the editor checks. */
  override: boolean;
  line: number;
  column: number;
}

export interface CodeSourceAnalysis {
  /** The stripped JavaScript, with the authored source's lines; empty when the strip failed. */
  stripped: string;
  /** The default class's name and where it is written in the authored source. */
  className: string;
  classNameRange: CodeSourceRange | null;
  /** The `extends` identifier and where it is written in the authored source. */
  extendsName: string;
  extendsRange: CodeSourceRange | null;
  /** The names after `implements` (TypeScript, which the strip removes), each with where it is written. */
  implementsNames: Array<{ name: string; range: CodeSourceRange }>;
  /** Lines (1-based) of `export default` and of the class's closing brace in the stripped code. */
  exportLine: number;
  classEndLine: number;
  /** Offset of `export default` in the stripped code. */
  exportOffset: number;
  /** Public methods, lifecycle methods included; static, getter, setter and private members excluded. */
  methods: CodeMethod[];
  /** Instance fields with an initialiser and a public name, its Event Dispatchers aside. */
  fields: CodeField[];
  /** Its Event Dispatcher fields (`died = new EventDispatcher<[…]>()`), which are no variables. */
  dispatchers: CodeDispatcher[];
  /** Every `super.<name>(…)` call in the class's methods. */
  superCalls: CodeSuperCall[];
  /** Every member with a written name, constructor and private ones included, in source order. */
  members: CodeMember[];
  /** The class's `static debugCommand`, when it declares one (whatever its base: the compile checks that). */
  debugCommand: CodeDebugCommand | null;
  diagnostics: CodeSourceDiagnostic[];
}

/**
 * Members a Code class may not declare: its base class's own API (`this.self`, `this.owner`,
 * `this.ctx` and the conveniences), which a field or method of the same name would hide.
 */
export const CODE_RESERVED_MEMBERS: readonly string[] = ["self", "owner", "ctx", "deltaSeconds", "log", "print", "destroy", "tickEnabled", "tickInterval"];

type Node = { type: string; start: number; end: number; loc?: { start: { line: number; column: number } } } & Record<string, unknown>;

function emptyAnalysis(stripped: string, diagnostics: CodeSourceDiagnostic[]): CodeSourceAnalysis {
  return {
    stripped, className: "", classNameRange: null, extendsName: "", extendsRange: null, implementsNames: [],
    exportLine: 0, classEndLine: 0, exportOffset: -1, methods: [], fields: [], dispatchers: [], superCalls: [], members: [], debugCommand: null, diagnostics,
  };
}

/** Strips TypeScript types from a whole module, keeping every line where it was. */
export function stripTypeScriptModule(transform: SucraseTransform, source: string):
  { code: string } | { error: CodeSourceDiagnostic } {
  let code: string;
  try {
    code = transform(source, { transforms: ["typescript"], disableESTransforms: true, keepUnusedImports: true }).code;
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc;
    const message = (error instanceof Error ? error.message : String(error)).replace(/ \(\d+:\d+\)$/, "");
    // Sucrase's columns are 1-based already.
    return { error: { code: "code.syntax", message, line: loc?.line ?? 1, column: Math.max(1, loc?.column ?? 1) } };
  }
  if (code.split("\n").length !== source.split("\n").length) {
    return { error: { code: "code.syntax", message: "The TypeScript could not be converted line for line.", line: 1, column: 1 } };
  }
  return { code };
}

/** 0-based offset of the start of each 1-based line. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === "\n") starts.push(index + 1);
  return starts;
}

function at(node: Node): { line: number; column: number } {
  return { line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1 };
}

/**
 * The offset in `source` where `name` is written as a whole word on `line` (1-based), at or after
 * `fromColumn` (0-based), or -1.
 */
function findOnLine(source: string, starts: readonly number[], line: number, name: string, fromColumn = 0): number {
  const lineStart = starts[line - 1] ?? 0;
  const lineEnd = starts[line] ?? source.length;
  const text = source.slice(lineStart, lineEnd);
  const pattern = new RegExp(`(?<![\\p{ID_Continue}$#])${name.replace(/[$]/g, "\\$")}(?![\\p{ID_Continue}$])`, "gu");
  pattern.lastIndex = Math.min(fromColumn, text.length);
  const match = pattern.exec(text);
  return match ? lineStart + match.index : -1;
}

const STRING_OR_COMMENT = /(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/y;

/** `text` without its comments. */
function withoutComments(text: string): string {
  return text.replace(new RegExp(STRING_OR_COMMENT.source, "g"), (found) => found.startsWith("/") ? " " : found);
}

/**
 * The characters of `text` from `from` that are code, each with how many brackets are open around it. Strings, comments
 * and a function type's `=>`, which closes nothing, are left out.
 */
function* codeCharacters(text: string, from = 0): Generator<{ char: string; index: number; depth: number }> {
  const open: string[] = [];
  for (let index = from; index < text.length; index++) {
    STRING_OR_COMMENT.lastIndex = index;
    if (STRING_OR_COMMENT.test(text)) {
      index = STRING_OR_COMMENT.lastIndex - 1;
      continue;
    }
    const char = text[index]!;
    if (char === "=" && text[index + 1] === ">") {
      index++;
      continue;
    }
    if (")]}".includes(char)) {
      // A `<` still open where another bracket closes compared two values.
      while (open.at(-1) === "<") open.pop();
      open.pop();
    } else if (char === ">" && open.at(-1) === "<") open.pop();
    yield { char, index, depth: open.length };
    if ("([{<".includes(char)) open.push(char);
  }
}

/** The text from `open` (an opening bracket) to its matching closer, and the offset after it. */
function balanced(source: string, open: number): { inner: string; end: number } | null {
  for (const { index, depth } of codeCharacters(source, open)) {
    if (index > open && depth === 0) return { inner: source.slice(open + 1, index), end: index + 1 };
  }
  return null;
}

/** The offset of the first of `chars` in `text` that is code outside every bracket, from `from`; `text`'s length without one. */
function topLevelOffset(text: string, chars: string, from = 0): number {
  for (const { char, index, depth } of codeCharacters(text, from)) if (depth === 0 && chars.includes(char)) return index;
  return text.length;
}

/** Splits at commas that are not inside brackets. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let end = 0; end < text.length; start = end + 1) {
    end = topLevelOffset(text, ",", start);
    parts.push(text.slice(start, end));
  }
  return parts.filter((part) => part.trim());
}

/** Reads `name?: Type = default` (modifiers and decorators aside) into its name, annotation and optionality. */
function readParam(text: string): CodeMethodParam | null {
  const match = /^\s*(?:(?:public|private|protected|readonly|override)\s+)*(\.\.\.)?\s*([^\s?:=]+)\s*(\?)?\s*(:)?/.exec(text);
  if (!match || !isCodeIdentifier(match[2]!)) return null;
  const typed = match[0].length;
  const initialiser = topLevelOffset(text, "=", typed);
  return {
    name: match[2]!,
    annotation: match[4] ? text.slice(typed, initialiser).trim() : "",
    optional: Boolean(match[1] || match[3] || initialiser < text.length),
  };
}

/** The authored parameter list and return annotation of a method written at `offset` (its name). */
function authoredSignature(source: string, offset: number, name: string): { params: CodeMethodParam[]; returnAnnotation: string } {
  let index = offset + name.length;
  while (/\s/.test(source[index] ?? "")) index++;
  if (source[index] === "<") {
    const generic = balanced(source, index);
    if (!generic) return { params: [], returnAnnotation: "" };
    index = generic.end;
    while (/\s/.test(source[index] ?? "")) index++;
  }
  if (source[index] !== "(") return { params: [], returnAnnotation: "" };
  const list = balanced(source, index);
  if (!list) return { params: [], returnAnnotation: "" };
  const params = splitTopLevel(withoutComments(list.inner)).map(readParam).filter((param): param is CodeMethodParam => param !== null);
  const rest = source.slice(list.end);
  const returnMatch = /^\s*:\s*([^{]*?)\s*\{/.exec(rest);
  return { params, returnAnnotation: returnMatch ? returnMatch[1]!.trim() : "" };
}

/** The annotation written after a field's name in the authored source, up to its `=` or `;`. */
function authoredFieldAnnotation(source: string, offset: number, name: string): string {
  const rest = source.slice(offset + name.length);
  const colon = /^\s*[?!]?\s*:\s*/.exec(rest);
  if (!colon) return "";
  return withoutComments(rest.slice(colon[0].length, topLevelOffset(rest, "=;}\n", colon[0].length))).trim();
}

/** The type arguments of a `new Map<K, V>(…)` or `new Array<T>(…)` initialiser in the authored source, as `Map<K, V>`. */
function authoredInitialiserType(source: string, offset: number, name: string): string | undefined {
  const rest = source.slice(offset + name.length);
  const match = /^[^=;\n]*=\s*new\s+(Map|Array)\s*(?=<)/.exec(rest);
  if (!match) return undefined;
  const args = balanced(rest, match[0].length);
  return args ? `${match[1]}<${args.inner.trim()}>` : undefined;
}

const NOT_LITERAL = Symbol("not a literal");

/** A field initialiser's literal value (`literalValue`), or a `Map` for `new Map()` and `new Map([[key, value], …])` of literals. */
function fieldLiteral(node: Node | null | undefined): unknown {
  if (node?.type !== "NewExpression" || (node.callee as Node).type !== "Identifier" || (node.callee as Node).name !== "Map") return literalValue(node);
  const args = node.arguments as Node[];
  if (args.length === 0) return new Map();
  const entries = args.length === 1 ? literalValue(args[0]) : NOT_LITERAL;
  if (!Array.isArray(entries) || !entries.every((entry) => Array.isArray(entry) && entry.length === 2)) return NOT_LITERAL;
  return new Map(entries as Array<[unknown, unknown]>);
}

/** The value of a literal initialiser, or `NOT_LITERAL`. */
function literalValue(node: Node | null | undefined): unknown {
  if (!node) return NOT_LITERAL;
  switch (node.type) {
    case "Literal": {
      const value = node.value;
      return value === null || ["number", "string", "boolean"].includes(typeof value) ? value : NOT_LITERAL;
    }
    case "UnaryExpression": {
      if (node.operator !== "-" && node.operator !== "+") return NOT_LITERAL;
      const value = literalValue(node.argument as Node);
      return typeof value === "number" ? (node.operator === "-" ? -value : value) : NOT_LITERAL;
    }
    case "TemplateLiteral": {
      const quasis = node.quasis as Array<{ value: { cooked: string } }>;
      return (node.expressions as unknown[]).length === 0 ? quasis.map((quasi) => quasi.value.cooked).join("") : NOT_LITERAL;
    }
    case "ArrayExpression": {
      const values: unknown[] = [];
      for (const element of node.elements as Array<Node | null>) {
        const value = literalValue(element);
        if (value === NOT_LITERAL) return NOT_LITERAL;
        values.push(value);
      }
      return values;
    }
    case "ObjectExpression": {
      const record: Record<string, unknown> = {};
      for (const property of node.properties as Node[]) {
        if (property.type !== "Property" || property.computed || property.kind !== "init" || property.method) return NOT_LITERAL;
        const key = property.key as Node;
        const name = key.type === "Identifier" ? String(key.name) : key.type === "Literal" ? String(key.value) : null;
        if (name === null) return NOT_LITERAL;
        const value = literalValue(property.value as Node);
        if (value === NOT_LITERAL) return NOT_LITERAL;
        record[name] = value;
      }
      return record;
    }
    default:
      return NOT_LITERAL;
  }
}

/** Whether a `return <value>` appears in `body`, outside nested functions and classes. */
function returnsValue(body: Node | null | undefined): boolean {
  let found = false;
  const visit = (node: unknown): void => {
    if (found || !node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    const current = node as Node;
    if (typeof current.type !== "string") return;
    if (/Function|Class/.test(current.type)) return;
    if (current.type === "ReturnStatement" && current.argument) { found = true; return; }
    for (const [key, value] of Object.entries(current)) {
      if (key === "loc" || key === "start" || key === "end" || key === "type") continue;
      visit(value);
    }
  };
  visit(body?.body);
  return found;
}

/** The `super.<name>(…)` calls in `body`, nested arrow functions included. */
function superCallNodes(body: Node | null | undefined): Node[] {
  const found: Node[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    const current = node as Node;
    if (typeof current.type !== "string") return;
    if (current.type === "CallExpression") {
      const callee = current.callee as Node;
      if (callee.type === "MemberExpression" && (callee.object as Node).type === "Super" && !callee.computed && (callee.property as Node).type === "Identifier") {
        found.push(callee.property as Node);
      }
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "loc" || key === "start" || key === "end" || key === "type") continue;
      visit(value);
    }
  };
  visit(body);
  return found;
}

/** Every `import(…)` and `import.meta` in `program`, in source order. */
function importExpressions(program: Node): Node[] {
  const found: Node[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    const current = node as Node;
    if (typeof current.type !== "string") return;
    if (current.type === "ImportExpression" || (current.type === "MetaProperty" && (current.meta as Node).name === "import")) found.push(current);
    for (const [key, value] of Object.entries(current)) {
      if (key === "loc" || key === "start" || key === "end" || key === "type") continue;
      visit(value);
    }
  };
  visit(program.body);
  return found;
}

/**
 * Whether the doc comment of a member written at `memberStart` has TSDoc's `@sealed`, which seals a method (no child
 * may override it): the last block comment opened with `/**` between the member before it (`gapStart`) and the
 * member, as TypeScript attaches doc comments.
 */
function docCommentHasSealed(comments: ReadonlyArray<{ type: string; value: string; start: number; end: number }>, gapStart: number, memberStart: number): boolean {
  let doc: string | null = null;
  for (const comment of comments) {
    if (comment.start < gapStart || comment.end > memberStart) continue;
    if (comment.type === "Block" && comment.value.startsWith("*")) doc = comment.value;
  }
  return doc !== null && /(?:^|[\s*])@sealed(?![\w$-])/.test(doc);
}

function memberName(key: Node): { name: string; private: boolean } | null {
  if (key.type === "PrivateIdentifier") return { name: `#${String(key.name)}`, private: true };
  if (key.type === "Identifier") return { name: String(key.name), private: String(key.name).startsWith("_") };
  return null;
}

/**
 * Reads a Code asset's source. Its parent is whatever `extends` names (resolved by the compiler against the
 * engine bases and the project's Code classes); `expectedParent` only fills the examples in messages. Every
 * problem is a diagnostic at the authored line and column.
 */
export function analyzeCodeSource(
  source: string,
  options: { transform: SucraseTransform; parse: AcornParse; expectedParent: string },
): CodeSourceAnalysis {
  const strip = stripTypeScriptModule(options.transform, source);
  if ("error" in strip) return emptyAnalysis("", [strip.error]);
  const stripped = strip.code;
  let program: Node;
  // Block comments with their offsets, for the doc comment before each method (`@sealed`).
  const comments: Array<{ type: string; value: string; start: number; end: number }> = [];
  try {
    program = options.parse(stripped, { ecmaVersion: "latest", sourceType: "module", locations: true, onComment: comments }) as Node;
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc;
    const message = (error instanceof Error ? error.message : String(error)).replace(/ \(\d+:\d+\)$/, "");
    return emptyAnalysis(stripped, [{ code: "code.syntax", message, line: loc?.line ?? 1, column: (loc?.column ?? 0) + 1 }]);
  }
  const diagnostics: CodeSourceDiagnostic[] = [];
  const sourceStarts = lineStarts(source);
  // Lines match the authored source; a column moves where a stripped type stood before it on its line,
  // so a named node's column is read from the authored line.
  const authoredAt = (node: Node): { line: number; column: number } => {
    const position = at(node);
    const name = node.type === "Identifier" || node.type === "PrivateIdentifier" ? String(node.name) : "";
    const offset = name ? findOnLine(source, sourceStarts, position.line, node.type === "PrivateIdentifier" ? `#${name}` : name) : -1;
    if (offset >= 0) return { line: position.line, column: offset - sourceStarts[position.line - 1]! + 1 };
    // Any other node: its text, on the authored line at or after its stripped column (the strip only removes text).
    const text = name ? "" : stripped.slice(node.start, node.end).split("\n")[0]!.slice(0, 40);
    const lineStart = sourceStarts[position.line - 1] ?? 0;
    const found = text ? source.slice(lineStart, sourceStarts[position.line] ?? source.length).indexOf(text, position.column - 1) : -1;
    return found >= 0 ? { line: position.line, column: found + 1 } : position;
  };
  const report = (code: string, message: string, node: Node) => diagnostics.push({ code, message, ...authoredAt(node) });
  let declaration: Node | null = null;
  let exportNode: Node | null = null;
  for (const statement of program.body as Node[]) {
    if (statement.type === "ImportDeclaration") {
      report("code.import", "A Code asset cannot import modules: everything it uses is in its own source or reached through this.ctx.", statement);
    } else if (statement.type === "ExportDefaultDeclaration") {
      const inner = statement.declaration as Node;
      if (inner.type !== "ClassDeclaration" && inner.type !== "ClassExpression") {
        report("code.default_export", "The default export must be a class: export default class Name extends Parent { … }.", statement);
      } else if (!declaration) {
        declaration = inner;
        exportNode = statement;
      }
    } else if (statement.type === "ExportNamedDeclaration" || statement.type === "ExportAllDeclaration") {
      report("code.named_export", "Only the default class is exported; remove export from this declaration.", statement);
    }
  }
  // Nor at run time: `import(…)` and `import.meta` anywhere in the source.
  for (const node of importExpressions(program)) {
    report("code.import", node.type === "ImportExpression"
      ? "A Code asset cannot load modules with import(): everything it uses is in its own source or reached through this.ctx."
      : "import.meta does not exist in a Code asset: it is not loaded as a module.", node);
  }
  if (!declaration || !exportNode) {
    if (!diagnostics.some((entry) => entry.code === "code.default_export")) {
      diagnostics.push({ code: "code.no_class", message: "Export one class: export default class Name extends Parent { … }.", line: 1, column: 1 });
    }
    return emptyAnalysis(stripped, diagnostics);
  }
  const strippedStarts = lineStarts(stripped);
  const id = declaration.id as Node | null;
  const className = id ? String(id.name) : "";
  if (!id) report("code.class_name", "Name the default class: export default class Name extends Parent { … }.", declaration);
  const classNameOffset = id ? findOnLine(source, sourceStarts, at(id).line, className) : -1;
  const superClass = declaration.superClass as Node | null;
  let extendsName = "";
  let extendsRange: CodeSourceRange | null = null;
  if (!superClass) {
    report("code.extends_missing", `The class must extend its Parent: export default class ${className || "Name"} extends ${options.expectedParent} { … }.`, declaration);
  } else if (superClass.type !== "Identifier") {
    report("code.extends_expression", `The class must extend its Parent by name: extends ${options.expectedParent}.`, superClass);
  } else {
    extendsName = String(superClass.name);
    const offset = findOnLine(source, sourceStarts, at(superClass).line, extendsName);
    if (offset >= 0) extendsRange = { start: offset, end: offset + extendsName.length };
  }
  const implementsNames = extendsRange ? readImplements(source, extendsRange.end) : [];
  const methods: CodeMethod[] = [];
  const fields: CodeField[] = [];
  const dispatchers: CodeDispatcher[] = [];
  /** The `new EventDispatcher` expressions that are a field's value; any other is an error. */
  const declaredDispatchers = new Set<Node>();
  const superCalls: CodeSuperCall[] = [];
  const members: CodeMember[] = [];
  const memberNames: CodeMemberName[] = [];
  const variables = new Map<string, string>();
  let debugCommand: CodeDebugCommand | null = null;
  const body = (declaration.body as Node).body as Node[];
  /** The method each member index made, so its TypeScript modifiers reach it once they are read. */
  const methodsByMember = new Map<number, CodeMethod>();
  let previousEnd = (declaration.body as Node).start + 1;
  for (const member of body) {
    const gapStart = previousEnd;
    previousEnd = member.end;
    if (member.type !== "MethodDefinition" && member.type !== "PropertyDefinition") continue;
    if (member.computed) continue;
    const key = memberName(member.key as Node);
    if (!key) continue;
    const position = authoredAt(member.key as Node);
    // The strip only removes text, so the authored name is at or after its stripped column.
    const keyAt = at(member.key as Node);
    memberNames.push({ name: key.name, line: keyAt.line, fromColumn: keyAt.column });
    members.push({
      name: key.name,
      kind: member.type === "PropertyDefinition" ? "field" : member.kind as CodeMember["kind"],
      static: member.static === true,
      private: key.private,
      override: false,
      ...position,
    });
    if (!key.private && CODE_RESERVED_MEMBERS.includes(key.name) && member.static !== true) {
      report("code.reserved_member", `${key.name} is part of every Code class (this.${key.name}); give this member another name.`, member.key as Node);
      continue;
    }
    if (member.type === "MethodDefinition") {
      const value = member.value as Node;
      for (const property of superCallNodes(value.body as Node)) superCalls.push({ name: String(property.name), ...authoredAt(property) });
      if (member.kind === "constructor") {
        const params = value.params as Node[];
        const required = params.find((param) => param.type === "Identifier" || param.type === "ObjectPattern" || param.type === "ArrayPattern");
        if (required) report("code.constructor_params", "Haptic creates the class's objects, so its constructor cannot take required parameters. Give them defaults or set them in beginPlay or init.", required);
        continue;
      }
      if (member.static === true || member.kind !== "method" || key.private) continue;
      const offset = findOnLine(source, sourceStarts, position.line, key.name);
      const signature = offset >= 0 ? authoredSignature(source, offset, key.name) : { params: [], returnAnnotation: "" };
      const strippedParams = (value.params as Node[]).map((param): CodeMethodParam => {
        const target = param.type === "AssignmentPattern" ? param.left as Node : param.type === "RestElement" ? param.argument as Node : param;
        const name = target.type === "Identifier" ? String(target.name) : "value";
        const authored = signature.params.find((entry) => entry.name === name);
        const fallback = param.type === "AssignmentPattern" ? literalValue(param.right as Node) : NOT_LITERAL;
        return {
          name, annotation: authored?.annotation ?? "", optional: param.type !== "Identifier" || authored?.optional === true,
          ...(fallback === NOT_LITERAL ? {} : { defaultValue: fallback }),
        };
      });
      const method: CodeMethod = {
        name: key.name,
        params: strippedParams,
        returnAnnotation: signature.returnAnnotation,
        returnsValue: returnsValue(value.body as Node),
        isAsync: value.async === true,
        isGenerator: value.generator === true,
        ...(docCommentHasSealed(comments, gapStart, member.start) ? { sealed: true as const } : {}),
        ...position,
      };
      methods.push(method);
      methodsByMember.set(members.length - 1, method);
      continue;
    }
    if (member.static === true && key.name === CODE_DEBUG_COMMAND_STATIC) {
      debugCommand = readDebugCommand(member, position, (code, message, node) => report(code, message, node));
      continue;
    }
    // An Event Dispatcher: a public instance field whose value is `new EventDispatcher<[…]>()`.
    const value = member.value as Node | null;
    const isDispatcher = value?.type === "NewExpression" && (value.callee as Node).type === "Identifier" && (value.callee as Node).name === CODE_EVENT_DISPATCHER;
    if (isDispatcher) declaredDispatchers.add(value!);
    const fieldOffset = findOnLine(source, sourceStarts, position.line, key.name);
    if (isDispatcher && (member.static === true || key.private)) {
      report("code.dispatcher_field", `${key.name} is ${member.static === true ? "static" : "private"}: an Event Dispatcher is a public field of each object, name = new EventDispatcher<[…]>().`, member.key as Node);
      continue;
    }
    if (!isDispatcher && member.static !== true && !key.private && fieldOffset >= 0 && /^EventDispatcher\b/.test(authoredFieldAnnotation(source, fieldOffset, key.name))) {
      report("code.dispatcher_field", `${key.name} is an EventDispatcher: declare it with its starting value, ${key.name} = new EventDispatcher<[…]>().`, member.key as Node);
      continue;
    }
    if (isDispatcher) {
      const dispatcherName = formatMemberName(key.name);
      const clash = variables.get(dispatcherName);
      if (clash !== undefined) {
        report("code.variable_name", `${key.name} and ${clash} are both shown as ${dispatcherName}; rename one of them.`, member.key as Node);
        continue;
      }
      variables.set(dispatcherName, key.name);
      if ((value!.arguments as Node[]).length > 0) {
        report("code.dispatcher_args", "new EventDispatcher takes no arguments: write its values as the type, new EventDispatcher<[name: Type, …]>().", member.key as Node);
        continue;
      }
      const values = fieldOffset >= 0 ? authoredDispatcherValues(source, fieldOffset, key.name) : { values: [] };
      if ("error" in values) {
        report("code.dispatcher_type", values.error, member.key as Node);
        continue;
      }
      const pinNames = new Map<string, string>();
      let pinClash = false;
      for (const entry of values.values) {
        if (!entry.label) continue;
        const shown = formatMemberName(entry.label);
        const other = pinNames.get(shown);
        if (other !== undefined) {
          report("code.dispatcher_pin", `${key.name}'s values ${other} and ${entry.label} are both shown as ${shown}; rename one of them.`, member.key as Node);
          pinClash = true;
          break;
        }
        pinNames.set(shown, entry.label);
      }
      if (pinClash) continue;
      dispatchers.push({ name: key.name, dispatcherName, values: values.values, ...position });
      continue;
    }
    // A field: a variable only when it is a public instance field with an initialiser.
    if (member.static === true || key.private || !member.value) continue;
    const variable = formatMemberName(key.name);
    const clash = variables.get(variable);
    if (clash !== undefined) {
      report("code.variable_name", `${key.name} and ${clash} are both shown as ${variable}; rename one of them.`, member.key as Node);
      continue;
    }
    variables.set(variable, key.name);
    const offset = findOnLine(source, sourceStarts, position.line, key.name);
    const literal = fieldLiteral(member.value as Node);
    const initialiserType = offset >= 0 ? authoredInitialiserType(source, offset, key.name) : undefined;
    fields.push({
      name: key.name,
      variable,
      annotation: offset >= 0 ? authoredFieldAnnotation(source, offset, key.name) : "",
      ...(literal === NOT_LITERAL ? {} : { literal }),
      ...(initialiserType ? { initialiserType } : {}),
      computed: literal === NOT_LITERAL,
      ...position,
    });
  }
  // `override` is TypeScript, which the strip removed: it is read from the authored source's tokens.
  findCodeMemberModifiers(source, memberNames).forEach((found, index) => {
    if (!found) return;
    const member = members[index]!;
    Object.assign(member, { override: found.modifiers.includes("override"), line: found.line, column: found.column });
    const method = methodsByMember.get(index);
    if (method && found.modifiers.includes("private")) method.declaredPrivate = true;
  });
  // `new EventDispatcher` anywhere but a field's value would make a placeholder no object owns.
  for (const made of newExpressionsOf(program, CODE_EVENT_DISPATCHER)) {
    if (declaredDispatchers.has(made)) continue;
    report("code.dispatcher_new", "An Event Dispatcher is declared as a field of the class, name = new EventDispatcher<[…]>(); it cannot be made here.", made);
  }
  const methodNames = new Map<string, string>();
  for (const method of methods) {
    const label = formatMemberName(method.name);
    const clash = methodNames.get(label);
    if (clash !== undefined) {
      diagnostics.push({ code: "code.function_name", message: `${method.name} and ${clash} are both shown as ${label}; rename one of them.`, line: method.line, column: method.column });
    } else methodNames.set(label, method.name);
    if (method.isGenerator) {
      diagnostics.push({ code: "code.generator", message: `${method.name} is a generator; graphs cannot call generator methods.`, line: method.line, column: method.column });
    }
  }
  const exportOffset = exportNode.start;
  return {
    stripped,
    className,
    classNameRange: classNameOffset >= 0 ? { start: classNameOffset, end: classNameOffset + className.length } : null,
    extendsName,
    extendsRange,
    implementsNames,
    exportLine: at(exportNode).line,
    classEndLine: lineOfOffset(strippedStarts, declaration.end - 1),
    exportOffset,
    methods,
    fields,
    dispatchers,
    superCalls,
    members,
    debugCommand,
    diagnostics,
  };
}

/** Every `new <name>(…)` in `program`. */
function newExpressionsOf(program: Node, name: string): Node[] {
  const found: Node[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    const current = node as Node;
    if (typeof current.type !== "string") return;
    if (current.type === "NewExpression" && (current.callee as Node).type === "Identifier" && (current.callee as Node).name === name) found.push(current);
    for (const [key, value] of Object.entries(current)) {
      if (key === "loc" || key === "start" || key === "end" || key === "type") continue;
      visit(value);
    }
  };
  visit(program);
  return found;
}

/**
 * The values of the dispatcher field `name` written at `offset`, from its `new EventDispatcher<[…]>()` as written (the
 * strip removes the type): none without a type argument; else each tuple element's label and type. A type that is not
 * a tuple written there, an optional element and a rest element are errors.
 */
function authoredDispatcherValues(source: string, offset: number, name: string): { values: CodeDispatcherValue[] } | { error: string } {
  const rest = source.slice(offset + name.length);
  const match = /^[^=;\n]*=\s*new\s+EventDispatcher\s*/.exec(rest);
  if (!match || rest[match[0].length] !== "<") return { values: [] };
  const typeArgument = balanced(rest, match[0].length);
  const written = typeArgument?.inner.trim() ?? "";
  const tuple = written.startsWith("[") ? balanced(written, 0) : null;
  if (!tuple || tuple.end !== written.length) {
    return { error: `Write ${name}'s values as a tuple in the code, new EventDispatcher<[name: Type, …]>(); Haptic cannot read ${written || "its type"}.` };
  }
  const values: CodeDispatcherValue[] = [];
  for (const element of splitTopLevel(tuple.inner).map((part) => part.trim()).filter(Boolean)) {
    const spread = /^\.\.\.\s*([\p{ID_Start}$_][\p{ID_Continue}$]*)?/u.exec(element);
    if (spread) return { error: `${name}'s value ${spread[1] ?? element} is a rest element; an Event Dispatcher has a fixed list of values.` };
    const labelled = /^([\p{ID_Start}$_][\p{ID_Continue}$]*)\s*(\?)?\s*:(?!:)\s*([\s\S]+)$/u.exec(element);
    if (labelled?.[2] || (!labelled && element.endsWith("?"))) {
      return { error: `${name}'s value ${labelled?.[1] ?? element} is optional; every value of an Event Dispatcher is passed.` };
    }
    values.push(labelled ? { label: labelled[1]!, annotation: labelled[3]!.trim() } : { label: "", annotation: element });
  }
  return { values };
}

/**
 * The `implements A, B` clause written from `offset` (after the `extends` name) up to the class body: each name and
 * where it is. A name with type arguments or a dot is kept as written, which no interface matches.
 */
function readImplements(source: string, offset: number): Array<{ name: string; range: CodeSourceRange }> {
  const clause = /^\s*implements\b([^{]*)\{/.exec(source.slice(offset));
  if (!clause) return [];
  const start = offset + clause[0].indexOf(clause[1]!);
  const names: Array<{ name: string; range: CodeSourceRange }> = [];
  for (const match of clause[1]!.matchAll(/[^,\s][^,]*/g)) {
    const name = match[0].trim();
    names.push({ name, range: { start: start + match.index!, end: start + match.index! + name.length } });
  }
  return names;
}

/**
 * `static debugCommand = { … }` read as data: an object literal whose keys are `CODE_DEBUG_COMMAND_KEYS`, each a string
 * literal. Anything else is the error `code.debug_command` at the part that is not, and the command keeps the rest.
 */
function readDebugCommand(
  member: Node,
  position: { line: number; column: number },
  report: (code: string, message: string, node: Node) => void,
): CodeDebugCommand {
  const command: CodeDebugCommand = { ...position };
  const value = member.value as Node | null;
  if (!value || value.type !== "ObjectExpression") {
    report("code.debug_command", `${CODE_DEBUG_COMMAND_STATIC} must be an object literal: { name: "…", description: "…", category: "…" }.`, value ?? member.key as Node);
    return command;
  }
  for (const property of value.properties as Node[]) {
    const key = property.key as Node | undefined;
    const name = property.type === "Property" && !property.computed && key
      ? key.type === "Identifier" ? String(key.name) : key.type === "Literal" ? String(key.value) : null
      : null;
    if (name === null || property.kind !== "init" || property.method) {
      report("code.debug_command", `${CODE_DEBUG_COMMAND_STATIC} holds only name, description and category, each a string.`, property);
      continue;
    }
    if (!CODE_DEBUG_COMMAND_KEYS.includes(name)) {
      report("code.debug_command", `${CODE_DEBUG_COMMAND_STATIC} has no ${name}; it takes name, description and category.`, key!);
      continue;
    }
    const text = literalValue(property.value as Node);
    if (typeof text !== "string") {
      report("code.debug_command", `${CODE_DEBUG_COMMAND_STATIC}.${name} must be a string literal.`, property.value as Node);
      continue;
    }
    command[name as "name" | "description" | "category"] = text;
  }
  return command;
}

function lineOfOffset(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** `source` with the text in `range` replaced. */
export function replaceSourceRange(source: string, range: CodeSourceRange, text: string): string {
  return `${source.slice(0, range.start)}${text}${source.slice(range.end)}`;
}

/** Whether `name` can name a class: a JavaScript identifier that is not a reserved word. */
export function isCodeClassName(name: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(name) && !RESERVED_WORDS.has(name);
}

const RESERVED_WORDS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "enum", "export",
  "extends", "false", "finally", "for", "function", "if", "import", "in", "instanceof", "new", "null", "return", "super",
  "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with", "yield", "let", "static", "implements",
  "interface", "package", "private", "protected", "public", "await", "arguments", "eval", "undefined", "NaN", "Infinity",
]);
