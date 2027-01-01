import { playerHostBase } from "../lib/player-host-base";

/** The player build's list of its own files, several of which have a hash in their name. */
const PLAYER_FILE_LIST = "player-files.json";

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
    name !== PLAYER_FILE_LIST &&
    !name.startsWith("/") &&
    !name.includes("\\") &&
    !/^[a-z][a-z\d+.-]*:/i.test(name) &&
    name.split("/").every((part) => part !== "" && !part.startsWith("."))
  );
}

async function fetchPlayerFile<T>(
  name: string,
  root: string,
  fetchImpl: typeof fetch,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  try {
    const response = await fetchImpl(new URL(name, root).href);
    if (response.ok) return await read(response);
  } catch {
    /* reported below */
  }
  throw new Error(`The player file "${name}" could not be downloaded, so the game cannot be built. Check your connection and try again.`);
}

/** The list as an array; a host that answers a missing file with its own page gives none. */
async function readFileList(response: Response): Promise<unknown[]> {
  const parsed: unknown = await response.json();
  if (!Array.isArray(parsed)) throw new TypeError("not a list");
  return parsed;
}

/** The built player's files. Each is part of the game, so one that does not download throws and names it, the list of them included. */
export async function loadPlayerDistFiles(
  base: string = playerHostBase(),
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, Uint8Array>> {
  const root = new URL(base, originBase()).href;
  const listed = await fetchPlayerFile(PLAYER_FILE_LIST, root, fetchImpl, readFileList);
  const files = new Map<string, Uint8Array>();
  for (const name of listed) {
    if (typeof name !== "string" || !isPlayerFileName(name)) continue;
    files.set(name, await fetchPlayerFile(name, root, fetchImpl, async (response) => new Uint8Array(await response.arrayBuffer())));
  }
  return files;
}
