const REFERENCES = ["for", "aria-labelledby", "aria-describedby", "aria-controls"] as const;

/**
 * The labels and ARIA references inside `root` that the page resolves to an element outside it: with a component
 * mounted twice, as in two open tabs, those of the second copy that name or press the first's control.
 */
export function strayReferences(root: Element): string[] {
  return REFERENCES.flatMap((attribute) => [...root.querySelectorAll(`[${attribute}]`)].flatMap((element) =>
    (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean).flatMap((id) => {
      const target = document.getElementById(id);
      return target && !root.contains(target) ? [`${attribute}="${id}"`] : [];
    })));
}
