import { execFileSync } from "node:child_process";

/** A merge conflict's opening or closing marker line, as Git writes it; `MARKER_PATTERN` is the same for `git grep -E`. */
const MARKER_LINE = /^(<{7}|>{7})( |$)/;
const MARKER_PATTERN = "^(<{7}|>{7})( |$)";

/** The 1-based line numbers of `text` that are merge conflict markers. */
export function conflictMarkerLines(text) {
  return text.split("\n").flatMap((line, index) => (MARKER_LINE.test(line) ? [index + 1] : []));
}

/** `path:line` for every conflict marker line in the files Git tracks under `cwd` (binary files skipped). */
export function trackedConflictMarkers(cwd) {
  let output;
  try {
    output = execFileSync("git", ["grep", "-nIE", MARKER_PATTERN], { cwd, encoding: "utf8" });
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (error.status === 1) return [];
    throw error;
  }
  return output.split("\n").filter(Boolean).map((line) => line.split(":").slice(0, 2).join(":"));
}
