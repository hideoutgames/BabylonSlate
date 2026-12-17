import type { BuildPlatform } from "@haptic/core";

/**
 * Packages whose host ends the app when the page closes its window: the desktop game host (its one window closing
 * quits it) and the Android game host (it finishes its activity). An iOS app never quits itself, and a browser keeps
 * the tab, so there the game stops and the page stays.
 */
const CLOSES_ON_QUIT: ReadonlySet<BuildPlatform> = new Set(["windows", "macos", "linux", "android"]);

/** Quit Game (or the `quit` command) in a standalone game: stop the game, then close the window where the package can. */
export function endGameOnQuit(platform: BuildPlatform, host: { stop: () => void; closeWindow: () => void }): void {
  try {
    host.stop();
  } finally {
    if (CLOSES_ON_QUIT.has(platform)) host.closeWindow();
  }
}
