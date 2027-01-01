// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("says what to do on a page over plain HTTP, and asks the host for no worker and no file", async () => {
  document.body.innerHTML = '<div id="player-root"><canvas id="game"></canvas></div>';
  vi.spyOn(console, "error").mockImplementation(() => {});
  const asked = vi.fn();
  vi.stubGlobal("Worker", class extends EventTarget { constructor(url: URL) { super(); asked("worker", String(url)); } postMessage() {} terminate() {} });
  vi.stubGlobal("fetch", async (url: unknown) => { asked("file", String(url)); return new Response(null, { status: 404 }); });
  // What a browser keeps from such a page.
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
  await import("./main");
  await vi.waitFor(() => expect(document.getElementById("player-root")!.dataset.error).toBe(
    "Browsers do not run this game over plain HTTP. Open its page over HTTPS, or at localhost to test it."));
  expect(asked).not.toHaveBeenCalled();
  // The import brings the whole renderer, and its time counts.
}, 60_000);
