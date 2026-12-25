import { closeSync, openSync, writeSync } from "node:fs";
import type { CDPSession } from "@playwright/test";

/** The page's live JavaScript heap, in megabytes, after a forced collection: garbage does not count. */
export async function liveHeapMegabytes(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return Math.round((usedSize / 1024 ** 2) * 10) / 10;
}

/** Writes the page's heap snapshot, which Chrome's Memory panel opens, to `path`. */
export async function writeHeapSnapshot(cdp: CDPSession, path: string): Promise<void> {
  const file = openSync(path, "w");
  const append = ({ chunk }: { chunk: string }) => { writeSync(file, chunk); };
  cdp.on("HeapProfiler.addHeapSnapshotChunk", append);
  try {
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", append);
    closeSync(file);
  }
}
