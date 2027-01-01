import { describe, expect, it } from "vitest";
import { loadPlayerDistFiles } from "./load-player-files";

describe("loadPlayerDistFiles", () => {
  it("loads listed player files and skips the file list itself and names outside the player root", async () => {
    const requested: string[] = [];
    const outside = ["../editor.js", "/player.js", "https://example.com/player.js", "havok/../../editor.js", "havok\\..\\editor.js"];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("player-files.json")) {
        return new Response(JSON.stringify(["index.html", "player.js", "player-files.json", ...outside]));
      }
      if (url.endsWith("index.html")) {
        return new Response("<!doctype html>");
      }
      if (url.endsWith("player.js")) {
        return new Response("void 0");
      }
      return new Response("missing", { status: 404 });
    };
    const files = await loadPlayerDistFiles("/player/", fetchImpl);
    expect([...files.keys()].sort()).toEqual(["index.html", "player.js"]);
    expect(new TextDecoder().decode(files.get("index.html"))).toContain("doctype");
    const root = requested[0]!.replace(/player-files\.json$/, "");
    expect(root.endsWith("/player/")).toBe(true);
    expect(requested.slice(1)).toEqual([`${root}index.html`, `${root}player.js`]);
  });

  it("does not fetch dot-named marker files a stale list still names", async () => {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("player-files.json")) {
        return new Response(JSON.stringify(["index.html", "ktx2/.keep", ".nojekyll", "ktx2/uastc_astc.wasm", ".hidden/player.js"]));
      }
      return new Response("bytes");
    };
    const files = await loadPlayerDistFiles("/player/", fetchImpl);
    expect([...files.keys()].sort()).toEqual(["index.html", "ktx2/uastc_astc.wasm"]);
    expect(requested.some((url) => url.includes(".keep") || url.includes(".nojekyll") || url.includes(".hidden"))).toBe(false);
  });

  it.each([
    ["an HTTP error", async () => new Response("nope", { status: 500 })],
    ["a missing file", async () => new Response("nope", { status: 404 })],
    ["a lost connection", async () => { throw new TypeError("Failed to fetch"); }],
  ])("fails with the name of a listed file that does not download: %s", async (_how, fail) => {
    const listed = ["index.html", "player.js", "havok/HavokPhysics.wasm"];
    for (const broken of listed) {
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.endsWith("player-files.json")) return new Response(JSON.stringify(listed));
        return url.endsWith(broken) ? fail() : new Response("bytes");
      };
      await expect(loadPlayerDistFiles("/player/", fetchImpl)).rejects.toThrow(broken);
    }
  });

  // The player's worker files have hashed names, so without the list a package would lack them and never start.
  it.each<[string, () => Response]>([
    ["missing", () => new Response("nope", { status: 404 })],
    ["refused with a server error", () => new Response("nope", { status: 500 })],
    ["cut off by a lost connection", () => { throw new TypeError("Failed to fetch"); }],
    ["answered with the host's own page", () => new Response("<!doctype html>")],
    ["no list of files", () => new Response(JSON.stringify({ files: ["index.html"] }))],
  ])("fails when the list of the player's files is %s, though every other file downloads", async (_how, list) => {
    const fetchImpl: typeof fetch = async (input) => String(input).endsWith("player-files.json") ? list() : new Response("bytes");
    await expect(loadPlayerDistFiles("/player/", fetchImpl)).rejects.toThrow(
      'The player file "player-files.json" could not be downloaded, so the game cannot be built. Check your connection and try again.',
    );
  });
});
