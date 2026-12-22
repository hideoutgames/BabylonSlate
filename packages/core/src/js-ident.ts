/**
 * Names a generated module cannot give a function of its own: the words strict mode reserves, the built-ins its code
 * calls, which a function named `Map` would replace, and `then`, which would make the module's exports a promise.
 */
const TAKEN_NAMES: ReadonlySet<string> = new Set([
  "arguments", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
  "else", "enum", "eval", "export", "extends", "false", "finally", "for", "function", "if", "implements", "import", "in",
  "instanceof", "interface", "let", "new", "null", "package", "private", "protected", "public", "return", "static",
  "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with", "yield",
  "Array", "BigInt", "Boolean", "Date", "Error", "Function", "Infinity", "Intl", "JSON", "Map", "Math", "NaN", "Number",
  "Object", "Promise", "Reflect", "RegExp", "Set", "String", "Symbol", "WeakMap", "WeakSet", "console", "globalThis",
  "isFinite", "isNaN", "parseFloat", "parseInt", "structuredClone", "undefined", "then",
]);

/** `ident`, with a `_` after it when a module cannot declare it. */
export function declarableIdent(ident: string): string {
  return TAKEN_NAMES.has(ident) ? `${ident}_` : ident;
}

/**
 * A JavaScript identifier for a display name: characters outside `[A-Za-z0-9_$]`
 * become `_`, a leading digit gets a `_` prefix, and a name a module cannot declare
 * (`delete`, `Map`) a `_` after it. Runtime keys (custom events, dispatchers,
 * functions) derive from display names this way.
 */
export function jsIdent(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_$]/g, "_");
  return declarableIdent(/^[A-Za-z_$]/.test(cleaned) ? cleaned : `_${cleaned}`);
}
