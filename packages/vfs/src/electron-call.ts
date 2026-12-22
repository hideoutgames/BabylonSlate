import { StorageNotFoundError, StorageWriteConflictError } from "@haptic/core";

/** All a rejected invoke says: Electron's prefix, then main's error as a string (`<name>: <message>`). */
const REMOTE_FAILURE = /^Error invoking remote method '[^']*': (?:(\w*Error)(?: \[\w+\])?: )?([^]*)$/;
/** A Node system error's message: `<code>: <description>, <syscall>`, then the paths it was called with. */
const SYSTEM_ERROR = /^(E[A-Z0-9]+): [^,]+, \w+(?: '|$)/;

/** Main's failure from its message alone, with the `code` a system error's message names (`EACCES`, `ENOENT`, `ENOSPC`). */
export function mainError(message: string, options?: ErrorOptions): Error {
  const error = new Error(message, options);
  const code = SYSTEM_ERROR.exec(message)?.[1];
  return code ? Object.assign(error, { code }) : error;
}

/**
 * Makes one call to the desktop app's main process. Every bridge call whose failure a caller tests or a person reads
 * goes through here: Electron passes on only the text of main's error, so this restores what callers test (the
 * not-found and write-conflict types, a system error's `code`) and drops Electron's prefix. `path` is the project
 * path a storage call was about, `""` for the project folder itself.
 */
export async function callMain<T>(call: () => Promise<T>, path = ""): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const failure = REMOTE_FAILURE.exec(error instanceof Error ? error.message : "");
    // Raised in the window (a library refusing a project call), so it is whole.
    if (!failure) throw error;
    const [, name, message = ""] = failure;
    if (name === "StorageNotFoundError") throw new StorageNotFoundError(path, { cause: error, message });
    if (name === "StorageWriteConflictError") throw Object.assign(new StorageWriteConflictError(path, message), { cause: error });
    throw mainError(message, { cause: error });
  }
}
