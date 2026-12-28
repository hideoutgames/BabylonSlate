import { hostedFileUrl } from "@haptic/render";

/**
 * The web package this player file belongs to: `index.html` names `player.js?v=<build id>`. Empty in a desktop or
 * mobile game, a Preview Build and the dev server, whose page names it without one.
 */
export function pageBuildId(moduleUrl: string): string {
  return /[\\/]player\.js$/.test(new URL(moduleUrl).pathname) ? new URL(moduleUrl).searchParams.get("v") ?? "" : "";
}

/** The URL of a file beside `index.html` whose name stays the same in every version of the game. */
export function pageFileUrl(path: string, baseUrl: string = document.baseURI): string {
  return hostedFileUrl(new URL(path, baseUrl).href);
}

/**
 * Whether the page the browser kept is older than the game on its host: `game.json`, asked of the host at each start,
 * names another build than the page. Loading the page again asks the host for it. A page that was just loaded again
 * and is still older, as behind a host's own cache, runs what it has.
 */
export function pageIsOutdated(
  pageBuild: string, gameBuild: string | undefined,
  navigation = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type,
): boolean {
  return pageBuild !== "" && gameBuild !== undefined && gameBuild !== pageBuild && navigation !== "reload";
}
