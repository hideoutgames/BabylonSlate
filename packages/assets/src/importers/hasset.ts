import { CODE_ASSET_TYPE, codeSourcePathFor } from "@haptic/core";
import { decodeCodeSource } from "../code-asset-files";
import { DOCUMENT_CHUNK_ID } from "../document-chunk";
import { decodeHasset, type HassetHeader } from "../hasset";
import {
  formatImportBytes,
  formatImportCount,
  HASSET_MAX_NESTED_ASSETS,
  HASSET_MAX_NESTED_BYTES,
  HASSET_MAX_NESTING_DEPTH,
  ImportLimitError,
  importLimitError,
} from "../import-limits";
import { withoutModelSource } from "../model-source-file";
import { remapImportResultGuids } from "./guid-remap";
import type { ImportOptions, ImportResult } from "./types";

/**
 * Unpacks an incoming `.hasset` (and any bundled-mode nested assets) into
 * one `ImportResult` per asset, remapping guids that collide with the
 * destination project so header, dependency and nested references all stay
 * consistent. A chunk its project keeps in `assets/.blobs` comes from the
 * sidecar of its digest, which a ZIP import attaches (`expandImportZip`).
 *
 * Nested assets are bounded by {@link HASSET_MAX_NESTING_DEPTH} levels,
 * {@link HASSET_MAX_NESTED_ASSETS} assets and {@link HASSET_MAX_NESTED_BYTES}
 * bytes, all levels together, each checked from its parent's chunk table
 * before the nested file is decoded.
 */
export async function importHasset(
  bytes: Uint8Array,
  options: ImportOptions,
): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  const sidecars = sidecarFiles(options);
  const readBlob = async (sha256: string) => {
    const data = sidecars.get(sha256);
    if (!data) {
      throw new Error("Its larger data is not in the file but in its project's hidden assets/.blobs folder. Import a ZIP that holds the file and that folder.");
    }
    return data;
  };
  await collect(bytes, readBlob, results, 0, { assets: 0, bytes: 0 });
  const [first] = results;
  if (first?.type === CODE_ASSET_TYPE) results[0] = withCodeSource(first, codeSourceSidecar(options));
  return remapImportResultGuids(results, options.existingGuids);
}

/** The files a batch hands this one, by name. */
function sidecarFiles({ sidecars }: Pick<ImportOptions, "sidecars">): Map<string, Uint8Array> {
  return new Map(sidecars instanceof Map ? sidecars : Object.entries(sidecars ?? {}));
}

/**
 * The `.ts` source a `.code.hasset` import brought beside it: the sidecar named `<Name>.ts` for the
 * file's `<Name>.code.hasset` (by path, else by file name), or null.
 */
export function codeSourceSidecar(options: Pick<ImportOptions, "fileName" | "sidecars">): string | null {
  if (!options.sidecars || !options.fileName) return null;
  const wanted = codeSourcePathFor(options.fileName);
  const wantedName = wanted.slice(wanted.lastIndexOf("/") + 1);
  const entries = [...sidecarFiles(options)];
  const match = entries.find(([key]) => key === wanted) ?? entries.find(([key]) => key.slice(key.lastIndexOf("/") + 1) === wantedName);
  return match ? decodeCodeSource(match[1]) : null;
}

/** A Code result with its source in its document, as in-memory documents hold it; unchanged without one. */
function withCodeSource(result: ImportResult, source: string | null): ImportResult {
  if (source === null) return result;
  const textDecoder = new TextDecoder();
  const chunks = result.chunks.map((chunk) => {
    if (chunk.id !== DOCUMENT_CHUNK_ID) return chunk;
    const document = JSON.parse(textDecoder.decode(chunk.data)) as Record<string, unknown>;
    return { ...chunk, data: new TextEncoder().encode(JSON.stringify({ ...document, source })) };
  });
  return { ...result, chunks };
}

interface NestedBudget {
  assets: number;
  bytes: number;
}

function isNestedAssetChunk(entry: { kind: string; id: string }): boolean {
  return entry.kind === "asset" && entry.id.startsWith("nested:");
}

/**
 * Charges a file's nested assets to `budget` from its chunk table, before any
 * of them is decoded. Decoding the file itself hashed them once; inline chunks
 * never overlap, so that costs no more than the file's own size.
 */
function chargeNestedAssets(header: HassetHeader, depth: number, budget: NestedBudget): void {
  const nested = header.chunks.filter(isNestedAssetChunk);
  if (nested.length === 0) return;
  if (depth + 1 > HASSET_MAX_NESTING_DEPTH) {
    throw new ImportLimitError(
      `The asset nests other assets more than ${HASSET_MAX_NESTING_DEPTH} levels deep; the import limit is ${HASSET_MAX_NESTING_DEPTH}. Export the assets on their own.`,
    );
  }
  budget.assets += nested.length;
  if (budget.assets > HASSET_MAX_NESTED_ASSETS) {
    throw importLimitError(
      "The number of assets nested inside the file",
      `at least ${formatImportCount(budget.assets)}`,
      formatImportCount(HASSET_MAX_NESTED_ASSETS),
      "Export fewer assets together.",
    );
  }
  for (const entry of nested) budget.bytes += entry.byteLength;
  if (budget.bytes > HASSET_MAX_NESTED_BYTES) {
    throw importLimitError(
      "The size of the assets nested inside the file",
      `at least ${formatImportBytes(budget.bytes)}`,
      formatImportBytes(HASSET_MAX_NESTED_BYTES),
      "Export fewer assets together.",
    );
  }
}

async function collect(bytes: Uint8Array, readBlob: (sha256: string) => Promise<Uint8Array>, out: ImportResult[], depth: number, budget: NestedBudget): Promise<void> {
  const decoded = await decodeHasset(bytes, readBlob);
  chargeNestedAssets(decoded.header, depth, budget);
  const chunks = decoded.header.chunks
    .filter((entry) => !isNestedAssetChunk(entry))
    .map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      mime: entry.mime,
      data: decoded.chunks.get(entry.id) ?? new Uint8Array(0),
    }));

  out.push({
    type: decoded.header.type,
    name: decoded.header.name,
    guid: decoded.header.guid,
    version: decoded.header.version,
    dependencies: [...decoded.header.dependencies],
    requiredDependencies: decoded.header.requiredDependencies ? [...decoded.header.requiredDependencies] : undefined,
    dependencyMetadataVersion: decoded.header.dependencyMetadataVersion,
    classReferences: decoded.header.classReferences,
    requiredClassReferences: decoded.header.requiredClassReferences,
    consoleCommand: decoded.header.consoleCommand,
    requiredVariableNames: decoded.header.requiredVariableNames ? [...decoded.header.requiredVariableNames] : undefined,
    parentClass: decoded.header.parentClass ?? null,
    // The model file a Model followed stays where it came from.
    payload: withoutModelSource(decoded.header.payload),
    chunks,
  });

  for (const nestedBytes of decoded.nestedAssets.values()) {
    await collect(nestedBytes, readBlob, out, depth + 1, budget);
  }
}

/**
 * A batch's `.code.hasset` files with their `<Name>.ts` source as a sidecar (same folder, else same
 * name), and the paired `.ts` files taken out of the batch. A `.ts` without its Code asset stays in the
 * batch, where it fails as a file Haptic does not import on its own.
 */
export function pairCodeSourceImports<T extends { name: string; bytes: Uint8Array; sidecars?: Record<string, Uint8Array> }>(files: readonly T[]): T[] {
  const sources = new Map(files.filter((file) => file.name.endsWith(".ts")).map((file) => [file.name, file]));
  const paired = new Set<T>();
  const out = files.map((file) => {
    if (!file.name.toLowerCase().endsWith(".code.hasset")) return file;
    const wanted = codeSourcePathFor(file.name);
    const baseName = wanted.slice(wanted.lastIndexOf("/") + 1);
    const source = sources.get(wanted) ?? [...sources.values()].find((other) => other.name.slice(other.name.lastIndexOf("/") + 1) === baseName);
    if (!source) return file;
    paired.add(source);
    return { ...file, sidecars: { ...file.sidecars, [source.name]: source.bytes } };
  });
  return out.filter((file) => !paired.has(file));
}
