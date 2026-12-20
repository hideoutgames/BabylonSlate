/**
 * Where a diagnostic points, as every results list shows and copies it: the asset, the node and, when one is
 * involved, the pin, by display names (`Hero › Branch › Condition`). Parts a list does not know are left out, so a
 * row never shows an internal id; with none known there is no location.
 */
export function diagnosticLocation(...parts: ReadonlyArray<string | null | undefined>): string | undefined {
  const known = parts.filter((part): part is string => typeof part === "string" && part.trim() !== "");
  return known.length > 0 ? known.join(" › ") : undefined;
}

/** A row's **Copy Details** and Diagnostic Details text: severity and code, message, then its location. */
export function diagnosticRowDetails({
  severity,
  message,
  code,
  location,
}: {
  severity: "error" | "warning" | "info";
  message: string;
  code?: string;
  location?: string;
}): string {
  return [code ? `${severity}: ${code}` : severity, message, location]
    .filter(Boolean)
    .join("\n");
}
