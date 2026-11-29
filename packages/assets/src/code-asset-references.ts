import { findCodeCalls, parseAssetReference } from "@haptic/core";

/** The functions whose first argument is an Asset Reference a Code class depends on. */
export const CODE_ASSET_REFERENCE_CALLS: readonly string[] = ["Engine.Assets.loadAsset"];

/**
 * The guids a Code source's literal Asset References name (`Engine.Assets.loadAsset("<path>#<guid>")`), in source
 * order without repeats. A reference that is not a literal cannot be known before it runs, and is not here.
 */
export function codeAssetReferenceGuids(source: string): string[] {
  const guids: string[] = [];
  for (const callee of CODE_ASSET_REFERENCE_CALLS) {
    for (const call of findCodeCalls(source, callee)) {
      const guid = parseAssetReference(call.arguments[0]?.literal)?.guid;
      if (guid && !guids.includes(guid)) guids.push(guid);
    }
  }
  return guids;
}
