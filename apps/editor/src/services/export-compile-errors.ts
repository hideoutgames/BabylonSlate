import { assetTypeLabel, documentId, documentKindForAssetType, type ProjectDocument } from "@haptic/core";
import type { IndexedAsset } from "@haptic/assets";
import { isBlockingError } from "@haptic/scripting";
import { sessionReportNodeTitle } from "../lib/session-report-locations";
import { DocumentService, type DocumentContent, type OpenDocument } from "./document-service";
import { EMBEDDED_SCRIPT_OWNER_TYPES, SCRIPT_ASSET_TYPES } from "./play-asset-sources";
import { createPlayContentService } from "./play-content-service";
import type { ProjectService } from "./project-service";

/**
 * Warnings listed with the errors: those of a line that always throws where the game runs it. Not `code.async_dropped`,
 * whose method fails only if it calls an engine function after a wait, nor a reference that is no literal.
 */
const LISTED_WARNINGS: ReadonlySet<string> = new Set([
  "code.library_function", "code.class_instanceof", "code.input_missing", "code.input_kind", "code.asset_missing",
]);

/**
 * The compile errors of the documents a game includes, one line each: the errors Play lists in Compile Errors and lets
 * through with Play Anyway. Play's own compile check finds them (`collectPlayPreviewScripts`, over no open tabs: an
 * export reads saved files), so an export and Play cannot disagree about what an error is. A package and a Preview
 * Build are made with them and report each as a warning. `LISTED_WARNINGS` are listed too. The order is the
 * check's: graphs, Animation Graphs, then Code assets, each as the asset registry lists them. `contentOf` is an included asset's document as the export
 * loaded it, which the check then does not read again.
 */
export async function exportCompileErrors(options: {
  projectService: ProjectService;
  projectDocument: ProjectDocument | null;
  included: readonly IndexedAsset[];
  contentOf: (asset: IndexedAsset) => unknown;
}): Promise<string[]> {
  const { projectService, projectDocument, included } = options;
  const contents = new Map<string, unknown>();
  const documents: OpenDocument[] = [];
  for (const asset of included) {
    const { type, name } = asset.header;
    const kind = SCRIPT_ASSET_TYPES.has(type) || EMBEDDED_SCRIPT_OWNER_TYPES.has(type) ? documentKindForAssetType(type) : undefined;
    const content = kind ? options.contentOf(asset) : null;
    if (!kind || !content) continue;
    contents.set(asset.path, content);
    const ref = { kind, path: asset.path, label: name };
    documents.push({ id: documentId(ref), ref, content: content as DocumentContent, layout: null, dirty: false });
  }
  if (documents.length === 0) return [];
  const play = createPlayContentService({
    documents: new DocumentService(),
    project: projectService,
    readAssetChunk: (path, chunkId) => projectService.readAssetChunk(path, chunkId),
    projectDocument: () => projectDocument,
    onPreviewScriptsCompiled: () => {},
  });
  const { diagnostics } = await play.collectPlayPreviewScripts(
    new Set(included.map((asset) => asset.header.guid)), documents, projectDocument ?? undefined, { checkAnimGraphs: true, diagnosticsOnly: true });
  // A script's diagnostics name their asset by its path.
  const byPath = new Map(included.map((asset) => [asset.path, asset]));
  return diagnostics.filter((entry) => isBlockingError(entry) || LISTED_WARNINGS.has(entry.code)).flatMap((entry) => {
    const asset = byPath.get(entry.assetGuid ?? "");
    if (!asset) return [];
    const content = contents.get(asset.path);
    const at = entry.nodeId && content != null ? sessionReportNodeTitle(asset.header.type, content, entry.nodeId) : null;
    // The line is a sentence, also where the message leaves its full stop out.
    const message = /[.!?]$/.test(entry.message) ? entry.message : `${entry.message}.`;
    return [`${assetTypeLabel(asset.header.type)} "${asset.header.name}" has a compile error${at ? ` at "${at}"` : ""}: ${message}`];
  });
}
