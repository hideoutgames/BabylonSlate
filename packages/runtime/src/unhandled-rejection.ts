import { LatentCallAborted, RuntimeContinuationCancelled } from "./simulation-waits";

/**
 * Whether a host tells of a rejection that nobody handled. Not of a wait of the game that was replaced or cancelled: Code
 * started the `async` method it was in without `await`, and the method ends there, as a graph does. The browser is asked to
 * say nothing of it either.
 */
export function tellsRejection(event: { readonly reason: unknown; preventDefault(): void }): boolean {
  if (!(event.reason instanceof LatentCallAborted || event.reason instanceof RuntimeContinuationCancelled)) return true;
  event.preventDefault();
  return false;
}
