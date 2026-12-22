import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStartupRestart } from "./startup-restart";

/** A page at `href` that keeps, as a browser does, its address and history state over what it loads. */
function page(href: string) {
  const loads: string[] = [];
  const location = { href, replace: (next: string) => { loads.push(next); location.href = next; } };
  const history = { state: { host: "kept" } as unknown, replaceState: vi.fn((state: unknown, _title: string, next: string) => { history.state = state; location.href = next; }) };
  return { location, history, loads };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("createStartupRestart", () => {
  it.each([
    ["https://games.example/space/index.html", "https://games.example/space/index.html?haptic-restarted"],
    ["app://game/index.html", "app://game/index.html?haptic-restarted"],
    // A host's own query and fragment stay as they are written.
    ["https://games.example/?v=a%20b&flag#top", "https://games.example/?v=a%20b&flag&haptic-restarted#top"],
  ])("loads %s again, marked as the restart, and that page knows and says so", (start, marked) => {
    const game = page(start);
    const first = createStartupRestart(game);
    expect(first.restarted).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    first.begin();
    expect(game.loads).toEqual([marked]);

    expect(createStartupRestart(game).restarted).toBe(true);
    expect(warn.mock.calls).toEqual([["[player] The game restarted once: the graphics context was lost while the startup Scene loaded."]]);
  });

  it("gives the next start its restart back once the startup load is over, without loading the page", () => {
    const game = page("https://games.example/?v=a%20b&haptic-restarted#top");
    createStartupRestart(game).end();
    expect(game.location.href).toBe("https://games.example/?v=a%20b#top");
    expect(game.history.state).toEqual({ host: "kept" });
    expect(game.loads).toEqual([]);
    expect(createStartupRestart(game).restarted).toBe(false);
  });

  it("leaves an unmarked address and its history alone", () => {
    const game = page("https://games.example/?v=2");
    createStartupRestart(game).end();
    expect(game.history.replaceState).not.toHaveBeenCalled();
  });

  it("stays marked, so it cannot restart again, where the page may not rewrite its address", () => {
    const game = page("app://game/index.html?haptic-restarted");
    game.history.replaceState.mockImplementation(() => { throw new DOMException("Refused", "SecurityError"); });
    expect(() => createStartupRestart(game).end()).not.toThrow();
    expect(createStartupRestart(game).restarted).toBe(true);
  });
});
