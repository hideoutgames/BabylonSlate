import type { DocumentAuthoringLock } from "../services/document-service";

/**
 * Why no file can be renamed, moved or deleted right now, or null. While documents are read-only (Play is stopped, a
 * Simulation runs) an open one could not follow, and its next save would bring the old path or reference back.
 */
export function fileChangeRefusal(lock: DocumentAuthoringLock): string | null {
  return lock.readOnly ? lock.reason ?? "Documents are read-only right now." : null;
}

/** Rejects a change of the project's files or settings that `fileChangeRefusal` refuses, before anything of it is made. */
export function assertFilesChangeable(lock: DocumentAuthoringLock): void {
  const refusal = fileChangeRefusal(lock);
  if (refusal) throw new Error(refusal);
}
