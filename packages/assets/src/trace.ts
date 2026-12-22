import type { ProjectStorage } from "@haptic/core";
import { encodeAssetDocument, decodeAssetDocument } from "./asset-document";
import { derivedDataRoot } from "./derived-data";

export const TRACE_ASSET_TYPE = "Trace";
export const TRACE_FILE_EXTENSION = ".htrace";

export function isTracePath(path: string): boolean {
  return path.endsWith(TRACE_FILE_EXTENSION);
}

export function tracesDir(projectGuid: string): string {
  return `${derivedDataRoot(projectGuid)}/traces`;
}

/** `derived/{projectGuid}/traces/{fileName}.htrace` */
export function tracePath(projectGuid: string, fileName: string): string {
  const base = fileName.endsWith(TRACE_FILE_EXTENSION)
    ? fileName
    : `${fileName}${TRACE_FILE_EXTENSION}`;
  return `${tracesDir(projectGuid)}/${base}`;
}

/** Encode a recorded session as a Trace document in the .hasset container. */
export async function encodeTraceDocument(document: {
  name: string;
  guid: string;
  payload: Record<string, unknown>;
}): Promise<Uint8Array> {
  return encodeAssetDocument({
    type: TRACE_ASSET_TYPE,
    name: document.name,
    guid: document.guid,
    version: 1,
    payload: document.payload,
  });
}

export async function decodeTraceDocument(
  bytes: Uint8Array,
): Promise<{
  name: string;
  guid: string;
  payload: Record<string, unknown>;
}> {
  const decoded = await decodeAssetDocument(bytes);
  return {
    name: decoded.name,
    guid: decoded.guid,
    payload: decoded.payload,
  };
}

export async function writeTraceDocument(
  derivedStorage: ProjectStorage,
  projectGuid: string,
  fileName: string,
  document: {
    name: string;
    guid: string;
    payload: Record<string, unknown>;
  },
): Promise<string> {
  const path = tracePath(projectGuid, fileName);
  await derivedStorage.mkdir(tracesDir(projectGuid), true);
  await derivedStorage.writeBinary(path, await encodeTraceDocument(document));
  return path;
}

/** What a trace's file name says about it, so a list needs to open none. */
export type TraceFacts = {
  /** When it was recorded, in milliseconds. */
  recordedAt: number;
  durationMs: number;
  ticks: number;
};

export function traceFileName({ recordedAt, durationMs, ticks }: TraceFacts): string {
  return `trace-${recordedAt}-${Math.round(durationMs)}-${ticks}`;
}

function traceFacts(fileName: string): TraceFacts | null {
  const named = /^trace-(\d+)-(\d+)-(\d+)\.htrace$/.exec(fileName);
  return named ? { recordedAt: Number(named[1]), durationMs: Number(named[2]), ticks: Number(named[3]) } : null;
}

/** A recorded trace in the project's derived data. */
export type TraceDocumentEntry = {
  path: string;
  fileName: string;
  /** When it was recorded, from its name, else the file's time; null when neither is known. */
  recordedAt: number | null;
  /** How long it runs and its ticks; null for a file with another name. */
  durationMs: number | null;
  ticks: number | null;
  /** Bytes on disk, where the storage reports it. */
  size: number | null;
};

/** The project's recorded traces, newest first. */
export async function listTraceDocuments(
  derivedStorage: ProjectStorage,
  projectGuid: string,
): Promise<TraceDocumentEntry[]> {
  const dir = tracesDir(projectGuid);
  if (!(await derivedStorage.exists(dir))) return [];
  return (await derivedStorage.readdir(dir))
    .filter((entry) => !entry.isDir && isTracePath(entry.name))
    .map((entry) => {
      const facts = traceFacts(entry.name);
      return {
        path: `${dir}/${entry.name}`,
        fileName: entry.name,
        recordedAt: facts?.recordedAt ?? entry.mtime ?? null,
        durationMs: facts?.durationMs ?? null,
        ticks: facts?.ticks ?? null,
        size: entry.size ?? null,
      };
    })
    .sort((a, b) => (b.recordedAt ?? -Infinity) - (a.recordedAt ?? -Infinity) || b.fileName.localeCompare(a.fileName));
}

/**
 * Deletes the project's oldest traces beyond `keep`, except the paths in `inUse` (open in a tab), and
 * returns the deleted paths. A trace that cannot be deleted is left for the next pass.
 */
export async function pruneTraceDocuments(
  derivedStorage: ProjectStorage,
  projectGuid: string,
  keep: number,
  inUse: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const removed: string[] = [];
  for (const entry of (await listTraceDocuments(derivedStorage, projectGuid)).slice(Math.max(0, keep))) {
    if (inUse.has(entry.path)) continue;
    try {
      await derivedStorage.remove(entry.path);
      removed.push(entry.path);
    } catch {
      // Removed meanwhile, or locked: the next recording tries again.
    }
  }
  return removed;
}

export async function readTraceDocument(
  derivedStorage: ProjectStorage,
  path: string,
): Promise<{
  name: string;
  guid: string;
  payload: Record<string, unknown>;
} | null> {
  if (!(await derivedStorage.exists(path))) {
    return null;
  }
  return decodeTraceDocument(await derivedStorage.readBinary(path));
}
