import { codeSourcePathFor, isCodeAssetPath, isOk, type ProjectStorage } from "@haptic/core";
import type { CredentialSource, HostCredential, HttpClient } from "@haptic/source-control";
import { hostApiFor } from "@haptic/source-control/host-api";
import { pushedPaths } from "@haptic/source-control/pushed-locks";

/**
 * Release Pushed Locks' check, loaded on first use: one remote tree read for
 * the wanted paths, then each local file hashed once. Lock paths are
 * repository-relative and the project folder is the repository root. A Code
 * asset's lock covers its `.ts` source, so it is pushed only when both are.
 */
export async function pushedLockPaths(input: {
  credential: HostCredential;
  source: CredentialSource;
  http: HttpClient;
  repositoryPath: string;
  branch: string;
  paths: readonly string[];
  storage: ProjectStorage;
}): Promise<ReadonlySet<string>> {
  if (input.paths.length === 0) return new Set();
  const api = hostApiFor(input.credential, input.http, input.source);
  if (!api) throw new Error("This host has no API to compare pushed files.");
  const sourceOf = (path: string) => (isCodeAssetPath(path) ? codeSourcePathFor(path) : null);
  const files = input.paths.flatMap((path) => [path, sourceOf(path) ?? []].flat());
  const remote = await api.blobIds(input.repositoryPath, input.branch, new Set(files));
  if (!isOk(remote)) throw new Error(remote.error.message);
  const { storage } = input;
  const pushed = await pushedPaths(files, remote.value, {
    read: (path) => storage.readBinary(path).catch(() => null),
    size: (path) => storage.stat(path).then((stat) => (stat.isDir ? null : stat.size), () => null),
  });
  return new Set(input.paths.filter((path) => {
    const source = sourceOf(path);
    return pushed.has(path) && (!source || pushed.has(source));
  }));
}
