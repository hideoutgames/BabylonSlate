/**
 * An asset as a runtime message names it: `Kind "Name"` when `nameOf` (the host's asset catalog) knows it, else
 * `fallback`, such as "An Audio asset". A message never shows an asset's guid.
 */
export function assetMessageLabel(
  kind: string,
  guid: string | null | undefined,
  nameOf: ((guid: string) => string | undefined) | undefined,
  fallback: string,
): string {
  const name = guid ? nameOf?.(guid)?.trim() : undefined;
  return name ? `${kind} "${name}"` : fallback;
}

/** A thrown value's reason as `: reason` to follow what failed, without a trailing full stop; "" when it gives none. */
export function reasonSuffix(error: unknown): string {
  const reason = (error instanceof Error ? error.message : String(error ?? "")).trim().replace(/\.$/, "");
  return reason ? `: ${reason}` : "";
}
