import { humanizePropertyLabel, type DocumentationNodeGraph } from "@haptic/editor-kit";

/** A pin as its node page names it. */
export type DocsPinSource = { name: string; kind?: string; direction?: string };

/**
 * The name of `pin`'s row in its node page's Inputs or Outputs table: the editor's pin name, with Class and
 * Animation Graph flow pins (`exec`, `then`) listed as In and Out. The docs build checks every row against it, and
 * the editor finds each pin's description with it.
 */
export function docsPinLabel(graph: DocumentationNodeGraph, pin: DocsPinSource): string {
  if (graph !== "script") return pin.name;
  if (pin.kind === "exec" && /^(exec|then)$/.test(pin.name)) return pin.direction === "in" ? "In" : "Out";
  return humanizePropertyLabel(pin.name);
}
