import {
  normalizeMaterialParameterOverrides,
  type MaterialParameterValue,
} from "./material-parameter-value";

/** Worker-neutral metadata from a successfully lowered Material asset. */
export type MaterialParameterCatalog = Readonly<
  Record<
    string,
    {
      domain: "surface" | "landscape" | "postProcess" | "particle" | "text" | "decal" | "ui" | "portal";
      planHash: string;
      parameters: Readonly<Record<string, MaterialParameterValue>>;
      /** The texture parameters that take a cube and no other Texture; left out where there is none. */
      cubeParameters?: readonly string[];
    }
  >
>;

/** Detach runtime metadata from host objects and reject malformed transport entries. */
export function normalizeMaterialParameterCatalog(
  value: unknown,
): MaterialParameterCatalog {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries: Array<[string, MaterialParameterCatalog[string]]> = [];
  for (const [guid, raw] of Object.entries(value)) {
    if (!guid || !raw || typeof raw !== "object" || Array.isArray(raw))
      continue;
    const entry = raw as Record<string, unknown>;
    if (
      (entry.domain !== "surface" &&
        entry.domain !== "landscape" &&
        entry.domain !== "postProcess" &&
        entry.domain !== "particle" &&
        entry.domain !== "text" &&
        entry.domain !== "decal" &&
        entry.domain !== "ui" &&
        entry.domain !== "portal") ||
      typeof entry.planHash !== "string" ||
      !entry.planHash
    )
      continue;
    const cubeParameters = Array.isArray(entry.cubeParameters) ? entry.cubeParameters.filter((name) => typeof name === "string") : [];
    entries.push([
      guid,
      {
        domain: entry.domain,
        planHash: entry.planHash,
        parameters: normalizeMaterialParameterOverrides(entry.parameters),
        ...(cubeParameters.length ? { cubeParameters } : {}),
      },
    ]);
  }
  return Object.fromEntries(entries);
}
