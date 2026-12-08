import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conflictMarkerLines, trackedConflictMarkers } from "./conflict-markers.mjs";

// Built, so this file never holds a marker line itself.
const OPEN = "<".repeat(7);
const CLOSE = ">".repeat(7);

test("no tracked file holds a merge conflict marker", () => {
  assert.deepEqual(trackedConflictMarkers(process.cwd()), []);
});

test("finds the opening and closing marker lines of a conflict, and nothing that only looks like one", () => {
  const conflict = ["intro", `${OPEN} HEAD`, "ours", "=======", "theirs", `${CLOSE} feature`, "outro"].join("\n");
  assert.deepEqual(conflictMarkerLines(conflict), [2, 6]);
  assert.deepEqual(conflictMarkerLines(`${OPEN}\n${CLOSE}`), [1, 2]);
  assert.deepEqual(conflictMarkerLines(` ${OPEN} indented\n${OPEN}< eight\na ${CLOSE} b\n=======`), []);
});

test("reports tracked files with markers by path and line, and ignores untracked ones", async () => {
  const root = await mkdtemp(join(tmpdir(), "conflict-markers-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "--quiet");
    await writeFile(join(root, "clean.md"), "# Clean\n");
    await writeFile(join(root, "broken.md"), `a\n${OPEN} HEAD\nb\n=======\nc\n${CLOSE} other\n`);
    git("add", "clean.md", "broken.md");
    assert.deepEqual(trackedConflictMarkers(root), ["broken.md:2", "broken.md:6"]);
    await writeFile(join(root, "untracked.md"), `${OPEN} HEAD\n`);
    git("rm", "--quiet", "--cached", "broken.md");
    assert.deepEqual(trackedConflictMarkers(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
