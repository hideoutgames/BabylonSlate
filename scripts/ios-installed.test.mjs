import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sourceOf } from "./ios-installed.mjs";

test("a build's source is its commit, and dirty with any change, a new file included", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ios-installed-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("commit", "--quiet", "--allow-empty", "-m", "Start.");
  assert.deepEqual(sourceOf(directory), { commit: git("rev-parse", "HEAD"), dirty: false });
  await writeFile(join(directory, "new.txt"), "x");
  assert.equal(sourceOf(directory).dirty, true);
});
