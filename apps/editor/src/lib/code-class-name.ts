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

/** The class New Asset declares in a Code asset of the class id `classId`: `2D_Door` starts with a digit, so `_2D_Door`. */
export function codeClassNameOfId(classId: string): string {
  return isCodeClassName(classId) ? classId : `_${classId}`;
}
