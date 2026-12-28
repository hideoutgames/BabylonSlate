import {
  pin,
  type NodeDefinition,
  STRING,
  INT,
  FLOAT,
  BOOL,
  arrayOf,
  BOXED_WILDCARD,
  readPinDefault,
} from "@haptic/scripting";

/**
 * Parse Float input grammar: an optional minus, decimal digits with an
 * optional fraction, and an optional exponent. Success and Out both use it,
 * so hex, digit separators, trailing text and overflow fail and return 0.
 */
const DECIMAL_LITERAL = String.raw`/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/`;

export const FORMAT_ARG_PIN_PREFIX = "arg:";
const FORMAT_STRING_DEFAULT = "{input}";

export type FormatToken =
  | { kind: "lit"; text: string }
  | { kind: "arg"; name: string };

export function formatArgPinId(name: string): string {
  return `${FORMAT_ARG_PIN_PREFIX}${encodeURIComponent(name)}`;
}

/** Unique nonempty placeholder names in first-appearance order. */
export function parseFormatPlaceholders(format: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const token of parseFormatTokens(format)) {
    if (token.kind !== "arg") continue;
    if (seen.has(token.name)) continue;
    seen.add(token.name);
    names.push(token.name);
  }
  return names;
}

/**
 * Tokenize a format string. `{{` / `}}` are escaped braces.
 * `{name}` captures nonempty placeholder names (any chars except `}`).
 */
export function parseFormatTokens(format: string): FormatToken[] {
  const tokens: FormatToken[] = [];
  let lit = "";
  let i = 0;
  const pushLit = () => {
    if (!lit) return;
    tokens.push({ kind: "lit", text: lit });
    lit = "";
  };
  while (i < format.length) {
    const ch = format[i]!;
    if (ch === "{" && format[i + 1] === "{") {
      lit += "{";
      i += 2;
      continue;
    }
    if (ch === "}" && format[i + 1] === "}") {
      lit += "}";
      i += 2;
      continue;
    }
    if (ch === "{") {
      const end = format.indexOf("}", i + 1);
      if (end > i + 1) {
        const name = format.slice(i + 1, end);
        if (name.length > 0 && !name.includes("{")) {
          pushLit();
          tokens.push({ kind: "arg", name });
          i = end + 1;
          continue;
        }
      }
    }
    lit += ch;
    i += 1;
  }
  pushLit();
  return tokens;
}

function formatStringOf(properties: Record<string, unknown>): string {
  const authored = readPinDefault(properties, "format");
  if (typeof authored === "string") return authored;
  return FORMAT_STRING_DEFAULT;
}

function isFormatWired(properties: Record<string, unknown>): boolean {
  return properties.formatWired === true;
}

function formatStringCodegen(ctx: {
  input: (pinName: string) => string;
  node: { properties: Record<string, unknown> };
}): Record<string, string> {
  if (isFormatWired(ctx.node.properties)) {
    return { out: `String(${ctx.input("format")})` };
  }
  const format = formatStringOf(ctx.node.properties);
  const tokens = parseFormatTokens(format).filter(
    (token) => token.kind === "arg" || token.text.length > 0,
  );
  if (tokens.length === 0) return { out: '""' };
  const names = parseFormatPlaceholders(format);
  const arg = (name: string) =>
    `ctx.formatValue(${ctx.input(formatArgPinId(name))})`;
  const argTokens = tokens.filter((token) => token.kind === "arg").length;
  if (argTokens === names.length) {
    // Every placeholder appears once: concatenate the formatted values in place.
    const parts = tokens.map((token) =>
      token.kind === "lit" ? JSON.stringify(token.text) : arg(token.name),
    );
    return { out: parts.length === 1 ? parts[0]! : `(${parts.join(" + ")})` };
  }
  // A repeated placeholder is read and formatted once, so `{score}/{score}`
  // prints one value twice.
  const parts = tokens.map((token) =>
    token.kind === "lit" ? JSON.stringify(token.text) : `a${names.indexOf(token.name)}`,
  );
  const params = names.map((_, index) => `a${index}`).join(", ");
  return { out: `((${params}) => ${parts.join(" + ")})(${names.map(arg).join(", ")})` };
}

export const stringNodes: NodeDefinition[] = [
  {
    id: "string.concat",
    title: "Concat",
    category: "string",
    pure: true,
    pins: () => [
      pin("a", "a", "in", STRING),
      pin("b", "b", "in", STRING),
      pin("out", "out", "out", STRING),
    ],
    codegen: (ctx) => ({
      out: `(String(${ctx.input("a")}) + String(${ctx.input("b")}))`,
    }),
  },
  {
    id: "string.length",
    title: "Get String Length",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "in", "in", STRING),
      pin("out", "out", "out", INT),
    ],
    codegen: (ctx) => ({ out: `(String(${ctx.input("in")}).length)` }),
  },
  {
    id: "string.equals",
    searchAliases: ["=","==","===","a == b"],
    title: "Equal String",
    category: "string",
    pure: true,
    pins: () => [
      pin("a", "a", "in", STRING),
      pin("b", "b", "in", STRING),
      pin("out", "out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(String(${ctx.input("a")}) === String(${ctx.input("b")}))`,
    }),
  },
  {
    id: "string.contains",
    title: "Has Substring",
    searchAliases: ["contains"],
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("search", "Search", "in", STRING),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(String(${ctx.input("in")}).includes(String(${ctx.input("search")})))`,
    }),
  },
  {
    id: "string.startsWith",
    title: "Starts With",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("prefix", "Prefix", "in", STRING),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(String(${ctx.input("in")}).startsWith(String(${ctx.input("prefix")})))`,
    }),
  },
  {
    id: "string.endsWith",
    title: "Ends With",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("suffix", "Suffix", "in", STRING),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(String(${ctx.input("in")}).endsWith(String(${ctx.input("suffix")})))`,
    }),
  },
  {
    id: "string.replace",
    title: "Replace",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("search", "Search", "in", STRING),
      pin("replacement", "Replacement", "in", STRING),
      pin("out", "Out", "out", STRING),
    ],
    // An empty Search leaves In unchanged; replaceAll("") would insert the
    // replacement at every character boundary. A replacer function keeps
    // `$&`, `$$` and the like in Replacement literal.
    codegen: (ctx) => ({
      out: `((s, f, r) => f === "" ? s : s.replaceAll(f, () => r))(String(${ctx.input("in")}), String(${ctx.input("search")}), String(${ctx.input("replacement")}))`,
    }),
  },
  {
    id: "string.split",
    title: "Split",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("separator", "Separator", "in", STRING),
      pin("out", "Out", "out", arrayOf(STRING)),
    ],
    // `split("")` would cut a character outside the Basic Multilingual Plane, such as an emoji, in two.
    codegen: (ctx) => ({
      out: `((s, p) => (p === "" ? Array.from(s) : s.split(p)))(String(${ctx.input("in")}), String(${ctx.input("separator")}))`,
    }),
  },
  {
    id: "string.join",
    title: "Join",
    category: "string",
    pure: true,
    pins: () => [
      pin("array", "Array", "in", arrayOf(STRING)),
      pin("separator", "Separator", "in", STRING),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("array")}) ?? []).map(String).join(String(${ctx.input("separator")}))`,
    }),
  },
  {
    id: "string.substring",
    title: "Substring",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("start", "Start", "in", INT),
      pin("end", "End", "in", INT),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({
      // Start and End clamp to the string; End before Start is empty, never swapped.
      out: `((s, a, b) => (b > a ? s.substring(a, b) : ""))(String(${ctx.input("in")}), Math.trunc(${ctx.input("start")}) || 0, Math.trunc(${ctx.input("end")}) || 0)`,
    }),
  },
  {
    id: "string.trim",
    title: "Trim",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({ out: `(String(${ctx.input("in")}).trim())` }),
  },
  {
    id: "string.toLower",
    title: "To Lower",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({ out: `(String(${ctx.input("in")}).toLowerCase())` }),
  },
  {
    id: "string.toUpper",
    title: "To Upper",
    searchAliases: ["uppercase"],
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({ out: `(String(${ctx.input("in")}).toUpperCase())` }),
  },
  {
    id: "string.parseInt",
    title: "Parse Int",
    searchAliases: ["to int", "string to int"],
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", INT),
      pin("success", "Success", "out", BOOL),
    ],
    codegen: (ctx) => {
      const raw = `String(${ctx.input("in")}).trim()`;
      // An Int holds a safe integer: a longer number would change its digits, or become infinity.
      return {
        success: `((s => /^-?\\d+$/.test(s) && Number.isSafeInteger(Number.parseInt(s, 10)))(${raw}))`,
        out: `((s => { const n = Number.parseInt(s, 10); return /^-?\\d+$/.test(s) && Number.isSafeInteger(n) ? n : 0; })(${raw}))`,
      };
    },
  },
  {
    id: "string.parseFloat",
    title: "Parse Float",
    category: "string",
    pure: true,
    pins: () => [
      pin("in", "In", "in", STRING),
      pin("out", "Out", "out", FLOAT),
      pin("success", "Success", "out", BOOL),
    ],
    codegen: (ctx) => {
      const raw = `String(${ctx.input("in")}).trim()`;
      return {
        success: `((s => ${DECIMAL_LITERAL}.test(s) && Number.isFinite(Number(s)))(${raw}))`,
        out: `((s => { const n = Number(s); return ${DECIMAL_LITERAL}.test(s) && Number.isFinite(n) ? n : 0; })(${raw}))`,
      };
    },
  },
  {
    id: "string.format",
    title: "Format String",
    category: "string",
    pure: true,
    pins: (properties) => {
      const pins = [pin("format", "Format", "in", STRING)];
      if (!isFormatWired(properties)) {
        for (const name of parseFormatPlaceholders(formatStringOf(properties))) {
          pins.push(pin(formatArgPinId(name), name, "in", BOXED_WILDCARD));
        }
      }
      pins.push(pin("out", "Out", "out", STRING));
      return pins;
    },
    codegen: (ctx) => formatStringCodegen(ctx),
  },
];
