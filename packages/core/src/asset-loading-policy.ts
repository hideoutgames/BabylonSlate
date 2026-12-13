/**
 * Loading policy of an asset or Class reference declared by a Class variable,
 * Structure field or Data Definition field.
 *
 * - `hard` (Load With Owner, the default): part of the owner's required closure.
 * - `soft` (Load On Demand): packaged and rename-safe, recorded in the owner's
 *   `dependencies`, but never loaded with the owner.
 *
 * Only `"soft"` is persisted, in the declaration's `loading` property; Hard is
 * the absence of that property. Asset and Class values stored as node pin
 * literals have no policy: they always load with their owner.
 */
export type AssetLoadingPolicy = "soft" | "hard";

/** Persisted policy carried by a declaration that owns asset or Class references. */
export interface AssetLoadingDeclaration {
  loading?: "soft";
}

export function isSoftLoading(value: { loading?: unknown } | null | undefined): boolean {
  return value?.loading === "soft";
}

export function assetLoadingPolicy(value: { loading?: unknown } | null | undefined): AssetLoadingPolicy {
  return isSoftLoading(value) ? "soft" : "hard";
}

/** Spread into a persisted declaration: keeps Soft and drops everything else. */
export function softLoadingProperty(value: { loading?: unknown } | null | undefined): AssetLoadingDeclaration {
  return isSoftLoading(value) ? { loading: "soft" } : {};
}

/** Asset and Class values, including the keys of a Map, are the references that own a policy. */
export function carriesLoadingPolicy(
  declaration: { typeId?: unknown; container?: unknown; keyTypeId?: unknown },
): boolean {
  const reference = (typeId: unknown) => typeId === "asset" || typeId === "class";
  return reference(declaration.typeId) || (declaration.container === "map" && reference(declaration.keyTypeId));
}
