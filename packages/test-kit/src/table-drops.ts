/**
 * How many times the code of `file` empties a Map or Set, or deletes from one, while `work` runs. Each leaves old tables
 * behind in WebKit until a full collection (`FrameKeys` in `@haptic/core`), so what runs at every frame does neither.
 */
export function tableDrops(file: string, work: () => void): { clears: number; deletes: number } {
  const drops = { clears: 0, deletes: 0 };
  // The frame after the replaced method: who asked.
  const asked = () => new Error().stack?.split("\n")[3]?.includes(`/${file}`);
  const undo = [Map.prototype, Set.prototype].map((prototype) => {
    const { clear, delete: remove } = prototype;
    prototype.clear = function (this: Map<unknown, unknown> & Set<unknown>) {
      if (asked()) drops.clears += 1;
      clear.call(this);
    };
    prototype.delete = function (this: Map<unknown, unknown> & Set<unknown>, key: unknown) {
      const had = remove.call(this, key);
      if (had && asked()) drops.deletes += 1;
      return had;
    };
    return () => { prototype.clear = clear; prototype.delete = remove; };
  });
  try {
    work();
  } finally {
    for (const restore of undo) restore();
  }
  return drops;
}
