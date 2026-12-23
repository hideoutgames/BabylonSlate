import { defaultPlayerIndexHtml } from "@haptic/exporter";
import { KTX2_TRANSCODER_RELATIVE_FILES, GLTF_MESH_DECODER_RELATIVE_FILES } from "@haptic/assets";
import { playerHostBase } from "../lib/player-host-base";

const PLAYER_CANDIDATES = [
  "player-files.json",
  "index.html",
  "player.js",
  "coi-serviceworker.js",
  "havok/HavokPhysics.wasm",
  ...KTX2_TRANSCODER_RELATIVE_FILES,
  ...GLTF_MESH_DECODER_RELATIVE_FILES,
];

function originBase(): string {
  return typeof globalThis.location?.origin === "string"
    ? globalThis.location.origin
    : "http://127.0.0.1";
}

/**
 * A listed player file is a relative path inside the player root. Its name
 * becomes an exported archive entry, so nothing may climb out of that root.
 * Dot-named parts (`ktx2/.keep`, `..`) are deployment markers or traversal,
 * never player files.
 */
function isPlayerFileName(name: string): boolean {
  return (
    name !== "player-files.json" &&
    !name.startsWith("/") &&
    !name.includes("\\") &&
    !/^[a-z][a-z\d+.-]*:/i.test(name) &&
    name.split("/").every((part) => part !== "" && !part.startsWith("."))
  );
}

async function fetchBytes(
  url: string,
  fetchImpl: typeof fetch,
): Promise<Uint8Array | null> {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * The built player's files. A file `player-files.json` lists is part of the game, so one that does not download throws
 * and names it. Without a readable list the names are a guess, and a missing one is left out.
 */
export async function loadPlayerDistFiles(
  base: string = playerHostBase(),
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const root = new URL(base, originBase()).href;
  const listBytes = await fetchBytes(new URL("player-files.json", root).href, fetchImpl);
  let names = [...PLAYER_CANDIDATES];
  let listed = false;
  if (listBytes) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(listBytes)) as unknown;
      if (Array.isArray(parsed)) {
        names = parsed.filter(
          (entry): entry is string =>
            typeof entry === "string" && isPlayerFileName(entry),
        );
        listed = true;
      }
    } catch {
      /* fall back to candidates */
    }
  }
  for (const name of names) {
    const bytes = await fetchBytes(new URL(name, root).href, fetchImpl);
    if (bytes) files.set(name, bytes);
    else if (listed) throw new Error(`The player file "${name}" could not be downloaded, so the game cannot be built. Check your connection and try again.`);
  }
  if (!files.has("index.html")) {
    files.set("index.html", new TextEncoder().encode(defaultPlayerIndexHtml()));
  }
  return files;
}
