const ZIP_FAILED = "Could not build the zip. Try again.";

/**
 * An error of fflate, which writes the ZIPs: a plain `Error` with a number as its `code`. A `DOMException` has such a code
 * too, but a name of its own.
 */
function isZipLibraryError(error: unknown): boolean {
  return error instanceof Error && error.name === "Error" && typeof (error as { code?: unknown }).code === "number";
}

/** The reason the Packaging window shows: the failure's own, unless it has none or is the ZIP library's (kept in the console). */
export function exportGameFailureMessage(error: unknown): string {
  if (isZipLibraryError(error)) return ZIP_FAILED;
  const reason = error instanceof Error ? error.message : String(error);
  return reason.trim() ? reason : ZIP_FAILED;
}
