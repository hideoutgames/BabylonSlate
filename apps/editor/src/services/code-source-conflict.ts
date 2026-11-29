import { codeSourceFileName } from "@haptic/core";

/**
 * A save of a Code document found its `.ts` file changed on disk since the editor read it (an external
 * editor's save). Nothing is written: the document stays unsaved until the user reloads it or keeps
 * their edits (`ProjectService.keepCodeEditsOverDisk`), as the external-change prompt offers.
 */
export class CodeSourceChangedError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`${codeSourceFileName(path)} changed on disk. Reload it or keep your edits before saving.`);
    this.name = "CodeSourceChangedError";
    this.path = path;
  }
}

export function isCodeSourceChangedError(error: unknown): error is CodeSourceChangedError {
  return error instanceof CodeSourceChangedError;
}
