/**
 * Engine Settings → Accessibility → Auto-Correct. Off stamps every text field
 * in the editor document with `autocorrect="off"`, `autocapitalize="off"` and
 * `spellcheck="false"`, which turn off the on-screen keyboard's corrections,
 * capitalisation and spelling suggestions where the platform honours them. On
 * leaves fields exactly as authored: turning it back on undoes only what was
 * stamped. An attribute a field already turns off itself (inline renames, the
 * code editor's content) is left as it is.
 */

const STAMP: ReadonlyArray<readonly [name: string, value: string]> = [
  ["autocorrect", "off"],
  ["autocapitalize", "off"],
  ["spellcheck", "false"],
];

/** Marks a stamped element, so turning the setting back on finds it. */
const STAMPED_ATTRIBUTE = "data-auto-correct-off";

const TEXT_FIELDS = "input, textarea, [contenteditable]";

/** Input types that take typed text; the rest (checkbox, range, color, file, number, ...) are left alone. */
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", "password"]);

/** Each stamped element's values from before the stamp, `null` where the attribute was absent. */
const authored = new WeakMap<Element, Map<string, string | null>>();

let active: { observer: MutationObserver; onFocusIn: (event: FocusEvent) => void; root: Document } | null = null;

function isTextField(element: Element): boolean {
  if (element instanceof HTMLTextAreaElement) return true;
  // `type` reads an unknown or missing type as text.
  if (element instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(element.type);
  const editable = element.getAttribute("contenteditable");
  return editable !== null && editable.toLowerCase() !== "false";
}

function stamp(element: Element): void {
  if (element.hasAttribute(STAMPED_ATTRIBUTE) || !isTextField(element)) return;
  let before: Map<string, string | null> | null = null;
  for (const [name, value] of STAMP) {
    const current = element.getAttribute(name);
    if (current === value) continue;
    (before ??= new Map()).set(name, current);
    element.setAttribute(name, value);
  }
  if (!before) return;
  authored.set(element, before);
  element.setAttribute(STAMPED_ATTRIBUTE, "");
}

function stampTree(node: Node): void {
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as Element;
  stamp(element);
  if (element.firstElementChild) element.querySelectorAll(TEXT_FIELDS).forEach(stamp);
}

function restore(element: Element): void {
  element.removeAttribute(STAMPED_ATTRIBUTE);
  const before = authored.get(element);
  authored.delete(element);
  if (!before) return;
  for (const [name, value] of STAMP) {
    if (!before.has(name)) continue;
    // A value the field set itself since the stamp is its own: keep it.
    if (element.getAttribute(name) !== value) continue;
    const original = before.get(name) ?? null;
    if (original === null) element.removeAttribute(name);
    else element.setAttribute(name, original);
  }
}

/** Applies Auto-Correct to `root`'s text fields: `false` stamps them now and as they appear, `true` undoes it. */
export function setTextAutoCorrect(enabled: boolean, root: Document = document): void {
  if (enabled) {
    if (!active) return;
    active.observer.disconnect();
    active.root.removeEventListener("focusin", active.onFocusIn, true);
    active.root.querySelectorAll(`[${STAMPED_ATTRIBUTE}]`).forEach(restore);
    active = null;
    return;
  }
  if (active?.root === root) return;
  if (active) setTextAutoCorrect(true, active.root);
  const observer = new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(stampTree);
  });
  // Fields mounted between observations (a portal opened mid-batch) are
  // stamped before they take text, when they gain focus.
  const onFocusIn = (event: FocusEvent) => {
    if (event.target instanceof Element) stamp(event.target);
  };
  observer.observe(root.documentElement, { childList: true, subtree: true });
  root.addEventListener("focusin", onFocusIn, true);
  root.querySelectorAll(TEXT_FIELDS).forEach(stamp);
  active = { observer, onFocusIn, root };
}
