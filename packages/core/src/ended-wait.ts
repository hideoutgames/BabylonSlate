/**
 * A wait of the game that ended without a result: another call replaced it, its object is gone, or the game was stopped.
 * Nothing went wrong, so nobody is told. Code that started what waited without `await` leaves its Promise to nobody, and
 * the page hears of the rejection as of an error: whoever keeps the page's errors asks `isEndedWait` first.
 */
export class EndedWait extends Error {}

/** Whether `reason`, of a rejection that nobody handled, only says that a wait of the game ended. */
export function isEndedWait(reason: unknown): boolean {
  return reason instanceof EndedWait;
}
