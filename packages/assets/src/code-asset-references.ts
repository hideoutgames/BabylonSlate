import { findCodeCalls, parseAssetReference } from "@haptic/core";
import type { HassetHeader } from "./hasset";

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

/**
 * Header payload key of the references a Code asset's source had when it was saved (`codeAssetReferences`). The
 * source is the `.ts` beside the asset, which an external editor can change without a save: the registry then
 * replaces those references in the indexed dependencies with the ones the file has now (`withCodeSourceReferences`).
 */
export const CODE_REFERENCES_META = "codeReferences";

type CodeReference = { guid: string; required: boolean };

function savedCodeReferences(header: Pick<HassetHeader, "payload">): CodeReference[] {
  const saved = header.payload?.[CODE_REFERENCES_META];
  return Array.isArray(saved)
    ? saved.filter((entry): entry is CodeReference => typeof entry === "object" && entry !== null && typeof (entry as CodeReference).guid === "string")
    : [];
}

/**
 * `header` with the dependencies the Code source `source` names in place of those it named when saved, so an edit
 * of the `.ts` outside the editor (a reference added or removed) is a dependency change after the next scan.
 * Unchanged references return `header` itself.
 */
export function withCodeSourceReferences(header: HassetHeader, source: string): HassetHeader {
  const saved = savedCodeReferences(header);
  const now = codeAssetReferences(source);
  const same = saved.length === now.length && saved.every((entry, index) => entry.guid === now[index]!.guid && entry.required === now[index]!.required);
  if (same) return header;
  const old = new Set(saved.map((entry) => entry.guid));
  const kept = (list: readonly string[]) => list.filter((guid) => !old.has(guid));
  return {
    ...header,
    dependencies: [...new Set([...kept(header.dependencies), ...now.map((entry) => entry.guid)])],
    requiredDependencies: [...new Set([...kept(header.requiredDependencies), ...now.filter((entry) => entry.required).map((entry) => entry.guid)])],
    payload: { ...header.payload, [CODE_REFERENCES_META]: now },
  };
}
