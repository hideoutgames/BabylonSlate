/**
 * How many Maps and Sets the code of `file` empties while `work` runs: each leaves its old table behind in WebKit until
 * a full collection (`FrameMap`), so what runs at every frame empties none.
 */
export function tablesEmptied(file: string, work: () => void): number {
  let emptied = 0;
  const undo = [Map.prototype, Set.prototype].map((prototype) => {
    const clear = prototype.clear;
    prototype.clear = function (this: Map<unknown, unknown> & Set<unknown>) {
      // The frame after this one: who asked.
      if (new Error().stack?.split("\n")[2]?.includes(`/${file}`)) emptied += 1;
      clear.call(this);
    };
    return () => { prototype.clear = clear; };
  });
  try {
    work();
  } finally {
    for (const restore of undo) restore();
  }
  return emptied;
}
