/** What a data file weighs in a load's progress besides its bytes: many small files take their requests' time. */
const REQUEST_WEIGHT_BYTES = 4096;

/** A load's progress through its data files, in bytes as they arrive, so a large file weighs and moves as one. */
export interface FileProgress {
  /** Files the load may still ask for, as one weight, until it knows which it needs. A later call replaces it. */
  expect: (weight: number) => void;
  /** Counts `work` as the file `id`; its first bytes may arrive before or after others are asked for. */
  track: <T>(id: string, weight: number, work: Promise<T>) => Promise<T>;
  /** How many bytes of the file `id` are here so far. A file the load does not track is ignored. */
  arrived: (id: string, bytes: number) => void;
}

/** The weight of a data file in the export catalog; an entry without a file (a Class) has none. */
export function fileWeight(entry: { path?: string; byteLength?: number } | undefined): number {
  return entry?.path ? REQUEST_WEIGHT_BYTES + (entry.byteLength ?? 0) : 0;
}

export function createFileProgress(onProgress?: (progress: { completed: number; total: number }) => void): FileProgress {
  const files = new Map<string, number>();
  let completed = 0, total = 0, expected = 0;
  const report = () => onProgress?.({ completed, total: total + expected });
  const arrived = (id: string, bytes: number) => {
    const before = files.get(id);
    if (before === undefined) return;
    files.set(id, bytes);
    completed += bytes - before;
    report();
  };
  return {
    expect: (weight) => { expected = weight; },
    track: async (id, weight, work) => {
      files.set(id, 0);
      total += weight;
      const result = await work;
      arrived(id, weight);
      return result;
    },
    arrived,
  };
}
