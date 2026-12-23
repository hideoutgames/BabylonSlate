import type { ProjectStorage } from "@haptic/core";

const PATH_METHODS = new Set<PropertyKey>([
  "readText", "writeText", "readBinary", "readBinaryRange", "writeBinary", "exists", "readdir", "listStagedWrites", "mkdir", "remove", "stat",
]);

/**
 * `storage` as a case-preserving, case-insensitive volume holds it (macOS,
 * Windows, iOS): a path reaches the entry whose name differs from it only by
 * letter case, and a listing keeps the spelling each entry was created with.
 */
export function caseInsensitiveStorage<T extends ProjectStorage>(storage: T): T {
  const diskPath = async (path: string): Promise<string> => {
    let resolved = "";
    for (const part of path.split("/").filter((segment) => segment && segment !== ".")) {
      const entries = await storage.readdir(resolved || ".").catch(() => []);
      const name = entries.find((entry) => entry.name === part)?.name
        ?? entries.find((entry) => entry.name.toLowerCase() === part.toLowerCase())?.name
        ?? part;
      resolved = resolved ? `${resolved}/${name}` : name;
    }
    return resolved || path;
  };
  return new Proxy(storage, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== "function") return value;
      const call = value as (...args: unknown[]) => unknown;
      if (!PATH_METHODS.has(property)) return call.bind(target);
      return async (path: string, ...rest: unknown[]) => call.call(target, await diskPath(path), ...rest);
    },
  });
}
