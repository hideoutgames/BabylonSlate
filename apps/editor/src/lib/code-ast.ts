/** The syntax tree of a Code module as acorn parses it (`CodeTools.parse`), and what its rewriters ask of a node. */
export type AstNode = { type: string; start: number; end: number; loc: { start: { line: number; column: number } } } & Record<string, unknown>;

export function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as { type?: unknown }).type === "string";
}

/** Names a pattern declares (`const { a, b: [c] } = …`). */
export function patternNames(pattern: unknown, into: Set<string>): void {
  if (!isNode(pattern)) return;
  if (pattern.type === "Identifier") into.add(String(pattern.name));
  else if (pattern.type === "ObjectPattern") for (const property of pattern.properties as AstNode[]) patternNames(property.type === "RestElement" ? property.argument : property.value, into);
  else if (pattern.type === "ArrayPattern") for (const element of pattern.elements as unknown[]) patternNames(element, into);
  else if (pattern.type === "RestElement") patternNames(pattern.argument, into);
  else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, into);
}

/** Whether an Identifier at `key` of `parent` reads a binding, rather than naming a property, key or label. */
export function isReference(parent: AstNode | null, key: string): boolean {
  if (!parent) return true;
  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) return false;
  if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") && key === "key" && !parent.computed) {
    // `{ Engine }` is a key and a reference at once.
    return parent.type === "Property" && parent.shorthand === true;
  }
  if ((parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") && key === "label") return false;
  return true;
}
