import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { buildEngineContentFiles, writeEngineContent } from "./engine-content";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Reads a repository file in Node tests (`engine-content/...`). */
export async function readRepoFile(repoPath: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(join(REPO_ROOT, repoPath)));
}

/** Read-only-style engine storage holding only built-in Engine Content, built from the repository's fonts. */
export async function engineContentStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("opfs");
  await storage.openDocumentsProject("engine-plugins");
  await writeEngineContent(storage, await buildEngineContentFiles(readRepoFile));
  return storage;
}
