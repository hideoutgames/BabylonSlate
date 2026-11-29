import { CODE_ASSET_TYPE, codeAssetSourceText, codeSourcePathFor, findExecuteScriptNodes, type ExecuteScriptAsset } from "@haptic/core";
import { decodeCodeSource } from "./code-asset-files";
import { DOCUMENT_CHUNK_ID } from "./document-chunk";
import { decodeHassetChunk, readHassetHeader } from "./hasset";
import { HASSET_MAX_NESTING_DEPTH } from "./import-limits";
import { importHasset } from "./importers/hasset";
import { importerForExtension } from "./importers/index";
import type { ImportResult } from "./importers/types";
import { extensionOf } from "./importers/util";
import type { InspectedHplugin } from "./plugin-package";

const textDecoder = new TextDecoder();

/**
 * The asset's Execute Script nodes, and a Code asset's source as one entry of kind `code`: its document
 * (the `document` chunk, else the header payload) and header payload.
 */
function assetFinding(
  identity: { guid: string; name: string; type: string; path?: string },
  documents: readonly unknown[],
): ExecuteScriptAsset | null {
  const source = identity.type === CODE_ASSET_TYPE ? documents.map(codeAssetSourceText).find((text) => text.trim()) : undefined;
  const nodes = [
    ...(source ? [{ nodeId: "source", kind: "code" as const, body: source }] : []),
    ...documents.flatMap((document) => findExecuteScriptNodes(document)),
  ];
  return nodes.length > 0 ? { ...identity, nodes } : null;
}

/** A `document` chunk's JSON; null when it does not parse, as no reader could load it either. */
function parsedDocumentChunk(data: Uint8Array | null | undefined): unknown {
  if (!data) return null;
  try {
    return JSON.parse(textDecoder.decode(data));
  } catch {
    return null;
  }
}

/** The import results (one per asset, nested ones included) that hold Execute Script with a body. */
export function executeScriptInImportResults(results: readonly ImportResult[], path?: string): ExecuteScriptAsset[] {
  return results.flatMap((result) => {
    const document = parsedDocumentChunk(result.chunks.find((chunk) => chunk.id === DOCUMENT_CHUNK_ID)?.data);
    const finding = assetFinding({ guid: result.guid, name: result.name, type: result.type, ...(path ? { path } : {}) }, [document, result.payload]);
    return finding ? [finding] : [];
  });
}

/**
 * What a file would import with Execute Script, before anything is written. Only `.hasset` files
 * (read by `importHasset`, which keeps whatever asset types they hold) can carry graphs; every other
 * importer makes Textures, Models, Materials, Animations, Skeletons, Audio or Fonts, which hold none.
 * `AssetRegistry.importFile` checks its results again and refuses Execute Script it was not
 * told was confirmed, so a file this misjudges fails its import instead of slipping through.
 */
export async function executeScriptInImportFile(
  fileName: string,
  bytes: Uint8Array,
  path = fileName,
  /** The batch's other files by path: a `.code.hasset`'s source is the `.ts` beside it. */
  sidecars?: ReadonlyMap<string, Uint8Array>,
): Promise<ExecuteScriptAsset[]> {
  if (importerForExtension(extensionOf(fileName)) !== importHasset) return [];
  const results = await importHasset(bytes, { fileName: path, existingGuids: new Set(), sidecars });
  return executeScriptInImportResults(results, path);
}

/** Refuses an import that carries Execute Script its caller did not confirm with the user. */
export class UnconfirmedExecuteScriptError extends Error {
  readonly assets: ExecuteScriptAsset[];
  constructor(assets: ExecuteScriptAsset[]) {
    super(`It contains scripts (${assets.map((asset) => asset.name).join(", ")}), which were not confirmed for import.`);
    this.name = "UnconfirmedExecuteScriptError";
    this.assets = assets;
  }
}

/** A `.blobs/<sha256>` file of the archive by its digest, wherever its root is. */
function archiveBlobs(files: InspectedHplugin["files"]): Map<string, Uint8Array> {
  const blobs = new Map<string, Uint8Array>();
  for (const file of files) {
    const match = /(?:^|\/)\.blobs\/([0-9a-f]{64})$/.exec(file.path);
    if (match) blobs.set(match[1]!, file.data);
  }
  return blobs;
}

async function pluginAssetFindings(
  bytes: Uint8Array,
  path: string,
  readBlob: (sha256: string) => Promise<Uint8Array>,
  depth: number,
  out: ExecuteScriptAsset[],
  /** The `.ts` source beside a top-level Code asset, as the editor reads it. */
  codeSource?: Uint8Array,
): Promise<void> {
  const header = readHassetHeader(bytes);
  // Each file reads as the editor would read it: its document chunk, inline or from the plugin's blobs.
  const document = header.chunks.some((chunk) => chunk.id === DOCUMENT_CHUNK_ID)
    ? parsedDocumentChunk(await decodeHassetChunk(bytes, DOCUMENT_CHUNK_ID, readBlob))
    : null;
  const source = codeSource && header.type === CODE_ASSET_TYPE ? [{ source: decodeCodeSource(codeSource) }] : [];
  const finding = assetFinding({ guid: header.guid, name: header.name, type: header.type, path }, [...source, document, header.payload]);
  if (finding) out.push(finding);
  if (depth >= HASSET_MAX_NESTING_DEPTH) return;
  for (const entry of header.chunks) {
    if (entry.kind !== "asset" || !entry.id.startsWith("nested:")) continue;
    const nested = await decodeHassetChunk(bytes, entry.id, readBlob);
    if (nested) await pluginAssetFindings(nested, path, readBlob, depth + 1, out);
  }
}

/**
 * The `.hasset` files of an inspected `.hplugin` that hold Execute Script with a body. A file
 * whose document cannot be read (a blob missing from the archive) fails the scan, so a plugin whose
 * code cannot be checked is not installed.
 */
export async function executeScriptInPlugin(incoming: InspectedHplugin): Promise<ExecuteScriptAsset[]> {
  return executeScriptInPluginFiles(incoming.files);
}

/** {@link executeScriptInPlugin} over a plugin's files as they are stored (an archive's, or a library generation's). */
export async function executeScriptInPluginFiles(files: InspectedHplugin["files"]): Promise<ExecuteScriptAsset[]> {
  const incoming = { files };
  const blobs = archiveBlobs(incoming.files);
  const readBlob = async (sha256: string) => {
    const blob = blobs.get(sha256);
    if (!blob) throw new Error(`blob ${sha256} is not in the plugin`);
    return blob;
  };
  const found: ExecuteScriptAsset[] = [];
  const byPath = new Map(incoming.files.map((file) => [file.path, file.data]));
  for (const file of incoming.files) {
    if (!file.path.toLowerCase().endsWith(".hasset")) continue;
    try {
      await pluginAssetFindings(file.data, file.path, readBlob, 0, found, byPath.get(codeSourcePathFor(file.path)));
    } catch (error) {
      throw new Error(`${file.path} could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  return found;
}
