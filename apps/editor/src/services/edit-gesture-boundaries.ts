/** Inputs whose key presses are discrete changes (a slider step), never typing. */
const DISCRETE_INPUT_TYPES = new Set(["range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image"]);

/** Keys that change nothing by themselves, so one pressed during a drag is part of that drag. */
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);

function isTyping(target: EventTarget | null): boolean {
  const field = target instanceof Element
    ? target.closest("input, textarea, [contenteditable='true']")
    : null;
  return field !== null && !(field instanceof HTMLInputElement && DISCRETE_INPUT_TYPES.has(field.type));
}

/**
 * Keep continuous typing/dragging together, but separate completed UI edits.
 * A key press outside a text field (a focused slider's arrow keys included)
 * starts a new step; its auto-repeat continues it, so a held key is one step.
 * A modifier key alone starts none.
 * Focus that moves while a pointer is down belongs to that press: a control may
 * take focus only after the drag's first edit. Leaving a text field still ends
 * the step, because its blur may just have committed what was typed.
 */
export function attachEditGestureBoundaries(
  endGesture: () => void,
): () => void {
  /** The pointers that are down: each one's type by its id. */
  const pointers = new Map<number, string>();
  const pointerDown = (event: PointerEvent) => {
    // A primary press is the first of its type, so one still listed lost its release.
    if (event.isPrimary)
      for (const [id, type] of pointers) if (type === event.pointerType) pointers.delete(id);
    if (pointers.size === 0) endGesture();
    pointers.set(event.pointerId, event.pointerType);
  };
  const pointerUp = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (MODIFIER_KEYS.has(event.key)) return;
    const target = event.target;
    if (
      (!isTyping(target) && !event.repeat) ||
      (target instanceof HTMLInputElement && event.key === "Enter")
    )
      endGesture();
  };
  const focusOut = (event: FocusEvent) => {
    if (pointers.size === 0 || isTyping(event.target)) endGesture();
  };
  const blur = () => {
    pointers.clear();
    endGesture();
  };
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", pointerUp, true);
  window.addEventListener("pointercancel", pointerUp, true);
  window.addEventListener("focusout", focusOut);
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("blur", blur);
  return () => {
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("pointerup", pointerUp, true);
    window.removeEventListener("pointercancel", pointerUp, true);
    window.removeEventListener("focusout", focusOut);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("blur", blur);
  };
}
