import { isEndedWait } from "@haptic/core";

interface Rejection { readonly reason: unknown; preventDefault(): void }

/**
 * Whether a host tells of a rejection that nobody handled. Not of a wait of the game that was replaced or cancelled: Code
 * started the `async` method it was in without `await`, and the method ends there, as a graph does. The browser is asked to
 * say nothing of it either.
 */
export function tellsRejection(event: Rejection): boolean {
  if (!isEndedWait(event.reason)) return true;
  event.preventDefault();
  return false;
}

const quiet = new WeakSet<object>();

/**
 * Keeps the browser's console free of waits of the game that ended, for the rest of the page's life: Stop ends them as the
 * session's own listeners go, and one that loads something ends whenever that is done. Once for each page.
 */
export function keepEndedWaitsQuiet(page: EventTarget): void {
  if (quiet.has(page)) return;
  quiet.add(page);
  page.addEventListener("unhandledrejection", (event) => { tellsRejection(event as Event & Rejection); });
}
