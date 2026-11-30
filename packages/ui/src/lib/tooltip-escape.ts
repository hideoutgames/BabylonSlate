/** Escape key events that closed a tooltip. */
const tooltipEscapes = new WeakSet<Event>();

/** Records that this Escape closed a tooltip (the shared `Tooltip` calls it). */
export function markTooltipEscape(event: Event): void {
  tooltipEscapes.add(event);
}

/**
 * Whether this Escape closed a tooltip. A tooltip is a hint, so its `preventDefault` claims
 * nothing: a listener that ignores claimed keys reads this to treat the press as unclaimed
 * (Escape stopping Play does).
 */
export function escapeClosedTooltip(event: Event): boolean {
  return tooltipEscapes.has(event);
}
