/**
 * Finds calls of a dotted function (`Engine.Assets.loadAsset`) in TypeScript or JavaScript source
 * text, with the type argument written at each (`<Texture>`) and which arguments are string
 * literals. A small tokenizer, not a parser: strings, template literals (and their `${…}`),
 * comments and regular expression literals are read as such, so text inside them never matches.
 * Pure and dependency-free, so the asset dependency scan (packages/assets) and the editor's
 * compile read Code sources alike.
 */

type Token = {
  type: "name" | "string" | "template" | "number" | "regex" | "punct";
  value: string;
  start: number;
  end: number;
  line: number;
  column: number;
};

/** Words after which a `/` starts a regular expression rather than a division. */
const REGEX_AFTER_WORD = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await",
]);

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" };

/** A JavaScript identifier, letters of every script included; a reserved word reads as one too. */
const IDENTIFIER = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;

/** The identifier `source` holds at `index`, or null. */
function identifierAt(source: string, index: number): string | null {
  IDENTIFIER.lastIndex = index;
  return IDENTIFIER.exec(source)?.[0] ?? null;
}

/** Whether `text` is one JavaScript identifier (`Größe`); reserved words count. */
export function isCodeIdentifier(text: string): boolean {
  return identifierAt(text, 0) === text;
}

/** Whether the token at `index` ends a value, so that a `/` after it divides; `}` counts as one. */
function endsValue(tokens: readonly Token[], index: number): boolean {
  const token = tokens[index];
  if (!token) return false;
  if (token.type === "punct") return ")]}".includes(token.value);
  if (token.type !== "name" || !REGEX_AFTER_WORD.has(token.value)) return true;
  const before = tokens[index - 1];
  return before?.type === "punct" && before.value === ".";
}

/** Whether a `/` after `tokens` starts a regular expression rather than a division. */
function startsRegex(tokens: readonly Token[]): boolean {
  const last = tokens.length - 1;
  const previous = tokens[last];
  const before = tokens[last - 1];
  if (previous?.type === "punct" && before) {
    // `x++ / 2`: a doubled sign is part of the value it steps.
    if ((previous.value === "+" || previous.value === "-") && before.type === "punct" && before.value === previous.value) return before.end !== previous.start;
    // `x! / 2`: a `!` after a value on its line is TypeScript's non-null assertion; any other negates what follows.
    if (previous.value === "!") return before.line !== previous.line || !endsValue(tokens, last - 1);
  }
  return !endsValue(tokens, last);
}

/** The tokens of `source`; a string or regular expression left open ends at its line's end, a comment at the text's. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  let lineStart = 0;
  // Open `${` substitutions of template literals, each with its own brace depth.
  const templates: number[] = [];
  const push = (type: Token["type"], value: string, start: number, startLine: number, startColumn: number) =>
    tokens.push({ type, value, start, end: index, line: startLine, column: startColumn });
  const newline = (at: number) => {
    line++;
    lineStart = at + 1;
  };
  /** Passes the backslash at `index` and what it escapes, a line break (a continued line) included. */
  const skipEscape = () => {
    index += source.startsWith("\r\n", index + 1) ? 3 : 2;
    if (source[index - 1] === "\n") newline(index - 1);
  };
  /** Reads template text from `index` up to its closing backtick or a `${`; true when a substitution opens. */
  const templateText = (): boolean => {
    while (index < source.length) {
      const char = source[index]!;
      if (char === "\\") { skipEscape(); continue; }
      if (char === "\n") newline(index);
      if (char === "`") { index++; return false; }
      if (char === "$" && source[index + 1] === "{") { index += 2; return true; }
      index++;
    }
    return false;
  };
  while (index < source.length) {
    const char = source[index]!;
    const start = index;
    const startLine = line;
    const startColumn = index - lineStart + 1;
    if (char === "\n") { newline(index); index++; continue; }
    if (/\s/.test(char)) { index++; continue; }
    if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") index++;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        if (source[index] === "\n") newline(index);
        index++;
      }
      index += 2;
      continue;
    }
    if (char === "\"" || char === "'") {
      let value = "";
      index++;
      while (index < source.length && source[index] !== char && source[index] !== "\n") {
        if (source[index] === "\\") {
          const next = source[index + 1] ?? "";
          if (next === "u" && /^[0-9a-fA-F]{4}$/.test(source.slice(index + 2, index + 6))) {
            value += String.fromCharCode(parseInt(source.slice(index + 2, index + 6), 16));
            index += 6;
            continue;
          }
          if (next !== "\n" && next !== "\r") value += ESCAPES[next] ?? next;
          skipEscape();
          continue;
        }
        value += source[index];
        index++;
      }
      if (source[index] === char) index++;
      push("string", value, start, startLine, startColumn);
      continue;
    }
    if (char === "`") {
      index++;
      const textStart = index;
      if (templateText()) {
        templates.push(0);
        push("template", "", start, startLine, startColumn);
      } else {
        // A template without substitutions is a plain string.
        push("string", source.slice(textStart, index - 1), start, startLine, startColumn);
      }
      continue;
    }
    if (char === "{" || char === "}") {
      if (templates.length > 0) {
        if (char === "{") templates[templates.length - 1]!++;
        else if (templates[templates.length - 1] === 0) {
          // The substitution ends; the template's text goes on.
          index++;
          templates.pop();
          if (templateText()) templates.push(0);
          continue;
        } else templates[templates.length - 1]!--;
      }
      index++;
      push("punct", char, start, startLine, startColumn);
      continue;
    }
    const name = identifierAt(source, index);
    if (name) {
      index += name.length;
      push("name", name, start, startLine, startColumn);
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[index + 1] ?? ""))) {
      while (index < source.length && /[\w.]/.test(source[index]!)) index++;
      push("number", source.slice(start, index), start, startLine, startColumn);
      continue;
    }
    if (char === "/" && startsRegex(tokens)) {
      index++;
      let inClass = false;
      while (index < source.length && source[index] !== "\n") {
        const current = source[index]!;
        if (current === "\\") { skipEscape(); continue; }
        if (current === "[") inClass = true;
        else if (current === "]") inClass = false;
        else if (current === "/" && !inClass) break;
        index++;
      }
      if (source[index] === "/") index++;
      while (index < source.length && /[a-z]/.test(source[index]!)) index++;
      push("regex", source.slice(start, index), start, startLine, startColumn);
      continue;
    }
    index++;
    push("punct", char, start, startLine, startColumn);
  }
  return tokens;
}

/** One argument of a found call: its text range, and its value when it is a single string literal. */
export interface CodeCallArgument {
  start: number;
  end: number;
  /** The string the argument is when it is one string literal (or a template literal with no substitution). */
  literal?: string;
}

/** A call of the dotted function, where it is written. */
export interface CodeCall {
  /** 1-based line and column of the callee's first name. */
  line: number;
  column: number;
  /** The type argument as written (`Texture`), when the call has one. */
  typeArgument?: string;
  arguments: CodeCallArgument[];
  /** Offset of the call's opening and closing parentheses. */
  open: number;
  close: number;
  /** A comma follows the last argument (`call(\n  a,\n)`). */
  trailingComma?: boolean;
}

/**
 * Every call of `callee` (`"Engine.Assets.loadAsset"`) in `source`. A callee written as a member of
 * something else (`x.Engine.Assets.loadAsset`) is not one.
 */
export function findCodeCalls(source: string, callee: string): CodeCall[] {
  const names = callee.split(".");
  const tokens = tokenize(source);
  const calls: CodeCall[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const first = tokens[index]!;
    if (first.type !== "name" || first.value !== names[0]) continue;
    const before = tokens[index - 1];
    if (before?.type === "punct" && before.value === "." ) continue;
    let at = index;
    let matched = true;
    for (let part = 1; part < names.length; part++) {
      const dot = tokens[at + 1];
      const name = tokens[at + 2];
      if (dot?.type !== "punct" || dot.value !== "." || name?.type !== "name" || name.value !== names[part]) { matched = false; break; }
      at += 2;
    }
    if (!matched) continue;
    at++;
    let typeArgument: string | undefined;
    if (tokens[at]?.type === "punct" && tokens[at]!.value === "<") {
      let depth = 0;
      const typeStart = tokens[at]!.end;
      let typeEnd = typeStart;
      for (; at < tokens.length; at++) {
        const token = tokens[at]!;
        if (token.type === "punct" && token.value === "<") depth++;
        else if (token.type === "punct" && token.value === ">") {
          depth--;
          if (depth === 0) { typeEnd = token.start; at++; break; }
        }
      }
      typeArgument = source.slice(typeStart, typeEnd).trim();
    }
    const open = tokens[at];
    if (open?.type !== "punct" || open.value !== "(") continue;
    const args: CodeCallArgument[] = [];
    let depth = 0;
    let argTokens: Token[] = [];
    let close = -1;
    const finish = () => {
      if (argTokens.length === 0) return;
      const only = argTokens.length === 1 && argTokens[0]!.type === "string" ? argTokens[0]! : undefined;
      args.push({ start: argTokens[0]!.start, end: argTokens[argTokens.length - 1]!.end, ...(only ? { literal: only.value } : {}) });
      argTokens = [];
    };
    for (at++; at < tokens.length; at++) {
      const token = tokens[at]!;
      if (token.type === "punct" && "([{".includes(token.value)) depth++;
      if (token.type === "punct" && ")]}".includes(token.value)) {
        if (depth === 0) { close = token.start; break; }
        depth--;
      }
      if (depth === 0 && token.type === "punct" && token.value === ",") { finish(); continue; }
      argTokens.push(token);
    }
    const trailingComma = args.length > 0 && argTokens.length === 0;
    finish();
    if (close < 0) continue;
    calls.push({
      line: first.line, column: first.column, ...(typeArgument !== undefined ? { typeArgument } : {}), arguments: args, open: open.start, close,
      ...(trailingComma ? { trailingComma } : {}),
    });
  }
  return calls;
}

/**
 * Every name `source` writes outside strings, comments and regular expressions that is neither a member of something
 * (`x.name`) nor a class it declares (`class name`): the names a Code class may read as values, such as a project
 * class's name (`spawnActor(Minion)`).
 */
export function findCodeNames(source: string): Set<string> {
  const names = new Set<string>();
  const declared = new Set<string>();
  const tokens = tokenize(source);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type !== "name") continue;
    const before = tokens[index - 1];
    if (before?.type === "name" && before.value === "class") declared.add(token.value);
    else if (!(before?.type === "punct" && before.value === ".")) names.add(token.value);
  }
  for (const name of declared) names.delete(name);
  return names;
}

/** The words TypeScript and JavaScript allow before a class member's name. */
const MEMBER_MODIFIERS = new Set(["public", "protected", "private", "readonly", "declare", "abstract", "override", "static", "async", "get", "set", "accessor"]);

/** The words that declare the value named after them. */
const VALUE_DECLARING_WORDS = new Set(["class", "const", "let", "var", "function", "enum", "namespace", "import"]);

/**
 * Where `tokens` write `name` as a name of its own, in types too: never a member (`x.Flower`, `{ Flower: 1 }`, an enum's
 * member, `#Flower`), a label, a string, a comment or a template's text. `shorthand`: the name is also a key
 * (`{ Flower }`). `declared`: the source declares a value of that name, or imports or exports it, so the name is its own.
 */
function findOwnNames(tokens: readonly Token[], name: string): { uses: Array<{ token: Token; shorthand: boolean }>; declared: boolean } {
  const isPunct = (index: number, values: string) => tokens[index]?.type === "punct" && values.includes(tokens[index]!.value);
  const isWord = (index: number, words: ReadonlySet<string> | string) => {
    const token = tokens[index];
    return token?.type === "name" && (typeof words === "string" ? token.value === words : words.has(token.value));
  };
  const uses: Array<{ token: Token; shorthand: boolean }> = [];
  let declared = false;
  // Each open bracket; a brace that lists an import's or export's names or an enum's members says so.
  const brackets: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (isPunct(index, "([")) brackets.push(token.value);
    else if (isPunct(index, "{")) {
      const names = isWord(index - 1, "import") || isWord(index - 1, "export") || (isWord(index - 1, "type") && isWord(index - 2, "import"));
      brackets.push(names ? "names" : isWord(index - 2, "enum") ? "enum" : "{");
    } else if (isPunct(index, ")]}")) brackets.pop();
    if (token.type !== "name" || token.value !== name) continue;
    // A member (`x.Flower`, `#Flower`), not a spread (`...Flower`).
    if ((isPunct(index - 1, ".") && !isPunct(index - 2, ".")) || isPunct(index - 1, "#")) continue;
    const inside = brackets.at(-1);
    if (inside === "names" || isWord(index - 1, VALUE_DECLARING_WORDS) || (isWord(index - 1, "as") && isPunct(index - 2, "*"))) {
      declared = true;
      continue;
    }
    if (inside === "enum" && isPunct(index - 1, "{,")) continue;
    // A label where a statement jumps to it (`break Flower`) and where one starts (`Flower: for (…)`).
    if ((isWord(index - 1, "break") || isWord(index - 1, "continue")) && tokens[index - 1]!.line === token.line) continue;
    if (inside === undefined && (index === 0 || isPunct(index - 1, "};")) && isPunct(index + 1, ":")) continue;
    const inBraces = inside === "{";
    const startsMember = inBraces && (isPunct(index - 1, "{};,") || isWord(index - 1, MEMBER_MODIFIERS) ||
      (tokens[index - 1]!.line < token.line && endsValue(tokens, index - 1)));
    if (startsMember && (isPunct(index + 1, ":=(") || (isPunct(index + 1, "?!") && isPunct(index + 2, ":")))) continue;
    uses.push({ token, shorthand: inBraces && isPunct(index - 1, "{,") && isPunct(index + 1, ",}") });
  }
  return { uses, declared };
}

/**
 * Whether `source` writes `name` as a name of its own that it does not declare: what names a graph Class of that class
 * id (`renameCodeClassName`). A parameter or a destructured variable of that name still counts.
 */
export function namesCodeClass(source: string, name: string): boolean {
  if (!source.includes(name) || !isCodeIdentifier(name)) return false;
  const { uses, declared } = findOwnNames(tokenize(source), name);
  return uses.length > 0 && !declared;
}

/**
 * `source` with the class name `from` written as `to` wherever it is a name of its own, in types too
 * (`findOwnNames`); `{ Flower }` keeps its key. Unchanged when the source declares, imports or exports `from`, which is
 * then its own, and when it already writes `to` as a name of its own, which the renamed name would mean instead:
 * `namesCodeClass(result, from)` then still holds, for the caller to report.
 */
export function renameCodeClassName(source: string, from: string, to: string): string {
  if (!source.includes(from) || !isCodeIdentifier(from) || !isCodeIdentifier(to)) return source;
  const tokens = tokenize(source);
  const { uses, declared } = findOwnNames(tokens, from);
  if (declared || uses.length === 0) return source;
  const taken = findOwnNames(tokens, to);
  if (taken.declared || taken.uses.length > 0) return source;
  let result = "";
  let copied = 0;
  for (const { token, shorthand } of uses) {
    result += `${source.slice(copied, token.start)}${shorthand ? `${from}: ` : ""}${to}`;
    copied = token.end;
  }
  return result + source.slice(copied);
}

/** The indexes of `tokens` that are names, by their 1-based line. */
function nameTokensByLine(tokens: readonly Token[]): ReadonlyMap<number, readonly number[]> {
  const byLine = new Map<number, number[]>();
  tokens.forEach((token, index) => {
    if (token.type !== "name") return;
    const list = byLine.get(token.line) ?? [];
    list.push(index);
    byLine.set(token.line, list);
  });
  return byLine;
}

/**
 * Finds where `source` writes a name as code, so comments, strings and template text never count: the offset of `name`
 * (a private one with its `#`) on the 1-based `line`, at or after the 1-based `fromColumn`, or -1.
 */
export function codeNameFinder(source: string): (name: string, line: number, fromColumn: number) => number {
  const tokens = tokenize(source);
  const byLine = nameTokensByLine(tokens);
  return (name, line, fromColumn) => {
    const isPrivate = name.startsWith("#");
    for (const index of byLine.get(line) ?? []) {
      const token = tokens[index]!;
      const before = tokens[index - 1];
      if (token.value !== (isPrivate ? name.slice(1) : name) || token.column < fromColumn) continue;
      if ((before?.type === "punct" && before.value === "#") === isPrivate) return isPrivate ? before!.start : token.start;
    }
    return -1;
  };
}

/** A class member's name as the caller found it: its 1-based line, and a 1-based column it is written at or after. */
export interface CodeMemberName {
  name: string;
  line: number;
  fromColumn: number;
}

/** The modifiers written before a member's name, and where the name is; null when the name is not found there. */
export interface CodeMemberModifiers {
  modifiers: string[];
  line: number;
  column: number;
}

/**
 * The modifier words written before each member name of `members` (`override`, `static`, `async`…), read from the
 * tokens of the authored `source`, so comments, strings and template text never count. A modifier must be on the
 * line of the token after it, as TypeScript reads it (`override` then a line break is a field named `override`);
 * the generator `*` is passed over. Names are matched as name tokens, so a private `#name` is not found.
 */
export function findCodeMemberModifiers(source: string, members: readonly CodeMemberName[]): Array<CodeMemberModifiers | null> {
  const tokens = tokenize(source);
  const byLine = nameTokensByLine(tokens);
  return members.map((member) => {
    const index = (byLine.get(member.line) ?? []).find((at) => tokens[at]!.value === member.name && tokens[at]!.column >= member.fromColumn
      && !(tokens[at - 1]?.type === "punct" && tokens[at - 1]!.value === "#"));
    if (index === undefined) return null;
    const modifiers: string[] = [];
    let next = tokens[index]!;
    for (let at = index - 1; at >= 0; at--) {
      const token = tokens[at]!;
      if (token.type === "punct" && token.value === "*") { next = token; continue; }
      if (token.type !== "name" || !MEMBER_MODIFIERS.has(token.value) || token.line !== next.line) break;
      modifiers.push(token.value);
      next = token;
    }
    return { modifiers, line: tokens[index]!.line, column: tokens[index]!.column };
  });
}
