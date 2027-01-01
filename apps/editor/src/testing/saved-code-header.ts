import { codeHeaderWithSourceReferences, type HassetHeader } from "@haptic/assets";
import type { CodeHeader } from "../lib/code-header";
import { codeHeaderForSave } from "../services/code-compiler";

/** A saved Code asset's header as the registry indexes it: what the save stores, with the names its ids give filled in. */
export async function savedCodeHeader(...save: Parameters<typeof codeHeaderForSave>): Promise<CodeHeader> {
  const { meta, ...rest } = await codeHeaderForSave(...save);
  const stored = { type: "Code", dependencies: [], requiredDependencies: [], payload: meta } as unknown as HassetHeader;
  return { ...rest, meta: codeHeaderWithSourceReferences(stored, null).payload as unknown as CodeHeader["meta"] };
}
