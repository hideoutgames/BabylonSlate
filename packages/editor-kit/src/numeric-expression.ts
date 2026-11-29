function trimFixed(fixed: string): string {
  const [intPart, frac = ""] = fixed.split(".");
  const trimmedFrac = frac.replace(/0+$/, "");
  const formatted = trimmedFrac ? `${intPart}.${trimmedFrac}` : intPart!;
  return formatted === "-0" ? "0" : formatted;
}

/** Below this magnitude a value is arithmetic noise (`sin(pi)` is 1.2e-16), not a small setting. */
const FLOAT_NOISE = 1e-9;

/**
 * Idle Details numerics: round to the requested precision and strip trailing
 * zeros. A nonzero value that would round to 0 keeps that many significant
 * digits instead (`0.001`, not `0`), so the field never hides a small value;
 * float noise below `FLOAT_NOISE` shows as `0`.
 */
export function formatNumericDisplay(value: number, precision = 2): string {
  if (!Number.isFinite(value) || Math.abs(value) < FLOAT_NOISE) return "0";
  const digits = Math.max(0, Math.min(20, precision));
  const rounded = trimFixed(value.toFixed(digits));
  if (rounded !== "0" || value === 0) return rounded;
  const leadingZeros = -Math.floor(Math.log10(Math.abs(value))) - 1;
  return trimFixed(
    value.toFixed(Math.min(20, leadingZeros + Math.max(1, digits))),
  );
}

/** What a field shows for a multi-selection whose values differ; in a numeric expression it stands for each item's own value. */
export const MIXED_VALUES_LABEL = "Mixed Values";

/**
 * The short mixed mark a narrow field shows instead of `Mixed Values` (an em dash, as a mixed Margin side reads); in an
 * expression it stands for each item's own value too.
 */
export const MIXED_VALUES_MARK = "\u2014";

/** `Mixed Values` (any case, spacing optional), `Mixed` or the mixed mark at `index`; the length matched, or 0. */
function mixedTokenLength(source: string, index: number): number {
  const match = /^(?:mixed(?:\s*values)?|\u2014)/i.exec(source.slice(index));
  return match ? match[0].length : 0;
}

type Operator = "+" | "-" | "*" | "/";

type Token =
  | { kind: "number"; value: number }
  | { kind: "op"; value: Operator }
  | { kind: "lparen" }
  | { kind: "rparen" };

/**
 * Evaluate a typed numeric draft. Incomplete text, divide-by-zero, and
 * non-finite results are undefined. A leading `*`, `/`, or `+` applies to
 * `currentValue`; a leading `-` on a number is a negative literal.
 * `Mixed Values` anywhere stands for `currentValue`, so a multi-selection
 * evaluates `Mixed Values+4` against each item's own value.
 */
export function evaluateNumericExpression(
  raw: string,
  currentValue: number,
): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const tokens = tokenize(trimmed, currentValue);
  if (!tokens) return undefined;
  // A leading operator continues from the current value. It enters as a
  // number token, so values printed in exponent form (1e-7) still apply.
  if (
    trimmed.startsWith("*") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("+")
  ) {
    tokens.unshift({ kind: "number", value: currentValue });
  }
  const parser = { tokens, index: 0 };
  const value = parseAdditive(parser);
  if (value === undefined || parser.index !== tokens.length) return undefined;
  return Number.isFinite(value) ? value : undefined;
}

function tokenize(source: string, currentValue: number): Token[] | undefined {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    const mixed = mixedTokenLength(source, i);
    if (mixed) {
      tokens.push({ kind: "number", value: currentValue });
      i += mixed;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      const start = i;
      let sawDigit = false;
      let sawDot = false;
      while (i < source.length) {
        const next = source[i]!;
        if (next >= "0" && next <= "9") {
          sawDigit = true;
          i += 1;
          continue;
        }
        if (next === "." && !sawDot) {
          sawDot = true;
          i += 1;
          continue;
        }
        break;
      }
      if (!sawDigit) return undefined;
      // Exponent form (`1e3`, `1e-7`), which a plain number field accepts.
      if (source[i] === "e" || source[i] === "E") {
        let end = i + 1;
        if (source[end] === "+" || source[end] === "-") end += 1;
        const digits = end;
        while (end < source.length && source[end]! >= "0" && source[end]! <= "9") end += 1;
        if (end === digits) return undefined;
        i = end;
      }
      const value = Number(source.slice(start, i));
      if (!Number.isFinite(value)) return undefined;
      tokens.push({ kind: "number", value });
      continue;
    }
    return undefined;
  }
  return tokens;
}

interface Parser {
  tokens: Token[];
  index: number;
}

function peek(parser: Parser): Token | undefined {
  return parser.tokens[parser.index];
}

function take(parser: Parser): Token | undefined {
  const token = parser.tokens[parser.index];
  if (token) parser.index += 1;
  return token;
}

function parseAdditive(parser: Parser): number | undefined {
  let left = parseMultiplicative(parser);
  if (left === undefined) return undefined;
  while (true) {
    const token = peek(parser);
    if (!token || token.kind !== "op" || (token.value !== "+" && token.value !== "-")) {
      break;
    }
    take(parser);
    const right = parseMultiplicative(parser);
    if (right === undefined) return undefined;
    left = token.value === "+" ? left + right : left - right;
  }
  return left;
}

function parseMultiplicative(parser: Parser): number | undefined {
  let left = parseUnary(parser);
  if (left === undefined) return undefined;
  while (true) {
    const token = peek(parser);
    if (!token || token.kind !== "op" || (token.value !== "*" && token.value !== "/")) {
      break;
    }
    take(parser);
    const right = parseUnary(parser);
    if (right === undefined) return undefined;
    if (token.value === "/") {
      if (right === 0) return undefined;
      left /= right;
    } else {
      left *= right;
    }
  }
  return left;
}

function parseUnary(parser: Parser): number | undefined {
  const token = peek(parser);
  if (token?.kind === "op" && token.value === "-") {
    take(parser);
    const inner = parseUnary(parser);
    return inner === undefined ? undefined : -inner;
  }
  if (token?.kind === "op" && token.value === "+") {
    take(parser);
    return parseUnary(parser);
  }
  return parsePrimary(parser);
}

function parsePrimary(parser: Parser): number | undefined {
  const token = peek(parser);
  if (!token) return undefined;
  if (token.kind === "number") {
    take(parser);
    return token.value;
  }
  if (token.kind === "lparen") {
    take(parser);
    const inner = parseAdditive(parser);
    if (inner === undefined) return undefined;
    const close = take(parser);
    if (close?.kind !== "rparen") return undefined;
    return inner;
  }
  return undefined;
}
