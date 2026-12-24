import { mapWithConcurrency } from "@haptic/core";

/** Files on their way at once: what a browser opens to one host. */
const AHEAD_CONCURRENCY = 6;

/**
 * `load`, with `paths` (in the order they will be asked for) already on their way, so work that takes one file after
 * another waits for the network once instead of once per file. A path that is not listed, or whose load ahead failed,
 * is loaded when it is asked for.
 */
export function loadAhead(load: (path: string) => Promise<Uint8Array>, paths: readonly string[]): (path: string) => Promise<Uint8Array> {
  const arrived = new Map<string, (bytes: Uint8Array | null) => void>();
  const ahead = new Map(paths.map((path) => [path, new Promise<Uint8Array | null>((resolve) => { arrived.set(path, resolve); })]));
  void mapWithConcurrency([...ahead.keys()], AHEAD_CONCURRENCY, async (path) => {
    arrived.get(path)!(await load(path).catch(() => null));
  });
  return async (path) => (await ahead.get(path)) ?? load(path);
}
