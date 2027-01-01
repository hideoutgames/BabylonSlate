import { CODE_ASSET_TYPE, findCodeCalls, parseAssetReference } from "@haptic/core";
import { codeHeaderWithSourceNames } from "./code-header-names";
import type { HassetHeader } from "./hasset";

/**
 * The functions whose first argument is an Asset Reference a Code class depends on. `loadAsset` resolves without
 * waiting, so its asset is required; a Global Event is only a key its functions call and bind by, as for a graph's
 * Global Event nodes, so it is a Soft dependency. The Input functions read the Input Action or Axis from the session's
 * input, as an Event Input node's asset is, so theirs is required too.
 */
export const CODE_ASSET_REFERENCE_CALLS: ReadonlyArray<{ callee: string; required: boolean }> = [
  { callee: "Engine.Assets.loadAsset", required: true },
  { callee: "Engine.GlobalEvents.call", required: false },
  { callee: "Engine.GlobalEvents.bind", required: false },
  { callee: "Engine.Input.bindAction", required: true },
  { callee: "Engine.Input.bindAxis", required: true },
  { callee: "Engine.Input.getActionValue", required: true },
  { callee: "Engine.Input.getAxisValue", required: true },
  { callee: "Engine.Input.isInputActionHeld", required: true },
  { callee: "Engine.Input.getInputBindings", required: true },
  { callee: "Engine.Input.addInputActionBinding", required: true },
  { callee: "Engine.Input.removeInputActionBinding", required: true },
  { callee: "Engine.Input.addInputAxisBinding", required: true },
  { callee: "Engine.Input.removeInputAxisBinding", required: true },
  { callee: "Engine.Input.resetInputBindings", required: true },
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

/**
 * Header payload key of the references a Code asset's source named when its `.code.hasset` was last written
 * (`codeAssetReferences`). Every registry operation derives the indexed dependencies from the `.ts` as it is then
 * (`codeHeaderWithSourceReferences`); this copy is only what stands in for the source while its `.ts` is missing, so
 * a deleted or not yet restored file does not drop the assets it loads from Show References, delete warnings or the
 * export closure. The registry's writing operations and every save rewrite it from the `.ts`.
 */
export const CODE_REFERENCES_META = "codeReferences";

export type CodeReference = { guid: string; required: boolean };

/** The references a Code header stored at its last write (`CODE_REFERENCES_META`). */
export function storedCodeReferences(header: Pick<HassetHeader, "payload">): CodeReference[] {
  const saved = header.payload?.[CODE_REFERENCES_META];
  return Array.isArray(saved)
    ? saved.filter((entry): entry is CodeReference => typeof entry === "object" && entry !== null && typeof (entry as CodeReference).guid === "string")
      .map((entry) => ({ guid: entry.guid, required: entry.required === true }))
    : [];
}

/** Whether two reference lists name the same assets, in the same order, as required alike. */
export function sameCodeReferences(a: readonly CodeReference[], b: readonly CodeReference[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.guid === b[index]!.guid && entry.required === b[index]!.required);
}

/**
 * A Code asset's header as the registry indexes it, from the header as stored and `source`, the text of its `.ts`
 * now (null while the file is missing: the stored copy, `CODE_REFERENCES_META`, stands in). The stored
 * `dependencies` and `requiredDependencies` hold only what the header names itself (its parent class); the source's
 * references are added to them here and are never stored there, so a reference the source drops never takes away the
 * same guid's other kind of dependency (a Code parent the source also loads). The payload's copy becomes the
 * references used. The names it lists for the class's members are made from the source too
 * (`codeHeaderWithSourceNames`). Unchanged lists and names, and a header of another type, return `header` itself.
 */
export function codeHeaderWithSourceReferences(stored: HassetHeader, source: string | null): HassetHeader {
  if (stored.type !== CODE_ASSET_TYPE) return stored;
  const header = codeHeaderWithSourceNames(stored);
  const saved = storedCodeReferences(header);
  const references = source === null ? saved : codeAssetReferences(source);
  if (references.length === 0 && saved.length === 0) return header;
  const union = (list: readonly string[], add: readonly CodeReference[]) => [...new Set([...list, ...add.map((entry) => entry.guid)])].sort();
  const dependencies = union(header.dependencies, references);
  const requiredDependencies = union(header.requiredDependencies, references.filter((entry) => entry.required));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((guid, index) => guid === b[index]);
  if (sameCodeReferences(saved, references) && same(dependencies, header.dependencies) && same(requiredDependencies, header.requiredDependencies)) return header;
  return {
    ...header,
    dependencies,
    requiredDependencies,
    payload: { ...header.payload, [CODE_REFERENCES_META]: references },
  };
}
