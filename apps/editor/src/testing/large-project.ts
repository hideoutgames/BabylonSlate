import { classIdForAssetPath, codeAssetPathForSource, isClassAssetType, PROJECT_FILE } from "@haptic/core";
import type { ProjectStorage } from "@haptic/core";
import { BLOBS_DIR, ASSETS_DIR, readProjectTree } from "@haptic/assets";
import { decodeHasset, encodeHasset, readHassetHeader } from "@haptic/assets/hasset";

/** One file of a generated project. */
export interface LargeProjectFile {
  path: string;
  bytes: Uint8Array;
}

/** A guid of the source with its copy's number written over its first digits: the same guid for the same copy, every run. */
function copyGuid(guid: string, copy: number): string {
  return `${(0xc0000000 + copy).toString(16)}${guid.slice(8)}`;
}

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A project of realistic size, made from a small one: `copies` more copies of everything under `assets/`, each in a
 * folder of its own (`assets/Area01/…`) with its own asset guids and class ids, so its Scenes, Classes and Materials
 * refer to each other inside the copy as the originals do. Deterministic, built from the source's own files: nothing
 * is downloaded and no picture is made. Blobs are shared, as a store named by content shares them.
 */
export async function* largeProjectCopies(source: ProjectStorage, copies: number): AsyncGenerator<LargeProjectFile> {
  const files = (await readProjectTree(source)).filter((file) => file.path !== PROJECT_FILE && file.path.startsWith(`${ASSETS_DIR}/`) && !file.path.startsWith(`${BLOBS_DIR}/`));
  const headers = new Map(files.flatMap((file) => file.path.endsWith(".hasset") ? [[file.path, readHassetHeader(file.data)] as const] : []));
  const guids = new Set([...headers.values()].map((header) => header.guid));
  const classIds = [...headers].flatMap(([path, header]) => isClassAssetType(header.type) ? [classIdForAssetPath(path)] : []);
  const classFiles = new Set([...headers].flatMap(([path, header]) => isClassAssetType(header.type) ? [path] : []));
  for (let copy = 1; copy <= copies; copy++) {
    const suffix = `A${copy}`;
    const renamed = new Map(classIds.map((id) => [id, `${id}${suffix}`]));
    const words = classIds.length > 0 ? new RegExp(`\\b(?:${classIds.map((id) => id.replace(/[^\w]/g, "\\$&")).join("|")})\\b`, "g") : null;
    const text = (value: string) => renamed.get(value) ?? value.replace(GUID, (guid) => guids.has(guid) ? copyGuid(guid, copy) : guid);
    const mapped = (value: unknown): unknown => {
      if (typeof value === "string") return text(value);
      if (Array.isArray(value)) return value.map(mapped);
      if (value === null || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [text(key), mapped(entry)]));
    };
    const pathOf = (path: string) => {
      const relative = path.slice(ASSETS_DIR.length + 1);
      const slash = relative.lastIndexOf("/") + 1;
      const dot = relative.indexOf(".", slash);
      const stem = classFiles.has(path) ? `${relative.slice(0, dot)}${suffix}${relative.slice(dot)}` : relative;
      return `${ASSETS_DIR}/Area${String(copy).padStart(2, "0")}/${stem}`;
    };
    for (const file of files) {
      const owner = codeAssetPathForSource(file.path);
      if (owner) {
        const code = new TextDecoder().decode(file.data);
        const own = words ? code.replace(words, (id) => renamed.get(id) ?? id) : code;
        yield { path: pathOf(owner).replace(/\.code\.hasset$/, ".ts"), bytes: new TextEncoder().encode(own.replace(GUID, (guid) => guids.has(guid) ? copyGuid(guid, copy) : guid)) };
        continue;
      }
      if (!headers.has(file.path)) {
        yield { path: pathOf(file.path), bytes: file.data };
        continue;
      }
      const blob = (hash: string) => source.readBinary(`${BLOBS_DIR}/${hash}`);
      const { header, chunks } = await decodeHasset(file.data, blob);
      const { chunks: table, ...rest } = header;
      const next = mapped(rest) as typeof rest;
      yield {
        path: pathOf(file.path),
        bytes: await encodeHasset({
          header: { ...next, type: header.type, name: `${header.name} ${suffix}` },
          chunks: table.map(({ id, kind, mime }) => ({
            id, kind, mime,
            data: mime === "application/json" ? new TextEncoder().encode(JSON.stringify(mapped(JSON.parse(new TextDecoder().decode(chunks.get(id)!))))) : chunks.get(id)!,
          })),
          writeBlob: async (hash, data) => { if (!(await source.exists(`${BLOBS_DIR}/${hash}`))) await source.writeBinary(`${BLOBS_DIR}/${hash}`, data); },
        }),
      };
    }
  }
}
