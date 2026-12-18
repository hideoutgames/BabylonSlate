import type { IndexedAsset } from "@haptic/assets";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { RUNTIME_VALUE_CONTEXT_TYPES, runtimeValueContextFromAssets, type RuntimeValueContext } from "./runtime-document-values";

/** A translation context (`runtimeValueContextFromAssets`) from the asset registry's headers. */
export function registryRuntimeValueContext(assets: readonly Pick<IndexedAsset, "header" | "path">[]): RuntimeValueContext {
  return runtimeValueContextFromAssets(assets.flatMap(({ header, path }) => RUNTIME_VALUE_CONTEXT_TYPES.has(header.type)
    ? [{ guid: header.guid, type: header.type, name: header.name, path, parentClass: header.parentClass, payload: header.payload }] : []),
  classGraphFromHeaderPayload);
}
