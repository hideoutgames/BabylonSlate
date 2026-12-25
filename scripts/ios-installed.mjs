// What `ios:device` last installed from this checkout: a development build cannot tell its own commit.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const DEV_BUNDLE_ID = "no.hideout.babylonslate.dev";
export const INSTALLED_PATH = fileURLToPath(new URL("../.cache/ios-device/installed.json", import.meta.url));

/** The commit a build is made from, and whether the tree differs from it. Read it before the build. */
export function sourceOf(directory) {
  const git = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();
  return { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain") !== "" };
}

/** Forgets the last install: call it before installing, so a failed install leaves no wrong record. */
export async function forgetInstalled(path = INSTALLED_PATH) {
  await rm(path, { force: true });
}

/** `app` is the installed app as devicectl lists it. Its `url` changes with every install, whoever made it. */
export async function recordInstalled(app, source, { path = INSTALLED_PATH, now = new Date() } = {}) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ ...source, installedAt: now.toISOString(), url: app.url }, null, 2)}\n`);
}

/** The record, only when the app on the iPad is still that install; else null. */
export async function readInstalled(app, path = INSTALLED_PATH) {
  const record = await readFile(path, "utf8").then(JSON.parse).catch(() => null);
  if (!record?.url || record.url !== app.url) return null;
  return { commit: record.commit, dirty: record.dirty, installedAt: record.installedAt };
}
