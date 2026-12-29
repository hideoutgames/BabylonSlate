import type { IndexedAsset } from "@haptic/assets";
import { CODE_ASSET_TYPE } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import { persistableDocumentContent } from "./scene-layer-document";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { RUNTIME_VALUE_CONTEXT_TYPES, runtimeValueContextFromAssets, type RuntimeValueContext } from "./runtime-document-values";

/**
 * A translation context (`runtimeValueContextFromAssets`) from the asset registry's headers, with `openDocuments`'
 * working content over the saved one, as Play reads them (a Code asset's fields are on its header).
 */
export function registryRuntimeValueContext(
  assets: readonly Pick<IndexedAsset, "header" | "path">[],
  openDocuments: readonly Pick<OpenDocument, "ref" | "content">[] = [],
): RuntimeValueContext {
  const open = new Map(openDocuments.flatMap((document) => document.content ? [[document.ref.path, document] as const] : []));
  return runtimeValueContextFromAssets(assets.flatMap(({ header, path }) => {
    if (!RUNTIME_VALUE_CONTEXT_TYPES.has(header.type)) return [];
    const document = header.type === CODE_ASSET_TYPE ? undefined : open.get(path);
    const payload = document ? persistableDocumentContent(document.ref.kind, document.content) : header.payload;
    return [{ guid: header.guid, type: header.type, name: header.name, path, parentClass: header.parentClass, payload }];
  }), classGraphFromHeaderPayload);
}
