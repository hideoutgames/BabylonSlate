import { findCodeCalls, parseAssetReference } from "@haptic/core";

/**
 * The functions whose first argument is an Asset Reference a Code class depends on. `loadAsset` resolves without
 * waiting, so its asset is required; a Global Event is only a key its functions call and bind by, as for a graph's
 * Global Event nodes, so it is a Soft dependency.
 */
export const CODE_ASSET_REFERENCE_CALLS: ReadonlyArray<{ callee: string; required: boolean }> = [
  { callee: "Engine.Assets.loadAsset", required: true },
  { callee: "Engine.GlobalEvents.call", required: false },
  { callee: "Engine.GlobalEvents.bind", required: false },
];

/**
 * The assets a Code source's literal Asset References name, with whether the source needs them loaded, in source order
 * without repeats (required wins). A reference that is not a literal cannot be known before it runs, and is not here.
 */
export function codeAssetReferences(source: string): Array<{ guid: string; required: boolean }> {
  const found = new Map<string, boolean>();
  for (const { callee, required } of CODE_ASSET_REFERENCE_CALLS) {
    for (const call of findCodeCalls(source, callee)) {
      const guid = parseAssetReference(call.arguments[0]?.literal)?.guid;
      if (guid) found.set(guid, (found.get(guid) ?? false) || required);
    }
  }
  return [...found].map(([guid, required]) => ({ guid, required }));
}

/** The guids of `codeAssetReferences`. */
export function codeAssetReferenceGuids(source: string): string[] {
  return codeAssetReferences(source).map((reference) => reference.guid);
}
