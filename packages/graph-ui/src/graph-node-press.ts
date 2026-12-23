import { CONTEXT_MENU_MOVE_TOLERANCE_PX } from "@haptic/editor-kit";

/** How far a mouse press on a node moves, in screen pixels, before it drags the node. A shorter move is a click. */
export const NODE_DRAG_THRESHOLD_PX = 4;

/**
 * A finger (or a pen, which touches too) rolls further than a mouse slips: its moves on a node reach React Flow only once it left the tolerance a
 * hold has, so a tap neither moves the node nor connects it to a pin nearby. React Flow cancels every touch move it
 * sees, which can take the tap's click too, so these are kept from it rather than counted by its threshold. A pin's
 * wire and a node's own controls start at once. Returns the detach.
 */
export function attachNodeTouchSlop(wrapper: HTMLElement): () => void {
  let press: { id: number; x: number; y: number } | null = null;
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches.length === 1 ? event.touches[0]! : null;
    const target = event.target instanceof Element ? event.target : null;
    press = touch && target?.closest(".react-flow__node") && !target.closest(".react-flow__handle, .nodrag")
      ? { id: touch.identifier, x: touch.clientX, y: touch.clientY }
      : null;
  };
  const onTouchMove = (event: TouchEvent) => {
    const start = press;
    if (!start) return;
    const touch = Array.from(event.touches).find((entry) => entry.identifier === start.id);
    if (event.touches.length === 1 && touch &&
      Math.hypot(touch.clientX - start.x, touch.clientY - start.y) <= CONTEXT_MENU_MOVE_TOLERANCE_PX) {
      event.stopPropagation();
      return;
    }
    press = null;
  };
  const options: AddEventListenerOptions = { capture: true, passive: true };
  wrapper.addEventListener("touchstart", onTouchStart, options);
  wrapper.addEventListener("touchmove", onTouchMove, options);
  return () => {
    wrapper.removeEventListener("touchstart", onTouchStart, true);
    wrapper.removeEventListener("touchmove", onTouchMove, true);
  };
}
