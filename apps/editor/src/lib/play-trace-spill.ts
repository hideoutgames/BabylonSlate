import type { ProjectStorage, DocumentRef } from "@haptic/core";
import { createDocumentRef, markSessionTrail } from "@haptic/core";
import { writeTraceDocument } from "@haptic/assets";
import type { TracePayload } from "@haptic/debugger";
import type { PlaySessionResult } from "../services/play-session";
import { markPlayStopPhase } from "../services/play-boot-timings";

export function recordedTraceFileName(nowMs: number): string {
  return `session-${nowMs}`;
}

export async function spillRecordedTraceDocument(options: {
  derivedStorage: ProjectStorage;
  projectGuid: string;
  payload: TracePayload;
  fileName: string;
  documentGuid: string;
}): Promise<{ path: string; ref: DocumentRef }> {
  const path = await writeTraceDocument(
    options.derivedStorage,
    options.projectGuid,
    options.fileName,
    {
      name: options.fileName,
      guid: options.documentGuid,
      payload: options.payload as unknown as Record<string, unknown>,
    },
  );
  return {
    path,
    ref: createDocumentRef("trace", path),
  };
}

/**
 * Stop a Play session without waiting on its game: a diagnostic recording still running finishes first (at once when
 * none is), then the view is disposed and the worker told to stop. A trace still recording is finalized by the
 * runtime's own stop phase and arrives with `lastTrace`, so Stop never waits for a reply from a busy worker.
 */
export async function finishPlaySession(options: {
  stop: () => PlaySessionResult;
  diagnostics?: { dispose(): Promise<void> };
}): Promise<PlaySessionResult> {
  await options.diagnostics?.dispose();
  markSessionTrail("session: stopping its view and worker");
  const result = options.stop();
  markPlayStopPhase("sessionStoppedMs");
  return result;
}
