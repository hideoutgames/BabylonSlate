/** The stop of the page's game: what a Preview host's Stop and Quit Game call, and what tells them when the game is over. */
export interface GameStop {
  /** A game runs, which `stop` ends. */
  started: (stop: () => Promise<void>) => void;
  /**
   * The game stops. While it still `ended`s, Event On End saves through what `release` lets go of; a game that failed ends
   * at once and passes none.
   */
  ending: (ended: Promise<void> | undefined, release: () => void) => void;
  /** Stops the running game, if any. Settles once it has ended, whoever stopped it, and never rejects: `report` hears why a step failed. */
  stop: () => Promise<void>;
}

export function createGameStop(report: (error: unknown) => void): GameStop {
  let stopGame: (() => Promise<void>) | undefined;
  /** Never rejects. */
  let gameEnded: Promise<void> = Promise.resolve();
  return {
    started: (stop) => { stopGame = stop; },
    ending: (ended, release) => {
      stopGame = undefined;
      if (ended) gameEnded = ended.then(release).catch(report);
      else release();
    },
    stop: async () => {
      try { await stopGame?.(); } catch (error) { report(error); }
      await gameEnded;
    },
  };
}
