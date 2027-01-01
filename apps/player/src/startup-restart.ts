/**
 * An exported game, or a Preview Build, that loses its graphics context while its startup Scene loads (a phone or
 * tablet short of memory, a graphics process that is replaced) starts again once, by loading its own page again.
 *
 * The page's address carries that it did, so marking and restarting are one step: no storage can refuse the mark, lose
 * it over the reload, or keep it for a later start, and every host answers the marked address with the same page (web
 * hosts, `app://game/` on desktop and iOS, Android's asset host, the editor's player page in a Preview Build; a host
 * that reloads a page whose process died keeps the address). The mark goes once the startup Scene runs or the game
 * stops with its error screen, so the next start has its restart again.
 */
export interface StartupRestart {
  /** This page is the restart, so another loss in its startup load stops the game. */
  readonly restarted: boolean;
  /** Loads the marked page. */
  begin(): void;
  /** The startup load is over, either way: takes the mark out of the address without loading anything. */
  end(): void;
}

/** Why a restarted game did: the console line and the crash report's line. */
export const RESTART_REASON = "the graphics context was lost while the startup Scene loaded";

const MARK = "haptic-restarted";

export function createStartupRestart(
  page: { location: Pick<Location, "href" | "replace">; history: Pick<History, "state" | "replaceState"> } = window,
): StartupRestart {
  /** The address's query as authored, so a host's own parameters keep their exact spelling. */
  const query = (url: URL) => url.search.slice(1).split("&").filter((part) => part !== "");
  const restarted = query(new URL(page.location.href)).includes(MARK);
  if (restarted) console.warn(`[player] The game restarted once: ${RESTART_REASON}.`);
  return {
    restarted,
    begin() {
      const url = new URL(page.location.href);
      url.search = [...query(url), MARK].join("&");
      page.location.replace(url.href);
    },
    end() {
      const url = new URL(page.location.href);
      const parts = query(url);
      if (!parts.includes(MARK)) return;
      url.search = parts.filter((part) => part !== MARK).join("&");
      // A page that may not rewrite its address keeps the mark: reloading it then has no restart, and never loops.
      try { page.history.replaceState(page.history.state, "", url.href); } catch { /* As above. */ }
    },
  };
}
